# ALE-82 reviewed draft paraphrase verifier

The branch `feat/ale-82-paraphrase-verifier` starts at `1a43607`, the merged
ALE-81 diagnostics revision. This record covers the full verification contract
because a false acceptance can change the truth of a draft.

## Contract and risk

Critical. A false positive can publish an embellished or misattributed claim.
The verifier receives the exact visible LinkedIn note or application answer,
the original application question where applicable, and the supplied
opportunity. The caller-scoped source loader is used to build and refresh the
approved candidate evidence pool. The verifier returns exact text ranges,
eligible source references, claim verdicts, and a separate relevance verdict.
Only a complete, supported and relevant result is eligible.

The contract is independent of generation routes. ALE-83 owns live integration
and hosted measurement. Current verbatim validators and feature flags remain
in use. Reverting this branch removes the inactive verifier and its evaluation.

## Design and evaluation

The existing reviewed evidence collector and approval refresh own source
eligibility. The verifier submits bounded, structured data to an injected
judge. Application code validates its output against the entire final body,
checks stable numeric and qualifier conflicts where decidable, and rechecks
used approvals. The judge receives the original question and opportunity as
data, with source scopes distinguished. The contract keeps reference passages
internal. It returns no provider reasoning or private content through a route.

| Criterion                                                                | Local evidence                                                                                                                      | Failure the check catches                                                                 |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Faithful wording, accurate role, neutral invitation and multiple sources | Reference-labeled LinkedIn and application examples                                                                                 | Requiring literal copies or conflating employer and candidate evidence                    |
| Full visible-body coverage and safe structured verdicts                  | Mixed claims in one sentence, omitted extra sentence, unknown IDs, invalid ranges and invalid verdicts                              | Approving only the writer's citations or trusting the provider's output shape             |
| Qualifier, scope and relevance accuracy                                  | Reference pairs for ownership, maturity, dates, numbers, units, requirements, negation, project names and an irrelevant true answer | Dropping qualifiers or treating supported content as automatically relevant               |
| Current evidence, channel limits, output safety and bounded inputs       | Missing, revoked, stale, excluded, and foreign facts, unsafe input, and length failures                                             | Trusting old approvals, embedded instructions, or judge conclusions over hard constraints |

## Boundaries

- `verify-reviewed-paraphrase.ts` accepts only a trusted caller, the final
  body, the original question for application answers, and the opportunity.
  The judge receives eligible approved facts, the opportunity and the text
  being evaluated. Caller credentials, identity, and unreviewed résumé
  text stay on the server.
- The result contains spans with start-inclusive, end-exclusive JavaScript
  string offsets into the exact visible body. Each claim has scoped evidence
  references and a separate verdict. A rejected claim or irrelevant answer
  cannot be released. Unknown references, invalid ranges, or an incomplete
  verdict throw fixed errors.
- The server enforces full visible coverage, sentence boundaries and explicit
  coordinated clauses. The judge must distinguish subtler assertions that
  share a clause. This requires evaluation under a live judge before release.
- Target quotes resolve against their complete sentence and the full post
  remains available to the judge. Candidate citations resolve against the
  complete approved fact and its current consent. Exact known-number,
  attribution, and qualifier checks run independently of judged support.
- The legacy finalizer and verifier share the channel count check. Reviewed
  LinkedIn notes also share the terminal invitation recognition rule. Existing
  routes still call the verbatim workflow. No public API, model configuration,
  flag, billing, or migration changes are needed.

## Evaluation evidence

`verify-reviewed-paraphrase.test.ts` contains hand-authored synthetic reference
labels. A permissive mock calls both sides of ten qualification pairs
supported. The deterministic checks preserve the ten faithful controls and
reject the ten contradictory versions. A separate mock deliberately rejects a
faithful paraphrase and demonstrates how that error appears. A true but
irrelevant multi-source answer fails relevance while its factual claims stay
supported. These checks measure the verifier under controlled judgments.
Independent human labeling and live judge discrimination remain pending.

The red runs reproduced the unavailable verifier, then grouped assertions,
clipped role qualifiers, blank excerpts and misattributed employer evidence.
Use the existing grounding, application and generation route tests to verify
legacy behavior. The live writer–verifier flow belongs to ALE-83.

The first independent review reproduced five findings. Regressions now cover
an unsupported action joined to a supported clause and a detached subject
(R01), numbers borrowed across projects or metrics (R02), an applicant
credited with employer work (R03), requirements and availability attached to
the correct role (R04), and faithful thousand separators and abbreviations
(R05). The six new red assertions reproduced those findings before correction.

The second review reproduced a metric paraphrase and two role or technology
qualification cases that the first correction missed. It also found that an
abbreviation could conceal a following assertion (R06) and that a coordinated
adjective could be mistaken for another assertion (R07). The revised
regressions preserve the good controls and reject the false assertions.

The third review confirmed the exact R01–R07 reproductions and found three
additional cases. A direct “role is open” statement must respect a later
closure (R08). Data-size units must stay attached to quantities (R09).
An asserted production deployment cannot hide in a coordinated claim about
a prototype (R10). The final regressions reproduce these cases and exercise
their local corrections. Fresh independent review of those three corrections
remains pending.

## Fourth-review corrections

- The current-opening check shares hiring status modifiers with the retraction
  rules. A closure supersedes an opening for that role, including when the
  draft says “currently open.” A separate open role remains eligible.
- A dependent claim inherits its subject and project from the previous span.
  An explicit new subject or project can establish a different attribution.
  Candidate work cannot acquire employer support simply through a span label.
- Recognized English cardinal spellings and digit forms use the same numeric
  value. Each quantity retains its units and the recognized bounds, cadence,
  and time condition of its proposition. A maximum during busy weeks cannot
  substantiate a usual count. Complex quantity wording still requires judge
  evaluation.

The red run reproduced all five findings (R08, R11–R14). Positives preserve an
explicit employer action, an explicit project switch, the same project's
result, and spelling variants of the same quantity. Dependent references are
tested within a sentence and in a following sentence. The verifier is still
inactive. The corrections await fresh independent review and live judge
calibration.
