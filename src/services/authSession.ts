// src/services/authSession.ts
// Persistent mobile authentication manager:
// 1. Proactively decodes JWT exp and silently re-authenticates with stored credentials
//    so Mobile stays logged in across 24h backend JWT expirations with ZERO backend changes.
// 2. Single-flight deduplication prevents hitting backend 5/min login rate limit.
// 3. Clean automatic logout fallback if credentials are missing, password changed,
//    or account tier is no longer allowed on Android (401/403).

import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL, STORAGE_KEYS } from '../config';

const BLOCKED_TIERS: ReadonlyArray<string> = ['free', 'pro'];
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh proactively 5 min before exp
const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

interface SavedCredentials {
  identifier: string;
  password: string;
}

type LogoutListener = () => void;
const logoutListeners = new Set<LogoutListener>();
let inFlightRefresh: Promise<string | null> | null = null;
let logoutInProgress = false;

export function subscribeForceLogout(listener: LogoutListener): () => void {
  logoutListeners.add(listener);
  return () => {
    logoutListeners.delete(listener);
  };
}

export async function saveSession(
  accessToken: string,
  identifier: string,
  password: string,
): Promise<void> {
  logoutInProgress = false;
  await AsyncStorage.setItem(STORAGE_KEYS.accessToken, accessToken);
  const creds: SavedCredentials = { identifier, password };
  await AsyncStorage.setItem(
    STORAGE_KEYS.savedCredentials,
    JSON.stringify(creds),
  );
}

export async function clearStoredSession(
  clearSavedCreds = true,
): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORAGE_KEYS.accessToken);
    if (clearSavedCreds) {
      await AsyncStorage.removeItem(STORAGE_KEYS.savedCredentials);
    }
  } catch {
    // ignore storage errors
  }
}

export async function triggerForceLogout(): Promise<void> {
  if (logoutInProgress) {
    return;
  }
  logoutInProgress = true;
  await clearStoredSession(true);
  for (const listener of logoutListeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
  setTimeout(() => {
    logoutInProgress = false;
  }, 1500);
}

/** Pure Hermes-safe Base64URL -> UTF-8 string decoder for JWT payload inspection. */
function decodeBase64UrlToUtf8(input: string): string | null {
  try {
    let b64 = input.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) {
      b64 += '=';
    }
    const len = b64.length;
    let padding = 0;
    if (len >= 2 && b64[len - 1] === '=') {
      padding += 1;
      if (b64[len - 2] === '=') {
        padding += 1;
      }
    }
    const byteLength = (len * 3) / 4 - padding;
    const bytes = new Uint8Array(byteLength);
    let p = 0;
    for (let i = 0; i < len; i += 4) {
      const a = BASE64_CHARS.indexOf(b64[i]);
      const b = BASE64_CHARS.indexOf(b64[i + 1]);
      const c = BASE64_CHARS.indexOf(b64[i + 2]);
      const d = BASE64_CHARS.indexOf(b64[i + 3]);
      if (a < 0 || b < 0) {
        return null;
      }
      const triple =
        (a << 18) | (b << 12) | ((Math.max(0, c) & 63) << 6) | (Math.max(0, d) & 63);
      if (p < byteLength) bytes[p++] = (triple >> 16) & 255;
      if (p < byteLength) bytes[p++] = (triple >> 8) & 255;
      if (p < byteLength) bytes[p++] = triple & 255;
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return decodeURIComponent(escape(out));
  } catch {
    return null;
  }
}

export function decodeJwtExpMs(token: string | null): number | null {
  if (!token) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const jsonStr = decodeBase64UrlToUtf8(parts[1]);
  if (!jsonStr) {
    return null;
  }
  try {
    const payload = JSON.parse(jsonStr) as { exp?: unknown };
    if (typeof payload.exp === 'number') {
      return payload.exp * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

export function isTokenExpiringSoon(
  token: string | null,
  bufferMs = REFRESH_BUFFER_MS,
): boolean {
  if (!token) {
    return true;
  }
  const expMs = decodeJwtExpMs(token);
  if (expMs === null) {
    return false; // Let server decide if token has no exp claim
  }
  return Date.now() + bufferMs >= expMs;
}

async function performSilentRefresh(): Promise<string | null> {
  let rawCreds: string | null = null;
  try {
    rawCreds = await AsyncStorage.getItem(STORAGE_KEYS.savedCredentials);
  } catch {
    rawCreds = null;
  }

  if (!rawCreds) {
    // User logged in before persistent credentials existed -> force clean re-login once
    await triggerForceLogout();
    return null;
  }

  let creds: SavedCredentials;
  try {
    creds = JSON.parse(rawCreds) as SavedCredentials;
    if (!creds.identifier || !creds.password) {
      await triggerForceLogout();
      return null;
    }
  } catch {
    await triggerForceLogout();
    return null;
  }

  try {
    const { data } = await axios.post<{
      access_token?: string;
      user?: { tier?: string };
    }>(
      `${API_BASE_URL}/api/auth/login`,
      {
        email_or_phone: creds.identifier,
        password: creds.password,
        client_platform: 'android',
      },
      {
        timeout: 15000,
        headers: { 'X-Client-Platform': 'android' },
      },
    );

    const tier = String(data?.user?.tier ?? '')
      .trim()
      .toLowerCase();
    if (!data?.access_token || BLOCKED_TIERS.includes(tier)) {
      await triggerForceLogout();
      return null;
    }

    await AsyncStorage.setItem(STORAGE_KEYS.accessToken, data.access_token);
    return data.access_token;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      const status = error.response.status;
      // Only force logout when server explicitly rejects credentials or tier (401/403)
      if (status === 400 || status === 401 || status === 403) {
        await triggerForceLogout();
        return null;
      }
    }
    // Network offline / transient 5xx / 429: do NOT kick the user out
    return null;
  }
}

export async function refreshAccessToken(): Promise<string | null> {
  if (!inFlightRefresh) {
    inFlightRefresh = performSilentRefresh().finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh;
}

/**
 * Returns a fresh valid JWT. If the stored JWT is expired (or expiring within 5m),
 * silently re-authenticates using stored credentials before returning.
 */
export async function getValidAccessToken(): Promise<string | null> {
  let token: string | null = null;
  try {
    token = await AsyncStorage.getItem(STORAGE_KEYS.accessToken);
  } catch {
    token = null;
  }

  if (token && !isTokenExpiringSoon(token)) {
    return token;
  }

  // Try silent refresh if token is expired or missing while credentials exist
  const hasCreds = Boolean(
    await AsyncStorage.getItem(STORAGE_KEYS.savedCredentials).catch(() => null),
  );
  if (hasCreds) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      return refreshed;
    }
    // If offline and we still have an old token, return null only if completely expired
    return token && !isTokenExpiringSoon(token, 0) ? token : null;
  }

  // Token exists without saved credentials and is already expired -> clean logout
  if (token && isTokenExpiringSoon(token, 0)) {
    await triggerForceLogout();
    return null;
  }

  return token;
}
