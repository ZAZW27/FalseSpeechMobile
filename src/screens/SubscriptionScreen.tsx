// src/screens/SubscriptionScreen.tsx
// Full native Subscription, Plan Comparison, Midtrans/Balance Checkout,
// Downgrade confirmation, and Billing History with auto payment sync on resume.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from 'react-native-vector-icons/Ionicons';
import {
  api,
  extractApiError,
  formatDuration,
  formatRupiah,
  formatShortDate,
  InvoiceRecord,
  UserProfile,
} from '../services/api';
import {
  alpha,
  colors,
  fonts,
  fontSizes,
  radii,
  spacing,
  tracking,
} from '../theme';

interface SubscriptionScreenProps {
  onSessionExpired: () => void;
}

interface PlanOption {
  tier: 'free' | 'pro' | 'pro_max' | 'lifetime';
  name: string;
  priceIdr: number;
  priceLabel: string;
  quotaLabel: string;
  features: string[];
  recommended?: boolean;
}

const PLANS: PlanOption[] = [
  {
    tier: 'free',
    name: 'Free',
    priceIdr: 0,
    priceLabel: 'Rp 0 / mo',
    quotaLabel: '10 min / day',
    features: [
      'Basic live detection (Web)',
      '10 minutes daily quota',
      'Standard AI inference queue',
    ],
  },
  {
    tier: 'pro',
    name: 'Pro',
    priceIdr: 49000,
    priceLabel: 'Rp 49.000 / mo',
    quotaLabel: '5 hours / day',
    features: [
      'Live + Recorded audio screening',
      'Confidence score & Live Log',
      'History Risk Timeline & Export',
    ],
  },
  {
    tier: 'pro_max',
    name: 'Pro Max',
    priceIdr: 99000,
    priceLabel: 'Rp 99.000 / mo',
    quotaLabel: '12 hours / day',
    recommended: true,
    features: [
      'Android App + Widget & Banner',
      'Priority AI inference queue',
      'Auto-Split multi-speaker & Share',
    ],
  },
  {
    tier: 'lifetime',
    name: 'Lifetime',
    priceIdr: 2499000,
    priceLabel: 'Rp 2.499.000 once',
    quotaLabel: 'Unlimited (12h daily FUP)',
    features: [
      'All Pro Max Web & Android features',
      'Permanent access, no renewals',
      'Highest AI priority queue',
    ],
  },
];

const TIER_RANK: Record<string, number> = {
  free: 0,
  pro: 1,
  pro_max: 2,
  lifetime: 3,
};

const TIER_PRICE: Record<string, number> = {
  free: 0,
  pro: 49000,
  pro_max: 99000,
  lifetime: 2499000,
};

