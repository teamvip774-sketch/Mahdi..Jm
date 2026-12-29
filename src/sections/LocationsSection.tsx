import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  FolderPlus,
  Images,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { PRIORITY_LABELS, STATUS_LABELS, STATUS_ORDER, t } from '../lib/i18n';
import type { Lang, LocationItem, Priority, PublicUser, ShootStatus, WorkspaceSnapshot } from '../types';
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

interface LocationsSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  currentUser: PublicUser;
  canEdit: boolean;
  onRefresh: () => Promise<void>;
  onApiError: (err: unknown) => void;
  onJumpToGallery: (locationId: string) => void;
}

export function LocationsSection({
  lang,
  workspace,
  currentUser,
  canEdit,
  onRefresh,
  onApiError,
  onJumpToGallery,
}: LocationsSectionProps) {
  const { locations, shots, photos } = workspace;
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ShootStatus | 'all'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LocationItem | null>(null);
  const [defaultParentId, setDefaultParentId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [description, setDescription] = useState('');
  const [lightingNotes, setLightingNotes] = useState('');
  const [status, setStatus] = useState<ShootStatus>('not_started');
  const [priority, setPriority] = useState<Priority>('medium');
  const [saving, setSaving] = useState(false);

  const shotCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of shots) {
      if (s.locationId) map.set(s.locationId, (map.get(s.locationId) || 0) + 1);
    }
    return map;
  }, [shots]);

  const photoCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of photos) {
      if (p.locationId) map.set(p.locationId, (map.get(p.locationId) || 0) + 1);
    }
    return map;
  }, [photos]);

  const filteredIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchSet = new Set<string>();
    for (const loc of locations) {
      const matchesQuery =
        !q ||
        loc.name.toLowerCase().includes(q) ||
        loc.description.toLowerCase().includes(q) ||
        loc.lightingNotes.toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'all' || loc.status === statusFilter;
      if (matchesQuery && matchesStatus) {
        matchSet.add(loc.id);
        let curr: LocationItem | undefined = loc;
        while (curr?.parentId) {
          matchSet.add(curr.parentId);
          curr = locations.find((l) => l.id === curr?.parentId);
        }
      }
    }
    return matchSet;
  }, [locations, search, statusFilter]);

  function openCreate(parent: string | null = null) {
    setEditing(null);
    setDefaultParentId(parent);
    setName('');
    setParentId(parent || '');
    setDescription('');
    setLightingNotes('');
    setStatus('not_started');
    setPriority('medium');
    setModalOpen(true);
  }

  function openEdit(loc: LocationItem) {
    setEditing(loc);
    setDefaultParentId(loc.parentId);
    setName(loc.name);
    setParentId(loc.parentId || '');
    setDescription(loc.description);
    setLightingNotes(loc.lightingNotes);
    setStatus(loc.status);
    setPriority(loc.priority);
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        parentId: parentId || null,
        description: description.trim(),
        lightingNotes: lightingNotes.trim(),
        status,
        priority,
      };
      if (editing) {
        await api.updateLocation(editing.id, { ...payload, expectedVersion: editing.version });
      } else {
        await api.createLocation(payload);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(loc: LocationItem, next: ShootStatus) {
    try {
      await api.updateLocation(loc.id, { status: next, expectedVersion: loc.version });
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function handleDelete(loc: LocationItem) {
    const ok = window.confirm(
      t(
        lang,
        `هل تريد حذف "${loc.name}" وأي أقسام فرعية تابعة له؟ (لن تُحذف الصور أو اللقطات بل ستبقى غير مصنفة)`,
        `Delete "${loc.name}" and any nested sub-sections? (Photos and shots will be kept and unlinked)`
      )
    );
    if (!ok) return;
    try {
      await api.deleteLocation(loc.id);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function moveSibling(siblings: LocationItem[], index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= siblings.length) return;
    const copy = [...siblings];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    try {
      await api.reorderLocations(copy.map((l) => l.id), workspace.orderVersions.locations);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  function renderBranch(parentKey: string | null, depth: number) {
    const siblings = locations
      .filter((l) => l.parentId === parentKey && filteredIds.has(l.id))
      .sort((a, b) => a.order - b.order);

    if (siblings.length === 0) return null;

    return (
      <div className={depth > 0 ? 'mt-3 space-y-3 border-s border-[#C4CEC0] ps-4 sm:ps-6' : 'space-y-3'}>
        {siblings.map((loc, idx) => {
          const canDelete = currentUser.role === 'owner' || (canEdit && loc.createdBy === currentUser.id);
          const sc = shotCounts.get(loc.id) || 0;
          const pc = photoCounts.get(loc.id) || 0;
          return (
            <div key={loc.id}>
              <article className="rounded-xl border border-[#DCE2D9] bg-white p-5 transition-colors hover:border-[#C4CEC0]">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h3 className="font-display text-lg font-semibold text-[#1B2825]">{loc.name}</h3>
                      <StatusText status={loc.status} lang={lang} />
                      <span className="text-xs text-[#9AA89D]" aria-hidden="true">·</span>
                      <PriorityText priority={loc.priority} lang={lang} />
                    </div>
                    {loc.description && (
                      <p className="mt-1.5 text-sm leading-relaxed text-[#435450]">{loc.description}</p>
                    )}
                    {loc.lightingNotes && (
                      <p className="mt-1.5 text-xs text-[#52625F]">
                        {t(lang, 'ملاحظات الإضاءة:', 'Lighting:')} {loc.lightingNotes}
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#52625F]">
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Camera className="h-3.5 w-3.5 text-[#1D6472]" />
                        {sc} {t(lang, 'لقطة', 'shots')}
                      </span>
                      <button
                        type="button"
                        onClick={() => onJumpToGallery(loc.id)}
                        className="inline-flex items-center gap-1.5 font-medium text-[#1D6472] hover:underline tabular-nums"
                      >
                        <Images className="h-3.5 w-3.5" />
                        {pc} {t(lang, 'صورة', 'photos')}
                      </button>
                    </div>
                    <div className="mt-2.5">
                      <AuditMeta
                        createdByName={loc.createdByName}
                        updatedByName={loc.updatedByName}
                        updatedAt={loc.updatedAt}
                        lang={lang}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {canEdit && (
                      <>
                        <StatusSelect
                          value={loc.status}
                          onChange={(st) => handleStatusChange(loc, st)}
                          lang={lang}
                        />
                        <button
                          type="button"
                          onClick={() => openCreate(loc.id)}
                          title={t(lang, 'إضافة قسم فرعي', 'Add sub-section')}
                          className={BTN_ICON}
                        >
                          <FolderPlus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSibling(siblings, idx, -1)}
                          disabled={idx === 0}
                          title={t(lang, 'تحريك لأعلى', 'Move up')}
                          className={BTN_ICON}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSibling(siblings, idx, 1)}
                          disabled={idx === siblings.length - 1}
                          title={t(lang, 'تحريك لأسفل', 'Move down')}
                          className={BTN_ICON}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(loc)}
                          title={t(lang, 'تعديل', 'Edit')}
                          className={BTN_ICON}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(loc)}
                        title={t(lang, 'حذف', 'Delete')}
                        className="inline-flex items-center justify-center rounded-lg border border-[#DCE2D9] bg-white p-1.5 text-[#62736F] transition-colors hover:border-[#9B2C3C]/50 hover:text-[#9B2C3C]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
              {renderBranch(loc.id, depth + 1)}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'خريطة بيت العود', 'Location Directory')}
        title={t(lang, 'الأماكن والغرف', 'Locations & Rooms')}
        subtitle={t(
          lang,
          'أنشئ وأعد تسمية ورتب أي عدد من الأماكن والغرف والأقسام الفرعية بحرية تامة.',
          'Create, rename, nest, and reorder unlimited locations, rooms, and sub-sections.'
        )}
        actions={
          canEdit ? (
            <button type="button" onClick={() => openCreate(null)} className={BTN_PRIMARY}>
              <Plus className="h-3.5 w-3.5" />
              <span>{t(lang, 'مكان أو غرفة جديدة', 'New Location')}</span>
            </button>
          ) : undefined
        }
      />

      {locations.length > 0 && (
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#62736F]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'ابحث في الأماكن والغرف...', 'Search locations and rooms...')}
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

      {locations.length === 0 ? (
        <EmptyState
          icon={<MapPin className="h-8 w-8" />}
          title={t(lang, 'لم تتم إضافة أي أماكن أو غرف بعد', 'No locations or rooms yet')}
          description={t(
            lang,
            'لا توجد أسماء غرف ثابتة داخل التطبيق. أضف أول مكان أو غرفة من بيت العود، ثم يمكنك إنشاء أقسام فرعية داخلها بحرية.',
            'No room names are hardcoded. Add your first location or room, then nest sub-sections inside it freely.'
          )}
          action={
            canEdit ? (
              <button type="button" onClick={() => openCreate(null)} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t(lang, 'إضافة أول مكان', 'Add First Location')}</span>
              </button>
            ) : undefined
          }
        />
      ) : filteredIds.size === 0 ? (
        <div className="rounded-xl border border-[#DCE2D9] bg-white p-8 text-center text-xs text-[#62736F]">
          {t(lang, 'لا توجد نتائج مطابقة للبحث.', 'No matching locations found.')}
        </div>
      ) : (
        renderBranch(null, 0)
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing
            ? t(lang, 'تعديل المكان / الغرفة', 'Edit Location')
            : defaultParentId
              ? t(lang, 'إضافة قسم فرعي', 'Add Sub-section')
              : t(lang, 'إضافة مكان / غرفة جديدة', 'New Location / Room')
        }
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'الاسم', 'Name')} *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t(lang, 'اكتب اسم المكان أو الغرفة', 'Enter location or room name')}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'ضمن قسم رئيسي (اختياري)', 'Parent Section (optional)')}
            </label>
            <select
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className={`${INPUT_CLASS} text-xs`}
            >
              <option value="">{t(lang, 'قسم رئيسي (بدون أب)', 'Top-level section')}</option>
              {locations
                .filter((l) => !editing || l.id !== editing.id)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'حالة التصوير', 'Shoot Status')}
              </label>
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
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'الوصف والتفاصيل', 'Description')}
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'ملاحظات الإضاءة والوقت المناسب', 'Lighting & Best Time Notes')}
            </label>
            <input
              type="text"
              value={lightingNotes}
              onChange={(e) => setLightingNotes(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? t(lang, 'جارٍ الحفظ...', 'Saving...') : t(lang, 'حفظ', 'Save')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
