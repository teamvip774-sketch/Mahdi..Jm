import { useMemo, useState } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { formatShortDate, getMonthLabel, t } from '../lib/i18n';
import type { Lang, SectionId, WorkspaceSnapshot } from '../types';
import { BTN_ICON, BTN_PRIMARY, BTN_SECONDARY, PageHeader, StatusText } from '../components/ui';

interface CalendarSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  canEdit: boolean;
  onNavigate: (section: SectionId) => void;
}

export function CalendarSection({ lang, workspace, canEdit, onNavigate }: CalendarSectionProps) {
  const { plans, tasks } = workspace;
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [selectedDate, setSelectedDate] = useState(() => now.toISOString().slice(0, 10));

  const weekdays =
    lang === 'ar'
      ? ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت']
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOffset = new Date(year, month, 1).getDay();

  const eventsByDate = useMemo(() => {
    const map = new Map<string, { plans: typeof plans; tasks: typeof tasks }>();
    for (const p of plans) {
      if (!p.date) continue;
      const entry = map.get(p.date) || { plans: [], tasks: [] };
      entry.plans.push(p);
      map.set(p.date, entry);
    }
    for (const tk of tasks) {
      if (!tk.dueDate) continue;
      const entry = map.get(tk.dueDate) || { plans: [], tasks: [] };
      entry.tasks.push(tk);
      map.set(tk.dueDate, entry);
    }
    return map;
  }, [plans, tasks]);

  function changeMonth(delta: number) {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  }

  const cells: Array<{ day: number; dateStr: string } | null> = [];
  for (let i = 0; i < firstDayOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    cells.push({ day: d, dateStr: `${year}-${mm}-${dd}` });
  }

  const selectedEntry = eventsByDate.get(selectedDate) || { plans: [], tasks: [] };
  const PrevIcon = lang === 'ar' ? ChevronRight : ChevronLeft;
  const NextIcon = lang === 'ar' ? ChevronLeft : ChevronRight;
  const todayStr = now.toISOString().slice(0, 10);

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'الجدول الشهري', 'Monthly Schedule')}
        title={t(lang, 'التقويم', 'Calendar')}
        subtitle={t(
          lang,
          'مواعيد أيام التصوير واستحقاق المهام في عرض شهري موحد.',
          'Monthly overview of shoot day plans and task due dates.'
        )}
        actions={
          canEdit ? (
            <button type="button" onClick={() => onNavigate('plans')} className={BTN_PRIMARY}>
              <Plus className="h-3.5 w-3.5" />
              <span>{t(lang, 'إضافة خطة يوم', 'Add Shoot Day')}</span>
            </button>
          ) : undefined
        }
      />

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-[#DCE2D9] bg-white p-4 sm:p-5 lg:col-span-8">
          <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#EDF0EB] pb-3.5">
            <h2 className="font-display text-base font-semibold text-[#1B2825] sm:text-lg">
              {getMonthLabel(year, month, lang)}
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => changeMonth(-1)}
                className={BTN_ICON}
                aria-label={t(lang, 'الشهر السابق', 'Previous month')}
              >
                <PrevIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setYear(now.getFullYear());
                  setMonth(now.getMonth());
                  setSelectedDate(todayStr);
                }}
                className={`${BTN_SECONDARY} px-2.5 py-1.5`}
              >
                {t(lang, 'اليوم', 'Today')}
              </button>
              <button
                type="button"
                onClick={() => changeMonth(1)}
                className={BTN_ICON}
                aria-label={t(lang, 'الشهر التالي', 'Next month')}
              >
                <NextIcon className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[#62736F]">
            {weekdays.map((wd) => (
              <div key={wd} className="py-2">
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell, idx) => {
              if (!cell) {
                return <div key={`empty-${idx}`} className="h-16 rounded-lg bg-transparent sm:h-20" />;
              }
              const ev = eventsByDate.get(cell.dateStr);
              const isSelected = cell.dateStr === selectedDate;
              const isToday = cell.dateStr === todayStr;
              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => setSelectedDate(cell.dateStr)}
                  className={`flex h-16 flex-col items-start justify-between rounded-lg border p-1.5 text-start transition-colors sm:h-20 sm:p-2 ${
                    isSelected
                      ? 'border-[#1D6472] bg-[#E3EFF1]'
                      : isToday
                        ? 'border-[#96AEA8] bg-[#EDF0EB]/80'
                        : 'border-[#EDF0EB] bg-[#F6F7F4]/60 hover:border-[#C4CEC0] hover:bg-[#F6F7F4]'
                  }`}
                >
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      isSelected
                        ? 'font-semibold text-[#154E5A]'
                        : isToday
                          ? 'font-semibold text-[#1B2825]'
                          : 'text-[#52625F]'
                    }`}
                  >
                    {cell.day}
                  </span>
                  {ev && (ev.plans.length > 0 || ev.tasks.length > 0) && (
                    <div className="w-full space-y-0.5 overflow-hidden">
                      <div className="flex items-center gap-1 sm:hidden">
                        {ev.plans.length > 0 && (
                          <span
                            className="h-1.5 flex-1 rounded-full bg-[#1D6472]"
                            title={ev.plans.map((p) => p.title).join(', ')}
                          />
                        )}
                        {ev.tasks.length > 0 && (
                          <span
                            className="h-1.5 flex-1 rounded-full bg-[#7A8F89]"
                            title={ev.tasks.map((tk) => tk.title).join(', ')}
                          />
                        )}
                      </div>
                      <div className="hidden space-y-0.5 sm:block">
                        {ev.plans.slice(0, 1).map((p) => (
                          <div
                            key={p.id}
                            className="truncate rounded bg-[#1D6472] px-1 py-0.5 text-[10px] font-medium text-white"
                          >
                            {p.title}
                          </div>
                        ))}
                        {ev.tasks.slice(0, 1).map((tk) => (
                          <div
                            key={tk.id}
                            className="truncate rounded bg-[#DCE2D9] px-1 py-0.5 text-[10px] text-[#1B2825]"
                          >
                            {tk.title}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected day detail */}
        <div className="rounded-xl border border-[#DCE2D9] bg-white p-5 lg:col-span-4">
          <div className="flex items-center gap-2 border-b border-[#EDF0EB] pb-3.5">
            <CalendarIcon className="h-4 w-4 text-[#1D6472]" />
            <h3 className="font-display text-sm font-semibold text-[#1B2825] tabular-nums">
              {formatShortDate(selectedDate, lang)}
            </h3>
          </div>

          {selectedEntry.plans.length === 0 && selectedEntry.tasks.length === 0 ? (
            <p className="py-12 text-center text-xs leading-relaxed text-[#62736F]">
              {t(
                lang,
                'لا توجد خطط أو مهام مجدولة في هذا اليوم.',
                'No shoot plans or tasks scheduled for this date.'
              )}
            </p>
          ) : (
            <div className="mt-4 space-y-5">
              {selectedEntry.plans.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold text-[#1D6472]">
                    {t(lang, 'خطط التصوير', 'Shoot Plans')}
                  </h4>
                  <div className="space-y-2">
                    {selectedEntry.plans.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onNavigate('plans')}
                        className="w-full rounded-lg border border-[#DCE2D9] bg-[#F6F7F4] p-3 text-start transition-colors hover:border-[#1D6472]/50 hover:bg-[#E3EFF1]/50"
                      >
                        <div className="text-xs font-medium text-[#1B2825]">{p.title}</div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#52625F]">
                          <span className="font-mono tabular-nums" dir="ltr">
                            {p.startTime || '—'} – {p.endTime || '—'}
                          </span>
                          <StatusText status={p.status} lang={lang} />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedEntry.tasks.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold text-[#435450]">
                    {t(lang, 'المهام المستحقة', 'Tasks Due')}
                  </h4>
                  <div className="space-y-2">
                    {selectedEntry.tasks.map((tk) => (
                      <button
                        key={tk.id}
                        type="button"
                        onClick={() => onNavigate('tasks')}
                        className="w-full rounded-lg border border-[#DCE2D9] bg-[#F6F7F4] p-3 text-start transition-colors hover:border-[#1D6472]/45"
                      >
                        <div className="text-xs font-medium text-[#1B2825]">{tk.title}</div>
                        <div className="mt-1.5">
                          <StatusText status={tk.status} lang={lang} />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
