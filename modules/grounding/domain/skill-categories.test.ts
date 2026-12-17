import { describe, expect, it } from "vitest";
import { knownSkill, sharedCategory, skillsIn } from "./skill-categories";

const names = (text: string) => skillsIn(text).map(({ name }) => name);

describe("skill categories", () => {
  it.each([
    ["Python", "Node.js", "backend technology"],
    ["Snowflake", "Postgres", "SQL database"],
    ["Snowflake", "BigQuery", "data warehouse"],
    ["Azure", "AWS", "cloud platform"],
    ["OpenAI", "Claude", "AI model platform"],
    ["Cursor", "Claude Code", "AI coding tool"],
    ["Vue", "React", "frontend technology"],
    ["Cypress", "Playwright", "testing tool"],
    ["Python", "PyTorch", "machine learning framework"],
    ["Python", "TypeScript", "backend technology"],
    ["React", "TypeScript", "frontend technology"],
  ])("%s and %s share %j", (asked, shown, label) => {
    expect(sharedCategory(knownSkill(asked)!, knownSkill(shown)!)).toBe(label);
  });

  it.each([
    ["Python", "React"],
    ["Kubernetes", "Postgres"],
    ["Salesforce", "NetSuite"],
  ])("%s and %s share nothing", (asked, shown) => {
    expect(
      sharedCategory(knownSkill(asked)!, knownSkill(shown)!),
    ).toBeUndefined();
  });

  it("reads skills from a claim in their usual spellings", () => {
    expect(
      names("I built a NodeJS API on PostgreSQL with Claude Code."),
    ).toEqual(["Node.js", "Postgres", "Claude Code"]);
    expect(names("I shipped a React Native app.")).toEqual(["React Native"]);
    expect(names("I wrote services in Go and C#.")).toEqual(["Go", "C#"]);
  });

  it("does not read ordinary words as skills", () => {
    expect(
      names(
        "I had to react fast, go live, express ideas, spark interest, ramp up and rust-proof it. Go to the docs.",
      ),
    ).toEqual([]);
    expect(names("I used JavaScript and MySQLish things.")).toEqual([
      "JavaScript",
    ]);
  });

  it("finds an asked skill in any capitalisation, but only a whole one", () => {
    expect(knownSkill("node js")?.name).toBe("Node.js");
    expect(knownSkill("PYTHON")?.name).toBe("Python");
    expect(knownSkill("k8s")?.name).toBe("Kubernetes");
    expect(knownSkill("finance teams")).toBeUndefined();
    expect(knownSkill("Python at large banks")).toBeUndefined();
  });
});
