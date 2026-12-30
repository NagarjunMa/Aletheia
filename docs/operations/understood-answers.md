# Understood application answers

Risk: Critical — changes the prompts and the release decision for answers sent under the user's name.
Two server flags, both default off in code. Both are on in the Preview scope and, since 2026-12-30,
in production. The migration is applied to the development and production databases.

| Flag                           | Default | Needs                                                                 |
| ------------------------------ | ------- | --------------------------------------------------------------------- |
| `CAREER_UNDERSTANDING_ENABLED` | off     | `CLAIM_INGESTION_ENABLED`, `AUTO_CLAIMS_ENABLED`, the migration below |
| `UNDERSTOOD_ANSWERS_ENABLED`   | off     | `REVIEWED_DRAFTS_ENABLED`, extension 1.0.43 or later                  |
| `UNDERSTANDING_DAILY_LIMIT`    | 30      | Builds of a stored section per user per UTC day (1 to 200)            |

`UNDERSTOOD_ANSWERS_ENABLED` works without `CAREER_UNDERSTANDING_ENABLED`: answers are then written
from the original text alone.

## Why

Cited answers check claim wording word by word and release all answers or none. A request for three
questions could take 52 seconds and return nothing. Understood answers give the writer the full text of
the user's confirmed projects and résumé, check meaning with one judge call, remove an invented sentence
instead of refusing the batch, and list what the user should confirm before sending.

## Stored career sections (`CAREER_UNDERSTANDING_ENABLED`)

Migration `20261223120000_candidate_understanding.sql` adds `candidate_understanding` (one row per
confirmed project or verified résumé, owner-scoped by RLS, removed with its source),
`understanding_build_usage` and the definer function `reserve_understanding_build`.

1. `buildUnderstanding` (server action) reads one source, restates it as short first-person lines, drops
   any line with a number the source lacks, then a second call names every line the source does not
   support and those are dropped. A reply without the tool call, or cut off, is a failure. Only verified
   lines are stored, with the hash of the text they came from.
2. A stored section counts only while that hash matches the current text. An edit makes it "needs
   updating" in the banner; nothing stale is used.
3. A source is read automatically after its claims run, and after a résumé's claims are created. Existing
   users see the count and press **Update**. Each build takes two model calls and at most 50 seconds.
4. The dashboard banner (the claims banner, once every project has claims) shows `N of M sources ready to
use`, names the ones that need updating or could not be read, and survives a reload because the count
   comes from the server.

## Answers (`UNDERSTOOD_ANSWERS_ENABLED`)

Runs for a batch of one to five questions when the calling extension is 1.0.43 or later, the user has at
least one confirmed project or a verified résumé, the questions and job description pass the injection
scan, and every question allows at least 25 words. Every other case keeps the cited path unchanged.

What the model receives, all escaped and named as data: each stored section that is ready; the full
text of every confirmed project and the verified résumé (résumé first, up to 60,000 characters; a
source that does not fit is represented by its section and claims); approved claims; the user's saved
motivation and goals; the job description; the questions; today's date. When the user selected projects,
only those and the résumé are sent. A source, claim or line that trips the injection scan is left out.

1. One writer call answers every question. It may reword freely but may not invent an event, reason,
   feeling, ranking or result, stretch a total of years over particular skills, or upgrade the user's
   part in the work. A missing detail becomes a short bracket.
2. One judge call reads every answer against the same sources by meaning, not wording. Each unsupported
   sentence is marked `invented` or `inference`.
3. The server then decides each answer on its own:
   - an `invented` sentence found word for word is removed and the user is told why;
   - an `inference` stays and is listed under "Check before you submit";
   - a sentence with a number found nowhere in the sources, job description or question is removed;
   - the answer is **withheld** (replaced by a notice asking the user to write it) when an invented
     sentence cannot be located, an excluded claim appears, fewer than 25 words remain, the judge says it
     does not answer the question, or it fails the safety checks.
   - an answer that reads like a letter (a greeting, a sign-off or an invitation to talk) is **kept**
     with a check asking the user to edit it if the form expects a plain answer. That is form, not
     truth, and some questions ask for exactly such a message ("Start a conversation with the
     team"). The writer is told to write a letter only when the question asks for one.
4. An answer over its word limit gets one shorten call and a second judgement; if it is still too long,
   or no time is left, it is withheld.
   A withheld answer carries one fixed check telling the user to write it. A whole answer in square
   brackets is never sent as written: only the two fixed notices are.
5. Before release the sources, approved claims, exclusions and the user's own words are read again; if any was edited, unconfirmed or deleted during the
   request, nothing is sent.

At most four model calls, within the existing admission, deadline and credit rules. No answer is sent
without a verdict: a writer or judge reply that is missing, malformed or cut off returns a 502 with a
refund. A request whose answers are all withheld returns 422 `INSUFFICIENT_GROUNDING` with a refund.
A request with at least one released answer is charged the normal price.

The response adds `answers[].checks` (up to four strings of at most 200 characters). Extension 1.0.43
shows them under the answer; Copy answer copies only the answer.

Logs: `career_understanding.build` (counts, model, code) and `understood.answer.decision` per answer
(`release`, `release_with_checks` or `withheld`, removed and check counts, reason codes). No text.

## Measurement (2026-12-23, live, paid)

`scripts/understood-answers-eval.ts`, one real account's résumé and five confirmed projects (private
fixtures, never committed), two jobs with three questions each, three runs per writer. Every answer set
was judged by both judges. 54 requests, no failed call, total spend $4.39.

