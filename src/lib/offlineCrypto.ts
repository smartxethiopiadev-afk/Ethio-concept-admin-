import type {AdminSessionUser} from '../types/admin';

const VAULT_META_KEY = 'ethio_offline_vault_meta_v1';
const ENC_CACHE_KEY = 'ethio_offline_api_enc_v1';
const ATTEMPTS_KEY = 'ethio_offline_attempts_v1';
const LEGACY_PLAIN_CACHE_KEY = 'ethio_offline_api_v1';
const RECEIPT_CACHE_NAME = 'ethio-receipts-v1';

const PBKDF2_ITERATIONS = 120_000;
export const MAX_OFFLINE_ATTEMPTS = 5;
export const OFFLINE_IDLE_LOCK_MS = 20 * 60 * 1000; // 20 minutes

export interface OfflineVaultMeta {
  v: 1;
  salt: string; // base64 16 bytes
  iv: string; // base64 12 bytes
  verifierCt: string; // base64 AES-GCM ciphertext of verifier payload
  user: AdminSessionUser; // non-sensitive profile display info for lock screen header
  createdAt: number;
  updatedAt: number;
}

interface EncryptedBlob {
  v: 1;
  iv: string;
  ct: string;
}

interface AttemptState {
  count: number;
  lastFailedAt: number;
}

// Strictly in-memory key & plaintext verifier — NEVER serialized or persisted.
let sessionCryptoKey: CryptoKey | null = null;
let sessionVaultMeta: OfflineVaultMeta | null = null;
let onVaultLockedOrWiped: (() => void) | null = null;

function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.crypto !== 'undefined' &&
    typeof window.crypto.subtle !== 'undefined'
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKeyFromPassword(
  password: string,
  salt: Uint8Array
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    {name: 'PBKDF2'},
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    {name: 'AES-GCM', length: 256},
    false, // non-extractable: raw key bytes can never be read out
    ['encrypt', 'decrypt']
  );
}

