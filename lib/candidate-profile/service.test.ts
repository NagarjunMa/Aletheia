import { afterEach, describe, expect, it, vi } from "vitest";
import { getCandidateApplicationProfile } from "./service";
import { evidenceReviewSource } from "./fact-review";
import { claimSourceHash } from "./claims-repository";

function makeClient(options?: {
  profile?: Record<string, unknown> | null;
  evidence?: Array<Record<string, unknown>>;
  profileError?: { message: string } | null;
  evidenceError?: { message: string } | null;
  claims?: Array<Record<string, unknown>>;
  claimsError?: { message: string } | null;
}) {
  const profileMaybeSingle = vi.fn().mockResolvedValue({
    data: options?.profile ?? null,
    error: options?.profileError ?? null,
  });
  const profileEq = vi
    .fn()
    .mockReturnValue({ maybeSingle: profileMaybeSingle });
  const profileSelect = vi.fn().mockReturnValue({ eq: profileEq });

  const secondOrder = vi.fn().mockResolvedValue({
    data: options?.evidence ?? [],
    error: options?.evidenceError ?? null,
  });
  const firstOrder = vi.fn().mockReturnValue({ order: secondOrder });
  const evidenceEq = vi.fn().mockReturnValue({ order: firstOrder });
  const evidenceSelect = vi.fn().mockReturnValue({ eq: evidenceEq });

  const claimsOrder = vi.fn().mockResolvedValue({
    data: options?.claims ?? [],
    error: options?.claimsError ?? null,
  });
  const claimsNot = vi.fn().mockReturnValue({ order: claimsOrder });
  const claimsEq = vi.fn().mockReturnValue({ not: claimsNot });
  const claimsSelect = vi.fn().mockReturnValue({ eq: claimsEq });

  const from = vi.fn((table: string) => {
    if (table === "candidate_profiles") return { select: profileSelect };
    if (table === "candidate_evidence") return { select: evidenceSelect };
    if (table === "candidate_claims") return { select: claimsSelect };
    throw new Error(`Unexpected table: ${table}`);
  });

  return {
    client: { from },
    from,
    claimsEq,
    profileEq,
    evidenceEq,
    firstOrder,
    secondOrder,
  };
}

describe("getCandidateApplicationProfile", () => {
  it("returns defaults when the user has not started an application profile", async () => {
    const { client, profileEq, evidenceEq } = makeClient();

    const result = await getCandidateApplicationProfile(
      client as never,
      "user-123",
    );

    expect(result.profile.currentRole).toBe("");
    expect(result.profile.targetRoles).toEqual([]);
    expect(result.evidence).toEqual([]);
    expect(profileEq).toHaveBeenCalledWith("user_id", "user-123");
    expect(evidenceEq).toHaveBeenCalledWith("user_id", "user-123");
  });

  it("maps stored rows into the domain model and orders evidence", async () => {
    const { client, firstOrder, secondOrder } = makeClient({
      profile: {
        user_id: "user-123",
        current_role: "Platform Engineer",
        current_responsibilities: "Own reliability and delivery.",
        startup_motivation: "Build close to users.",
        career_goals: "Own products end to end.",
        target_roles: ["Founding Engineer"],
        target_company_stages: ["seed"],
        target_industries: ["Developer tools"],
        github_url: "https://github.com/example",
        linkedin_url: "",
        portfolio_url: "",
        location: "New York",
        work_authorization: "US authorized",
        relocation_preference: "open",
        availability: "Four weeks",
        excluded_claims: ["People management"],
      },
      evidence: [
        {
          id: "0d8d57a9-771c-48c2-9d94-ce9a69ea4eac",
          user_id: "user-123",
          kind: "technical_project",
          title: "Release platform",
          context: "Deployments were manual.",
          actions: "Built a tested deployment workflow for the team.",
          outcome: "Releases became repeatable.",
          metrics: ["Hours to minutes"],
          skills: ["CI/CD"],
          links: [],
          confirmed_at: "2026-07-26T12:00:00.000Z",
          sort_order: 1,
        },
      ],
    });

    const result = await getCandidateApplicationProfile(
      client as never,
      "user-123",
    );

    expect(result.profile.currentRole).toBe("Platform Engineer");
    expect(result.profile.relocationPreference).toBe("open");
    expect(result.evidence[0]).toEqual(
      expect.objectContaining({
        kind: "technical_project",
        title: "Release platform",
        confirmed: true,
        sortOrder: 1,
      }),
    );
    expect(firstOrder).toHaveBeenCalledWith("sort_order", {
      ascending: true,
    });
    expect(secondOrder).toHaveBeenCalledWith("created_at", {
      ascending: true,
    });
  });

  it("surfaces database failures instead of returning misleading empty data", async () => {
    const { client } = makeClient({
      profileError: { message: "database unavailable" },
    });

    await expect(
      getCandidateApplicationProfile(client as never, "user-123"),
    ).rejects.toThrow("Could not load application profile");
  });
});

