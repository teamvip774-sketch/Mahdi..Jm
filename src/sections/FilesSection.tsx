import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Download, FileText, Folder, FolderPlus, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatDateTime, t } from '../lib/i18n';
import type { FileFolder, Lang, ProjectFile, PublicUser, WorkspaceSnapshot } from '../types';
import { Modal } from '../components/Modal';
import {
  BTN_ICON,
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyState,
  INPUT_CLASS,
  PageHeader,
  SELECT_CLASS,
} from '../components/ui';

interface FilesSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  currentUser: PublicUser;
  canEdit: boolean;
  onRefresh: () => Promise<void>;
  onApiError: (err: unknown) => void;
}

export function FilesSection({
  lang,
  workspace,
  currentUser,
  canEdit,
  onRefresh,
  onApiError,
}: FilesSectionProps) {
  const { folders, files } = workspace;
  const [selectedFolder, setSelectedFolder] = useState<string | 'all' | 'root'>('all');
  const [search, setSearch] = useState('');

  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderParentId, setFolderParentId] = useState('');

  const [editingFolder, setEditingFolder] = useState<FileFolder | null>(null);
  const [editFolderName, setEditFolderName] = useState('');
  const [editFolderParentId, setEditFolderParentId] = useState('');

  const [editingFile, setEditingFile] = useState<ProjectFile | null>(null);
  const [editFileName, setEditFileName] = useState('');
  const [editFileFolderId, setEditFileFolderId] = useState('');
  const [editFileCategory, setEditFileCategory] = useState('');
  const [editFileDesc, setEditFileDesc] = useState('');

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploadFolderId, setUploadFolderId] = useState('');
  const [uploadCategory, setUploadCategory] = useState('reference');
  const [uploadDesc, setUploadDesc] = useState('');
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders]);

  function getFolderDescendantIds(rootId: string): Set<string> {
    const blocked = new Set<string>([rootId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of folders) {
        if (f.parentId && blocked.has(f.parentId) && !blocked.has(f.id)) {
          blocked.add(f.id);
          changed = true;
        }
      }
    }
    return blocked;
  }

  const orderedFolders = useMemo(() => {
    const result: Array<{ folder: FileFolder; depth: number }> = [];
    const byParent = new Map<string | null, FileFolder[]>();
    for (const f of folders) {
      const key = f.parentId && folderMap.has(f.parentId) ? f.parentId : null;
      const list = byParent.get(key) || [];
      list.push(f);
      byParent.set(key, list);
    }
    const visit = (parentId: string | null, depth: number, seen: Set<string>) => {
      const list = byParent.get(parentId) || [];
      for (const item of list) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push({ folder: item, depth });
        visit(item.id, depth + 1, seen);
      }
    };
    visit(null, 0, new Set());
    return result;
  }, [folders, folderMap]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files.filter((f) => {
      if (selectedFolder === 'root' && f.folderId !== null) return false;
      if (selectedFolder !== 'all' && selectedFolder !== 'root' && f.folderId !== selectedFolder) return false;
      if (
        q &&
        !f.name.toLowerCase().includes(q) &&
        !f.description.toLowerCase().includes(q) &&
        !f.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [files, selectedFolder, search]);

  async function createFolder(e: FormEvent) {
    e.preventDefault();
    if (!folderName.trim()) return;
    try {
      await api.createFolder({
        name: folderName.trim(),
        parentId: folderParentId || null,
      });
      setFolderName('');
      setFolderParentId('');
      setFolderModalOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  function openEditFolder(folder: FileFolder) {
    setEditingFolder(folder);
    setEditFolderName(folder.name);
    setEditFolderParentId(folder.parentId || '');
  }

  async function saveEditFolder(e: FormEvent) {
    e.preventDefault();
    if (!editingFolder || !editFolderName.trim()) return;
    try {
      await api.updateFolder(editingFolder.id, {
        name: editFolderName.trim(),
        parentId: editFolderParentId || null,
        expectedVersion: editingFolder.version,
      });
      setEditingFolder(null);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  function openEditFile(file: ProjectFile) {
    setEditingFile(file);
    setEditFileName(file.name);
    setEditFileFolderId(file.folderId || '');
    setEditFileCategory(file.category);
    setEditFileDesc(file.description);
  }

  async function saveEditFile(e: FormEvent) {
    e.preventDefault();
    if (!editingFile || !editFileName.trim()) return;
    try {
      await api.updateFile(editingFile.id, {
        name: editFileName.trim(),
        folderId: editFileFolderId || null,
        category: editFileCategory.trim() || 'reference',
        description: editFileDesc.trim(),
        expectedVersion: editingFile.version,
      });
      setEditingFile(null);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function deleteFolder(id: string, name: string) {
    if (
      !window.confirm(
        t(
          lang,
          `حذف المجلد "${name}"؟ ستبقى الملفات محفوظة بدون مجلد.`,
          `Delete folder "${name}"? Files will remain ungrouped.`
        )
      )
    ) {
      return;
    }
    try {
      await api.deleteFolder(id);
      if (selectedFolder === id) setSelectedFolder('all');
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (pendingFiles.length === 0) return;
    setUploading(true);
    try {
      const fd = new FormData();
      pendingFiles.forEach((f) => fd.append('files', f));
      if (uploadFolderId) fd.append('folderId', uploadFolderId);
      fd.append('category', uploadCategory.trim() || 'reference');
      fd.append('description', uploadDesc.trim());
      await api.uploadFiles(fd);
      setPendingFiles([]);
      setUploadDesc('');
      setUploadModalOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteFile(id: string, name: string) {
    if (!window.confirm(t(lang, `حذف الملف "${name}" نهائياً؟`, `Permanently delete "${name}"?`))) return;
    try {
      await api.deleteFile(id);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'أرشيف المستندات', 'Reference Archive')}
        title={t(lang, 'الملفات والمراجع', 'Project Files & References')}
        subtitle={t(
          lang,
          'ارفع ونظم تقارير التصوير وملفات المراجع والمستندات داخل مجلدات مرنة.',
          'Upload and organize shoot reports, reference documents, and project files inside custom folders.'
        )}
        actions={
          canEdit ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setFolderParentId(selectedFolder !== 'all' && selectedFolder !== 'root' ? selectedFolder : '');
                  setFolderModalOpen(true);
                }}
                className={BTN_SECONDARY}
              >
                <FolderPlus className="h-3.5 w-3.5 text-[#1D6472]" />
                <span>{t(lang, 'مجلد جديد', 'New Folder')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setUploadFolderId(selectedFolder !== 'all' && selectedFolder !== 'root' ? selectedFolder : '');
                  setUploadModalOpen(true);
                }}
                className={BTN_PRIMARY}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{t(lang, 'رفع ملف', 'Upload File')}</span>
              </button>
            </>
          ) : undefined
        }
      />

      <div className="grid gap-6 lg:grid-cols-12">
        <aside className="min-w-0 rounded-xl border border-[#DCE2D9] bg-white p-3 lg:col-span-3">
          <div className="mb-2 border-b border-[#EDF0EB] px-2 pb-2 pt-1 text-xs font-semibold text-[#1B2825]">
            {t(lang, 'المجلدات', 'Folders')}
          </div>
          <div className="space-y-0.5 text-xs">
            <button
              type="button"
              onClick={() => setSelectedFolder('all')}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 transition-colors ${
                selectedFolder === 'all'
                  ? 'bg-[#E3EFF1] font-medium text-[#154E5A]'
                  : 'text-[#435450] hover:bg-[#F6F7F4]'
              }`}
            >
              <span>{t(lang, 'جميع الملفات', 'All Files')}</span>
              <span className="font-mono text-[10px] tabular-nums">{files.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedFolder('root')}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 transition-colors ${
                selectedFolder === 'root'
                  ? 'bg-[#E3EFF1] font-medium text-[#154E5A]'
                  : 'text-[#435450] hover:bg-[#F6F7F4]'
              }`}
            >
              <span>{t(lang, 'بدون مجلد', 'Unfiled')}</span>
              <span className="font-mono text-[10px] tabular-nums">
                {files.filter((f) => f.folderId === null).length}
              </span>
            </button>
            {folders.length > 0 && <div className="my-2 border-t border-[#EDF0EB]" />}
            {orderedFolders.map(({ folder, depth }) => {
              const count = files.filter((f) => f.folderId === folder.id).length;
              const canDel = currentUser.role === 'owner' || (canEdit && folder.createdBy === currentUser.id);
              const indentClasses = ['ps-2.5', 'ps-5', 'ps-8', 'ps-11', 'ps-14'];
              const indentClass = indentClasses[Math.min(depth, 4)];
              return (
                <div
                  key={folder.id}
                  className={`group flex items-center justify-between rounded-lg py-2 pe-2 transition-colors ${indentClass} ${
                    selectedFolder === folder.id
                      ? 'bg-[#E3EFF1] font-medium text-[#154E5A]'
                      : 'text-[#435450] hover:bg-[#F6F7F4]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedFolder(folder.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-start"
                  >
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[#1D6472]" />
                    <span className="truncate">{folder.name}</span>
                    <span className="font-mono text-[10px] text-[#62736F] tabular-nums">{count}</span>
                  </button>
                  <div className="flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditFolder(folder)}
                        className="rounded p-1 text-[#62736F] hover:text-[#1D6472]"
                        title={t(lang, 'تعديل أو نقل المجلد', 'Rename or move folder')}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    )}
                    {canDel && (
                      <button
                        type="button"
                        onClick={() => deleteFolder(folder.id, folder.name)}
                        className="rounded p-1 text-[#62736F] hover:text-[#9B2C3C]"
                        title={t(lang, 'حذف المجلد', 'Delete folder')}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        <div className="min-w-0 lg:col-span-9">
          {files.length > 0 && (
            <div className="relative mb-4">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#62736F]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t(lang, 'ابحث في الملفات...', 'Search files...')}
                className={`${INPUT_CLASS} py-2 ps-9 text-xs`}
              />
            </div>
          )}

          {filtered.length === 0 ? (
            <EmptyState
              icon={<FileText className="h-8 w-8" />}
              title={t(lang, 'لا توجد ملفات مرفوعة', 'No files uploaded yet')}
              description={t(
                lang,
                'ارفع مستندات المشروع، المراجع، التقارير، ملفات PDF أو ZIP لحفظها ومشاركتها بين الجهازين.',
                'Upload project documents, PDFs, reports, references, or ZIP archives to share across devices.'
              )}
              action={
                canEdit ? (
                  <button type="button" onClick={() => setUploadModalOpen(true)} className={BTN_PRIMARY}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t(lang, 'رفع أول ملف', 'Upload First File')}</span>
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#DCE2D9] bg-white">
              <table className="w-full min-w-[640px] border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-[#DCE2D9] bg-[#EDF0EB]/70 text-[#435450]">
                    <th className="px-4 py-3 text-start font-medium">{t(lang, 'اسم الملف', 'File')}</th>
                    <th className="px-4 py-3 text-start font-medium">{t(lang, 'المجلد / التصنيف', 'Folder / Category')}</th>
                    <th className="px-4 py-3 text-start font-medium">{t(lang, 'الحجم', 'Size')}</th>
                    <th className="px-4 py-3 text-start font-medium">{t(lang, 'رفعه', 'Uploaded By')}</th>
                    <th className="px-4 py-3 text-end font-medium">{t(lang, 'إجراءات', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF0EB]">
                  {filtered.map((f) => {
                    const canDel = currentUser.role === 'owner' || (canEdit && f.createdBy === currentUser.id);
                    return (
                      <tr key={f.id} className="transition-colors hover:bg-[#F6F7F4]">
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#1B2825]">{f.name}</div>
                          {f.description && <div className="mt-0.5 text-[11px] text-[#52625F]">{f.description}</div>}
                        </td>
                        <td className="px-4 py-3 text-[#435450]">
                          <span>{f.folderId ? folderMap.get(f.folderId) || '—' : t(lang, 'بدون مجلد', 'Unfiled')}</span>
                          <span className="mx-1.5 text-[#96AEA8]">·</span>
                          <span className="text-[#1D6472]">{f.category}</span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[#435450] tabular-nums whitespace-nowrap">
                          {formatBytes(f.size)}
                        </td>
                        <td className="px-4 py-3 text-[#52625F]">
                          <div>{f.createdByName}</div>
                          <div className="font-mono text-[10px] text-[#62736F] tabular-nums">
                            {formatDateTime(f.createdAt, lang)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-end">
                          <div className="inline-flex items-center gap-1.5">
                            <a
                              href={f.url}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#1D6472]/35 bg-[#E3EFF1]/60 px-2.5 py-1 text-[11px] font-medium text-[#154E5A] transition-colors hover:bg-[#E3EFF1]"
                            >
                              <Download className="h-3 w-3" />
                              <span>{t(lang, 'تحميل', 'Download')}</span>
                            </a>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openEditFile(f)}
                                className={BTN_ICON}
                                title={t(lang, 'تعديل أو نقل الملف', 'Edit or move file')}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDel && (
                              <button
                                type="button"
                                onClick={() => handleDeleteFile(f.id, f.name)}
                                className={`${BTN_ICON} hover:border-[#9B2C3C]/45 hover:text-[#9B2C3C]`}
                                title={t(lang, 'حذف الملف', 'Delete file')}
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
        </div>
      </div>

      <Modal open={folderModalOpen} onClose={() => setFolderModalOpen(false)} title={t(lang, 'مجلد ملفات جديد', 'New Folder')}>
        <form onSubmit={createFolder} className="space-y-4">
          <input
            type="text"
            required
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
            placeholder={t(lang, 'اسم المجلد...', 'Folder name...')}
            className={INPUT_CLASS}
          />
          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">
              {t(lang, 'المجلد الأب (اختياري)', 'Parent Folder (optional)')}
            </label>
            <select
              value={folderParentId}
              onChange={(e) => setFolderParentId(e.target.value)}
              className={`${SELECT_CLASS} w-full`}
            >
              <option value="">{t(lang, 'مجلد رئيسي', 'Top-level folder')}</option>
              {orderedFolders.map(({ folder, depth }) => (
                <option key={folder.id} value={folder.id}>
                  {'— '.repeat(depth)}
                  {folder.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setFolderModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" className={BTN_PRIMARY}>
              {t(lang, 'إنشاء', 'Create')}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!editingFolder}
        onClose={() => setEditingFolder(null)}
        title={t(lang, 'تعديل أو نقل المجلد', 'Edit or Move Folder')}
      >
        <form onSubmit={saveEditFolder} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">
              {t(lang, 'اسم المجلد', 'Folder Name')}
            </label>
            <input
              type="text"
              required
              value={editFolderName}
              onChange={(e) => setEditFolderName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">
              {t(lang, 'المجلد الأب', 'Parent Folder')}
            </label>
            <select
              value={editFolderParentId}
              onChange={(e) => setEditFolderParentId(e.target.value)}
              className={`${SELECT_CLASS} w-full`}
            >
              <option value="">{t(lang, 'مجلد رئيسي', 'Top-level folder')}</option>
              {editingFolder &&
                (() => {
                  const blocked = getFolderDescendantIds(editingFolder.id);
                  return orderedFolders
                    .filter(({ folder }) => !blocked.has(folder.id))
                    .map(({ folder, depth }) => (
                      <option key={folder.id} value={folder.id}>
                        {'— '.repeat(depth)}
                        {folder.name}
                      </option>
                    ));
                })()}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditingFolder(null)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" className={BTN_PRIMARY}>
              {t(lang, 'حفظ', 'Save')}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!editingFile}
        onClose={() => setEditingFile(null)}
        title={t(lang, 'تعديل أو نقل الملف', 'Edit or Move File')}
      >
        <form onSubmit={saveEditFile} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">
              {t(lang, 'اسم العرض', 'Display Name')}
            </label>
            <input
              type="text"
              required
              value={editFileName}
              onChange={(e) => setEditFileName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'المجلد', 'Folder')}
              </label>
              <select
                value={editFileFolderId}
                onChange={(e) => setEditFileFolderId(e.target.value)}
                className={`${SELECT_CLASS} w-full`}
              >
                <option value="">{t(lang, 'بدون مجلد', 'Unfiled')}</option>
                {orderedFolders.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {'— '.repeat(depth)}
                    {folder.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'التصنيف', 'Category')}
              </label>
              <input
                type="text"
                value={editFileCategory}
                onChange={(e) => setEditFileCategory(e.target.value)}
                className={`${INPUT_CLASS} py-2 text-xs`}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">
              {t(lang, 'وصف مختصر', 'Description')}
            </label>
            <input
              type="text"
              value={editFileDesc}
              onChange={(e) => setEditFileDesc(e.target.value)}
              className={`${INPUT_CLASS} py-2 text-xs`}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditingFile(null)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" className={BTN_PRIMARY}>
              {t(lang, 'حفظ', 'Save')}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        title={t(lang, 'رفع ملفات المشروع', 'Upload Project Files')}
      >
        <form onSubmit={handleUpload} className="space-y-4">
          <div
            onClick={() => inputRef.current?.click()}
            className="frame-corners flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#1D6472]/45 bg-[#F6F7F4] px-4 py-8 text-center transition-colors hover:bg-[#E3EFF1]/50"
          >
            <Upload className="mb-2 h-6 w-6 text-[#1D6472]" />
            <div className="text-xs font-medium text-[#1B2825]">
              {pendingFiles.length > 0
                ? t(lang, `تم اختيار ${pendingFiles.length} ملف`, `${pendingFiles.length} file(s) selected`)
                : t(
                    lang,
                    'اضغط لاختيار ملفات (PDF, DOCX, XLSX, TXT, CSV, ZIP, وسائط...)',
                    'Click to choose files (PDF, DOCX, XLSX, TXT, CSV, ZIP, media...)'
                  )}
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              onChange={(e) => setPendingFiles(Array.from(e.target.files || []))}
              className="hidden"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'المجلد', 'Folder')}
              </label>
              <select
                value={uploadFolderId}
                onChange={(e) => setUploadFolderId(e.target.value)}
                className={`${SELECT_CLASS} w-full`}
              >
                <option value="">{t(lang, 'بدون مجلد', 'Unfiled')}</option>
                {folders.map((fd) => (
                  <option key={fd.id} value={fd.id}>
                    {fd.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'التصنيف', 'Category')}
              </label>
              <input
                type="text"
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value)}
                placeholder={t(lang, 'مرجع / تقرير / خطة...', 'reference / report...')}
                className={`${INPUT_CLASS} py-2 text-xs`}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">
              {t(lang, 'وصف مختصر', 'Description')}
            </label>
            <input
              type="text"
              value={uploadDesc}
              onChange={(e) => setUploadDesc(e.target.value)}
              className={`${INPUT_CLASS} py-2 text-xs`}
            />
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setUploadModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" disabled={uploading || pendingFiles.length === 0} className={BTN_PRIMARY}>
              {uploading ? t(lang, 'جارٍ الرفع...', 'Uploading...') : t(lang, 'رفع', 'Upload')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
