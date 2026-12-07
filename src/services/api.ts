// src/services/api.ts
// Authenticated REST client for False Speech Mobile (User, History, Subscription & Billing).
// Automatically refreshes expired JWT tokens silently and triggers clean logout on unrecoverable 401.

import axios, { AxiosRequestConfig } from 'axios';
import { API_BASE_URL } from '../config';
import {
  getValidAccessToken,
  refreshAccessToken,
  triggerForceLogout,
} from './authSession';

export interface UserProfile {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  tier: string;
  balance: number;
  quota_used: number;
  quota_limit: number;
  quota_reset_at?: string | null;
  subscription_expires_at?: string | null;
}

export interface DetectionSession {
  session_id: string;
  started_at: string;
  ended_at?: string | null;
  duration: number;
  fake_ratio: number;
  verdict: string;
  title?: string | null;
  notes?: string | null;
  source: string;
  fake_count: number;
  real_count: number;
  total_chunks: number;
  max_fake_prob: number;
}

export interface DetectionSegment {
  id?: number | null;
  offset: number;
  duration_s: number;
  is_fake: boolean;
  fake_prob: number;
  real_prob: number;
  recorded_at?: string | null;
}

export interface DetectionSessionDetail {
  session_id: string;
  title?: string | null;
  notes?: string | null;
  source: string;
  started_at?: string | null;
  ended_at?: string | null;
  duration: number;
  fake_ratio: number;
  verdict: string;
  fake_count: number;
  real_count: number;
  segments: DetectionSegment[];
}

export interface TierPlan {
  id: string;
  name: string;
  price: string;
  quota_seconds_daily: number;
  features: string[];
}

export interface UpgradeResponse {
  payment_url?: string | null;
  paid_with_balance: boolean;
  plan_credit_idr: number;
  balance_used_idr: number;
  remaining_midtrans_idr: number;
  new_balance?: number | null;
  order_id?: string | null;
}

export interface DowngradeResponse {
  success: boolean;
  effective_at: string;
  previous_tier: string;
  new_tier: string;
  new_quota_limit: number;
  adjustment_cost_idr: number;
  compensation_idr: number;
  new_balance: number;
}

export interface InvoiceRecord {
  invoice_id: string;
  order_id: string;
  amount_idr: number;
  status: string;
  issued_at: string;
  paid_at?: string | null;
  tier: string;
  payment_url?: string | null;
}

interface RetryableRequestConfig extends AxiosRequestConfig {
  _authRetried?: boolean;
}

const client = axios.create({
  baseURL: API_BASE_URL,
  timeout: 20000,
});

client.interceptors.request.use(async config => {
  const token = await getValidAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

client.interceptors.response.use(
  response => response,
  async error => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const original = error.config as RetryableRequestConfig | undefined;
      if (original && !original._authRetried) {
        original._authRetried = true;
        const freshToken = await refreshAccessToken();
        if (freshToken) {
          original.headers = {
            ...(original.headers || {}),
            Authorization: `Bearer ${freshToken}`,
          };
          return client(original);
        }
      }
      // Unrecoverable 401: force clean logout instead of showing "Token tidak valid"
      await triggerForceLogout();
    }
    return Promise.reject(error);
  },
);

export const extractApiError = (
  error: unknown,
  fallback = 'Request failed.',
): string => {
  if (axios.isAxiosError(error)) {
    // Check 401 FIRST so backend's "Token tidak valid atau sudah kedaluwarsa" always maps to SESSION_EXPIRED
    if (error.response?.status === 401) {
      return 'SESSION_EXPIRED';
    }
    const detail = error.response?.data?.detail;
    if (typeof detail === 'string' && detail.trim()) {
      return detail;
    }
    if (error.message) {
      return error.message;
    }
  }
  return error instanceof Error ? error.message : fallback;
};

export const api = {
  async getMe(): Promise<UserProfile> {
    const res = await client.get<UserProfile>('/api/users/me');
    return res.data;
  },

  async syncPayments(): Promise<{ synced: number; user: UserProfile }> {
    const res = await client.post<{ synced: number; user: UserProfile }>(
      '/api/payment/sync',
    );
    return res.data;
  },

  async getHistory(): Promise<DetectionSession[]> {
    const res = await client.get<DetectionSession[]>('/api/history');
    return res.data;
  },

  async getSessionDetail(sessionId: string): Promise<DetectionSessionDetail> {
    const res = await client.get<DetectionSessionDetail>(
      `/api/history/${encodeURIComponent(sessionId)}`,
    );
    return res.data;
  },

  async updateSession(
    sessionId: string,
    payload: { title?: string; notes?: string },
  ): Promise<DetectionSession> {
    const res = await client.patch<DetectionSession>(
      `/api/history/${encodeURIComponent(sessionId)}`,
      payload,
    );
    return res.data;
  },

  async deleteSession(sessionId: string): Promise<void> {
    await client.delete(`/api/history/${encodeURIComponent(sessionId)}`);
  },

  async shareSession(
    sessionId: string,
  ): Promise<{ share_url?: string; share_token?: string; token?: string }> {
    const res = await client.post(
      `/api/history/${encodeURIComponent(sessionId)}/share`,
    );
    return res.data;
  },

  async getTiers(): Promise<TierPlan[]> {
    const res = await client.get<TierPlan[]>('/api/tiers');
    return res.data;
  },

  async upgradeSubscription(
    targetTier: string,
    paymentMethod: 'midtrans' | 'balance' | 'hybrid',
  ): Promise<UpgradeResponse> {
    const res = await client.post<UpgradeResponse>(
      '/api/subscription/upgrade',
      {
        target_tier: targetTier,
        payment_method: paymentMethod,
      },
    );
    return res.data;
  },

  async downgradeSubscription(targetTier: string): Promise<DowngradeResponse> {
    const res = await client.post<DowngradeResponse>(
      '/api/subscription/downgrade',
      { target_tier: targetTier },
    );
    return res.data;
  },

  async getBillingHistory(): Promise<InvoiceRecord[]> {
    const res = await client.get<InvoiceRecord[]>('/api/billing/history');
    return res.data;
  },

  async cancelBillingOrder(orderId: string): Promise<void> {
    await client.post(`/api/billing/cancel/${encodeURIComponent(orderId)}`);
  },
};

export const formatDuration = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) {
    return `${s}s`;
  }
  const mins = Math.floor(s / 60);
  const remS = s % 60;
  if (mins < 60) {
    return remS > 0 ? `${mins}m ${remS}s` : `${mins}m`;
  }
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  return remM > 0 ? `${hrs}h ${remM}m` : `${hrs}h`;
};

export const formatRupiah = (amount: number): string => {
  const val = Math.max(0, Math.round(amount || 0));
  return `Rp ${val.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
};

export const formatShortDate = (iso?: string | null): string => {
  if (!iso) {
    return '-';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '-';
  }
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${hh}:${mm}`;
};
