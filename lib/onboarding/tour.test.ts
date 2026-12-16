import { describe, expect, it } from "vitest";
import {
  availableSteps,
  moveTour,
  shouldAutoStartTour,
  startTour,
  TOUR_STEPS,
} from "./tour";

const all = availableSteps(() => true);

describe("first-visit tour", () => {
  it("runs five steps in the order the product is used", () => {
    expect(TOUR_STEPS.map(({ target }) => target)).toEqual([
      "checklist",
      "resume",
      "projects",
      "claims",
      "extension",
    ]);
  });

  it("skips steps whose target is not on the page", () => {
    expect(
      availableSteps((target) => target !== "claims").map(
        ({ target }) => target,
      ),
    ).toEqual(["checklist", "resume", "projects", "extension"]);
  });

  it("moves next and back within bounds and ends after the last step", () => {
    let state = startTour(all)!;
    expect(state.index).toBe(0);
    state = moveTour(state, "back")!;
    expect(state.index).toBe(0);
    state = moveTour(state, "next")!;
    expect(state.index).toBe(1);
    state = moveTour(state, "back")!;
    expect(state.index).toBe(0);
    for (let step = 1; step < all.length; step++)
      state = moveTour(state, "next")!;
    expect(state.index).toBe(all.length - 1);
    expect(moveTour(state, "next")).toBeNull();
  });

  it("closes on skip and does not start without steps", () => {
    expect(moveTour(startTour(all)!, "skip")).toBeNull();
    expect(startTour([])).toBeNull();
  });

  it("replays from the first step", () => {
    expect(startTour(all)!.index).toBe(0);
  });

  it("starts by itself only for an unseen tour with nothing done", () => {
    expect(shouldAutoStartTour({ completed: 0, seen: false })).toBe(true);
    expect(shouldAutoStartTour({ completed: 0, seen: true })).toBe(false);
    expect(shouldAutoStartTour({ completed: 1, seen: false })).toBe(false);
  });
});