| Writer            | Answers | Invented (judges) | Over 200 words | Median time | Cost per request |
| ----------------- | ------- | ----------------- | -------------- | ----------- | ---------------- |
| claude-sonnet-5-6 | 18/18   | 0                 | 1              | 13.6 s      | $0.054           |
| claude-opus-5-6   | 18/18   | 2                 | 10             | 14.3 s      | $0.102           |
| claude-opus-5-5   | 18/18   | 1–5               | 10             | 22.6 s      | $0.123           |

| Judge             | Median time | Cost per request |
| ----------------- | ----------- | ---------------- |
| claude-sonnet-5-6 | 8.2 s       | $0.049           |
| claude-opus-5-6   | 5.9 s       | $0.087           |

Sections: `claude-sonnet-5-6` built each project in 4–5 s and the résumé in 12.5 s, verification 1–4 s,
no line dropped. `claude-haiku-5-5` took about twice as long.

### Hand check of all 54 answers against the sources

- Writer `claude-sonnet-5-6`: no invented sentence in 18 answers.
- Judges missed: a stated total of years stretched over particular skills (Sonnet judge caught 2 of 3,
  Opus judge 1 of 3); the present tense for a role that had ended (neither caught any of 4, because no
  date was given); a preference the user never stated was removed in some runs and only flagged in others.
- Judges over-flagged: honest limits ("runs on synthetic data"), and plain readings of the résumé.
- Every flagged sentence was found word for word in its answer, so removal works.

Prompt version `understood-answer-2` adds rules for these cases to the writer and the judge and passes
today's date to both. Version 2 has not been measured.

### Chosen models

| Constant              | Model               |
| --------------------- | ------------------- |
| `UNDERSTANDING_MODEL` | `claude-sonnet-5-6` |
| `ANSWER_WRITER_MODEL` | `claude-sonnet-5-6` |
| `ANSWER_JUDGE_MODEL`  | `claude-sonnet-5-6` |

Expected per request of three questions: about 22 seconds and about $0.10.

### Limits of the measurement

One account, two jobs, three runs. Two of the first job's questions and all of the second job's were
written for the test. Approved claims were not among the measured sources.

## Known gaps

- Prompt version `understood-answer-2` and the judge rules added after the hand check are not measured.
- The migration is applied to the development database (2026-12-24, version `20261223120000`) and
  to production (2026-12-30, recorded there as version `20261230171000`): two tables with row level
  security, five policies, and the build-limit function, which `anon` cannot run. The banner has not
  been seen in a browser.
- The route has run against a live model on the development preview only, by hand, with no
  measurement. No production request has been observed. The measurement used the script, not the route.
- A withheld answer inside a released request is still charged; only an all-withheld request is refunded.
- An independent review found three major defects, all fixed with tests: a bracketed answer could be
  sent unjudged, checks could be cut off, and an oversized section could not be saved. The fixes have
  not had a second review.
- Removals share one check line, so the judge's reason is shown only when one sentence was removed.
- The number rule accepts a version without its minor part but still removes "10k" for "10,000".
- A signed-in user can write their own stored section through the API; it is their own data.
- A user cannot read or correct a stored section. Sections are verified automatically.
- Résumé claims are still created by hand; the readiness count does include the résumé.
- Emails and LinkedIn notes keep the cited paths.
- No end-to-end browser test covers the checks list in the extension; unit tests do.

## Enablement checklist (production; each step needs the owner's go-ahead)

1. Merge to `development`, apply the migration to the development database, set both flags on the
   Preview scope, load a development build of the extension (see development-environment.md) and run real questions through the route.
2. Release to `main` with both flags off.
3. Apply the migration to production and record the version here.
4. Publish extension 1.0.44 and wait for store approval.
5. Set `CAREER_UNDERSTANDING_ENABLED=true`, redeploy, press Update on one account and read the stored rows.
6. Set `UNDERSTOOD_ANSWERS_ENABLED=true`, redeploy, run one request and read `understood.answer.decision`.
7. Watch for a week: withheld rate, 502 rate, median duration, cost per request.

State on 2026-12-30: steps 1 to 3 are done (production version `20261230171000`). Extension 1.0.46
is uploaded to the store and awaits approval. Both flags were set in production in one redeploy,
with `GENERATION_WORK_UNIT_LIMIT=200`, before the checks in steps 5 and 6 were run; those checks and
step 7 are still owed. Until the store serves 1.0.43 or later, store users stay on the earlier path.

## Rollback

Set either flag to false and redeploy. The stored sections can stay.
