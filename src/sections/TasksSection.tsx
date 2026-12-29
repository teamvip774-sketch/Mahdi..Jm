import { useMemo, useState, type FormEvent } from 'react';
import { CheckSquare, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { PRIORITY_LABELS, STATUS_LABELS, STATUS_ORDER, formatShortDate, t } from '../lib/i18n';
import type { Lang, Priority, PublicUser, ShootStatus, TaskItem, WorkspaceSnapshot } from '../types';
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

interface TasksSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  currentUser: PublicUser;
  canEdit: boolean;
  onRefresh: () => Promise<void>;
  onApiError: (err: unknown) => void;
}

export function TasksSection({
  lang,
  workspace,
  currentUser,
  canEdit,
  onRefresh,
  onApiError,
}: TasksSectionProps) {
  const { tasks, users, locations, plans } = workspace;
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ShootStatus | 'all'>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TaskItem | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ShootStatus>('not_started');
  const [priority, setPriority] = useState<Priority>('medium');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [locationId, setLocationId] = useState('');
  const [planId, setPlanId] = useState('');
  const [saving, setSaving] = useState(false);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);
  const locMap = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((tk) => {
      const okQ = !q || tk.title.toLowerCase().includes(q) || tk.description.toLowerCase().includes(q);
      const okS = statusFilter === 'all' || tk.status === statusFilter;
      const okA = assigneeFilter === 'all' || (tk.assigneeId || '') === assigneeFilter;
      return okQ && okS && okA;
    });
  }, [tasks, search, statusFilter, assigneeFilter]);

  function openCreate() {
    setEditing(null);
    setTitle('');
    setDescription('');
    setStatus('not_started');
    setPriority('medium');
    setAssigneeId('');
    setDueDate('');
    setLocationId('');
    setPlanId('');
    setModalOpen(true);
  }

  function openEdit(tk: TaskItem) {
    setEditing(tk);
    setTitle(tk.title);
    setDescription(tk.description);
    setStatus(tk.status);
    setPriority(tk.priority);
    setAssigneeId(tk.assigneeId || '');
    setDueDate(tk.dueDate);
    setLocationId(tk.locationId || '');
    setPlanId(tk.planId || '');
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        status,
        priority,
        assigneeId: assigneeId || null,
        dueDate,
        locationId: locationId || null,
        planId: planId || null,
      };
      if (editing) {
        await api.updateTask(editing.id, { ...payload, expectedVersion: editing.version });
      } else {
        await api.createTask(payload);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    } finally {
      setSaving(false);
    }
  }

  async function quickStatus(tk: TaskItem, next: ShootStatus) {
    try {
      await api.updateTask(tk.id, { status: next, expectedVersion: tk.version });
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function handleDelete(tk: TaskItem) {
    if (!window.confirm(t(lang, `حذف المهمة "${tk.title}"؟`, `Delete task "${tk.title}"?`))) return;
    try {
      await api.deleteTask(tk.id);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'سجل التجهيز والمهام', 'Production Checklist')}
        title={t(lang, 'المهام', 'Tasks')}
        subtitle={t(
          lang,
          'وزّع مهام التجهيز والتصوير والمراجعة بين أعضاء الفريق مع الأولويات والمواعيد.',
          'Assign prep, shooting, and review tasks across team members with priorities and due dates.'
        )}
        actions={
          canEdit ? (
            <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
              <Plus className="h-3.5 w-3.5" />
              <span>{t(lang, 'مهمة جديدة', 'New Task')}</span>
            </button>
          ) : undefined
        }
      />

      {tasks.length > 0 && (
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#62736F]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'ابحث في المهام...', 'Search tasks...')}
              className={`${INPUT_CLASS} py-2 ps-9 text-xs`}
            />
          </div>
          <select
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className={`${SELECT_CLASS} w-full`}
          >
            <option value="all">{t(lang, 'جميع الأعضاء', 'All assignees')}</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ShootStatus | 'all')}
            className={`${SELECT_CLASS} w-full`}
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

      {tasks.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-8 w-8" />}
          title={t(lang, 'لا توجد مهام بعد', 'No tasks yet')}
          description={t(
            lang,
            'أنشئ المهام اليومية وحدد المسؤول عنها وحالتها وأولويتها لمتابعة التقدم بسهولة.',
            'Create tasks, assign owners, and set priorities to coordinate your shoot.'
          )}
          action={
            canEdit ? (
              <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t(lang, 'إضافة أول مهمة', 'Add First Task')}</span>
              </button>
            ) : undefined
          }
        />
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#C4CEC0] bg-white px-6 py-12 text-center text-xs text-[#62736F]">
          {t(lang, 'لا توجد مهام مطابقة للبحث أو التصفية الحالية.', 'No tasks match your current search or filter.')}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#DCE2D9] bg-white">
          <table className="w-full min-w-[700px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-[#DCE2D9] bg-[#EDF0EB]/70 text-[#435450]">
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'المهمة', 'Task')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'المسؤول', 'Assignee')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'الموعد', 'Due Date')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'الأولوية', 'Priority')}</th>
                <th className="px-4 py-3 text-start font-medium">{t(lang, 'الحالة', 'Status')}</th>
                <th className="px-4 py-3 text-end font-medium">{t(lang, 'إجراءات', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDF0EB]">
              {filtered.map((tk) => {
                const canDel = currentUser.role === 'owner' || (canEdit && tk.createdBy === currentUser.id);
                return (
                  <tr key={tk.id} className="transition-colors hover:bg-[#F6F7F4]">
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-[#1B2825]">{tk.title}</div>
                      {tk.description && <div className="mt-0.5 text-[11px] text-[#52625F]">{tk.description}</div>}
                      {tk.locationId && locMap.get(tk.locationId) && (
                        <div className="mt-1 text-[11px] font-medium text-[#1D6472]">
                          {locMap.get(tk.locationId)}
                        </div>
                      )}
                      <div className="mt-1.5">
                        <AuditMeta
                          createdByName={tk.createdByName}
                          updatedByName={tk.updatedByName}
                          updatedAt={tk.updatedAt}
                          lang={lang}
                        />
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-[#435450]">
                      {tk.assigneeId ? userMap.get(tk.assigneeId) || '—' : '—'}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[#52625F] tabular-nums whitespace-nowrap">
                      {tk.dueDate ? formatShortDate(tk.dueDate, lang) : '—'}
                    </td>
                    <td className="px-4 py-3.5">
                      <PriorityText priority={tk.priority} lang={lang} />
                    </td>
                    <td className="px-4 py-3.5">
                      {canEdit ? (
                        <StatusSelect value={tk.status} onChange={(next) => quickStatus(tk, next)} lang={lang} />
                      ) : (
                        <StatusText status={tk.status} lang={lang} />
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-end">
                      <div className="inline-flex items-center gap-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEdit(tk)}
                            className={BTN_ICON}
                            title={t(lang, 'تعديل', 'Edit')}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canDel && (
                          <button
                            type="button"
                            onClick={() => handleDelete(tk)}
                            className={`${BTN_ICON} hover:border-[#9B2C3C]/45 hover:text-[#9B2C3C]`}
                            title={t(lang, 'حذف', 'Delete')}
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
        title={editing ? t(lang, 'تعديل المهمة', 'Edit Task') : t(lang, 'مهمة جديدة', 'New Task')}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'عنوان المهمة', 'Task Title')} *
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'التفاصيل', 'Description')}
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'المسؤول', 'Assignee')}
              </label>
              <select
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className={`${SELECT_CLASS} w-full`}
              >
                <option value="">{t(lang, 'غير محدد', 'Unassigned')}</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'تاريخ الاستحقاق', 'Due Date')}
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                dir="ltr"
                className={`${INPUT_CLASS} py-2 text-xs tabular-nums`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'الحالة', 'Status')}
              </label>
              <StatusSelect value={status} onChange={setStatus} lang={lang} className="w-full py-2" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'الأولوية', 'Priority')}
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className={`${SELECT_CLASS} w-full`}
              >
                {(['high', 'medium', 'low'] as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p][lang]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'المكان المرتبط', 'Location')}
              </label>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className={`${SELECT_CLASS} w-full`}
              >
                <option value="">{t(lang, 'بدون ارتباط', 'Unlinked')}</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'خطة التصوير', 'Shoot Plan')}
              </label>
              <select
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
                className={`${SELECT_CLASS} w-full`}
              >
                <option value="">{t(lang, 'بدون ارتباط', 'Unlinked')}</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? t(lang, 'جارٍ الحفظ...', 'Saving...') : t(lang, 'حفظ المهمة', 'Save Task')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
