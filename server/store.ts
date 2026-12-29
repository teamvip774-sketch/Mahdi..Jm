import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActivityEntry,
  AlbumItem,
  FileFolder,
  InviteRecord,
  InviteStatus,
  LastBackupExport,
  LocationItem,
  NoteItem,
  OrderVersions,
  PhotoItem,
  ProjectFile,
  ProjectSettings,
  PublicUser,
  SectionConfig,
  ShootPlan,
  ShotItem,
  TaskItem,
  UserRole,
} from '../src/types.ts';

export const DATA_DIR = path.resolve(process.env.JAMAATNA_DATA_DIR || path.resolve(process.cwd(), 'data'));
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
export const STAGING_DIR = path.resolve(DATA_DIR, 'staging');
export const STORE_FILE = path.resolve(DATA_DIR, 'store.json');

export interface StoredUser extends PublicUser {
  passwordHash: string;
  passwordSalt: string;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface StoredPhoto extends PhotoItem {
  storedName: string;
}

export interface StoredFile extends ProjectFile {
  storedName: string;
}

export interface StoredInviteRecord {
  id: string;
  /** SHA-256 hash of the personal 256-bit invitation token (raw token is never persisted). */
  tokenHash?: string;
  /** Short non-secret label for owner reference (e.g. "AbCd…wXyZ"). */
  tokenHint?: string;
  /** Legacy short code kept optional only for older records/archives. */
  code?: string;
  role: Exclude<UserRole, 'owner'>;
  recipientName?: string;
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
}

export interface WorkspaceStore {
  settings: ProjectSettings;
  users: StoredUser[];
  sessions: StoredSession[];
  invites: StoredInviteRecord[];
  locations: LocationItem[];
  plans: ShootPlan[];
  shots: ShotItem[];
  albums: AlbumItem[];
  photos: StoredPhoto[];
  tasks: TaskItem[];
  notes: NoteItem[];
  folders: FileFolder[];
  files: StoredFile[];
  activity: ActivityEntry[];
  orderVersions: OrderVersions;
  lastBackupExport: LastBackupExport | null;
}

export const DEFAULT_SECTIONS: SectionConfig[] = [
  { id: 'overview', order: 0 },
  { id: 'plans', order: 1 },
  { id: 'locations', order: 2 },
  { id: 'gallery', order: 3 },
  { id: 'shots', order: 4 },
  { id: 'tasks', order: 5 },
  { id: 'calendar', order: 6 },
  { id: 'notes', order: 7 },
  { id: 'files', order: 8 },
  { id: 'settings', order: 9 },
];

function createEmptyStore(): WorkspaceStore {
  const now = new Date().toISOString();
  return {
    settings: {
      name: 'JAMAATNA SHOOT ROOM',
      subtitle: 'توثيق بيت العود — مشروع لعبة JAMAATNA',
      description: 'مساحة عمل خاصة ومشتركة لتنظيم خطط التصوير، الأماكن، اللقطات، الصور، والملاحظات.',
      defaultLang: 'ar',
      sections: DEFAULT_SECTIONS.map((s) => ({ ...s })),
      version: 1,
      updatedBy: 'system',
      updatedByName: 'System',
      updatedAt: now,
    },
    users: [],
    sessions: [],
    invites: [],
    locations: [],
    plans: [],
    shots: [],
    albums: [],
    photos: [],
    tasks: [],
    notes: [],
    folders: [],
    files: [],
    activity: [],
    orderVersions: { locations: 1, shots: 1, albums: 1, photos: 1 },
    lastBackupExport: null,
  };
}

function ensureDirectories(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true, mode: 0o700 });
  }
  if (!fs.existsSync(STAGING_DIR)) {
    fs.mkdirSync(STAGING_DIR, { recursive: true, mode: 0o700 });
  }
}

let memoryStore: WorkspaceStore | null = null;
let writeQueue: Promise<void> = Promise.resolve();

