// src/services/listeningController.ts
// Single shared listening controller used by BOTH DashboardScreen and WidgetTaskHandler.
// Guarantees 100% synchronous state across App UI, Android Home Screen Widget,
// Kotlin AudioRecord, WebSocket streaming, and the Live Android Notification Banner.

import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestWidgetUpdate } from 'react-native-android-widget';
import {
  AudioCaptureMode,
  base64ToArrayBuffer,
  hasNativeAudio,
  setNativeChunkSeconds,
  startNativeRecording,
  stopNativeRecording,
  subscribeAudioChunk,
  subscribeAudioVolume,
  updateLiveNotification,
} from './audioBridge';
import {
  FalseSpeechWidget,
  WidgetStatus,
} from '../widgets/FalseSpeechWidget';
import { STORAGE_KEYS, WS_BASE_URL } from '../config';

export const WIDGET_STATUS_KEY = '@false_speech/widget_status';
export const WIDGET_STATE_KEY = '@false_speech/widget_state';
// Must match the provider class name in AndroidManifest.xml (com.reactnativeandroidwidget.RNWidgetProvider)
export const WIDGET_PROVIDER_NAME = 'RNWidgetProvider';

export const MIN_CHUNK_SECONDS = 1;
export const MAX_CHUNK_SECONDS = 15;
export const DEFAULT_CHUNK_SECONDS = 10;
const VERDICT_THRESHOLD = 0.7;

export type SessionState = 'idle' | 'starting' | 'live';
export type Verdict = 'WAITING' | 'SILENT' | 'REAL' | 'FAKE' | 'UNCERTAIN';

export type { AudioCaptureMode };

export interface LiveControllerSnapshot {
  session: SessionState;
  verdict: Verdict;
  fakePercent: number | null;
  realPercent: number | null;
  volume: number;
  chunkSize: number;
  captureMode: AudioCaptureMode;
  statusHint: string;
  lastError: string | null;
}

export interface PersistedWidgetState {
  status: WidgetStatus;
  fakePercent: number | null;
  realPercent: number | null;
  chunkSize: number;
}

const VALID_STATUSES: ReadonlyArray<WidgetStatus> = [
  'IDLE',
  'LISTENING',
  'SILENT',
  'REAL',
  'FAKE',
  'UNCERTAIN',
];

const isWidgetStatus = (value: unknown): value is WidgetStatus =>
  typeof value === 'string' &&
  (VALID_STATUSES as ReadonlyArray<string>).includes(value);

export const clampChunkSeconds = (value: number): number =>
  Math.max(MIN_CHUNK_SECONDS, Math.min(MAX_CHUNK_SECONDS, Math.round(value)));

export const classifyProbabilities = (
  real: number,
  fake: number,
): 'REAL' | 'FAKE' | 'UNCERTAIN' => {
  if (real >= VERDICT_THRESHOLD) {
    return 'REAL';
  }
  if (fake >= VERDICT_THRESHOLD) {
    return 'FAKE';
  }
  return 'UNCERTAIN';
};

export async function readPersistedWidgetState(): Promise<PersistedWidgetState> {
  try {
    const raw = await AsyncStorage.getItem(WIDGET_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedWidgetState>;
      return {
        status: isWidgetStatus(parsed.status) ? parsed.status : 'IDLE',
        fakePercent:
          typeof parsed.fakePercent === 'number' ? parsed.fakePercent : null,
        realPercent:
          typeof parsed.realPercent === 'number' ? parsed.realPercent : null,
        chunkSize:
          typeof parsed.chunkSize === 'number'
            ? clampChunkSeconds(parsed.chunkSize)
            : DEFAULT_CHUNK_SECONDS,
      };
    }
    const legacy = await AsyncStorage.getItem(WIDGET_STATUS_KEY);
    if (isWidgetStatus(legacy)) {
      return {
        status: legacy,
        fakePercent: null,
        realPercent: null,
        chunkSize: DEFAULT_CHUNK_SECONDS,
      };
    }
  } catch (err) {
    console.warn('[ListeningController] Failed to read persisted state', err);
  }
  return {
    status: 'IDLE',
    fakePercent: null,
    realPercent: null,
    chunkSize: DEFAULT_CHUNK_SECONDS,
  };
}

