import { createClient } from 'npm:@supabase/supabase-js@2.105.4';

const VALID_PLAN_CODES = new Set(['M01', 'M06', 'Y01', 'LIF']);
const PLAN_CODE_TO_TYPE: Record<string, string> = {
  M01: 'monthly',
  M06: 'half-yearly',
  Y01: 'yearly',
  LIF: 'lifetime',
};
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESTAURANT_CODE_REGEX = /^[A-Z0-9]{2,12}(-[A-Z0-9]{2,12})?$/;
const BEARER_TOKEN_REGEX = /^Bearer\s+(\S+)$/i;
const DIGITS_ONLY_REGEX = /^\d+$/;

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const RATE_LIMIT_MAX_REQUESTS = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
// Match Admin Portal's LIF duration (99,999 days ≈ 274 years) while keeping fixed-term plans tight.
const MAX_LIFETIME_EXPIRY_OFFSET_MS = 100_000 * 24 * 60 * 60 * 1000;
const MAX_TERM_EXPIRY_OFFSET_MS = 10 * 365 * 24 * 60 * 60 * 1000;

const textEncoder = new TextEncoder();

// In-memory sliding-window rate limiter keyed by user ID (per edge isolate).
const rateLimitBuckets = new Map<string, number[]>();
let lastRateLimitPruneMs = 0;

// Module-level signing key cache keyed by SHA-256 digest of the raw env secret
// so key rotation takes effect automatically without retaining a duplicate secret copy.
let cachedPrivateKeyHash: string | null = null;
let cachedPrivateKey: CryptoKey | null = null;

function getAllowedOrigins(): Set<string> {
  const rawAllowedOrigins = Deno.env.get('ADMIN_ALLOWED_ORIGINS');
  if (rawAllowedOrigins === undefined) {
    return new Set(DEFAULT_DEV_ORIGINS);
  }
  return new Set(
    rawAllowedOrigins
      .split(',')
      .map((entry: string) => entry.trim().replace(/\/+$/, ''))
      .filter((entry: string) => entry.length > 0),
  );
}

