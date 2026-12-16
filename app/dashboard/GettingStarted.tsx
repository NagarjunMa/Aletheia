"use client";

import { useEffect } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronDown, Circle, CircleDot } from "lucide-react";
import { Card } from "@/components/ui/card";
import {
  gettingStartedSteps,
  type GettingStartedInput,
  type GettingStartedStep,
} from "@/lib/onboarding/getting-started";
import {
  useStoredValue,
  writeForNextVisit,
  writeStoredValue,
} from "@/lib/onboarding/use-stored-value";
import FirstVisitTour, { TOUR_REPLAY_EVENT } from "./FirstVisitTour";
import styles from "./dashboard.module.css";

// "" shows the list; "collapsed" the chip; "open" was reopened by the user;
// "acknowledged" means setup finished once and the list stays away.
const listKey = (ownerId: string) => `aletheia.gettingStarted.${ownerId}`;
const tourKey = (ownerId: string) => `aletheia.tour.${ownerId}`;
const extensionKey = (ownerId: string) =>
  `aletheia.extensionInstalled.${ownerId}`;

/** Header controls that bring the checklist or the tour back. */
export function GuideLinks({ ownerId }: { ownerId: string }) {
  const open = () => writeStoredValue(listKey(ownerId), "open");
  return (
    <>
      <button
        type="button"
        className={styles.quietButton}
        onClick={() => {
          open();
          document
            .getElementById("getting-started")
            ?.scrollIntoView({ block: "start" });
        }}
      >
        Setup guide
      </button>
      <button
        type="button"
        className={styles.quietButton}
        onClick={() => {
          open();
          window.dispatchEvent(new Event(TOUR_REPLAY_EVENT));
        }}
      >
        Take the tour
      </button>
    </>
  );
}

function openProjects(href: string) {
  if (!href.startsWith("#")) return;
  const section = document.getElementById(href.slice(1));
  if (section instanceof HTMLDetailsElement) section.open = true;
}

function StepAction({ step }: { step: GettingStartedStep }) {
  const props = { className: styles.stepAction, href: step.href };
  if (step.href.startsWith("http"))
    return (
      <a {...props} target="_blank" rel="noreferrer">
        {step.actionLabel}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  if (step.href.startsWith("#"))
    return (
      <a {...props} onClick={() => openProjects(step.href)}>
        {step.actionLabel}
      </a>
    );
  return <Link {...props}>{step.actionLabel}</Link>;
}

const STATUS = {
  done: { Icon: CheckCircle2, label: "Done" },
  current: { Icon: CircleDot, label: "Next step" },
  todo: { Icon: Circle, label: "To do" },
} as const;

export default function GettingStarted({
  ownerId,
  input,
}: {
  ownerId: string;
  input: GettingStartedInput;
}) {
  const stored = useStoredValue(listKey(ownerId));
  const installed = useStoredValue(extensionKey(ownerId)) === "1";
  const { steps, completed, total, allDone } = gettingStartedSteps({
    ...input,
    extensionSeen: input.extensionSeen || installed,
  });
  const celebrate = stored !== null && allDone && stored !== "open";

  // "You're set up" shows once: later visits start acknowledged.
  useEffect(() => {
    if (celebrate && stored !== "acknowledged")
      writeForNextVisit(listKey(ownerId), "acknowledged");
  }, [celebrate, stored, ownerId]);

  if (stored === null) return null;

  const set = (value: string) => writeStoredValue(listKey(ownerId), value);
  const summary = `Getting started · ${completed} of ${total}`;
  let view = null;
  if (stored === "acknowledged") view = null;
  else if (celebrate)
    view = (
      <div id="getting-started" className={styles.startedChip}>
        <p role="status">
          <CheckCircle2 size={16} aria-hidden="true" />
          You&rsquo;re set up
        </p>
        <button type="button" onClick={() => set("acknowledged")}>
          Close
        </button>
      </div>
    );
  else if (stored === "collapsed")
    view = (
      <div
        id="getting-started"
        data-tour="checklist"
        className={styles.startedChip}
      >
        <p>{summary}</p>
        <button type="button" onClick={() => set("open")}>
          Show
        </button>
      </div>
    );
  else
    view = (
      <section
        id="getting-started"
        aria-labelledby="getting-started-title"
        className={styles.started}
      >
        <Card className={styles.card ?? ""}>
          <div className={styles.startedHeader} data-tour="checklist">
            <h2 id="getting-started-title" className={styles.cardTitle}>
              Getting started · {completed} of {total} done
            </h2>
            <button
              type="button"
              onClick={() => set(allDone ? "acknowledged" : "collapsed")}
            >
              Hide
            </button>
          </div>
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={completed}
            className={styles.startedProgress}
          >
            <span style={{ width: `${(completed / total) * 100}%` }} />
          </div>
          <ol className={styles.steps}>
            {steps.map((step) => {
              const { Icon, label } = STATUS[step.status];
              return (
                <li
                  key={step.id}
                  data-status={step.status}
                  {...(step.id === "extension" && { "data-tour": "extension" })}
                >
                  <Icon size={18} aria-hidden="true" />
                  <div>
                    <h3>
                      {step.title}
                      <span className="sr-only">: {label}</span>
                    </h3>
                    <p>{step.why}</p>
                    <details
                      key={step.status}
                      {...(step.status === "current" && { open: true })}
                    >
                      <summary>
                        What you need
                        <ChevronDown size={13} aria-hidden="true" />
                      </summary>
                      <ul>
                        {step.detail.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </details>
                    {step.status !== "done" && (
                      <div className={styles.stepActions}>
                        <StepAction step={step} />
                        {step.id === "extension" && (
                          <button
                            type="button"
                            onClick={() =>
                              writeStoredValue(extensionKey(ownerId), "1")
                            }
                          >
                            I&rsquo;ve installed it
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <p className={styles.startedFooter}>
            <Link href="/demo">See a sample draft</Link>
          </p>
        </Card>
      </section>
    );

  // One stable position for the tour, so changing views never restarts it.
  return (
    <>
      {view}
      <FirstVisitTour storageKey={tourKey(ownerId)} completed={completed} />
    </>
  );
}
