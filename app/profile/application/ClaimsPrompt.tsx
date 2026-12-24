"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { CheckCircle2 } from "lucide-react";
import type { CandidateEvidenceRecord } from "@/lib/candidate-profile/service";
import {
  claimsProgress,
  claimsPromptState,
  type ClaimsRunStatus,
} from "@/lib/candidate-profile/claims-prompt";
import {
  pendingSourceNames,
  understandingBannerView,
  type UnderstandingBannerView,
  type UnderstandingProgress,
} from "@/lib/candidate-profile/understanding-status";

/**
 * A dismissal count kept per browser. Storage can be blocked, so the in-memory
 * value keeps the session consistent.
 */
function createCountStore(storageKey: string) {
  let memoryCount: number | null = null;
  const listeners = new Set<() => void>();
  const read = () => {
    try {
      const value = Number(window.localStorage.getItem(storageKey));
      return Number.isInteger(value) && value > 0 ? value : 0;
    } catch {
      return 0;
    }
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },
    getSnapshot: () => memoryCount ?? read(),
    write(count: number) {
      memoryCount = count;
      try {
        window.localStorage.setItem(storageKey, String(count));
      } catch {
        // The prompt then returns on the next visit.
      }
      listeners.forEach((listener) => listener());
    },
  };
}

const claimsDismissal = createCountStore(
  "aletheia.claimsPrompt.dismissedCount",
);
const understandingDismissal = createCountStore(
  "aletheia.understandingPrompt.dismissedCount",
);
const { subscribe, getSnapshot, write: writeDismissedCount } = claimsDismissal;

/**
 * Per-browser prompt asking users to create approved claims. Dismissal is a
 * viewer convenience stored with the number of projects that needed claims, so
 * the prompt returns when that number grows.
 */
export default function ClaimsPrompt({
  evidence,
  disabled,
  onCreate,
}: {
  evidence: CandidateEvidenceRecord[];
  disabled: boolean;
  onCreate: (_evidenceId: string) => void;
}) {
  // null on the server and first render, so the prompt never flashes for a
  // user who already dismissed it.
  const dismissedCount = useSyncExternalStore<number | null>(
    subscribe,
    getSnapshot,
    () => null,
  );

  const { count, firstId, show } = claimsPromptState(
    evidence,
    dismissedCount ?? 0,
  );
  if (dismissedCount === null || !show || !firstId) return null;

  return (
    <section
      data-tour="claims"
      role="status"
      aria-labelledby="claims-prompt-title"
      className="mt-5 rounded-lg border border-accent/25 bg-accent/10 p-4"
    >
      <h3
        id="claims-prompt-title"
        className="text-base font-semibold text-foreground"
      >
        Turn your projects into approved claims
      </h3>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
        Aletheia only uses facts you have approved. Claims are short statements
        that each keep their own qualifiers. Creating them lets it write
        specific notes that match job posts.
      </p>
      <p className="mt-2 text-sm font-medium text-foreground">
        {count === 1
          ? "1 project still needs claims."
          : `${count} projects still need claims.`}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onCreate(firstId)}
          className="rounded-lg border border-primary/25 bg-primary/10 px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45"
        >
          Create claims
        </button>
        <button
          type="button"
          onClick={() => {
            writeDismissedCount(count);
          }}
          className="rounded-lg px-3 py-2 text-sm text-accent focus-visible:outline-2 focus-visible:outline-accent"
        >
          Not now
        </button>
      </div>
    </section>
  );
}

const COMPLETE_NOTICE_MS = 5000;
const primaryButton =
  "rounded-lg border border-primary/25 bg-primary/10 px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45";
const quietButton =
  "rounded-lg px-3 py-2 text-sm text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45";

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="h-1.5 overflow-hidden rounded-full bg-white/8"
    >
      <div
        className="h-full rounded-full bg-accent/78 transition-[width] motion-reduce:transition-none"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

/**
 * Automatic claims progress, shown at the top of the profile. "Create claims"
 * generates claims for every project that needs them; nothing opens a review.
 * "Not now" collapses the prompt to one line but keeps the count visible.
 */
