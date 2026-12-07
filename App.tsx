// App.tsx
// Root: dark navigation theme + persistent auto-refresh session check + global force-logout
// + AppState native reconciliation so App, Widget, and Banner never drift out of sync.

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import {
  createNavigationContainerRef,
  DarkTheme,
  NavigationContainer,
} from '@react-navigation/native';
import type { Theme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import LoginScreen from './src/screens/LoginScreen';
import MainTabsScreen from './src/screens/MainTabsScreen';
import { colors } from './src/theme';
import type { RootStackParamList } from './src/config';
import {
  getValidAccessToken,
  subscribeForceLogout,
} from './src/services/authSession';
import { listeningController } from './src/services/listeningController';

const Stack = createNativeStackNavigator<RootStackParamList>();
const navigationRef = createNavigationContainerRef<RootStackParamList>();

const navigationTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.background, // #202734
    card: colors.background,
    text: colors.text,
    border: colors.border,
    notification: colors.accent,
  },
};

const App: React.FC = () => {
  const [initialRoute, setInitialRoute] = useState<
    keyof RootStackParamList | null
  >(null);

  // Startup session check: proactively refreshes expired JWT if saved credentials exist;
  // routes straight to Login if session is unrecoverably expired.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getValidAccessToken();
        if (!cancelled) {
          setInitialRoute(token ? 'Dashboard' : 'Login');
        }
      } catch (error) {
        console.warn('[App] Failed to read session', error);
        if (!cancelled) {
          setInitialRoute('Login');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Global force-logout listener (triggered by api.ts / listeningController / RecordedAudioPanel)
  useEffect(() => {
    return subscribeForceLogout(() => {
      listeningController.stopAndDismissNotification().catch(() => {});
      if (navigationRef.isReady()) {
        navigationRef.reset({ index: 0, routes: [{ name: 'Login' }] });
      } else {
        setInitialRoute('Login');
      }
    });
  }, []);

  // Reconcile native Kotlin recorder/service state with JS & Widget whenever app returns to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        listeningController.reconcileWithNative().catch(() => {});
      }
    });
    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      {initialRoute === null ? (
        <View style={styles.splash}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      ) : (
        <NavigationContainer ref={navigationRef} theme={navigationTheme}>
          <Stack.Navigator
            initialRouteName={initialRoute}
            screenOptions={{
              headerShown: false,
              animation: 'fade',
              contentStyle: { backgroundColor: colors.background },
            }}
          >
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="Dashboard" component={MainTabsScreen} />
          </Stack.Navigator>
        </NavigationContainer>
      )}
    </SafeAreaProvider>
  );
};

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
});

export default App;
