'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
import { User, MessageSquare, MapPin, Monitor, Smartphone, Globe, ChevronLeft, ChevronRight, ChevronDown, X, Phone, Mail, AlertCircle } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { supabase, setRealtimeTokenSource, fetchRealtimeToken } from '@/lib/supabase-client';
import { CannedResponses } from '@/components/inbox/CannedResponses';
import { CategoryBadge, CategoryFilterTabs, CategoryPicker } from '@/components/inbox/CategoryControls';
import { InboxComposer } from '@/components/inbox/InboxComposer';
import { ConversationListSkeleton, ThreadSkeleton, VisitorPanelSkeleton } from '@/components/inbox/InboxSkeletons';
import { Skeleton } from '@/components/ui/Skeleton';
import { useTranslation } from '@/lib/i18n/I18nContext';
import { messagePreview } from '@/lib/message-preview';
import { sanitizeMessageHtml } from '@/lib/sanitize-message-html';
import { decorateInboxHtml, parseFormSubmission, threadContext } from '@/lib/inbox-message-format';
import { FormSubmissionCard } from '@/components/inbox/FormSubmissionCard';
import { toInboxSender } from '@/lib/inbox-sender';
import { isHandledByAnother } from '@/lib/inbox-permissions';
import {
  countByCategory,
  parseCategoryFilter,
  visibleChats,
  type CategoryFilter,
  type ConversationCategory,
} from '@/lib/conversation-category';
import {
  confirmPendingMessage,
  dropPendingMessage,
  isNearBottom,
  mergeIncomingMessage,
  type InboxMessage,
} from '@/lib/inbox-state';

interface Chat {
  id: string;
  contactId: string;
  channel: string;
  status: string;
  createdAt: string;
  messages: InboxMessage[];
  preview: string;
  time: string;
  assignedAgentId?: string;
  assignedAgentName?: string | null;
  category?: string | null;
  suggestedCategory?: string | null;
  categorySetByName?: string | null;
}

/** Query parameter that keeps the open conversation in the URL (deep link, survives refresh). */
const CHAT_PARAM = 'c';
/** Query parameter that keeps the team filter in the URL. */
const CATEGORY_PARAM = 'cat';