async function encryptJson(
  key: CryptoKey,
  payload: unknown
): Promise<EncryptedBlob> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuffer = await window.crypto.subtle.encrypt(
    {name: 'AES-GCM', iv: iv as BufferSource},
    key,
    encoded
  );
  return {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

async function decryptJson<T>(key: CryptoKey, blob: EncryptedBlob): Promise<T> {
  const iv = base64ToBytes(blob.iv);
  const ct = base64ToBytes(blob.ct);
  const plainBuffer = await window.crypto.subtle.decrypt(
    {name: 'AES-GCM', iv: iv as BufferSource},
    key,
    ct as BufferSource
  );
  const text = new TextDecoder().decode(plainBuffer);
  return JSON.parse(text) as T;
}

export function setVaultKeyChangeListener(cb: (() => void) | null): void {
  onVaultLockedOrWiped = cb;
}

export function hasActiveVaultKey(): boolean {
  return sessionCryptoKey !== null;
}

export function lockOfflineVaultInMemory(): void {
  sessionCryptoKey = null;
}

export function readOfflineVaultMeta(): OfflineVaultMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(VAULT_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineVaultMeta;
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.salt !== 'string' ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.verifierCt !== 'string' ||
      !parsed.user?.id
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hasEncryptedOfflineVault(): boolean {
  return isWebCryptoAvailable() && readOfflineVaultMeta() !== null;
}

export function getOfflineFailedAttempts(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(ATTEMPTS_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as AttemptState;
    return typeof parsed?.count === 'number' && parsed.count >= 0
      ? parsed.count
      : 0;
  } catch {
    return 0;
  }
}

function setOfflineFailedAttempts(count: number): void {
  try {
    if (count <= 0) {
      localStorage.removeItem(ATTEMPTS_KEY);
    } else {
      const state: AttemptState = {count, lastFailedAt: Date.now()};
      localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Called right after a successful online password login.
 * Derives a non-extractable AES-GCM key from the password (kept strictly in memory),
 * writes an encrypted verifier blob so offline re-entry can verify the password
 * without storing the password or any hash, and removes any legacy plaintext cache.
 */
export async function initializeOfflineVault(
  password: string,
  user: AdminSessionUser
): Promise<boolean> {
  if (!isWebCryptoAvailable() || !password) return false;
  try {
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveAesKeyFromPassword(password, salt);
    const nonce = bytesToBase64(window.crypto.getRandomValues(new Uint8Array(16)));
    const encryptedVerifier = await encryptJson(key, {
      magic: 'ethio-concept-vault-v1',
      uid: user.id,
      nonce,
      ts: Date.now(),
    });

    const meta: OfflineVaultMeta = {
      v: 1,
      salt: bytesToBase64(salt),
      iv: encryptedVerifier.iv,
      verifierCt: encryptedVerifier.ct,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        assignedModules: user.assignedModules,
        workScope: user.workScope ?? null,
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    localStorage.setItem(VAULT_META_KEY, JSON.stringify(meta));
    // Ensure no legacy plaintext offline cache remains
    localStorage.removeItem(LEGACY_PLAIN_CACHE_KEY);
    setOfflineFailedAttempts(0);

    sessionCryptoKey = key;
    sessionVaultMeta = meta;
    return true;
  } catch {
    return false;
  }
}

export async function saveEncryptedCachePayload(payload: unknown): Promise<boolean> {
  if (!isWebCryptoAvailable() || !sessionCryptoKey) return false;
  try {
    const enc = await encryptJson(sessionCryptoKey, payload);
    localStorage.setItem(ENC_CACHE_KEY, JSON.stringify(enc));
    localStorage.removeItem(LEGACY_PLAIN_CACHE_KEY);
    const meta = sessionVaultMeta || readOfflineVaultMeta();
    if (meta) {
      const updated = {...meta, updatedAt: Date.now()};
      sessionVaultMeta = updated;
      localStorage.setItem(VAULT_META_KEY, JSON.stringify(updated));
    }
    return true;
  } catch {
    return false;
  }
}

export async function unlockOfflineVaultWithPassword<T>(
  password: string
): Promise<
  | {
      ok: true;
      user: AdminSessionUser;
      cacheData: T | null;
      cachedAt: number;
    }
  | {
      ok: false;
      wiped: boolean;
      attemptsRemaining: number;
      error: string;
    }
> {
  if (!isWebCryptoAvailable()) {
    return {
      ok: false,
      wiped: false,
      attemptsRemaining: MAX_OFFLINE_ATTEMPTS,
      error: 'Web Crypto is not available in this browser.',
    };
  }

  const meta = readOfflineVaultMeta();
  if (!meta) {
    return {
      ok: false,
      wiped: true,
      attemptsRemaining: 0,
      error: 'No encrypted offline vault found. Connect to the internet to sign in.',
    };
  }

  if (!password) {
    const current = getOfflineFailedAttempts();
    return {
      ok: false,
      wiped: false,
      attemptsRemaining: Math.max(0, MAX_OFFLINE_ATTEMPTS - current),
      error: 'Enter your password to unlock offline data.',
    };
  }

  try {
    const salt = base64ToBytes(meta.salt);
    const candidateKey = await deriveAesKeyFromPassword(password, salt);
    const check = await decryptJson<{magic?: string; uid?: string}>(candidateKey, {
      v: 1,
      iv: meta.iv,
      ct: meta.verifierCt,
    });

    if (check?.magic !== 'ethio-concept-vault-v1' || check?.uid !== meta.user.id) {
      throw new Error('Verifier mismatch');
    }

    // Success — reset attempts and decrypt cached API snapshot into memory
    setOfflineFailedAttempts(0);
    sessionCryptoKey = candidateKey;
    sessionVaultMeta = meta;

    let cacheData: T | null = null;
    try {
      const rawEnc = localStorage.getItem(ENC_CACHE_KEY);
      if (rawEnc) {
        const blob = JSON.parse(rawEnc) as EncryptedBlob;
        cacheData = await decryptJson<T>(candidateKey, blob);
      }
    } catch {
      cacheData = null;
    }

    return {
      ok: true,
      user: meta.user,
      cacheData,
      cachedAt: meta.updatedAt || meta.createdAt,
    };
  } catch {
    const nextCount = getOfflineFailedAttempts() + 1;
    if (nextCount >= MAX_OFFLINE_ATTEMPTS) {
      await wipeOfflineVault();
      return {
        ok: false,
        wiped: true,
        attemptsRemaining: 0,
        error:
          'Too many wrong attempts (5/5). Encrypted offline cache was wiped for security. Reconnect online to sign in.',
      };
    }
    setOfflineFailedAttempts(nextCount);
    const remaining = MAX_OFFLINE_ATTEMPTS - nextCount;
    return {
      ok: false,
      wiped: false,
      attemptsRemaining: remaining,
      error: `Incorrect password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before offline cache is wiped.`,
    };
  }
}

export async function wipeOfflineVault(): Promise<void> {
  sessionCryptoKey = null;
  sessionVaultMeta = null;
  try {
    localStorage.removeItem(VAULT_META_KEY);
    localStorage.removeItem(ENC_CACHE_KEY);
    localStorage.removeItem(ATTEMPTS_KEY);
    localStorage.removeItem(LEGACY_PLAIN_CACHE_KEY);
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
  if (onVaultLockedOrWiped) {
    onVaultLockedOrWiped();
  }
}

export function getEncryptedCacheSizeBytes(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const meta = localStorage.getItem(VAULT_META_KEY) || '';
    const enc = localStorage.getItem(ENC_CACHE_KEY) || '';
    return (meta.length + enc.length) * 2;
  } catch {
    return 0;
  }
}
