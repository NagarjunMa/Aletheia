import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/candidate-profile/understanding-sources", () => ({
  listUnderstandingSources: vi.fn(),
}));
vi.mock("@/lib/candidate-profile/understanding-repository", () => ({
  listUnderstanding: vi.fn(),
}));

import { listUnderstanding } from "@/lib/candidate-profile/understanding-repository";
import { listUnderstandingSources } from "@/lib/candidate-profile/understanding-sources";
import { loadUnderstoodSources } from "./understood-context.repository";

const caller = { accessToken: "verified-access-token", userId: "owner" };
const client = { marker: true } as never;
const createCallerClient = vi.fn(() => client);
const source = {
  key: "resume:r1",
  kind: "resume",
  id: "r1",
  title: "Résumé",
  hash: "h",
  text: "x",
};

afterEach(() => vi.clearAllMocks());

describe("loadUnderstoodSources", () => {
  it("reads with the caller's own token and user id", async () => {
    vi.mocked(listUnderstandingSources).mockResolvedValue([source as never]);
    vi.mocked(listUnderstanding).mockResolvedValue([]);
    expect(await loadUnderstoodSources(caller, { createCallerClient })).toEqual(
      {
        sources: [source],
        sections: [],
      },
    );
    expect(createCallerClient).toHaveBeenCalledWith("verified-access-token");
    expect(listUnderstandingSources).toHaveBeenCalledWith(client, "owner");
    expect(listUnderstanding).toHaveBeenCalledWith(client, "owner");
  });

  it("goes on without stored sections when they cannot be read", async () => {
    vi.mocked(listUnderstandingSources).mockResolvedValue([source as never]);
    vi.mocked(listUnderstanding).mockRejectedValue(new Error("no table"));
    expect(await loadUnderstoodSources(caller, { createCallerClient })).toEqual(
      {
        sources: [source],
        sections: [],
      },
    );
  });

  it("fails when the sources themselves cannot be read", async () => {
    vi.mocked(listUnderstandingSources).mockRejectedValue(new Error("down"));
    vi.mocked(listUnderstanding).mockResolvedValue([]);
    await expect(
      loadUnderstoodSources(caller, { createCallerClient }),
    ).rejects.toThrow("down");
  });
});
