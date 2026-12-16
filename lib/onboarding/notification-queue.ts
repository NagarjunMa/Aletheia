import {
  notificationFor,
  type Milestone,
  type Notification,
} from "./milestones";

export const MAX_TOASTS = 3;
export const DEDUPE_MS = 2000;
/** A dialog that could not open for this long becomes a toast. */
export const DIALOG_WAIT_MS = 60_000;
const DOWNGRADED_TOAST_MS = 10_000;

export type QueuedNotification = Notification & {
  id: number;
  kind: Milestone["kind"];
  at: number;
};

export type NotificationQueue = {
  nextId: number;
  /** Newest first. */
  toasts: QueuedNotification[];
  dialog: QueuedNotification | null;
  waiting: QueuedNotification[];
};

export const EMPTY_QUEUE: NotificationQueue = {
  nextId: 1,
  toasts: [],
  dialog: null,
  waiting: [],
};

/**
 * Over the cap, the oldest toast that would close by itself goes first, then
 * the oldest progress toast. Errors stay longest. The newest is never dropped.
 */
function capToasts(toasts: QueuedNotification[]): QueuedNotification[] {
  if (toasts.length <= MAX_TOASTS) return toasts;
  const older = toasts.slice(1);
  const drop =
    older.filter(({ autoDismissMs }) => autoDismissMs !== null).at(-1) ??
    older.filter(({ tone }) => tone !== "error").at(-1) ??
    older.at(-1);
  return capToasts(toasts.filter((item) => item !== drop));
}

export function enqueue(
  queue: NotificationQueue,
  milestone: Milestone,
  now: number,
): NotificationQueue {
  const item: QueuedNotification = {
    ...notificationFor(milestone),
    id: queue.nextId,
    kind: milestone.kind,
    at: now,
  };
  const repeated = [...queue.toasts, ...queue.waiting].some(
    ({ kind, title, replaceKey, at }) =>
      kind === item.kind &&
      title === item.title &&
      replaceKey === item.replaceKey &&
      now - at < DEDUPE_MS,
  );
  if (repeated) return queue;
  const others = ({ replaceKey }: QueuedNotification) =>
    !item.replaceKey || replaceKey !== item.replaceKey;
  const toasts = queue.toasts.filter(others);
  const waiting = queue.waiting.filter(others);
  return {
    ...queue,
    nextId: queue.nextId + 1,
    ...(item.surface === "toast"
      ? { toasts: capToasts([item, ...toasts]), waiting }
      : { toasts, waiting: [...waiting, item] }),
  };
}

/**
 * Opens the next waiting dialog. While the user is `busy` with a form nothing
 * opens, and a dialog that has waited too long is shown as a toast instead.
 */
export function advance(
  queue: NotificationQueue,
  now: number,
  busy: boolean,
): NotificationQueue {
  const [next, ...rest] = queue.waiting;
  if (queue.dialog || !next) return queue;
  if (!busy) return { ...queue, dialog: next, waiting: rest };
  const expired = queue.waiting.filter(({ at }) => now - at >= DIALOG_WAIT_MS);
  if (!expired.length) return queue;
  return {
    ...queue,
    waiting: queue.waiting.filter((item) => !expired.includes(item)),
    toasts: expired.reduce(
      (toasts, item) =>
        capToasts([
          { ...item, surface: "toast", autoDismissMs: DOWNGRADED_TOAST_MS },
          ...toasts,
        ]),
      queue.toasts,
    ),
  };
}

export function dismiss(
  queue: NotificationQueue,
  id: number,
): NotificationQueue {
  return {
    ...queue,
    toasts: queue.toasts.filter((item) => item.id !== id),
    dialog: queue.dialog?.id === id ? null : queue.dialog,
  };
}
