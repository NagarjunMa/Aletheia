import { readFileSync } from "node:fs";
import { APPLICATION_MAX_QUESTIONS } from "@/lib/ai/output-constraints";
import { describe, expect, it, vi } from "vitest";
import {
  applyCreditPurchase,
  APPLICATION_ANSWER_CREDITS,
  applicationCreditCost,
  insufficientCreditsMessage,
  CREDIT_PACKS,
  GENERATION_CREDIT_COSTS,
  getGenerationCreditCost,
  grantTrialCreditsOnce,
  isBillableGenerationCategory,
  isUnlimitedCreditUser,
  reserveGenerationCredits,
  refundGenerationCredits,
  TRIAL_CREDITS,
} from "./credits";

function createRpcClient(
  rpc: (_name: string, _args: Record<string, unknown>) => unknown,
) {
  const rpcMock = vi.fn(async (name: string, args: Record<string, unknown>) => {
    return rpc(name, args);
  });

  return {
    client: {
      rpc: rpcMock,
      from: vi.fn(),
    } as never,
    rpcMock,
  };
}

describe("credit billing rules", () => {
  it("defines the public-launch credit model", () => {
    expect(TRIAL_CREDITS).toBe(40);
    expect(GENERATION_CREDIT_COSTS.linkedin_connection).toBe(2);
    expect(GENERATION_CREDIT_COSTS.cold_email).toBe(3);
    expect(GENERATION_CREDIT_COSTS.linkedin_inmail).toBe(3);
    expect(APPLICATION_ANSWER_CREDITS).toBe(2);
    expect(CREDIT_PACKS.starter).toMatchObject({
      credits: 60,
      priceUsd: 5,
    });
    expect(CREDIT_PACKS.plus).toMatchObject({ credits: 100, priceUsd: 7 });
    expect(CREDIT_PACKS.pro).toMatchObject({ credits: 350, priceUsd: 20 });
  });

  it("recognizes only generation categories that consume credits", () => {
    expect(isBillableGenerationCategory("linkedin_connection")).toBe(true);
    expect(isBillableGenerationCategory("cold_email")).toBe(true);
    expect(isBillableGenerationCategory("linkedin_inmail")).toBe(true);
    expect(isBillableGenerationCategory("instagram_dm")).toBe(false);
  });

  it("returns server-side generation costs", () => {
    expect(getGenerationCreditCost("linkedin_connection")).toBe(2);
    expect(getGenerationCreditCost("cold_email")).toBe(3);
    expect(getGenerationCreditCost("linkedin_inmail")).toBe(3);
  });

  it("charges application answers for each question", () => {
    expect(applicationCreditCost(1, true)).toBe(2);
    expect(applicationCreditCost(5, true)).toBe(10);
  });

  it("says what a request needs and what is left", () => {
    expect(insufficientCreditsMessage(2, 0)).toBe(
      "This needs 2 credits and you have 0.",
    );
    expect(insufficientCreditsMessage(3, 1)).toBe(
      "This needs 3 credits and you have 1.",
    );
  });

  it("suggests fewer questions only when some would fit", () => {
    expect(insufficientCreditsMessage(10, 6, { questions: 5 })).toBe(
      "This needs 10 credits and you have 6. Ask 3 questions or fewer.",
    );
    expect(insufficientCreditsMessage(10, 3, { questions: 5 })).toBe(
      "This needs 10 credits and you have 3. Ask 1 question.",
    );
    expect(insufficientCreditsMessage(4, 1, { questions: 2 })).toBe(
      "This needs 4 credits and you have 1.",
    );
  });

  it("prices up to the number of questions a request may hold", () => {
    expect(applicationCreditCost(APPLICATION_MAX_QUESTIONS, true)).toBe(10);
    expect(() =>
      applicationCreditCost(APPLICATION_MAX_QUESTIONS + 1, true),
    ).toThrow();
  });

  it("matches the price the extension shows", () => {
    expect(
      readFileSync("ascendia-extension/popup/popup-core.js", "utf8"),
    ).toContain(
      `export const APPLICATION_ANSWER_CREDITS = ${APPLICATION_ANSWER_CREDITS};`,
    );
  });

  it("keeps the flat price an older extension shows", () => {
    expect(applicationCreditCost(1, false)).toBe(4);
    expect(applicationCreditCost(5, false)).toBe(4);
  });

  it.each([0, 6, 1.5, Number.NaN])(
    "refuses to price %s application questions",
    (questions) => {
      expect(() => applicationCreditCost(questions, true)).toThrow();
    },
  );

  it("trial credits cover one of everything a new user can try", () => {
    const tryEverything =
      10 * getGenerationCreditCost("linkedin_connection") +
      3 * getGenerationCreditCost("cold_email") +
      applicationCreditCost(5, true);
    expect(tryEverything).toBeLessThanOrEqual(TRIAL_CREDITS);
  });

  it("marks the development account as unlimited credit access", () => {
    expect(isUnlimitedCreditUser("nagarjunmallesh@gmail.com")).toBe(true);
    expect(isUnlimitedCreditUser("NagarjunMallesh@gmail.com")).toBe(true);
    expect(isUnlimitedCreditUser("user@example.com")).toBe(false);
    expect(isUnlimitedCreditUser(null)).toBe(false);
  });
});

