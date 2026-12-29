import { useMemo, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Camera, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import {
  ANGLE_SUGGESTIONS,
  LENS_SUGGESTIONS,
  PRIORITY_LABELS,
  SHOT_TYPE_SUGGESTIONS,
  STATUS_LABELS,
  STATUS_ORDER,
  t,
} from '../lib/i18n';
import type { Lang, Priority, PublicUser, ShootStatus, ShotItem, WorkspaceSnapshot } from '../types';
import { Modal } from '../components/Modal';
import {
  AuditMeta,
  BTN_ICON,
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyState,
  INPUT_CLASS,
  PageHeader,
  PriorityText,
  SELECT_CLASS,
  StatusSelect,
  StatusText,
} from '../components/ui';

interface ShotsSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  currentUser: PublicUser;
  canEdit: boolean;
  onRefresh: () => Promise<void>;
  onApiError: (err: unknown) => void;
}

export function ShotsSection({
  lang,
  workspace,
  currentUser,
  canEdit,
  onRefresh,
  onApiError,
}: ShotsSectionProps) {
  const { shots, locations, plans, users } = workspace;
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ShootStatus | 'all'>('all');
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ShotItem | null>(null);

  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [locationId, setLocationId] = useState('');
  const [planId, setPlanId] = useState('');
  const [shotType, setShotType] = useState('');
  const [angle, setAngle] = useState('');
  const [lens, setLens] = useState('');
  const [lightingNotes, setLightingNotes] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ShootStatus>('not_started');
  const [priority, setPriority] = useState<Priority>('medium');
  const [assigneeId, setAssigneeId] = useState('');
  const [saving, setSaving] = useState(false);

  const locMap = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);
  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shots.filter((sh) => {
      const okQ =
        !q ||
        sh.title.toLowerCase().includes(q) ||
        sh.code.toLowerCase().includes(q) ||
        sh.shotType.toLowerCase().includes(q) ||
        sh.angle.toLowerCase().includes(q) ||
        sh.lens.toLowerCase().includes(q);
      const okS = statusFilter === 'all' || sh.status === statusFilter;
      const okL = locationFilter === 'all' || (sh.locationId || '') === locationFilter;
      return okQ && okS && okL;
    });
  }, [shots, search, statusFilter, locationFilter]);

  function openCreate() {
    setEditing(null);
    setCode(`SH-${String(shots.length + 1).padStart(3, '0')}`);
    setTitle('');
    setLocationId('');
    setPlanId('');
    setShotType('');
    setAngle('');
    setLens('');
    setLightingNotes('');
    setDescription('');
    setStatus('not_started');
    setPriority('medium');
    setAssigneeId('');
    setModalOpen(true);
  }

  function openEdit(sh: ShotItem) {
    setEditing(sh);
    setCode(sh.code);
    setTitle(sh.title);
    setLocationId(sh.locationId || '');
    setPlanId(sh.planId || '');
    setShotType(sh.shotType);
    setAngle(sh.angle);
    setLens(sh.lens);
    setLightingNotes(sh.lightingNotes);
    setDescription(sh.description);
    setStatus(sh.status);
    setPriority(sh.priority);
    setAssigneeId(sh.assigneeId || '');
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const payload = {
        code: code.trim(),
        title: title.trim(),
        locationId: locationId || null,
        planId: planId || null,
        shotType: shotType.trim(),
        angle: angle.trim(),
        lens: lens.trim(),
        lightingNotes: lightingNotes.trim(),
        description: description.trim(),
        status,
        priority,
        assigneeId: assigneeId || null,
      };
      if (editing) {
        await api.updateShot(editing.id, { ...payload, expectedVersion: editing.version });
      } else {
        await api.createShot(payload);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickStatus(sh: ShotItem, next: ShootStatus) {
    try {
      await api.updateShot(sh.id, { status: next, expectedVersion: sh.version });
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function moveShot(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= filtered.length) return;
    const copy = [...shots];
    const fromId = filtered[idx].id;
    const toId = filtered[target].id;
    const iA = copy.findIndex((s) => s.id === fromId);
    const iB = copy.findIndex((s) => s.id === toId);
    if (iA === -1 || iB === -1) return;
    const [m] = copy.splice(iA, 1);
    copy.splice(iB, 0, m);
    try {
      await api.reorderShots(copy.map((s) => s.id), workspace.orderVersions.shots);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function handleDelete(sh: ShotItem) {
    if (!window.confirm(t(lang, `حذف اللقطة "${sh.title}"؟`, `Delete shot "${sh.title}"?`))) return;
    try {
      await api.deleteShot(sh.id);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'سجل التكوين والعدسات', 'Camera Sheet & Framing')}
        title={t(lang, 'قائمة اللقطات', 'Shot List')}
        subtitle={t(
          lang,
          'حدد نوع اللقطة، الزاوية، العدسة المناسبة، المكان، وحالة التنفيذ لكل لقطة.',
          'Track shot type, camera angle, recommended lens, location, and execution status.'
        )}
        actions={
          canEdit ? (
            <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
              <Plus className="h-3.5 w-3.5" />
              <span>{t(lang, 'لقطة جديدة', 'New Shot')}</span>
            </button>
          ) : undefined
        }
      />

      {shots.length > 0 && (
        <div className="mb-6 grid gap-3 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#62736F]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'بحث بالاسم أو الرمز أو العدسة...', 'Search title, code, lens...')}
              className={`${INPUT_CLASS} py-2 ps-9 text-xs`}
            />
          </div>
          <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className={SELECT_CLASS}>
            <option value="all">{t(lang, 'جميع الأماكن', 'All locations')}</option>
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name}
              </option>
            ))}
          </select>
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

      {shots.length === 0 ? (
        <EmptyState
          icon={<Camera className="h-8 w-8" />}
          title={t(lang, 'قائمة اللقطات فارغة', 'No shots added yet')}
          description={t(
            lang,
            'ابدأ بإضافة اللقطات المطلوبة لكل غرفة مع تحديد الزاوية ونوع العدسة وحالة التصوير.',
            'Start building your shot list with shot type, camera angle, lens, and shoot status.'
          )}
          action={
            canEdit ? (
              <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t(lang, 'إضافة أول لقطة', 'Add First Shot')}</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#DCE2D9] bg-white">
          <table className="w-full min-w-[780px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-[#DCE2D9] bg-[#F6F7F4] text-[#52625F]">
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'الرمز', 'Code')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'اللقطة والمكان', 'Shot & Location')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'النوع / الزاوية / العدسة', 'Type / Angle / Lens')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'المسؤول', 'Assignee')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'الأولوية', 'Priority')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'الحالة', 'Status')}</th>
                <th className="px-4 py-3 text-end font-medium">{t(lang, 'إجراءات', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE2D9]">
              {filtered.map((sh, idx) => {
                const canDelete = currentUser.role === 'owner' || (canEdit && sh.createdBy === currentUser.id);
                return (
                  <tr key={sh.id} className="transition-colors hover:bg-[#F6F7F4]">
                    <td className="px-4 py-3.5 font-mono font-medium text-[#1D6472] tabular-nums whitespace-nowrap">
                      {sh.code}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-sm font-bold text-[#1B2825]">{sh.title}</div>
                      <div className="mt-0.5 text-[11px] text-[#52625F]">
                        {sh.locationId ? locMap.get(sh.locationId) || '—' : t(lang, 'غير محدد', 'Unassigned')}
                      </div>
                      <div className="mt-1">
                        <AuditMeta
                          createdByName={sh.createdByName}
                          updatedByName={sh.updatedByName}
                          updatedAt={sh.updatedAt}
                          lang={lang}
                        />
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-[#435450]">
                      <span>{sh.shotType || '—'}</span>
                      <span className="mx-1.5 text-[#9AA89D]">/</span>
                      <span>{sh.angle || '—'}</span>
                      <span className="mx-1.5 text-[#9AA89D]">/</span>
                      <span className="font-mono font-medium text-[#1D6472] tabular-nums">{sh.lens || '—'}</span>
                    </td>
                    <td className="px-4 py-3.5 text-[#435450]">
                      {sh.assigneeId ? userMap.get(sh.assigneeId) || '—' : '—'}
                    </td>
                    <td className="px-4 py-3.5">
                      <PriorityText priority={sh.priority} lang={lang} />
                    </td>
                    <td className="px-4 py-3.5">
                      {canEdit ? (
                        <StatusSelect
                          value={sh.status}
                          onChange={(next) => handleQuickStatus(sh, next)}
                          lang={lang}
                        />
                      ) : (
                        <StatusText status={sh.status} lang={lang} />
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-end">
                      <div className="inline-flex items-center gap-1">
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => moveShot(idx, -1)}
                              disabled={idx === 0}
                              className={BTN_ICON}
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveShot(idx, 1)}
                              disabled={idx === filtered.length - 1}
                              className={BTN_ICON}
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button type="button" onClick={() => openEdit(sh)} className={BTN_ICON}>
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDelete(sh)}
                            className="inline-flex items-center justify-center rounded-lg border border-[#DCE2D9] bg-white p-1.5 text-[#62736F] hover:border-[#9B2C3C]/50 hover:text-[#9B2C3C]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        maxWidthClass="max-w-2xl"
        title={editing ? t(lang, 'تعديل اللقطة', 'Edit Shot') : t(lang, 'إضافة لقطة جديدة', 'New Shot')}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'رمز اللقطة', 'Shot Code')}
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                dir="ltr"
                className={`${INPUT_CLASS} font-mono text-[#1D6472]`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'عنوان اللقطة', 'Shot Title')} *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'المكان / الغرفة', 'Location')}
              </label>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">{t(lang, 'غير محدد', 'Unassigned')}</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'خطة التصوير', 'Shoot Plan')}
              </label>
              <select value={planId} onChange={(e) => setPlanId(e.target.value)} className={INPUT_CLASS}>
                <option value="">{t(lang, 'بدون خطة محددة', 'No linked plan')}</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.date})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'نوع اللقطة', 'Shot Type')}
              </label>
              <input
                list="shot-types-list"
                value={shotType}
                onChange={(e) => setShotType(e.target.value)}
                placeholder={t(lang, 'واسعة، تفصيلية...', 'Wide, Detail...')}
                className={INPUT_CLASS}
              />
              <datalist id="shot-types-list">
                {SHOT_TYPE_SUGGESTIONS[lang].map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">{t(lang, 'الزاوية', 'Angle')}</label>
              <input
                list="angles-list"
                value={angle}
                onChange={(e) => setAngle(e.target.value)}
                placeholder={t(lang, 'مستوى العين، مرتفعة...', 'Eye level, High...')}
                className={INPUT_CLASS}
              />
              <datalist id="angles-list">
                {ANGLE_SUGGESTIONS[lang].map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'العدسة المناسبة', 'Lens')}
              </label>
              <input
                list="lenses-list"
                value={lens}
                onChange={(e) => setLens(e.target.value)}
                placeholder="24mm, 50mm..."
                dir="ltr"
                className={`${INPUT_CLASS} font-mono`}
              />
              <datalist id="lenses-list">
                {LENS_SUGGESTIONS.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">{t(lang, 'الحالة', 'Status')}</label>
              <StatusSelect value={status} onChange={setStatus} lang={lang} className="w-full py-2 text-sm" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'الأولوية', 'Priority')}
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className={INPUT_CLASS}
              >
                {(['high', 'medium', 'low'] as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p][lang]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'المسؤول', 'Assignee')}
              </label>
              <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className={INPUT_CLASS}>
                <option value="">{t(lang, 'غير محدد', 'Unassigned')}</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'ملاحظات الإضاءة والتكوين', 'Lighting & Framing Notes')}
            </label>
            <input
              type="text"
              value={lightingNotes}
              onChange={(e) => setLightingNotes(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'وصف تفصيلي', 'Description')}
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? t(lang, 'جارٍ الحفظ...', 'Saving...') : t(lang, 'حفظ اللقطة', 'Save Shot')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
