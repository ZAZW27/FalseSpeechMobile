// src/components/SoundWave.tsx
// Live sound wave + horizontal volume meter ported from Web VolumeMeter.vue.
// Turns muted gray when volume < 5 (silent) and lime green (#B7D894) when voice is detected.

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { alpha, colors, fonts, fontSizes, radii, sizes, spacing } from '../theme';

export interface SoundWaveProps {
  /** Normalized microphone volume from 0 to 100. */
  volume: number;
  /** Whether the session is actively listening. */
  active: boolean;
  /** Threshold under which the bar is treated as silent (matches Web VolumeMeter.vue). */
  silentBelow?: number;
}

// 15 symmetric bar multipliers to give an organic sound-wave silhouette.
const BAR_WEIGHTS = [
  0.28, 0.45, 0.62, 0.78, 0.92, 0.7, 0.98, 1.0, 0.95, 0.72, 0.9, 0.76, 0.6,
  0.42, 0.25,
];
const MAX_BAR_HEIGHT = 42;
const MIN_BAR_HEIGHT = 5;

const SoundWave: React.FC<SoundWaveProps> = ({
  volume,
  active,
  silentBelow = 5,
}) => {
  const clamped = Math.max(0, Math.min(100, Number(volume) || 0));
  const isSilent = !active || clamped < silentBelow;
  const fillColor = isSilent ? alpha(colors.muted, 0.35) : colors.accent;

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>Audio input</Text>
        <Text style={[styles.badge, !isSilent && styles.badgeActive]}>
          {!active ? 'IDLE' : isSilent ? 'SILENT' : 'ACTIVE'}
        </Text>
      </View>

      {/* Multi-bar live sound wave */}
      <View style={styles.waveRow}>
        {BAR_WEIGHTS.map((weight, index) => {
          const scaled = active
            ? MIN_BAR_HEIGHT +
              (clamped / 100) * (MAX_BAR_HEIGHT - MIN_BAR_HEIGHT) * weight
            : MIN_BAR_HEIGHT;
          return (
            <View
              key={index}
              style={[
                styles.bar,
                {
                  height: Math.max(MIN_BAR_HEIGHT, Math.round(scaled)),
                  backgroundColor: fillColor,
                },
              ]}
            />
          );
        })}
      </View>

      {/* Horizontal volume meter (matches VolumeMeter.vue) */}
      <View style={styles.meterTrack}>
        <View
          style={[
            styles.meterFill,
            {
              width: `${active ? clamped : 0}%`,
              backgroundColor: fillColor,
            },
          ]}
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignSelf: 'stretch',
    marginTop: spacing.xl,
    backgroundColor: alpha(colors.backSecondary, 0.3),
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.xl,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  label: {
    fontFamily: fonts.medium,
    fontSize: fontSizes.xs,
    color: colors.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  badge: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    color: colors.waiting,
  },
  badgeActive: {
    color: colors.accent,
  },
  waveRow: {
    height: MAX_BAR_HEIGHT + 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    marginBottom: spacing.md,
  },
  bar: {
    width: 6,
    borderRadius: radii.full,
  },
  meterTrack: {
    height: 10,
    borderRadius: radii.full,
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    backgroundColor: alpha(colors.white, 0.08),
    overflow: 'hidden',
  },
  meterFill: {
    height: '100%',
    borderRadius: radii.full,
  },
});

export default SoundWave;
