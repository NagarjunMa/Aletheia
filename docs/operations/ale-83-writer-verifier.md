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
