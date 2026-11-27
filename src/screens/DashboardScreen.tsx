// src/screens/DashboardScreen.tsx
// Remote-control dashboard powered by the unified listeningController.
// Supports System Audio (Android 10+ MediaProjection for YouTube/Calls/Media) and Microphone,
// live SoundWave, clean Slider for chunk size (synced with the Widget's ruler scaler),
// live Notification Banner, and Website Portal link.

import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Slider from '@react-native-community/slider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import PlayButton from '../components/PlayButton';
import SoundWave from '../components/SoundWave';
import {
  AudioCaptureMode,
  LiveControllerSnapshot,
  MAX_CHUNK_SECONDS,
  MIN_CHUNK_SECONDS,
  Verdict,
  listeningController,
} from '../services/listeningController';
import {
  alpha,
  colors,
  fonts,
  fontSizes,
  radii,
  sizes,
  spacing,
  tracking,
  typography,
} from '../theme';
import { STORAGE_KEYS, WEB_APP_URL } from '../config';
import type { RootStackParamList } from '../config';

type Props = NativeStackScreenProps<RootStackParamList, 'Dashboard'>;

const VERDICT_COLOR: Record<Verdict, string> = {
  WAITING: colors.waiting,
  SILENT: colors.waiting,
  REAL: colors.real,
  FAKE: colors.fake,
  UNCERTAIN: colors.secondary,
};

const VERDICT_LABEL: Record<Verdict, string> = {
  WAITING: 'WAITING',
  SILENT: 'SILENT',
  REAL: 'FALSE (REAL)',
  FAKE: 'TRUE (FAKE)',
  UNCERTAIN: 'UNCERTAIN',
};

const requestAudioAndNotificationPermissions = async (): Promise<boolean> => {
  if (Platform.OS !== 'android') {
    return true;
  }
  try {
    const micResult = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      {
        title: 'Audio capture access',
        message:
          'False Speech needs audio permission to capture system playback or microphone audio.',
        buttonPositive: 'Allow',
        buttonNegative: 'Deny',
      },
    );

    if (micResult !== PermissionsAndroid.RESULTS.GRANTED) {
      if (micResult === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
        Alert.alert(
          'Audio permission blocked',
          'Enable the microphone permission for False Speech in your phone settings.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open settings', onPress: () => Linking.openSettings() },
          ],
        );
      } else {
        Alert.alert('Permission required', 'Listening needs audio access.');
      }
      return false;
    }

    if (
      typeof Platform.Version === 'number' &&
      Platform.Version >= 33 &&
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
    ) {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        {
          title: 'Live detection banner',
          message:
            'Allow notifications to display live AI detection percentages while listening.',
          buttonPositive: 'Allow',
          buttonNegative: 'Not now',
        },
      );
    }

    return true;
  } catch (error) {
    console.warn('[Dashboard] Permission request failed', error);
    return false;
  }
};

