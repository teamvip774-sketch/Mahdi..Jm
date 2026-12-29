import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import { ZipArchive } from 'archiver';
import yauzl from 'yauzl';
import {
  DATA_DIR,
  STAGING_DIR,
  UPLOADS_DIR,
  createSafetySnapshot,
  recordActivity,
  safeResolveUploadPath,
  saveStore,
  toPublicFile,
  toPublicPhoto,
  toPublicUser,
  type StoredFile,
  type StoredPhoto,
  type WorkspaceStore,
} from './store.ts';
import type {
  NoteTargetType,
  Priority,
  PublicUser,
  ShootStatus,
  StorageStatus,
  ZipApplyResult,
  ZipPreviewConflictItem,
  ZipPreviewResult,
} from '../src/types.ts';

const ZIP_FORMAT = 'jamaatna-shoot-room-zip';
const ZIP_FORMAT_VERSION = 1;
const MAX_ZIP_ENTRIES = 5000;
const MAX_JSON_ENTRY_BYTES = 32 * 1024 * 1024;
const PREVIEW_TTL_MS = 30 * 60 * 1000; // 30 minutes
const PENDING_FILE = path.resolve(STAGING_DIR, 'pending-restores.json');

interface ZipMediaManifestEntry {
  kind: 'photo' | 'file';
  id: string;
  entryName: string;
  originalName: string;
  mimeType: string;
  size: number;
  sha256: string;
}

interface ZipManifest {
  format: string;
  formatVersion: number;
  app: string;
  exportedAt: string;
  exportedBy: { id: string; name: string };
  counts: Record<string, number>;
  media: ZipMediaManifestEntry[];
  missingOnDisk: string[];
}

interface PendingRestoreRecord {
  token: string;
  ownerId: string;
  zipPath: string;
  createdAt: string;
  expiresAt: string;
}

export interface ZipBackupHelpers {
  allowedImageMime: Map<string, string>;
  allowedFileExt: Set<string>;
  verifyImageMagicBytesBuffer: (buf: Buffer, mimeType: string) => boolean;
  verifyImageMagicBytesFile: (filePath: string, mimeType: string) => boolean;
  sanitizeOriginalFilename: (name: string) => string;
  asString: (v: unknown, max?: number) => string;
  asNullableId: (v: unknown) => string | null;
  asDateStr: (v: unknown) => string;
  asNumber: (v: unknown, fallback?: number) => number;
  asStatus: (v: unknown, fallback?: ShootStatus) => ShootStatus;
  asPriority: (v: unknown, fallback?: Priority) => Priority;
  validNoteTargets: Set<NoteTargetType>;
}

function ensureStaging(): void {
  if (!fs.existsSync(STAGING_DIR)) {
    fs.mkdirSync(STAGING_DIR, { recursive: true, mode: 0o700 });
  }
}

