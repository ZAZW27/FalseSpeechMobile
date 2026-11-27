// src/theme.ts
// Design tokens ported from the Vue app's style.css (@theme block), the landing
// page (hero / about / subscription) and PlayButton.vue.
// Reuse this file across every screen: import {colors, fonts, fontSizes, ...}.

import type { TextStyle } from 'react-native';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** '#B7D894' + 0.4 -> 'rgba(183,216,148,0.4)'  (Tailwind's `color/40` syntax) */
export const alpha = (hex: string, opacity: number): string => {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map(c => c + c)
          .join('')
      : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${opacity})`;
};

/** Tailwind `tracking-tight` is -0.025em; React Native needs absolute px. */
export const tracking = (fontSize: number, em: number = -0.025): number =>
  fontSize * em;

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

const base = {
  // @theme tokens from style.css
  backPrime: '#202734', // --color-back-prime      (app background)
  backSecondary: '#36415A', // --color-back-secondary  (cards / borders)
  brandGreen: '#B7D894', // --color-brand-green     (accent)
  secondary: '#E0F8C7', // --color-secondary       (soft lime, subtitles)
  danger: '#ff96a1', // --color-danger
  muted: '#E5E5E5', // --color-muted           (body text)
  surfaceLight: '#f3f7ff', // --color-surface-light   (pricing section)

  // Landing page backgrounds
  heroFrom: '#16181c', // hero gradient: from-[#16181c]
  heroVia: '#1d2739', // via-[#1d2739]  (also the About section bg)
  heroTo: '#36415A', // to-[#36415A]

  white: '#FFFFFF', // body text-white

  // Tailwind lime shades used by PlayButton.vue
  lime200: '#d9f99d',
  lime300: '#bef264',
  lime400: '#a3e635',
};

export const colors = {
  ...base,

  // Semantic aliases (use these in screens)
  background: base.backPrime,
  card: base.backSecondary,
  border: base.backSecondary,
  accent: base.brandGreen,

  text: base.white,
  textBody: base.muted, // `text-muted`
  textSubtle: alpha(base.secondary, 0.7), // `text-secondary/70` (topbar subtitle)
  textOnAccent: base.backPrime, // dark text on lime buttons

  // Decorative blobs from hero.vue
  blobTop: '#2f394a87',
  blobBottom: '#525d7677',
  watermark: alpha(base.white, 0.04), // giant "False Speech" watermark

  // Detection result colors (Dashboard: REAL / FAKE / WAITING)
  real: base.brandGreen,
  fake: base.danger,
  waiting: alpha(base.muted, 0.6),

  // Play button (PlayButton.vue)
  playRing: alpha(base.lime400, 0.4), // border-lime-400/40 (pulse ring)
  playOuterBorder: alpha(base.lime300, 0.3), // border-lime-300/30
  playOuterFill: alpha(base.lime200, 0.05), // bg-lime-200/5
  playInnerBorder: alpha(base.lime300, 0.4), // border-lime-300/40
  playInnerFill: alpha(base.lime200, 0.1), // bg-lime-200/10
  playGlow: '#B6F23C', // rgb(182,242,60) used by the glow shadows
  // text-mist-800/80 -> approximated with back-prime (mist palette not in the CSS you sent)
  playIcon: alpha(base.backPrime, 0.8),
};

export type ThemeColors = typeof colors;

// Gradients are shaped to spread straight into <LinearGradient {...gradient} />
export interface GradientSpec {
  colors: string[];
  start: { x: number; y: number };
  end: { x: number; y: number };
}

// Gradient used on the play-button disc: bg-linear-to-br from / via / to
export const gradients: Record<
  'playDisc' | 'hero' | 'accentText',
  GradientSpec
> = {
  playDisc: {
    colors: ['#c0f38a', '#b6dd8c', '#d8ebc4'],
    start: { x: 0, y: 0 }, // top-left
    end: { x: 1, y: 1 }, // bottom-right
  },
  hero: {
    colors: [base.heroFrom, base.heroVia, base.heroTo],
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
  // `from-brand-green to-secondary` headline highlight
  accentText: {
    colors: [base.brandGreen, base.secondary],
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
  },
};

// ---------------------------------------------------------------------------
// Typography  (Plus Jakarta Sans 400 / 500 / 600 / 700 / 800)
// ---------------------------------------------------------------------------
// React Native on Android can't combine a custom font with fontWeight reliably,
// so each weight is its own family. These names MUST match the .ttf file names
// placed in android/app/src/main/assets/fonts/ (e.g. PlusJakartaSans-Bold.ttf).
// If the files aren't there yet, Android silently falls back to the system font.

export const fonts = {
  regular: 'PlusJakartaSans-Regular', // 400
  medium: 'PlusJakartaSans-Medium', // 500
  semibold: 'PlusJakartaSans-SemiBold', // 600
  bold: 'PlusJakartaSans-Bold', // 700
  extrabold: 'PlusJakartaSans-ExtraBold', // 800 (page titles: font-extrabold)
} as const;

// Tailwind text scale (px == dp here)
export const fontSizes = {
  xs: 12,
  sm: 14, // subtitles, captions
  base: 16, // body
  lg: 18,
  xl: 20, // CTA label
  '2xl': 24,
  '3xl': 30, // "Dashboard" title
  '4xl': 36, // hero h1 (mobile)
  '5xl': 48,
  '6xl': 60,
  display: 72, // huge REAL / FAKE / WAITING readout on the Dashboard
} as const;

export const lineHeights = {
  tight: 1.08, // hero h1  leading-[1.08]
  snug: 1.25,
  normal: 1.5,
  relaxed: 1.625, // body paragraphs
} as const;

// Keeps autocomplete on the keys while checking every entry is a valid TextStyle.
const textStyles = <T extends Record<string, TextStyle>>(styles: T): T =>
  styles;

// Ready-made text styles
export const typography = textStyles({
  title: {
    fontFamily: fonts.extrabold,
    fontSize: fontSizes['3xl'],
    color: colors.text,
    letterSpacing: tracking(fontSizes['3xl']),
  },
  heading: {
    fontFamily: fonts.extrabold,
    fontSize: fontSizes['4xl'],
    lineHeight: fontSizes['4xl'] * lineHeights.tight,
    color: colors.text,
    letterSpacing: tracking(fontSizes['4xl']),
  },
  subtitle: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.sm,
    color: colors.textSubtle,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.base,
    lineHeight: fontSizes.base * lineHeights.relaxed,
    color: colors.textBody,
  },
  label: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.xl,
    color: colors.text,
  },
  caption: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.sm,
    color: colors.textBody,
  },
  display: {
    fontFamily: fonts.extrabold,
    fontSize: fontSizes.display,
    letterSpacing: tracking(fontSizes.display),
    color: colors.text,
  },
});

// ---------------------------------------------------------------------------
// Spacing & radii (Tailwind 4px grid)
// ---------------------------------------------------------------------------

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20, // gap-5
  '2xl': 24, // px-6 page gutter
  '3xl': 32,
  '4xl': 40, // mt-10
  '5xl': 48, // mt-12
  '6xl': 64,
} as const;

// NOTE: card/input radii aren't visible in the files you sent (they live in
// AnalysisCard / PricingCard / form components), so these are sensible defaults.
// Tell me the real values (rounded-xl? 2xl?) and I'll adjust them in one place.
export const radii = {
  sm: 8,
  md: 12, // inputs, buttons
  lg: 16,
  xl: 24, // cards
  full: 9999, // rounded-full (PlayButton, pills)
} as const;

export const sizes = {
  inputHeight: 52,
  buttonHeight: 52,
  borderWidth: 1,
} as const;

// ---------------------------------------------------------------------------
// Default export so both styles work:
//   import theme from '../theme'   |   import { colors } from '../theme'
// ---------------------------------------------------------------------------

const theme = {
  colors,
  gradients,
  fonts,
  fontSizes,
  lineHeights,
  typography,
  spacing,
  radii,
  sizes,
  alpha,
  tracking,
};

export type Theme = typeof theme;

export default theme;
