// src/widgets/WidgetTaskHandler.tsx
// Headless task handler for the Android Home Screen Widget.
// Delegates directly to listeningController so tapping START/STOP or -/+ on the widget
// triggers the real Foreground Service, Live Notification Banner, WebSocket stream,
// and stays 100% synchronized with DashboardScreen.

import React from 'react';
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
        if (current.status === 'IDLE') {
          // Immediately render STOP state, then start real foreground service + WS
          renderWidget(
            <FalseSpeechWidget
              status="LISTENING"
              fakePercent={null}
              realPercent={null}
              chunkSize={current.chunkSize}
            />,
          );
          await listeningController.start();
        } else {
          await listeningController.stop();
          renderWidget(
            <FalseSpeechWidget
              status="IDLE"
              fakePercent={null}
              realPercent={null}
              chunkSize={current.chunkSize}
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
        renderWidget(
          <FalseSpeechWidget
            status={current.status}
            fakePercent={current.fakePercent}
            realPercent={current.realPercent}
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