export function AutoClaimsPrompt({
  evidence,
  runs,
  disabled,
  run,
  message,
  onCreateAll,
  understanding,
}: {
  evidence: CandidateEvidenceRecord[];
  /** Runs finished in this page session, by project id. */
  runs: Record<string, ClaimsRunStatus>;
  disabled: boolean;
  /** Bulk run in progress: projects finished so far out of the total. */
  run: { done: number; total: number } | null;
  message?: string;
  onCreateAll: (_evidenceIds: string[]) => void;
  /** Present only when stored career understanding is enabled. */
  understanding?: UnderstandingPromptProps;
}) {
  const dismissedCount = useSyncExternalStore<number | null>(
    subscribe,
    getSnapshot,
    () => null,
  );
  const progress = claimsProgress(evidence, dismissedCount ?? 0, runs);

  // "All projects have claims" appears only after watching the last one finish.
  const open = progress.needing + progress.review;
  const [lastOpen, setLastOpen] = useState(open);
  const [justCompleted, setJustCompleted] = useState(false);
  if (lastOpen !== open) {
    setLastOpen(open);
    setJustCompleted(lastOpen > 0 && open === 0);
  }
  useEffect(() => {
    if (!justCompleted) return;
    const timer = window.setTimeout(
      () => setJustCompleted(false),
      COMPLETE_NOTICE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [justCompleted]);

  const understandingDismissed = useSyncExternalStore<number | null>(
    understandingDismissal.subscribe,
    understandingDismissal.getSnapshot,
    () => null,
  );
  // "Ready to use" appears only after watching the last source finish.
  const pendingSources = understanding?.progress.pending.length ?? 0;
  const [lastPending, setLastPending] = useState(pendingSources);
  const [sourcesJustReady, setSourcesJustReady] = useState(false);
  if (lastPending !== pendingSources) {
    setLastPending(pendingSources);
    setSourcesJustReady(lastPending > 0 && pendingSources === 0);
  }
  useEffect(() => {
    if (!sourcesJustReady) return;
    const timer = window.setTimeout(
      () => setSourcesJustReady(false),
      COMPLETE_NOTICE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [sourcesJustReady]);

  if (dismissedCount === null || understandingDismissed === null) return null;
  const bannerView = understanding
    ? understandingBannerView({
        claimsView: progress.view,
        progress: understanding.progress,
        running: Boolean(understanding.run),
        justCompleted: sourcesJustReady,
        dismissedCount: understandingDismissed,
      })
    : "claims";
  if (understanding && bannerView !== "claims")
    return (
      <UnderstandingPrompt
        view={bannerView}
        disabled={disabled}
        onDismiss={() => understandingDismissal.write(pendingSources)}
        {...understanding}
      />
    );
  if (progress.view === "hidden") return null;
  if (progress.view === "complete")
    return justCompleted ? (
      <p
        role="status"
        className="flex items-center gap-2 rounded-lg border border-accent/25 bg-accent/10 px-4 py-2.5 text-sm font-medium text-foreground"
      >
        <CheckCircle2 className="h-4 w-4 text-accent" aria-hidden={true} />
        All projects have claims
      </p>
    ) : null;

  const working = run
    ? `Creating claims… ${Math.min(run.done + 1, run.total)} of ${run.total}`
    : null;
  const create = (
    <button
      type="button"
      disabled={disabled || Boolean(run)}
      onClick={() => onCreateAll(progress.needingIds)}
      className={progress.view === "chip" ? quietButton : primaryButton}
    >
      Create claims
    </button>
  );
  const status = (working || message) && (
    <p role="status" className="text-sm text-muted-foreground">
      {working ?? message}
    </p>
  );

  if (progress.view === "review")
    return (
      <section
        data-tour="claims"
        aria-label="Claims progress"
        className="rounded-lg border border-accent/20 bg-accent/7 px-4 py-2"
      >
        <p className="text-sm font-medium text-foreground">{progress.label}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Open a project, choose Review facts, then Review claims to approve
          them.
        </p>
        <div className="mt-2">
          <ProgressBar percent={progress.percent} label={progress.label} />
        </div>
      </section>
    );

  if (progress.view === "chip")
    return (
      <section
        data-tour="claims"
        aria-label="Claims progress"
        className="rounded-lg border border-accent/20 bg-accent/7 px-4 py-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="text-sm font-medium text-foreground">
            {progress.label}
          </p>
          {working ? status : create}
        </div>
        <div className="mt-2">
          <ProgressBar percent={progress.percent} label={progress.label} />
        </div>
        {!working && message && <div className="mt-2">{status}</div>}
      </section>
    );

  return (
    <section
      data-tour="claims"
      aria-labelledby="auto-claims-prompt-title"
      className="rounded-lg border border-accent/25 bg-accent/10 p-4"
    >
      <h3
        id="auto-claims-prompt-title"
        className="text-base font-semibold text-foreground"
      >
        Turn your projects into claims
      </h3>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
        Claims are short statements taken only from what you wrote, each keeping
        its own conditions and numbers. Aletheia checks every claim against your
        text before using it, and you can edit or delete any of them.
      </p>
      <p className="mt-3 text-sm font-medium text-foreground">
        {progress.label}
      </p>
      <div className="mt-2 max-w-md">
        <ProgressBar percent={progress.percent} label={progress.label} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {create}
        <button
          type="button"
          disabled={Boolean(run)}
          onClick={() => writeDismissedCount(progress.needing)}
          className={quietButton}
        >
          Not now
        </button>
        {status}
      </div>
    </section>
  );
}

type UnderstandingPromptProps = {
  progress: UnderstandingProgress;
  /** Run in progress: sources finished so far out of the total. */
  run: { done: number; total: number } | null;
  message?: string;
  onUpdate: (_keys: string[]) => void;
};

/**
 * The same banner once claims are done: how much of the user's information is
 * ready for application answers, and one button to read the rest.
 */
function UnderstandingPrompt({
  view,
  progress,
  run,
  message,
  disabled,
  onUpdate,
  onDismiss,
}: UnderstandingPromptProps & {
  view: Exclude<UnderstandingBannerView, "claims">;
  disabled: boolean;
  onDismiss: () => void;
}) {
  if (view === "complete")
    return (
      <p
        role="status"
        className="flex items-center gap-2 rounded-lg border border-accent/25 bg-accent/10 px-4 py-2.5 text-sm font-medium text-foreground"
      >
        <CheckCircle2 className="h-4 w-4 text-accent" aria-hidden={true} />
        All your information is ready to use
      </p>
    );

  const bar = <ProgressBar percent={progress.percent} label={progress.label} />;
  const failed = progress.pending.filter(({ state }) => state === "failed");
  const update = (quiet: boolean) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onUpdate(progress.pending.map(({ key }) => key))}
      className={quiet ? quietButton : primaryButton}
    >
      {failed.length === progress.pending.length ? "Try again" : "Update"}
    </button>
  );
  const note = message && (
    <p role="status" className="text-sm text-muted-foreground">
      {message}
    </p>
  );

  if (view === "running")
    return (
      <section
        data-tour="claims"
        aria-label="Information progress"
        className="rounded-lg border border-accent/20 bg-accent/7 px-4 py-2"
      >
        <p role="status" className="text-sm font-medium text-foreground">
          Reading your information…{" "}
          {run ? `${Math.min(run.done + 1, run.total)} of ${run.total}` : ""}
        </p>
        <div className="mt-2">{bar}</div>
      </section>
    );

  if (view === "chip")
    return (
      <section
        data-tour="claims"
        aria-label="Information progress"
        className="rounded-lg border border-accent/20 bg-accent/7 px-4 py-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="text-sm font-medium text-foreground">
            {progress.label}
          </p>
          {progress.pending.length > 0 && update(true)}
        </div>
        <div className="mt-2">{bar}</div>
        {note && <div className="mt-2">{note}</div>}
      </section>
    );

  const waiting = progress.pending.filter(({ state }) => state !== "failed");
  return (
    <section
      data-tour="claims"
      aria-labelledby="understanding-prompt-title"
      className="rounded-lg border border-accent/25 bg-accent/10 p-4"
    >
      <h3
        id="understanding-prompt-title"
        className="text-base font-semibold text-foreground"
      >
        Prepare your information for answers
      </h3>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
        Aletheia reads each confirmed project and your résumé once, so
        application answers can draw on everything you have done. It keeps only
        what your text says. This takes about 10 seconds for each one.
      </p>
      <p className="mt-3 text-sm font-medium text-foreground">
        {progress.label}
      </p>
      <div className="mt-2 max-w-md">{bar}</div>
      {waiting.length > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">
          Needs updating: {pendingSourceNames(waiting)}
        </p>
      )}
      {failed.length > 0 && (
        <p className="mt-1 text-sm text-muted-foreground">
          Could not be read: {pendingSourceNames(failed)}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {update(false)}
        <button type="button" onClick={onDismiss} className={quietButton}>
          Not now
        </button>
        {note}
      </div>
    </section>
  );
}
