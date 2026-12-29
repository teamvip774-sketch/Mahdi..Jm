import { ArrowLeft, ArrowRight, Calendar, Camera, CheckSquare, Clapperboard, Images, MapPin, Plus } from 'lucide-react';
import { STATUS_LABELS, STATUS_ORDER, formatDateTime, formatShortDate, t } from '../lib/i18n';
import type { Lang, SectionId, ShootStatus, WorkspaceSnapshot } from '../types';
import { BTN_PRIMARY, BTN_SECONDARY, PageHeader, PriorityText, StatusText } from '../components/ui';

interface OverviewSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  canEdit: boolean;
  onNavigate: (section: SectionId) => void;
}

export function OverviewSection({ lang, workspace, canEdit, onNavigate }: OverviewSectionProps) {
  const { settings, locations, plans, shots, photos, tasks, activity, users } = workspace;

  const statusCounts: Record<ShootStatus, number> = {
    not_started: 0,
    in_progress: 0,
    shot: 0,
    needs_reshoot: 0,
    approved: 0,
  };
  for (const s of shots) {
    statusCounts[s.status] = (statusCounts[s.status] || 0) + 1;
  }

  const completedShots = shots.filter((s) => s.status === 'shot' || s.status === 'approved').length;
  const approvedShots = shots.filter((s) => s.status === 'approved').length;
  const completionPct = shots.length > 0 ? Math.round((completedShots / shots.length) * 100) : 0;

  const openTasks = tasks
    .filter((tk) => tk.status !== 'approved' && tk.status !== 'shot')
    .slice(0, 6);

  const todayStr = new Date().toISOString().slice(0, 10);
  const upcomingPlans = plans
    .filter((p) => p.date >= todayStr)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 4);

  const recentPhotos = [...photos].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  const ArrowIcon = lang === 'ar' ? ArrowLeft : ArrowRight;
  const userNameMap = new Map(users.map((u) => [u.id, u.name]));

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'دفتر المخرج · أرشيف المشروع', 'Director’s Notebook · Project Archive')}
        title={settings.name}
        subtitle={
          settings.subtitle ||
          t(lang, 'ملخص مساحة العمل، خطط الأيام، التقدم في اللقطات، وآخر ما شاركه الفريق.', 'Workspace summary, upcoming shoot days, shot progress, and recent team updates.')
        }
        actions={
          canEdit ? (
            <>
              <button type="button" onClick={() => onNavigate('locations')} className={BTN_SECONDARY}>
                <Plus className="h-3.5 w-3.5 text-[#1D6472]" />
                <span>{t(lang, 'إضافة مكان', 'Add Location')}</span>
              </button>
              <button type="button" onClick={() => onNavigate('gallery')} className={BTN_PRIMARY}>
                <Images className="h-3.5 w-3.5" />
                <span>{t(lang, 'رفع صور', 'Upload Photos')}</span>
              </button>
            </>
          ) : undefined
        }
      />

      {/* Warm, understated human welcome message (not a modal or loud banner) */}
      <section
        aria-label={t(lang, 'رسالة ترحيبية', 'Welcome note')}
        className="frame-corners mb-8 rounded-xl border border-[#DCE2D9] bg-white px-6 py-6 sm:px-8 sm:py-7"
      >
        <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
          <div className="space-y-2 lg:col-span-7">
            <h2 className="font-display text-xl font-semibold text-[#1B2825] sm:text-2xl [text-wrap:balance]">
              {t(lang, 'أهلاً بك في مساحة جمعتنا للتصوير!', 'Welcome to our JAMAATNA shoot space!')}
            </h2>
            <p className="max-w-2xl text-sm leading-relaxed text-[#435450]">
              {t(
                lang,
                'هنا نخطط، نرتب، ونجمع الصور واللحظات الجميلة في مكان واحد. كل فكرة ولقطة وتفصيل يساهم في بناء عالم جمعتنا.',
                'Here we plan, arrange, and collect our photos and favorite moments in one place. Every idea, shot, and detail helps bring the world of JAMAATNA to life.'
              )}
            </p>
          </div>
          <div className="border-t border-[#DCE2D9] pt-4 lg:col-span-5 lg:border-s lg:border-t-0 lg:ps-6 lg:pt-0">
            <p className="font-display text-base font-semibold text-[#1D6472]">
              {t(lang, 'وجودك يضيف للمشروع 🤍', 'Your presence adds to this project 🤍')}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#52625F] sm:text-[13px]">
              {t(
                lang,
                'إذا كنت جزءاً من فريق التصوير، شاركنا أفكارك، أضف ملاحظاتك، وساعدنا في ترتيب اللقطات وصناعة شيء جميل معاً.',
                'If you are part of the shoot team, share your ideas, add your notes, and help us organize the shots to create something wonderful together.'
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Studio Index Strip */}
      <div className="mb-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[#DCE2D9] bg-[#DCE2D9] lg:grid-cols-5">
        {[
          {
            label: t(lang, 'الأماكن والغرف', 'Locations'),
            value: locations.length,
            section: 'locations' as SectionId,
            icon: MapPin,
          },
          {
            label: t(lang, 'خطط التصوير', 'Shoot Plans'),
            value: plans.length,
            section: 'plans' as SectionId,
            icon: Clapperboard,
          },
          {
            label: t(lang, 'اللقطات المسجلة', 'Planned Shots'),
            value: shots.length,
            section: 'shots' as SectionId,
            icon: Camera,
          },
          {
            label: t(lang, 'الصور الحقيقية', 'Uploaded Photos'),
            value: photos.length,
            section: 'gallery' as SectionId,
            icon: Images,
          },
          {
            label: t(lang, 'نسبة الإنجاز', 'Completion'),
            value: `${completionPct}%`,
            sub: `${approvedShots} ${t(lang, 'معتمد', 'approved')}`,
            section: 'shots' as SectionId,
            icon: CheckSquare,
          },
        ].map((metric, idx) => {
          const Icon = metric.icon;
          return (
            <button
              key={metric.label}
              type="button"
              onClick={() => onNavigate(metric.section)}
              className={`flex flex-col items-start justify-between bg-white p-5 text-start transition-colors hover:bg-[#F1F5F3] ${
                idx === 4 ? 'col-span-2 lg:col-span-1' : ''
              }`}
            >
              <div className="flex w-full items-center justify-between text-xs text-[#52625F]">
                <span>{metric.label}</span>
                <Icon className="h-3.5 w-3.5 text-[#1D6472]" />
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-medium text-[#1B2825] tabular-nums">
                  {metric.value}
                </span>
                {metric.sub && <span className="text-[11px] font-medium text-[#1F6546]">{metric.sub}</span>}
              </div>
            </button>
          );
        })}
      </div>

      {/* Shooting Status Progress Breakdown (all 5 statuses clearly paired with icon + text) */}
      <section className="mb-8 rounded-xl border border-[#DCE2D9] bg-white p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#1B2825]">
            {t(lang, 'حالات التصوير للقطات', 'Shot Status Overview')}
          </h2>
          <span className="font-mono text-xs text-[#62736F] tabular-nums">
            {shots.length} {t(lang, 'لقطة مسجلة', 'total shots')}
          </span>
        </div>

        <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#EDF0EB]">
          {shots.length > 0 ? (
            STATUS_ORDER.map((st) => {
              const count = statusCounts[st];
              if (!count) return null;
              const pct = (count / shots.length) * 100;
              return (
                <div
                  key={st}
                  style={{ width: `${pct}%` }}
                  className={`${STATUS_LABELS[st].barClass} transition-all`}
                  title={`${STATUS_LABELS[st][lang]}: ${count}`}
                />
              );
            })
          ) : (
            <div className="h-full w-full bg-[#E3E8E0]" />
          )}
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-5">
          {STATUS_ORDER.map((st) => (
            <div key={st} className={`rounded-lg px-3.5 py-2.5 ${STATUS_LABELS[st].washClass}`}>
              <StatusText status={st} lang={lang} />
              <div className="mt-1 font-mono text-lg font-medium text-[#1B2825] tabular-nums">
                {statusCounts[st]}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Main 2-column content */}
      <div className="grid gap-8 lg:grid-cols-12">
        <div className="space-y-8 lg:col-span-7">
          {/* Recent uploaded photos styled like contact-sheet prints */}
          <section>
            <div className="mb-3.5 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#1B2825]">
                {t(lang, 'أحدث الصور المرفوعة', 'Latest Uploaded Photos')}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('gallery')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1D6472] hover:text-[#154E5A]"
              >
                <span>{t(lang, 'فتح المعرض', 'Open gallery')}</span>
                <ArrowIcon className="h-3.5 w-3.5" />
              </button>
            </div>
            {recentPhotos.length === 0 ? (
              <div className="frame-corners rounded-xl border border-dashed border-[#C4CEC0] bg-white/75 px-5 py-12 text-center text-xs leading-relaxed text-[#52625F]">
                {t(
                  lang,
                  'لم تُرفع أي صور بعد من بيت العود. لا نعرض أي صور افتراضية أو وهمية هنا.',
                  'No photos uploaded yet. No placeholder photos are shown here.'
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {recentPhotos.map((photo, idx) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => onNavigate('gallery')}
                    className="group overflow-hidden rounded-xl border border-[#DCE2D9] bg-white p-2 text-start transition-colors hover:border-[#1D6472]/50"
                  >
                    <div className="aspect-[4/3] overflow-hidden rounded-lg bg-[#EDF0EB]">
                      <img
                        src={photo.url}
                        alt={photo.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        loading="lazy"
                      />
                    </div>
                    <div className="mt-2 px-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-bold text-[#1B2825]">{photo.title}</span>
                        <span className="font-mono text-[10px] text-[#62736F] tabular-nums shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[#62736F]">{photo.createdByName}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Active tasks */}
          <section>
            <div className="mb-3.5 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#1B2825]">
                {t(lang, 'المهام النشطة', 'Active Tasks')}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1D6472] hover:text-[#154E5A]"
              >
                <span>{t(lang, 'عرض الكل', 'View all')}</span>
                <ArrowIcon className="h-3.5 w-3.5" />
              </button>
            </div>
            {openTasks.length === 0 ? (
              <div className="rounded-xl border border-[#DCE2D9] bg-white px-5 py-9 text-center text-xs text-[#62736F]">
                {t(
                  lang,
                  'لا توجد مهام نشطة حالياً. يمكنك إضافة المهام وتوزيعها بين أعضاء الفريق.',
                  'No active tasks yet. Add tasks and assign them across the team.'
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#DCE2D9] rounded-xl border border-[#DCE2D9] bg-white">
                {openTasks.map((task) => (
                  <div
                    key={task.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[#1B2825]">{task.title}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-[#62736F]">
                        {task.assigneeId && <span>{userNameMap.get(task.assigneeId) || '—'}</span>}
                        {task.assigneeId && task.dueDate && <span aria-hidden="true">·</span>}
                        {task.dueDate && (
                          <span className="font-mono tabular-nums">{formatShortDate(task.dueDate, lang)}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-4 shrink-0">
                      <PriorityText priority={task.priority} lang={lang} />
                      <StatusText status={task.status} lang={lang} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Secondary column */}
        <div className="space-y-8 lg:col-span-5">
          {/* Upcoming shoot days */}
          <section>
            <div className="mb-3.5 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#1B2825]">
                {t(lang, 'أيام التصوير القادمة', 'Upcoming Shoot Days')}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('plans')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1D6472] hover:text-[#154E5A]"
              >
                <span>{t(lang, 'الخطط', 'Plans')}</span>
                <ArrowIcon className="h-3.5 w-3.5" />
              </button>
            </div>
            {upcomingPlans.length === 0 ? (
              <div className="rounded-xl border border-[#DCE2D9] bg-white px-5 py-8 text-center text-xs text-[#62736F]">
                {t(lang, 'لا توجد مواعيد تصوير قادمة مجدولة بعد.', 'No upcoming shoot dates scheduled yet.')}
              </div>
            ) : (
              <div className="divide-y divide-[#DCE2D9] rounded-xl border border-[#DCE2D9] bg-white">
                {upcomingPlans.map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => onNavigate('plans')}
                    className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-start transition-colors hover:bg-[#F6F7F4]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-[#1B2825]">{plan.title}</div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-[#62736F]">
                        <Calendar className="h-3.5 w-3.5 text-[#1D6472]" />
                        <span className="tabular-nums">{formatShortDate(plan.date, lang)}</span>
                        {plan.startTime && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{plan.startTime}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <StatusText status={plan.status} lang={lang} />
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Recent collaborative activity */}
          <section>
            <h2 className="mb-3.5 font-display text-lg font-semibold text-[#1B2825]">
              {t(lang, 'سجل التعديلات الأخيرة', 'Recent Activity')}
            </h2>
            {activity.length === 0 ? (
              <div className="rounded-xl border border-[#DCE2D9] bg-white px-5 py-8 text-center text-xs text-[#62736F]">
                {t(
                  lang,
                  'سيظهر هنا سجل كل إضافة وتعديل يقوم به أعضاء الفريق.',
                  'All team additions and edits will appear here.'
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#DCE2D9] rounded-xl border border-[#DCE2D9] bg-white">
                {activity.slice(0, 10).map((entry) => (
                  <div key={entry.id} className="px-4 py-3">
                    <p className="text-xs leading-relaxed text-[#1B2825]">
                      {lang === 'ar' ? entry.summaryAr : entry.summaryEn}
                    </p>
                    <div className="mt-1 font-mono text-[10px] text-[#62736F] tabular-nums">
                      {formatDateTime(entry.createdAt, lang)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
