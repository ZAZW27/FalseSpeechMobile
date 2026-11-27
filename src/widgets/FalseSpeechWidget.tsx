// src/widgets/FalseSpeechWidget.tsx
// Android home-screen widget (2x2+) synced with FalseSpeechMobile Dashboard.
// Displays live verdict (TRUE/FALSE + percentages), ruler-style chunk scaler (- / +),
// and a synchronized START / STOP toggle button.

import React from 'react';
import { FlexWidget, TextWidget } from 'react-native-android-widget';
import { colors } from '../theme';

export type WidgetStatus =
  | 'IDLE'
  | 'LISTENING'
  | 'SILENT'
  | 'REAL'
  | 'FAKE'
  | 'UNCERTAIN';

/** Action strings sent to WidgetTaskHandler when widget buttons are tapped. */
export const TOGGLE_LISTENING_ACTION = 'TOGGLE_LISTENING';
export const DECREMENT_CHUNK_ACTION = 'DECREMENT_CHUNK';
export const INCREMENT_CHUNK_ACTION = 'INCREMENT_CHUNK';

export interface FalseSpeechWidgetProps {
  status: WidgetStatus;
  fakePercent?: number | null;
  realPercent?: number | null;
  chunkSize?: number;
}

type Hex = `#${string}`;
const hex = (value: string): Hex => value as Hex;

const WIDGET_COLORS = {
  background: hex(colors.background), // #202734
  surface: hex('#2B3548'),
  title: hex(colors.text), // #FFFFFF
  subtle: hex('#C9D2E3'),
  button: hex(colors.accent), // #B7D894
  buttonText: hex(colors.textOnAccent), // #202734
  stopButton: hex('#ff96a1'),
};

const STATUS_COLOR: Record<WidgetStatus, Hex> = {
  IDLE: hex(colors.text),
  LISTENING: hex(colors.accent),
  SILENT: hex('#9CA3AF'),
  REAL: hex(colors.real), // #B7D894
  FAKE: hex(colors.fake), // #ff96a1
  UNCERTAIN: hex(colors.secondary),
};

const STATUS_LABEL: Record<WidgetStatus, string> = {
  IDLE: 'IDLE',
  LISTENING: 'LISTENING',
  SILENT: 'SILENT',
  REAL: 'FALSE (REAL)',
  FAKE: 'TRUE (FAKE)',
  UNCERTAIN: 'UNCERTAIN',
};

const STATUS_FONT_SIZE: Record<WidgetStatus, number> = {
  IDLE: 20,
  LISTENING: 16,
  SILENT: 18,
  REAL: 15,
  FAKE: 15,
  UNCERTAIN: 16,
};

export function FalseSpeechWidget({
  status,
  fakePercent = null,
  realPercent = null,
  chunkSize = 10,
}: FalseSpeechWidgetProps) {
  const isActive = status !== 'IDLE';
  const buttonLabel = isActive ? 'STOP' : 'START';
  const safeChunk = Math.max(1, Math.min(15, Math.round(chunkSize)));

  const hasPercentages =
    typeof fakePercent === 'number' && typeof realPercent === 'number';
  const subtitle = hasPercentages
    ? `Fake ${fakePercent.toFixed(0)}% | Real ${realPercent.toFixed(0)}%`
    : status === 'SILENT'
      ? 'No speech detected'
      : isActive
        ? 'Analysing live audio...'
        : 'Tap START to listen';

  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        flexDirection: 'column',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: WIDGET_COLORS.background,
        borderRadius: 16,
        padding: 10,
      }}
    >
      {/* Top: title */}
      <TextWidget
        text="FALSE SPEECH"
        style={{
          fontSize: 10,
          fontWeight: 'bold',
          color: WIDGET_COLORS.title,
        }}
      />

      {/* Center: verdict + percentages */}
      <FlexWidget
        style={{
          width: 'match_parent',
          flex: 1,
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <TextWidget
          text={STATUS_LABEL[status]}
          style={{
            fontSize: STATUS_FONT_SIZE[status],
            fontWeight: 'bold',
            color: STATUS_COLOR[status],
          }}
        />
        <TextWidget
          text={subtitle}
          style={{
            fontSize: 10,
            color: WIDGET_COLORS.subtle,
            marginTop: 2,
          }}
        />
      </FlexWidget>

      {/* Ruler-style chunk scale selector: [ - ]  | | 10s | |  [ + ] */}
      <FlexWidget
        style={{
          width: 'match_parent',
          height: 28,
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          backgroundColor: WIDGET_COLORS.surface,
          borderRadius: 8,
          paddingHorizontal: 6,
          marginBottom: 6,
        }}
      >
        <FlexWidget
          clickAction={DECREMENT_CHUNK_ACTION}
          style={{
            width: 24,
            height: 22,
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: WIDGET_COLORS.background,
            borderRadius: 6,
          }}
        >
          <TextWidget
            text="-"
            style={{
              fontSize: 14,
              fontWeight: 'bold',
              color: WIDGET_COLORS.button,
            }}
          />
        </FlexWidget>

        <TextWidget
          text={`| | ${safeChunk}s | |`}
          style={{
            fontSize: 11,
            fontWeight: 'bold',
            color: WIDGET_COLORS.title,
          }}
        />

        <FlexWidget
          clickAction={INCREMENT_CHUNK_ACTION}
          style={{
            width: 24,
            height: 22,
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: WIDGET_COLORS.background,
            borderRadius: 6,
          }}
        >
          <TextWidget
            text="+"
            style={{
              fontSize: 14,
              fontWeight: 'bold',
              color: WIDGET_COLORS.button,
            }}
          />
        </FlexWidget>
      </FlexWidget>

      {/* Bottom: full-width START / STOP button */}
      <FlexWidget
        clickAction={TOGGLE_LISTENING_ACTION}
        style={{
          width: 'match_parent',
          height: 34,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: isActive
            ? WIDGET_COLORS.stopButton
            : WIDGET_COLORS.button,
          borderRadius: 10,
        }}
      >
        <TextWidget
          text={buttonLabel}
          style={{
            fontSize: 14,
            fontWeight: 'bold',
            color: WIDGET_COLORS.buttonText,
          }}
        />
      </FlexWidget>
    </FlexWidget>
  );
}

export default FalseSpeechWidget;