function loadPending(): PendingRestoreRecord[] {
  ensureStaging();
  if (!fs.existsSync(PENDING_FILE)) return [];
  try {
    const raw = fs.readFileSync(PENDING_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePending(items: PendingRestoreRecord[]): void {
  ensureStaging();
  const tmp = path.resolve(STAGING_DIR, `pending.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, PENDING_FILE);
}

function safeRemoveFile(p: string): void {
  try {
    const resolved = path.resolve(p);
    if (resolved.startsWith(STAGING_DIR + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // ignore cleanup errors
  }
}

export function pruneExpiredZipRestores(): void {
  const now = Date.now();
  const list = loadPending();
  const kept: PendingRestoreRecord[] = [];
  let changed = false;
  for (const item of list) {
    if (Date.parse(item.expiresAt) <= now || !fs.existsSync(item.zipPath)) {
      safeRemoveFile(item.zipPath);
      changed = true;
    } else {
      kept.push(item);
    }
  }
  if (changed) savePending(kept);
}

function computeFileSha256(filePath: string): Promise<{ sha256: string; size: number }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let size = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      hash.update(buf);
    });
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), size }));
    stream.on('error', reject);
  });
}

function isSafeZipEntryPath(entryName: string): boolean {
  if (!entryName || entryName.length > 300) return false;
  if (entryName.includes('\0') || entryName.includes('\\')) return false;
  if (entryName.startsWith('/') || entryName.includes('..')) return false;
  const normalized = path.posix.normalize(entryName);
  if (normalized !== entryName) return false;
  if (normalized.startsWith('/') || normalized.startsWith('..')) return false;
  return true;
}

function isSymlinkEntry(entry: yauzl.Entry): boolean {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

function openZip(filePath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, validateEntrySizes: true, autoClose: false }, (err, zip) => {
      if (err || !zip) {
        reject(err || new Error('Failed to open ZIP archive'));
        return;
      }
      resolve(zip);
    });
  });
}

function readAllEntries(zip: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const map = new Map<string, yauzl.Entry>();
    let count = 0;
    zip.on('entry', (entry: yauzl.Entry) => {
      count += 1;
      if (count > MAX_ZIP_ENTRIES) {
        zip.close();
        reject(new Error('ZIP archive exceeds maximum allowed entry count'));
        return;
      }
      if (!entry.fileName.endsWith('/')) {
        if (!isSafeZipEntryPath(entry.fileName) || isSymlinkEntry(entry)) {
          zip.close();
          reject(new Error(`Unsafe entry path inside ZIP archive: ${entry.fileName}`));
          return;
        }
        map.set(entry.fileName, entry);
      }
      zip.readEntry();
    });
    zip.on('end', () => resolve(map));
    zip.on('error', reject);
    zip.readEntry();
  });
}

function openEntryStream(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        reject(err || new Error(`Failed to read ZIP entry ${entry.fileName}`));
        return;
      }
      resolve(stream);
    });
  });
}

async function readJsonEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<unknown> {
  if (entry.uncompressedSize > MAX_JSON_ENTRY_BYTES) {
    throw new Error(`${entry.fileName} exceeds maximum JSON entry size`);
  }
  const stream = await openEntryStream(zip, entry);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_JSON_ENTRY_BYTES) {
      throw new Error(`${entry.fileName} exceeds maximum JSON entry size`);
    }
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function hashZipEntry(
  zip: yauzl.ZipFile,
  entry: yauzl.Entry
): Promise<{ sha256: string; size: number; headerBytes: Buffer }> {
  const stream = await openEntryStream(zip, entry);
  const hash = crypto.createHash('sha256');
  let size = 0;
  const headerChunks: Buffer[] = [];
  let headerLen = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    hash.update(buf);
    if (headerLen < 32) {
      const slice = buf.subarray(0, 32 - headerLen);
      headerChunks.push(slice);
      headerLen += slice.length;
    }
  }
  return { sha256: hash.digest('hex'), size, headerBytes: Buffer.concat(headerChunks) };
}

async function extractZipEntryToFile(
  zip: yauzl.ZipFile,
  entry: yauzl.Entry,
  targetPath: string
): Promise<{ sha256: string; size: number }> {
  const stream = await openEntryStream(zip, entry);
  const out = fs.createWriteStream(targetPath, { mode: 0o600 });
  const hash = crypto.createHash('sha256');
  let size = 0;

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      out.destroy();
      try {
        if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
      } catch {
        // ignore
      }
      reject(err);
    };
    stream.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      hash.update(buf);
    });
    stream.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve({ sha256: hash.digest('hex'), size });
    });
    stream.pipe(out);
  });
}

function existingMap<T extends { id: string }>(arr: T[]): Map<string, T> {
  return new Map(arr.map((x) => [x.id, x]));
}

export function detectStorageStatus(store: WorkspaceStore): StorageStatus {
  let filesystemType = 'unknown';
  try {
    const mounts = fs.readFileSync('/proc/mounts', 'utf8').split('\n');
    let bestMountLen = -1;
    for (const line of mounts) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 3) continue;
      const mountPoint = parts[1];
      const fsType = parts[2];
      if (DATA_DIR === mountPoint || DATA_DIR.startsWith(mountPoint === '/' ? '/' : `${mountPoint}/`)) {
        if (mountPoint.length > bestMountLen) {
          bestMountLen = mountPoint.length;
          filesystemType = fsType;
        }
      }
    }
  } catch {
    filesystemType = 'local';
  }

  let totalPhotosBytes = 0;
  for (const p of store.photos) {
    totalPhotosBytes += p.size || 0;
  }
  let totalFilesBytes = 0;
  for (const f of store.files) {
    totalFilesBytes += f.size || 0;
  }

  return {
    filesystemType,
    isEphemeralOverlay: filesystemType === 'overlay' || filesystemType === 'tmpfs',
    isCloudRun: Boolean(process.env.K_SERVICE || process.env.K_REVISION),
    customDataDir: Boolean(process.env.JAMAATNA_DATA_DIR),
    photoCount: store.photos.length,
    fileCount: store.files.length,
    totalPhotosBytes,
    totalFilesBytes,
  };
}

export async function streamBackupZip(
  store: WorkspaceStore,
  actor: PublicUser,
  res: Response
): Promise<{ completed: boolean; mediaCount: number; totalBytes: number }> {
  const exportedAt = new Date().toISOString();
  const mediaEntries: ZipMediaManifestEntry[] = [];
  const filesToStream: Array<{ entryName: string; fullPath: string }> = [];
  const missingOnDisk: string[] = [];
  let totalMediaBytes = 0;

  for (const photo of store.photos) {
    const resolved = safeResolveUploadPath(photo.storedName);
    if (!resolved || !fs.existsSync(resolved)) {
      missingOnDisk.push(`photo:${photo.id}:${photo.originalName}`);
      continue;
    }
    const { sha256, size } = await computeFileSha256(resolved);
    totalMediaBytes += size;
    const entryName = `media/photos/${photo.storedName}`;
    mediaEntries.push({
      kind: 'photo',
      id: photo.id,
      entryName,
      originalName: photo.originalName,
      mimeType: photo.mimeType,
      size,
      sha256,
    });
    filesToStream.push({ entryName, fullPath: resolved });
  }

  for (const file of store.files) {
    const resolved = safeResolveUploadPath(file.storedName);
    if (!resolved || !fs.existsSync(resolved)) {
      missingOnDisk.push(`file:${file.id}:${file.originalName}`);
      continue;
    }
    const { sha256, size } = await computeFileSha256(resolved);
    totalMediaBytes += size;
    const entryName = `media/files/${file.storedName}`;
    mediaEntries.push({
      kind: 'file',
      id: file.id,
      entryName,
      originalName: file.originalName,
      mimeType: file.mimeType,
      size,
      sha256,
    });
    filesToStream.push({ entryName, fullPath: resolved });
  }

  const manifest: ZipManifest = {
    format: ZIP_FORMAT,
    formatVersion: ZIP_FORMAT_VERSION,
    app: 'JAMAATNA SHOOT ROOM',
    exportedAt,
    exportedBy: { id: actor.id, name: actor.name },
    counts: {
      locations: store.locations.length,
      plans: store.plans.length,
      shots: store.shots.length,
      albums: store.albums.length,
      photos: store.photos.length,
      tasks: store.tasks.length,
      notes: store.notes.length,
      folders: store.folders.length,
      files: store.files.length,
      activity: store.activity.length,
    },
    media: mediaEntries,
    missingOnDisk,
  };

  const dataPayload = {
    settings: store.settings,
    users: store.users.map(toPublicUser),
    invites: store.invites,
    locations: store.locations,
    plans: store.plans,
    shots: store.shots,
    albums: store.albums,
    photos: store.photos.map(toPublicPhoto),
    tasks: store.tasks,
    notes: store.notes,
    folders: store.folders,
    files: store.files.map(toPublicFile),
    activity: store.activity,
    orderVersions: store.orderVersions,
  };

  const dateSlug = exportedAt.slice(0, 10);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="jamaatna-backup-${dateSlug}.zip"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const archive = new ZipArchive({ zlib: { level: 6 } });
  let completed = false;

  await new Promise<void>((resolve, reject) => {
    archive.on('error', (err: Error) => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'ZIP export failed' });
      } else {
        res.destroy(err);
      }
      reject(err);
    });
    res.on('finish', () => {
      completed = Boolean(res.writableFinished);
      resolve();
    });
    res.on('close', () => resolve());

    archive.pipe(res);
    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    archive.append(JSON.stringify(dataPayload, null, 2), { name: 'data.json' });

    for (const item of filesToStream) {
      // store: true avoids wasting CPU recompressing photos/videos/ZIPs while streaming directly from disk
      archive.append(fs.createReadStream(item.fullPath), { name: item.entryName, store: true });
    }
    void archive.finalize();
  });

  return {
    completed,
    mediaCount: mediaEntries.length,
    totalBytes: archive.pointer() || totalMediaBytes,
  };
}

export async function createBackupZipPreview(
  zipFilePath: string,
  ownerId: string,
  store: WorkspaceStore,
  helpers: ZipBackupHelpers
): Promise<ZipPreviewResult> {
  pruneExpiredZipRestores();
  const stat = fs.statSync(zipFilePath);
  const zip = await openZip(zipFilePath);

  try {
    const entries = await readAllEntries(zip);
    const manifestEntry = entries.get('manifest.json');
    const dataEntry = entries.get('data.json');
    if (!manifestEntry || !dataEntry) {
      throw new Error('Archive is missing manifest.json or data.json');
    }

    const manifest = (await readJsonEntry(zip, manifestEntry)) as Partial<ZipManifest>;
    if (manifest?.format !== ZIP_FORMAT || manifest?.app !== 'JAMAATNA SHOOT ROOM') {
      throw new Error('Invalid JAMAATNA ZIP backup manifest');
    }
    if (!Array.isArray(manifest.media)) {
      throw new Error('Invalid media list in manifest.json');
    }

    const data = (await readJsonEntry(zip, dataEntry)) as Record<string, unknown>;
    if (!data || typeof data !== 'object') {
      throw new Error('Invalid data.json inside ZIP backup');
    }

    const warnings: string[] = [];
    if (Array.isArray(manifest.missingOnDisk) && manifest.missingOnDisk.length > 0) {
      warnings.push(
        `${manifest.missingOnDisk.length} media file(s) were missing on the source server when this backup was exported.`
      );
    }

    const toAdd: Record<string, number> = {
      locations: 0,
      plans: 0,
      shots: 0,
      albums: 0,
      photos: 0,
      tasks: 0,
      notes: 0,
      folders: 0,
      files: 0,
      activity: 0,
    };
    let duplicates = 0;
    let conflicts = 0;
    const conflictSamples: ZipPreviewConflictItem[] = [];

    const checkEntityList = (
      key: keyof typeof toAdd,
      existingArr: Array<{ id: string; version?: number; updatedAt?: string; title?: string; name?: string }>,
      incomingArr: unknown,
      labelField: 'title' | 'name'
    ) => {
      if (!Array.isArray(incomingArr)) return;
      const map = existingMap(existingArr);
      for (const raw of incomingArr) {
        if (!raw || typeof raw !== 'object') continue;
        const rec = raw as Record<string, unknown>;
        const id = helpers.asString(rec.id, 100);
        if (!id) continue;
        const current = map.get(id);
        if (!current) {
          toAdd[key] += 1;
          continue;
        }
        const incVer = typeof rec.version === 'number' ? rec.version : undefined;
        const incUpd = typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined;
        const isDifferent =
          (key !== 'activity' &&
            ((incVer !== undefined && current.version !== undefined && incVer !== current.version) ||
              (incUpd !== undefined && current.updatedAt !== undefined && incUpd !== current.updatedAt)));
        if (isDifferent) {
          conflicts += 1;
          if (conflictSamples.length < 10) {
            conflictSamples.push({
              entityType: key,
              id,
              label: helpers.asString(rec[labelField] || current[labelField] || id, 80),
              currentVersion: current.version,
              backupVersion: incVer,
              currentUpdatedAt: current.updatedAt,
              backupUpdatedAt: incUpd,
            });
          }
        } else {
          duplicates += 1;
        }
      }
    };

    checkEntityList('locations', store.locations, data.locations, 'name');
    checkEntityList('plans', store.plans, data.plans, 'title');
    checkEntityList('shots', store.shots, data.shots, 'title');
    checkEntityList('albums', store.albums, data.albums, 'name');
    checkEntityList('photos', store.photos, data.photos, 'title');
    checkEntityList('tasks', store.tasks, data.tasks, 'title');
    checkEntityList('notes', store.notes, data.notes, 'title');
    checkEntityList('folders', store.folders, data.folders, 'name');
    checkEntityList('files', store.files, data.files, 'name');
    checkEntityList('activity', store.activity, data.activity, 'title');

    let mediaVerified = 0;
    let mediaCorrupted = 0;
    let mediaMissingInZip = 0;
    let totalMediaBytes = 0;

    for (const m of manifest.media) {
      if (!m || typeof m !== 'object' || typeof m.entryName !== 'string' || !isSafeZipEntryPath(m.entryName)) {
        mediaCorrupted += 1;
        warnings.push('Invalid media entry path detected in manifest.');
        continue;
      }
      const zipEntry = entries.get(m.entryName);
      if (!zipEntry) {
        mediaMissingInZip += 1;
        warnings.push(`Missing media entry in ZIP: ${m.originalName || m.id}`);
        continue;
      }
      const { sha256, size, headerBytes } = await hashZipEntry(zip, zipEntry);
      totalMediaBytes += size;
      if (sha256 !== m.sha256 || size !== m.size) {
        mediaCorrupted += 1;
        warnings.push(`Integrity check failed (SHA-256 mismatch) for: ${m.originalName || m.id}`);
        continue;
      }
      if (m.kind === 'photo' && !helpers.verifyImageMagicBytesBuffer(headerBytes, m.mimeType)) {
        mediaCorrupted += 1;
        warnings.push(`Invalid image signature for: ${m.originalName || m.id}`);
        continue;
      }
      if (m.kind === 'file') {
        const ext = path.extname(helpers.sanitizeOriginalFilename(m.originalName || '')).toLowerCase();
        if (!helpers.allowedFileExt.has(ext)) {
          mediaCorrupted += 1;
          warnings.push(`Disallowed file extension in archive: ${m.originalName || m.id}`);
          continue;
        }
      }
      mediaVerified += 1;
    }

    // Store staged preview token
    const token = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS).toISOString();
    const pending = loadPending();
    pending.push({
      token,
      ownerId,
      zipPath: zipFilePath,
      createdAt: now.toISOString(),
      expiresAt,
    });
    savePending(pending);

    return {
      token,
      expiresAt,
      exportedAt: typeof manifest.exportedAt === 'string' ? manifest.exportedAt : '',
      exportedBy: manifest.exportedBy?.name || 'Unknown',
      archiveSizeBytes: stat.size,
      toAdd,
      duplicates,
      conflicts,
      conflictSamples,
      mediaVerified,
      mediaCorrupted,
      mediaMissingInZip,
      totalMediaBytes,
      warnings: warnings.slice(0, 40),
    };
  } finally {
    zip.close();
  }
}

export function cancelBackupZipPreview(token: string, ownerId: string): boolean {
  pruneExpiredZipRestores();
  const list = loadPending();
  const idx = list.findIndex((x) => x.token === token && x.ownerId === ownerId);
  if (idx === -1) return false;
  const [removed] = list.splice(idx, 1);
  safeRemoveFile(removed.zipPath);
  savePending(list);
  return true;
}

export async function applyBackupZipRestore(
  token: string,
  mode: 'merge' | 'update-newer',
  owner: PublicUser,
  store: WorkspaceStore,
  helpers: ZipBackupHelpers
): Promise<ZipApplyResult> {
  pruneExpiredZipRestores();
  const list = loadPending();
  const rec = list.find((x) => x.token === token && x.ownerId === owner.id);
  if (!rec || !fs.existsSync(rec.zipPath)) {
    throw new Error('PREVIEW_TOKEN_INVALID');
  }

  const safetyPath = createSafetySnapshot('pre-restore');
  const zip = await openZip(rec.zipPath);
  const warnings: string[] = [];

  const added: Record<string, number> = {
    locations: 0,
    plans: 0,
    shots: 0,
    albums: 0,
    photos: 0,
    tasks: 0,
    notes: 0,
    folders: 0,
    files: 0,
    activity: 0,
  };
  const updated: Record<string, number> = {
    locations: 0,
    plans: 0,
    shots: 0,
    albums: 0,
    tasks: 0,
    notes: 0,
    folders: 0,
  };
  let skippedDuplicates = 0;
  let skippedConflicts = 0;
  let mediaRestored = 0;
  let mediaSkipped = 0;

  try {
    const entries = await readAllEntries(zip);
    const manifestEntry = entries.get('manifest.json');
    const dataEntry = entries.get('data.json');
    if (!manifestEntry || !dataEntry) {
      throw new Error('Archive is missing manifest.json or data.json');
    }

    const manifest = (await readJsonEntry(zip, manifestEntry)) as ZipManifest;
    const data = (await readJsonEntry(zip, dataEntry)) as Record<string, unknown>;
    if (manifest?.format !== ZIP_FORMAT || manifest?.app !== 'JAMAATNA SHOOT ROOM') {
      throw new Error('Invalid JAMAATNA ZIP backup manifest');
    }

    const now = new Date().toISOString();
    const baseAudit = (item: Record<string, unknown>) => ({
      version: Math.max(1, Math.floor(helpers.asNumber(item.version, 1))),
      createdBy: helpers.asString(item.createdBy, 100) || owner.id,
      createdByName: helpers.asString(item.createdByName, 80) || owner.name,
      createdAt: helpers.asString(item.createdAt, 40) || now,
      updatedBy: helpers.asString(item.updatedBy, 100) || owner.id,
      updatedByName: helpers.asString(item.updatedByName, 80) || owner.name,
      updatedAt: helpers.asString(item.updatedAt, 40) || now,
    });

    const mergeSimple = <T extends { id: string; version: number; updatedAt: string }>(
      key: keyof typeof updated,
      target: T[],
      incoming: unknown,
      builder: (raw: Record<string, unknown>) => T | null
    ) => {
      if (!Array.isArray(incoming)) return;
      const map = existingMap(target);
      for (const raw of incoming) {
        if (!raw || typeof raw !== 'object') continue;
        const rawRec = raw as Record<string, unknown>;
        const id = helpers.asString(rawRec.id, 100);
        if (!id) continue;
        const built = builder(rawRec);
        if (!built) continue;
        const existing = map.get(id);
        if (!existing) {
          target.push(built);
          map.set(id, built);
          added[key] += 1;
        } else if (existing.version === built.version && existing.updatedAt === built.updatedAt) {
          skippedDuplicates += 1;
        } else if (mode === 'update-newer' && built.updatedAt > existing.updatedAt) {
          const idx = target.findIndex((x) => x.id === id);
          if (idx !== -1) {
            target[idx] = { ...built, version: Math.max(existing.version, built.version) + 1 };
            updated[key] += 1;
          }
        } else {
          skippedConflicts += 1;
        }
      }
    };

    mergeSimple('locations', store.locations, data.locations, (r) => {
      const name = helpers.asString(r.name, 120);
      if (!name) return null;
      return {
        id: helpers.asString(r.id, 100),
        name,
        parentId: helpers.asNullableId(r.parentId),
        description: helpers.asString(r.description, 1500),
        lightingNotes: helpers.asString(r.lightingNotes, 800),
        status: helpers.asStatus(r.status),
        priority: helpers.asPriority(r.priority),
        order: helpers.asNumber(r.order, store.locations.length),
        ...baseAudit(r),
      };
    });

    mergeSimple('plans', store.plans, data.plans, (r) => {
      const title = helpers.asString(r.title, 140);
      if (!title) return null;
      const stops = Array.isArray(r.stops)
        ? r.stops.slice(0, 60).map((st: Record<string, unknown>, idx: number) => ({
            id: helpers.asString(st?.id, 80) || crypto.randomUUID(),
            locationId: helpers.asString(st?.locationId, 80),
            timeSlot: helpers.asString(st?.timeSlot, 40),
            notes: helpers.asString(st?.notes, 600),
            shotIds: Array.isArray(st?.shotIds)
              ? st.shotIds.filter((x): x is string => typeof x === 'string').slice(0, 80)
              : [],
            order: idx,
          }))
        : [];
      return {
        id: helpers.asString(r.id, 100),
        title,
        date: helpers.asDateStr(r.date) || now.slice(0, 10),
        startTime: helpers.asString(r.startTime, 16),
        endTime: helpers.asString(r.endTime, 16),
        description: helpers.asString(r.description, 1500),
        status: helpers.asStatus(r.status),
        stops,
        order: helpers.asNumber(r.order, store.plans.length),
        ...baseAudit(r),
      };
    });

    mergeSimple('shots', store.shots, data.shots, (r) => {
      const title = helpers.asString(r.title, 140);
      if (!title) return null;
      return {
        id: helpers.asString(r.id, 100),
        code: helpers.asString(r.code, 30) || `SH-${String(store.shots.length + 1).padStart(3, '0')}`,
        title,
        locationId: helpers.asNullableId(r.locationId),
        planId: helpers.asNullableId(r.planId),
        shotType: helpers.asString(r.shotType, 80),
        angle: helpers.asString(r.angle, 80),
        lens: helpers.asString(r.lens, 60),
        lightingNotes: helpers.asString(r.lightingNotes, 600),
        description: helpers.asString(r.description, 1500),
        status: helpers.asStatus(r.status),
        priority: helpers.asPriority(r.priority),
        assigneeId: helpers.asNullableId(r.assigneeId),
        order: helpers.asNumber(r.order, store.shots.length),
        ...baseAudit(r),
      };
    });

    mergeSimple('albums', store.albums, data.albums, (r) => {
      const name = helpers.asString(r.name, 120);
      if (!name) return null;
      return {
        id: helpers.asString(r.id, 100),
        name,
        parentId: helpers.asNullableId(r.parentId),
        locationId: helpers.asNullableId(r.locationId),
        description: helpers.asString(r.description, 800),
        order: helpers.asNumber(r.order, store.albums.length),
        ...baseAudit(r),
      };
    });

    mergeSimple('folders', store.folders, data.folders, (r) => {
      const name = helpers.asString(r.name, 100);
      if (!name) return null;
      return {
        id: helpers.asString(r.id, 100),
        name,
        parentId: helpers.asNullableId(r.parentId),
        order: helpers.asNumber(r.order, store.folders.length),
        ...baseAudit(r),
      };
    });

    mergeSimple('tasks', store.tasks, data.tasks, (r) => {
      const title = helpers.asString(r.title, 160);
      if (!title) return null;
      return {
        id: helpers.asString(r.id, 100),
        title,
        description: helpers.asString(r.description, 1500),
        status: helpers.asStatus(r.status),
        priority: helpers.asPriority(r.priority),
        assigneeId: helpers.asNullableId(r.assigneeId),
        dueDate: helpers.asDateStr(r.dueDate),
        locationId: helpers.asNullableId(r.locationId),
        planId: helpers.asNullableId(r.planId),
        shotId: helpers.asNullableId(r.shotId),
        order: helpers.asNumber(r.order, store.tasks.length),
        ...baseAudit(r),
      };
    });

    mergeSimple('notes', store.notes, data.notes, (r) => {
      const title = helpers.asString(r.title, 140);
      const content = helpers.asString(r.content, 5000);
      if (!title && !content) return null;
      const targetType =
        typeof r.targetType === 'string' && helpers.validNoteTargets.has(r.targetType as NoteTargetType)
          ? (r.targetType as NoteTargetType)
          : 'general';
      return {
        id: helpers.asString(r.id, 100),
        title: title || content.slice(0, 48),
        content,
        targetType,
        targetId: targetType === 'general' ? null : helpers.asNullableId(r.targetId),
        pinned: Boolean(r.pinned),
        ...baseAudit(r),
      };
    });

    const manifestMediaById = new Map<string, ZipMediaManifestEntry>();
    for (const m of manifest.media) {
      if (m && typeof m.id === 'string' && typeof m.entryName === 'string') {
        manifestMediaById.set(`${m.kind}:${m.id}`, m);
      }
    }

    // Photos (streamed directly to disk, verified via SHA-256 & magic bytes; never overwrites existing photo IDs)
    if (Array.isArray(data.photos)) {
      const existingPhotos = existingMap(store.photos);
      for (const raw of data.photos) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const id = helpers.asString(r.id, 100);
        if (!id) continue;
        if (existingPhotos.has(id)) {
          skippedDuplicates += 1;
          continue;
        }
        const meta = manifestMediaById.get(`photo:${id}`);
        const entry = meta && isSafeZipEntryPath(meta.entryName) ? entries.get(meta.entryName) : undefined;
        const mimeType = helpers.asString(r.mimeType, 60);
        const ext = helpers.allowedImageMime.get(mimeType);
        if (!meta || !entry || !ext) {
          mediaSkipped += 1;
          warnings.push(`Photo "${helpers.asString(r.title || r.originalName, 80)}" skipped (binary missing or unsupported format).`);
          continue;
        }
        const storedName = `img_${crypto.randomUUID()}${ext}`;
        const targetPath = safeResolveUploadPath(storedName);
        if (!targetPath) {
          mediaSkipped += 1;
          continue;
        }
        const extracted = await extractZipEntryToFile(zip, entry, targetPath);
        if (
          extracted.sha256 !== meta.sha256 ||
          extracted.size !== meta.size ||
          !helpers.verifyImageMagicBytesFile(targetPath, mimeType)
        ) {
          try {
            if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
          } catch {
            // ignore
          }
          mediaSkipped += 1;
          warnings.push(`Photo "${helpers.asString(r.title || r.originalName, 80)}" rejected (integrity or signature mismatch).`);
          continue;
        }
        const originalName = helpers.sanitizeOriginalFilename(helpers.asString(r.originalName, 140) || `restored${ext}`);
        const photoRec: StoredPhoto = {
          id,
          albumId: helpers.asNullableId(r.albumId),
          locationId: helpers.asNullableId(r.locationId),
          shotId: helpers.asNullableId(r.shotId),
          planId: helpers.asNullableId(r.planId),
          title: helpers.asString(r.title, 120) || originalName,
          caption: helpers.asString(r.caption, 800),
          originalName,
          storedName,
          mimeType,
          size: extracted.size,
          takenDate: helpers.asDateStr(r.takenDate) || now.slice(0, 10),
          status: helpers.asStatus(r.status, 'shot'),
          order: helpers.asNumber(r.order, store.photos.length),
          url: `/api/media/${id}`,
          ...baseAudit(r),
        };
        store.photos.push(photoRec);
        existingPhotos.set(id, photoRec);
        added.photos += 1;
        mediaRestored += 1;
      }
    }

    // Project Files (streamed directly to disk, verified via SHA-256 & allowed extension)
    if (Array.isArray(data.files)) {
      const existingFiles = existingMap(store.files);
      for (const raw of data.files) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const id = helpers.asString(r.id, 100);
        if (!id) continue;
        if (existingFiles.has(id)) {
          skippedDuplicates += 1;
          continue;
        }
        const meta = manifestMediaById.get(`file:${id}`);
        const entry = meta && isSafeZipEntryPath(meta.entryName) ? entries.get(meta.entryName) : undefined;
        const originalName = helpers.sanitizeOriginalFilename(helpers.asString(r.originalName || r.name, 140));
        const ext = path.extname(originalName).toLowerCase();
        if (!meta || !entry || !helpers.allowedFileExt.has(ext)) {
          mediaSkipped += 1;
          warnings.push(`File "${originalName}" skipped (binary missing or disallowed extension).`);
          continue;
        }
        const storedName = `doc_${crypto.randomUUID()}${ext}`;
        const targetPath = safeResolveUploadPath(storedName);
        if (!targetPath) {
          mediaSkipped += 1;
          continue;
        }
        const extracted = await extractZipEntryToFile(zip, entry, targetPath);
        if (extracted.sha256 !== meta.sha256 || extracted.size !== meta.size) {
          try {
            if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
          } catch {
            // ignore
          }
          mediaSkipped += 1;
          warnings.push(`File "${originalName}" rejected (SHA-256 integrity mismatch).`);
          continue;
        }
        const fileRec: StoredFile = {
          id,
          folderId: helpers.asNullableId(r.folderId),
          name: helpers.asString(r.name, 140) || originalName,
          originalName,
          storedName,
          mimeType: helpers.asString(r.mimeType, 100) || 'application/octet-stream',
          size: extracted.size,
          description: helpers.asString(r.description, 600),
          category: helpers.asString(r.category, 60) || 'reference',
          url: `/api/files/${id}/download`,
          ...baseAudit(r),
        };
        store.files.push(fileRec);
        existingFiles.set(id, fileRec);
        added.files += 1;
        mediaRestored += 1;
      }
    }

    // Restore activity without duplicates
    if (Array.isArray(data.activity)) {
      const seenAct = new Set(store.activity.map((a) => a.id));
      for (const raw of data.activity) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const id = helpers.asString(r.id, 100);
        if (!id || seenAct.has(id)) continue;
        store.activity.push({
          id,
          actorId: helpers.asString(r.actorId, 100),
          actorName: helpers.asString(r.actorName, 80),
          action: (helpers.asString(r.action, 20) || 'update') as 'update',
          entityType: (helpers.asString(r.entityType, 20) || 'settings') as 'settings',
          entityId: helpers.asString(r.entityId, 100),
          entityLabel: helpers.asString(r.entityLabel, 120),
          summaryAr: helpers.asString(r.summaryAr, 260),
          summaryEn: helpers.asString(r.summaryEn, 260),
          createdAt: helpers.asString(r.createdAt, 40) || now,
        });
        seenAct.add(id);
        added.activity += 1;
      }
      store.activity.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (store.activity.length > 250) store.activity = store.activity.slice(0, 250);
    }

    // Clean dangling references
    const locIds = new Set(store.locations.map((x) => x.id));
    const albumIds = new Set(store.albums.map((x) => x.id));
    const shotIds = new Set(store.shots.map((x) => x.id));
    const planIds = new Set(store.plans.map((x) => x.id));
    const folderIds = new Set(store.folders.map((x) => x.id));
    const userIds = new Set(store.users.map((x) => x.id));

    store.locations.forEach((l) => {
      if (l.parentId && !locIds.has(l.parentId)) l.parentId = null;
    });
    store.albums.forEach((a) => {
      if (a.parentId && !albumIds.has(a.parentId)) a.parentId = null;
      if (a.locationId && !locIds.has(a.locationId)) a.locationId = null;
    });
    store.folders.forEach((f) => {
      if (f.parentId && !folderIds.has(f.parentId)) f.parentId = null;
    });
    store.photos.forEach((p) => {
      if (p.albumId && !albumIds.has(p.albumId)) p.albumId = null;
      if (p.locationId && !locIds.has(p.locationId)) p.locationId = null;
      if (p.shotId && !shotIds.has(p.shotId)) p.shotId = null;
      if (p.planId && !planIds.has(p.planId)) p.planId = null;
    });
    store.files.forEach((f) => {
      if (f.folderId && !folderIds.has(f.folderId)) f.folderId = null;
    });
    store.shots.forEach((s) => {
      if (s.locationId && !locIds.has(s.locationId)) s.locationId = null;
      if (s.planId && !planIds.has(s.planId)) s.planId = null;
      if (s.assigneeId && !userIds.has(s.assigneeId)) s.assigneeId = null;
    });
    store.tasks.forEach((t) => {
      if (t.locationId && !locIds.has(t.locationId)) t.locationId = null;
      if (t.planId && !planIds.has(t.planId)) t.planId = null;
      if (t.shotId && !shotIds.has(t.shotId)) t.shotId = null;
      if (t.assigneeId && !userIds.has(t.assigneeId)) t.assigneeId = null;
    });

    const totalAdded = Object.values(added).reduce((a, b) => a + b, 0);
    const totalUpdated = Object.values(updated).reduce((a, b) => a + b, 0);
    recordActivity(
      store,
      owner,
      'settings',
      'settings',
      'backup-zip-restore',
      'ZIP Backup Restore',
      `استعاد ${owner.name} نسخة ZIP (${totalAdded} مضاف، ${totalUpdated} محدث، ${mediaRestored} وسيط، ${skippedConflicts} تعارض متخطى)`,
      `${owner.name} restored ZIP backup (${totalAdded} added, ${totalUpdated} updated, ${mediaRestored} media, ${skippedConflicts} conflicts skipped)`
    );

    await saveStore();

    return {
      ok: true,
      mode,
      added,
      updated,
      skippedDuplicates,
      skippedConflicts,
      mediaRestored,
      mediaSkipped,
      safetySnapshotCreated: Boolean(safetyPath),
      warnings: warnings.slice(0, 40),
    };
  } finally {
    zip.close();
    const updatedPending = loadPending().filter((x) => x.token !== token);
    savePending(updatedPending);
    safeRemoveFile(rec.zipPath);
  }
}

export function cleanupUploadsDirForTests(): string {
  return UPLOADS_DIR;
}