export function loadStore(): WorkspaceStore {
  ensureDirectories();
  if (memoryStore) {
    return memoryStore;
  }

  if (fs.existsSync(STORE_FILE)) {
    try {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<WorkspaceStore>;
      const base = createEmptyStore();
      memoryStore = {
        ...base,
        ...parsed,
        settings: {
          ...base.settings,
          ...(parsed.settings ?? {}),
          sections:
            Array.isArray(parsed.settings?.sections) && parsed.settings.sections.length > 0
              ? parsed.settings.sections
              : base.settings.sections,
        },
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        invites: Array.isArray(parsed.invites) ? parsed.invites : [],
        locations: Array.isArray(parsed.locations) ? parsed.locations : [],
        plans: Array.isArray(parsed.plans) ? parsed.plans : [],
        shots: Array.isArray(parsed.shots) ? parsed.shots : [],
        albums: Array.isArray(parsed.albums) ? parsed.albums : [],
        photos: Array.isArray(parsed.photos) ? parsed.photos : [],
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        notes: Array.isArray(parsed.notes) ? parsed.notes : [],
        folders: Array.isArray(parsed.folders) ? parsed.folders : [],
        files: Array.isArray(parsed.files) ? parsed.files : [],
        activity: Array.isArray(parsed.activity) ? parsed.activity : [],
        orderVersions: {
          locations:
            typeof parsed.orderVersions?.locations === 'number' && parsed.orderVersions.locations >= 1
              ? Math.floor(parsed.orderVersions.locations)
              : 1,
          shots:
            typeof parsed.orderVersions?.shots === 'number' && parsed.orderVersions.shots >= 1
              ? Math.floor(parsed.orderVersions.shots)
              : 1,
          albums:
            typeof parsed.orderVersions?.albums === 'number' && parsed.orderVersions.albums >= 1
              ? Math.floor(parsed.orderVersions.albums)
              : 1,
          photos:
            typeof parsed.orderVersions?.photos === 'number' && parsed.orderVersions.photos >= 1
              ? Math.floor(parsed.orderVersions.photos)
              : 1,
        },
        lastBackupExport:
          parsed.lastBackupExport && typeof parsed.lastBackupExport.at === 'string'
            ? parsed.lastBackupExport
            : null,
      };
      pruneExpiredSessions(memoryStore);
      return memoryStore;
    } catch (err) {
      console.error('Failed to read store.json, creating backup and starting fresh:', err);
      const corruptBackup = path.resolve(DATA_DIR, `store.corrupt.${Date.now()}.json`);
      try {
        fs.copyFileSync(STORE_FILE, corruptBackup);
      } catch {
        // ignore backup error
      }
    }
  }

  memoryStore = createEmptyStore();
  persistStoreSync(memoryStore);
  return memoryStore;
}

