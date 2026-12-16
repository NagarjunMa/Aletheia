import {
  counterState,
  type FieldGuide,
  type FieldLimit,
} from "@/lib/onboarding/field-guidance";

export const helpIds = (id: string) => ({
  help: `${id}-help`,
  counter: `${id}-counter`,
});

export function FieldHelp({ id, guide }: { id: string; guide: FieldGuide }) {
  return (
    <p
      id={helpIds(id).help}
      className="mt-1 text-xs leading-5 text-muted-foreground"
    >
      {guide.why}{" "}
      <span className="text-muted-foreground/80">Example: {guide.example}</span>
    </p>
  );
}

const TONE = {
  ok: "text-muted-foreground",
  near: "text-amber-200",
  over: "font-semibold text-red-400",
} as const;

export function FieldCounter({
  id,
  value,
  limit,
}: {
  id: string;
  value: string;
  limit: FieldLimit;
}) {
  const state = counterState(value, limit);
  const items = limit.items !== undefined;
  const longItem =
    state.perItem !== undefined && (state.longest ?? 0) >= state.perItem * 0.9;
  return (
    <>
      <p
        id={helpIds(id).counter}
        className={`mt-1 text-right text-[11px] tabular-nums ${TONE[state.tone]}`}
      >
        {state.count.toLocaleString("en-US")} /{" "}
        {state.max.toLocaleString("en-US")}
        {items && " items"}
        {longItem &&
          ` · longest ${state.longest} / ${state.perItem} characters`}
        {state.tone === "over" && " · over the limit"}
      </p>
      {/* Changes only when a threshold is crossed, so typing stays quiet. */}
      <span className="sr-only" aria-live="polite">
        {state.tone === "over"
          ? "Over the limit"
          : state.tone === "near"
            ? "Near the limit"
            : ""}
      </span>
    </>
  );
}
