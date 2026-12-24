import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const RAW_SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL?.trim() ?? "";
const RAW_SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";

/**
 * Guardrail: refuse to initialize in the browser if a secret/service-role key
 * is accidentally placed into a VITE_ environment variable.
 */
function looksLikeSecretKey(key: string): boolean {
  return key.startsWith("sb_secret_") || key.toLowerCase().includes("service_role");
}

function parseProjectHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export const SUPABASE_URL = RAW_SUPABASE_URL.replace(/\/+$/, "");
export const SUPABASE_PROJECT_HOST = SUPABASE_URL
  ? parseProjectHost(SUPABASE_URL)
  : null;

const hasSecretKeyMistake = looksLikeSecretKey(RAW_SUPABASE_PUBLISHABLE_KEY);

export const isSupabaseConfigured = Boolean(
  SUPABASE_URL &&
    SUPABASE_PROJECT_HOST &&
    RAW_SUPABASE_PUBLISHABLE_KEY &&
    !hasSecretKeyMistake,
);

/**
 * Shared browser Supabase client.
 * Returns null when env vars are unset so existing CareCall UI continues working cleanly.
 * Never hardcode credentials or pass secret/service_role keys into frontend code.
 */
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(SUPABASE_URL, RAW_SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export interface SupabaseVerificationResult {
  configured: boolean;
  reachable: boolean;
  status: "connected" | "not_configured" | "invalid_config" | "unauthorized" | "error";
  projectHost: string | null;
  message: string;
}

/**
 * Safe, read-only connectivity check against Supabase Auth settings.
 * Does not require any database tables, does not query user records, and never exposes keys.
 */
export async function verifySupabaseConnection(): Promise<SupabaseVerificationResult> {
  if (hasSecretKeyMistake) {
    return {
      configured: false,
      reachable: false,
      status: "invalid_config",
      projectHost: SUPABASE_PROJECT_HOST,
      message:
        "Refused to use a secret/service_role key in VITE_SUPABASE_PUBLISHABLE_KEY. Replace it with your Publishable Key.",
    };
  }

  if (!isSupabaseConfigured || !SUPABASE_PROJECT_HOST) {
    return {
      configured: false,
      reachable: false,
      status: "not_configured",
      projectHost: null,
      message:
        "Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in frontend/.env to enable Supabase.",
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
      method: "GET",
      headers: {
        apikey: RAW_SUPABASE_PUBLISHABLE_KEY,
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (response.ok) {
      return {
        configured: true,
        reachable: true,
        status: "connected",
        projectHost: SUPABASE_PROJECT_HOST,
        message: "Supabase project is reachable and accepted the publishable key.",
      };
    }

    if (response.status === 401 || response.status === 403) {
      return {
        configured: true,
        reachable: true,
        status: "unauthorized",
        projectHost: SUPABASE_PROJECT_HOST,
        message: `Supabase rejected the publishable key (HTTP ${response.status}).`,
      };
    }

    return {
      configured: true,
      reachable: false,
      status: "error",
      projectHost: SUPABASE_PROJECT_HOST,
      message: `Unexpected HTTP ${response.status} from Supabase Auth settings endpoint.`,
    };
  } catch {
    return {
      configured: true,
      reachable: false,
      status: "error",
      projectHost: SUPABASE_PROJECT_HOST,
      message: "Unable to reach the configured Supabase project URL.",
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}
