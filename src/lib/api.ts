import type {AdminSessionUser} from '../types/admin';
import {
  clearMemoryCacheOnly,
  clearOfflineApiCache,
  clearPersistedSession,
  flushEncryptedCacheNow,
  getCachedReceiptBlob,
  getCachedResponse,
  loadPersistedSession,
  notifyCacheServed,
  saveCachedReceiptResponse,
  saveCachedResponse,
  shouldCacheGetUrl,
} from './offlineCache';
import {lockOfflineVaultInMemory} from './offlineCrypto';

// Bearer token kept strictly in JS/React memory (never stored in localStorage
// or sessionStorage). Cleared immediately on Sign Out, refresh, or 401 Unauthorized.
let authToken: string | null = null;
let offlineReadOnly = false;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
  if (token) offlineReadOnly = false;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setOfflineReadOnly(enabled: boolean): void {
  offlineReadOnly = enabled;
  if (enabled) authToken = null;
}

export function isOfflineReadOnly(): boolean {
  return offlineReadOnly;
}

export function setOnUnauthorized(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

export function restoreAuthTokenFromCache(): AdminSessionUser | null {
  // Always clear any legacy persisted session key; never restore tokens from local storage.
  loadPersistedSession();
  return null;
}

// Fast in-memory GET deduplication and short TTL cache for instant tab switching.
// Cleared on sign-out, lock, 401, or any mutating request.
const FAST_CACHE_TTL_MS = 60_000;
const fastGetCache = new Map<string, {data: unknown; savedAt: number}>();
const inFlightGetRequests = new Map<string, Promise<unknown>>();

export function invalidateFastGetCache(prefix?: string): void {
  if (!prefix) {
    fastGetCache.clear();
    return;
  }
  for (const key of Array.from(fastGetCache.keys())) {
    if (key.startsWith(prefix)) fastGetCache.delete(key);
  }
}

export function lockOfflineSession(): void {
  offlineReadOnly = false;
  authToken = null;
  fastGetCache.clear();
  inFlightGetRequests.clear();
  lockOfflineVaultInMemory();
  clearMemoryCacheOnly();
}

export async function clearSessionAndOfflineData(): Promise<void> {
  authToken = null;
  offlineReadOnly = false;
  fastGetCache.clear();
  inFlightGetRequests.clear();
  clearPersistedSession();
  await clearOfflineApiCache();
}

function isNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  return err instanceof TypeError;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isCacheableGet = method === 'GET' && shouldCacheGetUrl(url);

  // Strict Read-Only Offline Mode: serve decrypted in-memory cache and block mutations
  if (offlineReadOnly && method !== 'GET') {
    throw new Error('Read-Only Offline Mode — Sign in online to make changes.');
  }

  if (offlineReadOnly && isCacheableGet) {
    const cached = getCachedResponse<T>(url);
    if (cached) {
      notifyCacheServed(url, cached.cachedAt);
      return cached.data;
    }
    throw new Error('Offline Mode — No encrypted snapshot saved for this view yet.');
  }

  // Immediately serve cached snapshot when browser reports offline
  if (
    isCacheableGet &&
    typeof navigator !== 'undefined' &&
    navigator.onLine === false
  ) {
    const cached = getCachedResponse<T>(url);
    if (cached) {
      notifyCacheServed(url, cached.cachedAt);
      return cached.data;
    }
    throw new Error('Offline Mode — No cached data saved for this section yet.');
  }

  if (
    method !== 'GET' &&
    typeof navigator !== 'undefined' &&
    navigator.onLine === false
  ) {
    throw new Error("You're offline. Reconnect to save changes.");
  }

  const bypassFastCache =
    method !== 'GET' ||
    url.includes('refresh=true') ||
    url.startsWith('/api/auth/') ||
    url.startsWith('/api/invites') ||
    url.startsWith('/api/telegram/');

  // Instant in-memory serve for repeated GETs while switching tabs
  if (method === 'GET' && !bypassFastCache) {
    const memEntry = fastGetCache.get(url);
    if (memEntry && Date.now() - memEntry.savedAt < FAST_CACHE_TTL_MS) {
      return memEntry.data as T;
    }
    const existing = inFlightGetRequests.get(url);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const execute = async (): Promise<T> => {
    const headers = new Headers(options.headers);
    if (!headers.has('Content-Type') && options.body) {
      headers.set('Content-Type', 'application/json');
    }
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }

    let res: Response;
    try {
      res = await fetch(url, {
        ...options,
        headers,
      });
    } catch (err) {
      if (isCacheableGet && isNetworkFailure(err)) {
        const cached = getCachedResponse<T>(url);
        if (cached) {
          notifyCacheServed(url, cached.cachedAt);
          return cached.data;
        }
        throw new Error(
          'Offline Mode — Could not reach server and no cached snapshot is available yet.'
        );
      }
      if (isNetworkFailure(err)) {
        throw new Error('Network unavailable. Check your connection and try again.');
      }
      throw err;
    }

    if (res.status === 401 && authToken) {
      await clearSessionAndOfflineData();
      if (onUnauthorizedCallback) onUnauthorizedCallback();
      throw new Error('Session expired. Please sign in again.');
    }

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await res.json()
      : null;

    if (!res.ok) {
      // On flaky gateways (502/503/504), gracefully show last cached GET data if available
      if (isCacheableGet && (res.status === 502 || res.status === 503 || res.status === 504)) {
        const cached = getCachedResponse<T>(url);
        if (cached) {
          notifyCacheServed(url, cached.cachedAt);
          return cached.data;
        }
      }
      const message =
        (data && typeof data.error === 'string' && data.error) ||
        `Request failed (${res.status})`;
      throw new Error(message);
    }

    if (method !== 'GET') {
      // Clear fast memory cache on mutations so subsequent views stay fresh
      fastGetCache.clear();
    } else if (data !== null) {
      if (!url.startsWith('/api/auth/') && !url.startsWith('/api/invites')) {
        fastGetCache.set(url, {data, savedAt: Date.now()});
        if (fastGetCache.size > 60) {
          const oldestKey = fastGetCache.keys().next().value;
          if (oldestKey) fastGetCache.delete(oldestKey);
        }
      }
      if (isCacheableGet) {
        saveCachedResponse(url, data);
      }
    }

    return data as T;
  };

  if (method === 'GET' && !bypassFastCache) {
    const p = execute().finally(() => {
      inFlightGetRequests.delete(url);
    });
    inFlightGetRequests.set(url, p);
    return p;
  }

  return execute();
}