function persistStoreSync(store: WorkspaceStore): void {
  ensureDirectories();
  const tmpFile = path.resolve(DATA_DIR, `store.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, STORE_FILE);
}

export async function saveStore(): Promise<void> {
  const store = loadStore();
  const snapshot = JSON.stringify(store, null, 2);
  writeQueue = writeQueue.then(
    () =>
      new Promise<void>((resolve, reject) => {
        ensureDirectories();
        const tmpFile = path.resolve(
          DATA_DIR,
          `store.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`
        );
        fs.writeFile(tmpFile, snapshot, { encoding: 'utf8', mode: 0o600 }, (writeErr) => {
          if (writeErr) {
            reject(writeErr);
            return;
          }
          fs.rename(tmpFile, STORE_FILE, (renameErr) => {
            if (renameErr) {
              reject(renameErr);
              return;
            }
            resolve();
          });
        });
      })
  );
  return writeQueue;
}

export function createSafetySnapshot(label = 'pre-restore'): string | null {
  ensureDirectories();
  if (!fs.existsSync(STORE_FILE)) return null;
  const safeLabel = label.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'snapshot';
  const fileName = `store.${safeLabel}.${Date.now()}.json`;
  const target = path.resolve(DATA_DIR, fileName);
  fs.copyFileSync(STORE_FILE, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    // ignore chmod failures on restricted fs
  }
  // Keep only the 5 most recent safety snapshots for this label
  const prefix = `store.${safeLabel}.`;
  try {
    const matches = fs
      .readdirSync(DATA_DIR)
      .filter((f) => f.startsWith(prefix) && f.endsWith('.json'))
      .sort()
      .reverse();
    for (const old of matches.slice(5)) {
      try {
        fs.unlinkSync(path.resolve(DATA_DIR, old));
      } catch {
        // ignore cleanup error
      }
    }
  } catch {
    // ignore cleanup scan error
  }
  return target;
}

export function pruneExpiredSessions(store: WorkspaceStore): void {
  const now = Date.now();
  store.sessions = store.sessions.filter((s) => Date.parse(s.expiresAt) > now);
}

export function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
    lastActiveAt: user.lastActiveAt,
  };
}

export function toPublicPhoto(photo: StoredPhoto): PhotoItem {
  const { storedName: _ignored, ...rest } = photo;
  void _ignored;
  return rest;
}

export function toPublicFile(file: StoredFile): ProjectFile {
  const { storedName: _ignored, ...rest } = file;
  void _ignored;
  return rest;
}

export function getInviteStatus(inv: StoredInviteRecord, nowMs = Date.now()): InviteStatus {
  if (inv.declined) return 'declined';
  if (inv.revoked) return 'revoked';
  if (inv.usedBy) return 'used';
  if (Date.parse(inv.expiresAt) < nowMs) return 'expired';
  return 'active';
}

export function toPublicInvite(inv: StoredInviteRecord): InviteRecord {
  const { tokenHash: _secretHash, code, ...rest } = inv;
  void _secretHash;
  const fallbackHint =
    rest.tokenHint ||
    (code ? `${code.slice(0, 4)}…` : rest.id.slice(0, 6));
  return {
    ...rest,
    tokenHint: fallbackHint,
    code,
    status: getInviteStatus(inv),
  };
}

export function recordActivity(
  store: WorkspaceStore,
  actor: PublicUser,
  action: ActivityEntry['action'],
  entityType: ActivityEntry['entityType'],
  entityId: string,
  entityLabel: string,
  summaryAr: string,
  summaryEn: string
): ActivityEntry {
  const entry: ActivityEntry = {
    id: crypto.randomUUID(),
    actorId: actor.id,
    actorName: actor.name,
    action,
    entityType,
    entityId,
    entityLabel: entityLabel.slice(0, 120),
    summaryAr: summaryAr.slice(0, 260),
    summaryEn: summaryEn.slice(0, 260),
    createdAt: new Date().toISOString(),
  };
  store.activity.unshift(entry);
  if (store.activity.length > 250) {
    store.activity = store.activity.slice(0, 250);
  }
  return entry;
}

export function buildWorkspaceSnapshot(
  store: WorkspaceStore,
  viewerRole: UserRole,
  onlineUserIds: string[]
) {
  return {
    settings: store.settings,
    users: store.users.map(toPublicUser),
    invites: viewerRole === 'owner' ? store.invites.map(toPublicInvite) : [],
    locations: [...store.locations].sort((a, b) => a.order - b.order),
    plans: [...store.plans].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order),
    shots: [...store.shots].sort((a, b) => a.order - b.order),
    albums: [...store.albums].sort((a, b) => a.order - b.order),
    photos: [...store.photos].sort((a, b) => a.order - b.order).map(toPublicPhoto),
    tasks: [...store.tasks].sort((a, b) => a.order - b.order),
    notes: [...store.notes].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    }),
    folders: [...store.folders].sort((a, b) => a.order - b.order),
    files: [...store.files].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toPublicFile),
    activity: store.activity.slice(0, 60),
    orderVersions: store.orderVersions,
    lastBackupExport: viewerRole === 'owner' ? store.lastBackupExport : null,
    onlineUserIds,
  };
}

export function safeResolveUploadPath(storedName: string): string | null {
  if (!storedName || storedName.includes('/') || storedName.includes('\\') || storedName.includes('..')) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, storedName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}
