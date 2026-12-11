import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CandidateContextRepositoryError,
  listConfirmedEvidence,
  loadCandidateGroundingData,
} from "./candidate-context.repository";
import { evidenceReviewSource } from "@/lib/candidate-profile/fact-review";
import { readFactReview } from "@/lib/candidate-profile/fact-review";
import { mapCandidateEvidenceRow } from "@/lib/candidate-profile/service";
import { claimSourceHash } from "@/lib/candidate-profile/claims-repository";

const userId = "77777777-7777-4777-8777-777777777777";

function clientWithRows(
  resume: unknown = { parsed_text: "Primary resume" },
  claims: { data?: unknown[]; error?: unknown } = {},
) {
  const profile = {
    user_id: userId,
    current_role: "Platform Engineer",
    current_responsibilities: "",
    startup_motivation: "",
    career_goals: "",
    target_roles: [],
    target_company_stages: [],
    target_industries: [],
    github_url: "",
    linkedin_url: "https://linkedin.com/in/candidate",
    portfolio_url: "",
    location: "",
    work_authorization: "",
    relocation_preference: "open",
    availability: "",
    excluded_claims: [],
  };
  const evidence = {
    id: "11111111-1111-4111-8111-111111111111",
    user_id: userId,
    kind: "technical_project",
    title: "Owned project",
    context: "",
    actions: "Built a production service with clear ownership.",
    outcome: "",
    metrics: [],
    skills: [],
    links: [],
    confirmed_at: "2026-08-01T00:00:00.000Z",
    sort_order: 0,
  };
  const profileEq = vi.fn(() => ({
    maybeSingle: vi.fn().mockResolvedValue({ data: profile, error: null }),
  }));
  const evidenceOrder = vi.fn().mockResolvedValue({
    data: [
      evidence,
      {
        ...evidence,
        id: "22222222-2222-4222-8222-222222222222",
        user_id: "other-user",
      },
    ],
    error: null,
  });
  const evidenceFirstOrder = vi.fn(() => ({ order: evidenceOrder }));
  const evidenceNot = vi.fn(() => ({ order: evidenceFirstOrder }));
  const evidenceEq = vi.fn(() => ({ not: evidenceNot }));
  const resumeUserEq = vi.fn(() => ({
    eq: vi.fn(() => ({
      maybeSingle: vi.fn().mockResolvedValue({
        data: resume,
        error: null,
      }),
    })),
  }));
  const legacyEq = vi.fn(() => ({
    maybeSingle: vi.fn().mockResolvedValue({
      data: { resume: "Legacy resume", full_name: "Candidate Name" },
      error: null,
    }),
  }));
  const claimsOrder = vi.fn().mockResolvedValue({
    data: claims.data ?? [],
    error: claims.error ?? null,
  });
  const claimsEq = vi.fn(() => ({
    not: vi.fn(() => ({ order: claimsOrder })),
  }));
  const tables: string[] = [];
  return {
    tables,
    evidence,
    claimsEq,
    client: {
      from: (table: string) => {
        tables.push(table);
        if (table === "candidate_claims")
          return { select: () => ({ eq: claimsEq }) };
        if (table === "candidate_profiles")
          return { select: () => ({ eq: profileEq }) };
        if (table === "candidate_evidence")
          return { select: () => ({ eq: evidenceEq }) };
        if (table === "user_resumes" || table === "user_resume_review_sources")
          return { select: () => ({ eq: resumeUserEq }) };
        return { select: () => ({ eq: legacyEq }) };
      },
    },
    profileEq,
    evidenceEq,
    resumeUserEq,
    legacyEq,
  };
}

