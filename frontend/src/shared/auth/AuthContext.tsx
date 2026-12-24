import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { ApiError, apiRequest } from "@/shared/api/client";
import type { HelperRecord } from "@/shared/api/types";
import { isSupabaseConfigured, supabase } from "@/shared/lib/supabase";

export type AppRole = "citizen" | "helper" | "coordinator";

export interface AuthMeResponse {
  user_id: string;
  email: string | null;
  display_name: string;
  role: AppRole;
  verified: boolean;
  helper_id: string | null;
  helper_verified: boolean;
  helper_availability: string | null;
  require_auth: boolean;
}

interface AuthStatusResponse {
  supabase_configured: boolean;
  require_auth: boolean;
}

export interface HelperRegistrationMeta {
  roleLabel: string;
  skills?: string;
}

export interface SignUpResult {
  ok: boolean;
  needsEmailConfirmation: boolean;
  helperLinked: boolean;
  message: string;
}

interface AuthContextValue {
  supabaseReady: boolean;
  session: Session | null;
  user: User | null;
  profile: AuthMeResponse | null;
  requireAuth: boolean;
  loading: boolean;
  authError: string | null;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; message: string }>;
  signUp: (
    email: string,
    password: string,
    displayName: string,
    accountType: "citizen" | "helper",
    helperMeta?: HelperRegistrationMeta,
  ) => Promise<SignUpResult>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<AuthMeResponse | null>;
  registerHelperForAccount: (
    displayName: string,
    roleLabel: string,
    skills?: string,
  ) => Promise<{ ok: boolean; helper?: HelperRecord; message: string }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<AuthMeResponse | null>(null);
  const [requireAuth, setRequireAuth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadAuthStatus = useCallback(async () => {
    try {
      const res = await apiRequest<AuthStatusResponse>("/auth/status", { retries: 1 });
      setRequireAuth(Boolean(res.data.require_auth));
    } catch {
      // Keep default false in dev if API is briefly offline.
    }
  }, []);

  const refreshProfile = useCallback(async (): Promise<AuthMeResponse | null> => {
    try {
      const res = await apiRequest<AuthMeResponse>("/auth/me", { retries: 1 });
      setProfile(res.data);
      setRequireAuth(Boolean(res.data.require_auth));
      setAuthError(null);
      return res.data;
    } catch (err) {
      setProfile(null);
      if (err instanceof ApiError && err.status !== 401) {
        setAuthError(err.detail);
      }
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      await loadAuthStatus();

      if (!supabase) {
        if (active) {
          setSession(null);
          setProfile(null);
          setLoading(false);
        }
        return;
      }

      const { data, error } = await supabase.auth.getSession();
      if (!active) return;

      if (error) {
        setAuthError(error.message);
        setSession(null);
        setProfile(null);
        setLoading(false);
        return;
      }

      setSession(data.session);
      if (data.session) {
        await refreshProfile();
      } else {
        setProfile(null);
      }
      if (active) {
        setLoading(false);
      }
    }

    void bootstrap();

    if (!supabase) {
      return () => {
        active = false;
      };
    }

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (nextSession) {
        // Defer backend profile sync outside the auth callback to avoid deadlocks.
        window.setTimeout(() => {
          if (active) void refreshProfile();
        }, 0);
      } else {
        setProfile(null);
        setAuthError(null);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [loadAuthStatus, refreshProfile]);

  const registerHelperForAccount = useCallback(
    async (
      displayName: string,
      roleLabel: string,
      skills?: string,
    ): Promise<{ ok: boolean; helper?: HelperRecord; message: string }> => {
      try {
        const res = await apiRequest<{ profile: AuthMeResponse; helper: HelperRecord }>(
          "/auth/register-helper",
          {
            method: "POST",
            body: JSON.stringify({
              display_name: displayName.trim(),
              role_label: roleLabel.trim(),
              skills: skills?.trim() || undefined,
            }),
          },
        );
        setProfile(res.data.profile);
        return {
          ok: true,
          helper: res.data.helper,
          message:
            "Volunteer helper profile created (unverified & offline). A coordinator must verify your profile before you can go available.",
        };
      } catch (err) {
        return {
          ok: false,
          message:
            err instanceof ApiError
              ? err.detail
              : "Could not link a volunteer helper profile to your account.",
        };
      }
    },
    [],
  );

  const signIn = useCallback(
    async (email: string, password: string): Promise<{ ok: boolean; message: string }> => {
      if (!supabase) {
        return {
          ok: false,
          message: "Supabase Auth is not configured in frontend/.env.",
        };
      }
      setAuthError(null);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setAuthError(error.message);
        return { ok: false, message: error.message };
      }
      setSession(data.session);
      const me = await refreshProfile();
      return {
        ok: true,
        message: me
          ? `Signed in as ${me.email ?? email.trim()} (${me.role}).`
          : "Signed in successfully.",
      };
    },
    [refreshProfile],
  );

  const signUp = useCallback(
    async (
      email: string,
      password: string,
      displayName: string,
      accountType: "citizen" | "helper",
      helperMeta?: HelperRegistrationMeta,
    ): Promise<SignUpResult> => {
      if (!supabase) {
        return {
          ok: false,
          needsEmailConfirmation: false,
          helperLinked: false,
          message: "Supabase Auth is not configured in frontend/.env.",
        };
      }
      setAuthError(null);

      // Never trust client metadata for privileged roles — backend/trigger always enforces defaults.
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            display_name: displayName.trim(),
            requested_account_type: accountType,
            helper_role_label: helperMeta?.roleLabel.trim() || undefined,
            helper_skills: helperMeta?.skills?.trim() || undefined,
          },
        },
      });

      if (error) {
        setAuthError(error.message);
        return {
          ok: false,
          needsEmailConfirmation: false,
          helperLinked: false,
          message: error.message,
        };
      }

      if (!data.session) {
        return {
          ok: true,
          needsEmailConfirmation: true,
          helperLinked: false,
          message:
            accountType === "helper"
              ? "Account created! Please check your email to confirm your address, then sign in to finish activating your volunteer helper profile."
              : "Account created! Please check your email to confirm your address before signing in.",
        };
      }

      setSession(data.session);
      let helperLinked = false;
      if (accountType === "helper" && helperMeta?.roleLabel.trim()) {
        const linked = await registerHelperForAccount(
          displayName,
          helperMeta.roleLabel,
          helperMeta.skills,
        );
        helperLinked = linked.ok;
      } else {
        await refreshProfile();
      }

      return {
        ok: true,
        needsEmailConfirmation: false,
        helperLinked,
        message:
          accountType === "helper" && helperLinked
            ? "Volunteer helper account created (starts unverified & offline until verified by a coordinator)."
            : "Account created and signed in.",
      };
    },
    [refreshProfile, registerHelperForAccount],
  );

  const signOut = useCallback(async () => {
    setAuthError(null);
    if (supabase) {
      await supabase.auth.signOut();
    }
    setSession(null);
    setProfile(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        supabaseReady: isSupabaseConfigured && supabase !== null,
        session,
        user: session?.user ?? null,
        profile,
        requireAuth,
        loading,
        authError,
        signIn,
        signUp,
        signOut,
        refreshProfile,
        registerHelperForAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
