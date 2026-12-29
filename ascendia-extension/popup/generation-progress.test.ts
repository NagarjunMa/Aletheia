import { describe, expect, it } from "vitest";

import {
  createProgressTrace,
  getGenerationProgress,
  isProgressMessage,
  linkedHost,
  progressStepLabel,
} from "./generation-progress.js";

describe("generation progress copy", () => {
  it("describes only locally observable preparation and generation phases", () => {
    expect(getGenerationProgress("preparing", 0)).toMatchObject({
      label: "Preparing your selected context",
      orbState: "weaving",
    });
    expect(getGenerationProgress("generating", 15_000)).toMatchObject({
      label: "Working on your draft",
      orbState: "composing",
    });
  });

  it("shows no time estimate, and says so only when a request runs long", () => {
    expect(getGenerationProgress("generating", 15_000).hint).toBe("");
    const longWait = getGenerationProgress("generating", 121_000);
    expect(longWait.hint).toContain("Taking longer than expected");
    expect(longWait.hint).not.toMatch(/\d/u);
  });
});

describe("linkedHost", () => {
  it("names the site in the job description box", () => {
    expect(linkedHost("https://www.northwind.io/product?x=1")).toBe(
      "northwind.io",
    );
    expect(linkedHost("Northwind builds scanners. http://northwind.io.")).toBe(
      "northwind.io",
    );
    expect(linkedHost("northwind.io/about")).toBe("northwind.io");
    expect(linkedHost("Notes\nwww.northwind.io")).toBe("northwind.io");
    // A stack line is not a site, as on the server.
    expect(linkedHost("Python\nASP.NET\nSQL")).toBe("");
    expect(linkedHost("We need a platform engineer.")).toBe("");
    expect(linkedHost(undefined)).toBe("");
  });
});

describe("progressStepLabel", () => {
  it("has a plain line for every server step", () => {
    for (const step of [
      "recipient",
      "company",
      "write",
      "check",
      "rewrite",
      "shorten",
      "recheck",
      "confirm",
    ])
      expect(progressStepLabel({ step }), step).not.toBe("");
    expect(progressStepLabel({ step: "unknown" })).toBe("");
  });

  it("describes application answers by their real source, not by claims", () => {
    const application = { application: true };
    expect(progressStepLabel({ step: "write" }, application)).toBe(
      "Writing from your confirmed projects and résumé",
    );
    expect(progressStepLabel({ step: "check" }, application)).toContain(
      "your information",
    );
    expect(progressStepLabel({ step: "shorten" }, application)).toContain(
      "word limit",
    );
    expect(progressStepLabel({ step: "shorten" })).not.toBe("");
    // A rewrite keeps its reason in either mode.
    expect(
      progressStepLabel({ step: "rewrite", reason: "too_long" }, application),
    ).toContain("too long");
  });

  it("names the linked site and what came of reading it", () => {
    const context = { host: "northwind.io" };
    expect(progressStepLabel({ step: "company" }, context)).toBe(
      "Reading northwind.io",
    );
    expect(
      progressStepLabel({ step: "company", outcome: "used" }, context),
    ).toBe("Read northwind.io: found what they build");
    expect(
      progressStepLabel({ step: "company", outcome: "unavailable" }, context),
    ).toBe("Could not use northwind.io; continuing without it");
    expect(progressStepLabel({ step: "company" })).toBe(
      "Reading the linked page",
    );
  });

  it("says why a draft is written again", () => {
    expect(
      progressStepLabel({ step: "rewrite", reason: "too_long" }),
    ).toContain("too long");
    expect(
      progressStepLabel({ step: "rewrite", reason: "unsupported" }),
    ).toContain("more than your claims support");
    expect(progressStepLabel({ step: "rewrite" })).toContain("Rewriting once");
  });
});

describe("createProgressTrace", () => {
  it("keeps the newest step active and the earlier ones done", () => {
    const trace = createProgressTrace();
    trace.add({ step: "write" });
    trace.add({ step: "check" });
    expect(trace.steps().map(({ step, status }) => [step, status])).toEqual([
      ["write", "done"],
      ["check", "active"],
    ]);
  });

  it("updates a step in place when its outcome arrives", () => {
    const trace = createProgressTrace({ host: "northwind.io" });
    trace.add({ step: "company" });
    trace.add({ step: "company", outcome: "used" });
    expect(trace.steps()).toEqual([
      {
        step: "company",
        label: "Read northwind.io: found what they build",
        status: "done",
      },
    ]);
  });

  it("keeps the profile step running while the linked page is read alongside it", () => {
    const trace = createProgressTrace({ host: "northwind.io" });
    trace.add({ step: "recipient" });
    trace.add({ step: "company" });
    expect(trace.steps().map(({ status }) => status)).toEqual([
      "active",
      "active",
    ]);
    trace.add({ step: "company", outcome: "unavailable" });
    expect(trace.steps().map(({ status }) => status)).toEqual([
      "active",
      "done",
    ]);
    trace.add({ step: "write" });
    expect(trace.steps().map(({ step, status }) => [step, status])).toEqual([
      ["recipient", "done"],
      ["company", "done"],
      ["write", "active"],
    ]);
  });

  it("ignores an unknown step", () => {
    const trace = createProgressTrace();
    expect(trace.add({ step: "mystery" })).toBe(false);
    expect(trace.add({})).toBe(false);
    expect(trace.steps()).toEqual([]);
  });

  it("summarises a finished request, including its rewrite", () => {
    const trace = createProgressTrace();
    for (const step of ["write", "check", "rewrite", "recheck", "confirm"])
      trace.add({ step });
    trace.settle(true);
    expect(trace.steps().every(({ status }) => status === "done")).toBe(true);
    expect(trace.summary()).toBe("Finished in 5 steps, with one rewrite");
    // A late event cannot reopen a finished trace.
    expect(trace.add({ step: "write" })).toBe(false);
  });

  it("marks where a failed request stopped", () => {
    const trace = createProgressTrace();
    trace.add({ step: "write" });
    trace.settle(false);
    expect(trace.steps()[0]!.status).toBe("stopped");
    expect(trace.summary()).toBe("Stopped after 1 step");
  });
});

describe("isProgressMessage", () => {
  const current = { runtimeId: "extension-1", operationId: "op-1" };
  const message = { action: "generationProgress", operationId: "op-1" };
  const worker = { id: "extension-1" };

  it("accepts a step from this extension's worker for the request in flight", () => {
    expect(isProgressMessage(message, worker, current)).toBe(true);
  });

  it("refuses another request, another sender, a tab, and a popup with nothing in flight", () => {
    expect(
      isProgressMessage({ ...message, operationId: "op-2" }, worker, current),
    ).toBe(false);
    expect(isProgressMessage(message, { id: "other" }, current)).toBe(false);
    expect(
      isProgressMessage(
        message,
        { id: "extension-1", tab: { id: 4 } },
        current,
      ),
    ).toBe(false);
    expect(
      isProgressMessage(message, worker, { ...current, operationId: null }),
    ).toBe(false);
    expect(
      isProgressMessage({ ...message, operationId: undefined }, worker, {
        runtimeId: "extension-1",
        operationId: undefined,
      }),
    ).toBe(false);
    expect(
      isProgressMessage({ action: "profileUpdated" }, worker, current),
    ).toBe(false);
    expect(isProgressMessage(undefined, undefined, current)).toBe(false);
  });
});
