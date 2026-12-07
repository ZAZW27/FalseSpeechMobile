// src/screens/DashboardScreen.tsx
// Remote-control dashboard powered by the unified listeningController.
// Supports System Audio (Android 10+ MediaProjection for YouTube/Calls/Media) and Microphone,
// live SoundWave, clean Slider for chunk size (synced with the Widget's ruler scaler),
// live Notification Banner, and Website Portal link.

import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import Ionicons from 'react-native-vector-icons/Ionicons';
import Slider from '@react-native-community/slider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import PlayButton from '../components/PlayButton';
import SoundWave from '../components/SoundWave';
import RecordedAudioPanel from '../components/RecordedAudioPanel';
import SessionStatsModal from '../components/SessionStatsModal';
import MobileTutorialModal, {
  hasSeenMobileTutorial,
} from '../components/MobileTutorialModal';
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
import { WEB_APP_URL } from '../config';
import type { RootStackParamList } from '../config';
import { clearStoredSession } from '../services/authSession';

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

const DASHBOARD_TAB_KEY = '@false_speech/dashboard_tab';

const DashboardScreen: React.FC<Props> = ({ navigation }) => {
  const [snap, setSnap] = useState<LiveControllerSnapshot>(
    listeningController.getSnapshot(),
  );
  const [chunkDraft, setChunkDraft] = useState(snap.chunkSize);
  const [tutorialVisible, setTutorialVisible] = useState(false);
  const [statsVisible, setStatsVisible] = useState(false);
  const [inputPickerOpen, setInputPickerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'live' | 'recorded'>('live');
  const playBusyRef = useRef(false);

  useEffect(() => {
    hasSeenMobileTutorial().then(seen => {
      if (!seen) {
        setTutorialVisible(true);
      }
    });
    AsyncStorage.getItem(DASHBOARD_TAB_KEY)
      .then(saved => {
        if (saved === 'live' || saved === 'recorded') {
          setActiveTab(saved);
        }
      })
      .catch(() => {});
  }, []);

  const handleSelectTab = (tab: 'live' | 'recorded'): void => {
    if (isActive && tab === 'recorded') {
      return;
    }
    setActiveTab(tab);
    AsyncStorage.setItem(DASHBOARD_TAB_KEY, tab).catch(() => {});
  };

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
    if (playBusyRef.current) {
      return;
    }
    if (isActive) {
      playBusyRef.current = true;
      try {
        await listeningController.stop();
      } finally {
        playBusyRef.current = false;
      }
      return;
    }

    playBusyRef.current = true;
    try {
      const granted = await requestAudioAndNotificationPermissions();
      if (!granted) {
        return;
      }

      const res = await listeningController.start();
      if (!res.ok && res.error === 'SESSION_EXPIRED') {
        goToLogin();
      }
    } finally {
      playBusyRef.current = false;
    }
  };

  const handleSelectMode = (mode: AudioCaptureMode): void => {
    if (isActive) {
      return;
    }
    listeningController.setCaptureMode(mode);
    setInputPickerOpen(false);
  };

  const performLogout = async (): Promise<void> => {
    await listeningController.stopAndDismissNotification();
    await clearStoredSession(true);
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
    <SafeAreaView style={styles.safe} edges={['top']}>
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

      <View style={styles.bodyWrap}>
        {/* Top-right docked banner button (left-only border radius) to open Current Session Stats */}
        <TouchableOpacity
          style={styles.statsBannerBtn}
          onPress={() => setStatsVisible(true)}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Open current session statistics"
        >
          <Ionicons name="bar-chart-outline" size={18} color={colors.accent} />
          {snap.sessionChunks.length > 0 && (
            <View style={styles.statsBadge}>
              <Text style={styles.statsBadgeText}>
                {snap.sessionChunks.length > 99
                  ? '99+'
                  : snap.sessionChunks.length}
              </Text>
            </View>
          )}
        </TouchableOpacity>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Live | Recorded Mode Switcher (matches Web Dashboard) */}
        <View style={styles.tabRow}>
          <TouchableOpacity
            style={[styles.tabPill, activeTab === 'live' && styles.tabPillActive]}
            onPress={() => handleSelectTab('live')}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'live' }}
          >
            <View
              style={[
                styles.tabDot,
                activeTab === 'live' && styles.tabDotLive,
              ]}
            />
            <Text
              style={[
                styles.tabText,
                activeTab === 'live' && styles.tabTextActive,
              ]}
            >
              Live
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabPill,
              activeTab === 'recorded' && styles.tabPillActive,
              isActive && styles.modePillDisabled,
            ]}
            onPress={() => handleSelectTab('recorded')}
            disabled={isActive}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'recorded' }}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'recorded' && styles.tabTextActive,
              ]}
            >
              Recorded
            </Text>
          </TouchableOpacity>
        </View>

        {activeTab === 'recorded' ? (
          <RecordedAudioPanel />
        ) : (
          <>
        {/* Play button with real-time sound-reactive pulse rings */}
        <View style={styles.playWrap}>
          <PlayButton
            size="xl"
            playing={isActive}
            pulse={isActive}
            volume={snap.volume}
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

        {/* Cached Audio Input + AI Pop-up Alerts Toggle */}
        <View style={styles.prefsRow}>
          <View style={styles.prefCard}>
            <View style={styles.prefInfo}>
              <Text style={styles.prefLabel}>AUDIO INPUT</Text>
              <Text style={styles.prefValue}>
                {snap.captureMode === 'system' ? 'System Audio' : 'Microphone'}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.smallBtn, isActive && styles.modePillDisabled]}
              onPress={() => setInputPickerOpen(v => !v)}
              disabled={isActive}
              accessibilityRole="button"
              accessibilityLabel="Change audio input"
            >
              <Text style={styles.smallBtnText}>
                {inputPickerOpen ? 'Done' : 'Change'}
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[
              styles.alertToggleCard,
              snap.aiAlertsEnabled && styles.alertToggleActive,
            ]}
            onPress={() =>
              listeningController.setAiAlertsEnabled(!snap.aiAlertsEnabled)
            }
            accessibilityRole="switch"
            accessibilityState={{ checked: snap.aiAlertsEnabled }}
            accessibilityLabel="Toggle AI pop-up alerts"
          >
            <Text style={styles.prefLabel}>AI POP-UP ALERTS</Text>
            <Text
              style={[
                styles.alertToggleValue,
                snap.aiAlertsEnabled && styles.alertToggleValueOn,
              ]}
            >
              {snap.aiAlertsEnabled ? 'ON (3+ spikes)' : 'OFF'}
            </Text>
          </TouchableOpacity>
        </View>

        {inputPickerOpen && (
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
        )}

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
          </>
        )}

      </ScrollView>
      </View>

      {/* Fixed bottom-right Tutorial replay button */}
      <TouchableOpacity
        style={styles.tutorialFab}
        onPress={() => setTutorialVisible(true)}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Open mobile tutorial"
      >
        <Text style={styles.tutorialFabIcon}>?</Text>
        <Text style={styles.tutorialFabText}>Tutorial</Text>
      </TouchableOpacity>

      <SessionStatsModal
        visible={statsVisible}
        onClose={() => setStatsVisible(false)}
        sessionChunks={snap.sessionChunks}
        isListening={isActive}
        chunkSize={snap.chunkSize}
      />

      <MobileTutorialModal
        visible={tutorialVisible}
        onClose={() => setTutorialVisible(false)}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  bodyWrap: {
    flex: 1,
    position: 'relative',
  },
  statsBannerBtn: {
    position: 'absolute',
    top: spacing.md,
    right: 0,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: alpha(colors.backSecondary, 0.92),
    borderWidth: 1.5,
    borderRightWidth: 0,
    borderColor: alpha(colors.accent, 0.55),
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 16,
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
    paddingLeft: 14,
    paddingRight: 12,
    paddingVertical: 10,
    elevation: 6,
  },
  statsBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  statsBadgeText: {
    color: colors.textOnAccent,
    fontFamily: fonts.extrabold,
    fontSize: 10,
  },
  tabRow: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    backgroundColor: alpha(colors.card, 0.55),
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 4,
    marginBottom: spacing.lg,
    gap: 4,
  },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.full,
  },
  tabPillActive: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: alpha(colors.text, 0.18),
  },
  tabDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.textSubtle,
  },
  tabDotLive: {
    backgroundColor: colors.fake,
  },
  tabText: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
  },
  tabTextActive: {
    color: colors.text,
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
    color: colors.text,
  },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.lg,
    paddingBottom: 96,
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
  prefsRow: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  prefCard: {
    flex: 1.3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: alpha(colors.backSecondary, 0.4),
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  prefInfo: {
    flex: 1,
    paddingRight: spacing.xs,
  },
  prefLabel: {
    fontFamily: fonts.bold,
    fontSize: 10,
    color: colors.textSubtle,
    letterSpacing: 0.6,
  },
  prefValue: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    color: colors.text,
    marginTop: 2,
  },
  smallBtn: {
    borderWidth: 1,
    borderColor: alpha(colors.text, 0.25),
    backgroundColor: alpha(colors.text, 0.08),
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
  },
  smallBtnText: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.text,
  },
  alertToggleCard: {
    flex: 1,
    justifyContent: 'center',
    backgroundColor: alpha(colors.backSecondary, 0.4),
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  alertToggleActive: {
    borderColor: alpha(colors.accent, 0.55),
  },
  alertToggleValue: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    color: colors.textSubtle,
    marginTop: 2,
  },
  alertToggleValueOn: {
    color: colors.accent,
  },
  modeRow: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    gap: spacing.md,
    marginTop: spacing.sm,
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
    borderColor: alpha(colors.text, 0.45),
    backgroundColor: alpha(colors.text, 0.12),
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
    color: colors.text,
  },
  sliderCard: {
    alignSelf: 'stretch',
    marginTop: spacing.xl,
    backgroundColor: alpha(colors.backSecondary, 0.4),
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
    color: colors.textSubtle,
  },
  sliderValue: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.base,
    color: colors.text,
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
    borderColor: colors.border,
    backgroundColor: alpha(colors.backSecondary, 0.4),
  },
  webLinkText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.sm,
    color: colors.text,
    textAlign: 'center',
  },
  tutorialFab: {
    position: 'absolute',
    right: spacing.xl,
    bottom: spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.background,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radii.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    elevation: 6,
  },
  tutorialFabIcon: {
    fontFamily: fonts.extrabold,
    fontSize: fontSizes.xs,
    color: colors.accent,
  },
  tutorialFabText: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    color: colors.text,
  },
});

export default DashboardScreen;
