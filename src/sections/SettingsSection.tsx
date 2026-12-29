import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  Download,
  Globe,
  Info,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { api, type BackupImportResult } from '../lib/api';
import { DEFAULT_SECTION_LABELS, ROLE_LABELS, formatBytes, formatDateTime, t } from '../lib/i18n';
import type {
  Lang,
  PublicUser,
  SectionConfig,
  StorageStatus,
  WorkspaceSnapshot,
  ZipApplyResult,
  ZipPreviewResult,
} from '../types';
import { BTN_ICON, BTN_PRIMARY, BTN_SECONDARY, INPUT_CLASS, PageHeader, SELECT_CLASS } from '../components/ui';

interface SettingsSectionProps {
  lang: Lang;
  workspace: WorkspaceSnapshot;
  currentUser: PublicUser;
  onToggleLang: () => void;
  onRefresh: () => Promise<void>;
  onApiError: (err: unknown) => void;
  onNotify: (msg: string) => void;
}

export function SettingsSection({
  lang,
  workspace,
  currentUser,
  onToggleLang,
  onRefresh,
  onApiError,
  onNotify,
}: SettingsSectionProps) {
  const isOwner = currentUser.role === 'owner';
  const { settings, users, invites, activity, onlineUserIds } = workspace;

  const [name, setName] = useState(settings.name);
  const [subtitle, setSubtitle] = useState(settings.subtitle);
  const [description, setDescription] = useState(settings.description);
  const [sectionsDraft, setSectionsDraft] = useState<SectionConfig[]>(() =>
    [...settings.sections].sort((a, b) => a.order - b.order)
  );
  const [savingProject, setSavingProject] = useState(false);

  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [inviteRecipientName, setInviteRecipientName] = useState('');
  const [inviteTargetEmail, setInviteTargetEmail] = useState('');
  const [inviteDays, setInviteDays] = useState(7);
  const [inviteNote, setInviteNote] = useState('');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [latestInvite, setLatestInvite] = useState<{
    id: string;
    url: string;
    recipientName?: string;
    targetEmail?: string;
    role: 'editor' | 'viewer';
    expiresAt: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<BackupImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [zipLoading, setZipLoading] = useState(false);
  const [zipPreview, setZipPreview] = useState<ZipPreviewResult | null>(null);
  const [zipMode, setZipMode] = useState<'merge' | 'update-newer'>('merge');
  const [zipApplying, setZipApplying] = useState(false);
  const [zipResult, setZipResult] = useState<ZipApplyResult | null>(null);

  useEffect(() => {
    setName(settings.name);
    setSubtitle(settings.subtitle);
    setDescription(settings.description);
    setSectionsDraft([...settings.sections].sort((a, b) => a.order - b.order));
  }, [settings.version]);

  useEffect(() => {
    let active = true;
    api
      .getStorageStatus()
      .then((st) => {
        if (active) setStorageStatus(st);
      })
      .catch(() => {
        // non-fatal
      });
    return () => {
      active = false;
    };
  }, [workspace.photos.length, workspace.files.length]);

  async function handleZipFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isOwner) return;
    setImportError(null);
    setZipResult(null);
    setImportResult(null);
    if (zipPreview) {
      api.cancelBackupZip(zipPreview.token).catch(() => {});
      setZipPreview(null);
    }
    setZipLoading(true);
    try {
      const preview = await api.previewBackupZip(file);
      setZipPreview(preview);
      setZipMode('merge');
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : t(lang, 'فشل فحص ملف ZIP.', 'Failed to inspect ZIP archive.')
      );
      onApiError(err);
    } finally {
      setZipLoading(false);
    }
  }

  async function confirmZipRestore() {
    if (!zipPreview || !isOwner) return;
    setImportError(null);
    setZipApplying(true);
    try {
      const res = await api.applyBackupZip(zipPreview.token, zipMode);
      setZipResult(res);
      setZipPreview(null);
      await onRefresh();
      onNotify(
        t(
          lang,
          'تمت استعادة نسخة ZIP بأمان مع التحقق من بصمات SHA-256.',
          'ZIP backup restored safely with SHA-256 verification.'
        )
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : t(lang, 'فشلت استعادة نسخة ZIP.', 'ZIP restore failed.'));
      onApiError(err);
    } finally {
      setZipApplying(false);
    }
  }

  async function cancelZipRestore() {
    if (!zipPreview) return;
    const token = zipPreview.token;
    setZipPreview(null);
    try {
      await api.cancelBackupZip(token);
    } catch {
      // ignore cleanup error
    }
  }

  async function handleImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isOwner) return;
    setImportError(null);
    setImportResult(null);
    setZipResult(null);
    setImporting(true);
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const res = await api.importBackup(parsed);
      setImportResult(res);
      await onRefresh();
      onNotify(
        t(
          lang,
          'تم استيراد النسخة الاحتياطية بنجاح دون تكرار.',
          'Backup imported successfully without duplicates.'
        )
      );
    } catch (err) {
      const message =
        err instanceof SyntaxError
          ? t(lang, 'ملف JSON غير صالح.', 'Invalid JSON file.')
          : err instanceof Error
            ? err.message
            : t(lang, 'فشل استيراد النسخة الاحتياطية.', 'Backup import failed.');
      setImportError(message);
      onApiError(err);
    } finally {
      setImporting(false);
    }
  }

  async function saveProjectSettings(e: FormEvent) {
    e.preventDefault();
    if (!isOwner) return;
    setSavingProject(true);
    try {
      await api.updateSettings({
        name: name.trim(),
        subtitle: subtitle.trim(),
        description: description.trim(),
        sections: sectionsDraft.map((s, idx) => ({ ...s, order: idx })),
        expectedVersion: settings.version,
      });
      await onRefresh();
      onNotify(t(lang, 'تم حفظ إعدادات المشروع وترتيب الأقسام.', 'Project settings and section order saved.'));
    } catch (err) {
      onApiError(err);
    } finally {
      setSavingProject(false);
    }
  }

  function moveSection(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= sectionsDraft.length) return;
    const copy = [...sectionsDraft];
    const [m] = copy.splice(idx, 1);
    copy.splice(target, 0, m);
    setSectionsDraft(copy);
  }

  function updateSectionLabel(idx: number, field: 'customLabelAr' | 'customLabelEn', value: string) {
    setSectionsDraft((prev) => prev.map((s, i) => (i === idx ? { ...s, [field]: value } : s)));
  }

  async function createInvite(e: FormEvent) {
    e.preventDefault();
    if (!isOwner) return;
    setCreatingInvite(true);
    try {
      const res = await api.createInvite({
        role: inviteRole,
        recipientName: inviteRecipientName.trim() || undefined,
        targetEmail: inviteTargetEmail.trim() || undefined,
        note: inviteNote.trim(),
        expiresInDays: inviteDays,
      });
      const fullUrl = `${window.location.origin}${res.invitePath}`;
      setLatestInvite({
        id: res.invite.id,
        url: fullUrl,
        recipientName: res.invite.recipientName,
        targetEmail: res.invite.targetEmail,
        role: res.invite.role,
        expiresAt: res.invite.expiresAt,
      });
      setInviteRecipientName('');
      setInviteTargetEmail('');
      setInviteNote('');
      await onRefresh();
      onNotify(t(lang, 'تم إنشاء رابط دعوة شخصي فريد. انسخه الآن وأرسله للمدعو فقط.', 'Personal invitation link created. Copy and share it only with the invited person.'));
    } catch (err) {
      onApiError(err);
    } finally {
      setCreatingInvite(false);
    }
  }

  async function revokeInvite(id: string) {
    try {
      await api.revokeInvite(id);
      if (latestInvite?.id === id) setLatestInvite(null);
      await onRefresh();
      onNotify(t(lang, 'تم إلغاء رابط الدعوة.', 'Invitation link revoked.'));
    } catch (err) {
      onApiError(err);
    }
  }

  async function copyInviteUrl(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      onNotify(t(lang, 'تم نسخ رابط الدعوة الشخصي.', 'Personal invitation link copied.'));
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onNotify(url);
    }
  }

  async function changeRole(userId: string, role: 'editor' | 'viewer') {
    try {
      await api.updateUserRole(userId, role);
      await onRefresh();
      onNotify(t(lang, 'تم تحديث الصلاحية.', 'Member role updated.'));
    } catch (err) {
      onApiError(err);
    }
  }

  async function removeMember(user: PublicUser) {
    if (!window.confirm(t(lang, `إزالة العضو "${user.name}" من المشروع؟`, `Remove "${user.name}" from workspace?`))) {
      return;
    }
    try {
      await api.removeUser(user.id);
      await onRefresh();
    } catch (err) {
      onApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        kicker={t(lang, 'إدارة المساحة والأمان', 'Workspace Controls')}
        title={t(lang, 'الإعدادات وإدارة المشروع', 'Settings & Workspace')}
        subtitle={t(
          lang,
          'إدارة الحسابات والدعوات والصلاحيات وتخصيص أسماء وترتيب الأقسام والنسخ الاحتياطي.',
          'Manage members, invite codes, roles, custom section labels/order, and backups.'
        )}
        actions={
          <button type="button" onClick={onToggleLang} className={BTN_SECONDARY}>
            <Globe className="h-3.5 w-3.5 text-[#1D6472]" />
            <span>{lang === 'ar' ? 'التبديل إلى English' : 'Switch to العربية'}</span>
          </button>
        }
      />

      {/* Transparent Storage & Persistence Notice */}
      <div
        className={`flex items-start gap-3 rounded-xl border p-4 text-xs leading-relaxed ${
          storageStatus?.isEphemeralOverlay
            ? 'border-[#9B2C3C]/35 bg-[#F9E8EB] text-[#6D1B27]'
            : 'border-[#1D6472]/25 bg-[#E3EFF1] text-[#154E5A]'
        }`}
      >
        {storageStatus?.isEphemeralOverlay ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#9B2C3C]" />
        ) : (
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1D6472]" />
        )}
        <div className="space-y-1.5">
          <div className="font-semibold text-[#1B2825]">
            {storageStatus?.isEphemeralOverlay
              ? t(
                  lang,
                  'تنبيه: التخزين الحالي مؤقت — يجب تنزيل نسخة احتياطية خارج الخادم',
                  'Warning: Ephemeral Storage — Keep an Off-Server Backup'
                )
              : t(lang, 'حالة التخزين والمزامنة', 'Storage & Sync Architecture')}
          </div>
          <p>
            {storageStatus?.isEphemeralOverlay
              ? t(
                  lang,
                  `لا توجد مساحة تخزين دائمة (Persistent Volume) مركّبة في بيئة الاستضافة الحالية (نظام الملفات: ${storageStatus.filesystemType}). تبقى الصور والملفات والبيانات بعد إعادة تشغيل الخادم داخل نفس الحاوية، لكن إعادة بناء الحاوية أو استبدالها قد تمسح مجلد data/ بالكامل. احرص على تنزيل نسخة ZIP كاملة وحفظها خارج الخادم على جهازك بعد كل جلسة تصوير أو تعديل مهم.`,
                  `No Persistent Volume is attached in this hosting environment (filesystem: ${storageStatus.filesystemType}). Photos, files, and records survive server restarts inside the same container, but a container rebuild or replacement can wipe data/ completely. Download a full ZIP backup and store it off-server on your device after every shoot or major update.`
                )
              : t(
                  lang,
                  'يقوم التطبيق بتخزين البيانات والصور والملفات داخل مجلد data/ ويزامن التعديلات فورياً عبر WebSockets. استخدم تصدير ZIP الكامل أدناه لحفظ نسخ احتياطية موثّقة ببصمة SHA-256.',
                  'This app stores records, photos, and files inside data/ and syncs edits live via WebSockets. Use full ZIP export below to keep SHA-256 verified backups.'
                )}
          </p>
          {storageStatus && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 font-mono text-[11px] tabular-nums opacity-90">
              <span>
                {t(lang, 'الصور:', 'Photos:')} {storageStatus.photoCount} ({formatBytes(storageStatus.totalPhotosBytes)})
              </span>
              <span>
                {t(lang, 'الملفات:', 'Files:')} {storageStatus.fileCount} ({formatBytes(storageStatus.totalFilesBytes)})
              </span>
              <span>
                {t(lang, 'نظام الملفات:', 'FS:')} {storageStatus.filesystemType}
                {storageStatus.isEphemeralOverlay ? ` (${t(lang, 'مؤقت', 'ephemeral')})` : ''}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Team Members */}
      <section className="rounded-xl border border-[#DCE2D9] bg-white p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2 border-b border-[#EDF0EB] pb-3">
          <Users className="h-4 w-4 text-[#1D6472]" />
          <h2 className="font-display text-base font-semibold text-[#1B2825]">
            {t(lang, 'الأعضاء والصلاحيات', 'Team Members & Permissions')}
          </h2>
        </div>

        <div className="divide-y divide-[#EDF0EB]">
          {users.map((u) => {
            const isOnline = onlineUserIds.includes(u.id);
            return (
              <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-[#1B2825]">{u.name}</span>
                    {isOnline && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#226A4A]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#226A4A]" aria-hidden="true" />
                        {t(lang, 'متصل الآن', 'Online')}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-[#62736F]" dir="ltr">
                    {u.email}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {u.role === 'owner' || !isOwner ? (
                    <span className="text-xs font-medium text-[#1D6472]">{ROLE_LABELS[u.role][lang]}</span>
                  ) : (
                    <>
                      <select
                        value={u.role}
                        onChange={(e) => changeRole(u.id, e.target.value as 'editor' | 'viewer')}
                        className={`${SELECT_CLASS} py-1.5`}
                      >
                        <option value="editor">{ROLE_LABELS.editor[lang]}</option>
                        <option value="viewer">{ROLE_LABELS.viewer[lang]}</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => removeMember(u)}
                        className={`${BTN_ICON} hover:border-[#9B2C3C]/45 hover:text-[#9B2C3C]`}
                        title={t(lang, 'إزالة العضو', 'Remove member')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Personal invitation links creation & management (owner only) */}
        {isOwner && (
          <div className="mt-5 border-t border-[#EDF0EB] pt-5">
            <h3 className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-[#1B2825]">
              <UserPlus className="h-3.5 w-3.5 text-[#1D6472]" />
              <span>{t(lang, 'روابط الدعوة الشخصية (استخدام واحد فقط)', 'Personal Invitation Links (Single Use)')}</span>
            </h3>
            <p className="mb-3 text-[11px] leading-relaxed text-[#62736F]">
              {t(
                lang,
                'أنشئ رابطاً مستقلاً لكل شخص. يُحفظ رمز الدعوة على الخادم بصيغة hash مشفّرة، ويمكن ربط الرابط ببريد أو اسم مستخدم محدد لمنع أي شخص آخر من استخدامه.',
                'Create a unique link for each person. Tokens are stored hashed on the server and can be bound to a specific email or username so no one else can use them.'
              )}
            </p>
            <form onSubmit={createInvite} className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
              <input
                type="text"
                value={inviteRecipientName}
                onChange={(e) => setInviteRecipientName(e.target.value)}
                placeholder={t(lang, 'اسم المدعو (اختياري، مثال: سارة)', 'Recipient name (optional)')}
                className={`${INPUT_CLASS} py-2 text-xs lg:col-span-3`}
              />
              <input
                type="text"
                value={inviteTargetEmail}
                onChange={(e) => setInviteTargetEmail(e.target.value)}
                placeholder={t(lang, 'بريد أو اسم مستخدم المدعو (للربط)', 'Bind to email / username (optional)')}
                dir="ltr"
                className={`${INPUT_CLASS} py-2 text-xs lg:col-span-4`}
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
                className={`${SELECT_CLASS} lg:col-span-2`}
              >
                <option value="editor">{t(lang, 'محرر (Editor)', 'Editor')}</option>
                <option value="viewer">{t(lang, 'مشاهد (Viewer)', 'Viewer')}</option>
              </select>
              <select
                value={inviteDays}
                onChange={(e) => setInviteDays(Number(e.target.value))}
                className={`${SELECT_CLASS} lg:col-span-3`}
              >
                <option value={1}>{t(lang, 'صالح ليوم واحد', 'Expires in 1 day')}</option>
                <option value={3}>{t(lang, 'صالح لـ 3 أيام', 'Expires in 3 days')}</option>
                <option value={7}>{t(lang, 'صالح لـ 7 أيام', 'Expires in 7 days')}</option>
                <option value={14}>{t(lang, 'صالح لـ 14 يوماً', 'Expires in 14 days')}</option>
                <option value={30}>{t(lang, 'صالح لـ 30 يوماً', 'Expires in 30 days')}</option>
              </select>
              <input
                type="text"
                value={inviteNote}
                onChange={(e) => setInviteNote(e.target.value)}
                placeholder={t(lang, 'ملاحظة داخلية خاصة بك (لا تظهر للمدعو)', 'Private owner note (hidden from invitee)')}
                className={`${INPUT_CLASS} py-2 text-xs sm:col-span-2 lg:col-span-9`}
              />
              <button
                type="submit"
                disabled={creatingInvite}
                className={`${BTN_PRIMARY} sm:col-span-2 lg:col-span-3`}
              >
                {creatingInvite
                  ? t(lang, 'جارٍ الإنشاء...', 'Creating...')
                  : t(lang, 'إنشاء رابط شخصي', 'Create Personal Link')}
              </button>
            </form>

            {latestInvite && (
              <div className="mt-4 rounded-xl border border-[#1D6472]/45 bg-[#E3EFF1]/65 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#154E5A]">
                    {t(lang, 'تم إنشاء رابط الدعوة الشخصي — انسخه الآن', 'Personal Invitation Link Ready — Copy Now')}
                  </div>
                  <button
                    type="button"
                    onClick={() => setLatestInvite(null)}
                    className="text-[11px] text-[#435450] hover:text-[#1B2825]"
                  >
                    {t(lang, 'إخفاء', 'Dismiss')}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-[#435450]">
                  {t(
                    lang,
                    'يُحفظ هذا الرابط مشفّراً بصيغة hash على الخادم ولن يظهر كاملاً مرة أخرى بعد مغادرة الصفحة أو تحديثها.',
                    'This link is stored hashed on the server and will not be displayed in full again after you leave or refresh this page.'
                  )}
                </p>
                <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    type="text"
                    readOnly
                    value={latestInvite.url}
                    dir="ltr"
                    onFocus={(e) => e.currentTarget.select()}
                    className={`${INPUT_CLASS} flex-1 bg-white py-2 font-mono text-[11px] text-[#1D6472]`}
                  />
                  <button
                    type="button"
                    onClick={() => copyInviteUrl(latestInvite.id, latestInvite.url)}
                    className={BTN_PRIMARY}
                  >
                    {copiedId === latestInvite.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{t(lang, 'نسخ الرابط الشخصي', 'Copy Personal Link')}</span>
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[#435450]">
                  {latestInvite.recipientName && (
                    <span>
                      {t(lang, 'المدعو:', 'For:')} <strong>{latestInvite.recipientName}</strong>
                    </span>
                  )}
                  {latestInvite.targetEmail && (
                    <span>
                      {t(lang, 'مربوط بالحساب:', 'Bound to:')}{' '}
                      <strong className="font-mono" dir="ltr">
                        {latestInvite.targetEmail}
                      </strong>
                    </span>
                  )}
                  <span>
                    {t(lang, 'الصلاحية:', 'Role:')} <strong>{ROLE_LABELS[latestInvite.role][lang]}</strong>
                  </span>
                </div>
              </div>
            )}

            {invites.length > 0 && (
              <div className="mt-4 divide-y divide-[#EDF0EB] rounded-xl border border-[#DCE2D9] bg-[#F6F7F4]">
                {invites.map((inv) => {
                  const status = inv.status;
                  const statusText =
                    status === 'active'
                      ? t(lang, 'صالحة', 'Active')
                      : status === 'used'
                        ? `${t(lang, 'مستخدمة', 'Used')}${inv.usedByName ? ` · ${inv.usedByName}` : ''}`
                        : status === 'declined'
                          ? t(lang, 'مرفوضة من المدعو', 'Declined')
                          : status === 'revoked'
                            ? t(lang, 'ملغاة', 'Revoked')
                            : t(lang, 'منتهية', 'Expired');
                  const statusColor =
                    status === 'active'
                      ? 'text-[#226A4A]'
                      : status === 'used'
                        ? 'text-[#1E5C8A]'
                        : status === 'declined' || status === 'revoked'
                          ? 'text-[#9B2C3C]'
                          : 'text-[#94620E]';
                  return (
                    <div key={inv.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#1B2825]">
                            {inv.recipientName || t(lang, 'دعوة شخصية', 'Personal Link')}
                          </span>
                          <span className="font-mono text-[11px] text-[#62736F]" dir="ltr">
                            #{inv.tokenHint}
                          </span>
                          <span className="text-[#52625F]">· {ROLE_LABELS[inv.role][lang]}</span>
                          <span className={`font-medium ${statusColor}`}>· {statusText}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#62736F]">
                          {inv.targetEmail && (
                            <span dir="ltr" className="font-mono text-[#1D6472]">
                              {inv.targetEmail}
                            </span>
                          )}
                          {inv.usedByEmail && (
                            <span>
                              {t(lang, 'انضم:', 'Joined:')}{' '}
                              <span dir="ltr" className="font-mono">
                                {inv.usedByEmail}
                              </span>
                            </span>
                          )}
                          <span className="font-mono tabular-nums">
                            {t(lang, 'ينتهي:', 'Expires:')} {formatDateTime(inv.expiresAt, lang)}
                          </span>
                        </div>
                        {inv.note && <div className="text-[11px] text-[#62736F]">{inv.note}</div>}
                      </div>
                      <div className="flex items-center gap-2">
                        {status === 'active' && latestInvite?.id === inv.id && (
                          <button
                            type="button"
                            onClick={() => copyInviteUrl(inv.id, latestInvite.url)}
                            className={`${BTN_SECONDARY} px-2.5 py-1 text-[11px]`}
                          >
                            {copiedId === inv.id ? (
                              <Check className="h-3 w-3 text-[#226A4A]" />
                            ) : (
                              <Copy className="h-3 w-3 text-[#1D6472]" />
                            )}
                            <span>{t(lang, 'نسخ الرابط', 'Copy link')}</span>
                          </button>
                        )}
                        {status === 'active' && (
                          <button
                            type="button"
                            onClick={() => revokeInvite(inv.id)}
                            className="rounded-lg border border-[#9B2C3C]/35 bg-white px-2.5 py-1 text-[11px] font-medium text-[#9B2C3C] transition-colors hover:bg-[#F9E8EB]"
                          >
                            {t(lang, 'إلغاء', 'Revoke')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Project Identity & Customizable Section Order / Names */}
      <section className="rounded-xl border border-[#DCE2D9] bg-white p-5 sm:p-6">
        <h2 className="mb-4 border-b border-[#EDF0EB] pb-3 font-display text-base font-semibold text-[#1B2825]">
          {t(lang, 'بيانات المشروع وتخصيص الأقسام', 'Project Details & Custom Sections')}
        </h2>
        <form onSubmit={saveProjectSettings} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'اسم مساحة العمل', 'Workspace Name')}
              </label>
              <input
                type="text"
                disabled={!isOwner}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#435450]">
                {t(lang, 'العنوان الفرعي', 'Subtitle')}
              </label>
              <input
                type="text"
                disabled={!isOwner}
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#435450]">
              {t(lang, 'وصف المشروع', 'Description')}
            </label>
            <textarea
              rows={2}
              disabled={!isOwner}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="border-t border-[#EDF0EB] pt-4">
            <h3 className="mb-3 text-xs font-semibold text-[#435450]">
              {t(lang, 'تخصيص ترتيب وأسماء الأقسام في القائمة الجانبية', 'Customize Sidebar Section Order & Labels')}
            </h3>
            <div className="space-y-2">
              {sectionsDraft.map((sec, idx) => (
                <div
                  key={sec.id}
                  className="grid grid-cols-1 gap-2 rounded-lg border border-[#DCE2D9] bg-[#F6F7F4] p-2.5 sm:grid-cols-12 sm:items-center"
                >
                  <div className="text-xs font-medium text-[#52625F] sm:col-span-3">
                    {DEFAULT_SECTION_LABELS[sec.id][lang]}
                  </div>
                  <div className="sm:col-span-4">
                    <input
                      type="text"
                      disabled={!isOwner}
                      value={sec.customLabelAr || ''}
                      onChange={(e) => updateSectionLabel(idx, 'customLabelAr', e.target.value)}
                      placeholder={DEFAULT_SECTION_LABELS[sec.id].ar}
                      className={`${INPUT_CLASS} py-1.5 text-xs`}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <input
                      type="text"
                      disabled={!isOwner}
                      dir="ltr"
                      value={sec.customLabelEn || ''}
                      onChange={(e) => updateSectionLabel(idx, 'customLabelEn', e.target.value)}
                      placeholder={DEFAULT_SECTION_LABELS[sec.id].en}
                      className={`${INPUT_CLASS} py-1.5 text-xs`}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-1 sm:col-span-2">
                    {isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => moveSection(idx, -1)}
                          disabled={idx === 0}
                          className={BTN_ICON}
                          aria-label={t(lang, 'تحريك للأعلى', 'Move up')}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSection(idx, 1)}
                          disabled={idx === sectionsDraft.length - 1}
                          className={BTN_ICON}
                          aria-label={t(lang, 'تحريك للأسفل', 'Move down')}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {isOwner && (
            <div className="flex justify-end pt-2">
              <button type="submit" disabled={savingProject} className={`${BTN_PRIMARY} px-5`}>
                {savingProject ? t(lang, 'جارٍ الحفظ...', 'Saving...') : t(lang, 'حفظ الإعدادات', 'Save Settings')}
              </button>
            </div>
          )}
        </form>
      </section>

      {/* Backup Export & Restore */}
      <section className="rounded-xl border border-[#DCE2D9] bg-white p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-[#1B2825]">
              {t(lang, 'النسخ الاحتياطي الكامل والاستعادة الآمنة', 'Full ZIP Backup & Safe Restore')}
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#52625F]">
              {t(
                lang,
                'صدّر نسخة ZIP كاملة تشمل جميع الصور والملفات الكبيرة دون حد 10MB/40MB مع التحقق عبر SHA-256. عند الاستعادة تظهر معاينة كاملة قبل اعتماد أي تغيير، مع أخذ لقطة أمان تلقائية لـ store.json. متاح للمالك فقط.',
                'Export a streaming ZIP archive with all large photos and files (no 10MB/40MB cap) verified with SHA-256. Restores show a full preview before applying and save an automatic pre-restore safety snapshot. Owner only.'
              )}
            </p>
          </div>
          {isOwner ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a href="/api/backup/export-zip" className={BTN_PRIMARY}>
                <Archive className="h-3.5 w-3.5" />
                <span>{t(lang, 'تصدير ZIP كامل', 'Export Full ZIP')}</span>
              </a>
              <input
                ref={zipInputRef}
                type="file"
                accept="application/zip,.zip"
                onChange={handleZipFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={zipLoading}
                onClick={() => zipInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D6472]/45 bg-[#E3EFF1]/60 px-3.5 py-2 text-xs font-medium text-[#154E5A] transition-colors hover:bg-[#E3EFF1] disabled:opacity-60 whitespace-nowrap"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {zipLoading
                    ? t(lang, 'جارٍ فحص ZIP...', 'Verifying ZIP...')
                    : t(lang, 'معاينة واستعادة ZIP', 'Preview & Restore ZIP')}
                </span>
              </button>
              <a href="/api/backup" className={`${BTN_SECONDARY} px-3`}>
                <Download className="h-3.5 w-3.5 text-[#52625F]" />
                <span>{t(lang, 'JSON فقط', 'JSON Only')}</span>
              </a>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => importInputRef.current?.click()}
                className={`${BTN_SECONDARY} px-3`}
              >
                <Upload className="h-3.5 w-3.5 text-[#52625F]" />
                <span>
                  {importing
                    ? t(lang, 'جارٍ الاستيراد...', 'Importing...')
                    : t(lang, 'استيراد JSON', 'Import JSON')}
                </span>
              </button>
            </div>
          ) : (
            <span className="text-xs text-[#62736F]">
              {t(lang, 'مقتصر على مالك المشروع', 'Restricted to workspace owner')}
            </span>
          )}
        </div>

        {/* Last verified server-side backup export status (owner only) */}
        {isOwner && (
          <div className="mt-4 flex flex-col gap-1.5 rounded-lg border border-[#DCE2D9] bg-[#F6F7F4] px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <div className="font-medium text-[#1B2825]">
                {t(lang, 'آخر تصدير مكتمل من الخادم', 'Last Completed Server Export')}
              </div>
              {workspace.lastBackupExport ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#435450]">
                  <span className="font-mono font-medium text-[#1D6472] tabular-nums">
                    {formatDateTime(workspace.lastBackupExport.at, lang)}
                  </span>
                  <span className="font-mono uppercase text-[#1B2825]">
                    {workspace.lastBackupExport.format}
                  </span>
                  <span className="font-mono tabular-nums">
                    {t(lang, 'وسائط:', 'Media:')} {workspace.lastBackupExport.mediaCount}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatBytes(workspace.lastBackupExport.totalBytes)}
                  </span>
                  <span>
                    {t(lang, 'بواسطة:', 'By:')} {workspace.lastBackupExport.byName}
                  </span>
                </div>
              ) : (
                <div className="text-[11px] text-[#94620E]">
                  {t(lang, 'لم يُسجَّل أي تصدير مكتمل بعد.', 'No completed backup export has been recorded yet.')}
                </div>
              )}
            </div>
            <p className="max-w-xs text-[11px] leading-relaxed text-[#62736F]">
              {t(
                lang,
                'يُثبت هذا التاريخ اكتمال الإرسال من الخادم فقط، ولا يمكن للنظام التحقق من بقاء الملف محفوظاً على جهازك.',
                'This confirms the server finished sending the export; the app cannot verify whether the file remains saved on your device.'
              )}
            </p>
          </div>
        )}

        {/* Concise inline guide */}
        <details className="mt-4 rounded-lg border border-[#DCE2D9] bg-[#F6F7F4] px-4 py-2.5 text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-[#1B2825] hover:text-[#1D6472]">
            <BookOpen className="h-3.5 w-3.5 text-[#1D6472]" />
            <span>{t(lang, 'دليل سريع للنسخ الاحتياطي والاستعادة', 'Quick Guide: Backup & Restore')}</span>
          </summary>
          <ol className="mt-3 list-decimal space-y-1.5 ps-5 text-[11px] leading-relaxed text-[#435450]">
            <li>
              {t(
                lang,
                'التنزيل: اضغط «تصدير ZIP كامل» واحفظ الملف الناتج على جهازك أو قرص خارجي أو تخزين سحابي خاص بك (يحتوي على manifest.json ببصمات SHA-256 وdata.json ومجلد media/).',
                'Export: Click "Export Full ZIP" and save the archive on your device, external drive, or private cloud (contains manifest.json with SHA-256 checksums, data.json, and media/).'
              )}
            </li>
            <li>
              {t(
                lang,
                'المعاينة: عند الاستعادة اضغط «معاينة واستعادة ZIP» واختر الملف. يفحص الخادم سلامة البصمات ويعرض العناصر الجديدة والمكررة والتعارضات دون تعديل أي بيانات فعلية.',
                'Preview: Click "Preview & Restore ZIP" and pick your archive. The server verifies checksums and shows new records, duplicates, and conflicts without changing live data.'
              )}
            </li>
            <li>
              {t(
                lang,
                'الوضع الآمن الافتراضي: «دمج آمن فقط» يضيف العناصر المفقودة فقط ولا يستبدل بياناتك الحالية. خيار «دمج وتحديث السجلات الأحدث» يحدّث فقط السجلات الأحدث تاريخاً. تُحفظ لقطة أمان تلقائية من store.json قبل التطبيق، ويمكنك الضغط على «إلغاء» لحذف الملف المؤقت.',
                'Safe default: "Safe merge only" adds missing records without overwriting existing data. "Merge & update newer" only updates older records. An automatic store.json safety snapshot is taken before applying, and "Cancel" deletes the staged upload.'
              )}
            </li>
            <li className="text-[#62736F]">
              {t(
                lang,
                'التوثيق الكامل متاح في ملف BACKUP_GUIDE.md داخل المشروع.',
                'Full documentation is available in BACKUP_GUIDE.md inside the project.'
              )}
            </li>
          </ol>
        </details>

        {importError && (
          <div className="mt-4 rounded-lg border border-[#9B2C3C]/35 bg-[#F9E8EB] px-4 py-2.5 text-xs text-[#6D1B27]">
            {importError}
          </div>
        )}

        {zipPreview && (
          <div className="mt-4 space-y-4 rounded-xl border border-[#1D6472]/40 bg-[#F6F7F4] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[#154E5A]">
                {t(lang, 'معاينة النسخة الاحتياطية قبل الاستعادة', 'Backup Preview (No changes applied yet)')}
              </div>
              <span className="font-mono text-[11px] text-[#52625F] tabular-nums">
                {formatBytes(zipPreview.archiveSizeBytes)}
                {zipPreview.exportedAt ? ` · ${formatDateTime(zipPreview.exportedAt, lang)}` : ''}
              </span>
            </div>

            <div className="grid gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-[#DCE2D9] bg-white px-3 py-2.5">
                <div className="text-[11px] text-[#62736F]">{t(lang, 'عناصر جديدة للإضافة', 'New records to add')}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-[#226A4A] tabular-nums">
                  {Object.values(zipPreview.toAdd).reduce((a, b) => a + b, 0)}
                </div>
              </div>
              <div className="rounded-lg border border-[#DCE2D9] bg-white px-3 py-2.5">
                <div className="text-[11px] text-[#62736F]">{t(lang, 'مكررات مطابقة', 'Identical duplicates')}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-[#435450] tabular-nums">
                  {zipPreview.duplicates}
                </div>
              </div>
              <div className="rounded-lg border border-[#DCE2D9] bg-white px-3 py-2.5">
                <div className="text-[11px] text-[#62736F]">{t(lang, 'تعارضات نسخ مختلفة', 'Existing conflicts')}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-[#94620E] tabular-nums">
                  {zipPreview.conflicts}
                </div>
              </div>
              <div className="rounded-lg border border-[#DCE2D9] bg-white px-3 py-2.5">
                <div className="text-[11px] text-[#62736F]">{t(lang, 'وسائط موثّقة SHA-256', 'SHA-256 verified media')}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-[#1B2825] tabular-nums">
                  {zipPreview.mediaVerified}
                  {zipPreview.mediaCorrupted + zipPreview.mediaMissingInZip > 0 && (
                    <span className="ms-1 text-[#9B2C3C]">
                      ({zipPreview.mediaCorrupted + zipPreview.mediaMissingInZip}!)
                    </span>
                  )}
                </div>
              </div>
            </div>

            {zipPreview.conflictSamples.length > 0 && (
              <div className="space-y-1 rounded-lg border border-[#94620E]/30 bg-[#FBF4E4] p-3">
                <div className="text-[11px] font-medium text-[#94620E]">
                  {t(lang, 'أمثلة على عناصر موجودة بإصدار مختلف:', 'Sample existing items with different versions:')}
                </div>
                <ul className="space-y-0.5 text-[11px] text-[#435450]">
                  {zipPreview.conflictSamples.map((c) => (
                    <li key={`${c.entityType}:${c.id}`}>
                      {c.entityType} · {c.label} (v{c.currentVersion ?? '?'} ↔ v{c.backupVersion ?? '?'})
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {zipPreview.warnings.length > 0 && (
              <ul className="list-disc space-y-0.5 ps-4 text-[11px] text-[#9B2C3C]">
                {zipPreview.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}

            <div className="flex flex-col gap-3 border-t border-[#DCE2D9] pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] font-medium text-[#52625F]">
                  {t(lang, 'وضع الاستعادة:', 'Restore mode:')}
                </label>
                <select
                  value={zipMode}
                  onChange={(e) => setZipMode(e.target.value as 'merge' | 'update-newer')}
                  className={`${SELECT_CLASS} py-1.5`}
                >
                  <option value="merge">
                    {t(lang, 'دمج آمن فقط (إضافة المفقود دون استبدال)', 'Safe merge only (never overwrite)')}
                  </option>
                  <option value="update-newer">
                    {t(lang, 'دمج وتحديث السجلات الأحدث فقط', 'Merge & update newer records only')}
                  </option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={zipApplying}
                  onClick={cancelZipRestore}
                  className={BTN_SECONDARY}
                >
                  {t(lang, 'إلغاء', 'Cancel')}
                </button>
                <button
                  type="button"
                  disabled={zipApplying}
                  onClick={confirmZipRestore}
                  className={BTN_PRIMARY}
                >
                  {zipApplying
                    ? t(lang, 'جارٍ الاستعادة...', 'Restoring...')
                    : t(lang, 'تأكيد الاستعادة', 'Confirm Restore')}
                </button>
              </div>
            </div>
          </div>
        )}

        {zipResult && (
          <div className="mt-4 space-y-2 rounded-lg border border-[#226A4A]/30 bg-[#E6F3EC] px-4 py-3 text-xs text-[#1B2825]">
            <div className="font-semibold text-[#226A4A]">
              {t(lang, 'اكتملت استعادة ZIP بنجاح', 'ZIP Restore Complete')}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[#435450]">
              <span>
                {t(lang, 'مضاف:', 'Added:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">
                  {Object.values(zipResult.added).reduce((a, b) => a + b, 0)}
                </strong>
              </span>
              <span>
                {t(lang, 'محدّث:', 'Updated:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">
                  {Object.values(zipResult.updated).reduce((a, b) => a + b, 0)}
                </strong>
              </span>
              <span>
                {t(lang, 'وسائط مستعادة:', 'Media restored:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">{zipResult.mediaRestored}</strong>
              </span>
              <span>
                {t(lang, 'تعارضات متخطاة:', 'Conflicts skipped:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">{zipResult.skippedConflicts}</strong>
              </span>
              <span>
                {t(lang, 'مكررات متخطاة:', 'Duplicates skipped:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">{zipResult.skippedDuplicates}</strong>
              </span>
            </div>
            {zipResult.safetySnapshotCreated && (
              <div className="text-[11px] text-[#226A4A]">
                {t(
                  lang,
                  'تم حفظ لقطة أمان تلقائية لملف store.json قبل الاستعادة.',
                  'An automatic safety snapshot of store.json was saved before restoring.'
                )}
              </div>
            )}
            {zipResult.warnings.length > 0 && (
              <ul className="list-disc space-y-0.5 ps-4 text-[11px] text-[#94620E]">
                {zipResult.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {importResult && (
          <div className="mt-4 space-y-2 rounded-lg border border-[#226A4A]/30 bg-[#E6F3EC] px-4 py-3 text-xs text-[#1B2825]">
            <div className="font-semibold text-[#226A4A]">
              {t(lang, 'ملخص استيراد JSON', 'JSON Import Summary')}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[#435450]">
              <span>
                {t(lang, 'عناصر مضافة:', 'Added:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">
                  {Object.values(importResult.added).reduce((a, b) => a + b, 0)}
                </strong>
              </span>
              <span>
                {t(lang, 'مكررات متخطاة:', 'Duplicates skipped:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">
                  {importResult.skippedDuplicates}
                </strong>
              </span>
              <span>
                {t(lang, 'وسائط مستعادة:', 'Media restored:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">
                  {importResult.mediaRestored}
                </strong>
              </span>
              <span>
                {t(lang, 'وسائط متخطاة:', 'Media skipped:')}{' '}
                <strong className="font-mono text-[#1B2825] tabular-nums">
                  {importResult.mediaSkipped}
                </strong>
              </span>
            </div>
            {importResult.warnings.length > 0 && (
              <ul className="list-disc space-y-0.5 ps-4 text-[11px] text-[#94620E]">
                {importResult.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Full Activity Log */}
      <section className="rounded-xl border border-[#DCE2D9] bg-white p-5 sm:p-6">
        <h2 className="mb-4 border-b border-[#EDF0EB] pb-3 font-display text-base font-semibold text-[#1B2825]">
          {t(lang, 'سجل النشاط والتعديلات الكامل', 'Full Audit Log')}
        </h2>
        {activity.length === 0 ? (
          <p className="text-xs text-[#62736F]">{t(lang, 'لا توجد أنشطة مسجلة بعد.', 'No activity recorded yet.')}</p>
        ) : (
          <div className="max-h-80 divide-y divide-[#EDF0EB] overflow-y-auto">
            {activity.map((a) => (
              <div key={a.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-xs">
                <span className="text-[#1B2825]">{lang === 'ar' ? a.summaryAr : a.summaryEn}</span>
                <span className="font-mono text-[11px] text-[#62736F] tabular-nums">
                  {formatDateTime(a.createdAt, lang)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
