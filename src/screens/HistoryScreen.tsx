// src/screens/HistoryScreen.tsx
// Full mobile Detection History with search, verdict filters, pull-to-refresh,
// expandable session detail modal (risk timeline, HR notes, share link, delete).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {
  api,
  DetectionSession,
  DetectionSessionDetail,
  extractApiError,
  formatDuration,
  formatShortDate,
} from '../services/api';
import { WEB_APP_URL } from '../config';
import {
  alpha,
  colors,
  fonts,
  fontSizes,
  radii,
  spacing,
  tracking,
} from '../theme';

interface HistoryScreenProps {
  onSessionExpired: () => void;
}

type VerdictFilter = 'all' | 'fake' | 'real' | 'mixed';

const normalizeVerdict = (raw: string): 'fake' | 'real' | 'mixed' => {
  const v = (raw || '').toLowerCase();
  if (v.includes('fake') || v.includes('ai') || v.includes('spoof')) {
    return 'fake';
  }
  if (v.includes('mix') || v.includes('uncertain')) {
    return 'mixed';
  }
  return 'real';
};

const verdictVisual = (raw: string) => {
  const kind = normalizeVerdict(raw);
  if (kind === 'fake') {
    return {
      label: 'AI FLAGGED',
      color: colors.fake,
      bg: alpha(colors.fake, 0.14),
      border: alpha(colors.fake, 0.4),
    };
  }
  if (kind === 'mixed') {
    return {
      label: 'MIXED',
      color: colors.secondary,
      bg: alpha(colors.secondary, 0.14),
      border: alpha(colors.secondary, 0.4),
    };
  }
  return {
    label: 'HUMAN',
    color: colors.real,
    bg: alpha(colors.real, 0.14),
    border: alpha(colors.real, 0.4),
  };
};

