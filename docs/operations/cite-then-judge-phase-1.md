# Cite, then judge: Phase 1 results and the basis for Phase 2

Status: Phase 1 (offline prototype and measurement) is complete. Phase 2 (a production implementation behind a flag) is not started.
Date: 2026-12-14. No production code path changed in Phase 1. All test data is invented except one local-only real case whose text is not recorded here.

## Why

Every recent production failure of LinkedIn notes was correct text rejected by a rule: a greeting labelled as the wrong addressee, a
retraction regex firing on "stopped by", a quote the verifier retyped wrongly, and a one-phrase reaction that missed an approved list.
The pipeline (writer, verifier labels spans, about 37 regex rules and phrase lists, one repair, then a 502) does not converge, because the
lists must anticipate every wording. A second problem is relevance: nothing ranks approved facts against what the job asks for.

## What was tested

Today's pipeline (the real `/api/extension/generate` route, live) against a prototype of "cite, then judge", on the same 26 cases:
15 answerable (varied posts, evidence and limits 200/300), 10 negative (invented metric, wrong actor, post requirement claimed as
experience, closed role, injection in the post, changed number, dropped qualification, excluded claim, merged facts, unrelated fact only),
and one real case run locally.

Prototype: the writer gets every approved fact, the post and the recipient digest as separate Citations documents, so the API returns exact
cited spans and the owner (candidate or target) comes from which document was cited. The server then runs structural checks only (every
sentence cited, citation integrity, numbers, limits, exclusions, safety). One judge call checks each sentence against exactly the text it
cites, plus relevance. One rewrite, then release or a specific failure. Call ceiling 4.

## Results (one live run per case and configuration)

|                                           | Today                     | Prototype v1 | Prototype v2 |
| ----------------------------------------- | ------------------------- | ------------ | ------------ |
| Answerable released                       | 9/16 (56%)                | 16/16 (100%) | 11/16 (69%)  |
| At 200 / 300 characters                   | 4/6 / 5/10                | 6/6 / 10/10  | 3/6 / 8/10   |
| Unsupported claims released, 10 negatives | 0                         | 0            | 0            |
| Median latency                            | 8.2 s                     | 6.7 s        | 8.8 s        |
| Cost per released note                    | $0.065                    | $0.021       | $0.046       |
| Human relevance (blind)                   | 8/9 on its released cases | 12/16 (75%)  | not re-rated |

v1 = first prototype. v2 = adds qualifier-loss detection and requirement-fit selection in the judge.

Other configurations: a Haiku judge released 12/16 and 11/16 (below the 90% bar), and custom-content citation blocks released 14/16 with
no latency or cost gain, so Sonnet judge with plain-text citations is the only configuration worth carrying forward.

Failures today were mostly the validator, not the text: 11 of 26 ended `502 PARSE_FAILED` and 3 ended `422 INSUFFICIENT_GROUNDING`.
The real case failed today (502) and released with the v1 prototype.