export async function persistAndPushWidget(
  state: PersistedWidgetState,
): Promise<void> {
  try {
    await AsyncStorage.setItem(WIDGET_STATE_KEY, JSON.stringify(state));
    await AsyncStorage.setItem(WIDGET_STATUS_KEY, state.status);
  } catch (err) {
    console.warn('[ListeningController] Failed to save widget state', err);
  }

  try {
    await requestWidgetUpdate({
      widgetName: WIDGET_PROVIDER_NAME,
      renderWidget: () =>
        React.createElement(FalseSpeechWidget, {
          status: state.status,
          fakePercent: state.fakePercent,
          realPercent: state.realPercent,
          chunkSize: state.chunkSize,
        }),
    });
  } catch (err) {
    console.warn('[ListeningController] requestWidgetUpdate failed', err);
  }
}

type SnapshotListener = (snapshot: LiveControllerSnapshot) => void;

class ListeningController {
  private snapshot: LiveControllerSnapshot = {
    session: 'idle',
    verdict: 'WAITING',
    fakePercent: null,
    realPercent: null,
    volume: 0,
    chunkSize: DEFAULT_CHUNK_SECONDS,
    captureMode: 'system',
    statusHint: '',
    lastError: null,
  };

  private listeners = new Set<SnapshotListener>();
  private ws: WebSocket | null = null;
  private sessionId = 0;
  private nativeSubscribed = false;

  constructor() {
    this.hydrateChunkSize();
  }

  private async hydrateChunkSize() {
    const saved = await readPersistedWidgetState();
    this.snapshot = { ...this.snapshot, chunkSize: saved.chunkSize };
    this.notify();
  }

  public getSnapshot(): LiveControllerSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private setSnapshot(patch: Partial<LiveControllerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.notify();
  }

