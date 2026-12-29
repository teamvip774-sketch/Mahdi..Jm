import type { ReactNode } from 'react';
import { STATUS_LABELS, STATUS_ORDER, PRIORITY_LABELS, formatDateTime, t } from '../lib/i18n';
import type { Lang, Priority, ShootStatus } from '../types';

export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1D6472] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#154E5A] disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap shrink-0';

export const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#C4CEC0] bg-white px-4 py-2 text-xs font-medium text-[#1B2825] transition-colors hover:border-[#1D6472]/55 hover:bg-[#F1F5F3] disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap shrink-0';

export const BTN_ICON =
  'inline-flex items-center justify-center rounded-lg border border-[#DCE2D9] bg-white p-1.5 text-[#435450] transition-colors hover:border-[#1D6472]/50 hover:text-[#1B2825] disabled:opacity-35';

export const INPUT_CLASS =
  'w-full rounded-lg border border-[#C4CEC0] bg-white px-3 py-2 text-sm text-[#1B2825] placeholder:text-[#7B8B86] transition-colors focus:border-[#1D6472] focus:outline-none disabled:bg-[#EDF0EB] disabled:opacity-70';

export const SELECT_CLASS =
  'rounded-lg border border-[#C4CEC0] bg-white px-3 py-2 text-xs text-[#1B2825] transition-colors focus:border-[#1D6472] focus:outline-none disabled:bg-[#EDF0EB] disabled:opacity-70';

function StatusGlyph({ status }: { status: ShootStatus }) {
  switch (status) {
    case 'not_started':
      return (
        <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 shrink-0" aria-hidden="true">
          <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );
    case 'in_progress':
      return (
        <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 shrink-0" aria-hidden="true">
          <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M6 2a4 4 0 0 1 0 8Z" fill="currentColor" />
        </svg>
      );
    case 'shot':
      return (
        <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 shrink-0" aria-hidden="true">
          <rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor" />
        </svg>
      );
    case 'needs_reshoot':
      return (
        <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 shrink-0" aria-hidden="true">
          <path d="M6 1.8 10.6 9.8H1.4Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      );
    case 'approved':
      return (
        <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 shrink-0" aria-hidden="true">
          <path d="M2 6.4 4.8 9.2 10 3.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}

export function StatusText({ status, lang }: { status: ShootStatus; lang: Lang }) {
  const meta = STATUS_LABELS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${meta.textClass}`}>
      <StatusGlyph status={status} />
      <span>{meta[lang]}</span>
    </span>
  );
}

export function StatusSelect({
  value,
  onChange,
  lang,
  disabled,
  className = '',
}: {
  value: ShootStatus;
  onChange: (next: ShootStatus) => void;
  lang: Lang;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as ShootStatus)}
      className={`rounded-lg border border-[#C4CEC0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1B2825] focus:border-[#1D6472] focus:outline-none disabled:bg-[#EDF0EB] disabled:opacity-65 ${className}`}
    >
      {STATUS_ORDER.map((st) => (
        <option key={st} value={st}>
          {STATUS_LABELS[st][lang]}
        </option>
      ))}
    </select>
  );
}

export function PriorityText({ priority, lang }: { priority: Priority; lang: Lang }) {
  const meta = PRIORITY_LABELS[priority];
  return <span className={`text-xs font-medium whitespace-nowrap ${meta.textClass}`}>{meta[lang]}</span>;
}

export function AuditMeta({
  createdByName,
  updatedByName,
  updatedAt,
  lang,
}: {
  createdByName: string;
  updatedByName: string;
  updatedAt: string;
  lang: Lang;
}) {
  const sameUser = createdByName === updatedByName;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#62736F]">
      <span>
        {t(lang, 'أضافه', 'Added')}: {createdByName}
      </span>
      {!sameUser && (
        <>
          <span aria-hidden="true">·</span>
          <span>
            {t(lang, 'عدّله', 'Updated')}: {updatedByName}
          </span>
        </>
      )}
      <span aria-hidden="true">·</span>
      <span className="font-mono tabular-nums">{formatDateTime(updatedAt, lang)}</span>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="frame-corners flex flex-col items-center justify-center rounded-xl border border-dashed border-[#C4CEC0] bg-white/80 px-6 py-16 text-center">
      <div className="mb-4 text-[#1D6472]">{icon}</div>
      <h3 className="font-display text-lg font-semibold text-[#1B2825]">{title}</h3>
      <p className="mt-2 max-w-md text-xs leading-relaxed text-[#52625F] sm:text-sm">{description}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function PageHeader({
  kicker,
  title,
  subtitle,
  actions,
}: {
  kicker?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-col gap-4 border-b border-[#DCE2D9] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {kicker && <p className="mb-1 text-xs font-medium text-[#1D6472]">{kicker}</p>}
        <h1 className="font-display text-2xl font-semibold text-[#1B2825] sm:text-[2rem] [text-wrap:balance]">
          {title}
        </h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#52625F] sm:text-sm">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}
