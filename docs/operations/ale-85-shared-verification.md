# ALE-85 shared verification

Risk: Critical — a mistaken approval can misstate candidate experience, and retries consume paid provider capacity.

## Contract and design

Start from b8e9553. Extend the backend-owned reviewed generation workflow. The writer may connect transferable work to an opportunity. A job requirement cannot prove candidate experience. Require separate verified assertions for each side of a comparison. If otherwise valid proof mixes sources, ask the verifier to map the same draft again within the existing budget. Require a fresh check of every factual assertion. A malformed or incomplete proof cannot authorize release. Never drop a qualification to fit a limit.

Keep source selection, safety screening, exclusion checks, actor and project checks, final approval refresh and metering in their existing owners. Preserve legacy clients, flag-off paths and Message Focus. No new service, database or deployment. Do not log prompts, drafts, citations or identities.

## Evaluations

- Reproduce the four ALE-84 rejection patterns and the 204/200 boundary first. Check the exact normalized text, not just the HTTP status. Reject invented credentials, unknown references, false attribution and uncorrected output.
- For applications verify order, 50–150 words, 3,000 characters and targeted repair followed by full-batch verification. Never release a partial batch.
- Exercise cold email and InMail with both initial and follow-up modes. Check subject, trusted signature, final word limits, source separation, flag-off behavior and private metadata.
- Require one logical charge, at most four admitted calls, one correction, approval refresh and compensation on failure. A retry that accepts a prior rejected proof or silently switches to a legacy path fails.
- Keep live, hosted and fixture evidence separate. See ALE-85 for the acceptance and rollout matrix. No enabling flags before reviewed acceptance.

## Implementation and rollback

- The generation route selects the shared path in `extension-generate.service.ts` when reviewed evidence is present and Message Focus is off. LinkedIn and applications retain the two reviewed flags. Email and InMail additionally require `REVIEWED_EMAIL_VERIFIER_ENABLED=true`. Disable that third flag to restore their reviewed exact-wording path. Disable `REVIEWED_WRITER_VERIFIER_ENABLED` to restore the previous reviewed policy across channels.
- `reviewed-generation-workflow.ts` controls writer, verifier, targeted correction and re-verification. The local follow-up uses reviewed-writer-verifier-10. Subjects are limited to the server's neutral introduction and follow-up labels. The server appends the trusted cold-email signature only. The original channel word limit includes that signature. Conversation informs tone and relevance and cannot prove experience.
- `verify-reviewed-paraphrase.ts` validates each normalized body. The workflow fits a LinkedIn note to its limit on the server before it calls this verifier (see "Fit before verification in workflow version 10"). Other channel limit failures skip the judge. Only one writer correction is available. Mixed citations alone request a corrected proof. Conflicting actors can require clearer wording. No ambiguous proof is accepted. The complete ordered batch must pass again after any change. Approval refresh checks the final presented content. Continue to reject unknown sources, ineligible evidence, unverified greetings and unsupported claims.
- Test with the workflow and HTTP route suites plus the existing ordered Overjet service cases. Record live Cal and device-provisioning results for both limits separately. Include negative and abstention cases in their own cohorts. For the wider gate, pre-register the labeled answerable set before running it. Require at least 95% usable drafts, zero unsupported releases in the negative suite, no double charges, and per-channel latency, cost and rejection breakdowns against a matched flag-off run. Keep real user text out of test receipts.

## Local evidence on 2026-12-07

- Round one of independent review reproduced three issues. ALE85-R1 used unrelated real citations for invented experience and an interview promise. The shared verifier now checks candidate assertions for phrases borrowed solely from target context and requires recipient support for direct commitments. This check supplements the semantic judge. It cannot prove every paraphrase or infer individual technologies from related work.
- ALE85-R2 exposed unequal treatment of mixed evidence. Both scopes now validate all references and span coverage before requesting clarification. Unknown sources and fabricated excerpts stop the workflow. ALE85-R3 exposed contact text in model prose. Check the writer body under general safety rules before inspecting the signed email.
- The workflow and route tests reproduced the failures before corrections. The repository suite passed 3,793 tests and the guardrail suite passed 15. Policy, TypeScript and lint passed with three unrelated lint warnings. The high-severity audit passed with ten moderate advisories. A normal Next.js build is still required. Local free space prevented an independent install, and Turbopack cannot resolve dependencies linked outside the worktree.
- Keep the change disabled for release pending hosted evidence, human review and CI. Use existing admission and refund telemetry to compare charges and attempts. No live or production results are implied by scripted tests.

## Live model sample on 2026-12-07

After round two, a shared noun no longer exempts an unsupported modifier and the recipient commitment check runs regardless of the judge's scope label. The second reviewer confirmed the original mixed-proof and contact-data fixes. Four synthetic requests used Claude Sonnet 4.6 with the local HTTP route, the same three reviewed facts, no SDK retries and mocked account, admission and billing dependencies. This sample predates the post-sentence and optional greeting changes below.

