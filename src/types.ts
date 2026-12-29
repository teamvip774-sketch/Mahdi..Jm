export type Lang = 'ar' | 'en';

export type UserRole = 'owner' | 'editor' | 'viewer';

export type ShootStatus =
  | 'not_started'
  | 'in_progress'
  | 'shot'
  | 'needs_reshoot'
  | 'approved';

export type Priority = 'high' | 'medium' | 'low';

export type SectionId =
  | 'overview'
  | 'plans'
  | 'locations'
  | 'gallery'
  | 'shots'
  | 'tasks'
  | 'calendar'
  | 'notes'
  | 'files'
  | 'settings';

export interface SectionConfig {
  id: SectionId;
  order: number;
  customLabelAr?: string;
  customLabelEn?: string;
}

export interface AuditFields {
  version: number;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedBy: string;
  updatedByName: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
  lastActiveAt?: string;
}

export type InviteStatus = 'active' | 'used' | 'revoked' | 'declined' | 'expired';

export interface InviteRecord {
  id: string;
  /** Short non-secret identifier shown to owner (never the raw token or hash). */
  tokenHint: string;
  /** Legacy short code kept optional only for backwards compatibility with older archives. */
  code?: string;
  role: Exclude<UserRole, 'owner'>;
  recipientName?: string;
  /** Optional email or username the personal invitation link is bound to. */
  targetEmail?: string;
  note: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  expiresAt: string;
  usedBy?: string;
  usedByName?: string;
  usedByEmail?: string;
  usedAt?: string;
  revoked?: boolean;
  revokedAt?: string;
  declined?: boolean;
  declinedAt?: string;
  status: InviteStatus;
}

export interface CreateInviteResult {
  invite: InviteRecord;
  /** Raw 256-bit token returned ONLY once upon creation; never persisted in plaintext. */
  inviteToken: string;
  invitePath: string;
}

export interface InvitePreview {
  valid: boolean;
  status: InviteStatus | 'invalid';
  workspaceName: string;
  inviterName?: string;
  recipientName?: string;
  role?: Exclude<UserRole, 'owner'>;
  expiresAt?: string;
  requiresEmailMatch?: boolean;
  emailHint?: string;
}

export interface ProjectSettings {
  name: string;
  subtitle: string;
  description: string;
  defaultLang: Lang;
  sections: SectionConfig[];
  version: number;
  updatedBy: string;
  updatedByName: string;
  updatedAt: string;
}

export interface LocationItem extends AuditFields {
  id: string;
  name: string;
  parentId: string | null;
  description: string;
  lightingNotes: string;
  status: ShootStatus;
  priority: Priority;
  order: number;
}

export interface PlanStop {
  id: string;
  locationId: string;
  timeSlot: string;
  notes: string;
  shotIds: string[];
  order: number;
}

export interface ShootPlan extends AuditFields {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  description: string;
  status: ShootStatus;
  stops: PlanStop[];
  order: number;
}

export interface ShotItem extends AuditFields {
  id: string;
  code: string;
  title: string;
  locationId: string | null;
  planId: string | null;
  shotType: string;
  angle: string;
  lens: string;
  lightingNotes: string;
  description: string;
  status: ShootStatus;
  priority: Priority;
  assigneeId: string | null;
  order: number;
}

export interface AlbumItem extends AuditFields {
  id: string;
  name: string;
  parentId: string | null;
  locationId: string | null;
  description: string;
  order: number;
}

export interface PhotoItem extends AuditFields {
  id: string;
  albumId: string | null;
  locationId: string | null;
  shotId: string | null;
  planId: string | null;
  title: string;
  caption: string;
  originalName: string;
  mimeType: string;
  size: number;
  takenDate: string; // YYYY-MM-DD
  status: ShootStatus;
  order: number;
  url: string;
}

export interface TaskItem extends AuditFields {
  id: string;
  title: string;
  description: string;
  status: ShootStatus;
  priority: Priority;
  assigneeId: string | null;
  dueDate: string;
  locationId: string | null;
  planId: string | null;
  shotId: string | null;
  order: number;
}

export type NoteTargetType = 'general' | 'location' | 'photo' | 'plan' | 'shot';

export interface NoteItem extends AuditFields {
  id: string;
  title: string;
  content: string;
  targetType: NoteTargetType;
  targetId: string | null;
  pinned: boolean;
}

export interface FileFolder extends AuditFields {
  id: string;
  name: string;
  parentId: string | null;
  order: number;
}

export interface ProjectFile extends AuditFields {
  id: string;
  folderId: string | null;
  name: string;
  originalName: string;
  mimeType: string;
  size: number;
  description: string;
  category: string;
  url: string;
}

export interface ActivityEntry {
  id: string;
  actorId: string;
  actorName: string;
  action: 'create' | 'update' | 'delete' | 'upload' | 'invite' | 'role' | 'settings';
  entityType:
    | 'location'
    | 'plan'
    | 'shot'
    | 'album'
    | 'photo'
    | 'task'
    | 'note'
    | 'file'
    | 'folder'
    | 'member'
    | 'invite'
    | 'settings';
  entityId: string;
  entityLabel: string;
  summaryAr: string;
  summaryEn: string;
  createdAt: string;
}

export interface OrderVersions {
  locations: number;
  shots: number;
  albums: number;
  photos: number;
}

export interface StorageStatus {
  filesystemType: string;
  isEphemeralOverlay: boolean;
  isCloudRun: boolean;
  customDataDir: boolean;
  photoCount: number;
  fileCount: number;
  totalPhotosBytes: number;
  totalFilesBytes: number;
}

export interface ZipPreviewConflictItem {
  entityType: string;
  id: string;
  label: string;
  currentVersion?: number;
  backupVersion?: number;
  currentUpdatedAt?: string;
  backupUpdatedAt?: string;
}

export interface ZipPreviewResult {
  token: string;
  expiresAt: string;
  exportedAt: string;
  exportedBy: string;
  archiveSizeBytes: number;
  toAdd: Record<string, number>;
  duplicates: number;
  conflicts: number;
  conflictSamples: ZipPreviewConflictItem[];
  mediaVerified: number;
  mediaCorrupted: number;
  mediaMissingInZip: number;
  totalMediaBytes: number;
  warnings: string[];
}

export interface ZipApplyResult {
  ok: boolean;
  mode: 'merge' | 'update-newer';
  added: Record<string, number>;
  updated: Record<string, number>;
  skippedDuplicates: number;
  skippedConflicts: number;
  mediaRestored: number;
  mediaSkipped: number;
  safetySnapshotCreated: boolean;
  warnings: string[];
}

export interface LastBackupExport {
  at: string;
  byId: string;
  byName: string;
  format: 'zip' | 'json';
  mediaCount: number;
  totalBytes: number;
}

export interface WorkspaceSnapshot {
  settings: ProjectSettings;
  users: PublicUser[];
  invites: InviteRecord[];
  locations: LocationItem[];
  plans: ShootPlan[];
  shots: ShotItem[];
  albums: AlbumItem[];
  photos: PhotoItem[];
  tasks: TaskItem[];
  notes: NoteItem[];
  folders: FileFolder[];
  files: ProjectFile[];
  activity: ActivityEntry[];
  orderVersions: OrderVersions;
  lastBackupExport?: LastBackupExport | null;
  onlineUserIds: string[];
}

export interface AuthStatus {
  hasOwner: boolean;
  authenticated: boolean;
  user: PublicUser | null;
}

export interface ApiErrorPayload {
  error: string;
  code?: string;
  latest?: unknown;
}
