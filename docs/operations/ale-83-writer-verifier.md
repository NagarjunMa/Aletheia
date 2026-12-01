# ALE-83 bounded reviewed generation

Risk: Critical — this changes how reviewed claims are released and how model
attempts consume the existing abuse budget. The change applies to the reviewed
LinkedIn connection and application paths when both the existing reviewed
draft flag and the new server-only workflow flag are enabled.

## Contract

- Keep one request, daily reservation and logical credit debit. Grant each
  provider call against the same active lease, count it in the rolling attempt
  and output-work budgets, and disable transport retries. Exact extension
  operation replays that reach admission return HTTP 409 before reserving
  another slot or credits, even when evidence changes and the request switches
  to a fallback drafting path. The writer and batch verifier normally make one call each. Only a conclusive rejection can get one
  targeted repair and one fresh verification of the complete batch.
- Use the exact output after normalization and existing channel checks.
  Verify against the reviewed evidence snapshot used for writing, then
  refresh approvals before returning. Keep attribution, citations and review
  feedback internal. Preserve ordered answers and existing gap guidance.
- Flag-off requests use the prior policy. Apply the additive admission
  migration before enabling the workflow in an isolated Preview. Turning off
  `REVIEWED_WRITER_VERIFIER_ENABLED` restores the prior policy without a
  client change. Both this flag and `REVIEWED_DRAFTS_ENABLED` are required for
  the new path. Cold email and InMail continue to use their existing paths.
- Start with server deadlines of 24 seconds for LinkedIn and 100 seconds for
  application answers to leave room for compensation before the client
  times out. An individual provider call receives at most 45 seconds and
  also inherits the remaining request time. The hosted client latency
  measurement includes preflight, initial admission, billing and any
  compensation.

## Acceptance evidence

Run mocked checks for both channels on the two-call path, repair outcomes,
malformed verdicts, timeout, approval withdrawal and quota or lease denial.
Run the disposable PostgreSQL admission harness to verify account ownership,
per-step limits and that compensation cannot restore consumed work.

Hosted acceptance is separate. Replay Cal at both note limits with and without
hashtags and Overjet with the exact and rephrased question, a specific gap,
and batches of one, three and five questions. Record release and rejection,
selected and eligible evidence, faithful rejects, human-rated naturalness,
latency, token use, attempts, refunds, and cost per released draft against the
flag-off baseline. Keep evaluation counts for each category and batch size;
small samples do not establish production reliability.

Use the same commit, scenario list, Claude model and synthetic account setup
in flag-off and flag-on previews. Measure client-perceived p95 with a ceiling
of 25 seconds for LinkedIn and 105 seconds for application answers. Report
per-phase model timings and provider usage separately from the request total.
Include usage from failed drafts and repairs when totaling costs. For the
initial comparison, the mean provider cost per released draft must remain
within 3× the matched flag-off baseline. With no released baseline for a
case, report its absolute cost and keep rollout pending for that case.
Set the isolated provider workspace spending cap before dispatch.

Require zero unsupported releases in the labeled must-reject set, at most
two calls on normal requests and four on repaired requests, one logical
debit on success, and no partial release on a rejected batch. Have a reviewer
compare naturalness and grounding blind to flag state. Exercise explicit
skip, original input retention, stale result suppression, and the previous
policy after turning the flag off. Keep the flag off and ALE-83 and the parent
open until hosted evidence passes.

## November 29 verifier acceptance follow-up

The Cal trace reached the verifier tool input. Both provider calls returned HTTP 200. The deployed parser grouped malformed verdicts and an unexpected item count under that checkpoint. Overjet passed item ID validation and failed content proof with CLAIM_COVERAGE. Neither trace includes the verdict or the draft. The old logs cannot identify the offending field or phrase.

On the fix branch the batch verifier uses strict tool input, and the prompt supplies the sentence and clause boundaries that the server enforces. Server validation still checks the verdict shape, exact item IDs, verbatim coverage, source support and approval freshness. A malformed verdict records up to four schema issue codes and field paths. A coverage rejection names the failed rule. Correlate these events with the request and operation IDs.

To inspect the actual tool arguments locally, start the fixture under the debugger from this worktree:

```sh
npx vitest run --inspect-brk --no-file-parallelism modules/grounding/application/reviewed-generation-workflow.test.ts
```

Attach a Node debugger and set a breakpoint in the inner call function in reviewed-generation-workflow.ts immediately after the provider returns. Inspect phase, message.stop_reason and the input of the tool_use block in message.content. In verify-reviewed-paraphrase.ts inspect raw and the result of batchVerdictSchema.safeParse. For coverage, compare the writer body with the ordered verdict spans in readParaphraseVerdict. The fixtures use a mocked provider. They reproduce failure classes and cannot reconstruct historical Claude output.

