import React, { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { alpha, colors, fonts, fontSizes, radii, sizes, spacing } from '../theme';

const TUTORIAL_SEEN_KEY = '@false_speech/mobile_tutorial_seen_v1';

const STEPS = [
  {
    title: 'Welcome to False Speech Mobile',
    body: 'Screen live calls, voice notes, and videos directly from your Android phone. Tap the Tutorial button in the bottom-right corner anytime to replay this walkthrough.',
  },
  {
    title: 'Start and Stop Screening',
    body: 'Tap the large Play button in the center to begin real-time AI voice detection. Watch the live sound wave and percentage readout update as each audio chunk is analyzed.',
  },
  {
    title: 'System Audio vs Microphone',
    body: 'Choose System Audio to listen directly to YouTube, WhatsApp, or meeting playback without room noise, or choose Microphone to screen external voices. Your choice is saved automatically.',
  },
  {
    title: 'Chunk Size and Home Screen Widget',
    body: 'Slide the Chunk Size control (1s to 15s) to balance faster verdicts against longer speech context. Add the 2x2 False Speech Widget to your home screen to start, stop, and scale chunks with one tap.',
  },
  {
    title: 'Pop-Up AI Alert Banner and Web History',
    body: 'When synthetic speech is detected while you are in another app, False Speech pops a high-priority heads-up alert banner at the top of your screen. Every session is saved to your Web Detection History for HR notes, risk timelines, and PDF exports.',
  },
];

interface Props {
  visible: boolean;
  onClose: () => void;
}

export const MobileTutorialModal: React.FC<Props> = ({ visible, onClose }) => {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (visible) {
      setStep(0);
    }
  }, [visible]);

  const isFirst = step === 0;
  const isLast = step >= STEPS.length - 1;
  const current = STEPS[step];

  const finish = (): void => {
    AsyncStorage.setItem(TUTORIAL_SEEN_KEY, 'true').catch(() => {});
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={finish}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.topRow}>
            <Text style={styles.stepLabel}>
              STEP {step + 1} OF {STEPS.length}
            </Text>
            <TouchableOpacity onPress={finish} activeOpacity={0.7}>
              <Text style={styles.skipText}>Skip</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.progressRow}>
            {STEPS.map((s, idx) => (
              <View
                key={s.title}
                style={[
                  styles.progressBar,
                  idx <= step ? styles.progressBarActive : null,
                ]}
              />
            ))}
          </View>

          <Text style={styles.title}>{current.title}</Text>
          <Text style={styles.body}>{current.body}</Text>

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.backBtn, isFirst && styles.disabledBtn]}
              disabled={isFirst}
              onPress={() => setStep(prev => Math.max(0, prev - 1))}
              activeOpacity={0.8}
            >
              <Text style={styles.backText}>Back</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.nextBtn}
              onPress={() => {
                if (isLast) {
                  finish();
                } else {
                  setStep(prev => prev + 1);
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.nextText}>{isLast ? 'Finish' : 'Next'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

export async function hasSeenMobileTutorial(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(TUTORIAL_SEEN_KEY)) === 'true';
  } catch {
    return false;
  }
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 14, 22, 0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing['2xl'],
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.background,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radii.xl,
    padding: spacing.xl,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepLabel: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    color: colors.textSubtle,
    letterSpacing: 0.8,
  },
  skipText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.xs,
    color: colors.textSubtle,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: spacing.md,
  },
  progressBar: {
    flex: 1,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: alpha(colors.text, 0.14),
  },
  progressBarActive: {
    backgroundColor: colors.accent,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.lg,
    color: colors.text,
    marginTop: spacing.lg,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.sm,
    lineHeight: 20,
    color: colors.textBody,
    marginTop: spacing.sm,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xl,
  },
  backBtn: {
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  disabledBtn: {
    opacity: 0.35,
  },
  backText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.sm,
    color: colors.textBody,
  },
  nextBtn: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
  },
  nextText: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
    color: colors.background,
  },
});

export default MobileTutorialModal;