function buildCorsHeaders(allowedOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
  if (allowedOrigin !== null) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function checkRateLimit(
  userId: string,
  nowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const cutoff = nowMs - RATE_LIMIT_WINDOW_MS;

  if (nowMs - lastRateLimitPruneMs >= RATE_LIMIT_WINDOW_MS || rateLimitBuckets.size >= 100) {
    for (const [key, timestamps] of rateLimitBuckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        rateLimitBuckets.delete(key);
      } else {
        rateLimitBuckets.set(key, active);
      }
    }
    lastRateLimitPruneMs = nowMs;
  }

  const recent = (rateLimitBuckets.get(userId) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitBuckets.set(userId, recent);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((recent[0] + RATE_LIMIT_WINDOW_MS - nowMs) / 1000),
    );
    return { allowed: false, retryAfterSec };
  }

  recent.push(nowMs);
  rateLimitBuckets.set(userId, recent);
  return { allowed: true, retryAfterSec: 0 };
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function getSigningKey(rawEnvKey: string): Promise<CryptoKey> {
  const keyHash = await sha256Hex(rawEnvKey);
  if (cachedPrivateKey && cachedPrivateKeyHash === keyHash) {
    return cachedPrivateKey;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawEnvKey);
  } catch {
    throw new Error('Invalid signing key JSON');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Invalid signing key structure');
  }

  const jwk = parsed as Record<string, unknown>;
  if (
    jwk.kty !== 'EC' ||
    jwk.crv !== 'P-256' ||
    typeof jwk.d !== 'string' ||
    jwk.d.trim().length === 0
  ) {
    throw new Error('Invalid signing key parameters');
  }

  const importedKey = await crypto.subtle.importKey(
    'jwk',
    jwk as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  cachedPrivateKey = importedKey;
  cachedPrivateKeyHash = keyHash;
  return importedKey;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const rawOrigin = req.headers.get('Origin');
  const hasOrigin = rawOrigin !== null;
  const origin = rawOrigin?.trim() ?? '';
  const allowedOrigins = getAllowedOrigins();

  if (hasOrigin && (!origin || !allowedOrigins.has(origin))) {
    return jsonResponse(
      { error: 'Forbidden: Origin not allowed' },
      403,
      buildCorsHeaders(null),
    );
  }

  const corsHeaders = buildCorsHeaders(hasOrigin ? origin : null);

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      { error: 'Method Not Allowed' },
      405,
      corsHeaders,
      { 'Allow': 'POST, OPTIONS' },
    );
  }

  try {
    const authHeader = req.headers.get('Authorization')?.trim() ?? '';
    const bearerMatch = BEARER_TOKEN_REGEX.exec(authHeader);
    if (!bearerMatch) {
      return jsonResponse({ error: 'Unauthorized' }, 401, corsHeaders);
    }
    const accessToken = bearerMatch[1];

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    if (!supabaseUrl || !supabaseAnonKey) {
      console.error('Server misconfiguration: missing required auth environment settings');
      return jsonResponse({ error: 'Internal server error' }, 500, corsHeaders);
    }

    const supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    const { data: { user }, error: userError } = await supabaseClient.auth.getUser(accessToken);
    if (userError || !user || !Boolean(user.email_confirmed_at)) {
      if (userError) {
        console.warn('Auth verification failed', {
          code: userError.code,
          status: userError.status,
        });
      }
      return jsonResponse({ error: 'Unauthorized' }, 401, corsHeaders);
    }

    if (user.app_metadata?.role !== 'superadmin') {
      return jsonResponse({ error: 'Forbidden' }, 403, corsHeaders);
    }

    const rateLimit = checkRateLimit(user.id, Date.now());
    if (!rateLimit.allowed) {
      return jsonResponse(
        { error: 'Too many requests' },
        429,
        corsHeaders,
        { 'Retry-After': String(rateLimit.retryAfterSec) },
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'Bad Request: Invalid JSON body' }, 400, corsHeaders);
    }

    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return jsonResponse({ error: 'Bad Request: Invalid request payload' }, 400, corsHeaders);
    }

    const payload = body as Record<string, unknown>;
    const rawPlanCode = payload.planCode;
    const rawRestaurantCode = payload.restaurantCode;
    const rawExpiry = payload.expiry;

    if (typeof rawPlanCode !== 'string' || typeof rawRestaurantCode !== 'string') {
      return jsonResponse(
        { error: 'Bad Request: Invalid planCode, expiry, or restaurantCode' },
        400,
        corsHeaders,
      );
    }

    const cleanPlan = rawPlanCode.trim().toUpperCase();
    const cleanCode = rawRestaurantCode.trim().toUpperCase();

    let expiryNum: number;
    if (typeof rawExpiry === 'number') {
      expiryNum = rawExpiry;
    } else if (typeof rawExpiry === 'string' && DIGITS_ONLY_REGEX.test(rawExpiry.trim())) {
      expiryNum = Number(rawExpiry.trim());
    } else {
      return jsonResponse(
        { error: 'Bad Request: Invalid planCode, expiry, or restaurantCode' },
        400,
        corsHeaders,
      );
    }

    const nowMs = Date.now();
    const maxExpiryOffsetMs =
      cleanPlan === 'LIF' ? MAX_LIFETIME_EXPIRY_OFFSET_MS : MAX_TERM_EXPIRY_OFFSET_MS;
    if (
      !VALID_PLAN_CODES.has(cleanPlan) ||
      cleanCode.length < 4 ||
      cleanCode.length > 25 ||
      !RESTAURANT_CODE_REGEX.test(cleanCode) ||
      !Number.isSafeInteger(expiryNum) ||
      expiryNum <= nowMs ||
      expiryNum > nowMs + maxExpiryOffsetMs
    ) {
      return jsonResponse(
        { error: 'Bad Request: Invalid planCode, expiry, or restaurantCode' },
        400,
        corsHeaders,
      );
    }

    const envPrivateKey = Deno.env.get('LICENSE_PRIVATE_KEY');
    if (!envPrivateKey) {
      console.error('Server misconfiguration: signing key is not configured');
      return jsonResponse({ error: 'Internal server error' }, 500, corsHeaders);
    }

    let signingKey: CryptoKey;
    try {
      signingKey = await getSigningKey(envPrivateKey);
    } catch (keyErr) {
      console.error(
        'Server misconfiguration: failed to load signing key:',
        keyErr instanceof Error ? keyErr.message : 'Unknown error',
      );
      return jsonResponse({ error: 'Internal server error' }, 500, corsHeaders);
    }

    const signingPayload = `${cleanPlan}-${expiryNum}-${cleanCode}`;
    const signatureBuffer = await crypto.subtle.sign(
      { name: 'ECDSA', hash: { name: 'SHA-256' } },
      signingKey,
      textEncoder.encode(signingPayload),
    );

    if (signatureBuffer.byteLength !== 64) {
      console.error('Unexpected ECDSA P-256 signature byte length:', signatureBuffer.byteLength);
      return jsonResponse({ error: 'Internal server error' }, 500, corsHeaders);
    }

    const signature = Array.from(new Uint8Array(signatureBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();

    // Atomic persistence: every signed key is either inserted into public.licenses
    // or atomically attached to a pending payment_request approval (zero untracked keys).
    const fullKey = `RESPOS-${cleanPlan}-${expiryNum}-${signature}`;
    const rawPaymentRequestId = typeof payload.paymentRequestId === 'string'
      ? payload.paymentRequestId.trim()
      : '';
    const hasPaymentRequest = rawPaymentRequestId.length > 0;

    if (hasPaymentRequest) {
      if (!UUID_REGEX.test(rawPaymentRequestId)) {
        return jsonResponse({ error: 'Bad Request: Invalid paymentRequestId' }, 400, corsHeaders);
      }
      const rawDurationDays = Number(payload.durationDays);
      const fallbackDays = Math.max(1, Math.round((expiryNum - nowMs) / (24 * 60 * 60 * 1000)));
      const safeDurationDays = Number.isFinite(rawDurationDays) && rawDurationDays > 0
        ? Math.min(Math.round(rawDurationDays), 36500)
        : Math.min(fallbackDays, 36500);
      const rawNotes = typeof payload.adminNotes === 'string' ? payload.adminNotes.trim().slice(0, 500) : '';

      const { error: approveError } = await supabaseClient.rpc('admin_process_payment_request', {
        p_request_id: rawPaymentRequestId,
        p_action: 'approve',
        p_license_key: fullKey,
        p_duration_days: safeDurationDays,
        p_admin_notes: rawNotes || null,
      });

      if (approveError) {
        console.error('Failed to approve payment request atomically:', {
          code: approveError.code,
          message: approveError.message,
        });
        return jsonResponse(
          { error: approveError.code === '42501' ? 'Forbidden' : 'Failed to approve payment request' },
          approveError.code === '42501' ? 403 : 400,
          corsHeaders,
        );
      }

      return jsonResponse({ signature, licenseKey: fullKey, approved: true }, 200, corsHeaders);
    }

    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseServiceRoleKey) {
      console.error('Server misconfiguration: missing service role key for atomic license insert');
      return jsonResponse({ error: 'Internal server error' }, 500, corsHeaders);
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    const expiryDays = Math.max(1, Math.round((expiryNum - nowMs) / (24 * 60 * 60 * 1000)));
    const { data: insertedLicense, error: insertError } = await adminClient
      .from('licenses')
      .insert({
        license_key: fullKey,
        plan_type: PLAN_CODE_TO_TYPE[cleanPlan] ?? 'monthly',
        expiry_days: expiryDays,
        status: 'active',
        restaurant_code: cleanCode,
        created_by: user.id,
      })
      .select()
      .single();

    if (insertError || !insertedLicense) {
      console.error('Atomic license insert failed:', {
        code: insertError?.code,
        message: insertError?.message,
      });
      return jsonResponse({ error: 'Failed to persist generated license' }, 500, corsHeaders);
    }

    // Best-effort audit log; failure never blocks persisted license response.
    try {
      const { error: auditError } = await adminClient.rpc('log_security_event', {
        p_actor_id: user.id,
        p_action: 'license_signed',
        p_target_table: 'licenses',
        p_target_id: cleanCode,
        p_metadata: { plan_code: cleanPlan, expiry: expiryNum, license_id: insertedLicense.id },
      });
      if (auditError) {
        console.warn('Audit log RPC returned an error', {
          code: auditError.code,
          message: auditError.message,
        });
      }
    } catch (auditErr) {
      console.warn(
        'Audit log RPC failed:',
        auditErr instanceof Error ? auditErr.message : 'Unknown error',
      );
    }

    return jsonResponse({ signature, licenseKey: fullKey, license: insertedLicense }, 200, corsHeaders);
  } catch (err) {
    console.error('Unhandled error in sign-license:', err);
    return jsonResponse({ error: 'Internal server error' }, 500, corsHeaders);
  }
});
