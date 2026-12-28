# Finding which rule stopped a draft

Drafts, answers, questions and profile text are never logged. What is logged is the fixed name of
our own rule that fired. This page lists those names and where to find them, so a refusal can be
traced to its rule without reading any user text.

## How to trace a failed request

1. Find `generation.timing` for the request (`operationId` or `requestId`): status, category, path
   (`config.claimSelection`).
2. Read the decision event for that path, below. Its `reasonCodes` name the rule.
3. If the user was told to add evidence, also look for `reviewed_evidence.filtered` and
   `reviewed_path.skipped` in the same request window: approved evidence may have been left out, or
   the request may have taken an older path.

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

These three come from a module logger and carry no request id; match them to a request by time.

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

## Still sharing a code

Not changed here; each still hides several rules behind one code:

- The reviewed writer and verifier workflow: `claim_contradicted` (ownership, quantity, maturity,
  borrowed wording, attribution), `unverified_framing`, and immediate rejections that record only a
  check name.
- `CLAIM_COVERAGE` and `CLAIM_SUPPORT` on the older paths.
- The number rule (`number_removed`, `number_mismatch`) does not say which number.
- The hiring-status patterns report one code, `TARGET_CONTEXT_CONTRADICTED`.

User-facing messages are also unchanged: several different causes still show the same sentence.
