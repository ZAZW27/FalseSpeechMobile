// src/screens/LoginScreen.tsx
// Minimalist dark login. Paying accounts (Pro, Pro Max, Lifetime) may use the Android app.

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  alpha,
  colors,
  fonts,
  fontSizes,
  radii,
  sizes,
  spacing,
  typography,
} from '../theme';
import { API_BASE_URL, STORAGE_KEYS, WEB_APP_URL } from '../config';
import type { RootStackParamList } from '../config';

type Props = NativeStackScreenProps<RootStackParamList, 'Login'>;

interface LoginResponse {
  access_token: string;
  user: { tier: string; name: string };
}

type FocusedField = 'identifier' | 'password' | null;

const REQUEST_TIMEOUT_MS = 15000;

// Tiers that are NOT allowed to use the Android app (server also enforces HTTP 403).
const BLOCKED_TIERS: ReadonlyArray<string> = ['free'];

const describeLoginError = (error: unknown): string => {
  if (axios.isAxiosError(error)) {
    if (error.response) {
      const detail = (error.response.data as { detail?: unknown } | undefined)
        ?.detail;
      if (typeof detail === 'string' && detail.length > 0) {
        return detail;
      }
      if (error.response.status === 403) {
        return 'Your authority is not allowed for this usage';
      }
      if (error.response.status === 400 || error.response.status === 401) {
        return 'Incorrect email/phone or password.';
      }
      if (error.response.status === 422) {
        return 'Please check the details you entered.';
      }
      return `Server error (${error.response.status}). Please try again.`;
    }
    return 'Cannot reach the server. Check your connection and try again.';
  }
  return 'Something went wrong. Please try again.';
};

const LoginScreen: React.FC<Props> = ({ navigation }) => {
  const [emailOrPhone, setEmailOrPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [focused, setFocused] = useState<FocusedField>(null);
  const [loading, setLoading] = useState(false);

  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleLogin = async (): Promise<void> => {
    if (loading) {
      return;
    }

    const identifier = emailOrPhone.trim();
    if (!identifier || !password) {
      Alert.alert(
        'Missing details',
        'Enter your email or phone number and your password.',
      );
      return;
    }

    setLoading(true);
    try {
      const { data } = await axios.post<LoginResponse>(
        `${API_BASE_URL}/api/auth/login`,
        {
          email_or_phone: identifier,
          password,
          client_platform: 'android',
        },
        {
          timeout: REQUEST_TIMEOUT_MS,
          headers: { 'X-Client-Platform': 'android' },
        },
      );

      if (!data?.access_token) {
        Alert.alert(
          'Login failed',
          'The server returned an unexpected response.',
        );
        return;
      }

      // TIER CHECK (defense-in-depth): free is blocked and the token is NOT saved.
      const tier = String(data.user?.tier ?? '')
        .trim()
        .toLowerCase();
      if (BLOCKED_TIERS.includes(tier)) {
        Alert.alert(
          'Not available on your plan',
          'Your authority is not allowed for this usage',
        );
        return;
      }

      await AsyncStorage.setItem(STORAGE_KEYS.accessToken, data.access_token);
      navigation.replace('Dashboard');
    } catch (error) {
      Alert.alert('Login failed', describeLoginError(error));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.heading}>False Speech</Text>
          <Text style={styles.subtitle}>Sign in to continue.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Email or phone</Text>
          <View
            style={[
              styles.inputWrap,
              focused === 'identifier' && styles.inputWrapFocused,
            ]}
          >
            <TextInput
              style={styles.input}
              value={emailOrPhone}
              onChangeText={setEmailOrPhone}
              onFocus={() => setFocused('identifier')}
              onBlur={() => setFocused(null)}
              placeholder="you@example.com"
              placeholderTextColor={alpha(colors.text, 0.35)}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
              editable={!loading}
            />
          </View>

          <Text style={[styles.label, styles.labelSpaced]}>Password</Text>
          <View
            style={[
              styles.inputWrap,
              focused === 'password' && styles.inputWrapFocused,
            ]}
          >
            <TextInput
              ref={passwordRef}
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              onFocus={() => setFocused('password')}
              onBlur={() => setFocused(null)}
              placeholder="Your password"
              placeholderTextColor={alpha(colors.text, 0.35)}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="password"
              returnKeyType="go"
              onSubmitEditing={handleLogin}
              editable={!loading}
            />
            <TouchableOpacity
              onPress={() => setShowPassword(v => !v)}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel={
                showPassword ? 'Hide password' : 'Show password'
              }
            >
              <Text style={styles.toggleText}>
                {showPassword ? 'Hide' : 'Show'}
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleLogin}
            disabled={loading}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Login"
          >
            {loading ? (
              <ActivityIndicator color={colors.textOnAccent} />
            ) : (
              <Text style={styles.buttonText}>Login</Text>
            )}
          </TouchableOpacity>
        </View>

        <Text style={styles.footnote}>
          The Android app is available for Pro Max and Lifetime plans.
        </Text>
        <TouchableOpacity
          onPress={() => Linking.openURL(WEB_APP_URL).catch(() => {})}
          accessibilityRole="link"
        >
          <Text style={[styles.footnote, { color: colors.accent }]}>
            Register or upgrade on the Web Portal ↗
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
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing['2xl'],
    paddingVertical: spacing['3xl'],
  },
  header: {
    marginBottom: spacing['3xl'],
  },
  heading: {
    ...typography.heading,
  },
  subtitle: {
    ...typography.subtitle,
    marginTop: spacing.sm,
    fontSize: fontSizes.base,
  },
  card: {
    backgroundColor: alpha(colors.backSecondary, 0.35),
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.xl,
    padding: spacing['2xl'],
  },
  label: {
    fontFamily: fonts.medium,
    fontSize: fontSizes.sm,
    color: colors.textBody,
    marginBottom: spacing.sm,
  },
  labelSpaced: {
    marginTop: spacing.xl,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: sizes.inputHeight,
    borderRadius: radii.md,
    borderWidth: sizes.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
  },
  inputWrapFocused: {
    borderColor: colors.accent,
  },
  input: {
    flex: 1,
    height: '100%',
    padding: 0,
    fontFamily: fonts.regular,
    fontSize: fontSizes.base,
    color: colors.text,
  },
  toggleText: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.sm,
    color: colors.accent,
    marginLeft: spacing.md,
  },
  button: {
    marginTop: spacing['2xl'],
    height: sizes.buttonHeight,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.base,
    color: colors.textOnAccent,
  },
  footnote: {
    ...typography.caption,
    marginTop: spacing.xl,
    textAlign: 'center',
    color: colors.textSubtle,
  },
});

export default LoginScreen;
