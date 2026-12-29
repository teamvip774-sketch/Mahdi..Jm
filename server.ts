import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  createPersonalInviteToken,
  createSessionToken,
  getAuthenticatedUser,
  getTokenFromRequest,
  getUserFromSessionToken,
  hashInviteToken,
  hashPassword,
  hashSessionToken,
  maskEmailOrHandle,
  parseCookieHeader,
  safeEqualHash,
  setSessionCookie,
  verifyCsrfHeaderOrOrigin,
  verifyPassword,
} from './server/auth.ts';
import {
  DEFAULT_SECTIONS,
  STAGING_DIR,
  UPLOADS_DIR,
  buildWorkspaceSnapshot,
  getInviteStatus,
  loadStore,
  recordActivity,
  safeResolveUploadPath,
  saveStore,
  toPublicFile,
  toPublicInvite,
  toPublicPhoto,
  toPublicUser,
  type StoredFile,
  type StoredInviteRecord,
  type StoredPhoto,
} from './server/store.ts';
import { checkAuthRateLimitPersistent } from './server/rateLimit.ts';
import {
  applyBackupZipRestore,
  cancelBackupZipPreview,
  createBackupZipPreview,
  detectStorageStatus,
  pruneExpiredZipRestores,
  streamBackupZip,
} from './server/zipBackup.ts';
import type {
  AlbumItem,
  FileFolder,
  LocationItem,
  NoteItem,
  NoteTargetType,
  PlanStop,
  Priority,
  PublicUser,
  SectionConfig,
  SectionId,
  ShootPlan,
  ShootStatus,
  ShotItem,
  TaskItem,
  UserRole,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Allowed upload formats
const ALLOWED_IMAGE_MIME = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['image/avif', '.avif'],
]);

const ALLOWED_FILE_EXT = new Set([
  '.pdf',
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.zip',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.avif',
  '.mp3',
  '.wav',
  '.mp4',
  '.mov',
]);

const VALID_STATUSES = new Set<ShootStatus>([
  'not_started',
  'in_progress',
  'shot',
  'needs_reshoot',
  'approved',
]);
const VALID_PRIORITIES = new Set<Priority>(['high', 'medium', 'low']);
const VALID_NOTE_TARGETS = new Set<NoteTargetType>(['general', 'location', 'photo', 'plan', 'shot']);
const VALID_SECTION_IDS = new Set<SectionId>(DEFAULT_SECTIONS.map((s) => s.id));

interface AuthedRequest extends Request {
  user?: PublicUser;
}

function asString(val: unknown, maxLen = 500): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function asNullableId(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 100) return null;
  return trimmed;
}

function asStatus(val: unknown, fallback: ShootStatus = 'not_started'): ShootStatus {
  if (typeof val === 'string' && VALID_STATUSES.has(val as ShootStatus)) {
    return val as ShootStatus;
  }
  return fallback;
}

function asPriority(val: unknown, fallback: Priority = 'medium'): Priority {
  if (typeof val === 'string' && VALID_PRIORITIES.has(val as Priority)) {
    return val as Priority;
  }
  return fallback;
}

function asDateStr(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
}

function asNumber(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeOriginalFilename(name: string): string {
  const base = path.basename(name || 'file').replace(/[^\w.\-\u0600-\u06FF ]+/g, '_').trim();
  return (base || 'file').slice(0, 140);
}

function isValidEmailOrHandle(raw: string): boolean {
  const value = raw.trim().toLowerCase();
  if (value.length < 3 || value.length > 160) return false;
  return /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(value) || /^[a-z0-9._\-]{3,64}$/.test(value);
}

function removeUploadedFileSafe(storedName: string): void {
  const resolved = safeResolveUploadPath(storedName);
  if (resolved && fs.existsSync(resolved)) {
    try {
      fs.unlinkSync(resolved);
    } catch (err) {
      console.error('Failed to remove upload:', err);
    }
  }
}

function collectDescendantIds(items: Array<{ id: string; parentId: string | null }>, rootId: string): Set<string> {
  const toRemove = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of items) {
      if (item.parentId && toRemove.has(item.parentId) && !toRemove.has(item.id)) {
        toRemove.add(item.id);
        changed = true;
      }
    }
  }
  return toRemove;
}

function wouldCreateCycle(
  items: Array<{ id: string; parentId: string | null }>,
  itemId: string,
  newParentId: string | null
): boolean {
  if (!newParentId) return false;
  if (newParentId === itemId) return true;
  const descendants = collectDescendantIds(items, itemId);
  return descendants.has(newParentId);
}

// Track live WebSocket clients by userId and session tokenHash
interface WSClient {
  socket: WebSocket;
  userId: string;
  role: UserRole;
  tokenHash: string;
}
const wsClients = new Set<WSClient>();

function getOnlineUserIds(): string[] {
  const set = new Set<string>();
  for (const client of wsClients) {
    if (client.socket.readyState === WebSocket.OPEN) {
      set.add(client.userId);
    }
  }
  return Array.from(set);
}

function broadcastEvent(payload: Record<string, unknown>, ownerOnly = false): void {
  const serialized = JSON.stringify(payload);
  for (const client of wsClients) {
    if (client.socket.readyState !== WebSocket.OPEN) continue;
    if (ownerOnly && client.role !== 'owner') continue;
    client.socket.send(serialized);
  }
}

function broadcastPresence(): void {
  broadcastEvent({
    type: 'presence:update',
    onlineUserIds: getOnlineUserIds(),
  });
}

function disconnectUserSockets(userId: string): void {
  for (const client of wsClients) {
    if (client.userId === userId) {
      try {
        client.socket.close(4001, 'Session revoked');
      } catch {
        // ignore close error
      }
      wsClients.delete(client);
    }
  }
}

function disconnectSessionSockets(tokenHash: string): void {
  for (const client of wsClients) {
    if (client.tokenHash === tokenHash) {
      try {
        client.socket.close(4001, 'Logged out');
      } catch {
        // ignore close error
      }
      wsClients.delete(client);
    }
  }
}

function updateUserSocketRoles(userId: string, role: UserRole): void {
  for (const client of wsClients) {
    if (client.userId === userId) {
      client.role = role;
    }
  }
}

function verifyWebSocketOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients / same-origin checks without Origin header
  const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '').toString();
  if (!hostHeader) return false;
  try {
    const parsedOrigin = new URL(origin);
    const expectedHost = hostHeader.split(',')[0].trim().toLowerCase();
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function verifyImageMagicBytesBuffer(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === 'image/gif') {
    const sig = buf.subarray(0, 6).toString('ascii');
    return sig === 'GIF87a' || sig === 'GIF89a';
  }
  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'image/avif') {
    const ftyp = buf.subarray(4, 8).toString('ascii');
    const brand = buf.subarray(8, 12).toString('ascii');
    return ftyp === 'ftyp' && ['avif', 'avis', 'mif1', 'msf1', 'heic', 'heix'].includes(brand);
  }
  return false;
}

function verifyImageMagicBytesFile(filePath: string, mimeType: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    return verifyImageMagicBytesBuffer(header.subarray(0, bytesRead), mimeType);
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

function emitWorkspaceChange(
  entityType: string,
  action: string,
  actorId: string,
  entityId?: string,
  ownerOnly = false
): void {
  broadcastEvent(
    {
      type: 'workspace:changed',
      entityType,
      action,
      actorId,
      entityId,
      timestamp: new Date().toISOString(),
    },
    ownerOnly
  );
}

// Persistent file-backed rate limiter for auth endpoints
function enforceAuthRateLimit(req: Request, res: Response): boolean {
  const check = checkAuthRateLimitPersistent(req);
  if (!check.allowed) {
    res.setHeader('Retry-After', String(check.retryAfterSec));
    res.status(429).json({
      error: 'Too many authentication attempts. Please try again shortly.',
      code: 'RATE_LIMITED',
      retryAfterSec: check.retryAfterSec,
    });
    return false;
  }
  return true;
}

// Multer storage using UUID filenames inside data/uploads
const imageStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    loadStore();
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = ALLOWED_IMAGE_MIME.get(file.mimetype) || '.jpg';
    cb(null, `img_${crypto.randomUUID()}${ext}`);
  },
});

const uploadImages = multer({
  storage: imageStorage,
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB per photo
    files: 20,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('UNSUPPORTED_IMAGE_TYPE'));
    }
  },
});

const fileStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    loadStore();
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_FILE_EXT.has(ext) ? ext : '.bin';
    cb(null, `doc_${crypto.randomUUID()}${safeExt}`);
  },
});

const uploadFiles = multer({
  storage: fileStorage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB per file
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_FILE_EXT.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('UNSUPPORTED_FILE_TYPE'));
    }
  },
});

const backupZipStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    loadStore();
    cb(null, STAGING_DIR);
  },
  filename: (_req, _file, cb) => {
    cb(null, `restore_${crypto.randomUUID()}.zip`);
  },
});

const uploadBackupZip = multer({
  storage: backupZipStorage,
  limits: {
    fileSize: 1024 * 1024 * 1024, // 1 GB ZIP backup cap (streamed to disk)
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext === '.zip') {
      cb(null, true);
    } else {
      cb(new Error('INVALID_ZIP_FILE'));
    }
  },
});

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    return;
  }
  req.user = user;
  next();
}

function requireCsrf(req: Request, res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (!verifyCsrfHeaderOrOrigin(req)) {
      res.status(403).json({ error: 'Invalid request origin', code: 'CSRF_BLOCKED' });
      return;
    }
  }
  next();
}

function requireEditor(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    return;
  }
  if (req.user.role === 'viewer') {
    res.status(403).json({ error: 'View-only permission cannot modify workspace', code: 'FORBIDDEN' });
    return;
  }
  next();
}

function requireOwner(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    return;
  }
  if (req.user.role !== 'owner') {
    res.status(403).json({ error: 'Owner permission required', code: 'FORBIDDEN' });
    return;
  }
  next();
}

function canDeleteRecord(user: PublicUser, createdBy: string): boolean {
  return user.role === 'owner' || (user.role === 'editor' && createdBy === user.id);
}

function checkVersionConflict(
  res: Response,
  current: { version: number },
  expectedVersion: unknown
): boolean {
  if (expectedVersion === undefined || expectedVersion === null) return false;
  const parsed = Number(expectedVersion);
  if (!Number.isFinite(parsed)) return false;
  if (parsed !== current.version) {
    res.status(409).json({
      error: 'Record was updated by another user. Refresh to avoid overwriting changes.',
      code: 'VERSION_CONFLICT',
      latest: current,
    });
    return true;
  }
  return false;
}

