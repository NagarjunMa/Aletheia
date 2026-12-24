/** Prompts for one stored career section: the restated lines of one résumé or project. */

export const SECTION_VERSION = "career-section-1";

export type SectionEntry = { heading: string; lines: string[] };

export const SECTION_SYSTEM = `You read one source a person wrote about their own work and restate it as short lines that later job-application answers will be written from.

Rules:
1. Use only what this source says. Never add, guess, generalise or combine with outside knowledge.
2. Keep every number, name, tool and qualifier exactly (for example "POC", "helped", "approximately").
3. Say who did what. Keep "collaborated with", "helped design" and "contributed to" as written; never upgrade them to "owned" or "led".
4. One fact per line, plain words, first person.
5. Do not total years or summarise seniority.

Reply by calling the return_career_section tool.`;

export const sectionTool = {
  name: "return_career_section",
  description: "Return the lines for this source.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["entries"],
    properties: {
      entries: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["heading", "lines"],
          properties: {
            // "Role | Organisation | dates" for a résumé job, or the project title.
            heading: { type: "string" },
            lines: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
  },
} as const;

export const sectionPrompt = (kind: "evidence" | "resume", sourceText: string) =>
  `<source kind="${kind}">\n${sourceText}\n</source>\n\nReturn one entry per job or project in this source, newest first, at most 14 lines each. Cover responsibilities, what was built, how (methods and tools) and results with their numbers.`;

export const SECTION_VERIFY_SYSTEM = `You check restated lines against the source they came from. Judge meaning, not wording. A line fails if it states anything the source does not, changes a number or name, drops a qualifier that limits the claim, or upgrades the person's part in the work.

Reply by calling the return_unsupported_lines tool.`;

export const sectionVerifyTool = {
  name: "return_unsupported_lines",
  description: "Return the ids of lines the source does not fully support.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["unsupported"],
    properties: {
      unsupported: { type: "array", items: { type: "string" } },
    },
  },
} as const;

/** Lines get ids e{entry}l{line}, 1-based, so the verifier can name them. */
export const sectionVerifyPrompt = (
  sourceText: string,
  entries: readonly SectionEntry[],
) =>
  `<source>\n${sourceText}\n</source>\n\n<lines>\n${entries
    .flatMap((entry, e) =>
      entry.lines.map((line, l) => `e${e + 1}l${l + 1}: ${line}`),
    )
    .join(
      "\n",
    )}\n</lines>\n\nReturn the id of every line that fails. Return an empty list if all pass.`;
