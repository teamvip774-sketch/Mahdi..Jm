import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Clapperboard,
  Clock,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { STATUS_LABELS, STATUS_ORDER, formatShortDate, t } from '../lib/i18n';
import type { Lang, PlanStop, PublicUser, ShootPlan, ShootStatus, WorkspaceSnapshot } from '../types';
import { Modal } from '../components/Modal';
import {
  AuditMeta,
  BTN_ICON,
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyState,
  INPUT_CLASS,
  PageHeader,
  SELECT_CLASS,
  StatusSelect,
  StatusText,
} from '../components/ui';

interface PlansSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  currentUser: PublicUser;
  canEdit: boolean;
  onRefresh: () => Promise<void>;
  onApiError: (err: unknown) => void;
}

export function PlansSection({
  lang,
  workspace,
  currentUser,
  canEdit,
  onRefresh,
  onApiError,
}: PlansSectionProps) {
  const { plans, locations, shots } = workspace;
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ShootStatus | 'all'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ShootPlan | null>(null);

  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('14:00');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ShootStatus>('not_started');
  const [stops, setStops] = useState<PlanStop[]>([]);
  const [saving, setSaving] = useState(false);

  const locMap = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);
  const shotMap = useMemo(() => new Map(shots.map((s) => [s.id, s])), [shots]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return plans.filter((p) => {
      const okQ =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.date.includes(q);
      const okS = statusFilter === 'all' || p.status === statusFilter;
      return okQ && okS;
    });
  }, [plans, search, statusFilter]);

  function openCreate() {
    setEditing(null);
    setTitle('');
    setDate(new Date().toISOString().slice(0, 10));
    setStartTime('09:00');
    setEndTime('14:00');
    setDescription('');
    setStatus('not_started');
    setStops([]);
    setModalOpen(true);
  }

  function openEdit(plan: ShootPlan) {
    setEditing(plan);
    setTitle(plan.title);
    setDate(plan.date);
    setStartTime(plan.startTime);
    setEndTime(plan.endTime);
    setDescription(plan.description);
    setStatus(plan.status);
    setStops(plan.stops.map((st) => ({ ...st, shotIds: [...st.shotIds] })));
    setModalOpen(true);
  }

  function addStop() {
    setStops((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        locationId: locations[0]?.id || '',
        timeSlot: '',
        notes: '',
        shotIds: [],
        order: prev.length,
      },
    ]);
  }

  function moveStop(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= stops.length) return;
    const copy = [...stops];
    const [m] = copy.splice(idx, 1);
    copy.splice(target, 0, m);
    setStops(copy.map((st, i) => ({ ...st, order: i })));
  }

  function updateStop(idx: number, patch: Partial<PlanStop>) {
    setStops((prev) => prev.map((st, i) => (i === idx ? { ...st, ...patch } : st)));
  }

  function toggleStopShot(idx: number, shotId: string) {
    setStops((prev) =>
      prev.map((st, i) => {
        if (i !== idx) return st;
        const exists = st.shotIds.includes(shotId);
        return {
          ...st,
          shotIds: exists ? st.shotIds.filter((id) => id !== shotId) : [...st.shotIds, shotId],
        };
      })
    );
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        date,
        startTime: startTime.trim(),
        endTime: endTime.trim(),
        description: description.trim(),
        status,
        stops,
      };
      if (editing) {
        await api.updatePlan(editing.id, { ...payload, expectedVersion: editing.version });
      } else {
        await api.createPlan(payload);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(plan: ShootPlan, next: ShootStatus) {
    try {
      await api.updatePlan(plan.id, { status: next, expectedVersion: plan.version });
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function handleDelete(plan: ShootPlan) {
    if (!window.confirm(t(lang, `حذف خطة "${plan.title}"؟`, `Delete plan "${plan.title}"?`))) return;
    try {
      await api.deletePlan(plan.id);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'جدول أيام التصوير', 'Production Call Sheets')}
        title={t(lang, 'خطط التصوير', 'Shoot Plans')}
        subtitle={t(
          lang,
          'أنشئ خططاً متعددة وحدد الأيام والمواعيد وترتيب الأماكن واللقطات في كل يوم.',
          'Create multiple shoot plans, schedule dates and times, and order locations and shots.'
        )}
        actions={
          canEdit ? (
            <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
              <Plus className="h-3.5 w-3.5" />
              <span>{t(lang, 'خطة تصوير جديدة', 'New Shoot Plan')}</span>
            </button>
          ) : undefined
        }
      />

      {plans.length > 0 && (
        <div className="mb-6 flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#62736F]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'ابحث في خطط التصوير...', 'Search shoot plans...')}
              className={`${INPUT_CLASS} py-2 ps-9 text-xs`}
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ShootStatus | 'all')}
            className={SELECT_CLASS}
          >
            <option value="all">{t(lang, 'جميع الحالات', 'All statuses')}</option>
            {STATUS_ORDER.map((st) => (
              <option key={st} value={st}>
                {STATUS_LABELS[st][lang]}
              </option>
            ))}
          </select>
        </div>
      )}

      {plans.length === 0 ? (
        <EmptyState
          icon={<Clapperboard className="h-8 w-8" />}
          title={t(lang, 'لا توجد خطط تصوير بعد', 'No shoot plans yet')}
          description={t(
            lang,
            'أنشئ خطة ليوم التصوير الأول وحدد الساعات والمواقع واللقطات المطلوبة بالترتيب.',
            'Create your first shoot day plan with schedule times, ordered locations, and linked shots.'
          )}
          action={
            canEdit ? (
              <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t(lang, 'إنشاء أول خطة', 'Create First Plan')}</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5">
          {filtered.map((plan) => {
            const canDelete = currentUser.role === 'owner' || (canEdit && plan.createdBy === currentUser.id);
            return (
              <article key={plan.id} className="rounded-xl border border-[#DCE2D9] bg-white p-5 sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h3 className="font-display text-lg font-semibold text-[#1B2825]">{plan.title}</h3>
                      <StatusText status={plan.status} lang={lang} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#52625F]">
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Calendar className="h-3.5 w-3.5 text-[#1D6472]" />
                        {formatShortDate(plan.date, lang)}
                      </span>
                      {(plan.startTime || plan.endTime) && (
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                          <Clock className="h-3.5 w-3.5 text-[#1D6472]" />
                          {plan.startTime || '—'} – {plan.endTime || '—'}
                        </span>
                      )}
                      <span className="tabular-nums">
                        {plan.stops.length} {t(lang, 'محطات', 'stops')}
                      </span>
                    </div>
                    {plan.description && (
                      <p className="mt-2.5 text-sm leading-relaxed text-[#435450]">{plan.description}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {canEdit && (
                      <>
                        <StatusSelect
                          value={plan.status}
                          onChange={(st) => handleStatusChange(plan, st)}
                          lang={lang}
                        />
                        <button
                          type="button"
                          onClick={() => openEdit(plan)}
                          className={BTN_ICON}
                          title={t(lang, 'تعديل', 'Edit')}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(plan)}
                        className="inline-flex items-center justify-center rounded-lg border border-[#DCE2D9] bg-white p-1.5 text-[#62736F] transition-colors hover:border-[#9B2C3C]/50 hover:text-[#9B2C3C]"
                        title={t(lang, 'حذف', 'Delete')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {plan.stops.length > 0 && (
                  <div className="mt-5 divide-y divide-[#DCE2D9] border-t border-[#DCE2D9] pt-2">
                    {plan.stops
                      .slice()
                      .sort((a, b) => a.order - b.order)
                      .map((stop, idx) => (
                        <div key={stop.id} className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-start sm:gap-4">
                          <div className="flex items-center gap-2 font-mono text-xs text-[#1D6472] tabular-nums shrink-0 sm:w-32">
                            <span className="font-medium">{String(idx + 1).padStart(2, '0')}</span>
                            <span className="text-[#62736F]">{stop.timeSlot || '—'}</span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold text-[#1B2825]">
                              {locMap.get(stop.locationId) || t(lang, 'مكان غير محدد', 'Unassigned location')}
                            </div>
                            {stop.notes && <p className="mt-0.5 text-xs text-[#52625F]">{stop.notes}</p>}
                            {stop.shotIds.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#435450]">
                                {stop.shotIds.map((sid) => {
                                  const sh = shotMap.get(sid);
                                  if (!sh) return null;
                                  return (
                                    <span key={sid}>
                                      <span className="font-mono text-[#1D6472]">{sh.code}</span> {sh.title}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                )}

                <div className="mt-4 border-t border-[#DCE2D9] pt-3">
                  <AuditMeta
                    createdByName={plan.createdByName}
                    updatedByName={plan.updatedByName}
                    updatedAt={plan.updatedAt}
                    lang={lang}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        maxWidthClass="max-w-2xl"
        title={
          editing
            ? t(lang, 'تعديل خطة التصوير', 'Edit Shoot Plan')
            : t(lang, 'إنشاء خطة تصوير جديدة', 'New Shoot Plan')
        }
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'عنوان الخطة', 'Plan Title')} *
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t(lang, 'مثال: يوم التصوير الأول - الفترة الصباحية', 'e.g. Shoot Day 1 - Morning Session')}
              className={INPUT_CLASS}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'تاريخ اليوم', 'Shoot Date')}
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                dir="ltr"
                className={`${INPUT_CLASS} tabular-nums`}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">{t(lang, 'من', 'Start')}</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                dir="ltr"
                className={`${INPUT_CLASS} tabular-nums`}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">{t(lang, 'إلى', 'End')}</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                dir="ltr"
                className={`${INPUT_CLASS} tabular-nums`}
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">{t(lang, 'الحالة', 'Status')}</label>
            <StatusSelect value={status} onChange={setStatus} lang={lang} className="w-full py-2 text-sm" />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'ملاحظات عامة للخطة', 'Plan Notes')}
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="border-t border-[#DCE2D9] pt-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-bold text-[#1B2825]">
                {t(lang, 'ترتيب الأماكن واللقطات في الخطة', 'Ordered Locations & Shots')}
              </span>
              <button
                type="button"
                onClick={addStop}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1D6472]/40 bg-[#E3EFF1]/50 px-3 py-1.5 text-xs font-medium text-[#1D6472] hover:bg-[#E3EFF1]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t(lang, 'إضافة محطة', 'Add Stop')}</span>
              </button>
            </div>

            {stops.length === 0 ? (
              <p className="text-xs text-[#62736F]">
                {t(lang, 'أضف محطات لترتيب الأماكن التي سيتم تصويرها خلال هذا اليوم.', 'Add stops to order the locations for this shoot day.')}
              </p>
            ) : (
              <div className="space-y-3">
                {stops.map((st, idx) => (
                  <div key={st.id} className="rounded-lg border border-[#DCE2D9] bg-[#F6F7F4] p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-medium text-[#1D6472] tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <select
                        value={st.locationId}
                        onChange={(e) => updateStop(idx, { locationId: e.target.value })}
                        className={`${SELECT_CLASS} min-w-[140px] flex-1`}
                      >
                        <option value="">{t(lang, 'اختر المكان...', 'Select location...')}</option>
                        {locations.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={st.timeSlot}
                        onChange={(e) => updateStop(idx, { timeSlot: e.target.value })}
                        placeholder={t(lang, 'الوقت (مثال 10:00)', 'Time (e.g. 10:00)')}
                        className={`${INPUT_CLASS} w-32 py-1.5 text-xs`}
                      />
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveStop(idx, -1)}
                          disabled={idx === 0}
                          className={BTN_ICON}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveStop(idx, 1)}
                          disabled={idx === stops.length - 1}
                          className={BTN_ICON}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setStops((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-1.5 text-[#62736F] hover:text-[#9B2C3C]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={st.notes}
                      onChange={(e) => updateStop(idx, { notes: e.target.value })}
                      placeholder={t(lang, 'ملاحظة للمحطة...', 'Stop notes...')}
                      className={`${INPUT_CLASS} mt-2 py-1.5 text-xs`}
                    />
                    {shots.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {shots.map((sh) => {
                          const selected = st.shotIds.includes(sh.id);
                          return (
                            <button
                              key={sh.id}
                              type="button"
                              onClick={() => toggleStopShot(idx, sh.id)}
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                selected
                                  ? 'border-[#1D6472] bg-[#E3EFF1] text-[#154E5A]'
                                  : 'border-[#C4CEC0] bg-white text-[#52625F] hover:text-[#1B2825]'
                              }`}
                            >
                              {sh.code} · {sh.title}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? t(lang, 'جارٍ الحفظ...', 'Saving...') : t(lang, 'حفظ الخطة', 'Save Plan')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