async function createApp() {
  loadStore();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  // --- AUTH ---
  app.get('/api/auth/status', (req, res) => {
    const store = loadStore();
    const user = getAuthenticatedUser(req);
    res.json({
      hasOwner: store.users.length > 0,
      authenticated: Boolean(user),
      user,
    });
  });

  app.post('/api/auth/setup', requireCsrf, async (req, res) => {
    if (!enforceAuthRateLimit(req, res)) return;
    const store = loadStore();
    if (store.users.length > 0) {
      res.status(409).json({ error: 'Workspace owner is already configured', code: 'ALREADY_INITIALIZED' });
      return;
    }

    const name = asString(req.body?.name, 80);
    const email = asString(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2) {
      res.status(400).json({ error: 'Name must be at least 2 characters' });
      return;
    }
    if (!isValidEmailOrHandle(email)) {
      res.status(400).json({ error: 'Please enter a valid email address or username' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const newUser = {
      id: userId,
      name,
      email,
      role: 'owner' as const,
      createdAt: now,
      lastActiveAt: now,
      passwordHash: hash,
      passwordSalt: salt,
    };
    store.users.push(newUser);
    store.settings.updatedBy = userId;
    store.settings.updatedByName = name;
    store.settings.updatedAt = now;

    const { rawToken, tokenHash, expiresAt } = createSessionToken();
    store.sessions.push({ tokenHash, userId, createdAt: now, expiresAt });

    const pubUser = toPublicUser(newUser);
    recordActivity(
      store,
      pubUser,
      'role',
      'member',
      userId,
      name,
      `أنشأ ${name} حساب المالك للمساحة`,
      `${name} created the workspace owner account`
    );

    await saveStore();
    setSessionCookie(req, res, rawToken);
    res.status(201).json({ user: pubUser });
  });

  app.post('/api/auth/login', requireCsrf, async (req, res) => {
    if (!enforceAuthRateLimit(req, res)) return;
    const store = loadStore();
    const email = asString(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const user = store.users.find((u) => u.email.toLowerCase() === email);
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
      return;
    }

    const now = new Date().toISOString();
    user.lastActiveAt = now;
    const { rawToken, tokenHash, expiresAt } = createSessionToken();
    store.sessions.push({ tokenHash, userId: user.id, createdAt: now, expiresAt });
    await saveStore();

    setSessionCookie(req, res, rawToken);
    res.json({ user: toPublicUser(user) });
  });

  function findInviteByToken(invites: StoredInviteRecord[], rawInput: string): StoredInviteRecord | null {
    const trimmed = rawInput.trim();
    if (trimmed.length < 6 || trimmed.length > 256) return null;
    const candidateHash = hashInviteToken(trimmed);
    const legacyUpperHash = hashInviteToken(trimmed.toUpperCase());
    let matched: StoredInviteRecord | null = null;
    for (const inv of invites) {
      if (inv.tokenHash) {
        if (safeEqualHash(inv.tokenHash, candidateHash)) {
          matched = inv;
        }
      } else if (inv.code) {
        const storedLegacyHash = hashInviteToken(inv.code.toUpperCase());
        if (safeEqualHash(storedLegacyHash, legacyUpperHash)) {
          matched = inv;
        }
      }
    }
    return matched;
  }

  app.get('/api/invites/preview/:token', (req, res) => {
    if (!enforceAuthRateLimit(req, res)) return;
    const store = loadStore();
    const token = asString(req.params.token, 256);
    const workspaceName = store.settings.name || 'JAMAATNA SHOOT ROOM';
    const invite = findInviteByToken(store.invites, token);
    if (!invite) {
      res.json({ valid: false, status: 'invalid', workspaceName });
      return;
    }
    const status = getInviteStatus(invite);
    if (status !== 'active') {
      res.json({ valid: false, status, workspaceName });
      return;
    }
    res.json({
      valid: true,
      status: 'active',
      workspaceName,
      inviterName: invite.createdByName || undefined,
      recipientName: invite.recipientName || undefined,
      role: invite.role,
      expiresAt: invite.expiresAt,
      requiresEmailMatch: Boolean(invite.targetEmail),
      emailHint: invite.targetEmail ? maskEmailOrHandle(invite.targetEmail) : undefined,
    });
  });

  app.post('/api/invites/decline', requireCsrf, async (req, res) => {
    if (!enforceAuthRateLimit(req, res)) return;
    const store = loadStore();
    const rawToken = asString(req.body?.token, 256);
    const invite = findInviteByToken(store.invites, rawToken);
    if (!invite) {
      res.json({ ok: true, status: 'invalid' });
      return;
    }
    const status = getInviteStatus(invite);
    if (status !== 'active') {
      res.json({ ok: true, status });
      return;
    }
    const now = new Date().toISOString();
    invite.declined = true;
    invite.declinedAt = now;
    invite.revoked = true;
    invite.revokedAt = now;
    const label = invite.recipientName || invite.tokenHint || invite.id.slice(0, 6);
    const actor: PublicUser = {
      id: 'invitee',
      name: invite.recipientName || 'مدعو',
      email: '',
      role: invite.role,
      createdAt: now,
    };
    recordActivity(
      store,
      actor,
      'invite',
      'invite',
      invite.id,
      label,
      `تم رفض رابط الدعوة الشخصي (${label})`,
      `Personal invitation link declined (${label})`
    );
    await saveStore();
    emitWorkspaceChange('invite', 'update', 'invitee', invite.id, true);
    res.json({ ok: true, status: 'declined' });
  });

  app.post('/api/auth/register-invite', requireCsrf, async (req, res) => {
    if (!enforceAuthRateLimit(req, res)) return;
    const store = loadStore();
    if (store.users.length === 0) {
      res.status(400).json({ error: 'Workspace owner must be created first' });
      return;
    }

    const rawToken = asString(req.body?.inviteToken || req.body?.inviteCode, 256);
    const name = asString(req.body?.name, 80);
    const email = asString(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const invite = findInviteByToken(store.invites, rawToken);
    if (!invite) {
      res.status(400).json({ error: 'Invalid invitation link', code: 'INVALID_INVITE' });
      return;
    }
    const status = getInviteStatus(invite);
    if (status !== 'active') {
      res.status(400).json({
        error:
          status === 'used'
            ? 'This invitation link has already been used.'
            : status === 'expired'
              ? 'This invitation link has expired.'
              : status === 'declined'
                ? 'This invitation link was declined.'
                : 'This invitation link has been revoked.',
        code: `INVITE_${status.toUpperCase()}`,
      });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: 'Name must be at least 2 characters' });
      return;
    }
    if (!isValidEmailOrHandle(email)) {
      res.status(400).json({ error: 'Please enter a valid email address or username' });
      return;
    }
    if (invite.targetEmail && invite.targetEmail.trim().toLowerCase() !== email) {
      res.status(403).json({
        error: 'This personal invitation link is bound to a different email or username.',
        code: 'INVITE_EMAIL_MISMATCH',
      });
      return;
    }
    if (store.users.some((u) => u.email.toLowerCase() === email)) {
      res.status(409).json({ error: 'This email/username is already registered', code: 'EMAIL_EXISTS' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }

    const now = new Date().toISOString();
    const { hash, salt } = hashPassword(password);
    const userId = crypto.randomUUID();
    const newUser = {
      id: userId,
      name,
      email,
      role: invite.role,
      createdAt: now,
      lastActiveAt: now,
      passwordHash: hash,
      passwordSalt: salt,
    };
    store.users.push(newUser);
    invite.usedBy = userId;
    invite.usedByName = name;
    invite.usedByEmail = email;
    invite.usedAt = now;

    const { rawToken: sessionToken, tokenHash, expiresAt } = createSessionToken();
    store.sessions.push({ tokenHash, userId, createdAt: now, expiresAt });

    const pubUser = toPublicUser(newUser);
    recordActivity(
      store,
      pubUser,
      'invite',
      'member',
      userId,
      name,
      `انضم ${name} إلى مساحة العمل عبر رابط دعوة شخصي`,
      `${name} joined the workspace via personal invitation link`
    );

    await saveStore();
    setSessionCookie(req, res, sessionToken);
    emitWorkspaceChange('member', 'create', userId, userId);
    res.status(201).json({ user: pubUser });
  });

  app.post('/api/auth/logout', requireCsrf, async (req, res) => {
    const rawToken = getTokenFromRequest(req);
    if (rawToken) {
      const store = loadStore();
      const tokenHash = hashSessionToken(rawToken);
      store.sessions = store.sessions.filter((s) => s.tokenHash !== tokenHash);
      disconnectSessionSockets(tokenHash);
      await saveStore();
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // All routes below require authentication
  app.use('/api', (req: AuthedRequest, res, next) => {
    if (
      req.path === '/health' ||
      req.path === '/auth/status' ||
      req.path === '/auth/setup' ||
      req.path === '/auth/login' ||
      req.path === '/auth/register-invite' ||
      req.path === '/auth/logout' ||
      req.path === '/invites/decline' ||
      req.path.startsWith('/invites/preview/')
    ) {
      next();
      return;
    }
    requireAuth(req, res, () => requireCsrf(req, res, next));
  });

  // --- WORKSPACE SNAPSHOT ---
  app.get('/api/workspace', (req: AuthedRequest, res) => {
    const store = loadStore();
    res.json(buildWorkspaceSnapshot(store, req.user!.role, getOnlineUserIds()));
  });

  // --- MEDIA & FILE DOWNLOAD ---
  app.get('/api/media/:id', (req: AuthedRequest, res) => {
    const store = loadStore();
    const photo = store.photos.find((p) => p.id === req.params.id);
    if (!photo) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    const resolved = safeResolveUploadPath(photo.storedName);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File missing on server' });
      return;
    }
    res.setHeader('Content-Type', photo.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolved);
  });

  app.get('/api/files/:id/download', (req: AuthedRequest, res) => {
    const store = loadStore();
    const file = store.files.find((f) => f.id === req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    const resolved = safeResolveUploadPath(file.storedName);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File missing on server' });
      return;
    }
    const safeName = sanitizeOriginalFilename(file.originalName);
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolved);
  });

  // --- BACKUP EXPORT (owner only) ---
  app.get('/api/backup', requireOwner, (req: AuthedRequest, res) => {
    const store = loadStore();
    const includeMedia = req.query.includeMedia === '1' || req.query.includeMedia === 'true';
    const maxSingleMediaBytes = 10 * 1024 * 1024; // 10 MB per embedded file
    const maxTotalMediaBytes = 40 * 1024 * 1024; // 40 MB total embedded cap
    let embeddedBytes = 0;
    const mediaSkipped: Array<{ id: string; name: string; reason: string }> = [];

    const photos = [...store.photos]
      .sort((a, b) => a.order - b.order)
      .map((p) => {
        const pub = toPublicPhoto(p);
        if (!includeMedia) return pub;
        const resolved = safeResolveUploadPath(p.storedName);
        if (!resolved || !fs.existsSync(resolved)) {
          mediaSkipped.push({ id: p.id, name: p.originalName, reason: 'missing_on_server' });
          return pub;
        }
        const stat = fs.statSync(resolved);
        if (stat.size > maxSingleMediaBytes || embeddedBytes + stat.size > maxTotalMediaBytes) {
          mediaSkipped.push({ id: p.id, name: p.originalName, reason: 'size_limit_exceeded' });
          return pub;
        }
        const data = fs.readFileSync(resolved);
        embeddedBytes += data.length;
        return { ...pub, mediaBase64: data.toString('base64') };
      });

    const files = [...store.files]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((f) => {
        const pub = toPublicFile(f);
        if (!includeMedia) return pub;
        const resolved = safeResolveUploadPath(f.storedName);
        if (!resolved || !fs.existsSync(resolved)) {
          mediaSkipped.push({ id: f.id, name: f.originalName, reason: 'missing_on_server' });
          return pub;
        }
        const stat = fs.statSync(resolved);
        if (stat.size > maxSingleMediaBytes || embeddedBytes + stat.size > maxTotalMediaBytes) {
          mediaSkipped.push({ id: f.id, name: f.originalName, reason: 'size_limit_exceeded' });
          return pub;
        }
        const data = fs.readFileSync(resolved);
        embeddedBytes += data.length;
        return { ...pub, mediaBase64: data.toString('base64') };
      });

    const payload = {
      exportedAt: new Date().toISOString(),
      exportedBy: req.user!.name,
      app: 'JAMAATNA SHOOT ROOM',
      formatVersion: 2,
      includesMedia: includeMedia,
      mediaSkipped,
      data: {
        settings: store.settings,
        users: store.users.map(toPublicUser),
        locations: [...store.locations].sort((a, b) => a.order - b.order),
        plans: [...store.plans].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order),
        shots: [...store.shots].sort((a, b) => a.order - b.order),
        albums: [...store.albums].sort((a, b) => a.order - b.order),
        photos,
        tasks: [...store.tasks].sort((a, b) => a.order - b.order),
        notes: [...store.notes],
        folders: [...store.folders].sort((a, b) => a.order - b.order),
        files,
        activity: [...store.activity],
      },
    };
    const jsonText = JSON.stringify(payload, null, 2);
    const jsonBytes = Buffer.byteLength(jsonText, 'utf8');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="jamaatna-shoot-room-backup-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.on('finish', () => {
      if (!res.writableFinished) return;
      store.lastBackupExport = {
        at: new Date().toISOString(),
        byId: req.user!.id,
        byName: req.user!.name,
        format: 'json',
        mediaCount: includeMedia ? photos.filter((p) => 'mediaBase64' in p).length + files.filter((f) => 'mediaBase64' in f).length : 0,
        totalBytes: jsonBytes,
      };
      void saveStore().then(() => emitWorkspaceChange('settings', 'backup-export', req.user!.id));
    });
    res.send(jsonText);
  });

  // --- BACKUP IMPORT / RESTORE (idempotent merge, owner only) ---
  app.post(
    '/api/backup/import',
    requireOwner,
    express.json({ limit: '60mb' }),
    async (req: AuthedRequest, res) => {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || body.app !== 'JAMAATNA SHOOT ROOM' || !body.data || typeof body.data !== 'object') {
        res.status(400).json({ error: 'Invalid backup file format' });
        return;
      }

      const store = loadStore();
      const data = body.data as Record<string, unknown>;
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
      let skippedDuplicates = 0;
      let mediaRestored = 0;
      let mediaSkipped = 0;
      const warnings: string[] = [];

      const existingIds = <T extends { id: string }>(arr: T[]) => new Set(arr.map((i) => i.id));
      const now = new Date().toISOString();

      const mergeSimple = <T extends { id: string }>(
        key: keyof typeof added,
        target: T[],
        incoming: unknown,
        sanitize: (raw: Record<string, unknown>) => T | null
      ) => {
        if (!Array.isArray(incoming)) return;
        const seen = existingIds(target);
        for (const item of incoming) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const id = asString(rec.id, 100);
          if (!id) continue;
          if (seen.has(id)) {
            skippedDuplicates += 1;
            continue;
          }
          const cleaned = sanitize(rec);
          if (!cleaned) continue;
          target.push(cleaned);
          seen.add(id);
          added[key] += 1;
        }
      };

      const baseAudit = (rec: Record<string, unknown>) => ({
        version: Math.max(1, Math.floor(asNumber(rec.version, 1))),
        createdBy: asString(rec.createdBy, 100) || req.user!.id,
        createdByName: asString(rec.createdByName, 80) || req.user!.name,
        createdAt: asString(rec.createdAt, 40) || now,
        updatedBy: asString(rec.updatedBy, 100) || req.user!.id,
        updatedByName: asString(rec.updatedByName, 80) || req.user!.name,
        updatedAt: asString(rec.updatedAt, 40) || now,
      });

      mergeSimple('locations', store.locations, data.locations, (rec) => {
        const name = asString(rec.name, 120);
        if (!name) return null;
        return {
          id: asString(rec.id, 100),
          name,
          parentId: asNullableId(rec.parentId),
          description: asString(rec.description, 1500),
          lightingNotes: asString(rec.lightingNotes, 800),
          status: asStatus(rec.status),
          priority: asPriority(rec.priority),
          order: asNumber(rec.order, store.locations.length),
          ...baseAudit(rec),
        };
      });

      mergeSimple('plans', store.plans, data.plans, (rec) => {
        const title = asString(rec.title, 140);
        if (!title) return null;
        const stops = Array.isArray(rec.stops)
          ? rec.stops.slice(0, 60).map((st: Record<string, unknown>, idx: number) => ({
              id: asString(st?.id, 80) || crypto.randomUUID(),
              locationId: asString(st?.locationId, 80),
              timeSlot: asString(st?.timeSlot, 40),
              notes: asString(st?.notes, 600),
              shotIds: Array.isArray(st?.shotIds)
                ? st.shotIds.filter((x): x is string => typeof x === 'string').slice(0, 80)
                : [],
              order: idx,
            }))
          : [];
        return {
          id: asString(rec.id, 100),
          title,
          date: asDateStr(rec.date) || now.slice(0, 10),
          startTime: asString(rec.startTime, 16),
          endTime: asString(rec.endTime, 16),
          description: asString(rec.description, 1500),
          status: asStatus(rec.status),
          stops,
          order: asNumber(rec.order, store.plans.length),
          ...baseAudit(rec),
        };
      });

      mergeSimple('shots', store.shots, data.shots, (rec) => {
        const title = asString(rec.title, 140);
        if (!title) return null;
        return {
          id: asString(rec.id, 100),
          code: asString(rec.code, 30) || `SH-${String(store.shots.length + 1).padStart(3, '0')}`,
          title,
          locationId: asNullableId(rec.locationId),
          planId: asNullableId(rec.planId),
          shotType: asString(rec.shotType, 80),
          angle: asString(rec.angle, 80),
          lens: asString(rec.lens, 60),
          lightingNotes: asString(rec.lightingNotes, 600),
          description: asString(rec.description, 1500),
          status: asStatus(rec.status),
          priority: asPriority(rec.priority),
          assigneeId: asNullableId(rec.assigneeId),
          order: asNumber(rec.order, store.shots.length),
          ...baseAudit(rec),
        };
      });

      mergeSimple('albums', store.albums, data.albums, (rec) => {
        const name = asString(rec.name, 120);
        if (!name) return null;
        return {
          id: asString(rec.id, 100),
          name,
          parentId: asNullableId(rec.parentId),
          locationId: asNullableId(rec.locationId),
          description: asString(rec.description, 800),
          order: asNumber(rec.order, store.albums.length),
          ...baseAudit(rec),
        };
      });

      mergeSimple('folders', store.folders, data.folders, (rec) => {
        const name = asString(rec.name, 100);
        if (!name) return null;
        return {
          id: asString(rec.id, 100),
          name,
          parentId: asNullableId(rec.parentId),
          order: asNumber(rec.order, store.folders.length),
          ...baseAudit(rec),
        };
      });

      mergeSimple('tasks', store.tasks, data.tasks, (rec) => {
        const title = asString(rec.title, 160);
        if (!title) return null;
        return {
          id: asString(rec.id, 100),
          title,
          description: asString(rec.description, 1500),
          status: asStatus(rec.status),
          priority: asPriority(rec.priority),
          assigneeId: asNullableId(rec.assigneeId),
          dueDate: asDateStr(rec.dueDate),
          locationId: asNullableId(rec.locationId),
          planId: asNullableId(rec.planId),
          shotId: asNullableId(rec.shotId),
          order: asNumber(rec.order, store.tasks.length),
          ...baseAudit(rec),
        };
      });

      mergeSimple('notes', store.notes, data.notes, (rec) => {
        const title = asString(rec.title, 140);
        const content = asString(rec.content, 5000);
        if (!title && !content) return null;
        const targetType =
          typeof rec.targetType === 'string' && VALID_NOTE_TARGETS.has(rec.targetType as NoteTargetType)
            ? (rec.targetType as NoteTargetType)
            : 'general';
        return {
          id: asString(rec.id, 100),
          title: title || content.slice(0, 48),
          content,
          targetType,
          targetId: targetType === 'general' ? null : asNullableId(rec.targetId),
          pinned: Boolean(rec.pinned),
          ...baseAudit(rec),
        };
      });

      // Photos (restore binary only if valid magic bytes; skip duplicates)
      if (Array.isArray(data.photos)) {
        const seenPhotos = existingIds(store.photos);
        for (const raw of data.photos) {
          if (!raw || typeof raw !== 'object') continue;
          const rec = raw as Record<string, unknown>;
          const id = asString(rec.id, 100);
          if (!id) continue;
          if (seenPhotos.has(id)) {
            skippedDuplicates += 1;
            continue;
          }
          const mimeType = asString(rec.mimeType, 60);
          const ext = ALLOWED_IMAGE_MIME.get(mimeType);
          const b64 = typeof rec.mediaBase64 === 'string' ? rec.mediaBase64 : '';
          if (!b64 || !ext) {
            mediaSkipped += 1;
            warnings.push(`Photo "${asString(rec.title || rec.originalName, 80)}" metadata skipped (no embedded binary).`);
            continue;
          }
          const buf = Buffer.from(b64, 'base64');
          if (buf.length === 0 || buf.length > 10 * 1024 * 1024 || !verifyImageMagicBytesBuffer(buf, mimeType)) {
            mediaSkipped += 1;
            warnings.push(`Photo "${asString(rec.title || rec.originalName, 80)}" rejected (invalid image data).`);
            continue;
          }
          const storedName = `img_${crypto.randomUUID()}${ext}`;
          const targetPath = safeResolveUploadPath(storedName);
          if (!targetPath) {
            mediaSkipped += 1;
            continue;
          }
          fs.writeFileSync(targetPath, buf, { mode: 0o600 });
          const originalName = sanitizeOriginalFilename(asString(rec.originalName, 140) || `restored${ext}`);
          store.photos.push({
            id,
            albumId: asNullableId(rec.albumId),
            locationId: asNullableId(rec.locationId),
            shotId: asNullableId(rec.shotId),
            planId: asNullableId(rec.planId),
            title: asString(rec.title, 120) || originalName,
            caption: asString(rec.caption, 800),
            originalName,
            storedName,
            mimeType,
            size: buf.length,
            takenDate: asDateStr(rec.takenDate) || now.slice(0, 10),
            status: asStatus(rec.status, 'shot'),
            order: asNumber(rec.order, store.photos.length),
            url: `/api/media/${id}`,
            ...baseAudit(rec),
          });
          seenPhotos.add(id);
          added.photos += 1;
          mediaRestored += 1;
        }
      }

      // Files (restore binary only for allowed extensions; skip duplicates)
      if (Array.isArray(data.files)) {
        const seenFiles = existingIds(store.files);
        for (const raw of data.files) {
          if (!raw || typeof raw !== 'object') continue;
          const rec = raw as Record<string, unknown>;
          const id = asString(rec.id, 100);
          if (!id) continue;
          if (seenFiles.has(id)) {
            skippedDuplicates += 1;
            continue;
          }
          const originalName = sanitizeOriginalFilename(asString(rec.originalName || rec.name, 140));
          const ext = path.extname(originalName).toLowerCase();
          const b64 = typeof rec.mediaBase64 === 'string' ? rec.mediaBase64 : '';
          if (!b64 || !ALLOWED_FILE_EXT.has(ext)) {
            mediaSkipped += 1;
            warnings.push(`File "${originalName}" metadata skipped (no valid embedded binary).`);
            continue;
          }
          const buf = Buffer.from(b64, 'base64');
          if (buf.length === 0 || buf.length > 10 * 1024 * 1024) {
            mediaSkipped += 1;
            continue;
          }
          const storedName = `doc_${crypto.randomUUID()}${ext}`;
          const targetPath = safeResolveUploadPath(storedName);
          if (!targetPath) {
            mediaSkipped += 1;
            continue;
          }
          fs.writeFileSync(targetPath, buf, { mode: 0o600 });
          store.files.push({
            id,
            folderId: asNullableId(rec.folderId),
            name: asString(rec.name, 140) || originalName,
            originalName,
            storedName,
            mimeType: asString(rec.mimeType, 100) || 'application/octet-stream',
            size: buf.length,
            description: asString(rec.description, 600),
            category: asString(rec.category, 60) || 'reference',
            url: `/api/files/${id}/download`,
            ...baseAudit(rec),
          });
          seenFiles.add(id);
          added.files += 1;
          mediaRestored += 1;
        }
      }

      // Restore activity entries without duplicates
      if (Array.isArray(data.activity)) {
        const seenAct = existingIds(store.activity);
        for (const raw of data.activity) {
          if (!raw || typeof raw !== 'object') continue;
          const rec = raw as Record<string, unknown>;
          const id = asString(rec.id, 100);
          if (!id || seenAct.has(id)) continue;
          store.activity.push({
            id,
            actorId: asString(rec.actorId, 100),
            actorName: asString(rec.actorName, 80),
            action: (asString(rec.action, 20) || 'update') as 'update',
            entityType: (asString(rec.entityType, 20) || 'settings') as 'settings',
            entityId: asString(rec.entityId, 100),
            entityLabel: asString(rec.entityLabel, 120),
            summaryAr: asString(rec.summaryAr, 260),
            summaryEn: asString(rec.summaryEn, 260),
            createdAt: asString(rec.createdAt, 40) || now,
          });
          seenAct.add(id);
          added.activity += 1;
        }
        store.activity.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (store.activity.length > 250) store.activity = store.activity.slice(0, 250);
      }

      // Clean up any dangling foreign references after merge
      const locIds = existingIds(store.locations);
      const albumIds = existingIds(store.albums);
      const shotIds = existingIds(store.shots);
      const planIds = existingIds(store.plans);
      const folderIds = existingIds(store.folders);
      const userIds = existingIds(store.users);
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

      recordActivity(
        store,
        req.user!,
        'settings',
        'settings',
        'backup-import',
        'Backup Import',
        `استورد ${req.user!.name} نسخة احتياطية (أُضيف ${Object.values(added).reduce((a, b) => a + b, 0)} عنصر، وتُخطّي ${skippedDuplicates} مكرر)`,
        `${req.user!.name} imported a backup (${Object.values(added).reduce((a, b) => a + b, 0)} added, ${skippedDuplicates} duplicates skipped)`
      );

      await saveStore();
      emitWorkspaceChange('settings', 'import', req.user!.id);
      res.json({ ok: true, added, skippedDuplicates, mediaRestored, mediaSkipped, warnings });
    }
  );

  // --- STORAGE STATUS (honest runtime filesystem inspection) ---
  app.get('/api/storage/status', requireAuth, (_req: AuthedRequest, res) => {
    const store = loadStore();
    res.json(detectStorageStatus(store));
  });

  // --- STREAMING ZIP BACKUP EXPORT & SAFE PREVIEW/RESTORE (owner only) ---
  const zipHelpers = {
    allowedImageMime: ALLOWED_IMAGE_MIME,
    allowedFileExt: ALLOWED_FILE_EXT,
    verifyImageMagicBytesBuffer,
    verifyImageMagicBytesFile,
    sanitizeOriginalFilename,
    asString,
    asNullableId,
    asDateStr,
    asNumber,
    asStatus,
    asPriority,
    validNoteTargets: VALID_NOTE_TARGETS,
  };

  app.get('/api/backup/export-zip', requireOwner, async (req: AuthedRequest, res) => {
    const store = loadStore();
    pruneExpiredZipRestores();
    try {
      const outcome = await streamBackupZip(store, req.user!, res);
      if (outcome.completed) {
        store.lastBackupExport = {
          at: new Date().toISOString(),
          byId: req.user!.id,
          byName: req.user!.name,
          format: 'zip',
          mediaCount: outcome.mediaCount,
          totalBytes: outcome.totalBytes,
        };
        recordActivity(
          store,
          req.user!,
          'settings',
          'settings',
          'backup-zip-export',
          'ZIP Backup Export',
          `صدّر ${req.user!.name} نسخة احتياطية ZIP كاملة (${outcome.mediaCount} وسيط)`,
          `${req.user!.name} exported full ZIP backup (${outcome.mediaCount} media)`
        );
        await saveStore();
        emitWorkspaceChange('settings', 'backup-export', req.user!.id);
      }
    } catch (err) {
      console.error('ZIP export error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to export ZIP backup' });
      }
    }
  });

  app.post('/api/backup/preview-zip', requireOwner, (req: AuthedRequest, res) => {
    uploadBackupZip.single('backup')(req, res, async (err: unknown) => {
      if (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'ZIP backup exceeds 1 GB limit', code: 'LIMIT_FILE_SIZE' });
          return;
        }
        res.status(400).json({
          error:
            err instanceof Error && err.message === 'INVALID_ZIP_FILE'
              ? 'Please select a valid .zip backup archive'
              : 'Failed to receive backup archive',
        });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No ZIP backup file received' });
        return;
      }
      try {
        const store = loadStore();
        const preview = await createBackupZipPreview(file.path, req.user!.id, store, zipHelpers);
        res.json(preview);
      } catch (previewErr) {
        try {
          if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch {
          // ignore cleanup
        }
        res.status(400).json({
          error: previewErr instanceof Error ? previewErr.message : 'Invalid ZIP backup archive',
          code: 'INVALID_BACKUP_ZIP',
        });
      }
    });
  });

  app.post('/api/backup/apply-zip', requireOwner, async (req: AuthedRequest, res) => {
    const token = asString(req.body?.token, 100);
    const mode = req.body?.mode === 'update-newer' ? 'update-newer' : 'merge';
    if (!token) {
      res.status(400).json({ error: 'Missing preview token' });
      return;
    }
    try {
      const store = loadStore();
      const result = await applyBackupZipRestore(token, mode, req.user!, store, zipHelpers);
      emitWorkspaceChange('settings', 'import', req.user!.id);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply ZIP backup';
      if (msg === 'PREVIEW_TOKEN_INVALID') {
        res.status(404).json({ error: 'Preview session expired or not found', code: 'PREVIEW_TOKEN_INVALID' });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/backup/preview-zip/:token', requireOwner, (req: AuthedRequest, res) => {
    const token = asString(req.params.token, 100);
    cancelBackupZipPreview(token, req.user!.id);
    res.json({ ok: true });
  });

  // --- SETTINGS ---
  app.patch('/api/settings', requireOwner, async (req: AuthedRequest, res) => {
    const store = loadStore();
    if (checkVersionConflict(res, store.settings, req.body?.expectedVersion)) return;

    const name = req.body?.name !== undefined ? asString(req.body.name, 80) : store.settings.name;
    const subtitle =
      req.body?.subtitle !== undefined ? asString(req.body.subtitle, 160) : store.settings.subtitle;
    const description =
      req.body?.description !== undefined
        ? asString(req.body.description, 600)
        : store.settings.description;
    const defaultLang =
      req.body?.defaultLang === 'en' || req.body?.defaultLang === 'ar'
        ? req.body.defaultLang
        : store.settings.defaultLang;

    let sections: SectionConfig[] = store.settings.sections;
    if (Array.isArray(req.body?.sections)) {
      const seen = new Set<SectionId>();
      const cleaned: SectionConfig[] = [];
      for (let i = 0; i < req.body.sections.length; i++) {
        const s = req.body.sections[i];
        if (!s || !VALID_SECTION_IDS.has(s.id) || seen.has(s.id)) continue;
        seen.add(s.id);
        cleaned.push({
          id: s.id,
          order: cleaned.length,
          customLabelAr: asString(s.customLabelAr, 40) || undefined,
          customLabelEn: asString(s.customLabelEn, 40) || undefined,
        });
      }
      for (const def of DEFAULT_SECTIONS) {
        if (!seen.has(def.id)) {
          cleaned.push({ id: def.id, order: cleaned.length });
        }
      }
      sections = cleaned;
    }

    const now = new Date().toISOString();
    store.settings = {
      name: name || 'JAMAATNA SHOOT ROOM',
      subtitle,
      description,
      defaultLang,
      sections,
      version: store.settings.version + 1,
      updatedBy: req.user!.id,
      updatedByName: req.user!.name,
      updatedAt: now,
    };

    recordActivity(
      store,
      req.user!,
      'settings',
      'settings',
      'settings',
      store.settings.name,
      `حدّث ${req.user!.name} إعدادات المشروع والأقسام`,
      `${req.user!.name} updated project settings and sections`
    );

    await saveStore();
    emitWorkspaceChange('settings', 'update', req.user!.id);
    res.json(store.settings);
  });

  // --- INVITES & MEMBERS ---
  app.post('/api/invites', requireOwner, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const role = req.body?.role === 'viewer' ? 'viewer' : 'editor';
    const recipientName = asString(req.body?.recipientName, 80);
    const targetEmailRaw = asString(req.body?.targetEmail, 160).toLowerCase();
    if (targetEmailRaw && !isValidEmailOrHandle(targetEmailRaw)) {
      res.status(400).json({ error: 'Please enter a valid invited email address or username' });
      return;
    }
    const note = asString(req.body?.note, 140);
    const days = Math.min(Math.max(asNumber(req.body?.expiresInDays, 7), 1), 30);
    const now = new Date();
    const { rawToken, tokenHash, tokenHint } = createPersonalInviteToken();
    const invite: StoredInviteRecord = {
      id: crypto.randomUUID(),
      tokenHash,
      tokenHint,
      role,
      recipientName: recipientName || undefined,
      targetEmail: targetEmailRaw || undefined,
      note,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString(),
    };
    store.invites.unshift(invite);
    const label = recipientName || targetEmailRaw || tokenHint;
    recordActivity(
      store,
      req.user!,
      'invite',
      'invite',
      invite.id,
      label,
      `أنشأ ${req.user!.name} رابط دعوة شخصياً (${label}) بصلاحية ${role === 'editor' ? 'محرر' : 'مشاهد'}`,
      `${req.user!.name} created a personal invitation link (${label}, ${role})`
    );
    await saveStore();
    emitWorkspaceChange('invite', 'create', req.user!.id, invite.id, true);
    res.status(201).json({
      invite: toPublicInvite(invite),
      inviteToken: rawToken,
      invitePath: `/?invite=${encodeURIComponent(rawToken)}`,
    });
  });

  app.delete('/api/invites/:id', requireOwner, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const invite = store.invites.find((i) => i.id === req.params.id);
    if (!invite) {
      res.status(404).json({ error: 'Invite not found' });
      return;
    }
    if (!invite.usedBy && !invite.revoked) {
      const now = new Date().toISOString();
      invite.revoked = true;
      invite.revokedAt = now;
      const label = invite.recipientName || invite.targetEmail || invite.tokenHint || invite.id.slice(0, 6);
      recordActivity(
        store,
        req.user!,
        'invite',
        'invite',
        invite.id,
        label,
        `ألغى ${req.user!.name} رابط الدعوة (${label})`,
        `${req.user!.name} revoked invitation link (${label})`
      );
      await saveStore();
      emitWorkspaceChange('invite', 'update', req.user!.id, invite.id, true);
    }
    res.json({ ok: true });
  });

  app.patch('/api/users/:id/role', requireOwner, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const target = store.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (target.id === req.user!.id) {
      res.status(400).json({ error: 'Cannot change your own owner role' });
      return;
    }
    const role = req.body?.role === 'viewer' ? 'viewer' : 'editor';
    target.role = role;
    updateUserSocketRoles(target.id, role);
    recordActivity(
      store,
      req.user!,
      'role',
      'member',
      target.id,
      target.name,
      `عدّل ${req.user!.name} صلاحية ${target.name} إلى ${role === 'editor' ? 'محرر' : 'مشاهد'}`,
      `${req.user!.name} changed ${target.name}'s role to ${role}`
    );
    await saveStore();
    emitWorkspaceChange('member', 'update', req.user!.id, target.id);
    res.json(toPublicUser(target));
  });

  app.delete('/api/users/:id', requireOwner, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const target = store.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (target.id === req.user!.id) {
      res.status(400).json({ error: 'Cannot remove yourself' });
      return;
    }
    store.users = store.users.filter((u) => u.id !== target.id);
    store.sessions = store.sessions.filter((s) => s.userId !== target.id);
    store.tasks.forEach((t) => {
      if (t.assigneeId === target.id) t.assigneeId = null;
    });
    store.shots.forEach((s) => {
      if (s.assigneeId === target.id) s.assigneeId = null;
    });
    disconnectUserSockets(target.id);
    recordActivity(
      store,
      req.user!,
      'delete',
      'member',
      target.id,
      target.name,
      `أزال ${req.user!.name} العضو ${target.name}`,
      `${req.user!.name} removed member ${target.name}`
    );
    await saveStore();
    emitWorkspaceChange('member', 'delete', req.user!.id, target.id);
    res.json({ ok: true });
  });

  // --- LOCATIONS / ROOMS ---
  app.post('/api/locations', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const name = asString(req.body?.name, 120);
    if (!name) {
      res.status(400).json({ error: 'Location name is required' });
      return;
    }
    const parentId = asNullableId(req.body?.parentId);
    if (parentId && !store.locations.some((l) => l.id === parentId)) {
      res.status(400).json({ error: 'Parent location not found' });
      return;
    }
    const now = new Date().toISOString();
    const item: LocationItem = {
      id: crypto.randomUUID(),
      name,
      parentId,
      description: asString(req.body?.description, 1500),
      lightingNotes: asString(req.body?.lightingNotes, 800),
      status: asStatus(req.body?.status),
      priority: asPriority(req.body?.priority),
      order: store.locations.filter((l) => l.parentId === parentId).length,
      version: 1,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now,
      updatedBy: req.user!.id,
      updatedByName: req.user!.name,
      updatedAt: now,
    };
    store.locations.push(item);
    recordActivity(
      store,
      req.user!,
      'create',
      'location',
      item.id,
      item.name,
      `أضاف ${req.user!.name} مكاناً جديداً: ${item.name}`,
      `${req.user!.name} added location: ${item.name}`
    );
    await saveStore();
    emitWorkspaceChange('location', 'create', req.user!.id, item.id);
    res.status(201).json(item);
  });

  app.patch('/api/locations/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const item = store.locations.find((l) => l.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Location not found' });
      return;
    }
    if (checkVersionConflict(res, item, req.body?.expectedVersion)) return;

    if (req.body?.name !== undefined) {
      const name = asString(req.body.name, 120);
      if (!name) {
        res.status(400).json({ error: 'Location name is required' });
        return;
      }
      item.name = name;
    }
    if (req.body?.parentId !== undefined) {
      const newParentId = asNullableId(req.body.parentId);
      if (newParentId && !store.locations.some((l) => l.id === newParentId)) {
        res.status(400).json({ error: 'Parent location not found' });
        return;
      }
      if (wouldCreateCycle(store.locations, item.id, newParentId)) {
        res.status(400).json({ error: 'Cannot move a location inside itself' });
        return;
      }
      item.parentId = newParentId;
    }
    if (req.body?.description !== undefined) item.description = asString(req.body.description, 1500);
    if (req.body?.lightingNotes !== undefined) item.lightingNotes = asString(req.body.lightingNotes, 800);
    if (req.body?.status !== undefined) item.status = asStatus(req.body.status, item.status);
    if (req.body?.priority !== undefined) item.priority = asPriority(req.body.priority, item.priority);
    if (req.body?.order !== undefined) item.order = asNumber(req.body.order, item.order);

    item.version += 1;
    item.updatedBy = req.user!.id;
    item.updatedByName = req.user!.name;
    item.updatedAt = new Date().toISOString();

    recordActivity(
      store,
      req.user!,
      'update',
      'location',
      item.id,
      item.name,
      `عدّل ${req.user!.name} المكان: ${item.name}`,
      `${req.user!.name} updated location: ${item.name}`
    );
    await saveStore();
    emitWorkspaceChange('location', 'update', req.user!.id, item.id);
    res.json(item);
  });

  app.post('/api/locations/reorder', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const expectedVersion = req.body?.expectedVersion;
    if (typeof expectedVersion !== 'number' || !Number.isFinite(expectedVersion)) {
      res.status(400).json({ error: 'expectedVersion is required for reordering', code: 'MISSING_VERSION' });
      return;
    }
    if (expectedVersion !== store.orderVersions.locations) {
      res.status(409).json({
        error: 'Location order was updated by another member. Refresh and try again.',
        code: 'VERSION_CONFLICT',
        latestVersion: store.orderVersions.locations,
        latest: [...store.locations].sort((a, b) => a.order - b.order).map((l) => l.id),
      });
      return;
    }
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
    const now = new Date().toISOString();
    let changed = 0;
    orderedIds.forEach((id: unknown, idx: number) => {
      if (typeof id !== 'string') return;
      const item = store.locations.find((l) => l.id === id);
      if (item && item.order !== idx) {
        item.order = idx;
        item.updatedBy = req.user!.id;
        item.updatedByName = req.user!.name;
        item.updatedAt = now;
        changed += 1;
      }
    });
    store.orderVersions.locations += 1;
    recordActivity(
      store,
      req.user!,
      'update',
      'location',
      'reorder',
      'Location order',
      `أعاد ${req.user!.name} ترتيب الأماكن (${changed} عنصر)`,
      `${req.user!.name} reordered locations (${changed} item(s))`
    );
    await saveStore();
    emitWorkspaceChange('location', 'reorder', req.user!.id);
    res.json({ ok: true, version: store.orderVersions.locations });
  });

  app.delete('/api/locations/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const item = store.locations.find((l) => l.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Location not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, item.createdBy)) {
      res.status(403).json({ error: 'Only the owner or creator can delete this location' });
      return;
    }
    const ids = collectDescendantIds(store.locations, item.id);
    store.locations = store.locations.filter((l) => !ids.has(l.id));
    // Unlink references rather than deleting user photos/shots
    store.shots.forEach((s) => {
      if (s.locationId && ids.has(s.locationId)) s.locationId = null;
    });
    store.photos.forEach((p) => {
      if (p.locationId && ids.has(p.locationId)) p.locationId = null;
    });
    store.albums.forEach((a) => {
      if (a.locationId && ids.has(a.locationId)) a.locationId = null;
    });
    store.tasks.forEach((t) => {
      if (t.locationId && ids.has(t.locationId)) t.locationId = null;
    });
    store.plans.forEach((p) => {
      p.stops = p.stops.filter((st) => !ids.has(st.locationId));
    });
    store.notes.forEach((n) => {
      if (n.targetType === 'location' && n.targetId && ids.has(n.targetId)) {
        n.targetType = 'general';
        n.targetId = null;
      }
    });

    recordActivity(
      store,
      req.user!,
      'delete',
      'location',
      item.id,
      item.name,
      `حذف ${req.user!.name} المكان: ${item.name}`,
      `${req.user!.name} deleted location: ${item.name}`
    );
    await saveStore();
    emitWorkspaceChange('location', 'delete', req.user!.id, item.id);
    res.json({ ok: true });
  });

  // --- SHOOT PLANS ---
  app.post('/api/plans', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const title = asString(req.body?.title, 140);
    if (!title) {
      res.status(400).json({ error: 'Plan title is required' });
      return;
    }
    const rawStops = Array.isArray(req.body?.stops) ? req.body.stops : [];
    const stops: PlanStop[] = rawStops.slice(0, 60).map((st: Record<string, unknown>, idx: number) => ({
      id: asString(st?.id, 80) || crypto.randomUUID(),
      locationId: asString(st?.locationId, 80),
      timeSlot: asString(st?.timeSlot, 40),
      notes: asString(st?.notes, 600),
      shotIds: Array.isArray(st?.shotIds)
        ? st.shotIds.filter((x): x is string => typeof x === 'string').slice(0, 80)
        : [],
      order: idx,
    }));

    const now = new Date().toISOString();
    const plan: ShootPlan = {
      id: crypto.randomUUID(),
      title,
      date: asDateStr(req.body?.date) || new Date().toISOString().slice(0, 10),
      startTime: asString(req.body?.startTime, 16),
      endTime: asString(req.body?.endTime, 16),
      description: asString(req.body?.description, 1500),
      status: asStatus(req.body?.status),
      stops,
      order: store.plans.length,
      version: 1,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now,
      updatedBy: req.user!.id,
      updatedByName: req.user!.name,
      updatedAt: now,
    };
    store.plans.push(plan);
    recordActivity(
      store,
      req.user!,
      'create',
      'plan',
      plan.id,
      plan.title,
      `أنشأ ${req.user!.name} خطة تصوير: ${plan.title}`,
      `${req.user!.name} created shoot plan: ${plan.title}`
    );
    await saveStore();
    emitWorkspaceChange('plan', 'create', req.user!.id, plan.id);
    res.status(201).json(plan);
  });

  app.patch('/api/plans/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const plan = store.plans.find((p) => p.id === req.params.id);
    if (!plan) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }
    if (checkVersionConflict(res, plan, req.body?.expectedVersion)) return;

    if (req.body?.title !== undefined) {
      const title = asString(req.body.title, 140);
      if (!title) {
        res.status(400).json({ error: 'Plan title is required' });
        return;
      }
      plan.title = title;
    }
    if (req.body?.date !== undefined) {
      const d = asDateStr(req.body.date);
      if (d) plan.date = d;
    }
    if (req.body?.startTime !== undefined) plan.startTime = asString(req.body.startTime, 16);
    if (req.body?.endTime !== undefined) plan.endTime = asString(req.body.endTime, 16);
    if (req.body?.description !== undefined) plan.description = asString(req.body.description, 1500);
    if (req.body?.status !== undefined) plan.status = asStatus(req.body.status, plan.status);
    if (Array.isArray(req.body?.stops)) {
      plan.stops = req.body.stops.slice(0, 60).map((st: Record<string, unknown>, idx: number) => ({
        id: asString(st?.id, 80) || crypto.randomUUID(),
        locationId: asString(st?.locationId, 80),
        timeSlot: asString(st?.timeSlot, 40),
        notes: asString(st?.notes, 600),
        shotIds: Array.isArray(st?.shotIds)
          ? st.shotIds.filter((x): x is string => typeof x === 'string').slice(0, 80)
          : [],
        order: idx,
      }));
    }

    plan.version += 1;
    plan.updatedBy = req.user!.id;
    plan.updatedByName = req.user!.name;
    plan.updatedAt = new Date().toISOString();

    recordActivity(
      store,
      req.user!,
      'update',
      'plan',
      plan.id,
      plan.title,
      `حدّث ${req.user!.name} خطة التصوير: ${plan.title}`,
      `${req.user!.name} updated shoot plan: ${plan.title}`
    );
    await saveStore();
    emitWorkspaceChange('plan', 'update', req.user!.id, plan.id);
    res.json(plan);
  });

  app.delete('/api/plans/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const plan = store.plans.find((p) => p.id === req.params.id);
    if (!plan) {
      res.status(404).json({ error: 'Plan not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, plan.createdBy)) {
      res.status(403).json({ error: 'Only the owner or creator can delete this plan' });
      return;
    }
    store.plans = store.plans.filter((p) => p.id !== plan.id);
    store.shots.forEach((s) => {
      if (s.planId === plan.id) s.planId = null;
    });
    store.tasks.forEach((t) => {
      if (t.planId === plan.id) t.planId = null;
    });
    store.photos.forEach((p) => {
      if (p.planId === plan.id) p.planId = null;
    });
    store.notes.forEach((n) => {
      if (n.targetType === 'plan' && n.targetId === plan.id) {
        n.targetType = 'general';
        n.targetId = null;
      }
    });
    recordActivity(
      store,
      req.user!,
      'delete',
      'plan',
      plan.id,
      plan.title,
      `حذف ${req.user!.name} خطة التصوير: ${plan.title}`,
      `${req.user!.name} deleted shoot plan: ${plan.title}`
    );
    await saveStore();
    emitWorkspaceChange('plan', 'delete', req.user!.id, plan.id);
    res.json({ ok: true });
  });

  // --- SHOTS ---
  app.post('/api/shots', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const title = asString(req.body?.title, 140);
    if (!title) {
      res.status(400).json({ error: 'Shot title is required' });
      return;
    }
    const nextNum = store.shots.length + 1;
    const code = asString(req.body?.code, 30) || `SH-${String(nextNum).padStart(3, '0')}`;
    const now = new Date().toISOString();
    const shot: ShotItem = {
      id: crypto.randomUUID(),
      code,
      title,
      locationId: asNullableId(req.body?.locationId),
      planId: asNullableId(req.body?.planId),
      shotType: asString(req.body?.shotType, 80),
      angle: asString(req.body?.angle, 80),
      lens: asString(req.body?.lens, 60),
      lightingNotes: asString(req.body?.lightingNotes, 600),
      description: asString(req.body?.description, 1500),
      status: asStatus(req.body?.status),
      priority: asPriority(req.body?.priority),
      assigneeId: asNullableId(req.body?.assigneeId),
      order: store.shots.length,
      version: 1,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now,
      updatedBy: req.user!.id,
      updatedByName: req.user!.name,
      updatedAt: now,
    };
    store.shots.push(shot);
    recordActivity(
      store,
      req.user!,
      'create',
      'shot',
      shot.id,
      `${shot.code} ${shot.title}`,
      `أضاف ${req.user!.name} اللقطة: ${shot.title}`,
      `${req.user!.name} added shot: ${shot.title}`
    );
    await saveStore();
    emitWorkspaceChange('shot', 'create', req.user!.id, shot.id);
    res.status(201).json(shot);
  });

  app.patch('/api/shots/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const shot = store.shots.find((s) => s.id === req.params.id);
    if (!shot) {
      res.status(404).json({ error: 'Shot not found' });
      return;
    }
    if (checkVersionConflict(res, shot, req.body?.expectedVersion)) return;

    if (req.body?.code !== undefined) shot.code = asString(req.body.code, 30) || shot.code;
    if (req.body?.title !== undefined) {
      const title = asString(req.body.title, 140);
      if (!title) {
        res.status(400).json({ error: 'Shot title is required' });
        return;
      }
      shot.title = title;
    }
    if (req.body?.locationId !== undefined) {
      const lId = asNullableId(req.body.locationId);
      if (lId && !store.locations.some((l) => l.id === lId)) {
        res.status(400).json({ error: 'Target location not found' });
        return;
      }
      shot.locationId = lId;
    }
    if (req.body?.planId !== undefined) {
      const pId = asNullableId(req.body.planId);
      if (pId && !store.plans.some((p) => p.id === pId)) {
        res.status(400).json({ error: 'Target plan not found' });
        return;
      }
      shot.planId = pId;
    }
    if (req.body?.shotType !== undefined) shot.shotType = asString(req.body.shotType, 80);
    if (req.body?.angle !== undefined) shot.angle = asString(req.body.angle, 80);
    if (req.body?.lens !== undefined) shot.lens = asString(req.body.lens, 60);
    if (req.body?.lightingNotes !== undefined) shot.lightingNotes = asString(req.body.lightingNotes, 600);
    if (req.body?.description !== undefined) shot.description = asString(req.body.description, 1500);
    if (req.body?.status !== undefined) shot.status = asStatus(req.body.status, shot.status);
    if (req.body?.priority !== undefined) shot.priority = asPriority(req.body.priority, shot.priority);
    if (req.body?.assigneeId !== undefined) {
      const uId = asNullableId(req.body.assigneeId);
      if (uId && !store.users.some((u) => u.id === uId)) {
        res.status(400).json({ error: 'Assignee user not found' });
        return;
      }
      shot.assigneeId = uId;
    }

    shot.version += 1;
    shot.updatedBy = req.user!.id;
    shot.updatedByName = req.user!.name;
    shot.updatedAt = new Date().toISOString();

    recordActivity(
      store,
      req.user!,
      'update',
      'shot',
      shot.id,
      shot.title,
      `عدّل ${req.user!.name} اللقطة: ${shot.title}`,
      `${req.user!.name} updated shot: ${shot.title}`
    );
    await saveStore();
    emitWorkspaceChange('shot', 'update', req.user!.id, shot.id);
    res.json(shot);
  });

  app.post('/api/shots/reorder', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const expectedVersion = req.body?.expectedVersion;
    if (typeof expectedVersion !== 'number' || !Number.isFinite(expectedVersion)) {
      res.status(400).json({ error: 'expectedVersion is required for reordering', code: 'MISSING_VERSION' });
      return;
    }
    if (expectedVersion !== store.orderVersions.shots) {
      res.status(409).json({
        error: 'Shot order was updated by another member. Refresh and try again.',
        code: 'VERSION_CONFLICT',
        latestVersion: store.orderVersions.shots,
        latest: [...store.shots].sort((a, b) => a.order - b.order).map((s) => s.id),
      });
      return;
    }
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
    const now = new Date().toISOString();
    let changed = 0;
    orderedIds.forEach((id: unknown, idx: number) => {
      if (typeof id !== 'string') return;
      const item = store.shots.find((s) => s.id === id);
      if (item && item.order !== idx) {
        item.order = idx;
        item.updatedBy = req.user!.id;
        item.updatedByName = req.user!.name;
        item.updatedAt = now;
        changed += 1;
      }
    });
    store.orderVersions.shots += 1;
    recordActivity(
      store,
      req.user!,
      'update',
      'shot',
      'reorder',
      'Shot order',
      `أعاد ${req.user!.name} ترتيب اللقطات (${changed} عنصر)`,
      `${req.user!.name} reordered shots (${changed} item(s))`
    );
    await saveStore();
    emitWorkspaceChange('shot', 'reorder', req.user!.id);
    res.json({ ok: true, version: store.orderVersions.shots });
  });

  app.delete('/api/shots/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const shot = store.shots.find((s) => s.id === req.params.id);
    if (!shot) {
      res.status(404).json({ error: 'Shot not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, shot.createdBy)) {
      res.status(403).json({ error: 'Only the owner or creator can delete this shot' });
      return;
    }
    store.shots = store.shots.filter((s) => s.id !== shot.id);
    store.photos.forEach((p) => {
      if (p.shotId === shot.id) p.shotId = null;
    });
    store.tasks.forEach((t) => {
      if (t.shotId === shot.id) t.shotId = null;
    });
    store.plans.forEach((pl) => {
      pl.stops.forEach((st) => {
        st.shotIds = st.shotIds.filter((id) => id !== shot.id);
      });
    });
    store.notes.forEach((n) => {
      if (n.targetType === 'shot' && n.targetId === shot.id) {
        n.targetType = 'general';
        n.targetId = null;
      }
    });
    recordActivity(
      store,
      req.user!,
      'delete',
      'shot',
      shot.id,
      shot.title,
      `حذف ${req.user!.name} اللقطة: ${shot.title}`,
      `${req.user!.name} deleted shot: ${shot.title}`
    );
    await saveStore();
    emitWorkspaceChange('shot', 'delete', req.user!.id, shot.id);
    res.json({ ok: true });
  });

  // --- ALBUMS ---
  app.post('/api/albums', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const name = asString(req.body?.name, 120);
    if (!name) {
      res.status(400).json({ error: 'Album name is required' });
      return;
    }
    const parentId = asNullableId(req.body?.parentId);
    if (parentId && !store.albums.some((a) => a.id === parentId)) {
      res.status(400).json({ error: 'Parent album not found' });
      return;
    }
    const now = new Date().toISOString();
    const album: AlbumItem = {
      id: crypto.randomUUID(),
      name,
      parentId,
      locationId: asNullableId(req.body?.locationId),
      description: asString(req.body?.description, 800),
      order: store.albums.filter((a) => a.parentId === parentId).length,
      version: 1,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now,
      updatedBy: req.user!.id,
      updatedByName: req.user!.name,
      updatedAt: now,
    };
    store.albums.push(album);
    recordActivity(
      store,
      req.user!,
      'create',
      'album',
      album.id,
      album.name,
      `أنشأ ${req.user!.name} ألبوم صور: ${album.name}`,
      `${req.user!.name} created photo album: ${album.name}`
    );
    await saveStore();
    emitWorkspaceChange('album', 'create', req.user!.id, album.id);
    res.status(201).json(album);
  });

  app.patch('/api/albums/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const album = store.albums.find((a) => a.id === req.params.id);
    if (!album) {
      res.status(404).json({ error: 'Album not found' });
      return;
    }
    if (checkVersionConflict(res, album, req.body?.expectedVersion)) return;

    if (req.body?.name !== undefined) {
      const name = asString(req.body.name, 120);
      if (!name) {
        res.status(400).json({ error: 'Album name is required' });
        return;
      }
      album.name = name;
    }
    if (req.body?.parentId !== undefined) {
      const newParentId = asNullableId(req.body.parentId);
      if (newParentId && !store.albums.some((a) => a.id === newParentId)) {
        res.status(400).json({ error: 'Parent album not found' });
        return;
      }
      if (wouldCreateCycle(store.albums, album.id, newParentId)) {
        res.status(400).json({ error: 'Cannot move an album inside itself' });
        return;
      }
      album.parentId = newParentId;
    }
    if (req.body?.locationId !== undefined) album.locationId = asNullableId(req.body.locationId);
    if (req.body?.description !== undefined) album.description = asString(req.body.description, 800);

    album.version += 1;
    album.updatedBy = req.user!.id;
    album.updatedByName = req.user!.name;
    album.updatedAt = new Date().toISOString();

    recordActivity(
      store,
      req.user!,
      'update',
      'album',
      album.id,
      album.name,
      `عدّل ${req.user!.name} الألبوم: ${album.name}`,
      `${req.user!.name} updated album: ${album.name}`
    );
    await saveStore();
    emitWorkspaceChange('album', 'update', req.user!.id, album.id);
    res.json(album);
  });

  app.post('/api/albums/reorder', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const expectedVersion = req.body?.expectedVersion;
    if (typeof expectedVersion !== 'number' || !Number.isFinite(expectedVersion)) {
      res.status(400).json({ error: 'expectedVersion is required for reordering', code: 'MISSING_VERSION' });
      return;
    }
    if (expectedVersion !== store.orderVersions.albums) {
      res.status(409).json({
        error: 'Album order was updated by another member. Refresh and try again.',
        code: 'VERSION_CONFLICT',
        latestVersion: store.orderVersions.albums,
        latest: [...store.albums].sort((a, b) => a.order - b.order).map((a) => a.id),
      });
      return;
    }
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
    const now = new Date().toISOString();
    let changed = 0;
    orderedIds.forEach((id: unknown, idx: number) => {
      if (typeof id !== 'string') return;
      const item = store.albums.find((a) => a.id === id);
      if (item && item.order !== idx) {
        item.order = idx;
        item.updatedBy = req.user!.id;
        item.updatedByName = req.user!.name;
        item.updatedAt = now;
        changed += 1;
      }
    });
    store.orderVersions.albums += 1;
    recordActivity(
      store,
      req.user!,
      'update',
      'album',
      'reorder',
      'Album order',
      `أعاد ${req.user!.name} ترتيب الألبومات (${changed} عنصر)`,
      `${req.user!.name} reordered albums (${changed} item(s))`
    );
    await saveStore();
    emitWorkspaceChange('album', 'reorder', req.user!.id);
    res.json({ ok: true, version: store.orderVersions.albums });
  });

  app.delete('/api/albums/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const album = store.albums.find((a) => a.id === req.params.id);
    if (!album) {
      res.status(404).json({ error: 'Album not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, album.createdBy)) {
      res.status(403).json({ error: 'Only the owner or creator can delete this album' });
      return;
    }
    const ids = collectDescendantIds(store.albums, album.id);
    store.albums = store.albums.filter((a) => !ids.has(a.id));
    // Move orphaned photos to uncategorized so user photos are never lost accidentally
    store.photos.forEach((p) => {
      if (p.albumId && ids.has(p.albumId)) p.albumId = null;
    });
    recordActivity(
      store,
      req.user!,
      'delete',
      'album',
      album.id,
      album.name,
      `حذف ${req.user!.name} الألبوم: ${album.name} (بقيت الصور غير مصنفة)`,
      `${req.user!.name} deleted album: ${album.name}`
    );
    await saveStore();
    emitWorkspaceChange('album', 'delete', req.user!.id, album.id);
    res.json({ ok: true });
  });

  // --- PHOTOS ---
  app.post('/api/photos/upload', requireEditor, (req: AuthedRequest, res) => {
    uploadImages.array('photos', 20)(req, res, async (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : 'Upload failed';
        const code = (err as { code?: string })?.code;
        if (code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'Image exceeds 25 MB limit', code: 'LIMIT_FILE_SIZE' });
          return;
        }
        res.status(400).json({
          error:
            msg === 'UNSUPPORTED_IMAGE_TYPE'
              ? 'Only JPEG, PNG, WebP, GIF, and AVIF images are allowed'
              : msg,
          code: msg === 'UNSUPPORTED_IMAGE_TYPE' ? 'UNSUPPORTED_IMAGE_TYPE' : code,
        });
        return;
      }
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ error: 'No image files received' });
        return;
      }

      // Verify real magic bytes for every uploaded file before storing metadata
      for (const f of files) {
        const resolved = safeResolveUploadPath(f.filename);
        if (!resolved || !verifyImageMagicBytesFile(resolved, f.mimetype)) {
          // Clean up all files from this rejected batch
          for (const cleanup of files) {
            removeUploadedFileSafe(cleanup.filename);
          }
          res.status(400).json({
            error: 'Uploaded file content does not match a valid image format',
            code: 'INVALID_IMAGE_CONTENT',
          });
          return;
        }
      }

      const store = loadStore();
      const albumId = asNullableId(req.body?.albumId);
      const locationId = asNullableId(req.body?.locationId);
      const shotId = asNullableId(req.body?.shotId);
      const planId = asNullableId(req.body?.planId);
      const takenDate = asDateStr(req.body?.takenDate) || new Date().toISOString().slice(0, 10);
      const status = asStatus(req.body?.status, 'shot');
      const now = new Date().toISOString();

      const created: StoredPhoto[] = [];
      for (const f of files) {
        const id = crypto.randomUUID();
        const originalName = sanitizeOriginalFilename(f.originalname);
        const title = path.parse(originalName).name.slice(0, 120) || originalName;
        const photo: StoredPhoto = {
          id,
          albumId: albumId && store.albums.some((a) => a.id === albumId) ? albumId : null,
          locationId: locationId && store.locations.some((l) => l.id === locationId) ? locationId : null,
          shotId: shotId && store.shots.some((s) => s.id === shotId) ? shotId : null,
          planId: planId && store.plans.some((p) => p.id === planId) ? planId : null,
          title,
          caption: asString(req.body?.caption, 600),
          originalName,
          storedName: f.filename,
          mimeType: f.mimetype,
          size: f.size,
          takenDate,
          status,
          order: store.photos.length + created.length,
          url: `/api/media/${id}`,
          version: 1,
          createdBy: req.user!.id,
          createdByName: req.user!.name,
          createdAt: now,
          updatedBy: req.user!.id,
          updatedByName: req.user!.name,
          updatedAt: now,
        };
        store.photos.push(photo);
        created.push(photo);
      }

      recordActivity(
        store,
        req.user!,
        'upload',
        'photo',
        created[0].id,
        `${created.length} photos`,
        `رفع ${req.user!.name} عدد ${created.length} ${created.length === 1 ? 'صورة' : 'صور'} إلى المعرض`,
        `${req.user!.name} uploaded ${created.length} photo${created.length === 1 ? '' : 's'}`
      );
      await saveStore();
      emitWorkspaceChange('photo', 'create', req.user!.id);
      res.status(201).json(created.map(toPublicPhoto));
    });
  });

  app.patch('/api/photos/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const photo = store.photos.find((p) => p.id === req.params.id);
    if (!photo) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    if (checkVersionConflict(res, photo, req.body?.expectedVersion)) return;

    if (req.body?.title !== undefined) photo.title = asString(req.body.title, 120) || photo.title;
    if (req.body?.caption !== undefined) photo.caption = asString(req.body.caption, 800);
    if (req.body?.albumId !== undefined) {
      const aId = asNullableId(req.body.albumId);
      if (aId && !store.albums.some((a) => a.id === aId)) {
        res.status(400).json({ error: 'Target album not found' });
        return;
      }
      photo.albumId = aId;
    }
    if (req.body?.locationId !== undefined) {
      const lId = asNullableId(req.body.locationId);
      if (lId && !store.locations.some((l) => l.id === lId)) {
        res.status(400).json({ error: 'Target location not found' });
        return;
      }
      photo.locationId = lId;
    }
    if (req.body?.shotId !== undefined) {
      const sId = asNullableId(req.body.shotId);
      if (sId && !store.shots.some((s) => s.id === sId)) {
        res.status(400).json({ error: 'Target shot not found' });
        return;
      }
      photo.shotId = sId;
    }
    if (req.body?.planId !== undefined) {
      const pId = asNullableId(req.body.planId);
      if (pId && !store.plans.some((p) => p.id === pId)) {
        res.status(400).json({ error: 'Target plan not found' });
        return;
      }
      photo.planId = pId;
    }
    if (req.body?.takenDate !== undefined) {
      const d = asDateStr(req.body.takenDate);
      if (d) photo.takenDate = d;
    }
    if (req.body?.status !== undefined) photo.status = asStatus(req.body.status, photo.status);

    photo.version += 1;
    photo.updatedBy = req.user!.id;
    photo.updatedByName = req.user!.name;
    photo.updatedAt = new Date().toISOString();

    recordActivity(
      store,
      req.user!,
      'update',
      'photo',
      photo.id,
      photo.title,
      `حدّث ${req.user!.name} بيانات الصورة: ${photo.title}`,
      `${req.user!.name} updated photo: ${photo.title}`
    );
    await saveStore();
    emitWorkspaceChange('photo', 'update', req.user!.id, photo.id);
    res.json(toPublicPhoto(photo));
  });

  app.post('/api/photos/reorder', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const expectedVersion = req.body?.expectedVersion;
    if (typeof expectedVersion !== 'number' || !Number.isFinite(expectedVersion)) {
      res.status(400).json({ error: 'expectedVersion is required for reordering', code: 'MISSING_VERSION' });
      return;
    }
    if (expectedVersion !== store.orderVersions.photos) {
      res.status(409).json({
        error: 'Photo order was updated by another member. Refresh and try again.',
        code: 'VERSION_CONFLICT',
        latestVersion: store.orderVersions.photos,
        latest: [...store.photos].sort((a, b) => a.order - b.order).map((p) => p.id),
      });
      return;
    }
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
    const now = new Date().toISOString();
    let changed = 0;
    orderedIds.forEach((id: unknown, idx: number) => {
      if (typeof id !== 'string') return;
      const item = store.photos.find((p) => p.id === id);
      if (item && item.order !== idx) {
        item.order = idx;
        item.updatedBy = req.user!.id;
        item.updatedByName = req.user!.name;
        item.updatedAt = now;
        changed += 1;
      }
    });
    store.orderVersions.photos += 1;
    recordActivity(
      store,
      req.user!,
      'update',
      'photo',
      'reorder',
      'Photo order',
      `أعاد ${req.user!.name} ترتيب الصور (${changed} عنصر)`,
      `${req.user!.name} reordered photos (${changed} item(s))`
    );
    await saveStore();
    emitWorkspaceChange('photo', 'reorder', req.user!.id);
    res.json({ ok: true, version: store.orderVersions.photos });
  });

  app.delete('/api/photos/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const photo = store.photos.find((p) => p.id === req.params.id);
    if (!photo) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, photo.createdBy)) {
      res.status(403).json({ error: 'Only the owner or uploader can delete this photo' });
      return;
    }
    removeUploadedFileSafe(photo.storedName);
    store.photos = store.photos.filter((p) => p.id !== photo.id);
    store.notes.forEach((n) => {
      if (n.targetType === 'photo' && n.targetId === photo.id) {
        n.targetType = 'general';
        n.targetId = null;
      }
    });
    recordActivity(
      store,
      req.user!,
      'delete',
      'photo',
      photo.id,
      photo.title,
      `حذف ${req.user!.name} الصورة: ${photo.title}`,
      `${req.user!.name} deleted photo: ${photo.title}`
    );
    await saveStore();
    emitWorkspaceChange('photo', 'delete', req.user!.id, photo.id);
    res.json({ ok: true });
  });

  // --- TASKS ---
  app.post('/api/tasks', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const title = asString(req.body?.title, 160);
    if (!title) {
      res.status(400).json({ error: 'Task title is required' });
      return;
    }
    const now = new Date().toISOString();
    const task: TaskItem = {
      id: crypto.randomUUID(),
      title,
      description: asString(req.body?.description, 1500),
      status: asStatus(req.body?.status),
      priority: asPriority(req.body?.priority),
      assigneeId: asNullableId(req.body?.assigneeId),
      dueDate: asDateStr(req.body?.dueDate),
      locationId: asNullableId(req.body?.locationId),
      planId: asNullableId(req.body?.planId),
      shotId: asNullableId(req.body?.shotId),
      order: store.tasks.length,
      version: 1,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now,
      updatedBy: req.user!.id,
      updatedByName: req.user!.name,
      updatedAt: now,
    };
    store.tasks.push(task);
    recordActivity(
      store,
      req.user!,
      'create',
      'task',
      task.id,
      task.title,
      `أضاف ${req.user!.name} مهمة: ${task.title}`,
      `${req.user!.name} added task: ${task.title}`
    );
    await saveStore();
    emitWorkspaceChange('task', 'create', req.user!.id, task.id);
    res.status(201).json(task);
  });

  app.patch('/api/tasks/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const task = store.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    if (checkVersionConflict(res, task, req.body?.expectedVersion)) return;

    if (req.body?.title !== undefined) {
      const title = asString(req.body.title, 160);
      if (!title) {
        res.status(400).json({ error: 'Task title is required' });
        return;
      }
      task.title = title;
    }
    if (req.body?.description !== undefined) task.description = asString(req.body.description, 1500);
    if (req.body?.status !== undefined) task.status = asStatus(req.body.status, task.status);
    if (req.body?.priority !== undefined) task.priority = asPriority(req.body.priority, task.priority);
    if (req.body?.assigneeId !== undefined) {
      const uId = asNullableId(req.body.assigneeId);
      if (uId && !store.users.some((u) => u.id === uId)) {
        res.status(400).json({ error: 'Assignee user not found' });
        return;
      }
      task.assigneeId = uId;
    }
    if (req.body?.dueDate !== undefined) task.dueDate = asDateStr(req.body.dueDate);
    if (req.body?.locationId !== undefined) {
      const lId = asNullableId(req.body.locationId);
      if (lId && !store.locations.some((l) => l.id === lId)) {
        res.status(400).json({ error: 'Target location not found' });
        return;
      }
      task.locationId = lId;
    }
    if (req.body?.planId !== undefined) {
      const pId = asNullableId(req.body.planId);
      if (pId && !store.plans.some((p) => p.id === pId)) {
        res.status(400).json({ error: 'Target plan not found' });
        return;
      }
      task.planId = pId;
    }
    if (req.body?.shotId !== undefined) {
      const sId = asNullableId(req.body.shotId);
      if (sId && !store.shots.some((s) => s.id === sId)) {
        res.status(400).json({ error: 'Target shot not found' });
        return;
      }
      task.shotId = sId;
    }

    task.version += 1;
    task.updatedBy = req.user!.id;
    task.updatedByName = req.user!.name;
    task.updatedAt = new Date().toISOString();

    recordActivity(
      store,
      req.user!,
      'update',
      'task',
      task.id,
      task.title,
      `حدّث ${req.user!.name} المهمة: ${task.title}`,
      `${req.user!.name} updated task: ${task.title}`
    );
    await saveStore();
    emitWorkspaceChange('task', 'update', req.user!.id, task.id);
    res.json(task);
  });

  app.delete('/api/tasks/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const task = store.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, task.createdBy)) {
      res.status(403).json({ error: 'Only the owner or creator can delete this task' });
      return;
    }
    store.tasks = store.tasks.filter((t) => t.id !== task.id);
    recordActivity(
      store,
      req.user!,
      'delete',
      'task',
      task.id,
      task.title,
      `حذف ${req.user!.name} المهمة: ${task.title}`,
      `${req.user!.name} deleted task: ${task.title}`
    );
    await saveStore();
    emitWorkspaceChange('task', 'delete', req.user!.id, task.id);
    res.json({ ok: true });
  });

  // --- NOTES ---
  app.post('/api/notes', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const title = asString(req.body?.title, 140);
    const content = asString(req.body?.content, 5000);
    if (!title && !content) {
      res.status(400).json({ error: 'Note title or content is required' });
      return;
    }
    const targetType =
      typeof req.body?.targetType === 'string' && VALID_NOTE_TARGETS.has(req.body.targetType)
        ? (req.body.targetType as NoteTargetType)
        : 'general';
    const targetId = targetType === 'general' ? null : asNullableId(req.body?.targetId);
    const now = new Date().toISOString();
    const note: NoteItem = {
      id: crypto.randomUUID(),
      title: title || content.slice(0, 48),
      content,
      targetType,
      targetId,
      pinned: Boolean(req.body?.pinned),
      version: 1,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now,
      updatedBy: req.user!.id,
      updatedByName: req.user!.name,
      updatedAt: now,
    };
    store.notes.unshift(note);
    recordActivity(
      store,
      req.user!,
      'create',
      'note',
      note.id,
      note.title,
      `أضاف ${req.user!.name} ملاحظة: ${note.title}`,
      `${req.user!.name} added note: ${note.title}`
    );
    await saveStore();
    emitWorkspaceChange('note', 'create', req.user!.id, note.id);
    res.status(201).json(note);
  });

  app.patch('/api/notes/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const note = store.notes.find((n) => n.id === req.params.id);
    if (!note) {
      res.status(404).json({ error: 'Note not found' });
      return;
    }
    if (checkVersionConflict(res, note, req.body?.expectedVersion)) return;

    if (req.body?.title !== undefined) note.title = asString(req.body.title, 140) || note.title;
    if (req.body?.content !== undefined) note.content = asString(req.body.content, 5000);
    if (req.body?.pinned !== undefined) note.pinned = Boolean(req.body.pinned);
    if (req.body?.targetType !== undefined && VALID_NOTE_TARGETS.has(req.body.targetType)) {
      note.targetType = req.body.targetType;
      note.targetId = note.targetType === 'general' ? null : asNullableId(req.body?.targetId);
    } else if (req.body?.targetId !== undefined && note.targetType !== 'general') {
      note.targetId = asNullableId(req.body.targetId);
    }

    note.version += 1;
    note.updatedBy = req.user!.id;
    note.updatedByName = req.user!.name;
    note.updatedAt = new Date().toISOString();

    recordActivity(
      store,
      req.user!,
      'update',
      'note',
      note.id,
      note.title,
      `عدّل ${req.user!.name} الملاحظة: ${note.title}`,
      `${req.user!.name} updated note: ${note.title}`
    );
    await saveStore();
    emitWorkspaceChange('note', 'update', req.user!.id, note.id);
    res.json(note);
  });

  app.delete('/api/notes/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const note = store.notes.find((n) => n.id === req.params.id);
    if (!note) {
      res.status(404).json({ error: 'Note not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, note.createdBy)) {
      res.status(403).json({ error: 'Only the owner or creator can delete this note' });
      return;
    }
    store.notes = store.notes.filter((n) => n.id !== note.id);
    recordActivity(
      store,
      req.user!,
      'delete',
      'note',
      note.id,
      note.title,
      `حذف ${req.user!.name} الملاحظة: ${note.title}`,
      `${req.user!.name} deleted note: ${note.title}`
    );
    await saveStore();
    emitWorkspaceChange('note', 'delete', req.user!.id, note.id);
    res.json({ ok: true });
  });

  // --- FILE FOLDERS ---
  app.post('/api/folders', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const name = asString(req.body?.name, 100);
    if (!name) {
      res.status(400).json({ error: 'Folder name is required' });
      return;
    }
    const parentId = asNullableId(req.body?.parentId);
    const now = new Date().toISOString();
    const folder: FileFolder = {
      id: crypto.randomUUID(),
      name,
      parentId: parentId && store.folders.some((f) => f.id === parentId) ? parentId : null,
      order: store.folders.length,
      version: 1,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
      createdAt: now,
      updatedBy: req.user!.id,
      updatedByName: req.user!.name,
      updatedAt: now,
    };
    store.folders.push(folder);
    recordActivity(
      store,
      req.user!,
      'create',
      'folder',
      folder.id,
      folder.name,
      `أنشأ ${req.user!.name} مجلد ملفات: ${folder.name}`,
      `${req.user!.name} created folder: ${folder.name}`
    );
    await saveStore();
    emitWorkspaceChange('folder', 'create', req.user!.id, folder.id);
    res.status(201).json(folder);
  });

  app.patch('/api/folders/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const folder = store.folders.find((f) => f.id === req.params.id);
    if (!folder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }
    if (checkVersionConflict(res, folder, req.body?.expectedVersion)) return;
    if (req.body?.name !== undefined) {
      const name = asString(req.body.name, 100);
      if (!name) {
        res.status(400).json({ error: 'Folder name is required' });
        return;
      }
      folder.name = name;
    }
    if (req.body?.parentId !== undefined) {
      const newParentId = asNullableId(req.body.parentId);
      if (newParentId && !store.folders.some((f) => f.id === newParentId)) {
        res.status(400).json({ error: 'Parent folder not found' });
        return;
      }
      if (wouldCreateCycle(store.folders, folder.id, newParentId)) {
        res.status(400).json({ error: 'Cannot move a folder inside itself' });
        return;
      }
      folder.parentId = newParentId;
    }
    folder.version += 1;
    folder.updatedBy = req.user!.id;
    folder.updatedByName = req.user!.name;
    folder.updatedAt = new Date().toISOString();
    recordActivity(
      store,
      req.user!,
      'update',
      'folder',
      folder.id,
      folder.name,
      `عدّل ${req.user!.name} المجلد: ${folder.name}`,
      `${req.user!.name} updated folder: ${folder.name}`
    );
    await saveStore();
    emitWorkspaceChange('folder', 'update', req.user!.id, folder.id);
    res.json(folder);
  });

  app.delete('/api/folders/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const folder = store.folders.find((f) => f.id === req.params.id);
    if (!folder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, folder.createdBy)) {
      res.status(403).json({ error: 'Only the owner or creator can delete this folder' });
      return;
    }
    const ids = collectDescendantIds(store.folders, folder.id);
    store.folders = store.folders.filter((f) => !ids.has(f.id));
    store.files.forEach((file) => {
      if (file.folderId && ids.has(file.folderId)) file.folderId = null;
    });
    recordActivity(
      store,
      req.user!,
      'delete',
      'folder',
      folder.id,
      folder.name,
      `حذف ${req.user!.name} المجلد: ${folder.name} (بقيت الملفات محفوظة بدون مجلد)`,
      `${req.user!.name} deleted folder: ${folder.name} (files preserved unfiled)`
    );
    await saveStore();
    emitWorkspaceChange('folder', 'delete', req.user!.id, folder.id);
    res.json({ ok: true });
  });

  // --- PROJECT FILES ---
  app.post('/api/files/upload', requireEditor, (req: AuthedRequest, res) => {
    uploadFiles.array('files', 10)(req, res, async (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : 'File upload failed';
        const code = (err as { code?: string })?.code;
        if (code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'File exceeds upload size limit', code: 'LIMIT_FILE_SIZE' });
          return;
        }
        res.status(400).json({
          error:
            msg === 'UNSUPPORTED_FILE_TYPE'
              ? 'File type is not permitted'
              : msg,
          code: msg === 'UNSUPPORTED_FILE_TYPE' ? 'UNSUPPORTED_FILE_TYPE' : code,
        });
        return;
      }
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ error: 'No files received' });
        return;
      }

      const store = loadStore();
      const folderId = asNullableId(req.body?.folderId);
      const category = asString(req.body?.category, 60) || 'reference';
      const description = asString(req.body?.description, 600);
      const now = new Date().toISOString();

      const created: StoredFile[] = [];
      for (const f of files) {
        const id = crypto.randomUUID();
        const originalName = sanitizeOriginalFilename(f.originalname);
        const entry: StoredFile = {
          id,
          folderId: folderId && store.folders.some((fd) => fd.id === folderId) ? folderId : null,
          name: originalName,
          originalName,
          storedName: f.filename,
          mimeType: f.mimetype || 'application/octet-stream',
          size: f.size,
          description,
          category,
          url: `/api/files/${id}/download`,
          version: 1,
          createdBy: req.user!.id,
          createdByName: req.user!.name,
          createdAt: now,
          updatedBy: req.user!.id,
          updatedByName: req.user!.name,
          updatedAt: now,
        };
        store.files.push(entry);
        created.push(entry);
      }

      recordActivity(
        store,
        req.user!,
        'upload',
        'file',
        created[0].id,
        created[0].name,
        `رفع ${req.user!.name} عدد ${created.length} ${created.length === 1 ? 'ملف' : 'ملفات'}`,
        `${req.user!.name} uploaded ${created.length} file${created.length === 1 ? '' : 's'}`
      );
      await saveStore();
      emitWorkspaceChange('file', 'create', req.user!.id);
      res.status(201).json(created.map(toPublicFile));
    });
  });

  app.patch('/api/files/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const file = store.files.find((f) => f.id === req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    if (checkVersionConflict(res, file, req.body?.expectedVersion)) return;

    if (req.body?.name !== undefined) file.name = asString(req.body.name, 140) || file.name;
    if (req.body?.description !== undefined) file.description = asString(req.body.description, 600);
    if (req.body?.category !== undefined) file.category = asString(req.body.category, 60) || file.category;
    if (req.body?.folderId !== undefined) {
      const fId = asNullableId(req.body.folderId);
      if (fId && !store.folders.some((fd) => fd.id === fId)) {
        res.status(400).json({ error: 'Target folder not found' });
        return;
      }
      file.folderId = fId;
    }
    file.version += 1;
    file.updatedBy = req.user!.id;
    file.updatedByName = req.user!.name;
    file.updatedAt = new Date().toISOString();

    recordActivity(
      store,
      req.user!,
      'update',
      'file',
      file.id,
      file.name,
      `عدّل ${req.user!.name} بيانات الملف: ${file.name}`,
      `${req.user!.name} updated file: ${file.name}`
    );

    await saveStore();
    emitWorkspaceChange('file', 'update', req.user!.id, file.id);
    res.json(toPublicFile(file));
  });

  app.delete('/api/files/:id', requireEditor, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const file = store.files.find((f) => f.id === req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    if (!canDeleteRecord(req.user!, file.createdBy)) {
      res.status(403).json({ error: 'Only the owner or uploader can delete this file' });
      return;
    }
    removeUploadedFileSafe(file.storedName);
    store.files = store.files.filter((f) => f.id !== file.id);
    recordActivity(
      store,
      req.user!,
      'delete',
      'file',
      file.id,
      file.name,
      `حذف ${req.user!.name} الملف: ${file.name}`,
      `${req.user!.name} deleted file: ${file.name}`
    );
    await saveStore();
    emitWorkspaceChange('file', 'delete', req.user!.id, file.id);
    res.json({ ok: true });
  });

  // Frontend mounting
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Global error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    console.error('Server error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  const server = http.createServer(app);

  // Authenticated WebSocket server on /ws
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (socket, req) => {
    if (!verifyWebSocketOrigin(req)) {
      socket.close(4003, 'Invalid origin');
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    const user = getUserFromSessionToken(token);
    if (!user || !token) {
      socket.close(4001, 'Unauthorized');
      return;
    }

    const client: WSClient = {
      socket,
      userId: user.id,
      role: user.role,
      tokenHash: hashSessionToken(token),
    };
    wsClients.add(client);
    broadcastPresence();

    socket.on('close', () => {
      wsClients.delete(client);
      broadcastPresence();
    });

    socket.on('error', () => {
      wsClients.delete(client);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`JAMAATNA SHOOT ROOM server listening on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