| Scenario   | HTTP | Released characters | Calls | Input / output tokens | Elapsed ms |
| ---------- | ---- | ------------------- | ----- | --------------------- | ---------- |
| Cal 200    | 200  | 195                 | 2     | 4101 / 315            | 7499       |
| Cal 300    | 502  | None                | 2     | 4145 / 488            | 6828       |
| Device 200 | 502  | None                | 3     | 5853 / 446            | 7358       |
| Device 300 | 200  | 230                 | 2     | 3973 / 362            | 5180       |

First-pass and final release were both 2 of 4. Both released notes used the expected project and returned the actual final character count. Both failures released the mocked daily slot once. Across four requests the median was 7,093 ms and nearest-rank p95 was 7,499 ms. These four observations do not establish a production rate, billing behavior or the 95% quality target.

- Cal 300 cited a known target with a non-verbatim excerpt. The proof also contained an unsupported candidate span. The backend rejected it. The verifier can now select a numbered sentence from up to four exact post passages. The server resolves the number and applies all normal proof checks. Other sources still require exact quotations. Invalid references remain terminal.
- Device 200 used the rewrite to move from 205 to 196 characters. The proof then mixed candidate and job references. When removing an approved optional greeting alone brings a note within its limit, the server now does so before verification, keeping the rewrite available. The rejected text was not retained, so this is a tested mitigation for that failure pattern. No claim is made that the exact note would pass.
- Retest all four cases on the final build before rollout. Compare to the measured baseline, including paid failures. A new model run, hosted checks, billing evidence and human assessment remain pending.

## Correction record and release decision

The third fresh-context review reproduced the fixes for ALE85-R2 and ALE85-R3, the indexed citation and the 205-character framing case. It also found remaining ALE85-R1 variants. A single technology name or reordered acronym could transfer from the employer to the applicant. Contractions and extra spaces could bypass the recipient check. The final local changes compare named terms against cited candidate statements and normalize recipient wording before the commitment check. New tests cover both email channels and a faithful paraphrase with a capitalized opening word. The lexical checks remain conservative and incomplete. They supplement the semantic evidence check.

The final local suite passed 3,817 tests in 159 files, 15 guardrails, policy, type checking, formatting and lint. The latest R1 correction still needs independent confirmation. Keep the feature gated. A passing build, final live replay, the full cross-channel baseline, hosted billing, rollback and human quality checks remain required.

