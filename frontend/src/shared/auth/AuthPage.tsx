import { useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  LogIn,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BrandMark, CARECALL_TAGLINE } from "@/shared/components/BrandMark";
import { useAuth } from "./AuthContext";

type AuthMode = "login" | "signup";

export function AuthPage({ defaultMode = "login" }: { defaultMode?: AuthMode }) {
  const {
    supabaseReady,
    user,
    profile,
    requireAuth,
    loading,
    signIn,
    signUp,
    signOut,
    registerHelperForAccount,
  } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextPath = searchParams.get("next");

  const [mode, setMode] = useState<AuthMode>(defaultMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accountType, setAccountType] = useState<"citizen" | "helper">("citizen");
  const [helperRole, setHelperRole] = useState("First Aider");
  const [helperSkills, setHelperSkills] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "success" | "info" | "error";
    message: string;
  } | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || password.length < 6) {
      setFeedback({
        tone: "error",
        message: "Enter a valid email address and password (minimum 6 characters).",
      });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    const res = await signIn(email, password);
    setSubmitting(false);
    if (!res.ok) {
      setFeedback({ tone: "error", message: res.message });
      return;
    }
    setFeedback({ tone: "success", message: res.message });
    if (nextPath && nextPath.startsWith("/")) {
      navigate(nextPath, { replace: true });
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (displayName.trim().length < 2) {
      setFeedback({ tone: "error", message: "Enter your full name or callsign (min 2 characters)." });
      return;
    }
    if (!email.trim() || password.length < 6) {
      setFeedback({
        tone: "error",
        message: "Enter a valid email address and password (minimum 6 characters).",
      });
      return;
    }
    if (accountType === "helper" && helperRole.trim().length < 2) {
      setFeedback({ tone: "error", message: "Specify your volunteer helper role." });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    const res = await signUp(
      email,
      password,
      displayName,
      accountType,
      accountType === "helper"
        ? { roleLabel: helperRole, skills: helperSkills }
        : undefined,
    );
    setSubmitting(false);

    if (!res.ok) {
      setFeedback({ tone: "error", message: res.message });
      return;
    }
    setFeedback({
      tone: res.needsEmailConfirmation ? "info" : "success",
      message: res.message,
    });
    if (res.needsEmailConfirmation) {
      setMode("login");
      setPassword("");
    } else if (nextPath && nextPath.startsWith("/")) {
      navigate(nextPath, { replace: true });
    }
  };

  const handleActivateHelper = async () => {
    if (!profile) return;
    setSubmitting(true);
    setFeedback(null);
    const res = await registerHelperForAccount(
      profile.display_name || user?.email?.split("@")[0] || "Volunteer Helper",
      helperRole.trim() || "First Aider",
      helperSkills.trim() || undefined,
    );
    setSubmitting(false);
    setFeedback({
      tone: res.ok ? "success" : "error",
      message: res.message,
    });
  };

  return (
    <div className="carecall-ambient flex min-h-screen items-center justify-center bg-charcoal-950 px-4 py-10 text-ash-100">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-2 text-xs text-ash-400 hover:text-ash-200">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to CareCall</span>
          </Link>
          <span className="rounded-full border border-charcoal-700 bg-charcoal-900 px-2.5 py-0.5 font-mono text-[10px] text-ash-400">
            REQUIRE_AUTH: {requireAuth ? "true" : "false"}
          </span>
        </div>

        <div className="rounded-2xl border border-charcoal-750 bg-charcoal-900/95 p-6 shadow-[0_24px_80px_-20px_rgba(0,0,0,0.85)]">
          <div className="text-center">
            <div className="inline-flex justify-center">
              <BrandMark size="md" />
            </div>
            <p className="mt-2 text-xs text-ash-400">{CARECALL_TAGLINE}</p>
          </div>

          {!supabaseReady && (
            <div className="mt-4 rounded-xl border border-coral-500/35 bg-coral-500/10 p-3 text-xs text-coral-200">
              Supabase Auth is not configured in <span className="font-mono">frontend/.env</span>.
              Set <span className="font-mono">VITE_SUPABASE_URL</span> and{" "}
              <span className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</span> first.
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-ash-400">
              <Loader2 className="h-4 w-4 animate-spin text-violet-400" aria-hidden="true" />
              <span>Checking Supabase session…</span>
            </div>
          ) : user ? (
            <div className="mt-6 space-y-4">
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Signed In</span>
                  </span>
                  <span className="rounded-full border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 font-mono text-[10px] uppercase text-violet-200">
                    role: {profile?.role ?? "loading…"}
                  </span>
                </div>
                <div className="text-ash-100 font-medium">{profile?.display_name || "CareCall User"}</div>
                <div className="font-mono text-[11px] text-ash-300">{user.email}</div>
                <div className="flex flex-wrap gap-2 pt-1 font-mono text-[10px] text-ash-400">
                  <span>verified: {profile?.verified ? "yes" : "no"}</span>
                  <span>•</span>
                  <span>
                    helper profile: {profile?.helper_id ? `linked (${profile.helper_verified ? "verified" : "unverified"})` : "none"}
                  </span>
                </div>
              </div>

              {profile && profile.role === "citizen" && !profile.helper_id && (
                <div className="space-y-2.5 rounded-xl border border-charcoal-750 bg-charcoal-950/70 p-3.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Want to help as a volunteer?</span>
                  </div>
                  <p className="text-[11px] text-ash-400">
                    Create a linked helper profile (starts unverified &amp; offline until a coordinator verifies you).
                  </p>
                  <input
                    type="text"
                    value={helperRole}
                    onChange={(e) => setHelperRole(e.target.value)}
                    placeholder="Role (e.g. First Aider)"
                    className="w-full rounded-xl border border-charcoal-700 bg-charcoal-900 px-3 py-1.5 text-xs text-ash-100"
                  />
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleActivateHelper()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2 text-xs font-semibold text-emerald-200 disabled:opacity-50"
                  >
                    {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                    <span>Activate Volunteer Helper Profile</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <Link
                  to="/citizen"
                  className="rounded-xl border border-coral-500/35 bg-coral-500/10 py-2.5 text-center text-xs font-semibold text-coral-200 hover:bg-coral-500/20"
                >
                  Citizen App
                </Link>
                <Link
                  to={profile?.role === "coordinator" ? "/dashboard" : "/citizen/helper"}
                  className="rounded-xl border border-violet-500/35 bg-violet-500/10 py-2.5 text-center text-xs font-semibold text-violet-200 hover:bg-violet-500/20"
                >
                  {profile?.role === "coordinator" ? "Coordinator Console" : "Volunteer Helper"}
                </Link>
              </div>

              <button
                type="button"
                onClick={() => void signOut()}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-charcoal-700 bg-charcoal-950 py-2.5 text-xs font-semibold text-ash-300 transition hover:border-coral-500/40 hover:text-coral-200"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              {/* Tabs */}
              <div className="grid grid-cols-2 rounded-xl border border-charcoal-800 bg-charcoal-950 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setFeedback(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                    mode === "login"
                      ? "bg-charcoal-800 text-ash-100"
                      : "text-ash-400 hover:text-ash-200"
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign In</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("signup");
                    setFeedback(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                    mode === "signup"
                      ? "bg-charcoal-800 text-ash-100"
                      : "text-ash-400 hover:text-ash-200"
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Create Account</span>
                </button>
              </div>

              {feedback && (
                <div
                  role={feedback.tone === "error" ? "alert" : "status"}
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
                    feedback.tone === "success"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                      : feedback.tone === "info"
                        ? "border-violet-500/35 bg-violet-500/10 text-violet-200"
                        : "border-coral-500/35 bg-coral-500/10 text-coral-200"
                  }`}
                >
                  {feedback.tone === "error" ? (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-coral-400" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                  )}
                  <span>{feedback.message}</span>
                </div>
              )}

              {mode === "login" ? (
                <form onSubmit={(e) => void handleLogin(e)} className="space-y-3">
                  <label className="block space-y-1 text-xs">
                    <span className="text-ash-300">Email</span>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
                    />
                  </label>
                  <label className="block space-y-1 text-xs">
                    <span className="text-ash-300">Password</span>
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={submitting || !supabaseReady}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 to-coral-500 py-2.5 text-xs font-semibold text-ash-100 transition hover:brightness-110 disabled:opacity-45"
                  >
                    {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <LogIn className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span>Sign In</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={(e) => void handleSignUp(e)} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setAccountType("citizen")}
                      className={`rounded-xl border p-2.5 text-left text-xs transition ${
                        accountType === "citizen"
                          ? "border-coral-500/50 bg-coral-500/12 text-coral-200"
                          : "border-charcoal-750 bg-charcoal-950 text-ash-400"
                      }`}
                    >
                      <div className="font-semibold">Citizen</div>
                      <div className="mt-0.5 text-[10px] opacity-80">Report &amp; request help</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccountType("helper")}
                      className={`rounded-xl border p-2.5 text-left text-xs transition ${
                        accountType === "helper"
                          ? "border-emerald-500/50 bg-emerald-500/12 text-emerald-200"
                          : "border-charcoal-750 bg-charcoal-950 text-ash-400"
                      }`}
                    >
                      <div className="font-semibold">Volunteer Helper</div>
                      <div className="mt-0.5 text-[10px] opacity-80">Starts unverified</div>
                    </button>
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="text-ash-300">Full name or callsign</span>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your name"
                      className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
                    />
                  </label>
                  <label className="block space-y-1 text-xs">
                    <span className="text-ash-300">Email</span>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
                    />
                  </label>
                  <label className="block space-y-1 text-xs">
                    <span className="text-ash-300">Password (min 6 chars)</span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Choose a strong password"
                      className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100 placeholder:text-ash-500 focus:border-violet-500"
                    />
                  </label>

                  {accountType === "helper" && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1 text-xs">
                        <span className="text-ash-300">Helper role</span>
                        <input
                          type="text"
                          required
                          value={helperRole}
                          onChange={(e) => setHelperRole(e.target.value)}
                          placeholder="First Aider"
                          className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100"
                        />
                      </label>
                      <label className="block space-y-1 text-xs">
                        <span className="text-ash-300">Skills (opt.)</span>
                        <input
                          type="text"
                          value={helperSkills}
                          onChange={(e) => setHelperSkills(e.target.value)}
                          placeholder="CPR, Safety"
                          className="w-full rounded-xl border border-charcoal-700 bg-charcoal-950 px-3 py-2 text-xs text-ash-100"
                        />
                      </label>
                    </div>
                  )}

                  <p className="text-[10px] leading-relaxed text-ash-500">
                    Coordinator roles cannot be self-registered. New helper accounts always start unverified and offline until approved by a coordinator.
                  </p>

                  <button
                    type="submit"
                    disabled={submitting || !supabaseReady}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-violet-500 py-2.5 text-xs font-semibold text-ash-100 transition hover:brightness-110 disabled:opacity-45"
                  >
                    {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span>Create {accountType === "helper" ? "Helper" : "Citizen"} Account</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