describe("shared candidate-context repository", () => {
  it("reports all four nested queries without exposing their data", async () => {
    const fixture = clientWithRows();
    const logger = {
      info: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      child: vi.fn(),
    };
    await loadCandidateGroundingData(
      { userId, accessToken: "PRIVATE" },
      { createCallerClient: () => fixture.client as never, logger },
    );
    const events = logger.info.mock.calls
      .map((c) => c[0])
      .filter((e) => e.event === "candidate.query");
    expect(events.map((e) => e.stage).sort()).toEqual([
      "context",
      "evidence",
      "legacy",
      "primary",
    ]);
    expect(
      events.every((e) => e.outcome === "success" && e.durationMs >= 0),
    ).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(
      /PRIVATE|Primary resume|Candidate Name/,
    );
  });
  it("keeps explicit ownership filters, filters cross-user rows, and returns identity", async () => {
    const fixture = clientWithRows();
    const result = await loadCandidateGroundingData(
      { userId, accessToken: "verified-token" },
      { createCallerClient: vi.fn(() => fixture.client as never) },
    );
    expect(fixture.profileEq).toHaveBeenCalledWith("user_id", userId);
    expect(fixture.evidenceEq).toHaveBeenCalledWith("user_id", userId);
    expect(fixture.resumeUserEq).toHaveBeenCalledWith("user_id", userId);
    expect(fixture.legacyEq).toHaveBeenCalledWith("id", userId);
    expect(result.confirmedEvidence).toHaveLength(1);
    expect(result.identity).toEqual({
      fullName: "Candidate Name",
      linkedinUrl: "https://linkedin.com/in/candidate",
    });
    expect(result.resume).toEqual({
      text: "Primary resume",
      source: "user_resumes",
    });
  });

  it("adds only current, uploaded and reviewed résumé facts to YC's evidence", async () => {
    const excerpt = "I helped deploy a policy prototype used only in testing.";
    const resume = {
      user_id: userId,
      is_primary: true,
      review_source_verified: true,
      parsed_text: excerpt,
      fact_review: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          confirmed: true,
          kind: "action",
          excerpt,
        },
      ],
    };
    const load = (row: unknown, includeResumeReviews: boolean) => {
      const { client } = clientWithRows(row);
      return loadCandidateGroundingData(
        { userId, accessToken: "verified-token" },
        { createCallerClient: () => client as never, includeResumeReviews },
      );
    };
    const reviewed = await load(resume, true);
    expect(reviewed.confirmedEvidence).toHaveLength(2);
    expect(reviewed.confirmedEvidence[1]?.actions).toBe(excerpt);
    for (const row of [
      null,
      { ...resume, is_primary: false },
      { ...resume, review_source_verified: false },
      { ...resume, user_id: "other" },
      {
        ...resume,
        parsed_text: "Different reviewed source.",
        fact_review: resume.fact_review,
      },
      { ...resume, fact_review: [] },
    ]) {
      expect((await load(row, true)).confirmedEvidence).toHaveLength(1);
    }
    expect((await load(resume, false)).confirmedEvidence).toHaveLength(1);
    expect(
      (await load({ ...resume, user_id: "other" }, true)).resume.text,
    ).toBe("");
  });
});

it("lists bounded, confirmed summaries under each caller's JWT and discards other rows", async () => {
  const run = (owner: string) => {
    const own = {
      id: owner,
      title: owner,
      kind: "technical_project",
      user_id: owner,
      confirmed_at: "confirmed",
      context: "private",
    };
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({
        data: [
          own,
          { ...own, user_id: "foreign" },
          { ...own, confirmed_at: null },
        ],
        error: null,
      }),
    };
    const from = vi.fn().mockReturnValue(query);
    const createCallerClient = vi.fn(() => ({ from }) as never);
    const result = listConfirmedEvidence(
      { userId: owner, accessToken: `token-${owner}` },
      { createCallerClient },
    );
    return { result, from, query, createCallerClient, owner };
  };
  const calls = [run("a"), run("b")];
  const results = await Promise.all(calls.map(({ result }) => result));
  for (const [{ owner, from, query, createCallerClient }, result] of calls.map(
    (call, index) => [call, results[index]] as const,
  )) {
    expect(createCallerClient).toHaveBeenCalledWith(`token-${owner}`);
    expect(from).toHaveBeenCalledWith("candidate_evidence");
    expect(query.select).toHaveBeenCalledWith(
      "id,user_id,title,kind,confirmed_at",
    );
    expect(query.eq).toHaveBeenCalledWith("user_id", owner);
    expect(query.not).toHaveBeenCalledWith("confirmed_at", "is", null);
    expect(query.limit).toHaveBeenCalledWith(50);
    expect(result).toEqual([
      { id: owner, title: owner, kind: "technical_project" },
    ]);
  }
});