Production acceptance still requires fresh Cal and Overjet drafts on a deployed fix. Leave the production workflow off until that test is authorized.

## December 1 verifier contract corrections

The risk remains Critical because the verifier determines which claims are
released and which requests can incur a continuation call. Work continues
on `fix/ale-83-verifier-contract` from merged main `8503cc3`.

| Finding              | Candidate-facing contract                                                                                                                                                                                                                                            | Local regression                                                                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ownership and action | Resolve each citation to its supporting assertion. Keep relevant negation, team ownership and maturity qualifications from the reviewed fact. Reject tested versus designed, contributed versus owned, and pilot versus production when the distinction is explicit. | Labeled faithful and contradictory pairs under permissive mocked verdicts.                                                                                                |
| Quantity fidelity    | Match the same metric, approximation, bound and rate period. Convert only fixed durations from milliseconds through hours with integer arithmetic.                                                                                                                   | Exact, approximate, converted and contradictory controls.                                                                                                                 |
| Writer gaps          | Verify the original question against eligible reviewed facts. A confirmed gap uses existing guidance. A supported gap can request one targeted repair and full re-verification. An inconclusive result uses the validation failure path.                             | Overjet impact recovery, a confirmed unrelated question, an inconclusive verdict, stable answer order and a fresh request after explicitly skipping the unsupported item. |
| Target passages      | Give the job description and recipient profile separate citation IDs. Check the full context for retractions about the cited role.                                                                                                                                   | Repeat a hiring sentence across the two sources, then add a closure, another role or a mismatched reference.                                                              |
| Recoverable coverage | Permit one verifier-only retry when every separated assertion can be anchored to current evidence or approved neutral framing. Refresh approvals before the retry. The unchanged draft still needs a complete verdict and fresh approvals before release.            | Successful retry, repeated formatting failure, unsupported or foreign citations, stale approvals, denied admission, deadline and exhausted repair.                        |

The two-call common path is unchanged. Formatting recovery can use a third
call. A targeted content repair can use calls three and four. Both paths keep
the existing shared deadline, admission budget and compensation behavior.
The deterministic tests exercise the server's checks with controlled
judgments. Live judge accuracy, naturalness, token cost and latency still
require the Cal and Overjet Preview comparison. The production flag stays off.

The first independent review reproduced scope and attribution gaps beyond the
initial fixtures. New regressions bind actor and negation to the action and
month, retain the counted entity and rate period, and distinguish pilot or
proof-of-concept results from production. Confirmed gaps preserve their
original positions even when another item has a formatting error. Conflicting
gap verdicts fail closed. Reserved target citation markers are blocked before
any draft reaches the verifier or the client.

Return-review regressions cover an explicitly negated second clause, team
attribution, assistance versus individual work, the position of a date,
compound counted entities, reporting frequency, measurement direction and
unqualified pilot measurements. A schema-valid confirmed gap keeps its
original item number even when the verdict omits a span for another draft.
The server still releases the batch only when every draft is fully verified.

The third independent review reproduced three remaining variants on the
previous snapshot. The subsequent regression run covers both forms of a
named opening, a change to the qualifier of a counted noun, and a denial
with a shared subject. Those corrections have local red/green evidence.
An independent recheck of that final delta remains pending after the
engineering loop's three review rounds. Hosted acceptance remains open.

The December 1 follow-up reproduced five failures in the complete workflow
using a mock judge that labeled every claim supported. The server now ties
the advertised role to the hiring statement, retains the counted noun in a
coordinated sentence, and applies a denial to the actor who made it. A
different actor's denial can coexist with an explicitly supported action.
Four unsupported drafts fail after the bounded repair path. The faithful
draft passes on the first verification with a fresh approval check.

The next independent review found ordinary variants of the same failures.
The added workflow fixtures cover “looking for” and named open positions, the
named employer, remote annotations and job-title headings, counted work with
trailing qualifications, denials in both directions, and the same month in
different years. In a batch with a fully anchored formatting issue and a
supported writer gap, the workflow repairs only the gap and obtains a fresh
verdict for every item within four calls. Both approvals are checked before
release.

The closing corrections use the verifier's citation ID to distinguish a
job posting from a recipient's current title. They preserve ordinary
employer headings and location annotations and compare a counted noun
independently of a trailing phrase. Regressions also cover negation with
adverbs and auxiliary verbs.

The final review found that a job heading could shadow a later explicit
company field. The explicit field now takes precedence regardless of line
order. Both the faithful employer and misleading header cases have local
regressions. Independent review of this last correction remains open.

The inherited cross-spawn advisory is tracked separately. Hosted Cal and
Overjet acceptance remains open. Keep the workflow disabled in production.