The sample used 18,072 input and 1,611 output tokens across nine calls. Using [Anthropic's standard Sonnet 4.6 pricing](https://platform.claude.com/docs/en/about-claude/pricing), the estimate is $0.0784 total and $0.0392 per released draft including both failures. Actual invoices and customer credits were not measured.

## December 9 · Conversational wording for user review

The shared path can release a verified standalone thank-you or outreach invitation in its original wording. Familiar conversational forms pass on the normal writer and judge calls. Unrecognized standalone framing can consume the existing correction. A replacement must pass the complete verification and approval refresh before release. The legacy exact-wording path remains available through the existing flags.

For initial user testing, use the existing Accept/Reject controls and reported reasons to understand whether users find released drafts useful. Evaluate requests that failed before display separately. The absence of feedback from those requests provides no evidence of user preference.

Fresh independent review found a premature email closing rejection. The corrected email and InMail cases reached the existing repair, and re-review passed on the final code with 309 focused tests. Node 24 passed 3,828 web tests and 15 guardrails. This verification used local fixtures and mocked providers.

## December 9 · Four-case live Claude replay on prompt version 5

Used the same three synthetic reviewed facts and the local generation HTTP route with live Claude Sonnet 4.6. Authentication, admission, and billing used test doubles. Each row represents one user request with no manual retry.

| Case       | HTTP | Result                                                                                                                                                                                                          | Provider calls | Input / output tokens |
| ---------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | --------------------- |
| Cal 200    | 200  | 192 characters after correction from 236. Correct project. The note retained policy checks and human approval but omitted the source’s prototype and simulated-test context. Human quality review remains open. | 3              | 6,319 / 369           |
| Cal 300    | 502  | Initial draft was 281 characters. Its replacement was 321 and failed the 300-character limit.                                                                                                                   | 3              | 6,396 / 551           |
| Device 200 | 502  | Corrected draft fit at 157 characters. Its attribution proof failed.                                                                                                                                            | 4              | 8,342 / 489           |
| Device 300 | 200  | 229 characters on the first attempt. The note used the reviewed BIOS setup work and the device-provisioning opening.                                                                                            | 2              | 4,144 / 278           |

Two of four requests returned drafts and one passed on the first attempt. Both successful responses returned the actual character count and refreshed the expected reviewed evidence. Each failed request released the simulated daily slot once. Neither terminal failure was a neutral-phrase rejection. The four-of-four LinkedIn acceptance criterion remains unmet. Production billing and user preference were outside this exercise.

### Diagnosing a rewrite

Filter backend logs by the request ID. Use the operation ID to group HTTP retries while keeping their request IDs separate. Read the events in order.

| Event                        | What it records                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reviewed.workflow.step`     | A completed provider call, its ordinal, phase, duration and usage.                                                                                                                                                                                                                                                                                         |
| `reviewed.workflow.decision` | The server’s action on the returned verdict. Version 1 records `ordinal` and `phase` of the last provider call, `result` (rewrite, reverify the same text, reject, or release), and `reasonCodes`. A release follows the final approval refresh. For a channel limit it also records the one-based item position, actual count, minimum, maximum and unit. |
| `generation.timing`          | The HTTP result, terminal stage and available reviewed-check details. Provider, schema or approval-refresh errors can end a request before a verdict decision.                                                                                                                                                                                             |

A rewrite records a request for a correction. The subsequent provider step confirms whether that call completed. The decision record contains server-defined codes and numeric measurements. Keep draft text, prompts, reference IDs and excerpts private.

- `mixed_candidate_target_refs` means one passage cited both reviewed candidate evidence and target context.
- `candidate_actor_in_target` means a passage attributed to the target identified the candidate as its actor.
- `inherited_actor_scope_conflict` means a passage continued an earlier subject but its assigned scope changed.

In the December 9 Device 200 receipt, the first verdict contained one candidate passage and one neutral passage. Only mixed candidate and target references could have triggered the recorded attribution rejection. The receipt for the second verdict and the first Cal 300 rewrite omitted the detail needed to recover their exact reasons.

### Reviewed LinkedIn editing in workflow version 7

> Superseded for LinkedIn notes by workflow version 10 below. The first note is no longer verified while overlong, and the continuity check described here was removed.

The route passes the same authorized reviewed fact pool to the writer and verifier. A user-selected story restricts that pool. The collector rejects an oversized pool and preserves exclusions. Inspect the synthetic Cal route fixture to trace admitted evidence through the writer prompt, verifier sources and released draft.

1. Assess the prepared first note against the sources. For a nonempty overlong note, assess the factual spans, relevance and readability before requesting edits. Words such as technical terms, greetings and short invitations are valid when a recipient can follow the introduction.
2. If length alone fails, supply the exact prior draft, measured reduction and verified candidate contribution. Remove optional thoughts or rephrase complete thoughts while preserving meaning. If the original also fails factual, relevance or readability checks, send those findings in the same correction.
3. Enforce the selected limit on the replacement. Verify the exact visible wording, its readability and its sources. On a length-only edit, compare the full original note to the replacement, require a separate preserved-meaning verdict and check that the primary contribution still has its original evidence. A later missing-evidence verdict cannot erase the earlier positive proof. Refresh approvals before release. An unresolved failure ends the request. Each continuation uses admission and the original deadline.

A first-pass release uses two provider calls. An assessed overlong note that succeeds on correction uses four, one more than the previous length-first path. An overlong replacement fails before another judge call. Logs contain decision codes such as `channel_limit`, `unclear_wording` and `changed_contribution`, plus bounded counts. Drafts and sources stay out of those events. Local tests use mock provider verdicts. Live judgment quality, latency and cost on version 7 remain unmeasured.

### December 10 · Claim-level grounding in workflow version 8

The production v7 replay released zero of four notes. Cal at both limits stopped at project attribution. Device provisioning at 200 stopped at neutral span coverage. Device provisioning at 300 requested a rewrite for mixed citations and timed out during reverification.

The v8 change applies to the shared reviewed workflow. Multiple independently supported project contributions can share a paragraph. An explicit reference to the same project retains the original project identity. The verifier classifies social language by meaning and identifies any named addressee. Candidate experience, an employer requirement, and a past interview each need their own support even when phrased as a courtesy. Email still requires an invitation. The writer uses the existing style lexicon as drafting guidance.

When mixed references are the sole defect, the server asks for a corrected mapping of the identical body. An independent adverse factual or relevance verdict prevents that retry from clearing the failure. Final approval refresh, source ownership, channel limits and the four-call ceiling still apply. The provider deadline is unchanged.

The local tests use synthetic evidence and mock provider responses. For hosted acceptance, rerun Cal and device provisioning at both caps on the v8 deployment. Record the actual workflow version, disposition, call count and billed result for each request, then inspect the released wording for factual fidelity and readability. Keep this issue In Progress until the hosted criteria pass.

Local verification on December 10 passed all 3,862 tests, including regressions for split social text, conditional invitations, name corroboration from plain profile headings, cross-project pronouns and adverse findings on a citation retry. All 15 guardrail tests, type checking, lint and policy checks passed. Lint retains three existing warnings. The audit met the repository's high-severity threshold and reported ten moderate findings. Three independent reviews reproduced and checked the successive corrections. The last correction to conditional courtesy detection has local cold email and InMail regressions. Hosted v8 acceptance is pending.

### December 10 · Recovery classification in workflow version 9

The first production run of v8 (build 103771c, both reviewed flags on) released 0 of 4 notes. Chrome at both limits stopped at `span_neutral` after `item_ids`. The API Cal 200 case returned a bare `content_proof`. The API Cal 300 case failed length and attribution, was rewritten, then lost its opportunity sentence. Version 9 classifies each failure by who can fix it and spends a provider call only on a draft or mapping defect.

| Failure kind                                                | Action                                 | Change                                                                                                                                                                                         |
| ----------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Draft defect (unsupported claim, wrong recipient)           | Rewrite                                | Unchanged. The repair prompt for a LinkedIn note with an opportunity now also requires one separate sentence with a supported opportunity detail, on both the attribution and length branches. |
| Verifier mapping defect (mixed references, inexact excerpt) | Re-map the same draft once             | An excerpt that is not in its source after folding is treated like mixed references when nothing else failed.                                                                                  |
| Optional framing the server can fix (greeting)              | Fix before verification, no model call | A leading `Hi/Hello/Hey/Dear <Name>` whose name the profile does not corroborate is removed.                                                                                                   |

Details:

- **Greeting.** Chrome sends raw `main.innerText`, so the name is a nearby line, not line one. A valid first-name hint is corroborated by line one (original rule) or by a name-shaped line (up to five words: capitalized names or initials, with lowercase particles such as "de" or "van") among the first five. The extension also drops the `(N)` notification count from `document.title` before deriving the name (extension 1.0.39; the popup repeats the strip for profiles cached earlier). Generic greetings such as "Hi there," are left for the verifier. The uncorroborated-greeting check in the verifier stays as a backstop for email and direct callers.
- **Excerpts.** Matching folds only Unicode compatibility forms (per grapheme, so decomposed accents match), curly quotes and whitespace runs, then resolves to the exact source passage, so stored references and later checks use the original text. Digits, letters, case and dashes are exact. An unknown source ID is still terminal. The single-draft verifier is unchanged. A second unlocated excerpt after the one re-map rejects the request.
- **Budget.** Four provider calls and one rewrite remain the ceiling. A re-map shares the existing correction slot.
- **Diagnostics.** See the ALE-85 recovery table in `ale-81-reviewed-draft-diagnostics.md`. The next run should show no `greeting_uncorroborated` for Chrome input, and any failure should name its exact check. `generation.timing` carries `recipientCorroboration`. The decision log can include `excerpt_unlocated` in `reasonCodes`.

Local verification used synthetic fixtures and mocked providers only. Hosted acceptance (Chrome and API, Cal and device provisioning at both limits, on a deployment of this version) is pending. Keep ALE-85 In Progress.

## Addressee labels (2026-12-11)

Production Chrome Cal 200/300 on `1b999a6` failed at `addressee_mismatch` with the recipient corroborated (`recipientCorroboration: ok`), two provider calls and no rewrite. The verifier's `addressee` is a label, not proof. `socialAddresseeConflict` now decides in order: a capitalized name in an addressed position must belong to the recipient or sender; a null label is accepted; any label without a corroborated recipient is rejected; a label naming anyone outside the recipient is rejected; a written label exactly matching the recipient's first or full name is accepted (previous behavior); any other recipient-only or pronoun label is accepted only when the span writes no unknown capitalized word (sentence-initial words must be known openers). Every capitalized stranger name the previous check rejected is still rejected. Accepted known gaps: lowercase or all-caps names under a pronoun label, null-label spans that name a third person in a non-addressed position (previously released too), and stranger names identical to whitelisted openers. Unknown capitalized words such as places or companies under a non-exact label still fail safe. Production acceptance pending.

## December 11 · Fit before verification in workflow version 10

Production build `65453c0` returned 502 or 429 for Chrome Cal 200 and 300. The writer overshot the limit (446/300 and 276/200), the verifier spent about six seconds on the overlong note, the single rewrite still overshot, and one request died on the 10-minute burst limit while admitting its third call. Models count characters poorly (tokens average about four characters) but follow word and sentence counts. These changes are local only; hosted acceptance is pending.

**Word budget.** The LinkedIn writer instruction states "Write at most N words in total, including any greeting and invitation", with N from `LINKEDIN_NOTE_WORD_BUDGET` (26 for 200 characters, 40 for 300) and the character cap as a server-enforced backstop. Email, InMail and application prompts are unchanged.

**Fit before the verifier.** After the writer, the server measures the displayed note. One length-only repair call runs before verification when it is over. It carries the measured excess, "Remove at least k words; the result must be at most N words" (k is the excess divided by `AVG_CHARS_PER_WORD`, 6, rounded up, at least 1) and the keep-the-opportunity-sentence rule. The call order is writer, length repair, verifier, with one call left. A note that still does not fit, or an evidence gap returned in answer to the length repair, throws `ReviewedNoteLimitError` and the verifier is never called. A factual rewrite that does not fit throws the same error before its reverify call.

**Ceiling.** The four-call ceiling and the single rewrite are unchanged. After a length repair only one call remains, so a factual rewrite could not be verified. The workflow rejects it without paying for it (`CLAIM_SUPPORT`, a 502). An overlong draft that also carries a false claim is therefore rejected rather than corrected in one pass.

**Removed.** Because notes never reach the verifier overlong, the verifier's overlength assessment and the length-only continuity check (`previousVerifiedNote`, `preserveContribution`, `changedContribution`) were deleted with their prompt text, schema and tests. The shortened note is judged against the reviewed sources alone, with no comparison to the earlier wording.

**Actionable failure.** `ReviewedNoteLimitError` maps to 422 `INSUFFICIENT_GROUNDING` with `linkedinGuidance.reason = "note_limit"` and the active `connectionNoteLimit`, with the same quota and credit compensation as the other 422 paths. The extension already renders this guidance. Other validation failures stay 502 `PARSE_FAILED`.

**Burst limit.** Migration `20261211175448_continuation_skips_short_window.sql` replaces `admit_generation_continuation` so a continuation is no longer denied on the 10-minute burst limit. The first admission still enforces it, continuations still count toward it, and the 24-hour work budget still applies. **Not applied to production.** It needs explicit authorization. Rollback is to re-create the function from `20261129064105_reviewed_generation_continuations.sql`.

**Live replay (synthetic, 20 runs).** `npm run replay:reviewed` released 0 of 20 (0 of 10 at 200, 0 of 10 at 300), all `CLAIM_SUPPORT`; no first draft was over the limit. Every run's writer turned the "internal pilot" evidence into "in production", and the server correctly refused it. At 300, seven runs stopped after two calls with a bare rejection although a rewrite was still available: the attribution-rule branch threw before the note could be routed to the single rewrite. That branch now falls through for an adverse note (irrelevant, non-supported span, framing or formatting repair), so it is marked ineligible and gets its one fully reverified rewrite. A clean note with an ambiguous attribution is still re-mapped once. Nothing adverse is released. The replay was not rerun after this change, and the writer's "in production" inflation is a separate writer-prompt issue that this change does not address.

**Qualifier rule and targeted rewrite (workflow version 11).** The writer instruction now says to keep every maturity or scope qualifier a fact states (pilot, internal, prototype, sample, demo, trial) and never to describe the candidate's work with words the fact lacks (production, deployed, live, shipped, at scale), even when the opportunity uses them. A rewrite request for a rejected claim now quotes the reviewed source for that claim and repeats the rule, instead of sending only the rejected text. Second live replay (20 synthetic runs, same set): 6 released (3 of 10 at 200, 3 of 10 at 300), up from 0. No draft, first or rewritten, contained "production", and all six released notes keep "internal pilot". Every run used all four calls. The 14 failures are no longer inflation. Seven first drafts were faithful but lacked an opportunity detail the verifier accepts (`missing_opportunity_proof`), and the rewrite that adds one then fails on `claim_contradicted`, `candidate_actor_in_target` ("my attention" in a target sentence), `claim_attribution` or `span_clause`. These are the sentence-meaning heuristics scoped to phase 2; the 90% release bar is not met.

**Opportunity sentence, sample size and one project (workflow versions 12 and 13).** Version 11 failed mostly on `missing_opportunity_proof`: the writer named the role in a neutral intent span, and a rewrite that added a post sentence used "I" or "my", which the actor check reads as a candidate claim. The writer and the rewrite request now ask for one plain sentence about the post with no first-person words, stating a specific detail in the post's own terms. That exposed a false conflict in `conflictsWithEvidence`: a counted sample such as "a pilot of 200 requests" was compared only with the 35% entry because the metric phrase "triage time" appeared earlier in the claim. A claim count with an entity is now also accepted when the source states the same count and entity ("200 requests"); "200 users" and "250 requests" are still rejected (tests). Version 13 adds a rule to write about one project per candidate sentence. Live replay on version 13 (20 synthetic runs): 9 released (1 of 10 at 200, 8 of 10 at 300), no inflated draft, no hung call. The 90% bar is not met. At 200 characters the writer still appends "plus retrieval and audit logging" to the first project, the project-identity check (`wrongProject`) correctly refuses it, and the rewrite then overshoots 200 characters (`note_limit`, 5 runs) or repeats it (4 runs). The cause is a writer instruction conflict that remains to be fixed, not a check to loosen. The replay harness now times a provider call out after 60 seconds.

**Acceptance still pending after deploy:** Chrome Cal 200 and 300 either release a draft or return the 422 note-limit guidance, with no 429 in the middle of a request. The new decision log shows `channel_limit` at phase `writer` when a length repair ran.

## Composed LinkedIn notes (v14)

Workflow version 14 makes LinkedIn framing server text. The writer returns only the factual middle. The server removes a leading greeting, fixed trailing invitations or courtesies and whole sender-commitment sentences before verification, so the verifier judges only the middle. It then adds `Hi {firstName},` when the selected profile corroborates the name and a closing from `LINKEDIN_CLOSINGS` chosen by intent, falling back to shorter closings to fit. The limit, safety, exclusion and approval-refresh checks run on the final composed note. LinkedIn closings are LinkedIn-only framing; NEUTRAL_FRAMING is unchanged. Q2-Q4 and the replay results follow.

**Post reference instead of restatement (Q2).** The LinkedIn writer no longer restates the post in its own sentence. It refers to the post briefly by one topic the post names, in the post's exact words ("Your post about operational toil"), optionally followed by one reaction from `REACTION_PHRASES` in `reviewed-draft.ts` ("resonated with me", "caught my eye", "stood out to me"). The verifier maps the reference as a target span citing the topic phrase (at least two words, verbatim in the substantive post text), which satisfies the existing opportunity-proof gate, and the reaction as a neutral `intent` span in the same sentence. On the reviewed LinkedIn path a neutral `intent` span that is not exactly a listed reaction (case-insensitive, one trailing period optional) goes to the existing framing repair and is rejected if the rewrite repeats it. Reactions are not in `NEUTRAL_FRAMING`, `LINKEDIN_CLOSINGS` or the trailing framing the server strips. A neutral span still cannot cross a sentence or clause boundary. Email, InMail and application behavior is unchanged. Local tests use mocked provider verdicts; live replay is pending.

**One verified linking sentence (Q3).** A LinkedIn note may hold at most one sentence linking reviewed work to the post, "<candidate contribution>, <connective> <post topic>", with the connective from `LINK_CONNECTIVES` in `reviewed-draft.ts` ("which is close to", "which relates to", "relevant to", "the same kind of"). The verifier maps it as three spans: a candidate span citing reviewed facts, a neutral `intent` span containing only the connective, and a target span containing only the topic phrase (optionally "the"/"your" and "you describe"/"you mention") that equals a cited excerpt of at least two words from the substantive post. No span carries both sets of references, so the mixed-reference and candidate-actor checks are unchanged. Only that verbatim topic span, directly after the note's single connective, starts its own actor scope instead of inheriting the candidate's; every other subjectless clause still inherits, and a clause after the topic now inherits target scope. A second connective, an unlisted connective, or a connective not directly between a candidate clause and a target in one sentence goes to the existing framing repair. An outcome for the recipient's problem ("removed your toil") is a candidate claim and is contradicted or unsupported unless the evidence states it. The LinkedIn repair prompt no longer forbids a comparison claim; email, InMail and application prompts are unchanged. A reaction followed by a subjectless candidate clause in the same sentence still inherits the target scope and is rewritten (documented by a test). Local tests use mocked verdicts; live replay is pending.

**Verifier span shapes (Q4 retune 1).** The first live replay after Q1-Q3 released 10/10 at 200 characters and 0/10 at 300. Writer drafts were well formed; the judge merged the reaction or the connective into the wrong span, cited the link topic by opportunitySentence instead of the topic phrase, or split a candidate clause. The LinkedIn verifier prompt now carries two worked JSON span shapes with placeholder words (reference + reaction; candidate clause | connective | topic) and four short rules. Prompt wording only: every server check is unchanged, and email, InMail and application verifier prompts are pinned byte-identical by digest. Its replay results follow.

### Q4 results (synthetic live replay, 2026-12-13)

Ten runs per limit against the real model, with one invented candidate, one invented recipient and one public-style job post (`scripts/reviewed-live-replay.ts`). Counts only.

| Stage                         | Limit | Released                                | Median / p90  | Greeting | Post opener                 | Commitments |
| ----------------------------- | ----- | --------------------------------------- | ------------- | -------- | --------------------------- | ----------- |
| Q0 baseline (main `fdaf5cc`)  | 200   | 10/10 first pass                        | 5.8 s / 8.3 s | 0/10     | 10/10 restated              | 0           |
| Q0 baseline (main `fdaf5cc`)  | 300   | 0/10                                    | 6.5 s median  | 0/10     | 9/10 restated               | —           |
| After Q1-Q3, before retune    | 200   | 10/10 first pass                        | 5.6 s median  | 10/10    | 10/10 reference, 0 restated | 0           |
| After Q1-Q3, before retune    | 300   | 0/10                                    | —             | —        | —                           | —           |
| After Q4 retune 1 (`1df6152`) | 200   | 10/10, 2 calls each                     | 5.9 s / 6.4 s | 10/10    | 10/10 reference, 0 restated | 0           |
| After Q4 retune 1 (`1df6152`) | 300   | 10/10, 2 calls each                     | 6.5 s / 6.5 s | 10/10    | 10/10 reference, 0 restated | 0           |
| After fact-guarding fix       | 200   | 0/10                                    | —             | —        | —                           | —           |
| After fact-guarding fix       | 300   | 6/10                                    | —             | —        | —                           | —           |
| After Q4 retune 2 (shipped)   | 200   | 8/10 released, 0/10 first pass, 3 calls | —             | 8/8      | 8/8 reference               | 0           |
| After Q4 retune 2 (shipped)   | 300   | 10/10 first pass, 2 calls               | ~7 s median   | 10/10    | 10/10 reference             | 0           |

- Q0 at 300: every run failed with CLAIM_COVERAGE at `span_clause`, caused by the model's own closings.
- After Q1-Q3 at 300: 6 failed with CLAIM_COVERAGE at `span_clause` and 4 at `span_neutral` (the judge labeled the whole reference and reaction sentence neutral). In the `span_clause` runs the judge merged the link connective into the target span and also split the candidate clause before "that". Replaying a recorded verdict shows the mid-sentence split is what trips `span_clause`; a merged connective alone is sent to the attribution rewrite and never released.
- After retune 1 at 300: maximum 7.4 s; 4/10 carry the linking sentence; 10/10 have the greeting, the post reference, a listed reaction and a soft closing. Overall median 6.3 s. No span was rated contradicted.

Retune 1 alone met every handoff target on that replay (100% first pass at both limits), but the later fact-guarding fix and retune 2 changed the outcome. The final shipped state is retune 2; its results are under "Final outcome" below. The negative suites (inflated claims, unlisted reactions or connectives, unsupported outcomes, merged spans) run in unit tests with mocked verdicts, and four recorded final-replay pairs plus the recorded pre-retune failure are replayed through the real workflow in `reviewed-generation-workflow.test.ts` (fixtures in `reviewed-live-replay.fixtures.ts`).

**Fact-guarding fix after the final replay.** In runs 300-3, 300-4 and 300-5 the judge labeled the whole sentence "Your post about applied AI engineers caught my eye." as one neutral `greeting` span with no citation, and the server released it. A neutral `greeting`, `courtesy` or `invitation` span was checked only for addressee conflicts and asserted facts, so an uncited, even invented, post topic could be released when another target span satisfied the post-proof gate. The hole already existed on `main` for every act, including `intent`. Q2 closed it for `intent` only. It is now closed on the integrated LinkedIn path: because the server owns the greeting and closing, a neutral span in the verified middle is accepted only if it is an exact listed reaction or a valid link connective (act `intent`), or an exact server framing phrase (other acts). Any other neutral span, whatever its act, takes the existing framing repair (`unverified_framing`, one rewrite) and is rejected at `span_neutral` if it is repeated. This includes unlisted writer greetings, invitations and courtesies in the middle, which v14 used to keep. Email, InMail and application paths are unchanged. The recorded 300-3 verdict is now replayed as a negative test. On the recorded verdicts, first-pass release at 300 falls from 10/10 to 7/10. The live replay after the fix (with the original judge wording) released 0/10 at 200 and 6/10 at 300; the judge cited the note's phrase instead of the post's (`excerpt_unlocated`), which retune 2 addresses.

**Q4 retune 2 (judge cites the post's own words).** The writer's reference is always "Your post about applied AI engineers", a paraphrase whose words are not in the post. With the `1df6152` wording the judge cited the post's own words as the excerpt and 20/20 released on the first pass (17 cited "AI Engineer, Applied AI", 4 cited "agentic platform" as the link topic). After `6b50e2f` it copied the note's phrase instead (14 of 20 target spans). The server correctly rejected those excerpts as unlocated (`excerpt_mismatch`, then `claim_attribution`), the attribution re-verification repeated the citation, and release fell to 0/10 at 200 and 6/10 at 300. The LinkedIn verifier prompt now says to copy each topic excerpt character for character from the opportunity, never from the note, and to cite the nearest post phrase of two or more words when the note words the topic differently. The reference shape shows a post-words excerpt that differs from the note text, and a linking topic still cites itself. The writer rule now asks for at least two contiguous words exactly as the post writes them, with the same word forms. This is about 55 words more, LinkedIn only. Every server check is unchanged, and email, InMail and application prompts stay byte-identical. A replayed verdict citing "applied AI engineers" is rejected and never released; the same verdict citing "AI Engineer, Applied AI" releases on the first pass. The replay after retune 2 is under "Final outcome".

### Final outcome (retune 2 shipped; synthetic, counts only)

Replay after retune 2, 10 runs per limit, live Anthropic API, 2026-12-13:

- 300 characters: 10/10 released on the first pass (2 calls, median about 7 s).
- 200 characters: 8/10 released, 0/10 on the first pass. The writer produced 200-212 character middles against a budget of about 172, so every run needed one server length-repair rewrite (3 calls). 2/10 were rejected with CLAIM_SUPPORT at `claim_attribution` after the repair shortened the note.
- Overall release 18/20 (90%) across both limits. Zero contradicted spans, zero invented commitments, and a greeting in every released note.

Targets met: 300-character first pass (100%, median about 7 s) and overall release of at least 90% (exactly 90%, at the boundary). Targets not met: 200-character first pass (at least 60% required, measured 0%) and two outright rejections at 200.

**Retune 3 was tried and reverted.** Prompt budget wording (`745a3ca`) fixed 200 (10/10 first pass) but dropped 300 to 3/10, because the judge returned "reference + reaction" as one target span and the server rejected it. It was reverted (`59e1792`). Prompt wording alone cannot hold both limits because the verifier model's span labeling varies between runs. An optional server-side split of a trailing listed reaction phrase out of a target span was not built; it needs its own Critical-tier tests and review.

This is a small synthetic sample (one candidate, one post), and results vary from run to run; it is not production evidence. The production Chrome check, the deploy and independent review (pending) are separate gates. Rollback: set `REVIEWED_WRITER_VERIFIER_ENABLED` to false.

**Known limits.**

- A post reference the judge labels as neutral costs a rewrite. If the judge repeats that label after the rewrite, the note is rejected.
- `SENDER_COMMITMENT` removes a whole sentence even if it also states a reviewed fact. It can drop a contribution, never add one.
- The linking sentence requires the topic phrase to equal a cited post excerpt; a paraphrased topic costs a rewrite.
- A reaction must end its sentence.
- "caught my eye" is listed in the shared writer rule as stock framing to avoid for profiles, while it is an allowed post reaction.
- The verifier prompt gained about 118 words on every LinkedIn verification. A further roughly 40 words after the fix state that a post reference is never a greeting, courtesy or invitation and show that single neutral greeting span as a wrong shape. These are LinkedIn only; the email, InMail and application prompts stay byte-identical.
- The "learn more about the role" closing is chosen for `job_inquiry` with any substantive post, not only a job post. The closing is server text and is not verified.
- `inspectGroundedText` runs on the composed note on every `presented()` call, including each approval refresh, so style-fingerprint telemetry can repeat within one request.
- The 200-character acceptance gate stays open: 0/10 first pass, and about 20% of the sample was rejected. These notes usually need one server length-repair rewrite (3 calls instead of 2).
- The verifier's span labeling is stochastic: a note can be rejected at `span_clause` or `claim_attribution` and the user retries. Rollback is `REVIEWED_WRITER_VERIFIER_ENABLED=false`.

## Recipient context digest

The reviewed LinkedIn path used to give the writer and verifier the recipient's raw page text (up to 8,000 characters of `<main>`, including other people's feed posts and sidebars), judged by regex gates. That caused `addressee_mismatch` and a false "contradicts the role" from a third-party post. Writer paraphrases of the post were also cited as unlocated excerpts.

- **Flag.** Server-only `RECIPIENT_DIGEST_ENABLED` (default `false`). It applies only to `linkedin_connection` on the reviewed writer/verifier workflow (`REVIEWED_DRAFTS_ENABLED` and `REVIEWED_WRITER_VERIFIER_ENABLED`). Email, InMail, YC and the legacy LinkedIn path never call it. With the flag off, requests are unchanged (`reviewed-writer-verifier-14`).
- **Call.** After the daily slot and credit reservation, one `claude-haiku-5-5` call (`DIGEST_MODEL`, strict forced tool, 1,500 output tokens, no sampling overrides, at most 8 s of the request deadline) reads the escaped profile and post. The server keeps only recipient fields, own statements, the hiring quote and 2-6 word post phrases it finds verbatim in their source with the verifier's excerpt matcher (recipient fields and own statements only in the recipient's own sections, never the Activity feed or sidebars; the hiring quote in the post or page; post phrases in the post), and drops instruction-like text.
- **Use.** A closed opening with a verified quote returns the existing `TARGET_CONTEXT_CONTRADICTED` 422 with full compensation and no writer call. Otherwise the writer and verifier get a short rendering (`# Full Name`, headline/role/company, current own statements), where every line is verbatim profile text, plus the exact post phrases (`reviewed-writer-verifier-15`). With the flag on, the early grounding gate checks only the job post; the profile judgement moves to the digest.
- **Fallback.** Any digest failure (provider error, timeout, schema or non-tool output, or a verified digest with no full name and no current own statement, logged as outcome `empty`) uses today's raw profile and runs the existing `linkedinTargetHasContradiction` gate, which keeps the same 422 and compensation.
- **Cost.** About 2.5k input and at most 1.5k output tokens at $0.10/$0.50 per MTok, under $0.001 per request, bounded by the daily limit.
- **Privacy.** The `recipient_digest` log event has only outcome, duration, error code, kept/dropped counts and hiring status. No profile, post or digest text is logged.
- **Rollback.** Set `RECIPIENT_DIGEST_ENABLED=false`.

Known limits: the digest call runs before the generation-attempt admission (burst, in-flight and work budget), so a request denied there still paid one digest call. "Own statement" attribution relies on the section headings; an unknown page layout keeps the whole text. Production acceptance (live digest quality and the Chrome check) is pending.
