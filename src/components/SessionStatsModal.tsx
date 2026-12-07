// src/components/SessionStatsModal.tsx
// Floating modal showing current session statistics, daily quota, and live chunk log.

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import { api, formatDuration, UserProfile } from '../services/api';
import { SessionChunkLog } from '../services/listeningController';
import { alpha, colors, fonts, fontSizes, radii, spacing } from '../theme';

interface SessionStatsModalProps {
  visible: boolean;
  onClose: () => void;
  sessionChunks: SessionChunkLog[];
  isListening: boolean;
  chunkSize: number;
}

const SessionStatsModal: React.FC<SessionStatsModalProps> = ({
  visible,
  onClose,
  sessionChunks,
  isListening,
  chunkSize,
}) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loadingUser, setLoadingUser] = useState(false);

  useEffect(() => {
    if (!visible) {
      return;
    }
    let cancelled = false;
    setLoadingUser(true);
    api
      .getMe()
      .then(u => {
        if (!cancelled) {
          setUser(u);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setLoadingUser(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const stats = useMemo(() => {
    let ai = 0;
    let human = 0;
    let uncertain = 0;
    let peakFake = 0;
    for (const c of sessionChunks) {
      if (c.verdict === 'FAKE') {
        ai += 1;
      } else if (c.verdict === 'REAL') {
        human += 1;
      } else {
        uncertain += 1;
      }
      if (c.fakePercent > peakFake) {
        peakFake = c.fakePercent;
      }
    }
    return {
      total: sessionChunks.length,
      ai,
      human,
      uncertain,
      peakFake,
      estSeconds: sessionChunks.length * chunkSize,
    };
  }, [sessionChunks, chunkSize]);

  const quotaPct =
    user && user.quota_limit > 0
      ? Math.min(100, Math.round((user.quota_used / user.quota_limit) * 100))
      : 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <TouchableOpacity
        style={styles.backdrop}
        activeOpacity={1}
        onPress={onClose}
      >
        <TouchableOpacity
          activeOpacity={1}
          style={styles.card}
          onPress={() => {}}
        >
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.iconWrap}>
                <Ionicons
                  name="bar-chart-outline"
                  size={18}
                  color={colors.accent}
                />
              </View>
              <View>
                <Text style={styles.title}>Session Statistics</Text>
                <Text style={styles.subtitle}>
                  {isListening
                    ? 'Live session in progress'
                    : stats.total > 0
                      ? 'Latest listening session summary'
                      : 'No chunks recorded in current session'}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={onClose}
              accessibilityLabel="Close statistics modal"
            >
              <Ionicons name="close" size={20} color={colors.text} />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.body}
          >
            {/* Daily Quota Bar */}
            <View style={styles.quotaCard}>
              <View style={styles.quotaTop}>
                <Text style={styles.label}>DAILY QUOTA</Text>
                {loadingUser && !user ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Text style={styles.tierBadge}>
                    {(user?.tier || 'pro_max').replace('_', ' ').toUpperCase()}
                  </Text>
                )}
              </View>
              <View style={styles.quotaNums}>
                <Text style={styles.quotaMain}>
                  {formatDuration(user?.quota_used ?? 0)}
                  <Text style={styles.quotaLimit}>
                    {' '}
                    / {formatDuration(user?.quota_limit ?? 0)}
                  </Text>
                </Text>
                <Text style={styles.quotaPct}>{quotaPct}%</Text>
              </View>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.max(3, quotaPct)}%`,
                      backgroundColor:
                        quotaPct >= 90 ? colors.fake : colors.accent,
                    },
                  ]}
                />
              </View>
            </View>

            {/* 2x2 Current Session KPIs */}
            <View style={styles.grid}>
              <View style={styles.statBox}>
                <Text style={styles.label}>CHUNKS CHECKED</Text>
                <Text style={styles.statVal}>{stats.total}</Text>
                <Text style={styles.statSub}>
                  ~{formatDuration(stats.estSeconds)} screened
                </Text>
              </View>

              <View style={styles.statBox}>
                <Text style={styles.label}>PEAK AI RISK</Text>
                <Text
                  style={[
                    styles.statVal,
                    {
                      color:
                        stats.peakFake >= 50 ? colors.fake : colors.accent,
                    },
                  ]}
                >
                  {stats.peakFake.toFixed(1)}%
                </Text>
                <Text style={styles.statSub}>highest chunk score</Text>
              </View>

              <View style={styles.statBox}>
                <Text style={styles.label}>AI FLAGGED</Text>
                <Text style={[styles.statVal, { color: colors.fake }]}>
                  {stats.ai}
                </Text>
                <Text style={styles.statSub}>synthetic segments</Text>
              </View>

              <View style={styles.statBox}>
                <Text style={styles.label}>HUMAN VERIFIED</Text>
                <Text style={[styles.statVal, { color: colors.real }]}>
                  {stats.human}
                </Text>
                <Text style={styles.statSub}>
                  {stats.uncertain > 0
                    ? `${stats.uncertain} uncertain`
                    : 'authentic segments'}
                </Text>
              </View>
            </View>

            {/* Recent Chunks Mini Table */}
            <Text style={styles.sectionHeading}>CURRENT SESSION CHUNKS</Text>
            {sessionChunks.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  Press Play on Dashboard to see real-time chunk statistics here.
                </Text>
              </View>
            ) : (
              <View style={styles.logCard}>
                {sessionChunks.slice(0, 15).map(row => {
                  const color =
                    row.verdict === 'FAKE'
                      ? colors.fake
                      : row.verdict === 'REAL'
                        ? colors.real
                        : colors.secondary;
                  return (
                    <View key={row.id} style={styles.logRow}>
                      <Text style={styles.logChunk}>#{row.chunk}</Text>
                      <Text style={styles.logTime}>{row.time}</Text>
                      <Text style={[styles.logVerdict, { color }]}>
                        {row.verdict}
                      </Text>
                      <Text style={styles.logPct}>
                        {row.fakePercent.toFixed(1)}% AI
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}
          </ScrollView>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 14, 22, 0.78)',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    backgroundColor: colors.background,
    borderRadius: radii.xl,
    borderWidth: 1.5,
    borderColor: colors.border,
    maxHeight: '82%',
    overflow: 'hidden',
    elevation: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: radii.lg,
    backgroundColor: alpha(colors.accent, 0.14),
    borderWidth: 1,
    borderColor: alpha(colors.accent, 0.4),
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.lg,
  },
  subtitle: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: 1,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    backgroundColor: alpha(colors.card, 0.65),
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    padding: spacing.xl,
  },
  quotaCard: {
    backgroundColor: alpha(colors.card, 0.48),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  quotaTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  tierBadge: {
    color: colors.accent,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.6,
  },
  quotaNums: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 6,
    marginBottom: 8,
  },
  quotaMain: {
    color: colors.text,
    fontFamily: fonts.extrabold,
    fontSize: fontSizes.lg,
  },
  quotaLimit: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
  },
  quotaPct: {
    color: colors.textBody,
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
  },
  progressTrack: {
    height: 6,
    borderRadius: radii.full,
    backgroundColor: alpha(colors.text, 0.1),
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radii.full,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  statBox: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: alpha(colors.card, 0.42),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  statVal: {
    color: colors.text,
    fontFamily: fonts.extrabold,
    fontSize: fontSizes['2xl'],
    marginTop: 4,
  },
  statSub: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: 10,
    marginTop: 2,
  },
  sectionHeading: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
    marginBottom: spacing.sm,
  },
  emptyBox: {
    backgroundColor: alpha(colors.card, 0.35),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    alignItems: 'center',
  },
  emptyText: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    textAlign: 'center',
  },
  logCard: {
    backgroundColor: alpha(colors.card, 0.4),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: alpha(colors.border, 0.6),
  },
  logChunk: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    width: 34,
  },
  logTime: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: 11,
    flex: 1,
  },
  logVerdict: {
    fontFamily: fonts.bold,
    fontSize: 11,
    width: 78,
    textAlign: 'right',
  },
  logPct: {
    color: colors.textBody,
    fontFamily: fonts.medium,
    fontSize: 11,
    width: 68,
    textAlign: 'right',
  },
});

export default SessionStatsModal;
