import { useMemo, useState, type FormEvent } from 'react';
import { Pencil, Pin, Plus, Search, StickyNote, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import type { Lang, NoteItem, NoteTargetType, PublicUser, WorkspaceSnapshot } from '../types';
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
} from '../components/ui';

interface NotesSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  currentUser: PublicUser;
  canEdit: boolean;
  onRefresh: () => Promise<void>;
  onApiError: (err: unknown) => void;
}

const TARGET_LABELS: Record<NoteTargetType, { ar: string; en: string }> = {
  general: { ar: 'عامة', en: 'General' },
  location: { ar: 'مكان / غرفة', en: 'Location' },
  photo: { ar: 'صورة', en: 'Photo' },
  plan: { ar: 'خطة تصوير', en: 'Shoot Plan' },
  shot: { ar: 'لقطة', en: 'Shot' },
};

export function NotesSection({
  lang,
  workspace,
  currentUser,
  canEdit,
  onRefresh,
  onApiError,
}: NotesSectionProps) {
  const { notes, locations, photos, plans, shots } = workspace;
  const [search, setSearch] = useState('');
  const [targetFilter, setTargetFilter] = useState<NoteTargetType | 'all'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<NoteItem | null>(null);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [targetType, setTargetType] = useState<NoteTargetType>('general');
  const [targetId, setTargetId] = useState('');
  const [pinned, setPinned] = useState(false);
  const [saving, setSaving] = useState(false);

  const targetName = useMemo(() => {
    const locMap = new Map(locations.map((l) => [l.id, l.name]));
    const photoMap = new Map(photos.map((p) => [p.id, p.title]));
    const planMap = new Map(plans.map((p) => [p.id, p.title]));
    const shotMap = new Map(shots.map((s) => [s.id, `${s.code} · ${s.title}`]));
    return (n: NoteItem) => {
      if (n.targetType === 'location' && n.targetId) return locMap.get(n.targetId) || '';
      if (n.targetType === 'photo' && n.targetId) return photoMap.get(n.targetId) || '';
      if (n.targetType === 'plan' && n.targetId) return planMap.get(n.targetId) || '';
      if (n.targetType === 'shot' && n.targetId) return shotMap.get(n.targetId) || '';
      return '';
    };
  }, [locations, photos, plans, shots]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      const okT = targetFilter === 'all' || n.targetType === targetFilter;
      const okQ =
        !q ||
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        targetName(n).toLowerCase().includes(q);
      return okT && okQ;
    });
  }, [notes, search, targetFilter, targetName]);

  function openCreate() {
    setEditing(null);
    setTitle('');
    setContent('');
    setTargetType('general');
    setTargetId('');
    setPinned(false);
    setModalOpen(true);
  }

  function openEdit(n: NoteItem) {
    setEditing(n);
    setTitle(n.title);
    setContent(n.content);
    setTargetType(n.targetType);
    setTargetId(n.targetId || '');
    setPinned(n.pinned);
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() && !content.trim()) return;
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        content: content.trim(),
        targetType,
        targetId: targetType === 'general' ? null : targetId || null,
        pinned,
      };
      if (editing) {
        await api.updateNote(editing.id, { ...payload, expectedVersion: editing.version });
      } else {
        await api.createNote(payload);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    } finally {
      setSaving(false);
    }
  }

  async function togglePin(n: NoteItem) {
    try {
      await api.updateNote(n.id, { pinned: !n.pinned, expectedVersion: n.version });
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function handleDelete(n: NoteItem) {
    if (!window.confirm(t(lang, `حذف الملاحظة "${n.title}"؟`, `Delete note "${n.title}"?`))) return;
    try {
      await api.deleteNote(n.id);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  const targetOptions =
    targetType === 'location'
      ? locations.map((x) => ({ id: x.id, label: x.name }))
      : targetType === 'photo'
        ? photos.map((x) => ({ id: x.id, label: x.title }))
        : targetType === 'plan'
          ? plans.map((x) => ({ id: x.id, label: x.title }))
          : targetType === 'shot'
            ? shots.map((x) => ({ id: x.id, label: `${x.code} · ${x.title}` }))
            : [];

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'دفتر المخرج', "Director's Notebook")}
        title={t(lang, 'الملاحظات المشتركة', 'Shared Notes')}
        subtitle={t(
          lang,
          'دوّن ملاحظات الفريق واربطها بمكان أو صورة أو خطة تصوير أو لقطة محددة.',
          'Capture shared notes linked to specific locations, photos, plans, or shots.'
        )}
        actions={
          canEdit ? (
            <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
              <Plus className="h-3.5 w-3.5" />
              <span>{t(lang, 'ملاحظة جديدة', 'New Note')}</span>
            </button>
          ) : undefined
        }
      />

      {notes.length > 0 && (
        <div className="mb-5 flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#62736F]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'ابحث في الملاحظات...', 'Search notes...')}
              className={`${INPUT_CLASS} py-2 ps-9 text-xs`}
            />
          </div>
          <select
            value={targetFilter}
            onChange={(e) => setTargetFilter(e.target.value as NoteTargetType | 'all')}
            className={SELECT_CLASS}
          >
            <option value="all">{t(lang, 'جميع الملاحظات', 'All notes')}</option>
            {(Object.keys(TARGET_LABELS) as NoteTargetType[]).map((tt) => (
              <option key={tt} value={tt}>
                {TARGET_LABELS[tt][lang]}
              </option>
            ))}
          </select>
        </div>
      )}

      {notes.length === 0 ? (
        <EmptyState
          icon={<StickyNote className="h-8 w-8" />}
          title={t(lang, 'لا توجد ملاحظات بعد', 'No notes yet')}
          description={t(
            lang,
            'أضف ملاحظات مشتركة حول الإضاءة أو ترتيب الزيارات أو المراجع المطلوبة للعبة JAMAATNA.',
            'Add shared notes about lighting, room visits, or references for JAMAATNA.'
          )}
          action={
            canEdit ? (
              <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t(lang, 'إضافة أول ملاحظة', 'Add First Note')}</span>
              </button>
            ) : undefined
          }
        />
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#C4CEC0] bg-white px-6 py-12 text-center text-xs text-[#62736F]">
          {t(lang, 'لا توجد ملاحظات مطابقة للبحث أو التصفية الحالية.', 'No notes match your current search or filter.')}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((n) => {
            const linked = targetName(n);
            const canDelete = currentUser.role === 'owner' || (canEdit && n.createdBy === currentUser.id);
            return (
              <article
                key={n.id}
                className={`flex flex-col justify-between rounded-xl border p-5 transition-colors ${
                  n.pinned
                    ? 'notebook-paper border-[#1D6472]/45'
                    : 'border-[#DCE2D9] bg-white'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {n.pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-[#1D6472]" aria-hidden="true" />}
                        <h3 className="font-display text-base font-semibold text-[#1B2825]">{n.title || t(lang, 'ملاحظة', 'Note')}</h3>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] font-medium text-[#1D6472]">
                        <span>{TARGET_LABELS[n.targetType][lang]}</span>
                        {linked && (
                          <>
                            <span aria-hidden="true" className="text-[#96AEA8]">·</span>
                            <span className="font-normal text-[#52625F]">{linked}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => togglePin(n)}
                            title={t(lang, n.pinned ? 'إلغاء التثبيت' : 'تثبيت', n.pinned ? 'Unpin' : 'Pin')}
                            className={`${BTN_ICON} ${n.pinned ? 'border-[#1D6472]/45 bg-[#E3EFF1] text-[#1D6472]' : ''}`}
                          >
                            <Pin className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(n)}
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
                          onClick={() => handleDelete(n)}
                          className={`${BTN_ICON} hover:border-[#9B2C3C]/45 hover:text-[#9B2C3C]`}
                          title={t(lang, 'حذف', 'Delete')}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="mt-3 whitespace-pre-wrap text-xs leading-relaxed text-[#435450] sm:text-[13px]">
                    {n.content}
                  </p>
                </div>
                <div className="mt-4 border-t border-[#DCE2D9]/80 pt-2.5">
                  <AuditMeta
                    createdByName={n.createdByName}
                    updatedByName={n.updatedByName}
                    updatedAt={n.updatedAt}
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
        title={editing ? t(lang, 'تعديل الملاحظة', 'Edit Note') : t(lang, 'ملاحظة جديدة', 'New Note')}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'العنوان', 'Title')}
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'مرتبطة بـ', 'Linked To')}
              </label>
              <select
                value={targetType}
                onChange={(e) => {
                  setTargetType(e.target.value as NoteTargetType);
                  setTargetId('');
                }}
                className={`${SELECT_CLASS} w-full`}
              >
                {(Object.keys(TARGET_LABELS) as NoteTargetType[]).map((tt) => (
                  <option key={tt} value={tt}>
                    {TARGET_LABELS[tt][lang]}
                  </option>
                ))}
              </select>
            </div>
            {targetType !== 'general' && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                  {t(lang, 'العنصر', 'Target Item')}
                </label>
                <select
                  value={targetId}
                  onChange={(e) => setTargetId(e.target.value)}
                  className={`${SELECT_CLASS} w-full`}
                >
                  <option value="">{t(lang, 'اختر...', 'Select...')}</option>
                  {targetOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'المحتوى', 'Content')} *
            </label>
            <textarea
              rows={5}
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-[#435450]">
            <input
              type="checkbox"
              checked={pinned}
              onChange={(e) => setPinned(e.target.checked)}
              className="accent-[#1D6472]"
            />
            <span>{t(lang, 'تثبيت الملاحظة في الأعلى', 'Pin note to top')}</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? t(lang, 'جارٍ الحفظ...', 'Saving...') : t(lang, 'حفظ الملاحظة', 'Save Note')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