const HistoryScreen: React.FC<HistoryScreenProps> = ({ onSessionExpired }) => {
  const [sessions, setSessions] = useState<DetectionSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<VerdictFilter>('all');

  // Detail modal state
  const [selectedSession, setSelectedSession] =
    useState<DetectionSession | null>(null);
  const [detail, setDetail] = useState<DetectionSessionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);
  const [sharing, setSharing] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadHistory = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMsg('');
      try {
        const data = await api.getHistory();
        if (!mountedRef.current) {
          return;
        }
        const sorted = [...data].sort(
          (a, b) =>
            new Date(b.started_at).getTime() - new Date(a.started_at).getTime(),
        );
        setSessions(sorted);
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        const msg = extractApiError(err, 'Failed to load history.');
        if (msg === 'SESSION_EXPIRED') {
          onSessionExpired();
          return;
        }
        setErrorMsg(msg);
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [onSessionExpired],
  );

  useEffect(() => {
    loadHistory(false);
  }, [loadHistory]);

  const summary = useMemo(() => {
    let ai = 0;
    let human = 0;
    for (const s of sessions) {
      const k = normalizeVerdict(s.verdict);
      if (k === 'fake') {
        ai += 1;
      } else if (k === 'real') {
        human += 1;
      }
    }
    return { total: sessions.length, ai, human };
  }, [sessions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter(item => {
      if (filter !== 'all' && normalizeVerdict(item.verdict) !== filter) {
        return false;
      }
      if (!q) {
        return true;
      }
      const hay = `${item.title || ''} ${item.notes || ''} ${item.verdict} ${
        item.source
      } ${item.session_id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [sessions, filter, query]);

  const openDetail = async (item: DetectionSession) => {
    setSelectedSession(item);
    setDetail(null);
    setEditTitle(item.title || '');
    setEditNotes(item.notes || '');
    setDetailLoading(true);
    try {
      const d = await api.getSessionDetail(item.session_id);
      setDetail(d);
      setEditTitle(d.title || '');
      setEditNotes(d.notes || '');
    } catch (err) {
      const msg = extractApiError(err, 'Failed to load session detail.');
      if (msg === 'SESSION_EXPIRED') {
        setSelectedSession(null);
        onSessionExpired();
        return;
      }
      Alert.alert('History', msg);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedSession || savingMeta) {
      return;
    }
    setSavingMeta(true);
    try {
      const updated = await api.updateSession(selectedSession.session_id, {
        title: editTitle.trim(),
        notes: editNotes.trim(),
      });
      setSessions(prev =>
        prev.map(s =>
          s.session_id === updated.session_id ? { ...s, ...updated } : s,
        ),
      );
      setSelectedSession(prev => (prev ? { ...prev, ...updated } : null));
      setDetail(prev => (prev ? { ...prev, ...updated } : null));
      Alert.alert('Saved', 'Session title and notes updated.');
    } catch (err) {
      const msg = extractApiError(err);
      if (msg === 'SESSION_EXPIRED') {
        setSelectedSession(null);
        onSessionExpired();
        return;
      }
      Alert.alert('Update failed', msg);
    } finally {
      setSavingMeta(false);
    }
  };

  const handleShare = async () => {
    if (!selectedSession || sharing) {
      return;
    }
    setSharing(true);
    try {
      const res = await api.shareSession(selectedSession.session_id);
      const token = res.share_token || res.token;
      const url =
        res.share_url ||
        (token ? `${WEB_APP_URL}/verify/${token}` : WEB_APP_URL);
      await Share.share({
        title: 'False Speech Verification Report',
        message: `False Speech Verified Detection Report:\n${url}`,
        url,
      });
    } catch (err) {
      const msg = extractApiError(err);
      if (msg === 'SESSION_EXPIRED') {
        setSelectedSession(null);
        onSessionExpired();
        return;
      }
      Alert.alert('Share failed', msg);
    } finally {
      setSharing(false);
    }
  };

  const handleDelete = (item: DetectionSession) => {
    Alert.alert(
      'Delete session',
      'Remove this detection session permanently from history?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteSession(item.session_id);
              setSessions(prev =>
                prev.filter(s => s.session_id !== item.session_id),
              );
              setSelectedSession(null);
            } catch (err) {
              const msg = extractApiError(err);
              if (msg === 'SESSION_EXPIRED') {
                setSelectedSession(null);
                onSessionExpired();
                return;
              }
              Alert.alert('Delete failed', msg);
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Detection History</Text>
          <Text style={styles.subtitle}>
            Review sessions, risk timelines &amp; HR notes
          </Text>
        </View>
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() => loadHistory(true)}
          accessibilityLabel="Refresh history"
        >
          <Ionicons name="refresh" size={18} color={colors.text} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadHistory(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {/* KPI Row */}
        <View style={styles.kpiRow}>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>TOTAL</Text>
            <Text style={styles.kpiValue}>{summary.total}</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>AI FLAGGED</Text>
            <Text style={[styles.kpiValue, { color: colors.fake }]}>
              {summary.ai}
            </Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>HUMAN</Text>
            <Text style={[styles.kpiValue, { color: colors.real }]}>
              {summary.human}
            </Text>
          </View>
        </View>

        {/* Search Input */}
        <View style={styles.searchWrap}>
          <Ionicons
            name="search-outline"
            size={16}
            color={colors.textSubtle}
          />
          <TextInput
            style={styles.searchInput}
            placeholder="Search title, notes, source..."
            placeholderTextColor={colors.textSubtle}
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery('')}>
              <Ionicons
                name="close-circle"
                size={16}
                color={colors.textSubtle}
              />
            </TouchableOpacity>
          )}
        </View>

        {/* Filter Chips */}
        <View style={styles.filterRow}>
          {(
            [
              ['all', 'All'],
              ['fake', 'AI Flagged'],
              ['real', 'Human'],
              ['mixed', 'Mixed'],
            ] as const
          ).map(([key, label]) => (
            <TouchableOpacity
              key={key}
              style={[
                styles.filterChip,
                filter === key && styles.filterChipActive,
              ]}
              onPress={() => setFilter(key)}
            >
              <Text
                style={[
                  styles.filterText,
                  filter === key && styles.filterTextActive,
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* List Body */}
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text style={styles.mutedText}>Loading detection sessions...</Text>
          </View>
        ) : errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={() => loadHistory(false)}
            >
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : filtered.length === 0 ? (
          <View style={styles.centerBox}>
            <Ionicons
              name="document-text-outline"
              size={34}
              color={colors.textSubtle}
            />
            <Text style={styles.emptyTitle}>No sessions found</Text>
            <Text style={styles.mutedText}>
              Start listening on the Dashboard to record detection history.
            </Text>
          </View>
        ) : (
          filtered.map(item => {
            const v = verdictVisual(item.verdict);
            const peakPct = Math.round(
              Math.max(item.max_fake_prob || 0, item.fake_ratio || 0) * 100,
            );
            return (
              <TouchableOpacity
                key={item.session_id}
                style={styles.sessionCard}
                onPress={() => openDetail(item)}
                activeOpacity={0.82}
              >
                <View style={styles.cardTop}>
                  <View style={styles.cardTitleWrap}>
                    <Text style={styles.cardTitle} numberOfLines={1}>
                      {item.title || `Session ${item.session_id.slice(0, 8)}`}
                    </Text>
                    <Text style={styles.cardDate}>
                      {formatShortDate(item.started_at)}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.verdictChip,
                      { backgroundColor: v.bg, borderColor: v.border },
                    ]}
                  >
                    <Text style={[styles.verdictChipText, { color: v.color }]}>
                      {v.label}
                    </Text>
                  </View>
                </View>

                <View style={styles.metaRow}>
                  <Text style={styles.metaText}>
                    {formatDuration(item.duration)}
                  </Text>
                  <Text style={styles.metaDot}>•</Text>
                  <Text style={styles.metaText}>
                    {item.total_chunks || item.fake_count + item.real_count}{' '}
                    chunks
                  </Text>
                  <Text style={styles.metaDot}>•</Text>
                  <Text style={styles.metaText}>
                    Peak AI {peakPct}%
                  </Text>
                  <Text style={styles.metaDot}>•</Text>
                  <Text style={styles.sourceTag}>
                    {(item.source || 'web').toUpperCase()}
                  </Text>
                </View>

                <View style={styles.riskBarTrack}>
                  <View
                    style={[
                      styles.riskBarFill,
                      {
                        width: `${Math.min(100, Math.max(4, peakPct))}%`,
                        backgroundColor: v.color,
                      },
                    ]}
                  />
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>

      {/* Session Detail Floating Modal */}
      <Modal
        visible={selectedSession !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedSession(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {selectedSession?.title || 'Session Detail'}
                </Text>
                <Text style={styles.modalSubtitle}>
                  {formatShortDate(selectedSession?.started_at)}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setSelectedSession(null)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.modalBody}
            >
              {detailLoading ? (
                <ActivityIndicator
                  size="small"
                  color={colors.accent}
                  style={{ marginVertical: spacing.xl }}
                />
              ) : (
                <>
                  {/* Mini Risk Timeline Chart */}
                  {detail && detail.segments.length > 0 && (
                    <View style={styles.timelineCard}>
                      <Text style={styles.sectionLabel}>
                        SESSION RISK TIMELINE ({detail.segments.length} CHUNKS)
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.barsRow}
                      >
                        {detail.segments.map((seg, idx) => {
                          const pct = Math.round((seg.fake_prob || 0) * 100);
                          const isAi = pct >= 70 || seg.is_fake;
                          return (
                            <View key={seg.id ?? idx} style={styles.barCol}>
                              <View style={styles.barSlot}>
                                <View
                                  style={[
                                    styles.barFill,
                                    {
                                      height: `${Math.max(8, pct)}%`,
                                      backgroundColor: isAi
                                        ? colors.fake
                                        : colors.real,
                                    },
                                  ]}
                                />
                              </View>
                              <Text style={styles.barIdx}>#{idx + 1}</Text>
                            </View>
                          );
                        })}
                      </ScrollView>
                    </View>
                  )}

                  {/* Editable Title & HR Notes */}
                  <Text style={styles.sectionLabel}>SESSION TITLE</Text>
                  <TextInput
                    style={styles.inputBox}
                    value={editTitle}
                    onChangeText={setEditTitle}
                    placeholder="e.g. Candidate Interview"
                    placeholderTextColor={colors.textSubtle}
                  />

                  <Text style={styles.sectionLabel}>HR / REVIEW NOTES</Text>
                  <TextInput
                    style={[styles.inputBox, styles.notesBox]}
                    value={editNotes}
                    onChangeText={setEditNotes}
                    placeholder="Add review notes for this session..."
                    placeholderTextColor={colors.textSubtle}
                    multiline
                    textAlignVertical="top"
                  />

                  <View style={styles.modalActions}>
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={handleSaveNotes}
                      disabled={savingMeta}
                    >
                      <Text style={styles.primaryBtnText}>
                        {savingMeta ? 'Saving...' : 'Save Notes'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.outlineBtn}
                      onPress={handleShare}
                      disabled={sharing}
                    >
                      <Ionicons
                        name="share-social-outline"
                        size={16}
                        color={colors.text}
                      />
                      <Text style={styles.outlineBtnText}>
                        {sharing ? '...' : 'Share'}
                      </Text>
                    </TouchableOpacity>

                    {selectedSession && (
                      <TouchableOpacity
                        style={styles.dangerBtn}
                        onPress={() => handleDelete(selectedSession)}
                      >
                        <Ionicons
                          name="trash-outline"
                          size={16}
                          color={colors.fake}
                        />
                      </TouchableOpacity>
                    )}
                  </View>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: alpha(colors.border, 0.7),
  },
  title: {
    color: colors.text,
    fontFamily: fonts.extrabold,
    fontSize: fontSizes['2xl'],
    letterSpacing: tracking(fontSizes['2xl']),
  },
  subtitle: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: alpha(colors.card, 0.55),
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: spacing['2xl'],
    paddingTop: spacing.lg,
    paddingBottom: spacing['4xl'],
  },
  kpiRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  kpiCard: {
    flex: 1,
    backgroundColor: alpha(colors.card, 0.45),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  kpiLabel: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  kpiValue: {
    color: colors.text,
    fontFamily: fonts.extrabold,
    fontSize: fontSizes['2xl'],
    marginTop: 4,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: alpha(colors.card, 0.45),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    height: 44,
    marginBottom: spacing.md,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: fontSizes.sm,
    paddingVertical: 0,
  },
  filterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.lg,
    flexWrap: 'wrap',
  },
  filterChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: alpha(colors.card, 0.35),
  },
  filterChipActive: {
    borderColor: colors.accent,
    backgroundColor: alpha(colors.accent, 0.16),
  },
  filterText: {
    color: colors.textSubtle,
    fontFamily: fonts.semibold,
    fontSize: fontSizes.xs,
  },
  filterTextActive: {
    color: colors.accent,
  },
  centerBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing['4xl'],
    gap: spacing.sm,
  },
  emptyTitle: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.base,
    marginTop: spacing.xs,
  },
  mutedText: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    textAlign: 'center',
  },
  errorBox: {
    backgroundColor: alpha(colors.fake, 0.12),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: alpha(colors.fake, 0.4),
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
  },
  errorText: {
    color: colors.fake,
    fontFamily: fonts.medium,
    fontSize: fontSizes.xs,
    textAlign: 'center',
  },
  retryBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderRadius: radii.full,
    backgroundColor: alpha(colors.text, 0.12),
  },
  retryText: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
  },
  sessionCard: {
    backgroundColor: alpha(colors.card, 0.45),
    borderRadius: radii.xl,
    borderWidth: 1.5,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  cardTitleWrap: { flex: 1 },
  cardTitle: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.base,
  },
  cardDate: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  verdictChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  verdictChipText: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: spacing.sm,
  },
  metaText: {
    color: colors.textBody,
    fontFamily: fonts.medium,
    fontSize: fontSizes.xs,
  },
  metaDot: { color: colors.textSubtle, fontSize: fontSizes.xs },
  sourceTag: {
    color: colors.accent,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  riskBarTrack: {
    height: 5,
    borderRadius: radii.full,
    backgroundColor: alpha(colors.text, 0.1),
    marginTop: spacing.md,
    overflow: 'hidden',
  },
  riskBarFill: {
    height: '100%',
    borderRadius: radii.full,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 14, 22, 0.78)',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  modalCard: {
    backgroundColor: colors.background,
    borderRadius: radii.xl,
    borderWidth: 1.5,
    borderColor: colors.border,
    maxHeight: '85%',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  modalTitle: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.lg,
  },
  modalSubtitle: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    backgroundColor: alpha(colors.card, 0.65),
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: {
    padding: spacing.xl,
  },
  timelineCard: {
    backgroundColor: alpha(colors.card, 0.4),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  sectionLabel: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
    marginBottom: spacing.xs,
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingTop: spacing.sm,
  },
  barCol: { alignItems: 'center', width: 22 },
  barSlot: {
    width: 14,
    height: 68,
    borderRadius: 6,
    backgroundColor: alpha(colors.text, 0.08),
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: { width: '100%', borderRadius: 6 },
  barIdx: {
    color: colors.textSubtle,
    fontSize: 9,
    fontFamily: fonts.medium,
    marginTop: 4,
  },
  inputBox: {
    backgroundColor: alpha(colors.card, 0.45),
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: fontSizes.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.md,
  },
  notesBox: {
    minHeight: 82,
  },
  modalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: radii.xl,
    paddingVertical: 11,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: colors.textOnAccent,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  outlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: alpha(colors.card, 0.55),
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
  },
  outlineBtnText: {
    color: colors.text,
    fontFamily: fonts.semibold,
    fontSize: fontSizes.xs,
  },
  dangerBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: alpha(colors.fake, 0.45),
    backgroundColor: alpha(colors.fake, 0.12),
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default HistoryScreen;
