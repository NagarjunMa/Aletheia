"use server";

import { z } from "zod";
import { buildCareerSection, SECTION_VERSION } from "@/lib/ai/career-section";
import {
  isCareerUnderstandingEnabled,
  understandingDailyLimit,
} from "@/lib/candidate-profile/understanding-flags";
import {
  listUnderstanding,
  reserveUnderstandingBuild,
  saveUnderstanding,
} from "@/lib/candidate-profile/understanding-repository";
import { listUnderstandingSources } from "@/lib/candidate-profile/understanding-sources";
import type {
  UnderstandingRow,
  UnderstandingSource,
} from "@/lib/candidate-profile/understanding-status";
import { createLogger, startTimedStage } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { UNDERSTANDING_MODEL } from "@/modules/outreach/infrastructure/anthropic.repository";

const log = createLogger("career-understanding");

/** Under the dashboard's 60 s action limit, leaving time to store the result. */
const BUILD_DEADLINE_MS = 50_000;

export type UnderstandingErrorCode =
  | "UNDERSTANDING_DISABLED"
  | "UNDERSTANDING_INVALID"
  | "AUTH_REQUIRED"
  | "UNDERSTANDING_SOURCE_UNAVAILABLE"
  | "UNDERSTANDING_DAILY_LIMIT"
  | "UNDERSTANDING_UNAVAILABLE"
  | "UNDERSTANDING_FAILED"
  | "UNDERSTANDING_EMPTY"
  | "UNDERSTANDING_TIMEOUT";

type Failure<Code extends UnderstandingErrorCode = UnderstandingErrorCode> = {
  ok: false;
  code: Code;
  error: string;
};

export type BuildUnderstandingResult =
  { ok: true; sourceHash: string; lines: number; dropped: number } | Failure;

export type UnderstandingStatusResult =
  | {
      ok: true;
      sources: UnderstandingSource[];
      rows: Record<string, UnderstandingRow>;
    }
  | Failure<
      "UNDERSTANDING_DISABLED" | "AUTH_REQUIRED" | "UNDERSTANDING_UNAVAILABLE"
    >;

/** Fixed strings: never provider text or the user's own text. */
const MESSAGES: Record<UnderstandingErrorCode, string> = {
  UNDERSTANDING_DISABLED: "This is not available yet.",
  UNDERSTANDING_INVALID: "That request was not valid.",
  AUTH_REQUIRED: "Sign in again to continue.",
  UNDERSTANDING_SOURCE_UNAVAILABLE:
    "Confirm this project or résumé first, then try again.",
  UNDERSTANDING_DAILY_LIMIT:
    "You have reached today's limit for preparing information. Try again tomorrow.",
  UNDERSTANDING_UNAVAILABLE: "We could not do that right now. Try again.",
  UNDERSTANDING_FAILED: "We could not read this one. Try again.",
  UNDERSTANDING_EMPTY:
    "We could not find enough detail in this one. Add more about what you did, then try again.",
  UNDERSTANDING_TIMEOUT: "This took too long. Try again.",
};

function fail<Code extends UnderstandingErrorCode>(code: Code): Failure<Code> {
  return { ok: false, code, error: MESSAGES[code] };
}

const inputSchema = z
  .object({
    sourceKind: z.enum(["evidence", "resume"]),
    sourceId: z.string().uuid(),
  })
  .strict();

async function authenticate() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  return error || !user ? null : { supabase, userId: user.id };
}

const lineCount = (entries: readonly { lines: readonly string[] }[]) =>
  entries.reduce((total, entry) => total + entry.lines.length, 0);

/** Builds and stores the career section for one confirmed project or résumé. */
export async function buildUnderstanding(
  input: unknown,
): Promise<BuildUnderstandingResult> {
  if (!isCareerUnderstandingEnabled()) return fail("UNDERSTANDING_DISABLED");
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail("UNDERSTANDING_INVALID");
  const { sourceKind, sourceId } = parsed.data;
  const deadline = Date.now() + BUILD_DEADLINE_MS;
  let complete: ReturnType<typeof startTimedStage> | undefined;
  const failWith = (code: UnderstandingErrorCode) => {
    complete?.("failure", { errorCode: code });
    return fail(code);
  };

  try {
    const auth = await authenticate();
    if (!auth) return fail("AUTH_REQUIRED");
    const { supabase, userId } = auth;
    const key = `${sourceKind}:${sourceId}`;
    const source = (await listUnderstandingSources(supabase, userId)).find(
      (item) => item.key === key,
    );
    if (!source) return fail("UNDERSTANDING_SOURCE_UNAVAILABLE");
    complete = startTimedStage(log, "career_understanding.build", {
      userId,
      sourceKind,
    });

    const stored = (await listUnderstanding(supabase, userId)).find(
      (row) => row.key === key,
    );
    // Unchanged text that is already ready costs no model call and no quota.
    if (stored?.status === "ready" && stored.sourceHash === source.hash) {
      complete("success", { reused: true });
      return {
        ok: true,
        sourceHash: source.hash,
        lines: lineCount(stored.entries),
        dropped: 0,
      };
    }

    const quota = await reserveUnderstandingBuild(
      supabase,
      understandingDailyLimit(),
    );
    if (quota === "limit") return failWith("UNDERSTANDING_DAILY_LIMIT");
    if (quota !== "reserved") return failWith("UNDERSTANDING_UNAVAILABLE");

    const built = await buildCareerSection(
      { kind: sourceKind, sourceText: source.text },
      { deadline },
    );
    await saveUnderstanding(supabase, {
      userId,
      sourceKind,
      sourceId,
      status: built.ok ? "ready" : "failed",
      entries: built.ok ? built.entries : [],
      ...(built.ok ? {} : { errorCode: built.code }),
      sourceHash: source.hash,
      model: UNDERSTANDING_MODEL,
      version: SECTION_VERSION,
    });
    if (!built.ok)
      return failWith(
        built.code === "UNDERSTANDING_INVALID"
          ? "UNDERSTANDING_FAILED"
          : built.code,
      );

    const lines = lineCount(built.entries);
    complete("success", {
      lineCount: lines,
      droppedCount: built.dropped,
      model: UNDERSTANDING_MODEL,
    });
    return {
      ok: true,
      sourceHash: source.hash,
      lines,
      dropped: built.dropped,
    };
  } catch {
    return failWith("UNDERSTANDING_UNAVAILABLE");
  }
}

/** Which of the user's sources are ready, without any of their text. */
export async function loadUnderstandingStatus(): Promise<UnderstandingStatusResult> {
  if (!isCareerUnderstandingEnabled()) return fail("UNDERSTANDING_DISABLED");
  try {
    const auth = await authenticate();
    if (!auth) return fail("AUTH_REQUIRED");
    const [sources, stored] = await Promise.all([
      listUnderstandingSources(auth.supabase, auth.userId),
      listUnderstanding(auth.supabase, auth.userId),
    ]);
    return {
      ok: true,
      sources: sources.map(({ key, title, hash }) => ({ key, title, hash })),
      rows: Object.fromEntries(
        stored.map(({ key, status, sourceHash }) => [
          key,
          { status, sourceHash },
        ]),
      ),
    };
  } catch {
    return fail("UNDERSTANDING_UNAVAILABLE");
  }
}
