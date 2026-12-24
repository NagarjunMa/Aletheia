/** Pure: how much of the user's information is ready for understood answers. */

export type UnderstandingRow = {
  status: "ready" | "failed";
  sourceHash: string;
};
export type UnderstandingSource = { key: string; title: string; hash: string };
export type UnderstandingState = "ready" | "needs_update" | "failed";

/** A stored section counts only for the exact text it was built from. */
export function understandingState(
  source: Pick<UnderstandingSource, "hash">,
  row: UnderstandingRow | undefined,
): UnderstandingState {
  if (!row || row.sourceHash !== source.hash) return "needs_update";
  return row.status;
}

export function understandingProgress(
  sources: readonly UnderstandingSource[],
  rows: Readonly<Record<string, UnderstandingRow | undefined>>,
) {
  const states = sources.map((source) => ({
    key: source.key,
    title: source.title,
    state: understandingState(source, rows[source.key]),
  }));
  const ready = states.filter(({ state }) => state === "ready").length;
  const pending = states.filter(({ state }) => state !== "ready");
  const total = sources.length;
  const noun = total === 1 ? "source" : "sources";
  return {
    total,
    ready,
    percent: total ? Math.round((ready / total) * 100) : 0,
    pending,
    label:
      `${ready} of ${total} ${noun} ready to use` +
      (pending.length
        ? ` · ${pending.length} ${pending.length === 1 ? "needs" : "need"} updating`
        : ""),
  };
}

export type UnderstandingProgress = ReturnType<typeof understandingProgress>;
