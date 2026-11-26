'use client';

import React, { useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  buildFormHtml,
  formHasManualEdits,
  normalizeWebhookUrl,
  parseFormHtml,
  type FormFieldDef,
} from './responseHtml';

export type FormFieldRow = FormFieldDef;

export const EMPTY_FORM_FIELD: FormFieldRow = { label: '', placeholder: '', type: 'text', required: false };

interface FormBuilderProps {
  activeIntentData: any;
  onUpdate: (field: string, value: any) => void;
  formFieldRows: FormFieldRow[];
  setFormFieldRows: React.Dispatch<React.SetStateAction<FormFieldRow[]>>;
}

const inputClass = (invalid: boolean) =>
  `w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-brand-light outline-none text-sm bg-white ${
    invalid ? 'border-red-500' : 'border-brand/30'
  }`;

const rowInputClass =
  'px-2.5 py-1.5 border border-brand/30 rounded-lg focus:ring-2 focus:ring-brand-light outline-none text-sm bg-white w-full';

// Mounted with `key={intent id}`: intro and webhook start from the saved form, and the
// field rows are loaded from it by the builder page.
export const FormBuilder: React.FC<FormBuilderProps> = ({
  activeIntentData,
  onUpdate,
  formFieldRows,
  setFormFieldRows,
}) => {
  const id = useId();
  const answer: string = activeIntentData?.answer ?? '';
  const [saved] = useState(() => parseFormHtml(answer));
  const [intro, setIntro] = useState(saved?.intro ?? '');
  const [webhookUrl, setWebhookUrl] = useState(saved?.webhookUrl ?? '');
  const [errors, setErrors] = useState<{ fields?: string; webhook?: string }>({});
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  const updateRow = (i: number, patch: Partial<FormFieldRow>) => {
    setFormFieldRows(formFieldRows.map((f, j) => (j === i ? { ...f, ...patch } : f)));
    if (errors.fields && patch.label?.trim()) setErrors((e) => ({ ...e, fields: undefined }));
  };

  const validate = (): boolean => {
    const next: typeof errors = {};
    if (!formFieldRows.some((f) => f.label.trim())) next.fields = 'Add at least one field with a label.';
    if (webhookUrl.trim() && !normalizeWebhookUrl(webhookUrl)) {
      next.webhook = 'Enter a full URL starting with https://';
    }
    setErrors(next);
    if (next.fields) document.getElementById(`${id}-label-0`)?.focus();
    else if (next.webhook) document.getElementById(`${id}-webhook`)?.focus();
    return !next.fields && !next.webhook;
  };

  const generate = (force: boolean) => {
    if (!validate()) return;
    if (!force && formHasManualEdits(answer)) {
      setConfirmOverwrite(true);
      return;
    }
    setConfirmOverwrite(false);
    onUpdate('answer', buildFormHtml({ intro, fields: formFieldRows, webhookUrl }));
  };

  return (
    <div className="space-y-4">
      <div className="bg-brand-bg/60 p-4 rounded-xl border border-brand/20">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-base" aria-hidden="true">📋</span>
            <p className="text-xs font-bold text-brand uppercase tracking-wider">Form Builder</p>
          </div>
          <button
            type="button"
            onClick={() => setFormFieldRows([...formFieldRows, { ...EMPTY_FORM_FIELD }])}
            className="cursor-pointer min-h-11 flex items-center gap-1 text-xs font-semibold text-brand hover:text-brand-hover px-3 rounded-lg hover:bg-brand-bg/80 border border-brand/30 transition-colors"
          >
            <Plus size={14} aria-hidden="true" /> Add Field
          </button>
        </div>
        <div className="space-y-3">
          <div>
            <label htmlFor={`${id}-intro`} className="block text-xs font-semibold text-slate-700 mb-1">
              Intro Message
            </label>
            <input
              id={`${id}-intro`}
              type="text"
              className={inputClass(false)}
              value={intro}
              onChange={(e) => setIntro(e.target.value)}
              placeholder="e.g. Please fill in the form below:"
            />
          </div>

          {/* Field rows */}
          <div className="space-y-2" role="group" aria-labelledby={`${id}-fields-title`}>
            <p id={`${id}-fields-title`} className="sr-only">Form fields</p>
            {/* Column headers (each input also carries its own aria-label) */}
            <div className="grid grid-cols-[1fr_1fr_100px_44px_44px] gap-2 items-center" aria-hidden="true">
              <span className="text-[11px] font-bold text-brand uppercase tracking-wider">Label</span>
              <span className="text-[11px] font-bold text-brand uppercase tracking-wider">Placeholder</span>
              <span className="text-[11px] font-bold text-brand uppercase tracking-wider">Type</span>
              <span className="text-[11px] font-bold text-brand uppercase tracking-wider text-center">Req</span>
              <span />
            </div>
            {formFieldRows.map((field, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_100px_44px_44px] gap-2 items-center">
                <input
                  id={`${id}-label-${i}`}
                  type="text"
                  aria-label={`Field ${i + 1} label`}
                  className={`${rowInputClass} ${errors.fields && i === 0 ? 'border-red-500' : ''}`}
                  value={field.label}
                  onChange={(e) => updateRow(i, { label: e.target.value })}
                  placeholder="Name"
                  {...(errors.fields && i === 0
                    ? { 'aria-invalid': true, 'aria-describedby': `${id}-fields-error` }
                    : {})}
                />
                <input
                  type="text"
                  aria-label={`Field ${i + 1} placeholder`}
                  className={rowInputClass}
                  value={field.placeholder}
                  onChange={(e) => updateRow(i, { placeholder: e.target.value })}
                  placeholder="e.g. Your Name"
                />
                <select
                  aria-label={`Field ${i + 1} type`}
                  className={`${rowInputClass} px-2 cursor-pointer`}
                  value={field.type}
                  onChange={(e) => updateRow(i, { type: e.target.value })}
                >
                  <option value="text">Text</option>
                  <option value="email">Email</option>
                  <option value="tel">Phone</option>
                  <option value="number">Number</option>
                  <option value="date">Date</option>
                  <option value="textarea">Textarea</option>
                </select>
                <label className="flex items-center justify-center h-11 w-11 cursor-pointer rounded-lg hover:bg-brand-bg/80">
                  <input
                    type="checkbox"
                    aria-label={`Field ${i + 1} required`}
                    className="w-4 h-4 rounded border-brand/30 text-brand focus:ring-brand-light cursor-pointer"
                    checked={field.required}
                    onChange={(e) => updateRow(i, { required: e.target.checked })}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const next = formFieldRows.filter((_, j) => j !== i);
                    setFormFieldRows(next.length > 0 ? next : [{ ...EMPTY_FORM_FIELD }]);
                  }}
                  className="cursor-pointer h-11 w-11 flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                  aria-label={`Remove field ${i + 1}${field.label.trim() ? ` (${field.label.trim()})` : ''}`}
                  title="Remove field"
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            ))}
            {errors.fields && (
              <p id={`${id}-fields-error`} className="text-xs text-red-600">
                {errors.fields}
              </p>
            )}
          </div>

          <div>
            <label htmlFor={`${id}-webhook`} className="block text-xs font-semibold text-slate-700 mb-1">
              Webhook POST URL <span className="text-slate-500 font-normal">(optional)</span>
            </label>
            <input
              id={`${id}-webhook`}
              type="url"
              className={inputClass(!!errors.webhook)}
              value={webhookUrl}
              onChange={(e) => {
                setWebhookUrl(e.target.value);
                if (errors.webhook) setErrors((er) => ({ ...er, webhook: undefined }));
              }}
              placeholder="https://n8n.example.com/webhook/..."
              {...(errors.webhook ? { 'aria-invalid': true, 'aria-describedby': `${id}-webhook-error` } : {})}
            />
            {errors.webhook && (
              <p id={`${id}-webhook-error`} className="text-xs text-red-600 mt-1">
                {errors.webhook}
              </p>
            )}
          </div>

          {confirmOverwrite ? (
            <div role="alert" className="rounded-lg border border-brand/30 bg-white p-3 space-y-2">
              <p className="text-sm text-slate-800">
                The HTML below was edited by hand. Generating replaces those edits with the fields above.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => generate(true)}
                  className="cursor-pointer min-h-11 px-4 bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-bold transition-colors"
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
              className="cursor-pointer w-full min-h-11 bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-bold transition-colors flex items-center justify-center gap-2"
            >
              <span aria-hidden="true">📋</span> Generate Form HTML
            </button>
          )}
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-html`} className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">
          Generated HTML <span className="text-slate-500 font-normal normal-case">(editable)</span>
        </label>
        <textarea
          id={`${id}-html`}
          rows={4}
          className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-brand-light outline-none text-xs bg-slate-800 text-green-300 font-mono resize-y"
          value={answer}
          onChange={(e) => onUpdate('answer', e.target.value)}
          placeholder="HTML will appear here after clicking Generate..."
        />
      </div>
    </div>
  );
};

export default FormBuilder;
