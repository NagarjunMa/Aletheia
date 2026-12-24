# Understood application answers

Risk: Critical — changes the prompts and the release decision for answers sent under the user's name.
Server flags `CAREER_UNDERSTANDING_ENABLED` and `UNDERSTOOD_ANSWERS_ENABLED`, both default off.
This document is completed as the phases land; the measurement below chose the models.

## Why

Cited answers check claim wording word by word and release all answers or none. A request for three
questions could take 52 seconds and return nothing. Understood answers give the writer the full text of
the user's confirmed projects and résumé, check meaning with one judge call, remove an invented sentence
instead of refusing the batch, and list what the user should confirm before sending.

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

## Rollback

Set either flag to false and redeploy. The stored sections can stay.