describe("approved claims in candidate grounding data", () => {
  afterEach(() => vi.unstubAllEnvs());
  const resumeId = "99999999-9999-4999-8999-999999999999";
  const resumeText = "I migrated order data from MySQL to PostgreSQL.";
  const resume = {
    id: resumeId,
    user_id: userId,
    is_primary: true,
    review_source_verified: true,
    parsed_text: resumeText,
    fact_review: [
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        confirmed: true,
        kind: "action",
        excerpt: resumeText,
      },
    ],
  };
  const claimRow = (over: Record<string, unknown>) => ({
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    short_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    evidence_id: null,
    resume_id: null,
    statement: "I built a production service with clear ownership.",
    short_statement: null,
    kind: "action",
    source_hash: "",
    approved_at: "2026-12-11T00:00:00Z",
    sort_order: 0,
    ...over,
  });
  const load = (
    fixture: ReturnType<typeof clientWithRows>,
    includeResumeReviews = false,
  ) =>
    loadCandidateGroundingData(
      { userId, accessToken: "verified-token" },
      {
        createCallerClient: () => fixture.client as never,
        includeResumeReviews,
      },
    );
  const evidenceHash = (fixture: ReturnType<typeof clientWithRows>) =>
    claimSourceHash(
      evidenceReviewSource(mapCandidateEvidenceRow(fixture.evidence as never)),
    );

  it("issues no claims query when the server flag is off", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "false");
    const fixture = clientWithRows(resume);
    const result = await load(fixture, true);
    expect(fixture.tables).not.toContain("candidate_claims");
    expect(result.confirmedEvidence[0]).not.toHaveProperty("approvedClaims");
    expect(result.confirmedEvidence[1]?.actions).toBe(resumeText);
  });

  it("attaches current evidence claims when the flag is on", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    const base = clientWithRows();
    const fixture = clientWithRows(undefined, {
      data: [
        claimRow({
          evidence_id: base.evidence.id,
          source_hash: evidenceHash(base),
        }),
      ],
    });
    const result = await load(fixture);
    expect(fixture.claimsEq).toHaveBeenCalledWith("user_id", userId);
    expect(result.confirmedEvidence[0]?.approvedClaims).toEqual([
      {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        shortId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        statement: "I built a production service with clear ownership.",
        kind: "action",
      },
    ]);
  });

  it("replaces v1 résumé facts with current résumé claims", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    const fixture = clientWithRows(resume, {
      data: [
        claimRow({
          resume_id: resumeId,
          statement: "I migrated order data to PostgreSQL.",
          source_hash: claimSourceHash(resumeText),
        }),
      ],
    });
    const result = await load(fixture, true);
    expect(result.confirmedEvidence).toHaveLength(2);
    const record = result.confirmedEvidence[1]!;
    expect(record.id).toBe("resume-claims");
    expect(readFactReview(record, record.factReview)).toEqual([
      {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        kind: "action",
        excerpt: "I migrated order data to PostgreSQL.",
        confirmed: true,
      },
    ]);
  });

  it("keeps v1 résumé facts when résumé claims are stale", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    const fixture = clientWithRows(resume, {
      data: [
        claimRow({
          resume_id: resumeId,
          source_hash: claimSourceHash("older résumé"),
        }),
      ],
    });
    const result = await load(fixture, true);
    expect(result.confirmedEvidence).toHaveLength(2);
    expect(result.confirmedEvidence[1]?.actions).toBe(resumeText);
  });

  it("fails closed when the claims query fails", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    const fixture = clientWithRows(undefined, { error: { code: "x" } });
    await expect(load(fixture)).rejects.toBeInstanceOf(
      CandidateContextRepositoryError,
    );
  });
});
