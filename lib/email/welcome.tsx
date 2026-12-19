import { render } from "react-email";
import WelcomeEmail, { WELCOME_SUBJECT } from "@/emails/welcome";
import { SUPPORT_EMAIL } from "@/emails/theme";
import { createLogger } from "@/lib/logger";
import { createStatelessServiceClient } from "@/lib/supabase/server";
import { sendEmail } from "./send";

const log = createLogger("welcome-email");

/** Older accounts are never welcomed late. */
const WELCOME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const SENT_AT = "welcome_email_sent_at";
const MAX_FIRST_NAME = 40;

export function isWelcomeEmailEnabled(): boolean {
  return process.env.WELCOME_EMAIL_ENABLED === "true";
}

/** The fields of a Supabase user this module reads. */
export type WelcomeUser = {
  id: string;
  email?: string | undefined;
  email_confirmed_at?: string | undefined;
  created_at: string;
  app_metadata?: Record<string, unknown> | undefined;
  user_metadata?: Record<string, unknown> | undefined;
};

/** A confirmed, recent account that has not been welcomed. */
export function welcomeEmailDue(user: WelcomeUser, now: Date): boolean {
  if (!user.email || !user.email_confirmed_at) return false;
  if (user.app_metadata?.[SENT_AT]) return false;
  const created = Date.parse(user.created_at);
  if (Number.isNaN(created)) return false;
  const age = now.getTime() - created;
  return age >= 0 && age <= WELCOME_WINDOW_MS;
}

/** The first word of the account name, or empty when there is none to trust. */
export function welcomeFirstName(user: WelcomeUser): string {
  const metadata = user.user_metadata ?? {};
  const raw = metadata.full_name ?? metadata.name;
  if (typeof raw !== "string") return "";
  const first = raw.normalize("NFKC").trim().split(/\s+/)[0] ?? "";
  // Letters, marks, apostrophes and hyphens only: a name, not markup or a URL.
  return /^[\p{L}\p{M}'’-]+$/u.test(first) && first.length <= MAX_FIRST_NAME
    ? first
    : "";
}

/**
 * Sends the welcome email at most once per account. The account is marked
 * before the send, so a failed send is not retried; a welcome email is not
 * worth a duplicate. Never throws.
 */
export async function sendWelcomeEmail(
  user: WelcomeUser,
  now = new Date(),
): Promise<"sent" | "skipped" | "failed"> {
  if (!isWelcomeEmailEnabled() || !welcomeEmailDue(user, now)) return "skipped";
  const started = Date.now();
  const userId = user.id.slice(0, 12);
  try {
    const from = process.env.TRANSACTIONAL_EMAIL_FROM;
    if (!from) throw new Error("EMAIL_FROM_NOT_CONFIGURED");
    if (!user.email) return "skipped";

    const { error } =
      await createStatelessServiceClient().auth.admin.updateUserById(user.id, {
        // Sent whole, so the provider fields survive whichever way the server
        // applies the update.
        app_metadata: { ...user.app_metadata, [SENT_AT]: now.toISOString() },
      });
    if (error) throw new Error("WELCOME_MARK_FAILED");

    const email = <WelcomeEmail firstName={welcomeFirstName(user)} />;
    const [html, text] = await Promise.all([
      render(email),
      render(email, { plainText: true }),
    ]);
    await sendEmail(`welcome/${user.id}`, {
      from,
      to: user.email,
      replyTo: SUPPORT_EMAIL,
      subject: WELCOME_SUBJECT,
      html,
      text,
    });
    log.info(
      {
        event: "email.welcome",
        stage: "email.welcome",
        outcome: "success",
        durationMs: Date.now() - started,
        userId,
      },
      "Welcome email sent",
    );
    return "sent";
  } catch (err) {
    log.warn(
      {
        event: "email.welcome",
        stage: "email.welcome",
        outcome: "failure",
        errorCode: err instanceof Error ? err.message.slice(0, 40) : "UNKNOWN",
        durationMs: Date.now() - started,
        userId,
      },
      "Welcome email not sent",
    );
    return "failed";
  }
}
