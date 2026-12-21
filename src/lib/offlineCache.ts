import type {AdminSessionUser, AuthStatus} from '../types/admin';

const API_CACHE_KEY = 'ethio_offline_api_v1';
const AUTH_STATUS_CACHE_KEY = 'ethio_offline_auth_status_v1';
const SESSION_CACHE_KEY = 'ethio_offline_session_v1';
const RECEIPT_CACHE_NAME = 'ethio-receipts-v1';
const MAX_CACHE_ENTRIES = 50;

// Keys matching this pattern are ALWAYS stripped before anything touches localStorage.
// Passwords, password hashes, salts, secrets, invite links, and raw session tokens
// are strictly forbidden in offline cache.
const SENSITIVE_KEY_RE =
  /(^|_)(password|passcode|pwd|salt|secret|token_hash|session_token|active_session_token|invite_link|raw_token|api_key|private_key|credential|authorization)(_|$)|password|passcode|passwordHash|passwordSalt|sessionToken|inviteLink|rawToken/i;

export interface CachedEntry<T = unknown> {
  data: T;
  cachedAt: number;
}

export interface PersistedSession {
  token: string;
  user: AdminSessionUser;
  expiresAt: number;
}

type CacheMap = Record<string, CachedEntry>;

export function stripSensitiveFields<T>(input: T, depth = 0): T {
  if (depth > 8 || input === null || input === undefined) return input;
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.map((item) => stripSensitiveFields(item, depth + 1)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(key)) continue;
    out[key] = stripSensitiveFields(value, depth + 1);
  }
  return out as T;
}

function readCacheMap(): CacheMap {
  try {
    const raw = localStorage.getItem(API_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as CacheMap) : {};
  } catch {
    return {};
  }
}

function writeCacheMap(map: CacheMap): void {
  const entries = Object.entries(map);
  if (entries.length > MAX_CACHE_ENTRIES) {
    entries.sort((a, b) => (b[1]?.cachedAt || 0) - (a[1]?.cachedAt || 0));
    map = Object.fromEntries(entries.slice(0, MAX_CACHE_ENTRIES));
  }

  try {
    localStorage.setItem(API_CACHE_KEY, JSON.stringify(map));
  } catch {
    // QuotaExceededError fallback: keep the newest half of entries
    const sorted = Object.entries(map).sort(
      (a, b) => (b[1]?.cachedAt || 0) - (a[1]?.cachedAt || 0)
    );
    const trimmed = Object.fromEntries(
      sorted.slice(0, Math.max(5, Math.floor(sorted.length / 2)))
    );
    try {
      localStorage.setItem(API_CACHE_KEY, JSON.stringify(trimmed));
    } catch {
      // Storage full or disabled; silently skip
    }
  }
}

export function shouldCacheGetUrl(url: string): boolean {
  if (!url.startsWith('/api/')) return false;
  // Never cache authentication endpoints, invite tokens, password forms, or receipt blobs in localStorage
  if (
    url.startsWith('/api/auth/') ||
    url.startsWith('/api/invites') ||
    url.startsWith('/api/team/test-email') ||
    url.startsWith('/api/receipt-image')
  ) {
    return false;
  }
  return true;
}

export function saveCachedResponse<T>(url: string, data: T): number {
  const cachedAt = Date.now();
  if (typeof window === 'undefined' || !shouldCacheGetUrl(url)) return cachedAt;
  const sanitized = stripSensitiveFields(data);
  const map = readCacheMap();
  map[url] = {data: sanitized, cachedAt};
  writeCacheMap(map);
  window.dispatchEvent(
    new CustomEvent('ethio-cache-updated', {detail: {url, cachedAt}})
  );
  return cachedAt;
}

export function getCachedResponse<T>(url: string): CachedEntry<T> | null {
  if (typeof window === 'undefined' || !shouldCacheGetUrl(url)) return null;
  const map = readCacheMap();
  const entry = map[url];
  if (!entry || entry.data === undefined) return null;
  return {
    data: stripSensitiveFields(entry.data) as T,
    cachedAt: entry.cachedAt,
  };
}