describe("credit billing RPC wrappers", () => {
  it("grants trial credits through the one-time RPC", async () => {
    const { client, rpcMock } = createRpcClient(() => ({
      data: [{ granted: true, balance: 40 }],
      error: null,
    }));

    await expect(grantTrialCreditsOnce(client, "user-1")).resolves.toEqual({
      granted: true,
      balance: 40,
    });
    expect(rpcMock).toHaveBeenCalledWith("grant_trial_credits_once", {
      p_user_id: "user-1",
      p_amount: 40,
    });
  });

  it("reserves generation credits using category-derived costs", async () => {
    const { client, rpcMock } = createRpcClient(() => ({
      data: [
        {
          allowed: true,
          reservation_id: "reservation-1",
          balance_after: 36,
        },
      ],
      error: null,
    }));

    await expect(
      reserveGenerationCredits(client, "user-1", "cold_email"),
    ).resolves.toEqual({
      allowed: true,
      reservationId: "reservation-1",
      balanceAfter: 36,
      cost: 3,
    });
    expect(rpcMock).toHaveBeenCalledWith("reserve_generation_credits", {
      p_user_id: "user-1",
      p_category: "cold_email",
      p_cost: 3,
    });
  });

  it("reserves the given cost for a batch of application answers", async () => {
    const { client, rpcMock } = createRpcClient(() => ({
      data: [
        { allowed: true, reservation_id: "reservation-1", balance_after: 30 },
      ],
      error: null,
    }));

    await expect(
      reserveGenerationCredits(client, "user-1", "yc_application", 10),
    ).resolves.toMatchObject({ allowed: true, cost: 10 });
    expect(rpcMock).toHaveBeenCalledWith("reserve_generation_credits", {
      p_user_id: "user-1",
      p_category: "yc_application",
      p_cost: 10,
    });
  });

  it("surfaces insufficient credits without throwing", async () => {
    const { client } = createRpcClient(() => ({
      data: [
        {
          allowed: false,
          reservation_id: null,
          balance_after: 1,
        },
      ],
      error: null,
    }));

    await expect(
      reserveGenerationCredits(client, "user-1", "linkedin_connection"),
    ).resolves.toMatchObject({
      allowed: false,
      reservationId: null,
      balanceAfter: 1,
      cost: 2,
    });
  });

  it("refunds a reserved generation debit with metadata", async () => {
    const { client, rpcMock } = createRpcClient(() => ({
      data: [{ refunded: true, balance: 40 }],
      error: null,
    }));

    await expect(
      refundGenerationCredits(client, "user-1", "reservation-1", 4, {
        reason: "anthropic_timeout",
      }),
    ).resolves.toEqual({ refunded: true, balance: 40 });
    expect(rpcMock).toHaveBeenCalledWith("refund_generation_credits", {
      p_user_id: "user-1",
      p_reservation_id: "reservation-1",
      p_amount: 4,
      p_metadata: { reason: "anthropic_timeout" },
    });
  });

  it("applies purchases with idempotency metadata", async () => {
    const { client, rpcMock } = createRpcClient(() => ({
      data: [{ applied: true, balance: 540 }],
      error: null,
    }));

    await expect(
      applyCreditPurchase(client, "user-1", "pro", "cs_test_123", {
        source: "webhook",
      }),
    ).resolves.toEqual({ applied: true, balance: 540 });
    expect(rpcMock).toHaveBeenCalledWith("apply_credit_purchase", {
      p_user_id: "user-1",
      p_credits: 350,
      p_stripe_checkout_session_id: "cs_test_123",
      p_metadata: {
        pack: "pro",
        priceUsd: 20,
        source: "webhook",
      },
    });
  });

  it("throws when an RPC returns an error", async () => {
    const { client } = createRpcClient(() => ({
      data: null,
      error: { message: "database unavailable" },
    }));

    await expect(grantTrialCreditsOnce(client, "user-1")).rejects.toThrow(
      "grant_trial_credits_once failed: database unavailable",
    );
  });
});
