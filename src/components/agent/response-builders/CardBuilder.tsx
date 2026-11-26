'use client';

import React, { useId, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  buildCardHtml,
  cardHasManualEdits,
  normalizeCardUrl,
  parseCardHtml,
  type CardFields,
} from './responseHtml';

interface CardBuilderProps {
  activeIntentData: any;
  onUpdate: (field: string, value: any) => void;
}

const DEFAULT_CTA = 'Next, you can continue with the recommended action or ask a question.';

type CardErrors = Partial<Record<keyof CardFields, string>>;

const inputClass = (invalid: boolean) =>
  `w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-amber-500 outline-none text-sm bg-white ${
    invalid ? 'border-red-500' : 'border-slate-300'
  }`;

// Mounted with `key={intent id}` so the fields start from the saved card of each intent.
export const CardBuilder: React.FC<CardBuilderProps> = ({ activeIntentData, onUpdate }) => {
  const id = useId();
  const answer: string = activeIntentData?.answer ?? '';
  const [fields, setFields] = useState<CardFields>(
    () => parseCardHtml(answer) ?? { title: '', desc: '', url: '', cta: DEFAULT_CTA },
  );
  const [errors, setErrors] = useState<CardErrors>({});
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [clearedAnswer, setClearedAnswer] = useState<string | null>(null);

  const setField = (key: keyof CardFields, value: string) => {
    setFields((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const validate = (): boolean => {
    const next: CardErrors = {};
    if (!fields.title.trim()) next.title = 'Enter a card title.';
    if (!fields.desc.trim()) next.desc = 'Enter a description.';
    if (fields.url.trim() && !normalizeCardUrl(fields.url)) {
      next.url = 'Enter a full link starting with https:// (or mailto:).';
    }
    setErrors(next);
    if (Object.keys(next).length) {
      const first = (['title', 'desc', 'url'] as const).find((k) => next[k]);
      document.getElementById(`${id}-${first}`)?.focus();
      return false;
    }
    return true;
  };

  const generate = (force: boolean) => {
    if (!validate()) return;
    if (!force && cardHasManualEdits(answer)) {
      setConfirmOverwrite(true);
      return;
    }
    setConfirmOverwrite(false);
    setClearedAnswer(null);
    onUpdate('answer', buildCardHtml(fields));
  };

  const errorProps = (key: keyof CardFields) =>
    errors[key] ? { 'aria-invalid': true, 'aria-describedby': `${id}-${key}-error` } : {};

  const errorText = (key: keyof CardFields) =>
    errors[key] ? (
      <p id={`${id}-${key}-error`} className="text-xs text-red-600 mt-1">
        {errors[key]}
      </p>
    ) : null;

  return (
    <div className="space-y-4">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-base" aria-hidden="true">🃏</span>
          <p className="text-xs font-bold text-amber-800 uppercase tracking-wider">Card Builder</p>
        </div>
        <div className="space-y-3">
          <div>
            <label htmlFor={`${id}-title`} className="block text-xs font-semibold text-slate-700 mb-1">
              Card Title <span className="text-red-600" aria-hidden="true">*</span>
            </label>
            <input
              id={`${id}-title`}
              type="text"
              required
              className={inputClass(!!errors.title)}
              value={fields.title}
              onChange={(e) => setField('title', e.target.value)}
              placeholder="e.g. Axiata Tower (Kuala Lumpur) - Private Office"
              {...errorProps('title')}
            />
            {errorText('title')}
          </div>
          <div>
            <label htmlFor={`${id}-desc`} className="block text-xs font-semibold text-slate-700 mb-1">
              Description <span className="text-red-600" aria-hidden="true">*</span>
            </label>
            <textarea
              id={`${id}-desc`}
              rows={3}
              required
              className={`${inputClass(!!errors.desc)} resize-y`}
              value={fields.desc}
              onChange={(e) => setField('desc', e.target.value)}
              placeholder="e.g. Our private offices are available on flexible hourly to monthly options..."
              {...errorProps('desc')}
            />
            {errorText('desc')}
          </div>
          <div>
            <label htmlFor={`${id}-url`} className="block text-xs font-semibold text-slate-700 mb-1">
              Link URL <span className="text-slate-500 font-normal">(optional)</span>
            </label>
            <input
              id={`${id}-url`}
              type="url"
              className={inputClass(!!errors.url)}
              value={fields.url}
              onChange={(e) => setField('url', e.target.value)}
              placeholder="https://www.ceosuite.com/locations/..."
              {...errorProps('url')}
            />
            {errorText('url')}
          </div>
          <div>
            <label htmlFor={`${id}-cta`} className="block text-xs font-semibold text-slate-700 mb-1">
              CTA / Footer Note <span className="text-slate-500 font-normal">(optional)</span>
            </label>
            <input
              id={`${id}-cta`}
              type="text"
              className={inputClass(false)}
              value={fields.cta}
              onChange={(e) => setField('cta', e.target.value)}
              placeholder={DEFAULT_CTA}
            />
          </div>

          {confirmOverwrite ? (
            <div role="alert" className="rounded-lg border border-amber-300 bg-white p-3 space-y-2">
              <p className="text-sm text-slate-800">
                The HTML below was edited by hand. Generating replaces those edits with the fields above.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => generate(true)}
                  className="cursor-pointer min-h-11 px-4 bg-amber-700 hover:bg-amber-800 text-white rounded-lg text-sm font-bold transition-colors"
                >
                  Replace HTML
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOverwrite(false)}
                  className="cursor-pointer min-h-11 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-lg text-sm font-semibold transition-colors"
                >
                  Keep my edits
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => generate(false)}
              className="cursor-pointer w-full min-h-11 bg-amber-700 hover:bg-amber-800 text-white rounded-lg text-sm font-bold transition-colors flex items-center justify-center gap-2"
            >
              <span aria-hidden="true">✨</span> Generate Card HTML
            </button>
          )}
        </div>
      </div>

      {/* Generated HTML preview + raw editor */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <label htmlFor={`${id}-html`} className="block text-xs font-semibold text-slate-500 uppercase tracking-wider">
            Generated HTML <span className="text-slate-500 font-normal normal-case">(editable)</span>
          </label>
          {answer && (
            <button
              type="button"
              onClick={() => {
                setClearedAnswer(answer);
                setConfirmOverwrite(false);
                onUpdate('answer', '');
              }}
              className="cursor-pointer min-h-11 px-3 text-xs font-semibold text-red-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
            >
              Clear
            </button>
          )}
        </div>
        {clearedAnswer !== null && !answer && (
          <div role="status" className="flex items-center gap-2 mb-2 text-xs text-slate-700">
            HTML cleared.
            <button
              type="button"
              onClick={() => {
                onUpdate('answer', clearedAnswer);
                setClearedAnswer(null);
              }}
              className="cursor-pointer min-h-11 px-3 font-semibold text-brand hover:bg-brand-bg rounded-lg underline"
            >
              Undo
            </button>
          </div>
        )}
        <textarea
          id={`${id}-html`}
          rows={4}
          className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-amber-500 outline-none text-xs bg-slate-800 text-green-300 font-mono resize-y"
          value={answer}
          onChange={(e) => onUpdate('answer', e.target.value)}
          placeholder="HTML will appear here after clicking 'Generate Card HTML'..."
        />
        {answer && (
          <div className="mt-2">
            <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Preview</p>
            <div
              className="p-3 border border-slate-200 rounded-xl bg-white text-sm"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(answer) }}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default CardBuilder;