export function notifyCacheServed(url: string, cachedAt: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('ethio-cache-served', {detail: {url, cachedAt}})
  );
}

export function getOfflineCacheSummary(): {
  entryCount: number;
  lastUpdatedAt: number | null;
  approxBytes: number;
} {
  if (typeof window === 'undefined') {
    return {entryCount: 0, lastUpdatedAt: null, approxBytes: 0};
  }
  try {
    const raw = localStorage.getItem(API_CACHE_KEY) || '';
    const map = raw ? (JSON.parse(raw) as CacheMap) : {};
    const values = Object.values(map);
    let lastUpdatedAt: number | null = null;
    for (const v of values) {
      if (typeof v?.cachedAt === 'number') {
        if (lastUpdatedAt === null || v.cachedAt > lastUpdatedAt) {
          lastUpdatedAt = v.cachedAt;
        }
      }
    }
    return {
      entryCount: values.length,
      lastUpdatedAt,
      approxBytes: raw.length * 2,
    };
  } catch {
    return {entryCount: 0, lastUpdatedAt: null, approxBytes: 0};
  }
}

export async function clearOfflineApiCache(): Promise<void> {
  try {
    localStorage.removeItem(API_CACHE_KEY);
    localStorage.removeItem(AUTH_STATUS_CACHE_KEY);
  } catch {
    // ignore
  }
  try {
    if (typeof caches !== 'undefined') {
      await caches.delete(RECEIPT_CACHE_NAME);
    }
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ethio-cache-cleared'));
  }
}

export function saveCachedAuthStatus(status: AuthStatus): void {
  try {
    localStorage.setItem(
      AUTH_STATUS_CACHE_KEY,
      JSON.stringify({data: stripSensitiveFields(status), cachedAt: Date.now()})
    );
  } catch {
    // ignore
  }
}

export function loadCachedAuthStatus(): AuthStatus | null {
  try {
    const raw = localStorage.getItem(AUTH_STATUS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedEntry<AuthStatus>;
    return parsed?.data || null;
  } catch {
    return null;
  }
}

export function savePersistedSession(session: PersistedSession): void {
  try {
    // Store ONLY the signed, expiring JWT Bearer token + sanitized profile display fields.
    // Passwords, hashes, and secrets are NEVER persisted.
    const safeUser: AdminSessionUser = {
      id: session.user.id,
      email: session.user.email,
      fullName: session.user.fullName,
      role: session.user.role,
      assignedModules: session.user.assignedModules,
      workScope: session.user.workScope || null,
    };
    const payload: PersistedSession = {
      token: session.token,
      user: safeUser,
      expiresAt: session.expiresAt,
    };
    localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

export function loadPersistedSession(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSession;
    if (
      !parsed ||
      typeof parsed.token !== 'string' ||
      !parsed.token ||
      !parsed.user ||
      typeof parsed.expiresAt !== 'number'
    ) {
      return null;
    }
    if (parsed.expiresAt <= Date.now()) {
      localStorage.removeItem(SESSION_CACHE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPersistedSession(): void {
  try {
    localStorage.removeItem(SESSION_CACHE_KEY);
  } catch {
    // ignore
  }
}

export async function saveCachedReceiptResponse(
  cacheKey: string,
  response: Response
): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(RECEIPT_CACHE_NAME);
    await cache.put(cacheKey, response.clone());
  } catch {
    // ignore cache storage errors
  }
}

export async function getCachedReceiptBlob(cacheKey: string): Promise<Blob | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const cache = await caches.open(RECEIPT_CACHE_NAME);
    const match = await cache.match(cacheKey);
    if (!match) return null;
    return await match.blob();
  } catch {
    return null;
  }
}

export function formatRelativeCacheTime(timestamp: number | null): string {
  if (!timestamp) return 'never';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'yesterday';
  return `${diffDays}d ago`;
}

export function formatCacheSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
