import { describe, expect, it } from "vitest";
import { claimWarningMessages } from "./claim-review-helpers";

describe("claim review warnings", () => {
  it("maps each warning to the submitted decision at its index", () => {
    const submitted = [
      { statement: "I built a policy agent prototype." },
      {
        statement:
          "I cut review time by 75% for the internal policy reviewers team.",
      },
    ];
    // The refreshed list may be reordered or shorter; only submitted counts.
    expect(
      claimWarningMessages(submitted, [
        { index: 1, code: "NUMBER_NOT_IN_SOURCE" },
      ]),
    ).toEqual([
      'A number in "I cut review time by 75% for the interna…" is not in the source text. Check it.',
    ]);
  });

  it("does not truncate short statements and skips unknown indexes", () => {
    expect(
      claimWarningMessages(
        [{ statement: "I mentored 3 interns." }],
        [
          { index: 0, code: "NUMBER_NOT_IN_SOURCE" },
          { index: 4, code: "NUMBER_NOT_IN_SOURCE" },
        ],
      ),
    ).toEqual([
      'A number in "I mentored 3 interns." is not in the source text. Check it.',
    ]);
  });
});
