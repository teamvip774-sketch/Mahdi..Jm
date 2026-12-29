import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';
import { DATA_DIR } from './store.ts';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const RATE_LIMIT_FILE = path.resolve(DATA_DIR, 'rate-limits.json');
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 25;
const MAX_KEYS = 2000;

let loaded = false;
let entries = new Map<string, RateLimitEntry>();

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  if (!fs.existsSync(RATE_LIMIT_FILE)) return;
  try {
    const raw = fs.readFileSync(RATE_LIMIT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, RateLimitEntry>;
    const now = Date.now();
    for (const [key, val] of Object.entries(parsed)) {
      if (
        val &&
        typeof val.count === 'number' &&
        typeof val.resetAt === 'number' &&
        val.resetAt > now
      ) {
        entries.set(key, { count: Math.max(0, Math.floor(val.count)), resetAt: val.resetAt });
      }
    }
  } catch {
    entries = new Map();
  }
}

function pruneExpired(now: number): void {
  for (const [k, v] of entries) {
    if (v.resetAt <= now) {
      entries.delete(k);
    }
  }
  if (entries.size > MAX_KEYS) {
    const sorted = [...entries.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
    for (const [k] of sorted.slice(0, entries.size - MAX_KEYS)) {
      entries.delete(k);
    }
  }
}

function persistSync(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
    const obj: Record<string, RateLimitEntry> = {};
    for (const [k, v] of entries) {
      obj[k] = v;
    }
    const tmp = path.resolve(DATA_DIR, `rate-limits.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(obj), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, RATE_LIMIT_FILE);
  } catch {
    // non-fatal; still enforced in memory
  }
}

export function checkAuthRateLimitPersistent(req: Request): { allowed: boolean; retryAfterSec: number } {
  ensureLoaded();
  const now = Date.now();
  pruneExpired(now);

  const ip = (req.ip || req.socket.remoteAddress || 'unknown').toString().slice(0, 128);
  const rec = entries.get(ip);

  if (!rec || rec.resetAt <= now) {
    entries.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    persistSync();
    return { allowed: true, retryAfterSec: 0 };
  }

  rec.count += 1;
  persistSync();

  if (rec.count > MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(1, Math.ceil((rec.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  return { allowed: true, retryAfterSec: 0 };
}