describe("approved claims on the application profile", () => {
  afterEach(() => vi.unstubAllEnvs());

  const evidenceRow = {
    id: "0d8d57a9-771c-48c2-9d94-ce9a69ea4eac",
    user_id: "user-123",
    kind: "technical_project",
    title: "Release platform",
    context: "Deployments were manual.",
    actions: "Built a tested deployment workflow for the team.",
    outcome: "Releases became repeatable.",
    metrics: ["Hours to minutes"],
    skills: ["CI/CD"],
    links: [],
    confirmed_at: "2026-07-26T12:00:00.000Z",
    sort_order: 1,
    updated_at: "2026-07-26T12:00:00.000Z",
    fact_review: null,
  };
  const currentHash = claimSourceHash(
    evidenceReviewSource({
      kind: "technical_project",
      title: evidenceRow.title,
      context: evidenceRow.context,
      actions: evidenceRow.actions,
      outcome: evidenceRow.outcome,
      metrics: evidenceRow.metrics,
      skills: evidenceRow.skills,
      links: [],
      confirmed: true,
      sortOrder: 1,
    }),
  );
  const claimRow = (sourceHash: string) => ({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    short_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    evidence_id: evidenceRow.id,
    resume_id: null,
    statement: "I built a tested deployment workflow.",
    short_statement: null,
    kind: "action",
    source_hash: sourceHash,
    approved_at: "2026-12-11T00:00:00Z",
    sort_order: 0,
  });

  it("attaches approved claims whose hash matches the current source", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    const { client, claimsEq } = makeClient({
      evidence: [evidenceRow],
      claims: [claimRow(currentHash)],
    });
    const result = await getCandidateApplicationProfile(
      client as never,
      "user-123",
    );
    expect(claimsEq).toHaveBeenCalledWith("user_id", "user-123");
    expect(result.evidence[0]?.approvedClaims).toEqual([
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        shortId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        statement: "I built a tested deployment workflow.",
        kind: "action",
      },
    ]);
  });

  it("does not attach a claim approved for an older source", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    const { client } = makeClient({
      evidence: [evidenceRow],
      claims: [claimRow(claimSourceHash("older"))],
    });
    const result = await getCandidateApplicationProfile(
      client as never,
      "user-123",
    );
    expect(result.evidence[0]).not.toHaveProperty("approvedClaims");
  });

  it("issues no claims query when the server flag is off", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "false");
    const { client, from } = makeClient({
      evidence: [evidenceRow],
      claims: [claimRow(currentHash)],
    });
    const result = await getCandidateApplicationProfile(
      client as never,
      "user-123",
    );
    expect(from.mock.calls.map(([table]) => table).sort()).toEqual([
      "candidate_evidence",
      "candidate_profiles",
    ]);
    expect(result.evidence[0]).not.toHaveProperty("approvedClaims");
  });

  it("fails closed when the claims query fails", async () => {
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    const { client } = makeClient({
      evidence: [evidenceRow],
      claimsError: { message: "unavailable" },
    });
    await expect(
      getCandidateApplicationProfile(client as never, "user-123"),
    ).rejects.toThrow();
  });
});
