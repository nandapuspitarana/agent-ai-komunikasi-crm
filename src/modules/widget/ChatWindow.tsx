'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { supabase, setRealtimeTokenSource, fetchRealtimeToken } from '@/lib/supabase-client';
import { useTranslation } from '@/lib/i18n/I18nContext';
import { ChatUI, ChatMessageData, SessionStatus } from '@/components/chat/ChatUI';

interface ChatWindowProps {
  tenantId: string;
  primaryColor?: string;
  botName?: string;
  botLogo?: string | null;
  userEmail?: string;
  userName?: string;
  userCompany?: string;
}

export function ChatWindow({ 
  tenantId: propTenantId, 
  primaryColor = '#2563eb', 
  botName = 'Support Bot',
  botLogo = null,
  userEmail: propUserEmail,
  userName: propUserName,
  userCompany: propUserCompany,
}: ChatWindowProps) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<ChatMessageData[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isConnected, setIsConnected] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('bot');
  const [serverSessionId, setServerSessionId] = useState<string | null>(null);
  const [showReviewForm, setShowReviewForm] = useState(false);
  const [rating, setRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [showContactForm, setShowContactForm] = useState(false);
  const [isSubmittingContactForm, setIsSubmittingContactForm] = useState(false);

  const localSessionId = useRef<string>(`widget_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`);
  
  const getUserProfile = () => {
    if (typeof window === 'undefined') {
      return {
        email: propUserEmail || '',
        name: propUserName || '',
        company: propUserCompany || '',
      };
    }
    const params = new URLSearchParams(window.location.search);
    const cfg = (window as any).CRM_AGENT_CONFIG || {};
    return {
      email: propUserEmail || params.get('email') || params.get('userEmail') || cfg.email || cfg.userEmail || '',
      name: propUserName || params.get('userName') || params.get('name') || cfg.name || cfg.userName || '',
      company: propUserCompany || params.get('company') || params.get('companyName') || cfg.company || cfg.companyName || '',
      emailCenter: params.get('email_center') || params.get('emailCenter') || params.get('centre_email') || cfg.email_center || cfg.emailCenter || cfg.centre_email || '',
    };
  };

  const [userProfile, setUserProfile] = useState(getUserProfile);
  
  const getTenantId = () => {
    if (typeof window === 'undefined') return propTenantId;
    const params = new URLSearchParams(window.location.search);
    return params.get('tenantId') || propTenantId || 'demo-tenant-1234';
  };
  
  const tenantId = getTenantId();

  // When embedded externally (e.g. WordPress), API calls must use absolute URL
  const getApiBase = () => {
    if (typeof window !== 'undefined' && (window as any).CRM_AGENT_CONFIG?.apiUrl) {
      return (window as any).CRM_AGENT_CONFIG.apiUrl.replace(/\/$/, '');
    }
    return ''; // same-origin (when loaded from CRM itself)
  };
  const apiBase = getApiBase();

  const addMessage = useCallback((text: string, sender: ChatMessageData['sender'], avatar?: string, options?: string[], createdAt?: string | Date) => {
    setMessages(prev => {
      const isDuplicate = prev.slice(-3).some(m => 
        m.sender === sender && m.text.trim() === text.trim()
      );
      if (isDuplicate) return prev;
      return [...prev, { 
        id: Date.now() + Math.random(), 
        text, 
        sender, 
        avatar, 
        options,
        createdAt: createdAt || new Date().toISOString()
      }];
    });
  }, []);

  const [widgetConfig, setWidgetConfig] = useState({
    name: botName,
    tenantName: 'CRM Support',
    language: 'en',
    primaryColor: primaryColor,
    logo: botLogo,
    botAvatarUrl: null as string | null,
    humanHandoffEnabled: true,
    fallbackEmail: null as string | null,
    contactForm: null as any,
  });

  useEffect(() => {
    fetch(`${apiBase}/api/widget/config?tenantId=${tenantId}`)
      .then(res => res.json())
      .then(data => {
        if (!data.error) {
          setWidgetConfig(prev => ({
            ...prev,
            name: data.botName || prev.name,
            tenantName: data.tenantName || prev.tenantName,
            language: data.language || prev.language || 'en',
            primaryColor: data.primaryColor || prev.primaryColor,
            logo: data.logoUrl || prev.logo,
            botAvatarUrl: data.botAvatarUrl || null,
            humanHandoffEnabled: data.humanHandoffEnabled ?? true,
            fallbackEmail: data.fallbackEmail || null,
            contactForm: data.contactForm || null,
          }));
          
          if (data.welcomeMessage) {
            setMessages([{ 
              id: 1, 
              text: data.welcomeMessage, 
              sender: 'bot',
              options: data.welcomeMessageOptions && data.welcomeMessageOptions.length > 0 ? data.welcomeMessageOptions : undefined
            }]);
          }

          // Request Geolocation if enabled
          if (data.layer1_geolocation && navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
              (position) => {
                const { latitude, longitude } = position.coords;
                // Send to backend silently
                fetch(`${apiBase}/api/widget/visitor/geo`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    tenantId,
                    contactId: localSessionId.current,
                    latitude,
                    longitude
                  })
                }).catch(err => console.error('Geo API error:', err));
              },
              (error) => {
                console.warn('Geolocation permission denied or failed:', error.message);
              },
              { timeout: 10000, maximumAge: 60000 }
            );
          }
        }
      })
      .catch(err => console.error('Error fetching widget config:', err));

    setIsConnected(true);
  }, [tenantId, addMessage, t]);

  useEffect(() => {
    if (!serverSessionId) return;

    console.log('[Widget] Subscribing to channel:', `session_${serverSessionId}`);
    const channel = supabase.channel(`session_${serverSessionId}`);

    channel
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'crm',
          table: 'crm_agent_Message',
          filter: `sessionId=eq.${serverSessionId}`,
        },
        (payload) => {
          const newMsg = payload.new as any;
          if (newMsg.sessionId !== serverSessionId) return;
          if (newMsg.senderType === 'user') return;
          
          if (newMsg.senderType === 'bot') {
            addMessage(newMsg.content, 'bot', undefined, undefined, newMsg.createdAt);
            setIsSending(false);
          } else if (newMsg.senderType === 'agent') {
            addMessage(newMsg.content, 'agent', undefined, undefined, newMsg.createdAt);
          } else if (newMsg.senderType === 'system') {
            addMessage(newMsg.content, 'system', undefined, undefined, newMsg.createdAt);
          }
        }
      )
      // (Public 'broadcast' listener removed: the server never sends broadcasts,
      // and anyone who knew the channel name could inject fake replies.)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'crm',
          table: 'crm_agent_ChatSession',
          filter: `id=eq.${serverSessionId}`,
        },
        (payload) => {
          const updatedSession = payload.new as any;
          if (updatedSession.id !== serverSessionId) return;
          
          if (updatedSession.status === 'agent') {
            setSessionStatus('agent');
          } else if (updatedSession.status === 'closed') {
            setSessionStatus('closed');
            setShowReviewForm(true);
          } else if (updatedSession.status === 'queue') {
            setSessionStatus('queue');
          }
        }
      );

    // The realtime token only covers this chat session (RLS), so subscribe
    // after it has been applied.
    let cancelled = false;
    setRealtimeTokenSource(`widget:${serverSessionId}`, () =>
      fetchRealtimeToken(`${apiBase}/api/widget/realtime-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId, sessionId: serverSessionId }),
      })
    )
      .then(() => {
        if (cancelled) return;
        channel.subscribe((status, err) => {
          console.log('[Widget] Channel status changed:', status, err);
        });
      })
      .catch((err) => console.error('[Widget] Realtime auth failed:', err));

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [serverSessionId, addMessage, t, apiBase, tenantId]);

  const isSendingRef = useRef(false);

  // displayText: what the visitor's bubble shows when it differs from what is sent (a quick-reply button sends
  // its value, e.g. "City Directory: Jakarta", but the visitor clicked "Jakarta")
  const sendMessage = async (messageText: string, displayText?: string) => {
    if (!messageText.trim() || isSendingRef.current) return;

    isSendingRef.current = true;
    setIsSending(true);
    addMessage(displayText?.trim() || messageText, 'user');
    setInputValue('');

    try {
      const response = await fetch(`${apiBase}/api/widget/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: serverSessionId,
          tenantId,
          message: messageText,
          displayText: displayText?.trim() || undefined,
          contactId: localSessionId.current,
          channel: 'widget',
          email_center: userProfile.emailCenter || undefined,
        }),
      });

      const data = await response.json();

      if (response.ok) {
        if (data.sessionId && !serverSessionId) {
          setServerSessionId(data.sessionId);
        }
        if (data.reply && sessionStatus === 'bot') {
          addMessage(data.reply, 'bot', undefined, data.options);
          setIsSending(false);
        }
        if (data.handoffOccurred) {
          setSessionStatus('queue');
          if (data.reply && sessionStatus !== 'bot') {
             addMessage(data.reply, 'bot', undefined, data.options);
          }
          addMessage(t('chatWidget', 'queueMessage'), 'system');
          setIsSending(false);
        }
        if (data.status === 'agent') {
          setSessionStatus('agent');
          setIsSending(false);
        }
      } else {
        addMessage(t('chatWidget', 'errorOccurred'), 'system');
      }
    } catch (error) {
      console.error('Error sending message:', error);
      addMessage(t('chatWidget', 'noConnection'), 'system');
    } finally {
      isSendingRef.current = false;
      setIsSending(false);
    }
  };

  const handleRequestHumanAgent = () => {
    if (sessionStatus !== 'bot') return;
    if (widgetConfig.humanHandoffEnabled === false) {
      const targetEmail = userProfile.emailCenter || widgetConfig.fallbackEmail;
      if (widgetConfig.contactForm?.enabled === false && targetEmail) {
        window.location.href = `mailto:${targetEmail}`;
        return;
      }
      if (targetEmail || widgetConfig.contactForm) {
        setShowContactForm(true);
        return;
      }
    }
    const isId = String(widgetConfig.language || '').toLowerCase().startsWith('id');
    sendMessage(isId ? 'Saya ingin bicara dengan agen manusia' : 'I would like to speak with a human agent');
  };

  const handleSubmitContactForm = async ({ category, description }: { category: string; description: string }) => {
    setIsSubmittingContactForm(true);
    const isId = String(widgetConfig.language || '').toLowerCase().startsWith('id');
    try {
      const res = await fetch(`${apiBase}/api/widget/contact-submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId,
          sessionId: serverSessionId,
          contactId: localSessionId.current,
          category,
          description,
          email: userProfile.email,
          name: userProfile.name,
          company: userProfile.company,
          language: widgetConfig.language,
          email_center: userProfile.emailCenter || undefined,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        if (data.sessionId && !serverSessionId) {
          setServerSessionId(data.sessionId);
        }
        setShowContactForm(false);
        const userSummary = data.userMessage || (isId
          ? [
              `📝 [Laporan Masalah ke Perusahaan]`,
              `• Kategori: ${category}`,
              userProfile.company ? `• Perusahaan: ${userProfile.company}` : null,
              `• Deskripsi: ${description}`,
            ].filter(Boolean).join('\n')
          : [
              `📝 [Inquiry / Issue Report to Company]`,
              `• Category: ${category}`,
              userProfile.company ? `• Company: ${userProfile.company}` : null,
              `• Description: ${description}`,
            ].filter(Boolean).join('\n'));
        addMessage(userSummary, 'user');

        const botReply = data.botReply || (isId
          ? t('chatWidget', 'formSuccess', 'Terima kasih! Pesan dan laporan Anda telah kami teruskan ke tim perusahaan.')
          : t('chatWidget', 'formSuccessEn', 'Thank you! Your message and report has been forwarded to our team.'));
        addMessage(botReply, 'bot');
      } else {
        addMessage(t('chatWidget', 'errorOccurred'), 'system');
      }
    } catch (err) {
      console.error('[ChatWindow] Error submitting contact form:', err);
      addMessage(t('chatWidget', 'noConnection'), 'system');
    } finally {
      setIsSubmittingContactForm(false);
    }
  };

  const sendMessageRef = useRef(sendMessage);
  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  useEffect(() => {
    const handleWindowMessage = async (event: MessageEvent) => {
      if (event.data?.type === 'widget_quick_reply' && event.data?.text) {
        sendMessageRef.current(event.data.text, typeof event.data.label === 'string' ? event.data.label : undefined);
      } else if (event.data?.type === 'widget_form_submit' && event.data?.payload && typeof event.data.payload === 'object') {
        try {
          const loadingMsg = event.data.loadingMessage || t('chatWidget', 'submittingForm', 'Submitting your details...');
          addMessage(loadingMsg, 'system');
          const res = await fetch(`${apiBase}/api/widget/form-proxy`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: typeof event.data.url === 'string' ? event.data.url : '',
              payload: event.data.payload,
              sessionId: serverSessionId,
              tenantId: tenantId
            })
          });
          if (res.ok) {
            const formSummary = Object.entries(event.data.payload)
              .map(([key, value]) => `- ${key}: ${value}`)
              .join('\n');
            addMessage(`📝 [Form Submitted]\n${formSummary}`, 'user');

            const successMsg = event.data.successMessage || t('chatWidget', 'formSuccess', 'Thank you! Your request has been submitted successfully. Our team will contact you soon.');
            addMessage(successMsg, 'bot');
          } else {
            const errorMsg = event.data.errorMessage || t('chatWidget', 'formError', 'Failed to submit form. Please try again later.');
            addMessage(errorMsg, 'system');
          }
        } catch (err) {
          const connectErrorMsg = event.data.connectionErrorMessage || t('chatWidget', 'formConnectionError', 'Error submitting form. Please check your connection.');
          addMessage(connectErrorMsg, 'system');
        }
      }
    };

    window.addEventListener('message', handleWindowMessage);
    return () => window.removeEventListener('message', handleWindowMessage);
  }, [addMessage, serverSessionId, tenantId, t]);

  const submitReview = async () => {
    if (!serverSessionId || rating === 0) return;
    setIsSending(true);
    try {
      const res = await fetch(`${apiBase}/api/chat/sessions/${serverSessionId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, review: reviewText }),
      });
      if (res.ok) {
        setReviewSubmitted(true);
        setShowReviewForm(false);
      }
    } catch (error) {
      console.error('Error submitting review', error);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <ChatUI
      messages={messages}
      isTyping={isSending}
      status={sessionStatus}
      isConnected={isConnected}
      config={widgetConfig}
      inputValue={inputValue}
      onInputChange={setInputValue}
      onSendMessage={sendMessage}
      onTalkToAgent={handleRequestHumanAgent}
      showReviewForm={showReviewForm}
      reviewSubmitted={reviewSubmitted}
      rating={rating}
      onRatingChange={setRating}
      reviewText={reviewText}
      onReviewTextChange={setReviewText}
      onSubmitReview={submitReview}
      showContactForm={showContactForm}
      onCloseContactForm={() => setShowContactForm(false)}
      onSubmitContactForm={handleSubmitContactForm}
      userProfile={userProfile}
      isSubmittingContactForm={isSubmittingContactForm}
    />
  );
}
