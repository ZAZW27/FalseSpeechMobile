// src/screens/MainTabsScreen.tsx
// Standard mobile Bottom Navigation Bar housing Dashboard, History, and Subscription.

import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from 'react-native-vector-icons/Ionicons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import DashboardScreen from './DashboardScreen';
import HistoryScreen from './HistoryScreen';
import SubscriptionScreen from './SubscriptionScreen';
import { triggerForceLogout } from '../services/authSession';
import type { RootStackParamList } from '../config';
import { alpha, colors, fonts, fontSizes, radii, spacing } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Dashboard'>;
type BottomTab = 'dashboard' | 'history' | 'subscription';

const TABS: Array<{
  key: BottomTab;
  label: string;
  icon: string;
  activeIcon: string;
}> = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    icon: 'mic-outline',
    activeIcon: 'mic',
  },
  {
    key: 'history',
    label: 'History',
    icon: 'time-outline',
    activeIcon: 'time',
  },
  {
    key: 'subscription',
    label: 'Plan',
    icon: 'card-outline',
    activeIcon: 'card',
  },
];

const MainTabsScreen: React.FC<Props> = ({ navigation, route }) => {
  const [activeTab, setActiveTab] = useState<BottomTab>('dashboard');
  const insets = useSafeAreaInsets();

  const handleSessionExpired = useCallback(() => {
    triggerForceLogout().catch(() => {});
  }, []);

  return (
    <View style={styles.root}>
      {/* Keep Dashboard mounted so live state/inputs don't flicker when switching tabs */}
      <View
        style={[
          styles.screenSlot,
          activeTab !== 'dashboard' && styles.hiddenSlot,
        ]}
      >
        <DashboardScreen navigation={navigation} route={route} />
      </View>

      {activeTab === 'history' && (
        <View style={styles.screenSlot}>
          <HistoryScreen onSessionExpired={handleSessionExpired} />
        </View>
      )}

      {activeTab === 'subscription' && (
        <View style={styles.screenSlot}>
          <SubscriptionScreen onSessionExpired={handleSessionExpired} />
        </View>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <View
        style={[
          styles.bottomBar,
          { paddingBottom: Math.max(insets.bottom, 10) },
        ]}
      >
        {TABS.map(tab => {
          const selected = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={styles.tabItem}
              onPress={() => setActiveTab(tab.key)}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={tab.label}
            >
              <View
                style={[
                  styles.iconPill,
                  selected && styles.iconPillActive,
                ]}
              >
                <Ionicons
                  name={selected ? tab.activeIcon : tab.icon}
                  size={20}
                  color={selected ? colors.accent : colors.textSubtle}
                />
              </View>
              <Text
                style={[
                  styles.tabLabel,
                  selected && styles.tabLabelActive,
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  screenSlot: {
    flex: 1,
  },
  hiddenSlot: {
    display: 'none',
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#1a202c',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
    paddingHorizontal: spacing.md,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  iconPill: {
    paddingHorizontal: 18,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  iconPillActive: {
    backgroundColor: alpha(colors.accent, 0.16),
  },
  tabLabel: {
    color: colors.textSubtle,
    fontFamily: fonts.medium,
    fontSize: 11,
  },
  tabLabelActive: {
    color: colors.accent,
    fontFamily: fonts.bold,
  },
});

export default MainTabsScreen;
