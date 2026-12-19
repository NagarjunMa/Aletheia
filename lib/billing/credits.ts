import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database/types";
import { APPLICATION_MAX_QUESTIONS } from "@/lib/ai/output-constraints";

export const CREDIT_BILLING_ENABLED =
  process.env.CREDIT_BILLING_ENABLED === "true";

const DEFAULT_UNLIMITED_CREDIT_EMAILS = ["nagarjunmallesh@gmail.com"];

export const TRIAL_CREDITS = 40;

/** One application answer. A request costs this for each question asked. */
export const APPLICATION_ANSWER_CREDITS = 2;
/** What extensions before 1.0.42 show for any application request. */
const LEGACY_APPLICATION_REQUEST_CREDITS = 4;

/**
 * Prices follow what a request costs to produce: an email or InMail is about
 * one and a half notes. Application answers are priced by
 * `applicationCreditCost`; the entry here is the older flat price.
 */
export const GENERATION_CREDIT_COSTS = {
  linkedin_connection: 2,
  cold_email: 3,
  linkedin_inmail: 3,
  yc_application: LEGACY_APPLICATION_REQUEST_CREDITS,
} as const;

/**
 * The price of one application request. `perQuestion` is false for an
 * extension that still shows the flat price, so nobody pays more than the
 * button said.
 */
export function applicationCreditCost(
  questions: number,
  perQuestion: boolean,
): number {
  if (
    !Number.isInteger(questions) ||
    questions < 1 ||
    questions > APPLICATION_MAX_QUESTIONS
  )
    throw new Error("Invalid application question count");
  return perQuestion
    ? questions * APPLICATION_ANSWER_CREDITS
    : LEGACY_APPLICATION_REQUEST_CREDITS;
}

/**
 * Shown when a request costs more than the balance. For application answers
 * priced by question it also says how many questions the balance covers.
 */
export function insufficientCreditsMessage(
  cost: number,
  balance: number,
  application?: { questions: number },
): string {
  const needs = `This needs ${cost} ${cost === 1 ? "credit" : "credits"} and you have ${balance}.`;
  const affordable = Math.floor(balance / APPLICATION_ANSWER_CREDITS);
  if (!application || affordable < 1 || affordable >= application.questions)
    return needs;
  return `${needs} Ask ${affordable === 1 ? "1 question" : `${affordable} questions or fewer`}.`;
}

export type BillableGenerationCategory = keyof typeof GENERATION_CREDIT_COSTS;

export const CREDIT_PACKS = {
  starter: {
    id: "starter",
    name: "Starter",
    credits: 60,
    priceUsd: 5,
  },
  plus: {
    id: "plus",
    name: "Plus",
    credits: 100,
    priceUsd: 7,
  },
  pro: {
    id: "pro",
    name: "Pro",
    credits: 350,
    priceUsd: 20,
  },
} as const;

export type CreditPackId = keyof typeof CREDIT_PACKS;

export type CreditAccount = {
  balance: number;
  lifetimeCreditsPurchased: number;
  lifetimeCreditsUsed: number;
  trialCreditsGrantedAt: string | null;
};

export type CreditReservation = {
  allowed: boolean;
  reservationId: string | null;
  balanceAfter: number;
  cost: number;
};

function parseUnlimitedCreditEmails(): Set<string> {
  const configuredEmails = (process.env.CREDIT_BILLING_UNLIMITED_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  return new Set([...DEFAULT_UNLIMITED_CREDIT_EMAILS, ...configuredEmails]);
}

type BillingSupabaseClient = Pick<SupabaseClient<Database>, "rpc" | "from">;

function firstRow<T>(rows: T[] | null | undefined): T | null {
  return rows?.[0] ?? null;
}

function assertRpcResult<T>(
  rows: T[] | null,
  error: { message?: string } | null,
  rpcName: string,
): T {
  if (error) {
    throw new Error(`${rpcName} failed: ${error.message ?? "Unknown error"}`);
  }
  const row = firstRow(rows);
  if (!row) {
    throw new Error(`${rpcName} returned no rows`);
  }
  return row;
}

export function getGenerationCreditCost(
  category: BillableGenerationCategory,
): number {
  return GENERATION_CREDIT_COSTS[category];
}

export function isBillableGenerationCategory(
  category: string,
): category is BillableGenerationCategory {
  return category in GENERATION_CREDIT_COSTS;
}

export function isUnlimitedCreditUser(email: string | null | undefined) {
  if (!email) return false;
  return parseUnlimitedCreditEmails().has(email.trim().toLowerCase());
}

export async function ensureCreditAccount(
  supabase: BillingSupabaseClient,
  userId: string,
): Promise<CreditAccount> {
  const { data, error } = await supabase.rpc("ensure_credit_account", {
    p_user_id: userId,
  });
  const row = assertRpcResult(data, error, "ensure_credit_account");

  return {
    balance: row.balance,
    lifetimeCreditsPurchased: row.lifetime_credits_purchased,
    lifetimeCreditsUsed: row.lifetime_credits_used,
    trialCreditsGrantedAt: row.trial_credits_granted_at,
  };
}

export async function grantTrialCreditsOnce(
  supabase: BillingSupabaseClient,
  userId: string,
): Promise<{ granted: boolean; balance: number }> {
  const { data, error } = await supabase.rpc("grant_trial_credits_once", {
    p_user_id: userId,
    p_amount: TRIAL_CREDITS,
  });
  return assertRpcResult(data, error, "grant_trial_credits_once");
}

export async function reserveGenerationCredits(
  supabase: BillingSupabaseClient,
  userId: string,
  category: BillableGenerationCategory,
  cost = getGenerationCreditCost(category),
): Promise<CreditReservation> {
  const { data, error } = await supabase.rpc("reserve_generation_credits", {
    p_user_id: userId,
    p_category: category,
    p_cost: cost,
  });
  const row = assertRpcResult(data, error, "reserve_generation_credits");

  return {
    allowed: row.allowed,
    reservationId: row.reservation_id,
    balanceAfter: row.balance_after,
    cost,
  };
}

export async function refundGenerationCredits(
  supabase: BillingSupabaseClient,
  userId: string,
  reservationId: string,
  amount: number,
  metadata: Json = {},
): Promise<{ refunded: boolean; balance: number }> {
  const { data, error } = await supabase.rpc("refund_generation_credits", {
    p_user_id: userId,
    p_reservation_id: reservationId,
    p_amount: amount,
    p_metadata: metadata,
  });
  return assertRpcResult(data, error, "refund_generation_credits");
}

export async function applyCreditPurchase(
  supabase: BillingSupabaseClient,
  userId: string,
  packId: CreditPackId,
  stripeCheckoutSessionId: string,
  metadata: Json = {},
): Promise<{ applied: boolean; balance: number }> {
  const pack = CREDIT_PACKS[packId];
  const { data, error } = await supabase.rpc("apply_credit_purchase", {
    p_user_id: userId,
    p_credits: pack.credits,
    p_stripe_checkout_session_id: stripeCheckoutSessionId,
    p_metadata: {
      pack: packId,
      priceUsd: pack.priceUsd,
      ...((metadata && typeof metadata === "object" && !Array.isArray(metadata)
        ? metadata
        : {}) as Record<string, Json | undefined>),
    },
  });
  return assertRpcResult(data, error, "apply_credit_purchase");
}
