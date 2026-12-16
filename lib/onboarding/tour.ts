export type TourStep = { target: string; title: string; body: string };

export const TOUR_STEPS: readonly TourStep[] = [
  {
    target: "checklist",
    title: "Getting started",
    body: "Your setup steps. Each one ticks off as you complete it.",
  },
  {
    target: "resume",
    title: "Résumé",
    body: "Upload your résumé here. Aletheia only uses lines you approve.",
  },
  {
    target: "projects",
    title: "Projects",
    body: "Add the work you want notes to mention. Short, specific entries work best.",
  },
  {
    target: "claims",
    title: "Claims",
    body: "Claims are the single facts notes are built from. This shows how many projects have them.",
  },
  {
    target: "extension",
    title: "Your first note",
    body: "Install the extension, open a LinkedIn profile, and generate your first note.",
  },
];

export type TourState = { steps: readonly TourStep[]; index: number };

export function availableSteps(present: (_target: string) => boolean) {
  return TOUR_STEPS.filter(({ target }) => present(target));
}

export function startTour(steps: readonly TourStep[]): TourState | null {
  return steps.length ? { steps, index: 0 } : null;
}

/** null means the tour is closed. */
export function moveTour(
  state: TourState,
  action: "next" | "back" | "skip",
): TourState | null {
  if (action === "skip") return null;
  if (action === "back")
    return { ...state, index: Math.max(0, state.index - 1) };
  return state.index + 1 < state.steps.length
    ? { ...state, index: state.index + 1 }
    : null;
}

export function shouldAutoStartTour(input: {
  completed: number;
  seen: boolean;
}) {
  return !input.seen && input.completed === 0;
}
