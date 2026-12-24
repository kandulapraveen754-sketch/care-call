import { type ReactNode } from "react";
import { Loader2, Lock, LogOut, ShieldAlert } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useAuth, type AppRole } from "./AuthContext";

interface RoleGuardProps {
  allowedRoles: AppRole[];
  areaLabel: string;
  children: ReactNode;
}

/**
 * Enforces role-based route protection using the server-verified PostgreSQL role
 * returned by GET /api/v1/auth/me (NEVER trusts client user_metadata).
 *
 * - When REQUIRE_AUTH=true: unauthenticated visitors must sign in first.
 * - Whenever a user IS signed in (even in local dev REQUIRE_AUTH=false): their
 *   real database role is strictly enforced so citizens/helpers cannot open the
 *   coordinator console.
 */
export function RoleGuard({ allowedRoles, areaLabel, children }: RoleGuardProps) {
  const { user, profile, requireAuth, loading, signOut } = useAuth();
  const location = useLocation();
  const next = encodeURIComponent(location.pathname + location.search);

  if (loading) {
    return (
      <div className="flex min-h-[260px] items-center justify-center gap-2 text-xs text-ash-400">
        <Loader2 className="h-4 w-4 animate-spin text-violet-400" aria-hidden="true" />
        <span>Verifying session and role…</span>
      </div>
    );
  }

  // Strictly block unauthenticated users when REQUIRE_AUTH=true
  if (!user && requireAuth) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-charcoal-750 bg-charcoal-900 p-6 text-center space-y-4">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-violet-500/35 bg-violet-500/15 text-violet-300">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-ash-100">Sign In Required</h2>
          <p className="mt-1 text-xs leading-relaxed text-ash-400">
            Authentication is enforced (<span className="font-mono">REQUIRE_AUTH=true</span>).
            Sign in with an authorized account to access <strong>{areaLabel}</strong>.
          </p>
        </div>
        <div className="flex justify-center gap-2">
          <Link
            to={`/auth?next=${next}`}
            className="rounded-xl bg-gradient-to-r from-violet-500 to-coral-500 px-4 py-2 text-xs font-semibold text-ash-100"
          >
            Sign In / Create Account
          </Link>
          <Link
            to="/"
            className="rounded-xl border border-charcoal-700 bg-charcoal-950 px-4 py-2 text-xs font-medium text-ash-300"
          >
            Home
          </Link>
        </div>
      </div>
    );
  }

  // Whenever signed in, strictly enforce the server-verified PostgreSQL role.
  if (user && profile && !allowedRoles.includes(profile.role)) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-coral-500/35 bg-charcoal-900 p-6 text-center space-y-4">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-coral-500/40 bg-coral-500/15 text-coral-300">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-ash-100">Access Restricted (403)</h2>
          <p className="mt-1 text-xs leading-relaxed text-ash-300">
            Your account role is{" "}
            <span className="rounded bg-charcoal-950 px-1.5 py-0.5 font-mono text-ember-300">
              {profile.role}
            </span>
            . Access to <strong>{areaLabel}</strong> requires:{" "}
            <span className="font-mono text-emerald-300">
              {allowedRoles.join(" or ")}
            </span>
            .
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link
            to="/citizen"
            className="rounded-xl border border-coral-500/35 bg-coral-500/15 px-4 py-2 text-xs font-semibold text-coral-200"
          >
            Open Citizen App
          </Link>
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-charcoal-700 bg-charcoal-950 px-4 py-2 text-xs font-medium text-ash-300 hover:text-ash-100"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
