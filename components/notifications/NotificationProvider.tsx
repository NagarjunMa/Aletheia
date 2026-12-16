"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import * as Toast from "@radix-ui/react-toast";
import { CheckCircle2, CircleAlert, Info, X } from "lucide-react";
import type { Milestone } from "@/lib/onboarding/milestones";
import {
  advance,
  dismiss,
  EMPTY_QUEUE,
  enqueue,
  type NotificationQueue,
  type QueuedNotification,
} from "@/lib/onboarding/notification-queue";
import styles from "./notifications.module.css";

type ActionHandler = (_target: string) => void;
type Notifications = {
  notify: (_milestone: Milestone) => void;
  holds: Set<string>;
  handlers: Set<ActionHandler>;
};

// Without a provider nothing is shown, so components also work on their own.
const NotificationContext = createContext<Notifications>({
  notify: () => undefined,
  holds: new Set(),
  handlers: new Set(),
});

/** Confirms a finished milestone to the user. */
export function useNotify() {
  return useContext(NotificationContext).notify;
}

/** While `active`, dialogs wait instead of interrupting the open form. */
export function useNotificationHold(active: boolean) {
  const { holds } = useContext(NotificationContext);
  const id = useId();
  useEffect(() => {
    if (!active) return;
    holds.add(id);
    return () => {
      holds.delete(id);
    };
  }, [active, holds, id]);
}

/** Runs notification buttons whose target is a command, not a path. */
export function useNotificationAction(handler: ActionHandler) {
  const { handlers } = useContext(NotificationContext);
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    const run: ActionHandler = (target) => latest.current(target);
    handlers.add(run);
    return () => {
      handlers.delete(run);
    };
  }, [handlers]);
}

type QueueAction =
  | { type: "notify"; milestone: Milestone; now: number }
  | { type: "advance"; now: number; busy: boolean }
  | { type: "dismiss"; id: number };

function reducer(
  queue: NotificationQueue,
  action: QueueAction,
): NotificationQueue {
  switch (action.type) {
    case "notify":
      return enqueue(queue, action.milestone, action.now);
    case "advance":
      return advance(queue, action.now, action.busy);
    case "dismiss":
      return dismiss(queue, action.id);
  }
}

const ADVANCE_MS = 250;
const TEXT_FIELD =
  "textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=file])";

/** Another dialog is open, or the user is in a text field. */
function pageIsBusy() {
  return Boolean(
    document.querySelector('dialog[open], [role="dialog"]') ||
    document.activeElement?.matches(TEXT_FIELD),
  );
}

const ICONS = {
  success: CheckCircle2,
  info: Info,
  warning: CircleAlert,
  error: CircleAlert,
} as const;

export default function NotificationProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [queue, dispatch] = useReducer(reducer, EMPTY_QUEUE);
  const value = useMemo<Notifications>(
    () => ({
      notify: (milestone) =>
        dispatch({ type: "notify", milestone, now: Date.now() }),
      holds: new Set(),
      handlers: new Set(),
    }),
    [],
  );
  const close = useCallback(
    (id: number) => dispatch({ type: "dismiss", id }),
    [],
  );
  const act = useCallback<ActionHandler>(
    (target) => value.handlers.forEach((handler) => handler(target)),
    [value],
  );

  const waiting = queue.waiting.length > 0 && !queue.dialog;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(
      () =>
        dispatch({
          type: "advance",
          now: Date.now(),
          busy: value.holds.size > 0 || pageIsBusy(),
        }),
      ADVANCE_MS,
    );
    return () => window.clearInterval(timer);
  }, [waiting, value]);

  return (
    <NotificationContext.Provider value={value}>
      <Toast.Provider swipeDirection="right">
        {children}
        {queue.toasts.map((item) => (
          <MilestoneToast key={item.id} item={item} onClose={close} act={act} />
        ))}
        <Toast.Viewport className={styles.viewport} />
      </Toast.Provider>
      {queue.dialog && (
        <MilestoneDialog
          key={queue.dialog.id}
          item={queue.dialog}
          onClose={close}
          act={act}
        />
      )}
    </NotificationContext.Provider>
  );
}

type ItemProps = {
  item: QueuedNotification;
  onClose: (_id: number) => void;
  act: ActionHandler;
};

function MilestoneToast({ item, onClose, act }: ItemProps) {
  const { tone, title, body, action, autoDismissMs } = item;
  const Icon = ICONS[tone];
  return (
    // Radix announces the text in a live region: assertive for an error,
    // polite otherwise. A role here would make it speak twice.
    <Toast.Root
      className={styles.toast}
      data-tone={tone}
      type={tone === "error" ? "foreground" : "background"}
      duration={autoDismissMs ?? Infinity}
      onOpenChange={(open) => {
        if (!open) onClose(item.id);
      }}
    >
      <Icon className={styles.icon} size={18} aria-hidden="true" />
      <div className={styles.text}>
        <Toast.Title className={styles.toastTitle}>{title}</Toast.Title>
        {body && <Toast.Description>{body}</Toast.Description>}
        {action &&
          (action.target.startsWith("/") ? (
            <Toast.Action asChild altText={action.label}>
              <Link href={action.target} className={styles.toastAction}>
                {action.label}
              </Link>
            </Toast.Action>
          ) : (
            <Toast.Action
              altText={action.label}
              className={styles.toastAction}
              onClick={() => act(action.target)}
            >
              {action.label}
            </Toast.Action>
          ))}
      </div>
      <Toast.Close className={styles.dismiss} aria-label="Dismiss">
        <X size={16} aria-hidden="true" />
      </Toast.Close>
    </Toast.Root>
  );
}

function MilestoneDialog({ item, onClose, act }: ItemProps) {
  const { tone, title, body, preview, notes, action } = item;
  const Icon = ICONS[tone];
  const content = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<Element | null>(null);
  const chosen = useRef<string | null>(null);
  const close = () => onClose(item.id);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content
          ref={content}
          className={styles.dialog}
          data-tone={tone}
          onOpenAutoFocus={(event) => {
            // Focus the dialog, not a button a stray key press could trigger.
            event.preventDefault();
            returnFocus.current = document.activeElement;
            content.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // An action moves focus itself, once this dialog has let go of it.
            if (chosen.current) act(chosen.current);
            else if (returnFocus.current instanceof HTMLElement)
              returnFocus.current.focus({ preventScroll: true });
          }}
        >
          <Dialog.Title className={styles.dialogTitle}>
            <Icon className={styles.icon} size={20} aria-hidden="true" />
            <span>{title}</span>
          </Dialog.Title>
          <Dialog.Description asChild>
            <div className={styles.dialogBody}>
              {body && <p>{body}</p>}
              {preview && preview.length > 0 && (
                <ul className={styles.preview}>
                  {preview.map((statement, index) => (
                    <li key={index}>{statement}</li>
                  ))}
                </ul>
              )}
              {notes?.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>
          </Dialog.Description>
          <div className={styles.actions}>
            {action && (
              <button
                type="button"
                className={styles.primary}
                onClick={() => {
                  chosen.current = action.target;
                  close();
                }}
              >
                {action.label}
              </button>
            )}
            <button
              type="button"
              className={action ? styles.secondary : styles.primary}
              onClick={close}
            >
              Done
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
