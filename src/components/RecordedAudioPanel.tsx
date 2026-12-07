// src/components/RecordedAudioPanel.tsx
// Recorded audio upload & chunked AI voice detection panel for Android.
// Uses native MediaExtractor/MediaCodec 16kHz mono chunking (zero extra npm deps)
// and streams chunks to POST /api/history/sessions + POST /api/detect/chunk.

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Slider from '@react-native-community/slider';
import {
  PickedAudioFile,
  cleanupRecordedChunks,
  decodeAndChunkAudio,
  pickAudioFile,
} from '../services/audioBridge';
import {
  getValidAccessToken,
  refreshAccessToken,
  triggerForceLogout,
} from '../services/authSession';
import { API_BASE_URL } from '../config';
import {
  alpha,
  colors,
  fonts,
  fontSizes,
  radii,
  spacing,
  tracking,
} from '../theme';

interface ChunkResultRow {
  index: number;
  startS: number;
  endS: number;
  fakePct: number;
  realPct: number;
  isFake: boolean;
}

const formatSec = (s: number): string => {
  const sec = Math.max(0, Number(s) || 0);
  const m = Math.floor(sec / 60);
  const r = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};

const formatBytes = (b: number): string => {
  if (!b || b <= 0) {
    return 'Unknown size';
  }
  if (b >= 1024 * 1024) {
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(b / 1024))} KB`;
};

const RecordedAudioPanel: React.FC = () => {
  const [pickedFile, setPickedFile] = useState<PickedAudioFile | null>(null);
  const [sessionTitle, setSessionTitle] = useState('');
  const [chunkSize, setChunkSize] = useState(5);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [results, setResults] = useState<ChunkResultRow[]>([]);
  const [completedSessionId, setCompletedSessionId] = useState<string | null>(
    null,
  );
  const cancelledRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      cleanupRecordedChunks();
    };
  }, []);

  const handlePickFile = async (): Promise<void> => {
    if (isAnalyzing) {
      return;
    }
    setErrorText(null);
    try {
      const file = await pickAudioFile();
      setPickedFile(file);
      setSessionTitle(file.name.replace(/\.[^.]+$/, ''));
      setResults([]);
      setCompletedSessionId(null);
      setProgressText('');
      setProgressPct(0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('cancel')) {
        setErrorText(msg || 'Could not pick audio file.');
      }
    }
  };

  const handleClear = (): void => {
    if (isAnalyzing) {
      return;
    }
    setPickedFile(null);
    setSessionTitle('');
    setResults([]);
    setCompletedSessionId(null);
    setProgressText('');
    setProgressPct(0);
    setErrorText(null);
    cleanupRecordedChunks();
  };

  const handleCancel = (): void => {
    cancelledRef.current = true;
    setProgressText('Cancelling...');
  };

  const handleAnalyze = async (): Promise<void> => {
    if (!pickedFile || isAnalyzing) {
      return;
    }

    let token = await getValidAccessToken();
    if (!token) {
      setErrorText('Session expired. Please sign in again.');
      await triggerForceLogout();
      return;
    }

    const fetchAuthed = async (
      url: string,
      init: RequestInit,
    ): Promise<Response> => {
      const headers = {
        ...(init.headers as Record<string, string> | undefined),
        Authorization: `Bearer ${token}`,
      };
      let res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        const refreshed = await refreshAccessToken();
        if (refreshed) {
          token = refreshed;
          res = await fetch(url, {
            ...init,
            headers: {
              ...(init.headers as Record<string, string> | undefined),
              Authorization: `Bearer ${token}`,
            },
          });
        } else {
          await triggerForceLogout();
        }
      }
      return res;
    };

    cancelledRef.current = false;
    setIsAnalyzing(true);
    setErrorText(null);
    setResults([]);
    setCompletedSessionId(null);
    setProgressPct(0);
    setProgressText('Decoding audio into 16 kHz chunks...');

    try {
      const decoded = await decodeAndChunkAudio(pickedFile.uri, chunkSize);
      if (cancelledRef.current) {
        setProgressText('Analysis cancelled.');
        return;
      }

      if (!decoded.chunks.length) {
        setErrorText('Audio file is too short to analyze (minimum 0.5s).');
        return;
      }

      const title =
        sessionTitle.trim() || pickedFile.name.replace(/\.[^.]+$/, '');
      const sessRes = await fetchAuthed(`${API_BASE_URL}/api/history/sessions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title, source: 'upload' }),
      });

      if (sessRes.status === 401) {
        return;
      }
      if (!sessRes.ok) {
        throw new Error(`Could not create session (${sessRes.status})`);
      }
      const sessJson = (await sessRes.json()) as { session_id: string | number };
      const sid = String(sessJson.session_id);

      const total = decoded.chunks.length;
      const collected: ChunkResultRow[] = [];

      for (let i = 0; i < total; i++) {
        if (cancelledRef.current) {
          break;
        }
        const chunk = decoded.chunks[i];
        setProgressText(`Analyzing chunk ${i + 1} of ${total}...`);

        const formData = new FormData();
        formData.append('file', {
          uri: `file://${chunk.path}`,
          type: 'audio/wav',
          name: `chunk_${chunk.index}.wav`,
        } as never);
        formData.append('session_id', String(sid));
        formData.append('chunk_index', String(chunk.index));
        formData.append('start_s', chunk.startS.toFixed(2));
        formData.append('end_s', chunk.endS.toFixed(2));

        const chunkRes = await fetchAuthed(`${API_BASE_URL}/api/detect/chunk`, {
          method: 'POST',
          body: formData,
        });

        if (chunkRes.status === 401) {
          return;
        }
        if (!chunkRes.ok) {
          let detail = `Chunk ${i + 1} failed (${chunkRes.status})`;
          try {
            const errBody = (await chunkRes.json()) as { detail?: string };
            if (errBody?.detail) {
              detail = errBody.detail;
            }
          } catch {
            // ignore JSON parse error
          }
          throw new Error(detail);
        }

        const data = (await chunkRes.json()) as {
          fek_prob?: number;
          ril_prob?: number;
          is_fek?: boolean;
        };
        const fakePct = Number(((data.fek_prob ?? 0) * 100).toFixed(1));
        const realPct = Number(((data.ril_prob ?? 0) * 100).toFixed(1));
        const row: ChunkResultRow = {
          index: chunk.index,
          startS: chunk.startS,
          endS: chunk.endS,
          fakePct,
          realPct,
          isFake: Boolean(data.is_fek) || fakePct >= 70,
        };
        collected.push(row);
        if (mountedRef.current) {
          setResults([...collected]);
          setProgressPct(Math.round(((i + 1) / total) * 100));
        }
      }

      if (mountedRef.current) {
        if (!cancelledRef.current) {
          setCompletedSessionId(sid);
          setProgressText(
            `Done! Saved ${collected.length} chunk(s) to Session #${sid} (synced to History).`,
          );
        } else {
          setProgressText('Analysis cancelled.');
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Could not analyze audio file.';
        setErrorText(msg);
        setProgressText('');
      }
    } finally {
      if (mountedRef.current) {
        setIsAnalyzing(false);
      }
      cleanupRecordedChunks();
    }
  };

  const avgFake = results.length
    ? results.reduce((acc, r) => acc + r.fakePct, 0) / results.length
    : null;
  const peakFake = results.length
    ? Math.max(...results.map(r => r.fakePct))
    : null;
  const fakeCount = results.filter(r => r.isFake).length;
  const overallFake = avgFake !== null && (avgFake >= 70 || fakeCount > 0);

  return (
    <View style={styles.container}>
      {/* File Picker Card */}
      {!pickedFile ? (
        <TouchableOpacity
          style={styles.dropCard}
          onPress={handlePickFile}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Choose recorded audio file"
        >
          <Text style={styles.dropTitle}>Choose recorded audio file</Text>
          <Text style={styles.dropSubtitle}>
            Supports .wav, .mp3, .m4a, .ogg, .aac, .mp4. Decoded locally on
            device and streamed in 16 kHz chunks.
          </Text>
          <View style={styles.dropBtn}>
            <Text style={styles.dropBtnText}>Browse Audio Files</Text>
          </View>
        </TouchableOpacity>
      ) : (
        <View style={styles.fileCard}>
          <View style={styles.fileRow}>
            <View style={styles.fileMeta}>
              <Text style={styles.fileLabel}>SELECTED FILE</Text>
              <Text style={styles.fileName} numberOfLines={1}>
                {pickedFile.name}
              </Text>
              <Text style={styles.fileSub}>{formatBytes(pickedFile.size)}</Text>
            </View>
            <View style={styles.fileActions}>
              <TouchableOpacity
                style={[styles.smallBtn, isAnalyzing && styles.disabled]}
                onPress={handlePickFile}
                disabled={isAnalyzing}
              >
                <Text style={styles.smallBtnText}>Change</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.smallBtn, isAnalyzing && styles.disabled]}
                onPress={handleClear}
                disabled={isAnalyzing}
              >
                <Text style={styles.smallBtnText}>Clear</Text>
              </TouchableOpacity>
            </View>
          </View>

          <Text style={styles.inputLabel}>SESSION LABEL</Text>
          <TextInput
            style={styles.titleInput}
            value={sessionTitle}
            onChangeText={setSessionTitle}
            placeholder="e.g. Candidate Interview"
            placeholderTextColor={colors.textSubtle}
            editable={!isAnalyzing}
          />

          <View style={styles.sliderHeader}>
            <Text style={styles.sliderLabel}>Chunk size</Text>
            <Text style={styles.sliderValue}>{chunkSize}s</Text>
          </View>
          <Slider
            style={styles.slider}
            minimumValue={1}
            maximumValue={15}
            step={1}
            value={chunkSize}
            disabled={isAnalyzing}
            onValueChange={v => setChunkSize(Math.round(v))}
            minimumTrackTintColor={colors.accent}
            maximumTrackTintColor={colors.border}
            thumbTintColor={colors.accent}
          />
          <View style={styles.sliderScale}>
            <Text style={styles.scaleTick}>1s</Text>
            <Text style={styles.scaleTick}>5s</Text>
            <Text style={styles.scaleTick}>10s</Text>
            <Text style={styles.scaleTick}>15s</Text>
          </View>

          <View style={styles.actionRow}>
            {!isAnalyzing ? (
              <TouchableOpacity
                style={styles.analyzeBtn}
                onPress={handleAnalyze}
                activeOpacity={0.85}
              >
                <Text style={styles.analyzeBtnText}>Analyze Recording</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={handleCancel}
                activeOpacity={0.85}
              >
                <ActivityIndicator
                  size="small"
                  color={colors.text}
                  style={styles.spinner}
                />
                <Text style={styles.cancelBtnText}>Cancel ({progressPct}%)</Text>
              </TouchableOpacity>
            )}
          </View>

          {(progressText !== '' || isAnalyzing) && (
            <View style={styles.progressWrap}>
              <View style={styles.progressBarBg}>
                <View
                  style={[styles.progressBarFill, { width: `${progressPct}%` }]}
                />
              </View>
              <Text style={styles.progressText}>{progressText}</Text>
            </View>
          )}
        </View>
      )}

      {errorText && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      )}

      {/* Results Summary + Per-Chunk Breakdown */}
      {results.length > 0 && (
        <View style={styles.resultsCard}>
          <View style={styles.resultsHeader}>
            <View>
              <Text style={styles.resultsLabel}>
                {completedSessionId
                  ? `SESSION #${completedSessionId}`
                  : 'LIVE ANALYSIS'}
              </Text>
              <Text style={styles.resultsMetrics}>
                Avg {avgFake?.toFixed(1)}% AI  |  Peak {peakFake?.toFixed(1)}%
              </Text>
            </View>
            <View
              style={[
                styles.verdictBadge,
                overallFake ? styles.verdictFake : styles.verdictReal,
              ]}
            >
              <Text
                style={[
                  styles.verdictBadgeText,
                  overallFake ? styles.verdictTextFake : styles.verdictTextReal,
                ]}
              >
                {overallFake ? 'AI Voice' : 'Human Voice'}
              </Text>
            </View>
          </View>

          {results.map(row => (
            <View key={row.index} style={styles.chunkRow}>
              <Text style={styles.chunkIdx}>#{row.index}</Text>
              <Text style={styles.chunkTime}>
                {formatSec(row.startS)}-{formatSec(row.endS)}
              </Text>
              <Text style={styles.chunkPct}>{row.fakePct.toFixed(1)}% AI</Text>
              <Text
                style={[
                  styles.chunkVerdict,
                  row.isFake ? styles.verdictTextFake : styles.verdictTextReal,
                ]}
              >
                {row.isFake ? 'AI / Fake' : 'Human'}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    gap: spacing.md,
  },
  dropCard: {
    width: '100%',
    backgroundColor: alpha(colors.card, 0.45),
    borderRadius: radii.lg,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: alpha(colors.text, 0.2),
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
  },
  dropTitle: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.base,
    textAlign: 'center',
  },
  dropSubtitle: {
    marginTop: spacing.xs,
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    textAlign: 'center',
    lineHeight: 18,
  },
  dropBtn: {
    marginTop: spacing.md,
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  dropBtnText: {
    color: colors.textOnAccent,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  fileCard: {
    width: '100%',
    backgroundColor: alpha(colors.card, 0.5),
    borderRadius: radii.lg,
    borderWidth: 2,
    borderColor: colors.border,
    padding: spacing.md,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  fileMeta: {
    flex: 1,
  },
  fileLabel: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: tracking(10, 0.08),
  },
  fileName: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
    marginTop: 2,
  },
  fileSub: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  fileActions: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  smallBtn: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
  smallBtnText: {
    color: colors.text,
    fontFamily: fonts.medium,
    fontSize: fontSizes.xs,
  },
  disabled: {
    opacity: 0.45,
  },
  inputLabel: {
    marginTop: spacing.md,
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: tracking(10, 0.08),
  },
  titleInput: {
    marginTop: spacing.xs,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: fontSizes.sm,
  },
  sliderHeader: {
    marginTop: spacing.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sliderLabel: {
    color: colors.textBody,
    fontFamily: fonts.medium,
    fontSize: fontSizes.xs,
  },
  sliderValue: {
    color: colors.accent,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  slider: {
    width: '100%',
    height: 36,
  },
  sliderScale: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
  },
  scaleTick: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: 11,
  },
  actionRow: {
    marginTop: spacing.md,
  },
  analyzeBtn: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 13,
    alignItems: 'center',
  },
  analyzeBtnText: {
    color: colors.textOnAccent,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  cancelBtn: {
    backgroundColor: alpha(colors.danger, 0.2),
    borderWidth: 1,
    borderColor: alpha(colors.danger, 0.5),
    borderRadius: radii.md,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  spinner: {
    marginRight: spacing.xs,
  },
  cancelBtnText: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  progressWrap: {
    marginTop: spacing.md,
  },
  progressBarBg: {
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: colors.accent,
  },
  progressText: {
    marginTop: spacing.xs,
    color: colors.textBody,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
  },
  errorBox: {
    backgroundColor: alpha(colors.danger, 0.14),
    borderWidth: 1,
    borderColor: alpha(colors.danger, 0.45),
    borderRadius: radii.md,
    padding: spacing.sm,
  },
  errorText: {
    color: colors.fake,
    fontFamily: fonts.medium,
    fontSize: fontSizes.xs,
  },
  resultsCard: {
    width: '100%',
    backgroundColor: alpha(colors.card, 0.5),
    borderRadius: radii.lg,
    borderWidth: 2,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
  },
  resultsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    marginBottom: spacing.xs,
  },
  resultsLabel: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: tracking(10, 0.08),
  },
  resultsMetrics: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
    marginTop: 2,
  },
  verdictBadge: {
    borderRadius: radii.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderWidth: 1,
  },
  verdictFake: {
    backgroundColor: alpha(colors.fake, 0.15),
    borderColor: alpha(colors.fake, 0.5),
  },
  verdictReal: {
    backgroundColor: alpha(colors.real, 0.15),
    borderColor: alpha(colors.real, 0.5),
  },
  verdictBadgeText: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
  },
  verdictTextFake: {
    color: colors.fake,
  },
  verdictTextReal: {
    color: colors.real,
  },
  chunkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: alpha(colors.text, 0.06),
  },
  chunkIdx: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    width: 28,
  },
  chunkTime: {
    color: colors.textBody,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    width: 82,
  },
  chunkPct: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    flex: 1,
    textAlign: 'right',
    marginRight: spacing.md,
  },
  chunkVerdict: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
    width: 64,
    textAlign: 'right',
  },
});

export default RecordedAudioPanel;
