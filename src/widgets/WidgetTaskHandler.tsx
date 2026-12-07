// src/widgets/WidgetTaskHandler.tsx
// Headless task handler for the Android Home Screen Widget.
// Checks BOTH live JS state AND native Kotlin state so STOP always stops reliably,
// and START opens the transparent on-homepage audio source picker without pulling up MainActivity.

import React from 'react';
import { Linking } from 'react-native';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import {
  DECREMENT_CHUNK_ACTION,
  FalseSpeechWidget,
  INCREMENT_CHUNK_ACTION,
  TOGGLE_LISTENING_ACTION,
} from './FalseSpeechWidget';
import {
  WIDGET_STATE_KEY,
  WIDGET_STATUS_KEY,
  clampChunkSeconds,
  listeningController,
  persistAndPushWidget,
  readPersistedWidgetState,
} from '../services/listeningController';
import type { PersistedWidgetState } from '../services/listeningController';
import type { WidgetStatus } from './FalseSpeechWidget';
import { getNativeAudioState } from '../services/audioBridge';
import { getValidAccessToken } from '../services/authSession';

export { WIDGET_STATE_KEY, WIDGET_STATUS_KEY };
export type WidgetSyncState = PersistedWidgetState;

export const getWidgetState = readPersistedWidgetState;

export async function getWidgetStatus(): Promise<WidgetStatus> {
  const state = await readPersistedWidgetState();
  return state.status;
}

export const syncWidgetState = persistAndPushWidget;

export async function setWidgetStatus(status: WidgetStatus): Promise<void> {
  const current = await readPersistedWidgetState();
  await persistAndPushWidget({
    status,
    fakePercent: null,
    realPercent: null,
    chunkSize: current.chunkSize,
  });
}

export async function WidgetTaskHandler(
  props: WidgetTaskHandlerProps,
): Promise<void> {
  const { widgetAction, clickAction, renderWidget } = props;

  switch (widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED': {
      await listeningController.reconcileWithNative();
      const state = await readPersistedWidgetState();
      renderWidget(
        <FalseSpeechWidget
          status={state.status}
          fakePercent={state.fakePercent}
          realPercent={state.realPercent}
          chunkSize={state.chunkSize}
        />,
      );
      break;
    }

    case 'WIDGET_CLICK': {
      const current = await readPersistedWidgetState();

      if (clickAction === TOGGLE_LISTENING_ACTION) {
        const jsActive = listeningController.getSnapshot().session !== 'idle';
        const nativeState = await getNativeAudioState();
        const nativeActive = Boolean(
          nativeState?.isRecording || nativeState?.isServiceListening,
        );
        const isAnyActive = jsActive || nativeActive || current.status !== 'IDLE';

        if (isAnyActive) {
          // ALWAYS force stop both native service and JS controller, then render IDLE immediately
          await listeningController.stop(null);
          const fresh = await readPersistedWidgetState();
          renderWidget(
            <FalseSpeechWidget
              status="IDLE"
              fakePercent={null}
              realPercent={null}
              chunkSize={fresh.chunkSize}
            />,
          );
        } else {
          // Verify auth silently first; only open Login screen if completely logged out
          const token = await getValidAccessToken();
          if (!token) {
            renderWidget(
              <FalseSpeechWidget
                status="IDLE"
                fakePercent={null}
                realPercent={null}
                chunkSize={current.chunkSize}
              />,
            );
            Linking.openURL('falsespeech://open').catch(() => {});
            break;
          }

          // Open transparent Internal/External picker right over the Home Screen
          const res = await listeningController.start({
            promptSourceOverHome: true,
          });
          const latest = await readPersistedWidgetState();
          renderWidget(
            <FalseSpeechWidget
              status={res.ok ? latest.status : 'IDLE'}
              fakePercent={res.ok ? latest.fakePercent : null}
              realPercent={res.ok ? latest.realPercent : null}
              chunkSize={latest.chunkSize}
            />,
          );
        }
        break;
      }

      if (
        clickAction === DECREMENT_CHUNK_ACTION ||
        clickAction === INCREMENT_CHUNK_ACTION
      ) {
        const delta = clickAction === INCREMENT_CHUNK_ACTION ? 1 : -1;
        const nextChunk = clampChunkSeconds(current.chunkSize + delta);
        await listeningController.setChunkSize(nextChunk);
        const latest = await readPersistedWidgetState();
        renderWidget(
          <FalseSpeechWidget
            status={latest.status}
            fakePercent={latest.fakePercent}
            realPercent={latest.realPercent}
            chunkSize={nextChunk}
          />,
        );
      }
      break;
    }

    case 'WIDGET_DELETED':
    default:
      break;
  }
}

export default WidgetTaskHandler;
