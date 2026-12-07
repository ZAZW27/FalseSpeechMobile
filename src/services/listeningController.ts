// src/services/listeningController.ts
// Single shared listening controller used by DashboardScreen, WidgetTaskHandler,
// and Android Notification Banner. Guarantees 100% synchronous state across
// App UI, Home Screen Widget, Kotlin AudioRecord/Foreground Service, WebSocket
// (with automatic HTTPS chunk fallback on WS 1006 drops), and Live Notification Banner.

import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestWidgetUpdate } from 'react-native-android-widget';
import {
  AudioCaptureMode,
  base64ToArrayBuffer,
  consumePendingBannerStart,
  dismissLiveNotification,
  getNativeAudioState,
  hasNativeAudio,
  setNativeChunkSeconds,
  showAiAlertBanner,
  startNativeQuickCapture,
  startNativeRecording,
  stopNativeRecording,
  subscribeAudioChunk,
  subscribeAudioVolume,
  subscribeNotificationAction,
  updateLiveNotification,
} from './audioBridge';
import {
  getValidAccessToken,
  refreshAccessToken,
  triggerForceLogout,
} from './authSession';
import {
  FalseSpeechWidget,
  WidgetStatus,
} from '../widgets/FalseSpeechWidget';
import { API_BASE_URL, WS_BASE_URL } from '../config';

export const WIDGET_STATUS_KEY = '@false_speech/widget_status';
export const WIDGET_STATE_KEY = '@false_speech/widget_state';
export const CAPTURE_MODE_KEY = '@false_speech/capture_mode';
export const AI_ALERTS_ENABLED_KEY = '@false_speech/ai_alerts_enabled';
// Must match the provider class name in AndroidManifest.xml (com.reactnativeandroidwidget.RNWidgetProvider)
export const WIDGET_PROVIDER_NAME = 'RNWidgetProvider';

export const MIN_CHUNK_SECONDS = 1;
export const MAX_CHUNK_SECONDS = 15;
export const DEFAULT_CHUNK_SECONDS = 10;
const VERDICT_THRESHOLD = 0.7;
const CONSECUTIVE_FAKE_FOR_BANNER = 3;
const AI_BANNER_COOLDOWN_MS = 30000;
const RECONCILE_GRACE_MS = 3000;

export type SessionState = 'idle' | 'starting' | 'live';
export type Verdict = 'WAITING' | 'SILENT' | 'REAL' | 'FAKE' | 'UNCERTAIN';

export type { AudioCaptureMode };

export interface SessionChunkLog {
  id: string;
  chunk: number;
  time: string;
  verdict: 'REAL' | 'FAKE' | 'UNCERTAIN';
  fakePercent: number;
  realPercent: number;
}

export interface LiveControllerSnapshot {
  session: SessionState;
  verdict: Verdict;
  fakePercent: number | null;
  realPercent: number | null;
  volume: number;
  chunkSize: number;
  captureMode: AudioCaptureMode;
  aiAlertsEnabled: boolean;
  statusHint: string;
  lastError: string | null;
  sessionChunks: SessionChunkLog[];
}

export interface PersistedWidgetState {
  status: WidgetStatus;
  fakePercent: number | null;
  realPercent: number | null;
  chunkSize: number;
}

