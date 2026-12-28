/** How long a request may run before the popup says so. No estimate is ever shown. */
const LONG_WAIT_MS = 120_000;

export function getGenerationProgress(phase, elapsedMs) {
  const preparing = phase === "preparing";
  return {
    label: preparing
      ? "Preparing your selected context"
      : "Working on your draft",
    hint:
      elapsedMs >= LONG_WAIT_MS
        ? "Taking longer than expected. Keep this panel open while we wait."
        : "",
    orbState: preparing ? "weaving" : "composing",
  };
}

const LINK = /https?:\/\/[^\s<>"'`)\]]+/iu;
const BARE_ADDRESS =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/\S*)?$/iu;

/** The site named in the job description box, for display only. */
export function linkedHost(jobText) {
  const text = String(jobText ?? "");
  // The same rule as the server: an address with no scheme counts only when it is all the box
  // holds or starts with "www.".
  const address =
    LINK.exec(text)?.[0].replace(/[.,;:!?]+$/u, "") ??
    text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find(
        (line) =>
          BARE_ADDRESS.test(line) &&
          (line === text.trim() || /^www\./iu.test(line)),
      );
  if (!address) return "";
  try {
    const { hostname } = new URL(
      /^https?:/iu.test(address) ? address : `https://${address}`,
    );
    return hostname.replace(/^www\./u, "").slice(0, 60);
  } catch {
    return "";
  }
}

const REWRITE_LABELS = {
  too_long: "Rewriting once: the draft was too long",
  unsupported: "Rewriting once: a sentence said more than your claims support",
  closer_claim: "Rewriting once with a claim that fits better",
  format: "Rewriting once: the draft did not pass a check",
};

/**
 * True for a step message the popup should show: sent by this extension's own background worker
 * (never a web page or a tab) for the request that is in flight.
 */
export function isProgressMessage(message, sender, { runtimeId, operationId }) {
  return (
    message?.action === "generationProgress" &&
    Boolean(runtimeId) &&
    sender?.id === runtimeId &&
    !sender.tab &&
    Boolean(operationId) &&
    message.operationId === operationId
  );
}

/** Application answers are written from the user's projects and résumé, not from claims. */
const APPLICATION_LABELS = {
  write: "Writing from your confirmed projects and résumé",
  check: "Checking every sentence against your information",
  shorten: "Shortening an answer that ran over its word limit",
  recheck: "Checking the changed answer",
  confirm: "Confirming your information has not changed",
};

/** The line for one real server step. Only fixed text and the site the user typed. */
export function progressStepLabel(event, context = {}) {
  const site = context.host || "the linked page";
  if (context.application && APPLICATION_LABELS[event.step])
    return APPLICATION_LABELS[event.step];
  switch (event.step) {
    case "recipient":
      return "Reading the recipient's profile";
    case "company":
      return event.outcome === "used"
        ? `Read ${site}: found what they build`
        : event.outcome === "unavailable"
          ? `Could not use ${site}; continuing without it`
          : `Reading ${site}`;
    case "write":
      return "Writing from your approved claims";
    case "check":
      return "Checking every sentence against your claims";
    case "rewrite":
      return REWRITE_LABELS[event.reason] ?? REWRITE_LABELS.format;
    case "shorten":
      return "Shortening the draft to fit its limit";
    case "recheck":
      return "Checking the rewrite";
    case "confirm":
      return "Confirming your claims are still approved";
    default:
      return "";
  }
}

/**
 * The steps the server has reported, in order. A second event for the same step (the outcome
 * of reading a page) updates its line in place.
 */
export function createProgressTrace(context = {}) {
  const steps = [];
  let settled;
  return {
    add(event) {
      const label = progressStepLabel(event, context);
      if (!label || settled) return false;
      const existing = steps.find(({ step }) => step === event.step);
      if (existing) {
        existing.label = label;
        // An outcome means that step has finished.
        if (event.outcome) existing.status = "done";
        return true;
      }
      // The linked page is read alongside the profile, so it does not end the step before it.
      // Every other step starts only after the earlier ones have finished.
      if (event.step !== "company")
        for (const step of steps)
          if (step.status === "active") step.status = "done";
      steps.push({ step: event.step, label, status: "active" });
      return true;
    },
    /** Ends the trace: everything finished, or the active step is where it stopped. */
    settle(succeeded) {
      if (settled) return;
      settled = succeeded ? "done" : "stopped";
      for (const step of steps)
        if (step.status === "active")
          step.status = succeeded ? "done" : "stopped";
    },
    steps: () => steps.map((step) => ({ ...step })),
    summary() {
      const count = steps.length;
      const noun = count === 1 ? "step" : "steps";
      if (settled === "stopped") return `Stopped after ${count} ${noun}`;
      const rewritten = steps.some(({ step }) => step === "rewrite");
      return `Finished in ${count} ${noun}${rewritten ? ", with one rewrite" : ""}`;
    },
  };
}