const SubscriptionScreen: React.FC<SubscriptionScreenProps> = ({
  onSessionExpired,
}) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [checkoutPlan, setCheckoutPlan] = useState<PlanOption | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        // Auto-sync pending Midtrans payments first so paid orders apply immediately
        let profile: UserProfile;
        try {
          const synced = await api.syncPayments();
          profile = synced.user;
        } catch {
          profile = await api.getMe();
        }
        if (!mountedRef.current) {
          return;
        }
        setUser(profile);
        const billing = await api.getBillingHistory().catch(() => []);
        if (mountedRef.current) {
          setInvoices(billing);
        }
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        const msg = extractApiError(err, 'Could not load subscription data.');
        if (msg === 'SESSION_EXPIRED') {
          onSessionExpired();
          return;
        }
        Alert.alert('Subscription', msg);
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [onSessionExpired],
  );

  useEffect(() => {
    loadData(false);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        loadData(true);
      }
    });
    return () => sub.remove();
  }, [loadData]);

  const computePlanCredit = (u: UserProfile | null): number => {
    if (!u) {
      return 0;
    }
    const price = TIER_PRICE[u.tier] ?? 0;
    if (price <= 0) {
      return 0;
    }
    if (u.tier === 'lifetime') {
      return price;
    }
    if (u.subscription_expires_at) {
      const remSec = Math.max(
        0,
        (new Date(u.subscription_expires_at).getTime() - Date.now()) / 1000,
      );
      return Math.round(price * Math.min(1, remSec / (30 * 86400)));
    }
    return price;
  };

  const handleUpgrade = async (method: 'midtrans' | 'balance' | 'hybrid') => {
    if (!checkoutPlan || busyAction) {
      return;
    }
    setBusyAction(true);
    try {
      const res = await api.upgradeSubscription(checkoutPlan.tier, method);
      if (res.paid_with_balance) {
        setCheckoutPlan(null);
        Alert.alert(
          'Upgraded!',
          `Your plan is now ${checkoutPlan.name} (paid ${formatRupiah(
            res.balance_used_idr,
          )} from balance).`,
        );
        await loadData(true);
        return;
      }
      if (res.payment_url) {
        setCheckoutPlan(null);
        await Linking.openURL(res.payment_url);
      } else {
        Alert.alert('Checkout', 'Payment link was not returned by the server.');
      }
    } catch (err) {
      const msg = extractApiError(err);
      if (msg === 'SESSION_EXPIRED') {
        setCheckoutPlan(null);
        onSessionExpired();
        return;
      }
      Alert.alert('Upgrade failed', msg);
    } finally {
      setBusyAction(false);
    }
  };

  const handleDowngrade = (plan: PlanOption) => {
    const mobileNotice =
      plan.tier === 'free' || plan.tier === 'pro'
        ? '\n\nNote: The Android app requires Pro Max or Lifetime. Downgrading will sign you out of Android on next refresh.'
        : '';
    Alert.alert(
      `Downgrade to ${plan.name}?`,
      `Your daily quota and tier features will adjust immediately. Make sure live listening is stopped first.${mobileNotice}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Downgrade',
          style: 'destructive',
          onPress: async () => {
            setBusyAction(true);
            try {
              const res = await api.downgradeSubscription(plan.tier);
              const extra =
                res.compensation_idr > 0
                  ? ` Prorated credit ${formatRupiah(
                      res.compensation_idr,
                    )} added to your balance.`
                  : '';
              Alert.alert(
                'Plan Updated',
                `Moved to ${plan.name}.${extra}`,
              );
              await loadData(true);
            } catch (err) {
              const msg = extractApiError(err);
              if (msg === 'SESSION_EXPIRED') {
                onSessionExpired();
                return;
              }
              Alert.alert('Downgrade blocked', msg);
            } finally {
              setBusyAction(false);
            }
          },
        },
      ],
    );
  };

  const handleCancelOrder = (orderId: string) => {
    Alert.alert('Cancel pending order?', `Order ${orderId} will be cancelled.`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel Order',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.cancelBillingOrder(orderId);
            await loadData(true);
          } catch (err) {
            const msg = extractApiError(err);
            if (msg === 'SESSION_EXPIRED') {
              onSessionExpired();
              return;
            }
            Alert.alert('Failed', msg);
          }
        },
      },
    ]);
  };

  const quotaPct =
    user && user.quota_limit > 0
      ? Math.min(100, Math.round((user.quota_used / user.quota_limit) * 100))
      : 0;

  const credit = computePlanCredit(user);
  const netDue = checkoutPlan
    ? Math.max(0, checkoutPlan.priceIdr - credit)
    : 0;
  const userBalance = user?.balance ?? 0;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Subscription</Text>
          <Text style={styles.subtitle}>
            Manage plan, daily quota &amp; billing
          </Text>
        </View>
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() => loadData(true)}
          accessibilityLabel="Sync subscription status"
        >
          <Ionicons name="sync-outline" size={18} color={colors.text} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadData(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {loading && !user ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text style={styles.mutedText}>Loading account &amp; plans...</Text>
          </View>
        ) : (
          <>
            {/* Current Plan Summary Card */}
            {user && (
              <View style={styles.heroCard}>
                <View style={styles.heroTop}>
                  <View>
                    <Text style={styles.sectionLabel}>CURRENT PLAN</Text>
                    <Text style={styles.heroTier}>
                      {user.tier.replace('_', ' ').toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.balancePill}>
                    <Text style={styles.balanceLabel}>BALANCE</Text>
                    <Text style={styles.balanceVal}>
                      {formatRupiah(user.balance)}
                    </Text>
                  </View>
                </View>

                <View style={styles.quotaHeader}>
                  <Text style={styles.quotaText}>
                    Daily Quota: {formatDuration(user.quota_used)} /{' '}
                    {formatDuration(user.quota_limit)}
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

                {user.subscription_expires_at && user.tier !== 'lifetime' && (
                  <Text style={styles.expiryText}>
                    Active until {formatShortDate(user.subscription_expires_at)}
                  </Text>
                )}
              </View>
            )}

            {/* Plans List */}
            <Text style={styles.groupHeading}>Available Plans</Text>
            {PLANS.map(plan => {
              const curTier = (user?.tier || 'free').toLowerCase();
              const isCurrent = curTier === plan.tier;
              const isUpgrade =
                (TIER_RANK[plan.tier] ?? 0) > (TIER_RANK[curTier] ?? 0);

              return (
                <View
                  key={plan.tier}
                  style={[
                    styles.planCard,
                    isCurrent && styles.planCardActive,
                  ]}
                >
                  <View style={styles.planTop}>
                    <View>
                      <View style={styles.planTitleRow}>
                        <Text style={styles.planName}>{plan.name}</Text>
                        {plan.recommended && (
                          <View style={styles.recBadge}>
                            <Text style={styles.recBadgeText}>ANDROID</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.planQuota}>{plan.quotaLabel}</Text>
                    </View>
                    <Text style={styles.planPrice}>{plan.priceLabel}</Text>
                  </View>

                  <View style={styles.featureList}>
                    {plan.features.map(feat => (
                      <View key={feat} style={styles.featureRow}>
                        <Ionicons
                          name="checkmark-circle"
                          size={14}
                          color={colors.accent}
                        />
                        <Text style={styles.featureText}>{feat}</Text>
                      </View>
                    ))}
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.planBtn,
                      isCurrent
                        ? styles.planBtnCurrent
                        : isUpgrade
                          ? styles.planBtnUpgrade
                          : styles.planBtnDowngrade,
                    ]}
                    disabled={isCurrent || busyAction}
                    onPress={() =>
                      isUpgrade
                        ? setCheckoutPlan(plan)
                        : handleDowngrade(plan)
                    }
                  >
                    <Text
                      style={[
                        styles.planBtnText,
                        isUpgrade && !isCurrent
                          ? { color: colors.textOnAccent }
                          : { color: colors.text },
                      ]}
                    >
                      {isCurrent
                        ? 'Current Plan'
                        : isUpgrade
                          ? `Upgrade to ${plan.name}`
                          : `Downgrade to ${plan.name}`}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })}

            {/* Billing History */}
            <Text style={styles.groupHeading}>Billing History</Text>
            {invoices.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.mutedText}>No payment transactions yet.</Text>
              </View>
            ) : (
              invoices.slice(0, 10).map(inv => {
                const st = (inv.status || '').toLowerCase();
                const isPaid = st === 'paid' || st === 'settlement';
                const isPending = st === 'pending';
                return (
                  <View key={inv.order_id} style={styles.invoiceCard}>
                    <View style={styles.invoiceTop}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.invoiceTier}>
                          {(inv.tier || 'plan').replace('_', ' ').toUpperCase()}
                        </Text>
                        <Text style={styles.invoiceMeta}>
                          {inv.order_id} • {formatShortDate(inv.issued_at)}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.invoiceAmt}>
                          {formatRupiah(inv.amount_idr)}
                        </Text>
                        <Text
                          style={[
                            styles.invoiceStatus,
                            {
                              color: isPaid
                                ? colors.real
                                : isPending
                                  ? colors.secondary
                                  : colors.fake,
                            },
                          ]}
                        >
                          {st.toUpperCase()}
                        </Text>
                      </View>
                    </View>

                    {isPending && (
                      <View style={styles.pendingActions}>
                        {inv.payment_url && (
                          <TouchableOpacity
                            style={styles.payNowBtn}
                            onPress={() => Linking.openURL(inv.payment_url!)}
                          >
                            <Text style={styles.payNowText}>Continue Pay</Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.cancelBtn}
                          onPress={() => handleCancelOrder(inv.order_id)}
                        >
                          <Text style={styles.cancelText}>Cancel</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </>
        )}
      </ScrollView>

      {/* Checkout Modal */}
      <Modal
        visible={checkoutPlan !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!busyAction) {
            setCheckoutPlan(null);
          }
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                Upgrade to {checkoutPlan?.name}
              </Text>
              <TouchableOpacity
                onPress={() => !busyAction && setCheckoutPlan(null)}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </TouchableOpacity>
            </View>

            <View style={styles.modalBody}>
              <View style={styles.summaryLine}>
                <Text style={styles.summaryKey}>Plan Price</Text>
                <Text style={styles.summaryVal}>
                  {formatRupiah(checkoutPlan?.priceIdr || 0)}
                </Text>
              </View>
              {credit > 0 && (
                <View style={styles.summaryLine}>
                  <Text style={styles.summaryKey}>Current Plan Credit</Text>
                  <Text style={[styles.summaryVal, { color: colors.real }]}>
                    - {formatRupiah(credit)}
                  </Text>
                </View>
              )}
              <View style={[styles.summaryLine, styles.summaryTotal]}>
                <Text style={styles.summaryKeyBold}>Net Due</Text>
                <Text style={styles.summaryValBold}>
                  {formatRupiah(netDue)}
                </Text>
              </View>
              <Text style={styles.balanceNote}>
                Available Balance: {formatRupiah(userBalance)}
              </Text>

              {userBalance >= netDue && netDue > 0 && (
                <TouchableOpacity
                  style={styles.checkoutPrimary}
                  disabled={busyAction}
                  onPress={() => handleUpgrade('balance')}
                >
                  <Text style={styles.checkoutPrimaryText}>
                    {busyAction
                      ? 'Processing...'
                      : `Pay with Balance (${formatRupiah(netDue)})`}
                  </Text>
                </TouchableOpacity>
              )}

              {userBalance > 0 && userBalance < netDue && (
                <TouchableOpacity
                  style={styles.checkoutPrimary}
                  disabled={busyAction}
                  onPress={() => handleUpgrade('hybrid')}
                >
                  <Text style={styles.checkoutPrimaryText}>
                    {busyAction
                      ? 'Processing...'
                      : `Hybrid: Balance + Midtrans (${formatRupiah(
                          netDue - userBalance,
                        )})`}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={
                  userBalance >= netDue && netDue > 0
                    ? styles.checkoutSecondary
                    : styles.checkoutPrimary
                }
                disabled={busyAction}
                onPress={() => handleUpgrade('midtrans')}
              >
                <Text
                  style={
                    userBalance >= netDue && netDue > 0
                      ? styles.checkoutSecondaryText
                      : styles.checkoutPrimaryText
                  }
                >
                  {busyAction ? 'Opening Midtrans...' : 'Pay via Midtrans'}
                </Text>
              </TouchableOpacity>
            </View>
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
  centerBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing['4xl'],
    gap: spacing.sm,
  },
  mutedText: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
  },
  heroCard: {
    backgroundColor: alpha(colors.card, 0.55),
    borderRadius: radii.xl,
    borderWidth: 1.5,
    borderColor: alpha(colors.accent, 0.45),
    padding: spacing.xl,
    marginBottom: spacing.xl,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  heroTier: {
    color: colors.accent,
    fontFamily: fonts.extrabold,
    fontSize: fontSizes['2xl'],
    marginTop: 2,
  },
  balancePill: {
    backgroundColor: alpha(colors.background, 0.7),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    alignItems: 'flex-end',
  },
  balanceLabel: {
    color: colors.textSubtle,
    fontFamily: fonts.bold,
    fontSize: 9,
    letterSpacing: 0.7,
  },
  balanceVal: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  quotaHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
  },
  quotaText: {
    color: colors.textBody,
    fontFamily: fonts.medium,
    fontSize: fontSizes.xs,
  },
  quotaPct: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
  },
  progressTrack: {
    height: 7,
    borderRadius: radii.full,
    backgroundColor: alpha(colors.text, 0.1),
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radii.full,
  },
  expiryText: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: spacing.sm,
  },
  groupHeading: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.lg,
    marginBottom: spacing.md,
    marginTop: spacing.xs,
  },
  planCard: {
    backgroundColor: alpha(colors.card, 0.42),
    borderRadius: radii.xl,
    borderWidth: 1.5,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  planCardActive: {
    borderColor: colors.accent,
    backgroundColor: alpha(colors.accent, 0.08),
  },
  planTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  planTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  planName: {
    color: colors.text,
    fontFamily: fonts.extrabold,
    fontSize: fontSizes.lg,
  },
  recBadge: {
    backgroundColor: alpha(colors.accent, 0.2),
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  recBadgeText: {
    color: colors.accent,
    fontFamily: fonts.bold,
    fontSize: 9,
    letterSpacing: 0.6,
  },
  planQuota: {
    color: colors.textSubtle,
    fontFamily: fonts.medium,
    fontSize: fontSizes.xs,
    marginTop: 2,
  },
  planPrice: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  featureList: {
    marginTop: spacing.md,
    gap: 6,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  featureText: {
    color: colors.textBody,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    flex: 1,
  },
  planBtn: {
    marginTop: spacing.lg,
    borderRadius: radii.xl,
    paddingVertical: 11,
    alignItems: 'center',
  },
  planBtnCurrent: {
    backgroundColor: alpha(colors.text, 0.08),
    borderWidth: 1,
    borderColor: colors.border,
  },
  planBtnUpgrade: {
    backgroundColor: colors.accent,
  },
  planBtnDowngrade: {
    backgroundColor: alpha(colors.card, 0.7),
    borderWidth: 1,
    borderColor: colors.border,
  },
  planBtnText: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  emptyCard: {
    backgroundColor: alpha(colors.card, 0.35),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
  },
  invoiceCard: {
    backgroundColor: alpha(colors.card, 0.4),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  invoiceTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  invoiceTier: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  invoiceMeta: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: 2,
  },
  invoiceAmt: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  invoiceStatus: {
    fontFamily: fonts.bold,
    fontSize: 10,
    marginTop: 2,
  },
  pendingActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  payNowBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.lg,
  },
  payNowText: {
    color: colors.textOnAccent,
    fontFamily: fonts.bold,
    fontSize: fontSizes.xs,
  },
  cancelBtn: {
    borderWidth: 1,
    borderColor: alpha(colors.fake, 0.45),
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.lg,
  },
  cancelText: {
    color: colors.fake,
    fontFamily: fonts.semibold,
    fontSize: fontSizes.xs,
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
  },
  modalTitle: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.lg,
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
    gap: spacing.sm,
  },
  summaryLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  summaryTotal: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
    marginTop: spacing.xs,
  },
  summaryKey: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.sm,
  },
  summaryVal: {
    color: colors.text,
    fontFamily: fonts.semibold,
    fontSize: fontSizes.sm,
  },
  summaryKeyBold: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.base,
  },
  summaryValBold: {
    color: colors.accent,
    fontFamily: fonts.extrabold,
    fontSize: fontSizes.base,
  },
  balanceNote: {
    color: colors.textSubtle,
    fontFamily: fonts.regular,
    fontSize: fontSizes.xs,
    marginBottom: spacing.sm,
  },
  checkoutPrimary: {
    backgroundColor: colors.accent,
    borderRadius: radii.xl,
    paddingVertical: 12,
    alignItems: 'center',
  },
  checkoutPrimaryText: {
    color: colors.textOnAccent,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
  checkoutSecondary: {
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: alpha(colors.card, 0.6),
    paddingVertical: 12,
    alignItems: 'center',
  },
  checkoutSecondaryText: {
    color: colors.text,
    fontFamily: fonts.bold,
    fontSize: fontSizes.sm,
  },
});

export default SubscriptionScreen;