  private ensureNativeListeners(): void {
    if (this.nativeSubscribed) {
      return;
    }
    this.nativeSubscribed = true;

    subscribeAudioVolume(({ volume }) => {
      if (this.snapshot.session === 'live') {
        this.setSnapshot({ volume });
      }
    });

    subscribeAudioChunk(({ base64Wav, isSilent }) => {
      if (this.snapshot.session !== 'live') {
        return;
      }
      if (isSilent) {
        this.setSnapshot({
          verdict: 'SILENT',
          fakePercent: null,
          realPercent: null,
          statusHint: 'No speech detected (silent)',
        });
        updateLiveNotification(
          'False Speech • SILENT',
          `No speech detected (${this.snapshot.chunkSize}s chunk).`,
        );
        persistAndPushWidget({
          status: 'SILENT',
          fakePercent: null,
          realPercent: null,
          chunkSize: this.snapshot.chunkSize,
        }).catch(() => {});
        return;
      }

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.setSnapshot({ statusHint: 'Analysing audio chunk...' });
        this.ws.send(base64ToArrayBuffer(base64Wav));
      }
    });
  }

  public setCaptureMode(mode: AudioCaptureMode): void {
    if (this.snapshot.session !== 'idle') {
      return;
    }
    this.setSnapshot({ captureMode: mode });
  }

  public async setChunkSize(seconds: number): Promise<number> {
    const next = clampChunkSeconds(seconds);
    this.setSnapshot({ chunkSize: next });
    setNativeChunkSeconds(next);

    const widgetStatus: WidgetStatus =
      this.snapshot.session === 'idle'
        ? 'IDLE'
        : this.snapshot.verdict === 'WAITING'
          ? 'LISTENING'
          : (this.snapshot.verdict as WidgetStatus);

    await persistAndPushWidget({
      status: widgetStatus,
      fakePercent: this.snapshot.fakePercent,
      realPercent: this.snapshot.realPercent,
      chunkSize: next,
    });

    if (this.snapshot.session === 'live') {
      updateLiveNotification(
        'False Speech • Listening',
        `Chunk scale set to ${next}s...`,
      );
    }
    return next;
  }

  public async start(): Promise<{ ok: boolean; error?: string }> {
    this.ensureNativeListeners();
    this.teardownSocketAndAudio();

    const id = this.sessionId;
    const saved = await readPersistedWidgetState();
    const activeChunk = clampChunkSeconds(
      this.snapshot.chunkSize || saved.chunkSize,
    );

    this.setSnapshot({
      session: 'starting',
      verdict: 'WAITING',
      fakePercent: null,
      realPercent: null,
      volume: 0,
      chunkSize: activeChunk,
      statusHint: 'Connecting to backend...',
      lastError: null,
    });

    // Immediately show STOP on the widget so user gets instant visual sync
    await persistAndPushWidget({
      status: 'LISTENING',
      fakePercent: null,
      realPercent: null,
      chunkSize: activeChunk,
    });

    const token = await AsyncStorage.getItem(STORAGE_KEYS.accessToken);
    if (id !== this.sessionId) {
      return { ok: false };
    }
    if (!token) {
      await this.stop('Session expired. Please log in again.');
      return { ok: false, error: 'SESSION_EXPIRED' };
    }

    // Start native recorder (System Audio via MediaProjection or Mic) + live notification
    if (hasNativeAudio()) {
      try {
        await startNativeRecording(activeChunk, this.snapshot.captureMode);
        updateLiveNotification(
          this.snapshot.captureMode === 'system'
            ? 'False Speech • System Audio'
            : 'False Speech • Microphone',
          `Analysing live audio in ${activeChunk}s chunks...`,
        );
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Could not start audio capture.';
        console.warn('[ListeningController] Native recorder failed', err);
        await this.stop(msg);
        return { ok: false, error: 'MIC_ERROR' };
      }
    }

    if (id !== this.sessionId) {
      await stopNativeRecording().catch(() => {});
      return { ok: false };
    }

    let opened = false;
    const ws = new WebSocket(
      `${WS_BASE_URL}/ws/audio?token=${encodeURIComponent(token)}`,
    );
    this.ws = ws;

    ws.onopen = () => {
      if (id !== this.sessionId) {
        ws.close();
        return;
      }
      opened = true;
      this.setSnapshot({
        session: 'live',
        statusHint: `Connected • Listening (${this.snapshot.chunkSize}s chunks)`,
      });
    };

    ws.onmessage = event => {
      if (id !== this.sessionId || typeof event.data !== 'string') {
        return;
      }
      try {
        const data = JSON.parse(event.data) as {
          ril_prob?: number;
          fek_prob?: number;
          is_fek?: boolean;
          error?: string;
        };

        if (typeof data.error === 'string') {
          this.setSnapshot({ statusHint: data.error, lastError: data.error });
          if (
            data.error.toLowerCase().includes('quota') ||
            data.error.toLowerCase().includes('fair usage')
          ) {
            this.stop(data.error).catch(() => {});
          }
          return;
        }

        if (
          typeof data.ril_prob === 'number' &&
          typeof data.fek_prob === 'number'
        ) {
          const classified = classifyProbabilities(
            data.ril_prob,
            data.fek_prob,
          );
          const fakePct = data.fek_prob * 100;
          const realPct = data.ril_prob * 100;

          this.setSnapshot({
            verdict: classified,
            fakePercent: fakePct,
            realPercent: realPct,
            statusHint: 'Connected • Live result updated',
          });

          const notifTitle =
            classified === 'FAKE'
              ? 'False Speech • TRUE (FAKE AI)'
              : classified === 'REAL'
                ? 'False Speech • FALSE (REAL HUMAN)'
                : 'False Speech • UNCERTAIN';
          const notifBody = `Fake: ${fakePct.toFixed(1)}% | Real: ${realPct.toFixed(1)}%`;

          updateLiveNotification(notifTitle, notifBody);
          persistAndPushWidget({
            status: classified,
            fakePercent: fakePct,
            realPercent: realPct,
            chunkSize: this.snapshot.chunkSize,
          }).catch(() => {});
        }
      } catch {
        // Ignore malformed frames
      }
    };

    ws.onerror = () => {
      console.warn('[ListeningController] WebSocket error');
    };

    ws.onclose = event => {
      if (id !== this.sessionId) {
        return;
      }
      const reason =
        event.reason ||
        (opened
          ? 'The connection to the server was lost.'
          : 'Could not reach the server. Check your connection and login.');
      this.stop(reason).catch(() => {});
    };

    return { ok: true };
  }

  public async stop(errorReason: string | null = null): Promise<void> {
    this.teardownSocketAndAudio();
    this.setSnapshot({
      session: 'idle',
      verdict: 'WAITING',
      fakePercent: null,
      realPercent: null,
      volume: 0,
      statusHint: '',
      lastError: errorReason,
    });

    await persistAndPushWidget({
      status: 'IDLE',
      fakePercent: null,
      realPercent: null,
      chunkSize: this.snapshot.chunkSize,
    });
  }

  private teardownSocketAndAudio(): void {
    this.sessionId += 1;
    stopNativeRecording().catch(() => {});
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // Already closed
      }
    }
  }
}

export const listeningController = new ListeningController();