export interface StartOptions {
  /** Show transparent Internal/External picker right over Home Screen (Widget Start) */
  promptSourceOverHome?: boolean;
  /** True when native capture was already started by QuickCaptureActivity from Notification Banner */
  nativeAlreadyStarted?: boolean;
  /** Override capture mode (e.g. chosen in QuickCaptureActivity) */
  overrideMode?: AudioCaptureMode;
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
    aiAlertsEnabled: true,
    statusHint: '',
    lastError: null,
    sessionChunks: [],
  };

  private listeners = new Set<SnapshotListener>();
  private ws: WebSocket | null = null;
  private sessionId = 0;
  private chunkCounter = 0;
  private nativeSubscribed = false;
  private consecutiveFakeCount = 0;
  private lastAiBannerAt = 0;

  // Guards against AppState->active reconcile firing mid-MediaProjection dialog!
  private startingInProgress = false;
  private lastStartCompletedAt = 0;

  // Short-chunk buffer & automatic HTTPS fallback (mirrors Web useAudioCapture.js)
  private pendingChunkBase64: string | null = null;
  private httpFallbackActive = false;
  private httpSessionId: string | null = null;
  private httpChunkIndex = 0;
  private httpOffsetSec = 0;

  constructor() {
    this.ensureNativeListeners();
    this.hydratePreferences();
    this.checkPendingBannerStart();
  }

  private async checkPendingBannerStart(): Promise<void> {
    if (!hasNativeAudio()) {
      return;
    }
    const pending = await consumePendingBannerStart();
    if (pending && (pending.mode === 'system' || pending.mode === 'mic')) {
      this.start({
        nativeAlreadyStarted: true,
        overrideMode: pending.mode,
      }).catch(() => {});
    }
  }

  private async hydratePreferences(): Promise<void> {
    const saved = await readPersistedWidgetState();
    let captureMode: AudioCaptureMode = 'system';
    let aiAlertsEnabled = true;
    try {
      const savedMode = await AsyncStorage.getItem(CAPTURE_MODE_KEY);
      if (savedMode === 'mic' || savedMode === 'system') {
        captureMode = savedMode;
      }
      const savedAlerts = await AsyncStorage.getItem(AI_ALERTS_ENABLED_KEY);
      if (savedAlerts === 'false') {
        aiAlertsEnabled = false;
      }
    } catch {
      // ignore storage errors
    }
    this.snapshot = {
      ...this.snapshot,
      chunkSize: saved.chunkSize,
      captureMode,
      aiAlertsEnabled,
    };
    setNativeChunkSeconds(saved.chunkSize);
    this.notify();
    await this.reconcileWithNative();
  }

  private isInStartGraceWindow(): boolean {
    return (
      this.startingInProgress ||
      this.snapshot.session === 'starting' ||
      Date.now() - this.lastStartCompletedAt < RECONCILE_GRACE_MS
    );
  }

  /**
   * Reconciles JS state & Home Screen Widget with actual native Kotlin AudioRecord / Service state.
   * NEVER interferes while a start / MediaProjection dialog is in progress or just completed.
   */
  public async reconcileWithNative(): Promise<void> {
    if (!hasNativeAudio() || this.isInStartGraceWindow()) {
      return;
    }

    const native = await getNativeAudioState();
    if (!native || this.isInStartGraceWindow()) {
      return;
    }

    const nativeActive = native.isRecording || native.isServiceListening;
    const jsLive = this.snapshot.session === 'live';
    const persisted = await readPersistedWidgetState();

    if (
      native.chunkSeconds >= MIN_CHUNK_SECONDS &&
      native.chunkSeconds <= MAX_CHUNK_SECONDS &&
      native.chunkSeconds !== this.snapshot.chunkSize
    ) {
      this.setSnapshot({ chunkSize: native.chunkSeconds });
    }

    if (!nativeActive && (jsLive || persisted.status !== 'IDLE')) {
      this.teardownSocketAndAudio(false);
      this.setSnapshot({
        session: 'idle',
        verdict: 'WAITING',
        fakePercent: null,
        realPercent: null,
        volume: 0,
        statusHint: '',
      });
      await persistAndPushWidget({
        status: 'IDLE',
        fakePercent: null,
        realPercent: null,
        chunkSize: this.snapshot.chunkSize,
      });
    } else if (nativeActive && this.snapshot.session === 'idle') {
      await this.stop(null);
    }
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

    subscribeNotificationAction(({ action }) => {
      if (action === 'start') {
        if (this.snapshot.session === 'idle' && !this.startingInProgress) {
          this.start({ promptSourceOverHome: true }).catch(() => {});
        }
      } else if (action.startsWith('banner_started:')) {
        const mode =
          action === 'banner_started:mic'
            ? 'mic'
            : ('system' as AudioCaptureMode);
        this.start({
          nativeAlreadyStarted: true,
          overrideMode: mode,
        }).catch(() => {});
      } else if (action === 'stop') {
        this.stop(null).catch(() => {});
      } else if (action.startsWith('chunk_set:')) {
        const parsed = Number(action.slice('chunk_set:'.length));
        if (!Number.isNaN(parsed)) {
          this.setChunkSize(parsed, false).catch(() => {});
        }
      } else if (action === 'chunk_dec') {
        this.setChunkSize(this.snapshot.chunkSize - 1).catch(() => {});
      } else if (action === 'chunk_inc') {
        this.setChunkSize(this.snapshot.chunkSize + 1).catch(() => {});
      }
    });

    subscribeAudioChunk(({ base64Wav, isSilent }) => {
      if (this.snapshot.session === 'idle') {
        return;
      }

      if (isSilent) {
        if (this.snapshot.session === 'live') {
          this.setSnapshot({
            verdict: 'SILENT',
            fakePercent: null,
            realPercent: null,
            statusHint: 'No speech detected (silent)',
          });
          updateLiveNotification(
            'False Speech • SILENT',
            `No speech detected (${this.snapshot.chunkSize}s chunk).`,
            this.snapshot.chunkSize,
          );
          persistAndPushWidget({
            status: 'SILENT',
            fakePercent: null,
            realPercent: null,
            chunkSize: this.snapshot.chunkSize,
          }).catch(() => {});
        }
        return;
      }

      if (this.httpFallbackActive) {
        this.sendChunkViaHttp(this.sessionId, base64Wav).catch(() => {});
        return;
      }

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.setSnapshot({ statusHint: 'Analysing audio chunk...' });
        this.ws.send(base64ToArrayBuffer(base64Wav));
      } else {
        // Buffer latest chunk if WebSocket is still finishing handshake (e.g. 1s-2s chunks)
        this.pendingChunkBase64 = base64Wav;
      }
    });
  }

  public setCaptureMode(mode: AudioCaptureMode): void {
    if (this.snapshot.session !== 'idle') {
      return;
    }
    this.setSnapshot({ captureMode: mode });
    AsyncStorage.setItem(CAPTURE_MODE_KEY, mode).catch(() => {});
  }

  public setAiAlertsEnabled(enabled: boolean): void {
    this.setSnapshot({ aiAlertsEnabled: enabled });
    if (!enabled) {
      this.consecutiveFakeCount = 0;
    }
    AsyncStorage.setItem(AI_ALERTS_ENABLED_KEY, String(enabled)).catch(() => {});
  }

  public async setChunkSize(
    seconds: number,
    pushToNative = true,
  ): Promise<number> {
    const next = clampChunkSeconds(seconds);
    this.setSnapshot({ chunkSize: next });
    if (pushToNative) {
      setNativeChunkSeconds(next);
    }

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

    if (this.snapshot.session === 'live' && pushToNative) {
      updateLiveNotification(
        'False Speech • Listening',
        `Chunk scale set to ${next}s...`,
        next,
      );
    }
    return next;
  }

  public async start(
    options: StartOptions = {},
  ): Promise<{ ok: boolean; error?: string }> {
    this.ensureNativeListeners();
    this.startingInProgress = true;

    try {
      // If native was already started by QuickCaptureActivity from Banner, do NOT kill native recorder
      this.teardownSocketAndAudio(!options.nativeAlreadyStarted);

      const id = this.sessionId;
      const saved = await readPersistedWidgetState();
      const activeChunk = clampChunkSeconds(
        this.snapshot.chunkSize || saved.chunkSize,
      );
      let chosenMode: AudioCaptureMode =
        options.overrideMode ?? this.snapshot.captureMode;

      // Validate/refresh JWT BEFORE prompting or starting native recorder
      const token = await getValidAccessToken();
      if (id !== this.sessionId) {
        if (options.nativeAlreadyStarted) {
          await stopNativeRecording().catch(() => {});
        }
        return { ok: false };
      }
      if (!token) {
        await this.stop('Session expired. Please log in again.');
        await triggerForceLogout();
        return { ok: false, error: 'SESSION_EXPIRED' };
      }

      this.setSnapshot({
        session: 'starting',
        verdict: 'WAITING',
        fakePercent: null,
        realPercent: null,
        volume: 0,
        chunkSize: activeChunk,
        captureMode: chosenMode,
        statusHint: 'Requesting audio permission...',
        lastError: null,
        sessionChunks: [],
      });
      this.chunkCounter = 0;
      this.pendingChunkBase64 = null;
      this.httpFallbackActive = false;
      this.httpSessionId = null;
      this.httpChunkIndex = 0;
      this.httpOffsetSec = 0;

      if (hasNativeAudio() && !options.nativeAlreadyStarted) {
        try {
          if (options.promptSourceOverHome) {
            const res = await startNativeQuickCapture(activeChunk, chosenMode);
            if (res?.mode === 'mic' || res?.mode === 'system') {
              chosenMode = res.mode;
              this.setSnapshot({ captureMode: chosenMode });
              AsyncStorage.setItem(CAPTURE_MODE_KEY, chosenMode).catch(() => {});
            }
          } else {
            await startNativeRecording(activeChunk, chosenMode);
          }
        } catch (err) {
          const code = (err as { code?: string })?.code ?? '';
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'Could not start audio capture.';
          const isCancelled =
            code === 'CANCELLED' ||
            code === 'SUPERSEDED' ||
            code === 'PROJECTION_DENIED' ||
            msg.toLowerCase().includes('cancel');
          await this.stop(isCancelled ? null : msg);
          return { ok: false, error: isCancelled ? 'CANCELLED' : 'MIC_ERROR' };
        }
      }

      if (id !== this.sessionId) {
        await stopNativeRecording().catch(() => {});
        return { ok: false };
      }

      this.lastStartCompletedAt = Date.now();
      this.setSnapshot({
        statusHint: 'Connecting to backend...',
      });

      // Persist chosen mode & push synchronized LISTENING state to Widget + Banner
      AsyncStorage.setItem(CAPTURE_MODE_KEY, chosenMode).catch(() => {});
      updateLiveNotification(
        chosenMode === 'system'
          ? 'False Speech • System Audio'
          : 'False Speech • Microphone',
        `Analysing live audio in ${activeChunk}s chunks...`,
        activeChunk,
      );
      await persistAndPushWidget({
        status: 'LISTENING',
        fakePercent: null,
        realPercent: null,
        chunkSize: activeChunk,
      });

      this.connectWebSocket(id, token, false);
      return { ok: true };
    } finally {
      this.startingInProgress = false;
    }
  }

  private handleDetectionPayload(
    id: number,
    data: {
      ril_prob?: number;
      fek_prob?: number;
      real_prob?: number;
      fake_prob?: number;
      is_fek?: boolean;
      error?: string;
    },
  ): void {
    if (id !== this.sessionId) {
      return;
    }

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

    const realProb =
      typeof data.ril_prob === 'number'
        ? data.ril_prob
        : typeof data.real_prob === 'number'
          ? data.real_prob
          : null;
    const fakeProb =
      typeof data.fek_prob === 'number'
        ? data.fek_prob
        : typeof data.fake_prob === 'number'
          ? data.fake_prob
          : null;

    if (realProb === null || fakeProb === null) {
      return;
    }

    const classified = classifyProbabilities(realProb, fakeProb);
    const fakePct = fakeProb * 100;
    const realPct = realProb * 100;
    this.chunkCounter += 1;
    const nowDate = new Date();
    const timeStr = `${String(nowDate.getHours()).padStart(2, '0')}:${String(
      nowDate.getMinutes(),
    ).padStart(2, '0')}:${String(nowDate.getSeconds()).padStart(2, '0')}`;
    const nextEntry: SessionChunkLog = {
      id: `${id}-${this.chunkCounter}-${Date.now()}`,
      chunk: this.chunkCounter,
      time: timeStr,
      verdict: classified,
      fakePercent: fakePct,
      realPercent: realPct,
    };

    this.setSnapshot({
      verdict: classified,
      fakePercent: fakePct,
      realPercent: realPct,
      statusHint: this.httpFallbackActive
        ? 'Connected (HTTPS) • Live result updated'
        : 'Connected • Live result updated',
      sessionChunks: [nextEntry, ...this.snapshot.sessionChunks].slice(0, 100),
    });

    const notifTitle =
      classified === 'FAKE'
        ? 'False Speech • TRUE (FAKE AI)'
        : classified === 'REAL'
          ? 'False Speech • FALSE (REAL HUMAN)'
          : 'False Speech • UNCERTAIN';
    const notifBody = `Fake: ${fakePct.toFixed(1)}% | Real: ${realPct.toFixed(1)}%`;

    updateLiveNotification(notifTitle, notifBody, this.snapshot.chunkSize);
    if (classified === 'FAKE') {
      this.consecutiveFakeCount += 1;
      const now = Date.now();
      if (
        this.snapshot.aiAlertsEnabled &&
        this.consecutiveFakeCount >= CONSECUTIVE_FAKE_FOR_BANNER &&
        now - this.lastAiBannerAt >= AI_BANNER_COOLDOWN_MS
      ) {
        this.lastAiBannerAt = now;
        showAiAlertBanner(
          `AI Voice Detected (${fakePct.toFixed(0)}%)`,
          `${this.consecutiveFakeCount} consecutive AI flags. Fake: ${fakePct.toFixed(1)}% | Real: ${realPct.toFixed(1)}%`,
        );
      }
    } else {
      this.consecutiveFakeCount = 0;
    }
    persistAndPushWidget({
      status: classified,
      fakePercent: fakePct,
      realPercent: realPct,
      chunkSize: this.snapshot.chunkSize,
    }).catch(() => {});
  }

  private async activateHttpFallback(id: number): Promise<void> {
    if (id !== this.sessionId || this.httpFallbackActive) {
      return;
    }
    this.httpFallbackActive = true;
    this.setSnapshot({
      session: 'live',
      statusHint: `Connected (HTTPS fallback • ${this.snapshot.chunkSize}s chunks)`,
    });

    try {
      const token = await getValidAccessToken();
      if (!token || id !== this.sessionId) {
        return;
      }
      const res = await fetch(`${API_BASE_URL}/api/history/sessions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: 'Android Live Session',
          source: 'android',
        }),
      });
      if (res.ok && id === this.sessionId) {
        const json = (await res.json()) as { session_id?: string | number };
        if (json.session_id !== undefined && json.session_id !== null) {
          this.httpSessionId = String(json.session_id);
        }
      }
    } catch {
      // Session creation is optional; /api/detect/chunk still runs inference
    }

    if (this.pendingChunkBase64 && id === this.sessionId) {
      const queued = this.pendingChunkBase64;
      this.pendingChunkBase64 = null;
      this.sendChunkViaHttp(id, queued).catch(() => {});
    }
  }

  private async sendChunkViaHttp(id: number, base64Wav: string): Promise<void> {
    if (id !== this.sessionId) {
      return;
    }
    let token = await getValidAccessToken();
    if (!token) {
      await this.stop('Session expired. Please log in again.');
      await triggerForceLogout();
      return;
    }

    this.setSnapshot({ statusHint: 'Analysing audio chunk (HTTPS)...' });
    this.httpChunkIndex += 1;
    const startS = this.httpOffsetSec;
    const endS = startS + this.snapshot.chunkSize;
    this.httpOffsetSec = endS;

    const buildBody = () => {
      const formData = new FormData();
      formData.append('file', {
        uri: `data:audio/wav;base64,${base64Wav}`,
        type: 'audio/wav',
        name: `live_chunk_${this.httpChunkIndex}.wav`,
      } as never);
      if (this.httpSessionId) {
        formData.append('session_id', this.httpSessionId);
      }
      formData.append('chunk_index', String(this.httpChunkIndex));
      formData.append('start_s', startS.toFixed(2));
      formData.append('end_s', endS.toFixed(2));
      return formData;
    };

    try {
      let res = await fetch(`${API_BASE_URL}/api/detect/chunk`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: buildBody(),
      });

      if (res.status === 401) {
        const refreshed = await refreshAccessToken();
        if (refreshed && id === this.sessionId) {
          token = refreshed;
          res = await fetch(`${API_BASE_URL}/api/detect/chunk`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: buildBody(),
          });
        } else {
          await this.stop('Session expired. Please log in again.');
          await triggerForceLogout();
          return;
        }
      }

      if (id !== this.sessionId) {
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail =
          typeof data?.detail === 'string'
            ? data.detail
            : `Detection request failed (${res.status})`;
        this.handleDetectionPayload(id, { error: detail });
        return;
      }
      this.handleDetectionPayload(id, data);
    } catch {
      if (id === this.sessionId) {
        this.setSnapshot({ statusHint: 'Network unstable, retrying next chunk...' });
      }
    }
  }

  private connectWebSocket(
    id: number,
    token: string,
    alreadyRetriedAuth: boolean,
  ): void {
    let opened = false;
    const ws = new WebSocket(
      `${WS_BASE_URL}/ws/audio?token=${encodeURIComponent(token)}&source=android`,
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

      // Flush any chunk captured while handshake was finishing
      if (this.pendingChunkBase64) {
        const queued = this.pendingChunkBase64;
        this.pendingChunkBase64 = null;
        try {
          ws.send(base64ToArrayBuffer(queued));
        } catch {
          // ignore send error
        }
      }
    };

    ws.onmessage = event => {
      if (id !== this.sessionId || typeof event.data !== 'string') {
        return;
      }
      try {
        const data = JSON.parse(event.data);
        this.handleDetectionPayload(id, data);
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
      const lowerReason = (event.reason || '').toLowerCase();
      const isQuotaError =
        lowerReason.includes('quota') || lowerReason.includes('fair usage');
      const isAuthFailure =
        event.code === 1008 &&
        !isQuotaError &&
        (lowerReason.includes('token') ||
          lowerReason.includes('auth') ||
          lowerReason.includes('kedaluwarsa') ||
          lowerReason.includes('invalid'));

      if (isQuotaError) {
        this.stop(event.reason || 'Daily quota exceeded.').catch(() => {});
        return;
      }

      if (isAuthFailure) {
        if (!alreadyRetriedAuth) {
          refreshAccessToken()
            .then(freshToken => {
              if (id !== this.sessionId) {
                return;
              }
              if (freshToken) {
                this.connectWebSocket(id, freshToken, true);
              } else {
                this.stop('Session expired. Please log in again.').catch(
                  () => {},
                );
                triggerForceLogout().catch(() => {});
              }
            })
            .catch(() => {
              this.stop('Session expired. Please log in again.').catch(() => {});
            });
          return;
        }
        this.stop('Session expired. Please log in again.').catch(() => {});
        triggerForceLogout().catch(() => {});
        return;
      }

      // Transient network/proxy drop (e.g. 1006 on 4G/5G/Cloudflare):
      // Seamlessly switch to HTTPS chunk fallback so mobile detection never dies!
      if (event.code === 1006 || event.code === 1001 || !opened) {
        this.activateHttpFallback(id).catch(() => {});
        return;
      }

      const reason =
        event.reason || 'The connection to the server was lost.';
      this.stop(reason).catch(() => {});
    };
  }

  public async stop(errorReason: string | null = null): Promise<void> {
    this.startingInProgress = false;
    this.lastStartCompletedAt = 0;
    this.teardownSocketAndAudio(true);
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

  public async stopAndDismissNotification(): Promise<void> {
    await this.stop(null);
    dismissLiveNotification();
  }

  private teardownSocketAndAudio(stopNative: boolean): void {
    this.sessionId += 1;
    this.consecutiveFakeCount = 0;
    this.pendingChunkBase64 = null;
    this.httpFallbackActive = false;
    this.httpSessionId = null;
    if (stopNative) {
      stopNativeRecording().catch(() => {});
    }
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
