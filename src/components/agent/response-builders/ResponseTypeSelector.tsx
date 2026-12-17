'use client';

import React, { useId } from 'react';
import { MessageSquare, LayoutList, ExternalLink, FormInput, UserCheck, Check } from 'lucide-react';

interface ResponseTypeSelectorProps {
  value: string;
  onChange: (value: string) => void;
}

interface TypeOption {
  id: string;
  label: string;
  desc: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  badgeColor: string;
}

const TYPE_OPTIONS: TypeOption[] = [
  {
    id: 'text',
    label: 'Text Only',
    desc: 'Standard text response',
    icon: MessageSquare,
    badgeColor: 'text-slate-600 bg-slate-100',
  },
  {
    id: 'options',
    label: 'Quick Reply',
    desc: 'Text with button choices',
    icon: LayoutList,
    badgeColor: 'text-blue-600 bg-blue-50',
  },
  {
    id: 'card',
    label: 'Info Card',
    desc: 'Card with image & link',
    icon: ExternalLink,
    badgeColor: 'text-amber-600 bg-amber-50',
  },
  {
    id: 'form',
    label: 'Lead Form',
    desc: 'Interactive input form',
    icon: FormInput,
    badgeColor: 'text-emerald-600 bg-emerald-50',
  },
  {
    id: 'handoff',
    label: 'Agent Handoff',
    desc: 'Transfer to human agent',
    icon: UserCheck,
    badgeColor: 'text-rose-600 bg-rose-50',
  },
];

// Native radio inputs: screen readers announce the group and the checked option,
// and arrow keys move between options without extra code.
export const ResponseTypeSelector: React.FC<ResponseTypeSelectorProps> = ({
  value,
  onChange,
}) => {
  const groupName = useId();
  return (
    <fieldset>
      <legend className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
        Response Type
      </legend>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
        {TYPE_OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const isSelected = value === opt.id;
          return (
            <label
              key={opt.id}
              className={`cursor-pointer p-2.5 rounded-xl border text-left transition-colors flex flex-col items-start gap-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-1 ${
                isSelected
                  ? 'border-brand bg-brand-bg/60 text-brand shadow-sm ring-1 ring-brand/30'
                  : 'border-slate-200 bg-white hover:border-slate-400 hover:bg-slate-50 text-slate-700'
              }`}
            >
              <input
                type="radio"
                name={groupName}
                value={opt.id}
                checked={isSelected}
                onChange={() => onChange(opt.id)}
                className="sr-only"
              />
              <span className="flex items-center justify-between w-full">
                <span
                  aria-hidden="true"
                  className={`p-1.5 rounded-lg ${isSelected ? 'bg-brand text-white' : opt.badgeColor}`}
                >
                  <Icon size={14} />
                </span>
                {isSelected && <Check size={16} aria-hidden="true" className="text-brand" />}
              </span>
              <span className="block">
                <span className={`block text-xs font-bold ${isSelected ? 'text-brand' : 'text-slate-800'}`}>
                  {opt.label}
                </span>
                <span className="block text-[11px] text-slate-500 leading-snug">{opt.desc}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};

export default ResponseTypeSelector;
