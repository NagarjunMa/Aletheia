import { afterEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_DRAFT, SAMPLE_RESUME } from "@/app/demo/sample-data";
import { LINKEDIN_CONNECTION_MAX_CHARACTERS } from "@/lib/ai/output-constraints";
import { landingFaqs, landingPrices } from "./landing-content";
import { landingStructuredData } from "./structured-data";

afterEach(() => vi.unstubAllEnvs());

describe("landing prices", () => {
  it("shows the flat application price until the store has 1.0.42", () => {
    vi.stubEnv("CHROME_WEB_STORE_PUBLISHED_VERSION", "1.0.41");
    expect(landingPrices()).toContain(
      "4 credits for a set of up to five application answers",
    );
    vi.stubEnv("CHROME_WEB_STORE_PUBLISHED_VERSION", "1.0.42");
    expect(landingPrices()).toContain("2 credits for each application answer");
  });
});

describe("mistyped store version", () => {
  it("falls back to the flat price and keeps the page up", () => {
    vi.stubEnv("CHROME_WEB_STORE_PUBLISHED_VERSION", "v1.0.42");
    expect(landingPrices()).toContain(
      "4 credits for a set of up to five application answers",
    );
  });
});

describe("landing structured data", () => {
  it("publishes exactly the questions and answers shown on the page", () => {
    const faqs = landingFaqs();
    const graph = JSON.parse(landingStructuredData(faqs))["@graph"];
    const page = graph.find(
      (node: { "@type": string }) => node["@type"] === "FAQPage",
    );
    expect(
      page.mainEntity.map(
        (entry: { name: string; acceptedAnswer: { text: string } }) => ({
          question: entry.name,
          answer: entry.acceptedAnswer.text,
        }),
      ),
    ).toEqual(faqs);
  });

  it("cannot close the script element it is placed in", () => {
    const data = landingStructuredData([
      { question: "</script><script>", answer: "x" },
    ]);
    expect(data).not.toContain("<");
  });
});

describe("demo draft", () => {
  it("states only work found in the confirmed work and fits a note", () => {
    const work = SAMPLE_DRAFT.body.match(/I built [^.]+\./u)?.[0];
    expect(work).toBeTruthy();
    expect(SAMPLE_RESUME).toContain(work);
    expect(SAMPLE_DRAFT.body.length).toBeLessThanOrEqual(
      LINKEDIN_CONNECTION_MAX_CHARACTERS,
    );
  });
});