const nowTime = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function InboxPage() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  // Effects key on these primitives, not on the session object: NextAuth hands out a new
  // session object when the window regains focus, which must not refetch the inbox or
  // re-subscribe the realtime channel.
  const userId = (session?.user as any)?.id as string | undefined;
  const tenantId = (session?.user as any)?.tenantId as string | undefined;
  const role = (session?.user as any)?.role as string | undefined;
  const canManage = role === 'SUPER_ADMIN' || role === 'BUSINESS_PARTNER';

  const [selectedChat, setSelectedChat] = useState<string | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [showCannedResponses, setShowCannedResponses] = useState(false);
  const [agents, setAgents] = useState<{id: string, name: string}[]>([]);
  const [visitorInfo, setVisitorInfo] = useState<any | null>(null);
  const [visitorLoading, setVisitorLoading] = useState(false);
  /** Wide layout (container ≥ @6xl): the lead panel is an inline column, shown by default. */
  const [showVisitorPanel, setShowVisitorPanel] = useState(true);
  /** Narrower layout: the lead panel is an overlay drawer, closed by default. */
  const [visitorOverlayOpen, setVisitorOverlayOpen] = useState(false);
  /** Below @3xl only one pane fits: the conversation list or the open chat. */
  const [mobilePane, setMobilePane] = useState<'list' | 'chat'>('list');
  const [sendingChat, setSendingChat] = useState<string | null>(null);
  const [sendErrorChat, setSendErrorChat] = useState<string | null>(null);
  const [unseenCount, setUnseenCount] = useState(0);
  const [filter, setFilter] = useState<CategoryFilter>('all');
  /** Chats whose team was changed under the current filter: they stay listed until the filter changes. */
  const [stickyIds, setStickyIds] = useState<Set<string>>(() => new Set());
  const [categoryErrorChat, setCategoryErrorChat] = useState<string | null>(null);
  /** Latest category request per chat, so a slow earlier response cannot overwrite a newer choice. */
  const categorySeqRef = useRef<Record<string, number>>({});
  // The realtime subscription is set up once; these keep its handler reading current values.
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const userNameRef = useRef<string | null | undefined>(session?.user?.name);
  userNameRef.current = session?.user?.name;

  const threadRef = useRef<HTMLDivElement>(null);
  /** True while the reader is at (or near) the latest message, so new messages may scroll the thread. */
  const stickToBottomRef = useRef(true);

  const activeChat = useMemo(
    () => (selectedChat ? chats.find((c) => c.id === selectedChat) ?? null : null),
    [chats, selectedChat]
  );
  // Transcript details: the visitor's form values and the quick reply they picked.
  const messageContext = useMemo(() => threadContext(activeChat?.messages ?? []), [activeChat?.messages]);
  const formLabels = useMemo(
    () => ({ submitted: t('inbox', 'formFilledByVisitor'), notSubmitted: t('inbox', 'formNotSubmitted') }),
    [t]
  );
  const messageCount = activeChat?.messages.length ?? 0;
  const lastMessage = activeChat?.messages[messageCount - 1];
  const messageInput = selectedChat ? drafts[selectedChat] ?? '' : '';

  // Messages already in a thread when it is opened render still; only later ones animate in.
  const baselineRef = useRef<{ chat: string | null; ids: Set<string> }>({ chat: null, ids: new Set() });
  if (activeChat && baselineRef.current.chat !== activeChat.id) {
    baselineRef.current = { chat: activeChat.id, ids: new Set(activeChat.messages.map((m) => m.key ?? m.id)) };
  }

  const setDraft = useCallback((chatId: string, value: string | ((prev: string) => string)) => {
    setDrafts((prev) => ({
      ...prev,
      [chatId]: typeof value === 'function' ? value(prev[chatId] ?? '') : value,
    }));
  }, []);

  const selectChat = useCallback((chatId: string) => {
    setSelectedChat(chatId);
    setSendErrorChat(null);
    setCategoryErrorChat(null);
    setShowCannedResponses(false);
    // Native history API: Next.js keeps its router in sync, and nothing re-renders or refetches.
    const params = new URLSearchParams(window.location.search);
    params.set(CHAT_PARAM, chatId);
    window.history.replaceState(null, '', `?${params.toString()}`);
  }, []);

  // The team filter lives in the URL (?cat=). Read once on mount, not during render, so the
  // server and first client render agree.
  useEffect(() => {
    setFilter(parseCategoryFilter(new URLSearchParams(window.location.search).get(CATEGORY_PARAM)));
  }, []);

  const handleFilterChange = useCallback((next: CategoryFilter) => {
    setFilter(next);
    setStickyIds(new Set());
    const params = new URLSearchParams(window.location.search);
    params.set(CATEGORY_PARAM, next);
    window.history.replaceState(null, '', `?${params.toString()}`);
  }, []);

  const categoryCounts = useMemo(() => countByCategory(chats), [chats]);
  const listedChats = useMemo(() => visibleChats(chats, filter, stickyIds), [chats, filter, stickyIds]);

  // Fetch active chat sessions
  useEffect(() => {
    if (!userId) return;

    const fetchSessions = async () => {
      try {
        const res = await fetch('/api/chat/sessions');
        if (res.ok) {
          const data: Chat[] = await res.json();
          setChats(data);
          const urlParams = new URLSearchParams(window.location.search);
          const fromUrl = urlParams.get(CHAT_PARAM);
          // Read the filter from the URL here: the `filter` state may not be applied yet on first load.
          const initialFilter = parseCategoryFilter(urlParams.get(CATEGORY_PARAM));
          // A deep link to a conversation opens it straight away on narrow screens too.
          if (fromUrl && data.some((c) => c.id === fromUrl)) setMobilePane('chat');
          setSelectedChat((current) => {
            if (current) return current;
            if (fromUrl && data.some((c) => c.id === fromUrl)) return fromUrl;
            return visibleChats(data, initialFilter, new Set<string>())[0]?.id ?? data[0]?.id ?? null;
          });
        }
      } catch (error) {
        console.error('Error fetching sessions:', error);
      } finally {
        setIsLoading(false);
      }
    };

    const fetchAgents = async () => {
      try {
        const res = await fetch('/api/users?limit=100');
        if (res.ok) {
          const data = await res.json();
          // Filter agents or show all users who can handle chats
          setAgents(data.users || []);
        }
      } catch (error) {
        console.error('Error fetching agents:', error);
      }
    };

    fetchSessions();
    if (role === 'SUPER_ADMIN' || role === 'BUSINESS_PARTNER') {
      fetchAgents();
    }
  }, [userId, role]);

  // Initialize Supabase Realtime connection
  useEffect(() => {
    if (!userId || !tenantId) return;

    const channel = supabase.channel(`inbox_${tenantId}`);

    channel
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'crm', table: 'crm_agent_Message' },
        (payload) => {
          const data = payload.new as any;
          setChats(prev => {
            const existingChat = prev.find(chat => chat.id === data.sessionId);
            if (!existingChat) return prev; // If we don't have the chat loaded, ignore it (ChatSession listener handles new sessions)

            return prev.map(chat => {
              if (chat.id === data.sessionId) {
                const messages = chat.messages || [];
                const merged = mergeIncomingMessage(messages, {
                  id: data.id || (Date.now().toString() + Math.random()),
                  text: data.content,
                  sender: toInboxSender(data.senderType),
                  timestamp: new Date(data.createdAt || Date.now()).toISOString()
                });
                if (merged === messages) return chat;

                return {
                  ...chat,
                  messages: merged,
                  preview: messagePreview(data.content),
                  time: new Date(data.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                };
              }
              return chat;
            });
          });
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'crm', table: 'crm_agent_ChatSession', filter: `tenantId=eq.${tenantId}` },
        (payload) => {
          const updatedSession = payload.new as any;
          setChats(prev => prev.map(chat => {
            if (chat.id === updatedSession.id) {
              const next: Chat = {
                ...chat,
                status: updatedSession.status,
                assignedAgentId: updatedSession.assignedAgentId || chat.assignedAgentId
              };
              // Team category: only copy what the payload carries, so a partial row cannot erase it.
              if ('category' in updatedSession) next.category = updatedSession.category ?? null;
              if ('suggestedCategory' in updatedSession) next.suggestedCategory = updatedSession.suggestedCategory ?? null;
              if ('categorySetById' in updatedSession) {
                const setById: string | null = updatedSession.categorySetById ?? null;
                const setByName = !setById
                  ? undefined
                  : setById === userId
                    ? userNameRef.current
                    : agentsRef.current.find(a => a.id === setById)?.name;
                if (setByName) next.categorySetByName = setByName;
                else if (!next.category || next.category !== chat.category) next.categorySetByName = null; // a stale name would credit the wrong agent
              }
              return next;
            }
            return chat;
          }));
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'crm', table: 'crm_agent_ChatSession', filter: `tenantId=eq.${tenantId}` },
        (payload) => {
          const newSession = payload.new as any;
          setChats(prev => {
            if (prev.some(c => c.id === newSession.id)) return prev;
            const newChat: Chat = {
              id: newSession.id,
              contactId: newSession.contactName || newSession.contactPhone || 'New Visitor',
              channel: newSession.channel || 'widget',
              status: newSession.status || 'bot',
              createdAt: new Date(newSession.createdAt || Date.now()).toISOString(),
              time: new Date(newSession.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              preview: 'New session started...',
              messages: []
            };
            return [newChat, ...prev];
          });
        }
      );
    // (The public 'broadcast' listener was removed: nothing on the server sends
    // broadcasts, and anyone with the anon key could inject fake messages.)

    // RLS only delivers rows this user's token allows, so subscribe after the
    // server-minted realtime token is applied.
    let cancelled = false;
    setRealtimeTokenSource(`dashboard:${tenantId}`, () => fetchRealtimeToken('/api/realtime/token'))
      .then(() => {
        if (cancelled) return;
        channel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            console.log('Agent connected to Inbox via Supabase Realtime');
          }
        });
      })
      .catch((err) => console.error('[Inbox] Realtime auth failed:', err));

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [userId, tenantId]);

  // Opening a conversation lands on its latest message at once, without animating through history.
  useLayoutEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stickToBottomRef.current = true;
    setUnseenCount(0);
  }, [selectedChat, isLoading]);

  // New messages in the open conversation: follow them only if the reader is at the bottom
  // (or just sent one). Someone reading history is not pulled down; they get a "new messages" pill.
  const prevThreadRef = useRef<{ chat: string | null; count: number }>({ chat: null, count: 0 });
  useLayoutEffect(() => {
    const prev = prevThreadRef.current;
    prevThreadRef.current = { chat: selectedChat, count: messageCount };
    if (prev.chat !== selectedChat || messageCount <= prev.count) return;
    const el = threadRef.current;
    if (!el) return;
    if (stickToBottomRef.current || lastMessage?.pending) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      stickToBottomRef.current = true;
    } else {
      setUnseenCount((n) => n + (messageCount - prev.count));
    }
  }, [selectedChat, messageCount, lastMessage?.pending]);

  // When the thread pane shrinks (the composer grows, the error banner or saved replies open),
  // a reader who was at the latest message stays there instead of losing the last lines.
  useEffect(() => {
    const el = threadRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [selectedChat, isLoading]);

  const handleThreadScroll = () => {
    const el = threadRef.current;
    if (!el) return;
    stickToBottomRef.current = isNearBottom(el);
    if (stickToBottomRef.current && unseenCount > 0) setUnseenCount(0);
  };

  const scrollToLatest = () => {
    const el = threadRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    stickToBottomRef.current = true;
    setUnseenCount(0);
  };

  // Fetch visitor info when the open conversation (or its contact) changes — not on every new message.
  const activeContactId = activeChat?.contactId;
  useEffect(() => {
    if (!selectedChat || !activeContactId) { setVisitorInfo(null); setVisitorLoading(false); return; }
    const controller = new AbortController();
    setVisitorLoading(true);
    fetch(`/api/visitors/by-contact/${encodeURIComponent(activeContactId)}`, { signal: controller.signal })
      .then(r => r.json())
      .then(data => setVisitorInfo(data.visitor || null))
      .catch((err) => { if (err?.name !== 'AbortError') setVisitorInfo(null); })
      .finally(() => { if (!controller.signal.aborted) setVisitorLoading(false); });
    return () => controller.abort();
  }, [selectedChat, activeContactId]);

  // Function to manually claim a conversation
  const handleClaimChat = async (chatId: string) => {
    try {
      const res = await fetch(`/api/chat/sessions/${chatId}/claim`, {
        method: 'POST'
      });
      if (res.ok) {
        // Optimistic UI update
        setChats(prev => prev.map(chat => {
          if (chat.id === chatId) {
            return {
              ...chat,
              status: 'agent',
              assignedAgentId: userId,
              assignedAgentName: session?.user?.name,
              messages: [...(chat.messages || []), {
                id: Date.now().toString() + Math.random(),
                text: `✅ You took over the conversation.`,
                sender: 'system',
                timestamp: new Date().toISOString()
              }]
            };
          }
          return chat;
        }));
      } else {
        console.error('Failed to claim session');
      }
    } catch (error) {
      console.error('Error claiming chat:', error);
    }
  };

  const handleReassignChat = async (chatId: string, newAgentId: string) => {
    try {
      const res = await fetch(`/api/chat/sessions/${chatId}/reassign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignedAgentId: newAgentId })
      });
      if (res.ok) {
        const newAgentName = agents.find(a => a.id === newAgentId)?.name || 'Unknown Agent';
        setChats(prev => prev.map(chat => {
          if (chat.id === chatId) {
            return {
              ...chat,
              assignedAgentId: newAgentId,
              assignedAgentName: newAgentName,
              messages: [...(chat.messages || []), {
                id: Date.now().toString() + Math.random(),
                text: `🔄 Conversation transferred to ${newAgentName}.`,
                sender: 'system',
                timestamp: new Date().toISOString()
              }]
            };
          }
          return chat;
        }));
        // Supabase Realtime handles this UI update automatically
      } else {
        const err = await res.json();
        alert('Failed to transfer conversation: ' + err.error);
      }
    } catch (error) {
      console.error('Error reassigning chat:', error);
    }
  };

  const handleCategoryChange = async (chatId: string, next: ConversationCategory | null) => {
    const chat = chats.find(c => c.id === chatId);
    if (!chat || (chat.category ?? null) === next) return;
    const previous = { category: chat.category ?? null, categorySetByName: chat.categorySetByName ?? null };
    const seq = (categorySeqRef.current[chatId] ?? 0) + 1;
    categorySeqRef.current[chatId] = seq;

    // Keep the row listed under the active filter until the filter changes.
    setStickyIds(prev => new Set(prev).add(chatId));
    setCategoryErrorChat(null);
    setChats(prev => prev.map(c => (
      c.id === chatId ? { ...c, category: next, categorySetByName: next ? session?.user?.name ?? null : null } : c
    )));

    try {
      const res = await fetch(`/api/chat/sessions/${chatId}/category`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: next }),
      });
      if (!res.ok) throw new Error(`Failed to change category (${res.status})`);
      const data = await res.json();
      if (categorySeqRef.current[chatId] !== seq) return; // a newer choice is in flight
      setChats(prev => prev.map(c => (
        c.id === chatId ? { ...c, category: data.category ?? null, categorySetByName: data.categorySetByName ?? null } : c
      )));
    } catch (error) {
      console.error('Error changing category:', error);
      if (categorySeqRef.current[chatId] !== seq) return;
      setChats(prev => prev.map(c => (c.id === chatId ? { ...c, ...previous } : c)));
      setCategoryErrorChat(chatId);
    }
  };

  const handleCloseChat = async (sessionId: string) => {
    if (!confirm('Are you sure you want to close this conversation and request a review from the visitor?')) return;

    try {
      const res = await fetch(`/api/chat/sessions/${sessionId}/close`, {
        method: 'POST',
      });
      if (res.ok) {
        setChats(prev => prev.map(chat => {
          if (chat.id === sessionId) {
            return {
              ...chat,
              status: 'closed',
              messages: [...(chat.messages || []), {
                id: Date.now().toString() + Math.random(),
                text: `Conversation has been closed by agent. Requesting review from user...`,
                sender: 'system',
                timestamp: new Date().toISOString()
              }]
            };
          }
          return chat;
        }));
      } else {
        console.error('Failed to close session');
      }
    } catch (error) {
      console.error('Error closing chat:', error);
    }
  };

  const handleSendMessage = async () => {
    const chatId = selectedChat;
    const text = messageInput;
    if (!text.trim() || !chatId || sendingChat === chatId) return;

    const chat = chats.find(c => c.id === chatId);
    if (!chat) return;
    const previous = { status: chat.status, preview: chat.preview, time: chat.time };

    // Optimistically add message to UI
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setChats(prev => prev.map(c => {
      if (c.id === chatId) {
        return {
          ...c,
          status: 'agent', // Auto take over status
          messages: [...(c.messages || []), {
            id: tempId,
            text,
            sender: 'agent',
            timestamp: new Date().toISOString(),
            pending: true,
          }],
          preview: messagePreview(text),
          time: nowTime()
        };
      }
      return c;
    }));

    setDraft(chatId, '');
    setSendErrorChat(null);
    setSendingChat(chatId);

    try {
      // Send to backend API
      const res = await fetch('/api/chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: chatId,
          content: text
        })
      });

      if (!res.ok) {
        throw new Error('Failed to send message');
      }

      // Confirm the optimistic copy and sync the session status the backend reports.
      const responseData = await res.json();
      setChats(prev => prev.map(c => {
        if (c.id !== chatId) return c;
        return {
          ...c,
          status: responseData.status || c.status,
          messages: confirmPendingMessage(c.messages, tempId, {
            id: responseData.message?.id,
            timestamp: responseData.message?.createdAt,
          }),
        };
      }));
    } catch (error) {
      console.error('Error sending message:', error);
      // Roll back: take the bubble out, give the text back to the composer, and say so.
      setChats(prev => prev.map(c => (
        c.id === chatId ? { ...c, ...previous, messages: dropPendingMessage(c.messages, tempId) } : c
      )));
      setDraft(chatId, (current) => current || text);
      setSendErrorChat(chatId);
    } finally {
      setSendingChat((current) => (current === chatId ? null : current));
    }
  };

  const getLeadBadge = (classification: string) => {
    const map: Record<string, { color: string; label: string }> = {
      cold: { color: 'bg-slate-100 text-slate-600', label: '🧊 Cold' },
      warm: { color: 'bg-yellow-100 text-yellow-700', label: '🌤️ Warm' },
      hot_lead: { color: 'bg-orange-100 text-orange-700', label: '🔥 Hot Lead' },
      booking: { color: 'bg-green-100 text-green-700', label: '💰 Booking' },
      support: { color: 'bg-blue-100 text-blue-700', label: '🛠️ Support' },
    };
    return map[classification] || { color: 'bg-slate-100 text-slate-600', label: classification };
  };

  const renderComposerArea = () => {
    const chat = activeChat;
    if (!chat) return null;
    if (chat.status === 'closed') {
      return (
        <div className="p-4 bg-slate-100 border-t border-slate-200 text-center text-slate-500 text-sm">
          {t('inbox', 'conversationClosedInfo')}
        </div>
      );
    }

    if (isHandledByAnother(chat, userId)) {
      return (
        <div className="p-4 bg-slate-50 border-t border-slate-200 text-center text-slate-500 text-sm">
          {t('inbox', 'handledByAnother')} <span className="font-semibold text-slate-700">{chat.assignedAgentName || 'another agent'}</span>. {t('inbox', 'monitorOnly')}
        </div>
      );
    }

    return (
      <div className="p-4 bg-white border-t border-slate-200">
        {sendErrorChat === chat.id && (
          <div
            role="alert"
            className="mb-2 flex items-center gap-2 rounded-lg bg-red-50 border border-red-100 px-3 py-2 text-xs text-red-700 animate-in fade-in slide-in-from-bottom-1 duration-200"
          >
            <AlertCircle size={14} className="shrink-0" />
            <span className="flex-1">{t('inbox', 'sendFailed')}</span>
            <button
              type="button"
              onClick={() => setSendErrorChat(null)}
              aria-label={t('inbox', 'dismiss')}
              className="p-0.5 rounded text-red-500 hover:bg-red-100"
            >
              <X size={12} />
            </button>
          </div>
        )}
        <InboxComposer
          value={messageInput}
          onChange={(value) => setDraft(chat.id, value)}
          onSend={handleSendMessage}
          sending={sendingChat === chat.id}
          placeholder={t('inbox', 'typeMessage')}
          sendLabel={t('common', 'send')}
          templatesLabel={t('inbox', 'savedReplies')}
          templatesOpen={showCannedResponses}
          onToggleTemplates={() => setShowCannedResponses(open => !open)}
          conversationKey={chat.id}
        />
        {showCannedResponses && tenantId && (
          <div className="border-t border-slate-200 pt-2 mt-2 animate-in fade-in slide-in-from-bottom-2 duration-200">
            <CannedResponses
              tenantId={tenantId}
              agentId={userId as string}
              onSelect={(response) => {
                setDraft(chat.id, prev => prev + (prev ? ' ' : '') + response.content);
                setShowCannedResponses(false);
              }}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="@container h-full flex bg-white relative overflow-hidden">
      {/* Sidebar List: full width below @3xl (one pane at a time), a fixed column above. */}
      <div
        className={`w-full @3xl:w-72 @5xl:w-80 shrink-0 @3xl:border-r border-slate-200 flex flex-col ${
          mobilePane === 'chat' ? '@max-3xl:hidden' : ''
        }`}
      >
        <div className="p-4 border-b border-slate-200 bg-slate-50">
          <h2 className="font-semibold text-slate-800">{t('inbox', 'omniInbox')}</h2>
          {isLoading ? (
            <Skeleton className="h-3 w-32 mt-1.5" />
          ) : (
            <p className="text-xs text-slate-500">{chats.length} {t('inbox', 'activeConversations')}</p>
          )}
          {!isLoading && chats.length > 0 && (
            <CategoryFilterTabs value={filter} counts={categoryCounts} onChange={handleFilterChange} />
          )}
        </div>
        <div className="flex-1 overflow-y-auto scroll-thin" aria-busy={isLoading}>
          {isLoading ? (
            <>
              <span className="sr-only" role="status">{t('inbox', 'loadingConversations')}</span>
              <ConversationListSkeleton />
            </>
          ) : listedChats.length === 0 ? (
            <div className="p-8 text-center text-slate-500 flex flex-col items-center gap-2 animate-in fade-in duration-300">
              <MessageSquare size={28} className="text-slate-300" />
              <span className="text-sm">{t('inbox', 'noActiveConversations')}</span>
            </div>
          ) : (
            listedChats.map(chat => {
              const lastMsg = chat.messages?.[chat.messages.length - 1];
              // Dianggap belum dibalas jika pengirim terakhir adalah user ATAU statusnya butuh agen (queue)
              const isUnanswered = lastMsg?.sender === 'user' || chat.status === 'queue';
              const isSelected = selectedChat === chat.id;

              return (
              <button
                type="button"
                key={chat.id}
                onClick={() => { selectChat(chat.id); setMobilePane('chat'); }}
                aria-current={isSelected ? 'true' : undefined}
                className={`conversation-item block w-full text-left p-4 border-b border-slate-100 cursor-pointer transition-colors duration-150 outline-none focus-visible:bg-slate-100 ${
                  isSelected
                    ? 'bg-brand-bg/50 shadow-[inset_3px_0_0_var(--color-brand)]'
                    : isUnanswered ? 'bg-blue-50/30 hover:bg-slate-50' : 'hover:bg-slate-50'
                }`}
              >
                <span className="flex justify-between items-start mb-1 gap-2">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className={`text-sm truncate ${isUnanswered ? 'text-slate-900 font-bold' : 'font-medium text-slate-800'}`}>
                      {chat.contactId}
                    </span>
                    {isUnanswered && !isSelected && (
                      <span className="w-2 h-2 shrink-0 rounded-full bg-blue-500 animate-pulse"></span>
                    )}
                  </span>
                  <span className={`text-xs shrink-0 tabular-nums ${isUnanswered ? 'text-blue-600 font-medium' : 'text-slate-400'}`}>{chat.time}</span>
                </span>
                <span className={`block text-xs truncate ${isUnanswered ? 'text-slate-700 font-medium' : 'text-slate-500'}`}>{chat.preview}</span>
                <span className="flex flex-wrap items-center gap-1.5 mt-2">
                  <span className={`text-[10px] px-2 py-0.5 rounded-full ${chat.channel === 'whatsapp' ? 'bg-green-100 text-green-700 font-medium' : 'bg-purple-100 text-purple-700 font-medium'}`}>
                    {chat.channel}
                  </span>
                  {chat.status === 'queue' && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold animate-pulse">
                      ⏳ Handoff
                    </span>
                  )}
                  {chat.status === 'bot' && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-brand-bg text-brand font-semibold">
                      🤖 AI Bot
                    </span>
                  )}
                  {chat.status === 'agent' && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                      👤 Handled
                    </span>
                  )}
                  {chat.status === 'closed' && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold">
                      ✓ Done
                    </span>
                  )}
                  <CategoryBadge category={chat.category} />
                  {isUnanswered ? (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold ml-auto">
                      Belum Dibalas
                    </span>
                  ) : (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 ml-auto">
                      Sudah Dibalas
                    </span>
                  )}
                </span>
              </button>
            )})
          )}
        </div>
      </div>

      {/* Chat Area */}
      <div className={`flex-1 min-w-0 flex flex-col bg-slate-50/50 ${mobilePane === 'list' ? '@max-3xl:hidden' : ''}`}>
        {isLoading ? (
          <>
            <div className="p-4 bg-white border-b border-slate-200 flex items-center gap-3" aria-hidden="true">
              <Skeleton className="w-10 h-10 rounded-full" />
              <div className="space-y-2">
                <Skeleton className="h-3.5 w-48" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
            <ThreadSkeleton />
            <div className="p-4 bg-white border-t border-slate-200" aria-hidden="true">
              <Skeleton className="h-11 w-full rounded-2xl" />
            </div>
          </>
        ) : activeChat ? (
          <>
            <div className="p-3 @3xl:p-4 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between shadow-sm z-10 gap-x-3 gap-y-2">
              <div className="flex flex-1 basis-0 items-center min-w-[8rem]">
                <button
                  type="button"
                  onClick={() => { setMobilePane('list'); setVisitorOverlayOpen(false); }}
                  aria-label={t('common', 'back')}
                  title={t('common', 'back')}
                  className="@3xl:hidden -ml-1 mr-1 p-1.5 shrink-0 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors"
                >
                  <ChevronLeft size={20} />
                </button>
                <div className="w-10 h-10 shrink-0 bg-brand-bg text-brand-hover rounded-full flex items-center justify-center mr-3 shadow-inner">
                  <User size={20} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-slate-800 truncate">
                    {activeChat.contactId}
                  </h3>
                  <div className="flex items-center gap-3">
                    <p className="text-xs text-slate-500 flex items-center mt-0.5">
                      <span className={`w-2 h-2 rounded-full mr-1.5 transition-colors ${activeChat.status === 'queue' ? 'bg-amber-400' : 'bg-green-500'}`}></span>
                      {activeChat.status === 'queue' ? t('inbox', 'waitingForAgent') : t('inbox', 'active')}
                    </p>
                    {activeChat.status === 'agent' && activeChat.assignedAgentName && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                        {t('inbox', 'handledBy')} <span className="font-medium text-slate-800">{activeChat.assignedAgentName}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
                <CategoryPicker
                  value={activeChat.category}
                  suggested={activeChat.suggestedCategory}
                  setByName={activeChat.categorySetByName}
                  onChange={(next) => handleCategoryChange(activeChat.id, next)}
                />
                {canManage && activeChat.status === 'agent' && (
                  <select
                    className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 text-xs rounded-lg outline-none cursor-pointer transition-colors hover:border-slate-400 focus-visible:ring-2 focus-visible:ring-brand/30"
                    value={activeChat.assignedAgentId || ''}
                    onChange={(e) => handleReassignChat(activeChat.id, e.target.value)}
                  >
                    <option value="" disabled>{t('inbox', 'transferTo')}</option>
                    {agents.map(agent => (
                      <option key={agent.id} value={agent.id}>{agent.name}</option>
                    ))}
                  </select>
                )}
                {activeChat.status === 'queue' && (
                  <button
                    onClick={() => handleClaimChat(activeChat.id)}
                    className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 active:scale-[0.98] text-white text-xs font-semibold rounded-lg transition-[background-color,transform] duration-150 shadow-sm flex items-center"
                  >
                    {t('inbox', 'takeConversation')}
                  </button>
                )}
                {activeChat.status === 'bot' && (
                  <button
                    onClick={() => handleClaimChat(activeChat.id)}
                    className="px-3.5 py-1.5 bg-brand-light hover:bg-brand active:scale-[0.98] text-white text-xs font-semibold rounded-lg transition-[background-color,transform] duration-150 shadow-sm flex items-center"
                  >
                    {t('inbox', 'aiIntervention')}
                  </button>
                )}
                {(activeChat.status === 'agent' || activeChat.status === 'queue') && (canManage || !isHandledByAnother(activeChat, userId)) && (
                  <button
                    onClick={() => handleCloseChat(activeChat.id)}
                    className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 text-xs font-semibold rounded-lg transition-[background-color,transform] duration-150 shadow-sm flex items-center border border-slate-300"
                  >
                    {t('inbox', 'closeConversation')}
                  </button>
                )}
              </div>
            </div>

            {categoryErrorChat === activeChat.id && (
              <div
                role="alert"
                className="mx-4 mt-3 flex items-center gap-2 rounded-lg bg-red-50 border border-red-100 px-3 py-2 text-xs text-red-700 animate-in fade-in slide-in-from-top-1 duration-200"
              >
                <AlertCircle size={14} className="shrink-0" />
                <span className="flex-1">{t('inbox', 'categoryFailed', "Couldn't change the team.")}</span>
                <button
                  type="button"
                  onClick={() => setCategoryErrorChat(null)}
                  aria-label={t('inbox', 'dismiss')}
                  className="p-0.5 rounded text-red-500 hover:bg-red-100"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            <div className="relative flex-1 min-h-0">
              <div
                ref={threadRef}
                onScroll={handleThreadScroll}
                className="absolute inset-0 p-6 overflow-y-auto space-y-4 scroll-thin [overflow-anchor:none]"
              >
                <style dangerouslySetInnerHTML={{__html: `
                  .chat-html-content .form-card { background: #f8fafc; padding: 12px; border-radius: 8px; border: 1px solid #e2e8f0; margin-top: 8px; }
                  .chat-html-content .form-card_label { font-size: 11px; font-weight: 600; color: #475569; margin-bottom: 4px; display: block; }
                  .chat-html-content .form-card_input { width: 100%; padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 12px; margin-bottom: 8px; outline: none; }
                  .chat-html-content .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
                  .chat-html-content .submit-btn { background: #3b82f6; color: white; border: none; border-radius: 6px; padding: 8px; width: 100%; font-size: 12px; font-weight: 600; cursor: pointer; margin-top: 4px; }
                  .chat-html-content .submit-btn:hover { background: #2563eb; }
                  .chat-html-content .form-card_input:disabled { color: #0f172a; background: #fff; opacity: 1; cursor: default; }
                  .chat-html-content button:disabled { cursor: default; }
                  .chat-html-content .submit-btn:disabled, .chat-html-content .submit-btn:disabled:hover { background: #cbd5e1; color: #475569; }
                  .chat-html-content .form-card_note { font-size: 11px; font-weight: 600; margin-top: 8px; }
                  .chat-html-content .form-card_note[data-state=submitted] { color: #047857; }
                  .chat-html-content .form-card_note[data-state=pending] { color: #b45309; }
                  .chat-html-content .card-title { font-weight: 600; color: #0f172a; }
                  .chat-html-content .cta-note { font-size: 12px; color: #64748b; margin-top: 6px; }
                  .chat-html-content a { color: #1d4ed8; text-decoration: underline; text-underline-offset: 2px; }
                  .bg-brand .chat-html-content a { color: inherit; }
                  .chat-html-content button[data-chosen] { background: var(--color-brand); color: #fff; border-color: var(--color-brand); }
                  .chat-html-content button[data-not-chosen] { opacity: 0.55; }
                  /* Brand (agent) bubble: bot markup uses brand-colored text, which vanishes on the brand background. */
                  .bg-brand .chat-html-content button { background: #fff; color: var(--color-brand); border-color: #fff; }
                  .bg-brand .chat-html-content button[data-chosen] { background: #fff; color: var(--color-brand); box-shadow: 0 0 0 2px #fbbf24; }
                  .bg-brand .chat-html-content .card-title { color: #fff; }
                  .bg-brand .chat-html-content .cta-note { color: rgb(255 255 255 / 0.75); }
                `}} />
                {activeChat.messages.length > 0 ? (
                  activeChat.messages.map(msg => {
                    const submission = msg.sender === 'user' ? parseFormSubmission(msg.text) : null;
                    const key = msg.key ?? msg.id;
                    const enter = baselineRef.current.ids.has(key) ? '' : ' animate-in fade-in slide-in-from-bottom-2 duration-200';

                    if (msg.sender === 'system') {
                      return (
                        <div key={key} className={`flex justify-center my-2${enter}`}>
                          <span className="text-xs bg-slate-200/80 text-slate-600 rounded-full px-3 py-1 font-medium">
                            {msg.text}
                          </span>
                        </div>
                      );
                    }

                    const isAgent = msg.sender === 'agent';
                    const isBot = msg.sender === 'bot';

                    return (
                      <div key={key} className={`flex ${isAgent ? 'justify-end' : 'justify-start'}${enter}`}>
                        <div className={`max-w-md min-w-0 p-3 rounded-2xl transition-opacity duration-200 ${msg.pending ? 'opacity-70' : ''} ${
                          isAgent
                            ? 'bg-brand text-white rounded-br-sm shadow-sm'
                            : isBot
                            ? 'bg-amber-50 border border-amber-100 text-slate-700 rounded-tl-sm shadow-sm'
                            : 'bg-white border border-slate-200 text-slate-700 rounded-tl-sm shadow-sm'
                        }`}>
                          {isBot && (
                            <div className="flex items-center gap-1 mb-1">
                              <span className="text-[9px] bg-amber-200 text-amber-800 font-bold px-1 py-0.5 rounded tracking-wide">
                                🤖 AI BOT
                              </span>
                            </div>
                          )}
                          {submission ? (
                            <FormSubmissionCard
                              submission={submission}
                              title={submission.kind === 'form' ? t('inbox', 'formSubmitted') : submission.title}
                            />
                          ) : (
                            <div
                              className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] chat-html-content"
                              dangerouslySetInnerHTML={{
                                __html: decorateInboxHtml(sanitizeMessageHtml(msg.text), messageContext.get(msg.id), formLabels),
                              }}
                            />
                          )}
                          <p className={`text-xs mt-1 tabular-nums ${isAgent ? 'text-white/70' : 'text-slate-400'}`}>
                            {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="flex justify-start">
                    <div className="max-w-md bg-white border border-slate-200 text-slate-700 p-3 rounded-2xl rounded-tl-sm shadow-sm">
                      <p className="text-sm">{t('inbox', 'noMessages')}</p>
                    </div>
                  </div>
                )}
              </div>

              {unseenCount > 0 && (
                <div className="absolute inset-x-0 bottom-4 flex justify-center pointer-events-none">
                  <button
                    type="button"
                    onClick={scrollToLatest}
                    className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-slate-900/90 text-white text-xs font-medium pl-3 pr-3.5 py-1.5 shadow-lg backdrop-blur transition-[background-color,transform] hover:bg-slate-900 active:scale-95 animate-in fade-in slide-in-from-bottom-2 duration-200"
                  >
                    <ChevronDown size={14} />
                    {t('inbox', 'newMessages')}
                    <span className="tabular-nums rounded-full bg-white/20 px-1.5">{unseenCount}</span>
                  </button>
                </div>
              )}
            </div>

            {renderComposerArea()}
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center flex-col text-slate-400 animate-in fade-in duration-300">
            <MessageSquare size={48} className="mb-4 opacity-20" />
            <p>{t('inbox', 'selectConversation')}</p>
          </div>
        )}
      </div>

      {/* Right Panel: Visitor Info */}
      {/* Narrow layout: the lead panel overlays the chat; tapping outside closes it. */}
      {visitorOverlayOpen && selectedChat && !isLoading && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => setVisitorOverlayOpen(false)}
          className="@6xl:hidden absolute inset-0 z-20 bg-slate-900/20 animate-in fade-in duration-200"
        />
      )}
      {(showVisitorPanel || visitorOverlayOpen) && selectedChat && !isLoading && (
        <div
          className={`w-72 shrink-0 border-l border-slate-200 flex-col overflow-y-auto scroll-thin bg-slate-50 animate-in fade-in slide-in-from-right-4 duration-200 @max-6xl:absolute @max-6xl:inset-y-0 @max-6xl:right-0 @max-6xl:z-30 @max-6xl:max-w-[90%] @max-6xl:shadow-xl ${
            visitorOverlayOpen ? 'flex' : 'hidden'
          } ${showVisitorPanel ? '@6xl:flex' : '@6xl:hidden'}`}
        >
          <div className="p-4 border-b border-slate-200 bg-white flex items-center justify-between">
            <h3 className="font-semibold text-slate-800 text-sm">Info Prospek</h3>
            {/* Two close buttons: each layout closes its own panel state. */}
            <button
              onClick={() => setVisitorOverlayOpen(false)}
              aria-label={t('inbox', 'hideLeadInfo')}
              title={t('inbox', 'hideLeadInfo')}
              className="@6xl:hidden p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded transition-colors"
            >
              <X size={14} />
            </button>
            <button
              onClick={() => setShowVisitorPanel(false)}
              aria-label={t('inbox', 'hideLeadInfo')}
              title={t('inbox', 'hideLeadInfo')}
              className="hidden @6xl:inline-flex p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded transition-colors"
            >
              <X size={14} />
            </button>
          </div>

          {visitorLoading ? (
            <VisitorPanelSkeleton />
          ) : !visitorInfo ? (
            <div className="p-6 text-center animate-in fade-in duration-200">
              <User size={32} className="mx-auto text-slate-200 mb-2" />
              <p className="text-xs text-slate-400">Data prospek belum tersedia.<br />Akan muncul setelah ada percakapan.</p>
            </div>
          ) : (
            <div className="flex-1 p-4 space-y-4 animate-in fade-in duration-200">
              {/* Avatar + Identity */}
              <div className="bg-white rounded-xl p-4 border border-slate-200 text-center">
                <div className="w-14 h-14 bg-brand-bg text-brand-hover rounded-full flex items-center justify-center mx-auto mb-3 text-xl font-bold">
                  {visitorInfo.name ? visitorInfo.name.charAt(0).toUpperCase() : '?'}
                </div>
                <p className="font-bold text-slate-800 text-sm">{visitorInfo.name || 'Prospek Anonim'}</p>
                {visitorInfo.email && <p className="text-xs text-slate-500 flex items-center justify-center gap-1 mt-1"><Mail size={10} /> {visitorInfo.email}</p>}
                {visitorInfo.phone && <p className="text-xs text-slate-500 flex items-center justify-center gap-1 mt-0.5"><Phone size={10} /> {visitorInfo.phone}</p>}
              </div>

              {/* Lead Score */}
              <div className="bg-white rounded-xl p-4 border border-slate-200">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">Status Prospek</p>
                <div className="flex items-center justify-between mb-2">
                  <span className={`text-xs px-2 py-1 rounded-full font-semibold ${getLeadBadge(visitorInfo.leadClassification || 'cold').color}`}>
                    {getLeadBadge(visitorInfo.leadClassification || 'cold').label}
                  </span>
                  <span className="text-sm font-bold text-slate-700">{visitorInfo.leadScore || 0} pts</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2">
                  <div
                    className="bg-gradient-to-r from-brand to-orange-400 h-2 rounded-full transition-all"
                    style={{ width: `${Math.min(100, visitorInfo.leadScore || 0)}%` }}
                  />
                </div>
                {visitorInfo.topicsDiscussed?.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {visitorInfo.topicsDiscussed.map((topic: string) => (
                      <span key={topic} className="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">{topic}</span>
                    ))}
                  </div>
                )}
              </div>

              {/* Location + Device */}
              {(visitorInfo.city || visitorInfo.country || visitorInfo.deviceType || visitorInfo.browserName) && (
                <div className="bg-white rounded-xl p-4 border border-slate-200">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">Perangkat & Lokasi</p>
                  <div className="space-y-2">
                    {(visitorInfo.city || visitorInfo.country) && (
                      <div className="flex items-center gap-2">
                        <MapPin size={12} className="text-slate-400 shrink-0" />
                        <span className="text-xs text-slate-600">{[visitorInfo.city, visitorInfo.country].filter(Boolean).join(', ')}</span>
                      </div>
                    )}
                    {visitorInfo.latitude && visitorInfo.longitude && (
                      <a
                        href={`https://www.google.com/maps?q=${visitorInfo.latitude},${visitorInfo.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[10px] text-brand hover:underline flex items-center gap-1"
                      >
                        <Globe size={10} /> Lihat di Maps
                      </a>
                    )}
                    {visitorInfo.deviceType && (
                      <div className="flex items-center gap-2">
                        {visitorInfo.deviceType === 'mobile' ? <Smartphone size={12} className="text-slate-400" /> : <Monitor size={12} className="text-slate-400" />}
                        <span className="text-xs text-slate-600 capitalize">{visitorInfo.deviceType} · {visitorInfo.browserName || ''} {visitorInfo.os ? `· ${visitorInfo.os}` : ''}</span>
                      </div>
                    )}
                    {visitorInfo.referrerUrl && (
                      <div className="flex items-start gap-2">
                        <ChevronRight size={12} className="text-slate-400 shrink-0 mt-0.5" />
                        <span className="text-[10px] text-slate-500 break-all">{visitorInfo.referrerUrl}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Custom Metadata from Extractors */}
              {visitorInfo.metadata && typeof visitorInfo.metadata === 'object' && !Array.isArray(visitorInfo.metadata) && Object.keys(visitorInfo.metadata).length > 0 && (
                <div className="bg-white rounded-xl p-4 border border-slate-200">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">Data Tambahan (Kustom)</p>
                  <div className="space-y-2">
                    {Object.entries(visitorInfo.metadata as Record<string, string>).map(([key, value]) => (
                      <div key={key} className="flex justify-between items-start gap-2">
                        <span className="text-xs text-slate-500 font-medium capitalize shrink-0">{key.replace(/_/g, ' ')}:</span>
                        <span className="text-xs text-slate-800 font-semibold text-right">{String(value)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Sessions Summary */}
              <div className="bg-white rounded-xl p-4 border border-slate-200">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">Riwayat Interaksi</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="text-center">
                    <p className="text-lg font-bold text-brand">{visitorInfo.sessions || 0}</p>
                    <p className="text-[10px] text-slate-500">Sesi</p>
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-bold text-slate-700">{visitorInfo.messageCount || 0}</p>
                    <p className="text-[10px] text-slate-500">Pesan</p>
                  </div>
                </div>
                <p className="text-[10px] text-slate-400 mt-3 text-center">
                  Terakhir aktif: {visitorInfo.lastSeenAt ? new Date(visitorInfo.lastSeenAt).toLocaleString('id-ID') : '-'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Toggle buttons when the panel is hidden: the overlay one below @6xl, the inline one above. */}
      {!visitorOverlayOpen && selectedChat && !isLoading && (
        <button
          onClick={() => setVisitorOverlayOpen(true)}
          className={`@6xl:hidden absolute right-0 top-1/2 -translate-y-1/2 z-10 bg-white border border-slate-200 shadow-md rounded-l-lg p-2 text-slate-500 hover:text-brand hover:border-brand transition-colors animate-in fade-in slide-in-from-right-2 duration-200 ${
            mobilePane === 'list' ? '@max-3xl:hidden' : ''
          }`}
          title={t('inbox', 'showLeadInfo')}
          aria-label={t('inbox', 'showLeadInfo')}
        >
          <User size={16} />
        </button>
      )}
      {!showVisitorPanel && selectedChat && !isLoading && (
        <button
          onClick={() => setShowVisitorPanel(true)}
          className="hidden @6xl:block absolute right-0 top-1/2 -translate-y-1/2 z-10 bg-white border border-slate-200 shadow-md rounded-l-lg p-2 text-slate-500 hover:text-brand hover:border-brand transition-colors animate-in fade-in slide-in-from-right-2 duration-200"
          title={t('inbox', 'showLeadInfo')}
          aria-label={t('inbox', 'showLeadInfo')}
        >
          <User size={16} />
        </button>
      )}
    </div>
  );
}
