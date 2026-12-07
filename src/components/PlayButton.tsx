// src/components/PlayButton.tsx
// React Native port of PlayButton.vue (circular lime button with pulse ring + glow).
//
// Dependencies (bare workflow):
//   npm i react-native-linear-gradient react-native-vector-icons
//   npm i -D @types/react-native-vector-icons
//   - react-native-vector-icons: add to android/app/build.gradle
//       apply from: file("../../node_modules/react-native-vector-icons/fonts.gradle")
//   - then rebuild the app (npx react-native run-android)

import React, { useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  StyleProp,
  StyleSheet,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { alpha, colors, gradients } from '../theme';

export type PlayButtonSize = 'sm' | 'md' | 'lg' | 'xl';

interface SizeConfig {
  dim: number; // wrapper size
  ring: number; // inset of the inner ring from the wrapper edge
  disc: number; // inset of the gradient disc from the wrapper edge
  icon: number; // icon size
  glowBlur: number; // blur radius of the glow (CSS box-shadow blur)
  glowAlpha: number; // glow opacity (rgba alpha in the CSS)
}

// Mirrors the `sizes` map in PlayButton.vue (mobile breakpoint values).
const SIZES: Record<PlayButtonSize, SizeConfig> = {
  sm: {
    dim: 104,
    ring: 104 * 0.1,
    disc: 104 * 0.2,
    icon: 24,
    glowBlur: 28,
    glowAlpha: 0.45,
  },
  md: { dim: 96, ring: 12, disc: 24, icon: 26, glowBlur: 32, glowAlpha: 0.45 },
  lg: {
    dim: 94,
    ring: 94 * 0.1,
    disc: 94 * 0.2,
    icon: 30,
    glowBlur: 32,
    glowAlpha: 0.45,
  },
  xl: {
    dim: 200,
    ring: 200 * 0.1,
    disc: 200 * 0.2,
    icon: 64,
    glowBlur: 90,
    glowAlpha: 0.55,
  },
};

// Android has no CSS box-shadow glow (elevation shadows are grey and
// version-dependent), so the glow is faked with soft concentric translucent
// circles behind the disc. Each layer: how far it extends past the disc
// (fraction of glowBlur) and how strong it is (fraction of glowAlpha).
const GLOW_LAYERS: ReadonlyArray<{ spread: number; strength: number }> = [
  { spread: 1.0, strength: 0.15 },
  { spread: 0.65, strength: 0.3 },
  { spread: 0.3, strength: 0.5 },
];

export interface PlayButtonProps {
  /** 'sm' | 'md' | 'lg' | 'xl' (default 'lg') */
  size?: PlayButtonSize;
  /** Swaps the play icon for a stop icon. */
  playing?: boolean;
  /** Pulsing outer ring (default true; Dashboard ties it to `playing`). */
  pulse?: boolean;
  /** Live audio volume (0..100) driving real-time bang-bang reactive ring expansion. */
  volume?: number;
  /** Accessibility label. */
  label?: string;
  /** Replaces Vue's @click. */
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

interface GlowLayer {
  key: string;
  style: ViewStyle;
}

const PlayButton: React.FC<PlayButtonProps> = ({
  size = 'lg',
  playing = false,
  pulse = true,
  volume = 0,
  label = 'Start listening',
  onPress,
  disabled = false,
  style,
}) => {
  const s = SIZES[size] ?? SIZES.lg;

  const pulseAnim = useRef(new Animated.Value(0)).current; // ambient pulse ring
  const volumeAnim = useRef(new Animated.Value(0)).current; // real-time sound-reactive bang-bang scale
  const pressAnim = useRef(new Animated.Value(1)).current; // tap feedback

  // Fast punchy response to live audio volume (0..100)
  useEffect(() => {
    const normalized = playing ? Math.min(1, Math.max(0, volume / 75)) : 0;
    Animated.timing(volumeAnim, {
      toValue: normalized,
      duration: normalized > 0.15 ? 55 : 140,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [playing, volume, volumeAnim]);

  const reactiveOuterScale = volumeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.38],
  });
  const reactiveOuterOpacity = volumeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.35, 0.95],
  });
  const reactiveInnerScale = volumeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.2],
  });
  const reactiveDiscScale = volumeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.06],
  });

  // @keyframes pulse-ring: scale 1 -> 1.25, opacity .5 -> 0, 2.4s ease-out, infinite
  useEffect(() => {
    if (!pulse) {
      pulseAnim.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 2400,
        easing: Easing.bezier(0, 0, 0.58, 1), // CSS ease-out
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, pulseAnim]);

  const pulseScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.25],
  });
  const pulseOpacity = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.5, 0],
  });

  const animatePress = (toValue: number): void => {
    Animated.spring(pressAnim, {
      toValue,
      friction: 6,
      tension: 160,
      useNativeDriver: true,
    }).start();
  };

  const discSize = s.dim - s.disc * 2;

  const glowLayers = useMemo<GlowLayer[]>(
    () =>
      GLOW_LAYERS.map(({ spread, strength }, i) => {
        const extra = s.glowBlur * spread;
        const layerSize = discSize + extra * 2;
        return {
          key: `glow-${i}`,
          style: {
            position: 'absolute',
            width: layerSize,
            height: layerSize,
            borderRadius: layerSize / 2,
            top: s.disc - extra,
            left: s.disc - extra,
            backgroundColor: alpha(colors.playGlow, s.glowAlpha * strength),
          },
        };
      }),
    [s, discSize],
  );

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: playing, disabled }}
      activeOpacity={0.9}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => animatePress(0.95)}
      onPressOut={() => animatePress(1)}
      style={[
        { width: s.dim, height: s.dim, borderRadius: s.dim / 2 },
        styles.wrap,
        style,
      ]}
    >
      {/* Pulsing outer ring: border-lime-400/40 */}
      {pulse && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.fill,
            styles.pulseRing,
            {
              borderRadius: s.dim / 2,
              opacity: pulseOpacity,
              transform: [{ scale: pulseScale }],
            },
          ]}
        />
      )}

      {/* Sound-reactive Outer Bass Ring (expands & glows dynamically to live audio) */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.fill,
          styles.outerRing,
          {
            borderRadius: s.dim / 2,
            opacity: playing ? reactiveOuterOpacity : 1,
            transform: [{ scale: reactiveOuterScale }],
          },
        ]}
      />

      {/* Sound-reactive Inner Punch Ring */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.innerRing,
          {
            top: s.ring,
            left: s.ring,
            right: s.ring,
            bottom: s.ring,
            borderRadius: s.dim / 2,
            transform: [{ scale: reactiveInnerScale }],
          },
        ]}
      />

      {/* Glow */}
      {glowLayers.map(layer => (
        <View key={layer.key} pointerEvents="none" style={layer.style} />
      ))}

      {/* Gradient disc with icon (subtly thumps with voice peaks) */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.disc,
          {
            top: s.disc,
            left: s.disc,
            width: discSize,
            height: discSize,
            borderRadius: discSize / 2,
            transform: [{ scale: Animated.multiply(pressAnim, reactiveDiscScale) }],
          },
        ]}
      >
        <LinearGradient
          colors={gradients.playDisc.colors}
          start={gradients.playDisc.start}
          end={gradients.playDisc.end}
          style={[StyleSheet.absoluteFill, { borderRadius: discSize / 2 }]}
        />
        <Ionicons
          name={playing ? 'stop' : 'play'}
          size={s.icon}
          color={colors.playIcon}
          // Vue nudges the icon right by 3px (translate-x-0.75) to optically
          // centre the play triangle; the stop square is already centred.
          style={playing ? undefined : styles.playNudge}
        />
      </Animated.View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  wrap: {
    // rounded-full shrink-0; Android doesn't clip children, so glow/pulse can
    // extend past the wrapper edge just like in the browser.
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  pulseRing: {
    borderWidth: 1,
    borderColor: colors.playRing,
  },
  outerRing: {
    borderWidth: 1,
    borderColor: colors.playOuterBorder,
    backgroundColor: colors.playOuterFill,
  },
  innerRing: {
    position: 'absolute',
    borderWidth: 1,
    borderColor: colors.playInnerBorder,
    backgroundColor: colors.playInnerFill,
  },
  disc: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playNudge: {
    transform: [{ translateX: 3 }],
  },
});

export default PlayButton;
