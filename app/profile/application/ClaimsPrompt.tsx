"use client";

import { useSyncExternalStore } from "react";
import type { CandidateEvidenceRecord } from "@/lib/candidate-profile/service";
import { claimsPromptState } from "@/lib/candidate-profile/claims-prompt";

const STORAGE_KEY = "aletheia.claimsPrompt.dismissedCount";

function readDismissedCount(): number {
  try {
    const value = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

// Storage can be blocked, so the in-memory value keeps the session consistent.
let memoryCount: number | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function getSnapshot(): number {
  return memoryCount ?? readDismissedCount();
}

function writeDismissedCount(count: number) {
  memoryCount = count;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(count));
  } catch {
    // The prompt then returns on the next visit.
  }
  listeners.forEach((listener) => listener());
}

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
