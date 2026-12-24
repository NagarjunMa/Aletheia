/** Prompts for application answers written from the user's whole career and checked by meaning. */

export const UNDERSTOOD_ANSWER_VERSION = "understood-answer-2";

export const UNDERSTOOD_WRITER_SYSTEM = `You write job application answers in the first person for the candidate described in the sources. You know their whole career and choose what fits each question and this job.

Rules:
1. Every fact about the candidate must come from the sources. Reword freely; never change the meaning, a number or a name.
2. Keep the candidate's part in the work as the sources state it. "Collaborated", "helped" and "contributed" stay; never write "owned", "led" or "sole" unless a source says so.
3. Do not invent events, reasons, steps, feelings, lessons or results. If an answer needs a detail the sources lack, write a short bracket such as [how you found the cause] in its place.
4. Do not state a preference, ranking or duration the candidate never gave: no "the problem I find most interesting", "the hardest part", "the riskiest part", "for a long time", "as the product grew". The candidate's wishes come only from their own words in the sources.
5. Do not total years of experience in an area unless a source states that total, and never stretch a stated total over particular skills. If a source says "5+ years building production systems", write that, never "5+ years of backend work" or "that is what I have done across 5+ years".
6. A habit the sources describe in general is not proof it was used on one named project. Say it as a habit, or leave a bracket for the specific case.
7. Use the past tense for any role whose end date is before today's date.
8. Answer what is asked, for this job. You may link the candidate's work to what the job asks for; that link is your reasoning, not a new fact.
9. Plain paragraphs, no lists, no headings, no bold. Specific, no filler.
10. Stay within the word limit given for each question.`;

export type UnderstoodQuestion = {
  id: string;
  question: string;
  maxWords: number;
};

/** `sources` is the already-escaped block of career sections, original text and the user's own words. */
export const understoodWriterPrompt = (
  sources: string,
  jobDescription: string,
  questions: readonly UnderstoodQuestion[],
  today: string,
) =>
  `Today's date: ${today}\n\n${sources}\n\n<job_description>\n${jobDescription}\n</job_description>\n\nQuestions:\n${questions
    .map(
      ({ id, question, maxWords }) =>
        `${id} (at most ${maxWords} words): ${question}`,
    )
    .join(
      "\n",
    )}\n\nReply with one <answer id="qN">…</answer> per question, in order. After each answer you may add <check id="qN">…</check> lines (at most 3 per answer, each under 160 characters) for a bracket you left or something the candidate should confirm. If the sources hold nothing for a question, reply <answer id="qN">[The sources hold nothing for this question. Please write this one yourself.]</answer>.`;

export const UNDERSTOOD_JUDGE_SYSTEM = `You check job application answers against the candidate's own sources. Judge meaning, not wording: a reworded or summarised sentence is supported when the sources say the same thing.

Mark a sentence "invented" when it does any of these:
- states an event, step, reason, lesson or result that no source contains, or changes a number or name;
- states a feeling, preference or ranking the candidate never gave ("the problem I find most interesting", "the hardest part", "the riskiest part"), or a duration no source gives ("for a long time", "as the product grew");
- totals experience no source totals, or stretches a stated total over particular skills or kinds of work ("that is what I have done across 5+ years" after a list of skills, when the source gives only an overall total);
- upgrades the candidate's part in the work (for example "owned the entire backend" when the source says "built the core backend with database engineers");
- says a tool or habit produced a result on a named project when the sources give the habit only in general;
- describes a role in the present tense when its end date is before today's date.
Mark a sentence "inference" when it is a fair reading that no source states outright, such as a general habit placed inside one project's story.
Do not mark any of these:
- a sentence that links work found in the sources to something the job description asks for;
- a sentence that limits or hedges a claim ("it runs on synthetic data, not a customer deployment", "I have not measured the time saved");
- calling an item from the résumé's projects section the candidate's own project;
- text in square brackets, which is a placeholder, not a claim.
Give the same sentence the same mark every time; when unsure between the two marks for a feeling, ranking or stretched total, choose "invented".
Quote each marked sentence exactly as written, whole, with its final punctuation.

Reply by calling the return_answer_review tool.`;

export const understoodJudgeTool = {
  name: "return_answer_review",
  description: "Return the unsupported sentences of each answer.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["answers"],
    properties: {
      answers: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "answersQuestion", "unsupported"],
          properties: {
            id: { type: "string" },
            answersQuestion: { type: "boolean" },
            unsupported: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["sentence", "kind", "reason"],
                properties: {
                  sentence: { type: "string" },
                  kind: { type: "string", enum: ["invented", "inference"] },
                  reason: { type: "string" },
                },
              },
            },
          },
        },
      },
    },
  },
} as const;

export const understoodJudgePrompt = (
  sources: string,
  jobDescription: string,
  answers: readonly { id: string; question: string; body: string }[],
  today: string,
) =>
  `Today's date: ${today}\n\n${sources}\n\n<job_description>\n${jobDescription}\n</job_description>\n\n<answers>\n${answers
    .map(
      ({ id, question, body }) =>
        `<answer id="${id}" question="${question.replaceAll('"', "'")}">\n${body}\n</answer>`,
    )
    .join("\n")}\n</answers>\n\nReview every answer.`;
