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
   - Why this company, motivation: the user's own words, the job description, and one or two claims.
   - AI use, failures, teamwork: one real story from the claims.
3. The server checks that every sentence is cited, each quote and number is real, the length fits, and
   the safety, framing and excluded-claim rules pass.
4. One judge call rates every sentence against its source and says whether each part of the question is
   answered. Weak answers get one rewrite and one more judge call; the others are left alone.
5. A sentence that stays untrue and rests on one claim can be replaced by that claim word for word, and
   an untrue ending can be removed. The judge must pass that exact text before it is sent.
6. Approvals, motivation and goals are checked again before the answers are sent.

The user's motivation and goals are never evidence of work, and text that fails the injection, safety
or exclusion checks is not used.

## Length

An answer is as long as its question needs, up to 200 words. A lower limit stated in the question, such
as "(75–150 words)" or "Word limit: 100", is enforced. A character limit is turned into a safe word
limit. Extensions before 1.0.41 reject anything outside 50 to 150 words, so they keep that range, and a
question that asks for fewer words than that uses the existing workflow.

## What the user sees when a question cannot be answered

| Need                       | Message                                        |
| -------------------------- | ---------------------------------------------- |
| No claim shows it          | Add it to a project                            |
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

Live on 2026-12-16: 18 requests (20 questions) based on those forms, 13 for an invented candidate and 5
with one real profile, then the affected ones again after each round of fixes ($0.80 in total).

- With the latest result for each request, 12 were answered and 6 were refused with a specific reason.
  None ended in a 502; the first round had 6.
- The invented answers were read against their claims. The judge had passed two small changes, "the
  finance team" to "finance teams" and "wrote" to "write" and "maintained". The rules now name both,
  and the rerun kept the claims' wording.
- One question took 4 to 24 seconds.

The fixes made after the independent review are covered by tests and have not been run live.

## Known limits

- No single live run covers the final version. Judge verdicts vary between runs.
- A question about a tool the claims do not show, such as Snowflake, is refused even when related work
  exists.
- "Why this company" answers match the user's general motivation to the job description. They do not
  contain a personal reason for that company.
- One question that needs the user's input stops the whole batch until it is skipped or supported.

Rollback: set `CITED_ANSWERS_ENABLED` to false and redeploy.
