import { z } from "zod";

const emailPayloadSchema = z
  .object({
    from: z.string().min(3).max(320),
    to: z.string().email().max(254),
    replyTo: z.string().email().max(254).optional(),
    subject: z.string().min(1).max(150),
    html: z.string().min(1).max(100_000),
    text: z.string().min(1).max(20_000),
  })
  .strict();

export type EmailPayload = z.infer<typeof emailPayloadSchema>;

const SEND_TIMEOUT_MS = 8_000;

/**
 * One attempt through Resend. The idempotency key makes a repeated call for
 * the same event a no-op for 24 hours. Throws a code, never provider text.
 */
export async function sendEmail(
  idempotencyKey: string,
  payload: EmailPayload,
): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("EMAIL_NOT_CONFIGURED");
  const parsed = emailPayloadSchema.safeParse(payload);
  if (!parsed.success) throw new Error("EMAIL_INVALID");
  const { replyTo, to, ...rest } = parsed.data;

  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        ...rest,
        to: [to],
        ...(replyTo && { reply_to: replyTo }),
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch {
    throw new Error("EMAIL_UNCONFIRMED");
  }
  if (!response.ok) throw new Error("EMAIL_REJECTED");
  try {
    return z
      .object({ id: z.string().min(1).max(100) })
      .parse(await response.json()).id;
  } catch {
    throw new Error("EMAIL_UNCONFIRMED");
  }
}