export async function fetchProtectedReceiptBlobUrl(
  params: {telegramFileId?: string | null; legacyUrl?: string | null},
  signal?: AbortSignal
): Promise<string> {
  const search = new URLSearchParams();
  if (params.telegramFileId) {
    search.set('telegram_file_id', params.telegramFileId);
  } else if (params.legacyUrl) {
    search.set('url', params.legacyUrl);
  } else {
    throw new Error('No receipt image reference found.');
  }

  const url = `/api/receipt-image?${search.toString()}`;
  const cacheKey = new URL(url, window.location.origin).toString();

  // Serve cached receipt image instantly when offline
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const cachedBlob = await getCachedReceiptBlob(cacheKey);
    if (cachedBlob) {
      return URL.createObjectURL(cachedBlob);
    }
    throw new Error('Offline Mode — This receipt image was not cached yet.');
  }

  const headers: Record<string, string> = {};
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  let res: Response;
  try {
    res = await fetch(url, {headers, signal});
  } catch (err) {
    if (isNetworkFailure(err)) {
      const cachedBlob = await getCachedReceiptBlob(cacheKey);
      if (cachedBlob) {
        return URL.createObjectURL(cachedBlob);
      }
      throw new Error('Offline Mode — Receipt image unavailable without internet.');
    }
    throw err;
  }

  if (res.status === 401) {
    await clearSessionAndOfflineData();
    if (onUnauthorizedCallback) onUnauthorizedCallback();
    throw new Error('Session expired.');
  }

  if (!res.ok) {
    const cachedBlob = await getCachedReceiptBlob(cacheKey);
    if (cachedBlob && (res.status === 502 || res.status === 503 || res.status === 504)) {
      return URL.createObjectURL(cachedBlob);
    }
    let errMsg = 'Unable to load receipt image.';
    try {
      const json = (await res.json()) as {error?: string};
      if (json.error) errMsg = json.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(errMsg);
  }

  await saveCachedReceiptResponse(cacheKey, res);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

/**
 * Quietly caches core read-only admin views while online so opening the PWA
 * offline immediately shows up-to-date past data across tabs.
 */
let lastPrefetchAt = 0;
export async function prefetchAdminData(
  user: AdminSessionUser,
  force = false
): Promise<number> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  if (!authToken) return 0;
  if (!force && Date.now() - lastPrefetchAt < 60 * 1000) return 0;
  lastPrefetchAt = Date.now();

  const can = (tab: string) =>
    user.role === 'super_admin' || user.assignedModules.includes(tab as never);

  const urls: string[] = [];
  if (can('overview')) urls.push('/api/stats');
  if (can('payments')) urls.push('/api/payments?status=pending');
  if (can('analytics')) urls.push('/api/analytics');
  if (can('contents')) urls.push('/api/contents?grade=all&content_type=all');
  if (can('students')) urls.push('/api/students');
  if (can('leaderboard')) urls.push('/api/leaderboard');
  if (can('feedback')) urls.push('/api/feedback?status=all');
  if (user.role === 'super_admin') urls.push('/api/team');

  // Stagger lightweight prefetches (2 at a time) so the UI never freezes after login
  let succeeded = 0;
  for (let i = 0; i < urls.length; i += 2) {
    if (!authToken) break;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
    const batch = urls.slice(i, i + 2);
    await Promise.allSettled(
      batch.map(async (u) => {
        try {
          await apiRequest(u);
          succeeded += 1;
        } catch {
          // Ignore individual endpoint errors during background prefetch
        }
      })
    );
    if (i + 2 < urls.length) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (succeeded > 0) {
    await flushEncryptedCacheNow();
  }
  return succeeded;
}
