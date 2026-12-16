"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  CLAIM_KINDS,
  MAX_APPROVED_CLAIMS_PER_SOURCE,
  MAX_AUTO_CLAIM_STATEMENT,
  MAX_CLAIM_STATEMENT,
  MAX_SHORT_STATEMENT,
  type ClaimKind,
} from "@/lib/candidate-profile/claims";
import {
  generateClaims,
  loadClaims,
  saveClaimReview,
  suggestClaims,
  type ClaimActionErrorCode,
  type ClaimSourceKind,
  type ClaimView,
} from "./claim-actions";
import { claimsRunLabel } from "@/lib/candidate-profile/claims-prompt";
import { RESUME_UPLOAD_AGAIN_MESSAGE } from "@/lib/candidate-profile/resume-availability";
import {
  claimWarningMessages,
  submittableClaimCards,
} from "./claim-review-helpers";

const control =
  "w-full rounded-lg border border-accent/20 bg-background/55 px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-accent";

type Action = "approve" | "keep" | "reject";
type Card = {
  key: string;
  id?: string;
  statement: string;
  shortStatement: string;
  kind: ClaimKind;
  sourceField: string;
  action: Action;
  stale: boolean;
  /** Text or kind changed since it was loaded. */
  edited: boolean;
};

/** A résumé the server refuses needs another upload, not a page reload. */
function failureMessage(code: ClaimActionErrorCode, kind: ClaimSourceKind) {
  return code === "CLAIMS_SOURCE_UNAVAILABLE" && kind === "resume"
    ? RESUME_UPLOAD_AGAIN_MESSAGE
    : MESSAGES[code];
}

const MESSAGES: Record<ClaimActionErrorCode, string> = {
  CLAIMS_DISABLED: "Claim review is not available right now.",
  CLAIMS_INVALID: "Some claim text is not valid. Check the fields and retry.",
  AUTH_REQUIRED: "Sign in again to continue.",
  CLAIMS_SOURCE_UNAVAILABLE: "This source could not be found. Reload the page.",
  CLAIMS_DAILY_LIMIT: "Daily suggestion limit reached. Try again tomorrow.",
  CLAIMS_UNAVAILABLE: "Suggestions are unavailable. Try again later.",
  CLAIMS_EXTRACTION_FAILED:
    "Could not suggest claims. You can add claims manually.",
  CLAIMS_SAVE_FAILED: "Could not save your review. Try again.",
  CLAIMS_STALE: "This source changed. Close and reopen the review to reload.",
  CLAIMS_TOO_MANY: "There are too many claims. Reject some before saving.",
  CLAIMS_TOO_MANY_APPROVED: `You can approve at most ${MAX_APPROVED_CLAIMS_PER_SOURCE} claims for one source.`,
  CLAIMS_UNSAFE_TEXT: "A claim contains text that cannot be used. Edit it.",
};

function toCards(claims: ClaimView[]): Card[] {
  return claims.map((claim) => ({
    key: claim.id,
    id: claim.id,
    statement: claim.statement,
    shortStatement: claim.shortStatement ?? "",
    kind: claim.kind,
    sourceField: claim.sourceField,
    action: claim.approved && !claim.stale ? "approve" : "keep",
    stale: claim.stale,
    edited: false,
  }));
}

/** Runs a claim task after any claim run already in flight on the page. */
export type ClaimTaskQueue = <T>(_task: () => Promise<T>) => Promise<T>;

