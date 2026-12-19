import { beforeEach, describe, expect, it, vi } from "vitest";

const { afterTasks, exchangeCodeForSession, sendWelcomeEmail } = vi.hoisted(
  () => ({
    afterTasks: [] as Array<() => unknown>,
    exchangeCodeForSession: vi.fn(),
    sendWelcomeEmail: vi.fn(),
  }),
);

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    afterTasks.push(task);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { exchangeCodeForSession } }),
  ensureUserProfile: vi.fn(),
}));
vi.mock("@/lib/email/welcome", () => ({ sendWelcomeEmail }));
vi.mock("@/ascendia-extension/lib/extension-login-proof.js", () => ({
  extensionLoginCompletion: vi.fn(),
}));

import { GET } from "./route";

const user = { id: "u1", email: "asha@example.com" };

describe("GET /auth/callback welcome email", () => {
  beforeEach(() => {
    afterTasks.length = 0;
    exchangeCodeForSession.mockReset();
    sendWelcomeEmail.mockReset();
  });

  it("schedules the welcome email after a successful sign-in", async () => {
    exchangeCodeForSession.mockResolvedValue({
      data: { user, session: {} },
      error: null,
    });

    const response = await GET(
      new Request("https://app.test/auth/callback?code=abc"),
    );

    expect(response.headers.get("location")).toBe("https://app.test/dashboard");
    // Not awaited by the response: it runs only when the task is run.
    expect(sendWelcomeEmail).not.toHaveBeenCalled();
    expect(afterTasks).toHaveLength(1);
    await afterTasks[0]!();
    expect(sendWelcomeEmail).toHaveBeenCalledWith(user);
  });

  it.each([
    ["a failed code exchange", "?code=bad"],
    ["no code", ""],
  ])("schedules nothing for %s", async (_label, query) => {
    exchangeCodeForSession.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "invalid" },
    });

    const response = await GET(
      new Request(`https://app.test/auth/callback${query}`),
    );

    expect(response.headers.get("location")).toContain("/auth/login?error=");
    expect(afterTasks).toHaveLength(0);
  });
});
