# Cited application answers

Risk: Critical — changes the prompts and the release decision for answers sent under the user's name.
Server flag `CITED_ANSWERS_ENABLED`, default off. It also needs `REVIEWED_DRAFTS_ENABLED` and
`REVIEWED_WRITER_VERIFIER_ENABLED`. It is separate from `CITED_NOTES_ENABLED`.

## When it runs

For one to five application questions, when every usable fact is an approved claim and at most one
story is selected. Every other case keeps the existing writer and verifier workflow.

## How it works

1. Each question's best approved claims are offered to the writer, up to 30 in total, with the user's
   saved motivation and career goals and the job description, each as a document with Citations.
2. The writer answers all questions in one call. It picks sources by what the question asks:
   - Experience, tech stack: claims that show what was built, how and with which tools.
   - Why this company, what excites them, motivation: three short parts. The skills the user brings (one
     or two claims); how they match the role, a short "That is the <requirement> this role asks for." after each claim;
     and why they believe in the mission, from the user's own saved motivation and what the job says the
     company does. No company-specific reason is invented.
   - AI use, failures, teamwork: one real story from the claims.
3. A sentence about the user's work must state its claims in their own words, joined only by and, also,
   then or so: the server checks this word by word, so no tense, count or detail can change or go missing.
   The server also checks that every sentence is cited, each quote and number is real, the length fits, and
   the safety, framing and excluded-claim rules pass.
4. One judge call rates every sentence against its source and says whether each part of the question is
   answered. Weak answers get one rewrite and one more judge call; the others are left alone.
5. A sentence that stays untrue and rests on one claim can be replaced by that claim word for word, and
   any other untrue sentence can be removed. The judge must pass that exact text before it is sent, in
   the next call or in a last call when one of the four is left.
6. Approvals, motivation and goals are checked again before the answers are sent.

The user's motivation and goals are never evidence of work, and text that fails the injection, safety
or exclusion checks is not used.

## When no claim shows the experience asked about

Application answers only. The user is not sent away to add work they have not done. The answer says so
and offers the closest real work:

> I do not have direct experience with Snowflake, but I have done closely related work. I wrote SQL
> reports in Postgres ...

- When the missing skill and a skill named in a cited claim, or listed on its project, are of the same kind, the sentence says so:
  "I do not have direct experience with Python, but I have worked with Node.js, another backend
  technology." The kinds come from one map, `modules/grounding/domain/skill-categories.ts`, used for both
  the question and the claims. Claims of the same kind are also offered to the writer first. A skill that
  is not in the map gets the general sentence.
- When a question asks about the required stack without naming it, the skills come from the job.
- The server writes the first sentence, never the model. When claims show the skill only as a prototype,
  pilot or test and the question asks for production, it says "I have not used X at production scale, but
  I have worked with it in a smaller setting."
- The judge sees every offered claim. It rejects the sentence if a claim does show the experience, and
  scores how close the offered work is from 1 to 5. Below 3 it is not called related: the answer gets one
  rewrite, then falls back to the plain statement alone.
- The claim list can be incomplete, so a wrong denial is the main risk. The server looks for the skill in
  the user's role, motivation, goals, résumé and every project, selected or not. One distinctive word in
  common is enough, including common aliases (Node.js and NodeJS, Postgres and PostgreSQL, k8s) and tools
  that show a skill (Postgres for SQL). Any match gives the neutral sentence "My most relevant experience
  for this is the following." The text is checked by the server and never sent to the model.
- "Not at production scale" needs a cited claim that names the skill, no mention of it outside the cited
  projects, and no sign of real use inside them. Otherwise the neutral sentence is used.
- Extension 1.0.41 shows a line under the answer asking the user to check the stated gap.

The score and the kind of skill are worked out when the question is asked, not when a claim is created:
the skill asked about comes from the job. Existing claims need no change.

## Length

An answer is as long as its question needs, up to 200 words. A lower limit stated in the question, such
as "(75–150 words)" or "Word limit: 100", is enforced. A character limit is turned into a safe word
limit. Extensions before 1.0.41 reject anything outside 50 to 150 words, so they keep that range, and a
question that asks for fewer words than that uses the existing workflow.

## What the user sees when a question cannot be answered

| Need                       | Message                                        |
| -------------------------- | ---------------------------------------------- |
| A specific story           | Add what happened, what you did and the result |
| Motivation                 | Add motivation and goals to the profile        |
| The user's own opinion     | Please write this one yourself                 |
| Wording stays unsupported  | Claims do not have enough detail               |
| Broken reply or bad format | 502, as today                                  |

These return 422 with the question numbers, so the extension can offer to skip them.

## Question research

On 2026-12-16 the public Greenhouse forms of 446 engineering jobs at 60 companies were read. About 22
companies asked roughly 50 open written questions: about half on experience or tech stack, a fifth on
motivation or values, an eighth each on AI use and on failures or teamwork, and a few on opinions or
design. Many had several parts and some stated a length. This is one hiring system, not a full survey.

## Evidence

Live, 18 requests (20 questions) based on those forms, 13 for an invented candidate and 5 with one real
profile:

- 2026-12-16, first version: 6 requests ended in a vague error. Fixed and partly rerun.
- 2026-12-17, rerun with stated gaps: 13 answered, 4 refused with a reason, 1 ended in a 502. The judge
  passed one untrue sentence, "a support assistant" for a "prototype support assistant".
- 2026-12-17, after the judge had to list each limiting word: 15 answered, 3 correctly refused, none in
  error. No untrue sentence was found in the invented answers. The slowest took 22 seconds.

A second independent review then found that the gap sentence could deny experience the user has. Those
fixes are covered by tests and **have not been run live**.

## Known limits

- Judge verdicts vary between runs, and the judge has passed an untrue sentence before.
- The alias list is short. A skill known only under a name the server cannot match could still be denied,
  so the user is asked to check every stated gap.
- Stated limits are read in English only.
- With an extension before 1.0.41 there is no line asking the user to check a stated gap, and a plain
  statement under 50 words is refused.
- "Why this company" answers match the user's general motivation to the job description. They do not
  contain a personal reason for that company.
- One question that needs the user's input stops the whole batch until it is skipped or supported.

Rollback: set `CITED_ANSWERS_ENABLED` to false and redeploy.