export default function ClaimReview({
  sourceKind,
  sourceId,
  onClose,
  autoClaims = false,
  enqueueClaimTask,
}: {
  sourceKind: ClaimSourceKind;
  sourceId: string;
  onClose: () => void;
  /** Create claims that are checked and approved automatically. */
  autoClaims?: boolean;
  /** Shared queue, so this never overlaps a run started elsewhere. */
  enqueueClaimTask?: ClaimTaskQueue;
}) {
  const maxStatement = autoClaims
    ? MAX_AUTO_CLAIM_STATEMENT
    : MAX_CLAIM_STATEMENT;
  const formId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const busy = useRef(false);
  const hash = useRef("");
  const [cards, setCards] = useState<Card[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(true);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [warnings, setWarnings] = useState<string[]>([]);

  useEffect(() => {
    heading.current?.focus();
    let active = true;
    (async () => {
      try {
        const result = await loadClaims({ sourceKind, sourceId });
        if (!active) return;
        if (result.ok) {
          hash.current = result.sourceHash;
          setCards(toCards(result.claims));
          setLoaded(true);
        } else {
          setMessage({
            text: failureMessage(result.code, sourceKind),
            error: true,
          });
        }
      } catch {
        if (active)
          setMessage({ text: MESSAGES.CLAIMS_UNAVAILABLE, error: true });
      } finally {
        if (active) setPending(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [sourceKind, sourceId]);

  async function run(task: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      await task();
    } catch {
      setMessage({ text: MESSAGES.CLAIMS_UNAVAILABLE, error: true });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const suggest = () =>
    run(async () => {
      const result = await suggestClaims({ sourceKind, sourceId });
      if (!result.ok) {
        setMessage({
          text: failureMessage(result.code, sourceKind),
          error: true,
        });
        return;
      }
      hash.current = result.sourceHash;
      setCards(toCards(result.claims));
      setLoaded(true);
      setWarnings([]);
      setMessage({
        text: result.suggested
          ? `${result.suggested} suggested. Review each before approving.`
          : "No new claims were suggested. You can add claims manually.",
        error: false,
      });
    });

  const generate = () =>
    run(async () => {
      const task = () => generateClaims({ sourceKind, sourceId });
      const result = await (enqueueClaimTask ? enqueueClaimTask(task) : task());
      if (!result.ok) {
        setMessage({
          text: failureMessage(result.code, sourceKind),
          error: true,
        });
        return;
      }
      hash.current = result.sourceHash;
      setCards(toCards(result.claims));
      setLoaded(true);
      setWarnings([]);
      setMessage({
        text: `${claimsRunLabel({ state: "done", approved: result.approved, pending: result.pending, replaced: result.replaced })}.`,
        error: false,
      });
    });

  const save = () =>
    run(async () => {
      setWarnings([]);
      const decisions = submittableClaimCards(cards).map((card) => ({
        ...(card.id ? { id: card.id } : {}),
        statement: card.statement.trim(),
        shortStatement: card.shortStatement.trim(),
        kind: card.kind,
        action: card.action,
      }));
      const result = await saveClaimReview({
        sourceKind,
        sourceId,
        expectedHash: hash.current,
        decisions,
      });
      if (!result.ok) {
        setMessage({
          text: failureMessage(result.code, sourceKind),
          error: true,
        });
        return;
      }
      hash.current = result.sourceHash;
      setCards(toCards(result.claims));
      // Warning indexes refer to the submitted decisions, not the new list.
      setWarnings(claimWarningMessages(decisions, result.warnings));
      setMessage({ text: "Claim review saved.", error: false });
    });

  function update(key: string, change: Partial<Card>) {
    setCards((current) =>
      current.map((card) => (card.key === key ? { ...card, ...change } : card)),
    );
  }

  function remove(key: string) {
    setCards((current) => current.filter((card) => card.key !== key));
  }

  function edit(key: string, change: Partial<Card>) {
    // An edit withdraws approval until the user approves the new text.
    update(key, { ...change, edited: true, action: "keep" });
  }

  const approved = cards.filter(({ action }) => action === "approve").length;

  return (
    <section
      data-dashboard-surface="inset"
      aria-label="Review claims"
      className="mt-4 space-y-5 rounded-xl border border-accent/25 bg-background/65 p-5"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h4
            ref={heading}
            tabIndex={-1}
            className="text-lg font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-accent"
          >
            Review claims
          </h4>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Approve only statements you can stand behind, with their
            qualifications. Editing a claim withdraws its approval until you
            approve it again.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="rounded-lg px-3 py-2 text-sm text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
        >
          Finish later
        </button>
      </div>
      <fieldset disabled={pending} className="space-y-4 disabled:opacity-60">
        <legend className="sr-only">Claims to review</legend>
        {loaded && cards.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No claims yet. Suggest some or add one manually.
          </p>
        )}
        {cards.map((card, index) => (
          <div
            key={card.key}
            className="space-y-3 rounded-lg border border-accent/15 p-4"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-accent">
                {card.sourceField
                  ? `Source · ${card.sourceField}`
                  : "Added by you"}
              </span>
              {(card.stale || card.edited) && (
                <span className="rounded-full border border-accent/30 px-2 py-0.5 text-foreground">
                  Source changed — re-approve
                </span>
              )}
            </div>
            <label
              className="block text-sm"
              htmlFor={`${formId}-statement-${index}`}
            >
              Claim {index + 1}
            </label>
            <textarea
              id={`${formId}-statement-${index}`}
              className={control}
              rows={3}
              maxLength={maxStatement}
              value={card.statement}
              onChange={(event) =>
                edit(card.key, { statement: event.target.value })
              }
            />
            <p className="text-xs text-muted-foreground">
              {card.statement.length} of {maxStatement} characters
            </p>
            <label
              className="block text-sm"
              htmlFor={`${formId}-short-${index}`}
            >
              Short version (optional)
            </label>
            <input
              id={`${formId}-short-${index}`}
              className={control}
              maxLength={MAX_SHORT_STATEMENT}
              value={card.shortStatement}
              onChange={(event) =>
                edit(card.key, { shortStatement: event.target.value })
              }
            />
            <label
              className="block text-sm"
              htmlFor={`${formId}-kind-${index}`}
            >
              Claim type
            </label>
            <select
              id={`${formId}-kind-${index}`}
              className={control}
              value={card.kind}
              onChange={(event) =>
                edit(card.key, { kind: event.target.value as ClaimKind })
              }
            >
              {CLAIM_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {kind}
                </option>
              ))}
            </select>
            <div
              role="group"
              aria-label={`Decision for claim ${index + 1}`}
              className="flex flex-wrap gap-2"
            >
              {(
                [
                  ["approve", "Approve"],
                  ["keep", "Keep for later"],
                  ["reject", "Reject"],
                ] as const
              ).map(([action, label]) => (
                <button
                  key={action}
                  type="button"
                  aria-pressed={card.action === action}
                  onClick={() => update(card.key, { action })}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-accent ${
                    card.action === action
                      ? "border-accent bg-accent/15 text-foreground"
                      : "border-accent/20 text-accent"
                  }`}
                >
                  {label}
                </button>
              ))}
              {!card.id && (
                <button
                  type="button"
                  onClick={() => remove(card.key)}
                  className="rounded-lg border border-accent/20 px-3 py-2 text-xs font-semibold text-accent focus-visible:outline-2 focus-visible:outline-accent"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </fieldset>
      {warnings.length > 0 && (
        <ul role="status" className="space-y-1 text-sm text-amber-200">
          {warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
      {message && (
        <p
          role={message.error ? "alert" : "status"}
          className={`text-sm ${message.error ? "text-rose-200" : "text-muted-foreground"}`}
        >
          {message.text}
        </p>
      )}
      {pending && !message && (
        <p role="status" className="text-sm text-muted-foreground">
          Working…
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={pending}
          onClick={autoClaims ? generate : suggest}
          className="rounded-lg border border-accent/25 px-3 py-2 text-sm font-medium text-accent disabled:opacity-50"
        >
          {autoClaims ? "Create claims" : "Suggest claims"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            setCards((current) => [
              ...current,
              {
                key: crypto.randomUUID(),
                statement: "",
                shortStatement: "",
                kind: CLAIM_KINDS[0],
                sourceField: "",
                action: "keep",
                stale: false,
                edited: false,
              },
            ])
          }
          className="rounded-lg border border-accent/25 px-3 py-2 text-sm font-medium text-accent disabled:opacity-50"
        >
          Add a claim manually
        </button>
        <button
          type="button"
          disabled={pending || !loaded || cards.length === 0}
          onClick={save}
          className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
        >
          Save review
        </button>
        <p className="text-xs text-muted-foreground">
          {approved} of {MAX_APPROVED_CLAIMS_PER_SOURCE} claims approved.
        </p>
      </div>
    </section>
  );
}
