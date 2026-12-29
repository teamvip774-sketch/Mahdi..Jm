import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { loadStore, pruneExpiredSessions, toPublicUser, type StoredUser } from './store.ts';
import type { PublicUser } from '../src/types.ts';

export const SESSION_COOKIE_NAME = 'jamaatna_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSessionToken(): { rawToken: string; tokenHash: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  return { rawToken, tokenHash, expiresAt };
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.get('x-forwarded-proto');
  if (proto && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return false;
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const https = isHttpsRequest(req);
  // Emit HttpOnly; SameSite=None; Secure; Partitioned on HTTPS (including embedded iframe)
  // and omit Secure/SameSite=None only on plain HTTP localhost so local dev also works.
  const parts = [`${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`, 'Path=/', 'HttpOnly', `Max-Age=${maxAgeSec}`];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function getTokenFromRequest(req: Request): string | null {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  const parsed = parseCookieHeader(req.headers.cookie);
  if (parsed[SESSION_COOKIE_NAME]) {
    return parsed[SESSION_COOKIE_NAME];
  }
  return null;
}

export function getUserFromSessionToken(rawToken: string | null | undefined): StoredUser | null {
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    return null;
  }
  const store = loadStore();
  pruneExpiredSessions(store);
  const tokenHash = hashSessionToken(rawToken);
  const session = store.sessions.find((s) => s.tokenHash === tokenHash);
  if (!session) return null;
  const user = store.users.find((u) => u.id === session.userId);
  return user ?? null;
}

export function getAuthenticatedUser(req: Request): PublicUser | null {
  const rawToken = getTokenFromRequest(req);
  const user = getUserFromSessionToken(rawToken);
  return user ? toPublicUser(user) : null;
}

export function verifyCsrfHeaderOrOrigin(req: Request): boolean {
  // Custom header blocks cross-site simple form/fetch requests without CORS preflight
  if (req.get('x-requested-with') === 'JAMAATNA') {
    return true;
  }
  const origin = req.get('origin');
  const host = req.get('x-forwarded-host') || req.get('host');
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    const expectedHost = host.split(',')[0].trim().toLowerCase();
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

export function hashInviteToken(token: string): string {
  return crypto.createHash('sha256').update(`jamaatna_invite:${token.trim()}`).digest('hex');
}

export function safeEqualHash(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createPersonalInviteToken(): {
  rawToken: string;
  tokenHash: string;
  tokenHint: string;
} {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashInviteToken(rawToken);
  const tokenHint = `${rawToken.slice(0, 4)}…${rawToken.slice(-4)}`;
  return { rawToken, tokenHash, tokenHint };
}

export function maskEmailOrHandle(value: string): string {
  const clean = value.trim();
  if (!clean) return '';
  const atIdx = clean.indexOf('@');
  if (atIdx > 0) {
    const local = clean.slice(0, atIdx);
    const domain = clean.slice(atIdx);
    const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
    return `${visible}***${domain}`;
  }
  const visible = clean.length <= 2 ? clean.slice(0, 1) : clean.slice(0, 2);
  return `${visible}***`;
}

export function generateInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += alphabet[bytes[i] % alphabet.length];
    if (i === 3) code += '-';
  }
  return code;
}
