// src/config.ts
// Shared constants + navigation types, with automatic Dev vs Production HTTPS/WSS switching (NFR-03).

const LIVE_API_BASE = 'https://falsespeech.putrahomelab.com';
const LIVE_WS_BASE = 'wss://falsespeech.putrahomelab.com';

const DEV_API_BASE = LIVE_API_BASE;
const DEV_WS_BASE = LIVE_WS_BASE;
const DEV_WEB_URL = 'http://10.0.2.2:5173';

// Production endpoints (TLS 1.2+ HTTPS & WSS per NFR-03.1 & NFR-03.2)
const PROD_API_BASE = LIVE_API_BASE;
const PROD_WS_BASE = LIVE_WS_BASE;
const PROD_WEB_URL = 'https://false-speech.vercel.app';

const IS_DEV = typeof __DEV__ !== 'undefined' ? __DEV__ : true;

export const API_BASE_URL = IS_DEV ? DEV_API_BASE : PROD_API_BASE;
export const WS_BASE_URL = IS_DEV ? DEV_WS_BASE : PROD_WS_BASE;
export const WEB_APP_URL = IS_DEV ? DEV_WEB_URL : PROD_WEB_URL;

export const STORAGE_KEYS = {
  accessToken: 'access_token',
  savedCredentials: '@false_speech/saved_credentials',
} as const;

export type RootStackParamList = {
  Login: undefined;
  Dashboard: undefined;
};
