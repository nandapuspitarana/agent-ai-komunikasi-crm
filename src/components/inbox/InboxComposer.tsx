'use client';

import React, { useLayoutEffect, useRef } from 'react';
import { Loader2, PanelRight, Send } from 'lucide-react';

const MAX_HEIGHT = 160;

interface InboxComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  sending: boolean;
  placeholder: string;
  sendLabel: string;
  templatesLabel: string;
  templatesOpen: boolean;
  onToggleTemplates: () => void;
  /** Changes when the open conversation changes, so focus follows the agent to the new thread. */
  conversationKey: string;
}

/**
 * Message box that grows with its text. Enter sends, Shift+Enter starts a new line, and
 * Enter while an IME is composing (e.g. Chinese/Korean input) is left to the IME.
 */
export function InboxComposer({
  value,
  onChange,
  onSend,
  sending,
  placeholder,
  sendLabel,
  templatesLabel,
  templatesOpen,
  onToggleTemplates,
  conversationKey,
}: InboxComposerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden';
  }, [value]);

  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [conversationKey]);

  const canSend = value.trim().length > 0 && !sending;

  return (
    <div className="flex items-end gap-1 bg-slate-100 rounded-2xl pl-4 pr-1.5 py-1.5 border border-transparent transition-colors duration-150 focus-within:bg-white focus-within:border-slate-300 focus-within:shadow-sm">
      <textarea
        ref={ref}
        rows={1}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (canSend) onSend();
          }
        }}
        className="flex-1 resize-none bg-transparent border-none focus:ring-0 text-sm leading-6 outline-none py-1.5 scroll-thin"
      />
      <button
        type="button"
        onClick={onToggleTemplates}
        aria-pressed={templatesOpen}
        className={`p-2 rounded-full transition-colors duration-150 ${
          templatesOpen ? 'text-brand bg-brand-bg' : 'text-slate-500 hover:text-brand hover:bg-slate-200/60'
        }`}
        title={templatesLabel}
        aria-label={templatesLabel}
      >
        <PanelRight size={18} />
      </button>
      <button
        type="button"
        onClick={onSend}
        disabled={!canSend}
        aria-label={sendLabel}
        title={sendLabel}
        className="p-2 bg-brand text-white rounded-full transition-[background-color,transform,opacity] duration-150 hover:bg-brand-hover active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100"
      >
        {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} className="ml-0.5" />}
      </button>
    </div>
  );
}
