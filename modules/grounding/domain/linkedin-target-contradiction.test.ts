import { describe, expect, it } from "vitest";
import {
  linkedinOwnProfileText,
  linkedinProfileRetractedTopics,
  linkedinTargetHasContradiction,
} from "./atomic-claim";

// Synthetic profile in the shape of Chrome's raw LinkedIn <main> innerText.
const header = [
  "Jordan Vale",
  "· 2nd",
  "CEO @ Tracewell | YC W26 | Faster root cause on prod incidents",
  "San Francisco, California, United States",
].join("\n\n");
const feedPostByAnotherPerson = [
  "Activity",
  "5,000 followers",
  "Jordan Vale",
  "We're growing the founding team at Tracewell (YC W26).",
  "Riley Stone",
  "Founder @ Roadtrip | Helping Startups Go-To-Market",
  "DAY 10: I stopped by a Y Combinator backed startup called Tracewell that's building AI agents to help engineering teams investigate and resolve software problems.",
  "It was the right mindset to have, but even we knew we were lying to ourselves.",
].join("\n\n");
const experience = [
  "Experience",
  "Co-Founder & CEO",
  "Tracewell (YC W26)",
  "Agentic production support and ops for complex environments.",
].join("\n\n");
const sidebar = [
  "More profiles for you",
  "Casey North",
  "We are no longer hiring.",
].join("\n\n");
const post = [
  "We're growing the founding team at Tracewell (YC W26).",
  "There's a ton of breadth in the kinds of engineering work we do, from AI/ML eval and training infra to on-prem k8s deployments.",
  "If this sounds like you, apply here.",
].join("\n\n");

describe("linkedinTargetHasContradiction", () => {
  it("does not block a valid post because another person's feed post says 'stopped by'", () => {
    const profile = [header, feedPostByAnotherPerson, experience].join("\n\n");
    expect(linkedinTargetHasContradiction(profile, post)).toBe(false);
  });

  it.each([
    "I stopped by the AI agents meetup last week.",
    "Agents are great, but engineering fundamentals still matter.",
    "If you work on AI agents, let's talk.",
    "Formerly worked on AI agents at a bank.",
  ])(
    "does not block the whole request for ordinary profile wording: %j",
    (line) => {
      const profile = [header, line, experience].join("\n\n");
      expect(linkedinTargetHasContradiction(profile, post)).toBe(false);
    },
  );

  it.each([
    "We are no longer hiring.",
    "The opening has been filled.",
    "We build AI agents.\n\nUpdate: We stopped building AI agents.",
    "We build AI agents.\n\nCorrection: We do not build AI agents.",
  ])(
    "still blocks an explicit retraction in the person's own text: %j",
    (line) => {
      const profile = [header, line, experience].join("\n\n");
      expect(linkedinTargetHasContradiction(profile, "")).toBe(true);
    },
  );

  it("still blocks a retracted job post", () => {
    expect(
      linkedinTargetHasContradiction(
        header,
        "We're hiring a Founding AI Engineer.\n\nThe role has since been closed.",
      ),
    ).toBe(true);
  });

  it("ignores a hiring retraction that belongs to another profile in the sidebar", () => {
    const profile = [header, experience, sidebar].join("\n\n");
    expect(linkedinTargetHasContradiction(profile, post)).toBe(false);
  });
});

describe("review follow-ups", () => {
  it.each([
    "Our machine learning program was stopped in March.",
    "Our AI agents work was stopped by the board.",
    "Work on AI agents stopped over funding concerns.",
    "We stopped building AI agents.",
    "Our AI agents work stopped by the end of 2025.",
    "Our machine learning program had stopped by the time I joined.",
    "AI agents work stopped by the board in 2025.",
  ])("treats a real 'stopped' closure as a retraction: %j", (line) => {
    expect(linkedinProfileRetractedTopics([line]).size).toBeGreaterThan(0);
    expect(
      linkedinTargetHasContradiction([header, line].join("\n\n"), ""),
    ).toBe(true);
  });

  it("does not treat visiting ('stopped by a …') as a retraction", () => {
    expect(
      linkedinProfileRetractedTopics([
        "I stopped by a startup that's building AI agents for engineering teams.",
      ]).size,
    ).toBe(0);
  });

  // Decision: hiring-closure wording is checked on the whole page, including the
  // feed, because the recipient's own "role filled" post can sit in Activity. A
  // third-party closure there also blocks; that fails closed and is narrow.
  it("blocks the recipient's own hiring closure posted in Activity", () => {
    const profile = [
      header,
      "Activity",
      "Jordan Vale",
      "Update: the founding engineer role is filled. We are no longer hiring.",
      experience,
    ].join("\n\n");
    expect(linkedinTargetHasContradiction(profile, post)).toBe(true);
  });

  it("ends the feed at any profile section heading, including Featured", () => {
    const profile = [
      header,
      "Activity",
      "Riley Stone",
      "I stopped by a startup building AI agents.",
      "Featured",
      "Correction: We no longer build AI agents.",
      experience,
    ].join("\n\n");
    expect(linkedinTargetHasContradiction(profile, post)).toBe(true);
  });

  it("strips a suggestion sidebar but keeps own sections after it", () => {
    const own = linkedinOwnProfileText(
      [header, sidebar, experience].join("\n\n"),
    );
    expect(own).not.toContain("Casey North");
    expect(own).toContain("Agentic production support");
  });

  it("handles Windows newlines and markdown headings", () => {
    const crlf = [header, feedPostByAnotherPerson, experience]
      .join("\n\n")
      .replace(/\n/gu, "\r\n");
    expect(linkedinOwnProfileText(crlf)).not.toContain("stopped by");
    const md = [
      "# Jordan Vale",
      "## Activity",
      "I stopped by a startup building AI agents.",
      "## Experience",
      "Co-Founder & CEO",
    ].join("\n\n");
    expect(linkedinOwnProfileText(md)).not.toContain("stopped by");
    expect(linkedinOwnProfileText(md)).toContain("Co-Founder & CEO");
  });
});

describe("linkedinOwnProfileText", () => {
  it("drops the activity feed and the suggested-profile sidebars", () => {
    const own = linkedinOwnProfileText(
      [header, feedPostByAnotherPerson, experience, sidebar].join("\n\n"),
    );
    expect(own).toContain("CEO @ Tracewell");
    expect(own).toContain("Agentic production support");
    expect(own).not.toContain("stopped by");
    expect(own).not.toContain("no longer hiring");
  });

  it("keeps the whole text when no section headings are present", () => {
    const plain =
      "# Cal Carlisle\nAI Search Partner\n\nWe are no longer hiring.";
    expect(linkedinOwnProfileText(plain)).toBe(plain);
  });
});
