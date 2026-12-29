import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Folder,
  FolderPlus,
  Images,
  MessageSquare,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { STATUS_LABELS, STATUS_ORDER, formatBytes, formatShortDate, t } from '../lib/i18n';
import type { AlbumItem, Lang, PhotoItem, PublicUser, ShootStatus, WorkspaceSnapshot } from '../types';
import { Modal } from '../components/Modal';
import {
  AuditMeta,
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyState,
  INPUT_CLASS,
  PageHeader,
  SELECT_CLASS,
  StatusSelect,
  StatusText,
} from '../components/ui';

interface GallerySectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  currentUser: PublicUser;
  canEdit: boolean;
  initialLocationFilter?: string | null;
  onClearInitialLocation?: () => void;
  onRefresh: () => Promise<void>;
  onApiError: (err: unknown) => void;
}

export function GallerySection({
  lang,
  workspace,
  currentUser,
  canEdit,
  initialLocationFilter,
  onClearInitialLocation,
  onRefresh,
  onApiError,
}: GallerySectionProps) {
  const { albums, photos, locations, shots, plans, notes } = workspace;

  const [selectedAlbumId, setSelectedAlbumId] = useState<string | 'all' | 'uncategorized'>('all');
  const [locationFilter, setLocationFilter] = useState<string>(initialLocationFilter || 'all');
  const [shotFilter, setShotFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<ShootStatus | 'all'>('all');
  const [dateFilter, setDateFilter] = useState('');
  const [search, setSearch] = useState('');

  const [albumModalOpen, setAlbumModalOpen] = useState(false);
  const [editingAlbum, setEditingAlbum] = useState<AlbumItem | null>(null);
  const [albumName, setAlbumName] = useState('');
  const [albumParentId, setAlbumParentId] = useState('');
  const [albumLocationId, setAlbumLocationId] = useState('');
  const [albumDesc, setAlbumDesc] = useState('');

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploadAlbumId, setUploadAlbumId] = useState('');
  const [uploadLocationId, setUploadLocationId] = useState('');
  const [uploadShotId, setUploadShotId] = useState('');
  const [uploadPlanId, setUploadPlanId] = useState('');
  const [uploadDate, setUploadDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [uploadStatus, setUploadStatus] = useState<ShootStatus>('shot');
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [editPhotoOpen, setEditPhotoOpen] = useState(false);
  const [photoDraft, setPhotoDraft] = useState<Partial<PhotoItem>>({});
  const [newNoteText, setNewNoteText] = useState('');

  useEffect(() => {
    if (initialLocationFilter) {
      setLocationFilter(initialLocationFilter);
      onClearInitialLocation?.();
    }
  }, [initialLocationFilter, onClearInitialLocation]);

  const locMap = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);
  const shotMap = useMemo(() => new Map(shots.map((s) => [s.id, s])), [shots]);
  const albumMap = useMemo(() => new Map(albums.map((a) => [a.id, a.name])), [albums]);

  const filteredPhotos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return photos.filter((p) => {
      if (selectedAlbumId === 'uncategorized' && p.albumId !== null) return false;
      if (selectedAlbumId !== 'all' && selectedAlbumId !== 'uncategorized' && p.albumId !== selectedAlbumId) {
        return false;
      }
      if (locationFilter !== 'all' && (p.locationId || '') !== locationFilter) return false;
      if (shotFilter !== 'all' && (p.shotId || '') !== shotFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (dateFilter && p.takenDate !== dateFilter) return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !p.caption.toLowerCase().includes(q) &&
        !p.originalName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [photos, selectedAlbumId, locationFilter, shotFilter, statusFilter, dateFilter, search]);

  const activePhotoIndex = activePhotoId ? filteredPhotos.findIndex((p) => p.id === activePhotoId) : -1;
  const activePhoto = activePhotoIndex >= 0 ? filteredPhotos[activePhotoIndex] : null;
  const activePhotoNotes = useMemo(
    () => (activePhoto ? notes.filter((n) => n.targetType === 'photo' && n.targetId === activePhoto.id) : []),
    [notes, activePhoto]
  );

  useEffect(() => {
    if (!activePhoto) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActivePhotoId(null);
      if (e.key === 'ArrowRight' && filteredPhotos.length > 1) {
        const nextIdx =
          lang === 'ar'
            ? (activePhotoIndex - 1 + filteredPhotos.length) % filteredPhotos.length
            : (activePhotoIndex + 1) % filteredPhotos.length;
        setActivePhotoId(filteredPhotos[nextIdx].id);
      }
      if (e.key === 'ArrowLeft' && filteredPhotos.length > 1) {
        const nextIdx =
          lang === 'ar'
            ? (activePhotoIndex + 1) % filteredPhotos.length
            : (activePhotoIndex - 1 + filteredPhotos.length) % filteredPhotos.length;
        setActivePhotoId(filteredPhotos[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activePhoto, activePhotoIndex, filteredPhotos, lang]);

  function openNewAlbum(parentId = '') {
    setEditingAlbum(null);
    setAlbumName('');
    setAlbumParentId(parentId);
    setAlbumLocationId('');
    setAlbumDesc('');
    setAlbumModalOpen(true);
  }

  function openEditAlbum(album: AlbumItem) {
    setEditingAlbum(album);
    setAlbumName(album.name);
    setAlbumParentId(album.parentId || '');
    setAlbumLocationId(album.locationId || '');
    setAlbumDesc(album.description);
    setAlbumModalOpen(true);
  }

  async function saveAlbum(e: FormEvent) {
    e.preventDefault();
    if (!albumName.trim()) return;
    try {
      const payload = {
        name: albumName.trim(),
        parentId: albumParentId || null,
        locationId: albumLocationId || null,
        description: albumDesc.trim(),
      };
      if (editingAlbum) {
        await api.updateAlbum(editingAlbum.id, { ...payload, expectedVersion: editingAlbum.version });
      } else {
        await api.createAlbum(payload);
      }
      setAlbumModalOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function deleteAlbum(album: AlbumItem) {
    if (
      !window.confirm(
        t(
          lang,
          `حذف الألبوم "${album.name}"؟ ستبقى الصور داخله محفوظة تحت "غير مصنفة".`,
          `Delete album "${album.name}"? Its photos will be preserved under Uncategorized.`
        )
      )
    ) {
      return;
    }
    try {
      await api.deleteAlbum(album.id);
      if (selectedAlbumId === album.id) setSelectedAlbumId('all');
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  function openUploadModal() {
    setPendingFiles([]);
    setUploadAlbumId(selectedAlbumId !== 'all' && selectedAlbumId !== 'uncategorized' ? selectedAlbumId : '');
    setUploadLocationId(locationFilter !== 'all' ? locationFilter : '');
    setUploadShotId(shotFilter !== 'all' ? shotFilter : '');
    setUploadPlanId('');
    setUploadDate(new Date().toISOString().slice(0, 10));
    setUploadStatus('shot');
    setUploadModalOpen(true);
  }

  async function handleUploadSubmit(e: FormEvent) {
    e.preventDefault();
    if (pendingFiles.length === 0) return;
    setUploading(true);
    try {
      const fd = new FormData();
      pendingFiles.forEach((f) => fd.append('photos', f));
      if (uploadAlbumId) fd.append('albumId', uploadAlbumId);
      if (uploadLocationId) fd.append('locationId', uploadLocationId);
      if (uploadShotId) fd.append('shotId', uploadShotId);
      if (uploadPlanId) fd.append('planId', uploadPlanId);
      fd.append('takenDate', uploadDate);
      fd.append('status', uploadStatus);
      await api.uploadPhotos(fd);
      setUploadModalOpen(false);
      setPendingFiles([]);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    } finally {
      setUploading(false);
    }
  }

  function openPhotoEdit(photo: PhotoItem) {
    setPhotoDraft({
      title: photo.title,
      caption: photo.caption,
      albumId: photo.albumId || '',
      locationId: photo.locationId || '',
      shotId: photo.shotId || '',
      planId: photo.planId || '',
      takenDate: photo.takenDate,
      status: photo.status,
    });
    setEditPhotoOpen(true);
  }

  async function savePhotoMeta(e: FormEvent) {
    e.preventDefault();
    if (!activePhoto) return;
    try {
      await api.updatePhoto(activePhoto.id, {
        title: photoDraft.title,
        caption: photoDraft.caption,
        albumId: photoDraft.albumId || null,
        locationId: photoDraft.locationId || null,
        shotId: photoDraft.shotId || null,
        planId: photoDraft.planId || null,
        takenDate: photoDraft.takenDate,
        status: photoDraft.status,
        expectedVersion: activePhoto.version,
      });
      setEditPhotoOpen(false);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function deletePhoto(photo: PhotoItem) {
    if (!window.confirm(t(lang, `حذف الصورة "${photo.title}" نهائياً؟`, `Permanently delete "${photo.title}"?`))) {
      return;
    }
    try {
      await api.deletePhoto(photo.id);
      if (activePhotoId === photo.id) setActivePhotoId(null);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function movePhotoOrder(photo: PhotoItem, dir: -1 | 1) {
    const idx = filteredPhotos.findIndex((p) => p.id === photo.id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= filteredPhotos.length) return;
    const copy = [...photos];
    const iA = copy.findIndex((p) => p.id === filteredPhotos[idx].id);
    const iB = copy.findIndex((p) => p.id === filteredPhotos[target].id);
    if (iA < 0 || iB < 0) return;
    const [m] = copy.splice(iA, 1);
    copy.splice(iB, 0, m);
    try {
      await api.reorderPhotos(copy.map((p) => p.id), workspace.orderVersions.photos);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  async function handleAddPhotoNote(e: FormEvent) {
    e.preventDefault();
    if (!activePhoto || !newNoteText.trim()) return;
    try {
      await api.createNote({
        title: activePhoto.title,
        content: newNoteText.trim(),
        targetType: 'photo',
        targetId: activePhoto.id,
      });
      setNewNoteText('');
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  function renderAlbumTree(parentId: string | null, depth = 0) {
    const children = albums.filter((a) => a.parentId === parentId).sort((a, b) => a.order - b.order);
    if (children.length === 0) return null;
    const indentClasses = ['ps-2.5', 'ps-6', 'ps-9', 'ps-12', 'ps-14'];
    const indent = indentClasses[Math.min(depth, 4)];
    return children.map((album) => {
      const count = photos.filter((p) => p.albumId === album.id).length;
      const isActive = selectedAlbumId === album.id;
      const canDelete = currentUser.role === 'owner' || (canEdit && album.createdBy === currentUser.id);
      return (
        <div key={album.id}>
          <div
            className={`group flex items-center justify-between gap-1 rounded-lg py-2 pe-2 text-xs transition-colors ${indent} ${
              isActive
                ? 'bg-[#E3EFF1] font-bold text-[#154E5A]'
                : 'font-medium text-[#435450] hover:bg-[#F1F5F3]'
            }`}
          >
            <button
              type="button"
              onClick={() => setSelectedAlbumId(album.id)}
              className="flex min-w-0 flex-1 items-center gap-2 text-start"
            >
              <Folder className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-[#1D6472]' : 'text-[#62736F]'}`} />
              <span className="truncate">{album.name}</span>
              <span className="font-mono text-[10px] text-[#62736F] tabular-nums">{count}</span>
            </button>
            {canEdit && (
              <div className="flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() => openNewAlbum(album.id)}
                  title={t(lang, 'ألبوم فرعي', 'Sub-album')}
                  className="rounded p-1 hover:text-[#1D6472]"
                >
                  <FolderPlus className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => openEditAlbum(album)}
                  title={t(lang, 'تعديل', 'Edit')}
                  className="rounded p-1 hover:text-[#1B2825]"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => deleteAlbum(album)}
                    title={t(lang, 'حذف', 'Delete')}
                    className="rounded p-1 hover:text-[#9B2C3C]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
          </div>
          {renderAlbumTree(album.id, depth + 1)}
        </div>
      );
    });
  }

  const uncategorizedCount = photos.filter((p) => p.albumId === null).length;
  const PrevIcon = lang === 'ar' ? ChevronRight : ChevronLeft;
  const NextIcon = lang === 'ar' ? ChevronLeft : ChevronRight;
  const MoveLeftIcon = lang === 'ar' ? ArrowRight : ArrowLeft;
  const MoveRightIcon = lang === 'ar' ? ArrowLeft : ArrowRight;

  return (
    <div>
      <PageHeader
        kicker={t(lang, 'لوحة الاتصال والألبومات', 'Archival Contact Sheet')}
        title={t(lang, 'معرض الصور', 'Photo Gallery')}
        subtitle={t(
          lang,
          'ارفع الصور الحقيقية ونظّمها داخل ألبومات ومجلدات فرعية مصنفة حسب المكان واللقطة والتاريخ.',
          'Upload real photos and organize them into nested albums classified by location, shot, and date.'
        )}
        actions={
          canEdit ? (
            <>
              <button type="button" onClick={() => openNewAlbum('')} className={BTN_SECONDARY}>
                <FolderPlus className="h-3.5 w-3.5 text-[#1D6472]" />
                <span>{t(lang, 'ألبوم جديد', 'New Album')}</span>
              </button>
              <button type="button" onClick={openUploadModal} className={BTN_PRIMARY}>
                <Upload className="h-3.5 w-3.5" />
                <span>{t(lang, 'رفع صور', 'Upload Photos')}</span>
              </button>
            </>
          ) : undefined
        }
      />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Albums binder sidebar */}
        <aside className="rounded-xl border border-[#DCE2D9] bg-white p-3.5 lg:col-span-3 lg:self-start">
          <div className="mb-2 px-2 py-1 text-xs font-bold text-[#1B2825]">
            {t(lang, 'الألبومات والمجلدات', 'Albums & Folders')}
          </div>
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => setSelectedAlbumId('all')}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs transition-colors ${
                selectedAlbumId === 'all'
                  ? 'bg-[#E3EFF1] font-bold text-[#154E5A]'
                  : 'font-medium text-[#435450] hover:bg-[#F1F5F3]'
              }`}
            >
              <span>{t(lang, 'جميع الصور', 'All Photos')}</span>
              <span className="font-mono text-[10px] tabular-nums">{photos.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedAlbumId('uncategorized')}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs transition-colors ${
                selectedAlbumId === 'uncategorized'
                  ? 'bg-[#E3EFF1] font-bold text-[#154E5A]'
                  : 'font-medium text-[#435450] hover:bg-[#F1F5F3]'
              }`}
            >
              <span>{t(lang, 'غير مصنفة', 'Uncategorized')}</span>
              <span className="font-mono text-[10px] tabular-nums">{uncategorizedCount}</span>
            </button>
            <div className="my-2 border-t border-[#DCE2D9]" />
            {renderAlbumTree(null, 0)}
            {albums.length === 0 && (
              <p className="px-2.5 py-3 text-[11px] leading-relaxed text-[#62736F]">
                {t(lang, 'أنشئ ألبومات أو مجلدات فرعية لتصنيف صور بيت العود.', 'Create albums or sub-albums to organize your photos.')}
              </p>
            )}
          </div>
        </aside>

        {/* Main photos contact sheet */}
        <div className="min-w-0 lg:col-span-9">
          <div className="mb-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#62736F]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t(lang, 'بحث في الصور...', 'Search photos...')}
                className={`${INPUT_CLASS} py-2 ps-8 text-xs`}
              />
            </div>
            <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className={SELECT_CLASS}>
              <option value="all">{t(lang, 'كل الأماكن', 'All locations')}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <select value={shotFilter} onChange={(e) => setShotFilter(e.target.value)} className={SELECT_CLASS}>
              <option value="all">{t(lang, 'كل اللقطات', 'All shots')}</option>
              {shots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.title}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ShootStatus | 'all')}
              className={SELECT_CLASS}
            >
              <option value="all">{t(lang, 'كل الحالات', 'All statuses')}</option>
              {STATUS_ORDER.map((st) => (
                <option key={st} value={st}>
                  {STATUS_LABELS[st][lang]}
                </option>
              ))}
            </select>
          </div>

          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#52625F]">
            <span className="font-mono tabular-nums">
              {filteredPhotos.length} {t(lang, 'صورة', 'photos')}
            </span>
            <div className="flex items-center gap-2">
              <label className="text-[11px]">{t(lang, 'تاريخ الالتقاط:', 'Date:')}</label>
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                dir="ltr"
                className="rounded-lg border border-[#C4CEC0] bg-white px-2 py-1 text-[11px] text-[#1B2825] tabular-nums focus:border-[#1D6472] focus:outline-none"
              />
              {(locationFilter !== 'all' || shotFilter !== 'all' || statusFilter !== 'all' || dateFilter || search) && (
                <button
                  type="button"
                  onClick={() => {
                    setLocationFilter('all');
                    setShotFilter('all');
                    setStatusFilter('all');
                    setDateFilter('');
                    setSearch('');
                  }}
                  className="text-[11px] font-medium text-[#1D6472] hover:underline"
                >
                  {t(lang, 'مسح الفلاتر', 'Clear filters')}
                </button>
              )}
            </div>
          </div>

          {filteredPhotos.length === 0 ? (
            <EmptyState
              icon={<Images className="h-8 w-8" />}
              title={t(lang, 'لا توجد صور مرفوعة مطابقة', 'No uploaded photos here yet')}
              description={t(
                lang,
                'ارفع صورك الحقيقية مباشرة من جهازك أو جوالك. لا يتم عرض أي صور افتراضية أو وهمية هنا.',
                'Upload real photos directly from your phone or computer. No mock or stock photos are displayed here.'
              )}
              action={
                canEdit ? (
                  <button type="button" onClick={openUploadModal} className={BTN_PRIMARY}>
                    <Upload className="h-3.5 w-3.5" />
                    <span>{t(lang, 'رفع صور الآن', 'Upload Photos')}</span>
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filteredPhotos.map((photo, idx) => (
                <article
                  key={photo.id}
                  className="group rounded-xl border border-[#DCE2D9] bg-white p-2.5 transition-colors hover:border-[#1D6472]/50"
                >
                  <button
                    type="button"
                    onClick={() => setActivePhotoId(photo.id)}
                    className="relative block aspect-[4/3] w-full overflow-hidden rounded-lg bg-[#EDF0EB]"
                  >
                    <img
                      src={photo.url}
                      alt={photo.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </button>
                  <div className="px-1 pt-3 pb-1">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setActivePhotoId(photo.id)}
                        className="min-w-0 truncate text-start text-sm font-bold text-[#1B2825] hover:text-[#1D6472]"
                      >
                        {photo.title}
                      </button>
                      <span className="font-mono text-[10px] text-[#62736F] tabular-nums shrink-0 pt-0.5">
                        #{String(idx + 1).padStart(2, '0')}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                      <StatusText status={photo.status} lang={lang} />
                      <span className="font-mono text-[11px] text-[#62736F] tabular-nums">
                        {formatShortDate(photo.takenDate, lang)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#52625F]">
                      {photo.albumId && <span>{albumMap.get(photo.albumId)}</span>}
                      {photo.albumId && photo.locationId && <span aria-hidden="true">·</span>}
                      {photo.locationId && <span>{locMap.get(photo.locationId)}</span>}
                    </div>
                    {canEdit && (
                      <div className="mt-2.5 flex items-center justify-between border-t border-[#DCE2D9] pt-2 text-[11px] text-[#62736F]">
                        <span className="truncate">{photo.createdByName}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => movePhotoOrder(photo, -1)}
                            disabled={idx === 0}
                            className="rounded p-1 hover:bg-[#EDF0EB] hover:text-[#1B2825] disabled:opacity-25"
                            title={t(lang, 'تقديم الترتيب', 'Move earlier')}
                          >
                            <MoveLeftIcon className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => movePhotoOrder(photo, 1)}
                            disabled={idx === filteredPhotos.length - 1}
                            className="rounded p-1 hover:bg-[#EDF0EB] hover:text-[#1B2825] disabled:opacity-25"
                            title={t(lang, 'تأخير الترتيب', 'Move later')}
                          >
                            <MoveRightIcon className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Album modal */}
      <Modal
        open={albumModalOpen}
        onClose={() => setAlbumModalOpen(false)}
        title={editingAlbum ? t(lang, 'تعديل الألبوم', 'Edit Album') : t(lang, 'إنشاء ألبوم جديد', 'New Album')}
      >
        <form onSubmit={saveAlbum} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">
              {t(lang, 'اسم الألبوم', 'Album Name')} *
            </label>
            <input
              type="text"
              required
              value={albumName}
              onChange={(e) => setAlbumName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'داخل ألبوم (اختياري)', 'Parent Album')}
              </label>
              <select
                value={albumParentId}
                onChange={(e) => setAlbumParentId(e.target.value)}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'ألبوم رئيسي', 'Top-level album')}</option>
                {albums
                  .filter((a) => !editingAlbum || a.id !== editingAlbum.id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                {t(lang, 'مرتبط بمكان (اختياري)', 'Linked Location')}
              </label>
              <select
                value={albumLocationId}
                onChange={(e) => setAlbumLocationId(e.target.value)}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'بدون ارتباط', 'Unlinked')}</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#435450]">{t(lang, 'وصف', 'Description')}</label>
            <textarea
              rows={2}
              value={albumDesc}
              onChange={(e) => setAlbumDesc(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAlbumModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" className={BTN_PRIMARY}>
              {t(lang, 'حفظ', 'Save')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Upload photos modal */}
      <Modal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        title={t(lang, 'رفع صور حقيقية إلى المعرض', 'Upload Real Photos')}
        subtitle={t(lang, 'JPEG, PNG, WebP, GIF, AVIF — حتى 25 ميجابايت لكل صورة.', 'JPEG, PNG, WebP, GIF, AVIF — up to 25 MB per image.')}
      >
        <form onSubmit={handleUploadSubmit} className="space-y-4">
          <div
            onClick={() => fileInputRef.current?.click()}
            className="frame-corners flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#1D6472]/50 bg-[#F6F7F4] px-4 py-8 text-center transition-colors hover:bg-[#E3EFF1]/50"
          >
            <Upload className="mb-2 h-6 w-6 text-[#1D6472]" />
            <div className="text-xs font-bold text-[#1B2825]">
              {pendingFiles.length > 0
                ? t(lang, `تم اختيار ${pendingFiles.length} صورة`, `${pendingFiles.length} image(s) selected`)
                : t(lang, 'اضغط لاختيار صورة أو عدة صور من جهازك', 'Click to select one or more images')}
            </div>
            {pendingFiles.length > 0 && (
              <div className="mt-2 max-h-24 w-full overflow-y-auto text-[11px] text-[#52625F]">
                {pendingFiles.map((f, i) => (
                  <div key={`${f.name}-${i}`} className="truncate font-mono tabular-nums">
                    {f.name} ({formatBytes(f.size)})
                  </div>
                ))}
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              multiple
              onChange={(e) => setPendingFiles(Array.from(e.target.files || []))}
              className="hidden"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'الألبوم', 'Album')}</label>
              <select
                value={uploadAlbumId}
                onChange={(e) => setUploadAlbumId(e.target.value)}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'غير مصنفة', 'Uncategorized')}</option>
                {albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'المكان / الغرفة', 'Location')}</label>
              <select
                value={uploadLocationId}
                onChange={(e) => setUploadLocationId(e.target.value)}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'غير محدد', 'Unassigned')}</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'اللقطة المرتبطة', 'Shot')}</label>
              <select
                value={uploadShotId}
                onChange={(e) => setUploadShotId(e.target.value)}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'بدون ارتباط', 'Unlinked')}</option>
                {shots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'خطة التصوير', 'Shoot Plan')}</label>
              <select
                value={uploadPlanId}
                onChange={(e) => setUploadPlanId(e.target.value)}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'بدون ارتباط', 'Unlinked')}</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'تاريخ الالتقاط', 'Taken Date')}</label>
              <input
                type="date"
                value={uploadDate}
                onChange={(e) => setUploadDate(e.target.value)}
                dir="ltr"
                className={`${INPUT_CLASS} text-xs tabular-nums`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'حالة الصورة', 'Status')}</label>
              <StatusSelect value={uploadStatus} onChange={setUploadStatus} lang={lang} className="w-full py-2" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setUploadModalOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" disabled={uploading || pendingFiles.length === 0} className={BTN_PRIMARY}>
              {uploading ? t(lang, 'جارٍ الرفع...', 'Uploading...') : t(lang, 'بدء الرفع', 'Upload Now')}
            </button>
          </div>
        </form>
      </Modal>

      {/* Lightbox viewer */}
      {activePhoto && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#1B2825]/92 backdrop-blur-sm lg:flex-row"
          role="dialog"
          aria-modal="true"
        >
          <div className="relative flex flex-1 items-center justify-center p-4 sm:p-8">
            <button
              type="button"
              onClick={() => setActivePhotoId(null)}
              className="absolute end-4 top-4 z-10 rounded-full border border-white/25 bg-[#1B2825]/80 p-2 text-white hover:bg-[#1D6472]"
              aria-label="Close lightbox"
            >
              <X className="h-5 w-5" />
            </button>

            {filteredPhotos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = (activePhotoIndex - 1 + filteredPhotos.length) % filteredPhotos.length;
                    setActivePhotoId(filteredPhotos[nextIdx].id);
                  }}
                  className="absolute start-4 top-1/2 -translate-y-1/2 rounded-full border border-white/25 bg-[#1B2825]/80 p-2.5 text-white hover:bg-[#1D6472]"
                  aria-label="Previous photo"
                >
                  <PrevIcon className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = (activePhotoIndex + 1) % filteredPhotos.length;
                    setActivePhotoId(filteredPhotos[nextIdx].id);
                  }}
                  className="absolute end-4 top-1/2 -translate-y-1/2 rounded-full border border-white/25 bg-[#1B2825]/80 p-2.5 text-white hover:bg-[#1D6472]"
                  aria-label="Next photo"
                >
                  <NextIcon className="h-5 w-5" />
                </button>
              </>
            )}

            <img
              src={activePhoto.url}
              alt={activePhoto.title}
              referrerPolicy="no-referrer"
              className="max-h-[75vh] max-w-full rounded-lg bg-white p-1.5 object-contain shadow-2xl lg:max-h-[86vh]"
            />
          </div>

          <div className="flex max-h-[45vh] w-full flex-col overflow-y-auto border-t border-[#DCE2D9] bg-white p-5 lg:max-h-none lg:w-96 lg:border-s lg:border-t-0">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-display text-lg font-semibold text-[#1B2825]">{activePhoto.title}</h3>
              <StatusText status={activePhoto.status} lang={lang} />
            </div>
            {activePhoto.caption && (
              <p className="mt-2 text-xs leading-relaxed text-[#435450]">{activePhoto.caption}</p>
            )}

            <div className="mt-4 space-y-1.5 border-y border-[#DCE2D9] py-3 text-xs text-[#435450]">
              <div>
                <span className="text-[#62736F]">{t(lang, 'الألبوم:', 'Album:')} </span>
                {activePhoto.albumId ? albumMap.get(activePhoto.albumId) : t(lang, 'غير مصنفة', 'Uncategorized')}
              </div>
              <div>
                <span className="text-[#62736F]">{t(lang, 'المكان:', 'Location:')} </span>
                {activePhoto.locationId ? locMap.get(activePhoto.locationId) : '—'}
              </div>
              <div>
                <span className="text-[#62736F]">{t(lang, 'اللقطة:', 'Shot:')} </span>
                {activePhoto.shotId ? shotMap.get(activePhoto.shotId)?.title || '—' : '—'}
              </div>
              <div className="tabular-nums">
                <span className="text-[#62736F]">{t(lang, 'التاريخ:', 'Date:')} </span>
                {formatShortDate(activePhoto.takenDate, lang)}
              </div>
              <div className="font-mono text-[11px] text-[#62736F] tabular-nums">
                {activePhoto.originalName} · {formatBytes(activePhoto.size)}
              </div>
            </div>

            <div className="mt-3">
              <AuditMeta
                createdByName={activePhoto.createdByName}
                updatedByName={activePhoto.updatedByName}
                updatedAt={activePhoto.updatedAt}
                lang={lang}
              />
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={activePhoto.url}
                download={activePhoto.originalName}
                className={BTN_SECONDARY}
              >
                <Download className="h-3.5 w-3.5 text-[#1D6472]" />
                <span>{t(lang, 'تحميل', 'Download')}</span>
              </a>
              {canEdit && (
                <button type="button" onClick={() => openPhotoEdit(activePhoto)} className={BTN_SECONDARY}>
                  <Pencil className="h-3.5 w-3.5" />
                  <span>{t(lang, 'نقل / تعديل', 'Move / Edit')}</span>
                </button>
              )}
              {(currentUser.role === 'owner' || (canEdit && activePhoto.createdBy === currentUser.id)) && (
                <button
                  type="button"
                  onClick={() => deletePhoto(activePhoto)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#9B2C3C]/35 bg-[#F9E8EB] px-3.5 py-2 text-xs font-medium text-[#9B2C3C] hover:bg-[#F3D2D8]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t(lang, 'حذف', 'Delete')}</span>
                </button>
              )}
            </div>

            {/* Linked notes */}
            <div className="mt-6 border-t border-[#DCE2D9] pt-4">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-[#1B2825]">
                <MessageSquare className="h-3.5 w-3.5 text-[#1D6472]" />
                <span>{t(lang, 'ملاحظات على هذه الصورة', 'Notes on this photo')}</span>
              </div>
              <div className="space-y-2">
                {activePhotoNotes.length === 0 ? (
                  <p className="text-[11px] text-[#62736F]">
                    {t(lang, 'لا توجد ملاحظات مرتبطة بهذه الصورة بعد.', 'No notes linked to this photo yet.')}
                  </p>
                ) : (
                  activePhotoNotes.map((n) => (
                    <div key={n.id} className="rounded-lg border border-[#DCE2D9] bg-[#F6F7F4] p-2.5 text-xs">
                      <p className="text-[#1B2825]">{n.content}</p>
                      <div className="mt-1 text-[10px] text-[#62736F]">{n.createdByName}</div>
                    </div>
                  ))
                )}
              </div>
              {canEdit && (
                <form onSubmit={handleAddPhotoNote} className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={newNoteText}
                    onChange={(e) => setNewNoteText(e.target.value)}
                    placeholder={t(lang, 'أضف ملاحظة...', 'Add a note...')}
                    className={`${INPUT_CLASS} py-1.5 text-xs`}
                  />
                  <button type="submit" className={BTN_PRIMARY}>
                    {t(lang, 'إضافة', 'Add')}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit photo modal */}
      <Modal
        open={editPhotoOpen}
        onClose={() => setEditPhotoOpen(false)}
        title={t(lang, 'تعديل ونقل الصورة', 'Edit & Move Photo')}
      >
        <form onSubmit={savePhotoMeta} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'العنوان', 'Title')}</label>
            <input
              type="text"
              value={photoDraft.title || ''}
              onChange={(e) => setPhotoDraft((d) => ({ ...d, title: e.target.value }))}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'الوصف', 'Caption')}</label>
            <textarea
              rows={2}
              value={photoDraft.caption || ''}
              onChange={(e) => setPhotoDraft((d) => ({ ...d, caption: e.target.value }))}
              className={INPUT_CLASS}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'نقل إلى ألبوم', 'Album')}</label>
              <select
                value={photoDraft.albumId || ''}
                onChange={(e) => setPhotoDraft((d) => ({ ...d, albumId: e.target.value }))}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'غير مصنفة', 'Uncategorized')}</option>
                {albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'المكان / الغرفة', 'Location')}</label>
              <select
                value={photoDraft.locationId || ''}
                onChange={(e) => setPhotoDraft((d) => ({ ...d, locationId: e.target.value }))}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'غير محدد', 'Unassigned')}</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'اللقطة', 'Shot')}</label>
              <select
                value={photoDraft.shotId || ''}
                onChange={(e) => setPhotoDraft((d) => ({ ...d, shotId: e.target.value }))}
                className={`${INPUT_CLASS} text-xs`}
              >
                <option value="">{t(lang, 'بدون ارتباط', 'Unlinked')}</option>
                {shots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">{t(lang, 'الحالة', 'Status')}</label>
              <StatusSelect
                value={(photoDraft.status as ShootStatus) || 'shot'}
                onChange={(st) => setPhotoDraft((d) => ({ ...d, status: st }))}
                lang={lang}
                className="w-full py-2"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditPhotoOpen(false)} className={BTN_SECONDARY}>
              {t(lang, 'إلغاء', 'Cancel')}
            </button>
            <button type="submit" className={BTN_PRIMARY}>
              {t(lang, 'حفظ', 'Save')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
