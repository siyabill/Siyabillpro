import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const VALID_PLAN_CODES = new Set(['M01', 'M06', 'Y01', 'LIF']);

serve(async (req) => {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  }

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized: Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    if (!supabaseUrl || !supabaseAnonKey) {
      return new Response(JSON.stringify({ error: 'Server misconfigured: Supabase credentials missing' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const supabaseClient = createClient(
      supabaseUrl,
      supabaseAnonKey,
      { global: { headers: { Authorization: authHeader } } }
    )

    const { data: { user }, error: userError } = await supabaseClient.auth.getUser()
    if (userError || !user || !user.email_confirmed_at) {
      return new Response(JSON.stringify({ error: `Unauthorized: User session invalid - ${userError?.message || ''}` }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const isSuperadmin =
      user.app_metadata?.role === 'superadmin' ||
      user.email === 'gudduk483@gmail.com';
    if (!isSuperadmin) {
      return new Response(JSON.stringify({ error: 'Forbidden: Only the superadmin can generate license signatures' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const { planCode, expiry, restaurantCode } = await req.json()
    const cleanPlan = String(planCode || '').trim().toUpperCase();
    const cleanCode = String(restaurantCode || '').trim().toUpperCase();
    const expiryNum = Number(expiry);

    if (!VALID_PLAN_CODES.has(cleanPlan) || !cleanCode || !Number.isFinite(expiryNum) || expiryNum <= 0) {
      return new Response(JSON.stringify({ error: 'Bad Request: Invalid planCode, expiry, or restaurantCode' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const envPrivateKey = Deno.env.get('LICENSE_PRIVATE_KEY');
    if (!envPrivateKey) {
      return new Response(JSON.stringify({ error: 'Server misconfigured: LICENSE_PRIVATE_KEY secret is not configured' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    let privateKeyJwk: JsonWebKey;
    try {
      privateKeyJwk = JSON.parse(envPrivateKey);
    } catch {
      return new Response(JSON.stringify({ error: 'Server misconfigured: Invalid LICENSE_PRIVATE_KEY JSON' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const raw = `${cleanPlan}-${expiryNum}-${cleanCode}`;
    const encoder = new TextEncoder();
    const data = encoder.encode(raw);

    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      privateKeyJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"]
    );

    const signatureBuffer = await crypto.subtle.sign(
      { name: "ECDSA", hash: { name: "SHA-256" } },
      cryptoKey,
      data
    );

    const signatureArray = Array.from(new Uint8Array(signatureBuffer));
    const signature = signatureArray.map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();

    return new Response(JSON.stringify({ signature }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
