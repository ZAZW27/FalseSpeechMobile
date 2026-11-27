// src/services/audioBridge.ts
// JS/TS bridge to our native Kotlin FalseSpeechAudioModule + Foreground Service.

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

interface FalseSpeechAudioNative {
  startRecording(seconds: number, mode: AudioCaptureMode): Promise<boolean>;
  stopRecording(): Promise<boolean>;
  setChunkSeconds(seconds: number): void;
  updateNotification(title: string, body: string): void;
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

export async function stopNativeRecording(): Promise<boolean> {
  if (!nativeModule) {
    return false;
  }
  return nativeModule.stopRecording();
}

export function setNativeChunkSeconds(seconds: number): void {
  nativeModule?.setChunkSeconds(seconds);
}

export function updateLiveNotification(title: string, body: string): void {
  nativeModule?.updateNotification(title, body);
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
