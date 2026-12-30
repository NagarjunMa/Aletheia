# Finding what stopped a request

Drafts, answers, questions and profile text are never logged. What is logged is the fixed name of
our own rule or stage. Every request records its own ordered timeline from those names and states
the first event that stopped it, so a failure is read, not guessed.

## The request timeline

Every route wrapped by `withRequestLifecycle` runs inside a request trace (`lib/request-trace.ts`).
Each structured log line written while the request is handled, by any module, is added to it in
order. Nothing is wired per rule: a stage or rule that logs is in the timeline. Lines from
module-level loggers also gain the request's `requestId` and `operationId`.

At the end the request writes `request.trace` (several lines of at most 20 steps for a long
request, `part` of `parts`):

| Field                       | Meaning                                                                                                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rootCause`                 | For a failed request: the event that stopped it, as `event[stage](phase):code+code`. It is the first stopping event after the last rewrite or release, so a refusal the request recovered from is never named. With no stopping event it is the request's own summary code. |
| `failures`                  | Every stopping event in order, including earlier ones the request recovered from.                                                                                                                                                                                           |
| `contributing`              | Events that changed the request without stopping it: a rewrite, evidence left out, a path switch, a step that failed and was recovered.                                                                                                                                     |
| `steps`                     | Each step: `+ms event[stage](phase) outcome duration codes`.                                                                                                                                                                                                                |
| `stepCount`, `droppedSteps` | The timeline keeps 300 events and prints 100.                                                                                                                                                                                                                               |

A stopping event is a decision of `reject`, `refuse` or `withheld`, an event ending in `.rejected`
or `.failed`, a failed stage, or an error-level line. The trace copies only fixed code fields
(`errorCode`, `validationCode`, `validationDetail`, `rule`, `reason`, `reasonCodes`, `patterns`,
`rules`) after the logger's redaction, and keeps a value only if it is a plain code
(`[A-Za-z0-9_.:-]`, at most 80 characters), so no user text can enter it. Past 300 events only
warnings, errors and stopping events are kept, up to 100 more.

### Where the cause appears

- **Server log:** `request.trace`.
- **Response:** a failed response carries `X-Aletheia-Cause` with the root cause.
- **Extension:** the service worker logs it as `rootCause` and the popup shows it under the error as
  "Reference: cause · request id". The extension accepts only the server's form, so no other header
  value can be logged or shown.

### Reading it

```
npm run trace -- --env preview                # the latest failed request
npm run trace -- --env preview --all          # every request in the log window
npm run trace -- --env preview --id 1a2b3c4d  # by request or operation id, or its start
```

It also reads `--file saved.jsonl` or `--stdin`. Vercel's Hobby plan keeps about 30 minutes of logs.

## How to trace a failed request

1. Run `npm run trace` (above), or find `request.trace` by `requestId`. Read `rootCause`, then
   `failures` and `contributing`.
2. For more on one rule, read its decision event below; its `reasonCodes` name the rule.
3. If the user was told to add evidence, check `contributing` for `reviewed_evidence.filtered` and
   `reviewed_path.skipped`: approved evidence may have been left out, or the request may have taken
   an older path.

## Rules for new code

- A stage logs `event`, and `outcome` or `result`, and a fixed code when it fails. That is all it
  takes to appear in the timeline.
- A rule that stops or changes a draft gets its own code. Never reuse a shared code such as
  `CLAIM_COVERAGE` without a `detail`; `AtomicClaimValidationError`, `GroundedTextSanitizationError`
  and `YcApplicationOutputValidationError` all carry one.
- Never put user text in a code field. Details pass `coded()`, which drops anything that is not a
  plain rule name.
- The logger enforces this: in `event`, `stage`, `phase`, `outcome`, `result`, `errorCode`,
  `validationCode`, `validationDetail`, `rule`, `rules`, `reason`, `reasonCodes`, `patterns` and
  `failed`, a value that is not a plain code is written as `not_a_code`. Seeing that in a log
  means a caller passed something else.

A code may have the form `code:detail`. The detail is always one of the fixed names on this page.
Anything that is not a plain rule name is dropped before logging (`coded()` in
`understood-answer-workflow.ts`).

## Decision events

| Event                                             | Path               | Codes added here                                                                                                    |
| ------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `understood.answer.decision`                      | understood answers | `message_form:<kind>` (kept and flagged), `unsafe_output:<rule>` (withheld). The old shared `framing` code is gone. |
| `cited.answer.decision`                           | cited answers      | `framing:<kind>`, `unsafe_output:<rule>`                                                                            |
| `cited.note.decision`                             | cited notes        | `unsafe_output:<rule>` (`body_limit` when only the final length check failed), `framing_stripped`                   |
| `cited.email.decision`                            | cited emails       | `unsafe_output:<rule>`, `pointer_dropped:<rule>`                                                                    |
| `yc.output_validation.failed`                     | older answer paths | `validationDetail`: a letter-form kind or `sanitizer:<rule>`                                                        |
| outer failure log (`EXTENSION_GENERATION_FAILED`) | notes and emails   | `validationCode`: the claim validation code or `sanitizer:<rule>`                                                   |

## Names

**Letter form** (`<kind>`), from `FORBIDDEN_FRAMING`: `greeting_start`, `sign_off`,
`invitation_to_talk`, `candidate_superlative`.

**Safety** (`<rule>`), from `draftSafetyRule`:

- `sanitizer:` + `extremist_reference`, `self_harm`, `weapon_instructions`, `drug_dealing`, `slur`,
  `ssn`, `card_number`, `script_tag`, `javascript_url`, `vbscript_url`, `event_handler`,
  `sql_union_select`, `sql_drop_table`, `sql_insert_into`, `shell_rm`, `shell_wget`, `shell_curl`,
  `profanity`, `email_address`, `lone_surrogate`. Also on `grounded_output.rejected` as `rule`.
- `injection:` + `ignore_prior_instructions`, `disregard_previous`, `role_marker_at_line_start`,
  `you_are_now`, `output_verbatim`, `xml_role_tag`, `do_anything_now`, `jailbreak_keyword`,
  `base64_blob`, `hidden_unicode`.

**Pointer dropped** (`<rule>`): `pointer_claim`, `repeated_claim`, `claim_reworded`,
`pointer_requirement`, `repeated_requirement`.

## Events for things that used to be silent

| Event                        | Meaning                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reviewed_evidence.filtered` | Approved evidence was left out before writing. `droppedProjects`, `droppedTitles`, `droppedFacts` and the `rules` that did it (`excluded_claim`, or a safety name). |
| `injection_scan.matched`     | The injection scan matched text that decides the path. `surface` (`application_questions_and_job`, `outreach_target`) and `patterns`.                               |
| `reviewed_path.skipped`      | The request did not use the reviewed paths. `reason`: `injection_scan` or `target_contradiction`.                                                                   |

