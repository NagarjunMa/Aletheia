import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { updateUserById, sendEmail } = vi.hoisted(() => ({
  updateUserById: vi.fn(),
  sendEmail: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createStatelessServiceClient: () => ({
    auth: { admin: { updateUserById } },
  }),
}));
vi.mock("./send", () => ({ sendEmail }));

import { sendWelcomeEmail, welcomeEmailDue, welcomeFirstName } from "./welcome";

const now = new Date("2026-12-19T12:00:00Z");
const user = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "asha@example.com",
  email_confirmed_at: "2026-12-19T11:00:00Z",
  created_at: "2026-12-19T10:00:00Z",
  app_metadata: { provider: "google" },
  user_metadata: { full_name: "Asha Rao" },
};

describe("welcomeEmailDue", () => {
  it("is due for a confirmed account created this week", () => {
    expect(welcomeEmailDue(user, now)).toBe(true);
  });

  it.each([
    ["no email", { ...user, email: undefined }],
    ["unconfirmed email", { ...user, email_confirmed_at: undefined }],
    [
      "already welcomed",
      { ...user, app_metadata: { welcome_email_sent_at: "2026-12-19" } },
    ],
    ["older than a week", { ...user, created_at: "2026-12-01T00:00:00Z" }],
    ["created in the future", { ...user, created_at: "2027-01-01T00:00:00Z" }],
    ["unreadable creation date", { ...user, created_at: "never" }],
  ])("is not due with %s", (_label, candidate) => {
    expect(welcomeEmailDue(candidate, now)).toBe(false);
  });
});

describe("welcomeFirstName", () => {
  it("uses the first word of the account name", () => {
    expect(welcomeFirstName(user)).toBe("Asha");
    expect(
      welcomeFirstName({ ...user, user_metadata: { name: "  José  M " } }),
    ).toBe("José");
  });

  it.each([
    [undefined],
    [{}],
    [{ full_name: 42 }],
    [{ full_name: "<b>Asha</b>" }],
    [{ full_name: "https://evil.example" }],
    [{ full_name: "A".repeat(41) }],
  ])("is empty for an untrusted name %#", (user_metadata) => {
    expect(welcomeFirstName({ ...user, user_metadata })).toBe("");
  });
});

describe("sendWelcomeEmail", () => {
  beforeEach(() => {
    vi.stubEnv("WELCOME_EMAIL_ENABLED", "true");
    vi.stubEnv("TRANSACTIONAL_EMAIL_FROM", "Aletheia <no-reply@aletheia.live>");
    updateUserById.mockResolvedValue({ error: null });
    sendEmail.mockResolvedValue("email-1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    updateUserById.mockReset();
    sendEmail.mockReset();
  });

  it("marks the account, then sends the rendered welcome once", async () => {
    await expect(sendWelcomeEmail(user, now)).resolves.toBe("sent");

    expect(updateUserById).toHaveBeenCalledWith(user.id, {
      app_metadata: {
        provider: "google",
        welcome_email_sent_at: now.toISOString(),
      },
    });
    expect(updateUserById.mock.invocationCallOrder[0]).toBeLessThan(
      sendEmail.mock.invocationCallOrder[0]!,
    );
    const [key, payload] = sendEmail.mock.calls[0]!;
    expect(key).toBe(`welcome/${user.id}`);
    expect(payload).toMatchObject({
      from: "Aletheia <no-reply@aletheia.live>",
      to: "asha@example.com",
      replyTo: "hello@aletheia.live",
      subject: "Welcome to Aletheia",
    });
    expect(payload.html).toContain("Good to have you, Asha.");
    expect(payload.html).toContain("With regards,");
    expect(payload.html).toContain("The Aletheia team");
    expect(payload.text).toContain("Set up my profile");
    expect(payload.html).not.toContain("{{");
  });

  it("does nothing while the flag is off", async () => {
    vi.stubEnv("WELCOME_EMAIL_ENABLED", "false");

    await expect(sendWelcomeEmail(user, now)).resolves.toBe("skipped");
    expect(updateUserById).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does nothing for an account that is not due", async () => {
    await expect(
      sendWelcomeEmail({ ...user, created_at: "2026-01-01T00:00:00Z" }, now),
    ).resolves.toBe("skipped");
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("does not send when the account cannot be marked", async () => {
    updateUserById.mockResolvedValue({ error: { message: "db down" } });

    await expect(sendWelcomeEmail(user, now)).resolves.toBe("failed");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does not mark or send without a sender address", async () => {
    vi.stubEnv("TRANSACTIONAL_EMAIL_FROM", "");

    await expect(sendWelcomeEmail(user, now)).resolves.toBe("failed");
    expect(updateUserById).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("reports a failed send without throwing", async () => {
    sendEmail.mockRejectedValue(new Error("EMAIL_REJECTED"));

    await expect(sendWelcomeEmail(user, now)).resolves.toBe("failed");
  });
});
