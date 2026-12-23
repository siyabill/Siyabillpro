import { supabase } from '../supabase';

/**
 * Atomically signs an ECDSA P-256 license key AND persists it in `public.licenses`
 * via the `sign-license` v5 Edge Function (zero untracked signed keys).
 */
export async function signAndCreateLicense(
  planCode: string,
  expiry: number,
  restaurantCode: string
): Promise<{ signature: string; licenseKey: string; license: License }> {
  const { data, error } = await supabase.functions.invoke('sign-license', {
    body: { planCode, expiry, restaurantCode }
  });

  if (error || !data?.licenseKey || !data?.license) {
    throw new Error(
      error?.message || data?.error || 'sign-license Edge Function unavailable or failed to persist license.'
    );
  }
  return {
    signature: data.signature,
    licenseKey: data.licenseKey,
    license: data.license as License
  };
}

/**
 * Atomically signs an ECDSA P-256 license key AND approves the pending payment_request
 * inside `sign-license` v5 using the caller's verified Super Admin JWT.
 */
export async function signAndApprovePaymentRequest(params: {
  planCode: string;
  expiry: number;
  restaurantCode: string;
  paymentRequestId: string;
  durationDays: number;
  adminNotes: string | null;
}): Promise<{ signature: string; licenseKey: string }> {
  const { data, error } = await supabase.functions.invoke('sign-license', {
    body: params
  });

  if (error || !data?.licenseKey || !data?.approved) {
    throw new Error(
      error?.message || data?.error || 'Failed to sign and approve payment request.'
    );
  }
  return {
    signature: data.signature,
    licenseKey: data.licenseKey
  };
}

export interface ConfirmConfig {
  isOpen: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
}

export interface Outlet {
  id: string;
  app_user_id: string;
  restaurantName: string;
  phone: string;
  email: string;
  address: string;
  gst_number: string;
  fssai_number: string;
  upi_id: string;
  status: string;
  expiry: number;
  restaurantCode: string;
  billSequence: number;
}

export interface License {
  id: string;
  license_key: string;
  plan_type: string;
  status: string;
  restaurant_code: string;
  claimed_by_user_id: string | null;
  claimed_at: string | null;
  created_at?: string;
}

export interface TicketReply {
  sender: string;
  senderName?: string;
  timestamp: string | number;
  message: string;
}

export interface SupportTicket {
  id: string;
  category: string;
  description: string;
  status: string;
  priority: string;
  restaurant_code: string;
  app_user_id: string;
  created_at: string;
  updated_at: string;
  replies?: TicketReply[];
}

export interface SubscriptionPlan {
  id: string;
  plan_code?: string;
  name: string;
  price: number;
  duration_days: number;
  features: string[];
  is_active: boolean;
}

export interface BlockedUser {
  user_id: string;
  warning_count: number;
  blocked_until: string;
  blocked_at: string;
  blocked_reason: string;
}

export interface BackupRecord {
  id: string;
  timestamp: string;
  totalRecords?: number;
  licensesCount?: number;
  plansCount?: number;
  ticketsCount?: number;
  sizeBytes: number;
}

export interface AdminBill {
  id: string;
  app_user_id: string;
  total: string | number;
  timestamp: string | number;
  data?: { status?: string } | null;
}

export interface PaymentRequest {
  id: string;
  app_user_id: string;
  restaurant_code: string;
  restaurant_name: string | null;
  plan_id: string;
  plan_name: string;
  amount: number | string;
  utr: string;
  status: 'pending' | 'approved' | 'rejected' | string;
  license_key: string | null;
  admin_notes: string | null;
  created_at: string;
  processed_at: string | null;
  processed_by: string | null;
}

export interface AccountRequest {
  id: string;
  app_user_id: string;
  restaurant_name: string | null;
  email: string | null;
  request_type: 'reset' | 'delete' | string;
  reason: string | null;
  status: 'pending' | 'executed' | 'rejected' | 'cancelled' | string;
  requested_at: string;
  expires_at: string;
  processed_at: string | null;
  processed_by: string | null;
}

export interface DbStorageStats {
  bill_count: number;
  total_bill_bytes: number;
  avg_bill_bytes: number;
  summary_days: number;
  db_size_bytes?: number;
  db_size_pretty?: string;
  bills_table_pretty?: string;
  free_tier_limit_bytes?: number;
  all_bills_count?: number;
}
