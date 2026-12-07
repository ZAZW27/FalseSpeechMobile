// src/services/audioBridge.ts
// JS/TS bridge to our native Kotlin FalseSpeechAudioModule + Foreground Service + QuickCaptureActivity.

import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

export interface AudioVolumeEvent {
  volume: number; // 0..100
}

export interface AudioChunkEvent {
  base64Wav: string;
  isSilent: boolean;
  avgVolume: number;
}

export type AudioCaptureMode = 'system' | 'mic';

export interface NativeAudioState {
  isRecording: boolean;
  isServiceListening: boolean;
  chunkSeconds: number;
  captureMode: AudioCaptureMode;
}

export interface PickedAudioFile {
  uri: string;
  name: string;
  size: number;
}

export interface DecodedAudioChunk {
  path: string;
  index: number;
  startS: number;
  endS: number;
}

export interface DecodedAudioResult {
  durationSeconds: number;
  chunks: DecodedAudioChunk[];
}

interface FalseSpeechAudioNative {
  startRecording(seconds: number, mode: AudioCaptureMode): Promise<boolean>;
  startQuickCapture(
    seconds: number,
    defaultMode: AudioCaptureMode,
  ): Promise<{ mode: AudioCaptureMode }>;
  stopRecording(): Promise<boolean>;
  getNativeState(): Promise<NativeAudioState>;
  consumePendingBannerStart(): Promise<{ mode: AudioCaptureMode } | null>;
  setChunkSeconds(seconds: number): void;
  updateNotification(title: string, body: string, chunkSec: number): void;
  dismissNotification(): void;
  showAiAlertBanner(title: string, body: string): void;
  pickAudioFile(): Promise<PickedAudioFile>;
  decodeAndChunkAudio(
    uriString: string,
    chunkSeconds: number,
  ): Promise<DecodedAudioResult>;
  cleanupRecordedChunks(): void;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const nativeModule = (NativeModules.FalseSpeechAudio ??
  null) as FalseSpeechAudioNative | null;

const emitter =
  Platform.OS === 'android' && nativeModule
    ? new NativeEventEmitter(nativeModule as never)
    : null;

export const hasNativeAudio = (): boolean =>
  Platform.OS === 'android' && nativeModule !== null;

export async function startNativeRecording(
  seconds: number,
  mode: AudioCaptureMode = 'system',
): Promise<boolean> {
  if (!nativeModule) {
    return false;
  }
  return nativeModule.startRecording(seconds, mode);
}

export async function startNativeQuickCapture(
  seconds: number,
  defaultMode: AudioCaptureMode = 'system',
): Promise<{ mode: AudioCaptureMode }> {
  if (!nativeModule) {
    return { mode: defaultMode };
  }
  return nativeModule.startQuickCapture(seconds, defaultMode);
}

export async function stopNativeRecording(): Promise<boolean> {
  if (!nativeModule) {
    return false;
  }
  return nativeModule.stopRecording();
}

export async function getNativeAudioState(): Promise<NativeAudioState | null> {
  if (!nativeModule?.getNativeState) {
    return null;
  }
  try {
    return await nativeModule.getNativeState();
  } catch {
    return null;
  }
}

export async function consumePendingBannerStart(): Promise<{
  mode: AudioCaptureMode;
} | null> {
  if (!nativeModule?.consumePendingBannerStart) {
    return null;
  }
  try {
    return await nativeModule.consumePendingBannerStart();
  } catch {
    return null;
  }
}

export function setNativeChunkSeconds(seconds: number): void {
  nativeModule?.setChunkSeconds(seconds);
}

export function updateLiveNotification(
  title: string,
  body: string,
  chunkSec: number = 10,
): void {
  nativeModule?.updateNotification(title, body, chunkSec);
}

export function dismissLiveNotification(): void {
  nativeModule?.dismissNotification?.();
}

export function showAiAlertBanner(title: string, body: string): void {
  nativeModule?.showAiAlertBanner(title, body);
}

export async function pickAudioFile(): Promise<PickedAudioFile> {
  if (!nativeModule) {
    throw new Error('Native audio module unavailable.');
  }
  return nativeModule.pickAudioFile();
}

export async function decodeAndChunkAudio(
  uriString: string,
  chunkSeconds: number,
): Promise<DecodedAudioResult> {
  if (!nativeModule) {
    throw new Error('Native audio module unavailable.');
  }
  return nativeModule.decodeAndChunkAudio(uriString, chunkSeconds);
}

export function cleanupRecordedChunks(): void {
  nativeModule?.cleanupRecordedChunks();
}

export function subscribeAudioVolume(
  listener: (event: AudioVolumeEvent) => void,
): () => void {
  if (!emitter) {
    return () => {};
  }
  const sub = emitter.addListener('FalseSpeechAudioVolume', (raw: unknown) =>
    listener(raw as AudioVolumeEvent),
  );
  return () => sub.remove();
}

export function subscribeAudioChunk(
  listener: (event: AudioChunkEvent) => void,
): () => void {
  if (!emitter) {
    return () => {};
  }
  const sub = emitter.addListener('FalseSpeechAudioChunk', (raw: unknown) =>
    listener(raw as AudioChunkEvent),
  );
  return () => sub.remove();
}

export function subscribeNotificationAction(
  listener: (event: { action: string }) => void,
): () => void {
  if (!emitter) {
    return () => {};
  }
  const sub = emitter.addListener(
    'FalseSpeechNotificationAction',
    (raw: unknown) => listener(raw as { action: string }),
  );
  return () => sub.remove();
}

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Pure JS Base64 -> ArrayBuffer decoder (no extra polyfills needed in Hermes). */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  let padding = 0;
  if (len >= 2 && clean[len - 1] === '=') {
    padding += 1;
    if (clean[len - 2] === '=') {
      padding += 1;
    }
  }
  const byteLength = (len * 3) / 4 - padding;
  const bytes = new Uint8Array(byteLength);

  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = BASE64_CHARS.indexOf(clean[i]);
    const b = BASE64_CHARS.indexOf(clean[i + 1]);
    const c = BASE64_CHARS.indexOf(clean[i + 2]);
    const d = BASE64_CHARS.indexOf(clean[i + 3]);

    const triple = (a << 18) | (b << 12) | ((c & 63) << 6) | (d & 63);
    if (p < byteLength) bytes[p++] = (triple >> 16) & 255;
    if (p < byteLength) bytes[p++] = (triple >> 8) & 255;
    if (p < byteLength) bytes[p++] = triple & 255;
  }
  return bytes.buffer;
}
