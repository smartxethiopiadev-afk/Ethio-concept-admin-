// Bearer token kept strictly in JS memory (never written to localStorage/sessionStorage)
let authToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setOnUnauthorized(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  if (res.status === 401 && authToken) {
    authToken = null;
    if (onUnauthorizedCallback) onUnauthorizedCallback();
    throw new Error('Session expired. Please sign in again.');
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json()
    : null;

  if (!res.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data as T;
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

  const headers: Record<string, string> = {};
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch(`/api/receipt-image?${search.toString()}`, {
    headers,
    signal,
  });

  if (res.status === 401) {
    authToken = null;
    if (onUnauthorizedCallback) onUnauthorizedCallback();
    throw new Error('Session expired.');
  }

  if (!res.ok) {
    let errMsg = 'Unable to load receipt image.';
    try {
      const json = (await res.json()) as {error?: string};
      if (json.error) errMsg = json.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