const DashboardScreen: React.FC<Props> = ({ navigation }) => {
  const [snap, setSnap] = useState<LiveControllerSnapshot>(
    listeningController.getSnapshot(),
  );
  const [chunkDraft, setChunkDraft] = useState(snap.chunkSize);

  const goToLogin = useCallback((): void => {
    navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
  }, [navigation]);

  useEffect(() => {
    let prevError: string | null = null;
    return listeningController.subscribe(next => {
      setSnap(next);
      setChunkDraft(next.chunkSize);
      if (next.lastError && next.lastError !== prevError) {
        prevError = next.lastError;
        Alert.alert('False Speech', next.lastError);
      } else if (!next.lastError) {
        prevError = null;
      }
    });
  }, []);

  const isActive = snap.session !== 'idle';

  const handlePlayPress = async (): Promise<void> => {
    if (isActive) {
      await listeningController.stop();
      return;
    }

    const granted = await requestAudioAndNotificationPermissions();
    if (!granted) {
      return;
    }

    const res = await listeningController.start();
    if (!res.ok && res.error === 'SESSION_EXPIRED') {
      goToLogin();
    }
  };

  const handleSelectMode = (mode: AudioCaptureMode): void => {
    if (isActive) {
      return;
    }
    listeningController.setCaptureMode(mode);
  };

  const performLogout = async (): Promise<void> => {
    await listeningController.stop();
    try {
      await AsyncStorage.removeItem(STORAGE_KEYS.accessToken);
    } catch (error) {
      console.warn('[Dashboard] Failed to clear session', error);
    }
    goToLogin();
  };

  // UC-03 / SC-03: Confirmation dialog (Cancel / Log out) before ending session
  const handleLogout = (): void => {
    Alert.alert(
      'Log out',
      'Are you sure you want to log out? Active listening will be stopped.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log out',
          style: 'destructive',
          onPress: () => {
            performLogout().catch(() => {});
          },
        },
      ],
    );
  };

  const handleOpenWebsite = (): void => {
    Linking.openURL(WEB_APP_URL).catch(() => {
      Alert.alert(
        'Unable to open browser',
        `Visit ${WEB_APP_URL} in your browser.`,
      );
    });
  };

  const hasPercentages =
    typeof snap.fakePercent === 'number' &&
    typeof snap.realPercent === 'number';

  return (
    <SafeAreaView style={styles.safe}>
      {/* Navbar */}
      <View style={styles.navbar}>
        <Text style={styles.brand}>False Speech</Text>
        <TouchableOpacity
          style={styles.logoutButton}
          onPress={handleLogout}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Logout"
        >
          <Text style={styles.logoutText}>Logout</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Play button */}
        <View style={styles.playWrap}>
          <PlayButton
            size="xl"
            playing={isActive}
            pulse={isActive}
            label={isActive ? 'Stop listening' : 'Start listening'}
            onPress={handlePlayPress}
          />
        </View>

        {/* Verdict */}
        <Text
          style={[styles.verdict, { color: VERDICT_COLOR[snap.verdict] }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {VERDICT_LABEL[snap.verdict]}
        </Text>

        {/* Percentages or Silent / Connection Hint */}
        <View style={styles.percentRow}>
          {hasPercentages ? (
            <Text style={styles.percent}>
              Fake: {snap.fakePercent!.toFixed(1)}% | Real:{' '}
              {snap.realPercent!.toFixed(1)}%
            </Text>
          ) : (
            <Text style={styles.statusHint}>
              {snap.statusHint ||
                (isActive ? 'Listening...' : 'Tap play to start')}
            </Text>
          )}
        </View>

        {/* Capture Source Selector: System Audio (YouTube/Apps) vs Microphone */}
        <View style={styles.modeRow}>
          <TouchableOpacity
            style={[
              styles.modePill,
              snap.captureMode === 'system' && styles.modePillActive,
              isActive && styles.modePillDisabled,
            ]}
            onPress={() => handleSelectMode('system')}
            disabled={isActive}
            accessibilityRole="button"
            accessibilityLabel="System Audio"
          >
            <Text
              style={[
                styles.modePillText,
                snap.captureMode === 'system' && styles.modePillTextActive,
              ]}
            >
              System Audio
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.modePill,
              snap.captureMode === 'mic' && styles.modePillActive,
              isActive && styles.modePillDisabled,
            ]}
            onPress={() => handleSelectMode('mic')}
            disabled={isActive}
            accessibilityRole="button"
            accessibilityLabel="Microphone"
          >
            <Text
              style={[
                styles.modePillText,
                snap.captureMode === 'mic' && styles.modePillTextActive,
              ]}
            >
              Microphone
            </Text>
          </TouchableOpacity>
        </View>

        {/* Live Sound Wave Visualizer */}
        <SoundWave volume={snap.volume} active={isActive} />

        {/* Clean Chunk Size Slider (synced with Widget ruler scaler) */}
        <View style={styles.sliderCard}>
          <View style={styles.sliderHeader}>
            <Text style={styles.sliderLabel}>Chunk size</Text>
            <Text style={styles.sliderValue}>{chunkDraft}s</Text>
          </View>
          <Slider
            style={styles.slider}
            minimumValue={MIN_CHUNK_SECONDS}
            maximumValue={MAX_CHUNK_SECONDS}
            step={1}
            value={snap.chunkSize}
            onValueChange={value => setChunkDraft(Math.round(value))}
            onSlidingComplete={value => {
              const rounded = Math.round(value);
              setChunkDraft(rounded);
              listeningController.setChunkSize(rounded).catch(() => {});
            }}
            minimumTrackTintColor={colors.accent}
            maximumTrackTintColor={colors.border}
            thumbTintColor={colors.accent}
            accessibilityLabel="Chunk size in seconds"
          />
          <Text style={styles.sliderHint}>
            Audio is analysed in {chunkDraft}-second chunks (synced with widget).
          </Text>
        </View>

        {/* Link to Web Portal for Payments, Profile & Full History (SRS 1.3) */}
        <TouchableOpacity
          style={styles.webLinkButton}
          onPress={handleOpenWebsite}
          activeOpacity={0.8}
          accessibilityRole="link"
          accessibilityLabel="Manage plan, billing and history on website"
        >
          <Text style={styles.webLinkText}>
            Manage plan, billing &amp; history on Web ↗
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  navbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.lg,
    borderBottomWidth: sizes.borderWidth,
    borderBottomColor: colors.border,
  },
  brand: {
    fontFamily: fonts.extrabold,
    fontSize: fontSizes['2xl'],
    color: colors.text,
    letterSpacing: tracking(fontSizes['2xl']),
  },
  logoutButton: {
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  logoutText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.sm,
    color: colors.accent,
  },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.lg,
  },
  playWrap: {
    paddingVertical: 24,
    paddingHorizontal: 48,
  },
  verdict: {
    fontFamily: fonts.extrabold,
    fontSize: fontSizes['4xl'],
    letterSpacing: tracking(fontSizes['4xl']),
    textAlign: 'center',
  },
  percentRow: {
    minHeight: fontSizes.lg * 1.5,
    marginTop: spacing.sm,
    justifyContent: 'center',
  },
  percent: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.lg,
    color: colors.textBody,
    textAlign: 'center',
  },
  statusHint: {
    fontFamily: fonts.medium,
    fontSize: fontSizes.sm,
    color: colors.textSubtle,
    textAlign: 'center',
  },
  modeRow: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    gap: spacing.md,
    marginTop: spacing.lg,
  },
  modePill: {
    flex: 1,
    height: 42,
    borderRadius: radii.md,
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    backgroundColor: alpha(colors.backSecondary, 0.25),
    alignItems: 'center',
    justifyContent: 'center',
  },
  modePillActive: {
    borderColor: colors.accent,
    backgroundColor: alpha(colors.accent, 0.14),
  },
  modePillDisabled: {
    opacity: 0.5,
  },
  modePillText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.sm,
    color: colors.textSubtle,
  },
  modePillTextActive: {
    color: colors.accent,
  },
  sliderCard: {
    alignSelf: 'stretch',
    marginTop: spacing.xl,
    backgroundColor: alpha(colors.backSecondary, 0.35),
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
  },
  sliderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sliderLabel: {
    fontFamily: fonts.medium,
    fontSize: fontSizes.sm,
    color: colors.textBody,
  },
  sliderValue: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.base,
    color: colors.accent,
  },
  slider: {
    width: '100%',
    height: 40,
    marginTop: spacing.xs,
  },
  sliderHint: {
    ...typography.caption,
    fontSize: fontSizes.xs,
    color: colors.textSubtle,
  },
  webLinkButton: {
    marginTop: spacing.xl,
    marginBottom: spacing.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.full,
    borderWidth: sizes.borderWidth,
    borderColor: alpha(colors.accent, 0.4),
    backgroundColor: alpha(colors.accent, 0.08),
  },
  webLinkText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.sm,
    color: colors.accent,
    textAlign: 'center',
  },
});

export default DashboardScreen;
