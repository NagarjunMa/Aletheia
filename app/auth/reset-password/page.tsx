"use client";

import { Suspense, useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { readExtensionAuthIntent } from "../login/redirect";

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-20">
          <div className="w-8 h-8 border-2 border-[hsl(var(--primary))] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const { query } = readExtensionAuthIntent(searchParams);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionError, setSessionError] = useState(false);

  useEffect(() => {
    const supabase = createClient();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setSessionReady(true);
      }
    });

    const timeout = setTimeout(() => {
      if (!sessionReady) {
        setSessionError(true);
      }
    }, 5000);

    return () => {
      subscription.unsubscribe();
      clearTimeout(timeout);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }

    setLoading(true);

    const supabase = createClient();
    const { error: updateError } = await supabase.auth.updateUser({
      password,
    });

    if (updateError) {
      if (updateError.message.includes("same password")) {
        setError("New password must be different from your current password");
      } else {
        setError(updateError.message);
      }
      setLoading(false);
      return;
    }

    setSuccess(true);
    setLoading(false);
  }

  // Error state - invalid or expired reset link
  if (sessionError && !sessionReady) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="glass rounded-2xl p-8 w-full max-w-md animate-fade-in text-center">
          <div className="mb-4 flex items-center justify-center">
            <div className="w-16 h-16 rounded-full bg-[hsl(var(--destructive))]/20 flex items-center justify-center">
              <svg
                className="w-8 h-8 text-[hsl(var(--destructive))]"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z"
                />
              </svg>
            </div>
          </div>
          <h1 className="text-2xl font-bold text-white mb-2">
            Invalid reset link
          </h1>
          <p className="text-sm text-[hsl(var(--muted-foreground))] mb-6">
            This password reset link has expired or is invalid. Please request a
            new one.
          </p>
          <Link
            href={`/auth/forgot-password${query}`}
            className="inline-block rounded-[10px] bg-primary px-6 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[#367960]"
          >
            Request new link
          </Link>
        </div>
      </div>
    );
  }

  // Success state
  if (success) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="glass rounded-2xl p-8 w-full max-w-md animate-fade-in text-center">
          <div className="mb-4 flex items-center justify-center">
            <div className="flex size-16 items-center justify-center rounded-full border border-accent/25 bg-accent/10">
              <svg
                className="size-8 text-accent"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2.5}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M5 13l4 4L19 7"
                />
              </svg>
            </div>
          </div>
          <h1 className="text-2xl font-bold text-white mb-2">
            Password updated!
          </h1>
          <p className="text-sm text-[hsl(var(--muted-foreground))] mb-6">
            Your password has been reset successfully. You can now sign in with
            your new password.
          </p>
          <Link
            href={`/auth/login${query}`}
            className="inline-block rounded-[10px] bg-primary px-6 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[#367960]"
          >
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  // Loading state - waiting for recovery session
  if (!sessionReady) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="glass rounded-2xl p-8 w-full max-w-md animate-fade-in text-center">
          <div className="mb-4 flex items-center justify-center">
            <div className="w-8 h-8 border-2 border-[hsl(var(--primary))] border-t-transparent rounded-full animate-spin" />
          </div>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            Verifying reset link...
          </p>
        </div>
      </div>
    );
  }

  // Password reset form
  return (
    <div className="w-full max-w-[420px] mx-auto animate-fade-in">
      {/* Logo + brand */}
      <div className="flex items-center gap-3 mb-10">
        <Image
          src="/Aletheia.svg"
          alt="Aletheia"
          width={36}
          height={36}
          className="rounded-lg"
        />
        <span
          style={{
            fontFamily:
              "var(--font-flaviotte), var(--font-cormorant), Georgia, serif",
            fontWeight: 300,
            fontSize: "1.4rem",
            color: "white",
            letterSpacing: "0.04em",
          }}
        >
          Aletheia
        </span>
      </div>

      {/* Heading */}
      <h1 className="text-3xl font-bold text-white mb-2">Set new password</h1>
      <p className="text-[hsl(var(--muted-foreground))] mb-8">
        Choose a strong password for your account
      </p>

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="password"
            className="block text-sm font-medium text-[hsl(var(--muted-foreground))] mb-1.5"
          >
            New password
          </label>
          <div className="relative">
            <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[hsl(var(--muted-foreground))]" />
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoFocus
              autoComplete="new-password"
              placeholder="••••••••"
              minLength={8}
              className="w-full rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--input))] pl-10 pr-10 py-2.5 text-sm text-white placeholder:text-[hsl(var(--muted-foreground))] focus:outline-hidden focus:ring-2 focus:ring-[hsl(var(--ring))] transition-colors"
            />
            <button
              type="button"
              onClick={() => setShowPassword((shown) => !shown)}
              aria-label={
                showPassword ? "Hide new password" : "Show new password"
              }
              aria-pressed={showPassword}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-[hsl(var(--muted-foreground))] transition-colors hover:text-white focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="confirmPassword"
            className="block text-sm font-medium text-[hsl(var(--muted-foreground))] mb-1.5"
          >
            Confirm new password
          </label>
          <div className="relative">
            <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[hsl(var(--muted-foreground))]" />
            <input
              id="confirmPassword"
              type={showConfirm ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              autoComplete="new-password"
              placeholder="••••••••"
              minLength={8}
              className="w-full rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--input))] pl-10 pr-10 py-2.5 text-sm text-white placeholder:text-[hsl(var(--muted-foreground))] focus:outline-hidden focus:ring-2 focus:ring-[hsl(var(--ring))] transition-colors"
            />
            <button
              type="button"
              onClick={() => setShowConfirm((shown) => !shown)}
              aria-label={
                showConfirm
                  ? "Hide confirmed password"
                  : "Show confirmed password"
              }
              aria-pressed={showConfirm}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-[hsl(var(--muted-foreground))] transition-colors hover:text-white focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
            >
              {showConfirm ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {error && (
          <p className="text-sm text-[hsl(var(--destructive))] bg-[hsl(var(--destructive))]/10 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-[10px] bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[#367960] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Updating..." : "Update password"}
        </button>
      </form>
    </div>
  );
}