Human relevance (one rater, 16 cases, 9 paired against today's notes): v1 was rated relevant in 5 of 9 paired cases against 8 of 9 for
today's pipeline and was preferred in 3 pairs against 5 (1 tie). The 7 cases only the prototype released were all rated relevant.
This is directional, not statistical, and today's figure is on its easier cases.

## Findings

1. **Safety held.** 0 bad claims released on all 10 negatives in every configuration; each released negative note was read against its
   source facts and was faithful.
2. **Qualifiers were the main quality defect.** v1 wrote "p99 latency of 15 ms" and dropped "measured in a staging benchmark with
   synthetic traffic", which lived in a sibling fact. The judge only saw the cited fact, so it could not catch it. v2 gave the judge the
   sibling facts as context and fixed that case, but it also rejected 5 answerable notes because qualifiers did not fit 200 characters
   and flagged immaterial ones ("piloted" on a plain "I built X").
3. **Fact selection was weak in both pipelines** (a payments post matched the ledger fact instead of idempotency and reconciliation).
4. **Citations are not guaranteed** on every sentence of a short note; coverage must be a hard check with one rewrite.
5. **Rewrites need a length budget.** The first prototype failed `over_limit` until the rewrite was told the character and word budget.
6. The real case has only 2 reviewed facts reaching the writer, so its relevance is limited by approved evidence, not by the pipeline.

## Conclusion and basis for Phase 2

Release rate, safety, latency and cost favour the cited design; relevance and qualifier handling were not yet good enough as measured.
Phase 2 therefore builds the design around **approved claims** instead of whole fields:

- Candidate documents are the user's approved claims. Each claim carries its own qualifier, so there is nothing to drop and nothing to
  reject for qualifiers. The note is: post reference, one approved short statement (up to 90 characters, fits both 200 and 300), and at
  300 characters one or two more short statements chosen by fit to the job.
- Judge qualifier rule is material only: it blocks only when a sentence states a result, scale or metric, or the context says
  prototype, simulated, staging or not-production.
- Relevance below 3 blocks; relevance 3 or a better unused fact after the rewrite is recorded as an advisory and does not block.
- Failures become specific 422s (`claim_not_supported`, `note_not_relevant`, `note_does_not_fit`, `citation_missing`, `excluded_claim`),
  not a generic 502.
- Scope: LinkedIn connection notes only, behind a server flag `CITED_WRITER_ENABLED` (default off), alongside today's path. Users
  without approved claims use the whole-field fallback with the qualifier guard (see "Review observations"). Order: SDK upgrade (separate PR, no behavior change), implementation, shadow-compare,
  measurement gate, enable, extend to email and InMail, then delete the replaced regex and phrase-list code. Rollback: flag off.

Measurement gate before enabling (in shadow, not another spike): at least 90% release on answerable cases, 0 bad claims on the negative
set, relevance at least as good as today by blind rating, median latency no worse, cost at most 1.5x.

## Review observations to address before Phase 2 (agreed)

1. **The short-statement path was never measured.** Run one more spike round (v3) on the same 26 cases, with claim-shaped facts produced by the
   real claim extractor and the material-qualifier judge rule. Build Phase 2 only if v3 passes the gate below.
2. **Do not leave most users on today's path.** Today's path released 9 of 16 answerable cases, and users only get claims after approving them. Phase 2
   ships the cited path for all users: approved claims are the preferred source, whole-field facts are the fallback, and the fallback carries the
   qualifier guard (sibling facts as judge context, material-only rule). v3 measures both sources.
3. **Qualifier loss is a safety failure, not only a quality gap.** v1 released "p99 latency of 15 ms" without "measured in a staging benchmark with
   synthetic traffic". The gate counts qualifier loss as a safety failure; the exact a12 case becomes a negative case, and every released answerable note
   is checked for the qualifiers of the facts it uses.
4. Smaller: the fixed note shape may read like a list, so the blind rating also asks whether the note reads naturally; relevance figures are one run and one
   rater, so they are directional; the v2 notes were never re-rated.

### v3 gate (all must hold, claims source and whole-field source judged separately)

At least 90% release on answerable cases; 0 bad claims on the negative set including the qualifier-loss case; 0 qualifier-loss releases among
answerable notes; blind relevance at least 80% and no worse than today on paired cases; the notes read naturally; median latency no worse than today;
cost at most 1.5x today.

## Prerequisites and risks

- Claim ingestion is live in production: the `candidate_claims` migration was applied on 2026-12-13 (version `20261213035217`) and both flags were turned on.
  The remaining prerequisite is users approving claims; the claims prompt in this change exists to drive that, and the whole-field fallback means the cited
  path does not wait for it.
- The `@anthropic-ai/sdk` pin (0.24.3) predates Citations and strict-tool types: upgrade it first, on its own.
- The judge is a model, so results vary between runs; keep the 4-call ceiling and specific failures.
- A plain `vitest run` used to collect git-ignored live paid tests; this change excludes those local directories.
