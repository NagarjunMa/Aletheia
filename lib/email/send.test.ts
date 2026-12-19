import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendEmail, type EmailPayload } from "./send";

const payload: EmailPayload = {
  from: "Aletheia <no-reply@aletheia.live>",
  to: "user@example.com",
  replyTo: "hello@aletheia.live",
  subject: "Welcome to Aletheia",
  html: "<p>Hello</p>",
  text: "Hello",
};

describe("sendEmail", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("RESEND_API_KEY", "test-key");
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("posts one recipient with the idempotency key and returns the id", async () => {
    fetchMock.mockResolvedValue(Response.json({ id: "email-1" }));

    await expect(sendEmail("welcome/u1", payload)).resolves.toBe("email-1");

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer test-key",
      "Idempotency-Key": "welcome/u1",
    });
    expect(JSON.parse(init.body)).toEqual({
      from: payload.from,
      to: ["user@example.com"],
      reply_to: "hello@aletheia.live",
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("makes no request without an API key", async () => {
    vi.stubEnv("RESEND_API_KEY", "");

    await expect(sendEmail("k", payload)).rejects.toThrow(
      "EMAIL_NOT_CONFIGURED",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid recipient before any request", async () => {
    await expect(
      sendEmail("k", { ...payload, to: "not-an-email" }),
    ).rejects.toThrow("EMAIL_INVALID");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a provider rejection without provider text", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ message: "domain not verified" }, { status: 403 }),
    );

    await expect(sendEmail("k", payload)).rejects.toThrow("EMAIL_REJECTED");
  });

  it("reports a network failure or an unreadable reply as unconfirmed", async () => {
    fetchMock.mockRejectedValueOnce(new Error("socket hang up"));
    await expect(sendEmail("k", payload)).rejects.toThrow("EMAIL_UNCONFIRMED");

    fetchMock.mockResolvedValueOnce(new Response("not json"));
    await expect(sendEmail("k", payload)).rejects.toThrow("EMAIL_UNCONFIRMED");
  });
});
