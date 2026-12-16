"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  availableSteps,
  moveTour,
  shouldAutoStartTour,
  startTour,
  type TourState,
} from "@/lib/onboarding/tour";
import {
  readStoredValue,
  writeStoredValue,
} from "@/lib/onboarding/use-stored-value";
import styles from "./dashboard.module.css";

export const TOUR_REPLAY_EVENT = "aletheia:tour";

const targetElement = (target: string) =>
  document.querySelector<HTMLElement>(`[data-tour="${target}"]`);

const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const GAP = 12;
const WIDTH = 320;

/** Non-modal pointers to the main areas; it never covers or locks the page. */
export default function FirstVisitTour({
  storageKey,
  completed,
}: {
  storageKey: string;
  completed: number;
}) {
  const [tour, setTour] = useState<TourState | null>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const bubble = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  // Only the first visit decides; a later change in progress must not start it.
  const firstCompleted = useRef(completed);

  const begin = useCallback(() => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const started = startTour(
      availableSteps((target) => Boolean(targetElement(target))),
    );
    // Seen as soon as it shows, so leaving the page does not repeat it.
    if (started) writeStoredValue(storageKey, "seen");
    setTour(started);
  }, [storageKey]);

  const close = useCallback(() => {
    // Return focus only if the user has not already moved elsewhere.
    const held = bubble.current?.contains(document.activeElement);
    setTour(null);
    if (held) returnFocus.current?.focus({ preventScroll: true });
  }, []);

  function act(action: "next" | "back" | "skip") {
    const next = tour && moveTour(tour, action);
    if (next) setTour(next);
    else close();
  }

  useEffect(() => {
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      // The next frame has the targets the replay just revealed.
      frame = requestAnimationFrame(() => begin());
    };
    if (
      shouldAutoStartTour({
        completed: firstCompleted.current,
        seen: readStoredValue(storageKey) === "seen",
      })
    )
      later();
    window.addEventListener(TOUR_REPLAY_EVENT, later);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener(TOUR_REPLAY_EVENT, later);
    };
  }, [begin, storageKey]);

  const step = tour?.steps[tour.index];

  useEffect(() => {
    if (!step) return;
    const target = targetElement(step.target);
    if (!target) return;
    // The target may sit inside a collapsed section.
    for (
      let section = target.closest("details");
      section;
      section = section.parentElement?.closest("details") ?? null
    )
      section.open = true;
    target.setAttribute("data-tour-active", "");
    target.scrollIntoView({
      block: "center",
      behavior: reducedMotion() ? "instant" : "smooth",
    });
    const place = () => {
      const rect = target.getBoundingClientRect();
      const height = bubble.current?.offsetHeight ?? 0;
      const below = rect.bottom + GAP;
      const top =
        below + height <= window.innerHeight ? below : rect.top - height - GAP;
      setPosition({
        top: Math.min(Math.max(GAP, top), window.innerHeight - height - GAP),
        // Right-aligned, where the areas it points at have the least text.
        left: Math.min(
          Math.max(GAP, rect.right - WIDTH),
          window.innerWidth - WIDTH - GAP,
        ),
      });
    };
    place();
    bubble.current?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      target.removeAttribute("data-tour-active");
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [step]);

  useEffect(() => {
    if (!step) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step, close]);

  if (!tour || !step) return null;
  const last = tour.index === tour.steps.length - 1;
  return (
    <div
      ref={bubble}
      role="dialog"
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
      tabIndex={-1}
      className={styles.tour}
      style={
        {
          "--tour-top": `${position.top}px`,
          "--tour-left": `${position.left}px`,
        } as React.CSSProperties
      }
    >
      <p className={styles.tourCount}>
        {tour.index + 1} of {tour.steps.length}
      </p>
      <h2 id="tour-title">{step.title}</h2>
      <p id="tour-body">{step.body}</p>
      <div className={styles.tourActions}>
        <button type="button" onClick={() => act("skip")}>
          Skip tour
        </button>
        <span>
          {tour.index > 0 && (
            <button type="button" onClick={() => act("back")}>
              Back
            </button>
          )}
          <button
            type="button"
            className={styles.tourNext}
            onClick={() => act("next")}
          >
            {last ? "Done" : "Next"}
          </button>
        </span>
      </div>
    </div>
  );
}
