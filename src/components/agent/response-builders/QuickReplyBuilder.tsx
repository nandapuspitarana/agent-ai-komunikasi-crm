'use client';

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';

export interface ButtonRow {
  label: string;
  value: string;
}

interface QuickReplyBuilderProps {
  buttonRows: ButtonRow[];
  setButtonRows: React.Dispatch<React.SetStateAction<ButtonRow[]>>;
  syncButtonRowsToIntent: (rows: ButtonRow[]) => void;
}

const rowInputClass =
  'w-full px-2.5 py-1.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand-light outline-none text-sm bg-white';

export const QuickReplyBuilder: React.FC<QuickReplyBuilderProps> = ({
  buttonRows,
  setButtonRows,
  syncButtonRowsToIntent,
}) => {
  const update = (next: ButtonRow[]) => {
    setButtonRows(next);
    syncButtonRowsToIntent(next);
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-base" aria-hidden="true">🔘</span>
          <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">Quick Reply Buttons</p>
        </div>
        <button
          type="button"
          onClick={() => setButtonRows([...buttonRows, { label: '', value: '' }])}
          className="cursor-pointer min-h-11 flex items-center gap-1 text-xs font-semibold text-brand hover:text-brand-hover px-3 rounded-lg hover:bg-brand-bg transition-colors"
        >
          <Plus size={14} aria-hidden="true" /> Add Button
        </button>
      </div>

      {/* Column headers (each input also carries its own aria-label) */}
      <div className="grid grid-cols-[1fr_1fr_44px] gap-2 items-center" aria-hidden="true">
        <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
          Button Label <span className="font-normal text-slate-500 normal-case">(shown)</span>
        </span>
        <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
          Sent Value <span className="font-normal text-slate-500 normal-case">(to bot)</span>
        </span>
        <span />
      </div>

      {/* Button rows */}
      <div className="space-y-2">
        {buttonRows.map((row, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_44px] gap-2 items-center">
            <input
              type="text"
              aria-label={`Button ${i + 1} label (shown to visitor)`}
              className={rowInputClass}
              value={row.label}
              onChange={(e) => update(buttonRows.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))}
              placeholder="e.g. Bangkok PO"
            />
            <input
              type="text"
              aria-label={`Button ${i + 1} value (sent to bot)`}
              className={rowInputClass}
              value={row.value}
              onChange={(e) => update(buttonRows.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)))}
              placeholder={row.label || 'e.g. Bangkok Private Office'}
            />
            <button
              type="button"
              onClick={() => {
                const next = buttonRows.filter((_, j) => j !== i);
                update(next.length > 0 ? next : [{ label: '', value: '' }]);
              }}
              className="cursor-pointer h-11 w-11 flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
              aria-label={`Remove button ${i + 1}${row.label.trim() ? ` (${row.label.trim()})` : ''}`}
              title="Remove button"
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      {/* Live preview */}
      {buttonRows.some((r) => r.label.trim()) && (
        <div className="pt-2 border-t border-slate-200">
          <p className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold mb-1.5">Preview</p>
          <div className="flex flex-wrap gap-1.5">
            {buttonRows
              .filter((r) => r.label.trim())
              .map((r, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-brand/30 text-brand rounded-full text-xs font-medium shadow-sm"
                >
                  {r.label}
                  {r.value.trim() && r.value.trim() !== r.label.trim() && (
                    <span className="text-slate-500 text-[11px]">
                      <span aria-hidden="true">→</span>
                      <span className="sr-only">sends</span> {r.value}
                    </span>
                  )}
                </span>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default QuickReplyBuilder;