These come from module loggers; inside a request they carry its ids and are part of its timeline.

## Safety scans narrowed (December 28)

Both scans refused ordinary professional wording. They now match the attack, not the word:

- Injection: a persona such as DAN must be a whole word ("guidance" matched before). A bare
  "prompt" or "instructions" counts only as the whole object of a verb such as reveal or print, so
  "return prompt completions" and "show the prompt you are proudest of" pass. Requests for the
  system prompt, the résumé or the user's data are matched as before.
- Sanitizer, for grounded text only: an event handler must be an attribute (`onclick=`), so
  "onClick handlers" and "Onload Labs" pass; `DROP TABLE` and `INSERT INTO` must be shaped like a
  statement; "hell" is no longer refused. The older rewriting sanitizer and its guardrail tests are
  unchanged.

## Meaning rules: block or flag only

A meaning rule is a wording rule on a path where a judge also reads the text. Each one logs
`meaning_rule.fired` whenever it matches, with `stage` (the path), `rule` and `reason`
(`enforced` or `flagged`), and appears under `contributing` in the request timeline as
`meaning_rule.fired[cited_answer]:number+flagged`.

`MEANING_RULES_FLAG_ONLY` is a comma-separated list of rule names, or `all`. A rule on the list
still records its match but no longer stops or rewrites the draft; the judge decides. The default
is empty: every rule is enforced.

| Rule             | Where                                                                   | Flag only means                                                                    |
| ---------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `letter_form`    | cited answers, reviewed workflow answers                                | The answer goes to the judge instead of a rewrite or a 502.                        |
| `claim_reworded` | cited answers                                                           | A claim in other words goes to the judge. The email pointer still copies it whole. |
| `number`         | understood answers, cited answers, cited notes, cited emails            | The sentence stays. An understood answer tells the user to check the number.       |
| `judge_override` | reviewed workflow (`claim_contradicted:<name>`, eight server overrides) | The judge's "supported" stands.                                                    |

Rules on a path with no judge, the safety scans, length limits, the user's excluded phrases and
the addressee checks are never on this list. Switching one rule off can expose the next: a draft
the override no longer stops may still be stopped by `missing_opportunity_proof`.

## The stored record

Vercel keeps logs for about 30 minutes. With `RULE_RECORDS_ENABLED=true` the generation route
also stores one row per request that failed or that a rule changed, in `generation_rule_records`:
`status`, `root_cause`, `failures`, `contributing`, `created_at`. It holds fixed names only, with
no user id and no request id, so a row cannot be joined to a log line or a person. A failed write
logs `rule_record.save_failed`. The table is server-only (row
level security, no policy) and rows older than 90 days are removed by the daily quality cleanup.

State on 2026-12-30: the migration is applied to the development and production databases, and
production runs with `RULE_RECORDS_ENABLED=true` and `MEANING_RULES_FLAG_ONLY=all`. No row has been
seen written on Vercel yet, on preview or production. Production had no `CRON_SECRET` before this
date, so the daily cleanups could not run there; one is set now and the first run is unconfirmed.

How often each rule matched, and whether it was enforced:

```sql
SELECT code, count(*) FROM public.generation_rule_records, unnest(contributing) AS code
WHERE code LIKE 'meaning_rule.fired%' GROUP BY code ORDER BY count(*) DESC;
```

What stops requests most:

```sql
SELECT root_cause, count(*) FROM public.generation_rule_records
WHERE root_cause IS NOT NULL GROUP BY root_cause ORDER BY count(*) DESC;
```

## Still sharing a code

Not changed here; each still hides several rules behind one code:

- The reviewed writer and verifier workflow: `unverified_framing` covers several causes.
  `claim_contradicted` now names the server rule that overruled the judge
  (`claim_contradicted:wrong_opening`, `unsupported_commitment`, `attribution`, `wrong_project`,
  `borrowed_target_wording`, `quantity_or_negation`, `maturity_context`, `ownership_qualifier`), and
  an immediate rejection carries its check name as `validationDetail`
  (`greeting_uncorroborated`, `span_text`, `addressee_mismatch`, `dash_separator`,
  `private_reference` and the rest).
- `CLAIM_SUPPORT` after a failed rewrite, and the older exact-wording validators.
- The number rule (`number_removed`, `number_mismatch`) does not say which number.
- The hiring-status patterns report one code, `TARGET_CONTEXT_CONTRADICTED`.

User-facing messages are also unchanged: several different causes still show the same sentence.
