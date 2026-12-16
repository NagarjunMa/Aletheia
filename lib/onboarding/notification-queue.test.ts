import { describe, expect, it } from "vitest";
import type { Milestone } from "./milestones";
import {
  advance,
  DEDUPE_MS,
  DIALOG_WAIT_MS,
  dismiss,
  EMPTY_QUEUE,
  enqueue,
} from "./notification-queue";

const saved = (section: string): Milestone => ({
  kind: "profile_saved",
  section,
});
const started = (evidenceId: string): Milestone => ({
  kind: "claims_started",
  evidenceId,
  title: "Same title",
});
const ready = (evidenceId: string): Milestone => ({
  kind: "claims_ready",
  evidenceId,
  title: "Same title",
  approved: 1,
  pending: 0,
  replaced: 0,
  shortCount: 0,
  preview: [],
});
const add = (milestones: Milestone[], start = EMPTY_QUEUE, now = 0) =>
  milestones.reduce((queue, m) => enqueue(queue, m, now), start);

describe("notification queue", () => {
  it("drops a repeat within two seconds only", () => {
    const once = add([saved("A")]);
    expect(enqueue(once, saved("A"), DEDUPE_MS - 1)).toBe(once);
    expect(enqueue(once, saved("A"), DEDUPE_MS).toasts).toHaveLength(2);
  });

  it("keeps equally titled projects apart", () => {
    expect(add([started("1"), started("2")]).toasts).toHaveLength(2);
  });

  it("shows three toasts, newest first, keeping ones that must stay", () => {
    const { toasts } = add([started("1"), saved("A"), saved("B"), saved("C")]);
    expect(toasts.map(({ title }) => title)).toEqual([
      "C saved",
      "B saved",
      "Creating claims",
    ]);
    const persistent = add(["1", "2", "3", "4"].map(started)).toasts;
    expect(persistent.map(({ replaceKey }) => replaceKey)).toEqual([
      "claims:4",
      "claims:3",
      "claims:2",
    ]);
  });

  it("drops progress before an error the user can act on", () => {
    const failed: Milestone = {
      kind: "claims_failed",
      evidenceId: "0",
      title: "Same title",
      reason: "unavailable",
    };
    const { toasts } = add([failed, ...["1", "2", "3"].map(started)]);
    expect(toasts.map(({ replaceKey }) => replaceKey)).toEqual([
      "claims:3",
      "claims:2",
      "claims:0",
    ]);
  });

  it("clears a deleted project's progress and waiting result", () => {
    const deleted: Milestone = {
      kind: "project_deleted",
      evidenceId: "1",
      title: "Same title",
    };
    expect(add([started("1"), deleted]).toasts).toHaveLength(1);
    expect(add([ready("1"), deleted]).waiting).toEqual([]);
  });

  it("replaces the progress toast with the result", () => {
    const queue = add([started("1"), started("2"), ready("1")]);
    expect(queue.toasts.map(({ replaceKey }) => replaceKey)).toEqual([
      "claims:2",
    ]);
    expect(queue.waiting).toHaveLength(1);
  });

  it("opens one dialog at a time", () => {
    const first = advance(add([ready("1"), ready("2")]), 0, false);
    expect(first.dialog?.replaceKey).toBe("claims:1");
    expect(advance(first, 0, false)).toBe(first);
    const second = advance(dismiss(first, first.dialog!.id), 0, false);
    expect(second.dialog?.replaceKey).toBe("claims:2");
  });

  it("waits while the user is busy, then falls back to a toast", () => {
    const queue = add([ready("1")]);
    expect(advance(queue, DIALOG_WAIT_MS - 1, true)).toBe(queue);
    expect(advance(queue, DIALOG_WAIT_MS - 1, false).dialog).not.toBeNull();
    const late = advance(queue, DIALOG_WAIT_MS, true);
    expect(late).toMatchObject({ dialog: null, waiting: [] });
    expect(late.toasts[0]).toMatchObject({
      surface: "toast",
      action: { target: "claims:1" },
    });
  });
});
