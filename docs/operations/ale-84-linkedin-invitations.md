# ALE-84 LinkedIn invitation approval

## Purpose and scope

A hiring note should give the recipient a reason to speak with the candidate. The candidate can lead with the post or with their work. A greeting, invitation and thanks are optional. The final note must fit the selected channel limit. The feature applies to automatic reviewed LinkedIn drafting. Message Focus, the older selector, email and application-answer approval retain their existing contracts.

Risk: Critical. The audit traced one authenticated draft at a time on a shared service. A mistaken approval could imply experience the user never claimed. This change keeps the existing evidence collection, ownership checks, bounded provider attempts, admission, compensation and final approval refresh. It introduces no new service or dependency.

## Findings and implementation

1. The older selector budgets fixed social phrases and tests a complete fact for fit before drafting. It also expects a specific prefix when deriving target wording. Keep that path available for rollback. The integrated writer sees the bounded reviewed pool and substantive post. It can paraphrase long facts within the final note limit.
2. The integrated verifier required a preset closing. Its reviewed LinkedIn path now permits a grounded note to end with a factual sentence. A supplied first name must match the first profile line before the writer can use it in a greeting. The verifier treats the greeting as its own neutral span. Clients can omit the name or greeting.
3. A candidate-only note could pass on an independent relevance verdict. For a substantive post, one supported target claim needs citations drawn entirely from the work or opportunity passages. Profile citations, copied bylines, calls to action and hashtag-only lines cannot satisfy that requirement. A post consisting only of such material can use a grounded networking introduction. The semantic verifier still judges whether the reviewed contribution and cited opportunity fit. Founding and ownership claims need evidence identifying the same person and company. Recruiting for a company does not establish either relationship.
4. The no-match warning shows a labeled interest-only example. A clean substantive request with no current reviewed facts returns that guidance after duplicate arbitration and daily quota release, before credits or a provider call. The warning remains separate from approved output. Explicit selections and unsafe or closed opportunities retain their existing validation.

## Verification and release

Local route and workflow tests use scripted provider responses and synthetic evidence. They cover Cal at 200 and 300 characters, a device-provisioning post over the same candidate pool, optional framing, repair, unsupported candidate and employer claims, and missing or misleading target context. A browser test loads the built extension and verifies warning visibility, keyboard focus, retained inputs and hidden stale output against a mocked backend. These checks establish release behavior. They do not measure Claude's ability to pick the best story.

After merge, compare live drafts for Cal and device provisioning with the same reviewed pool. Inspect the actual supported connection, opening, length, any repair, and time to return. A live note that cites a true but irrelevant fact is a quality failure.

The server policy requires both existing reviewed-generation flags. Turning off the writer/verifier flag restores the previous reviewed policy. The extension guidance and selected-name field ship with 1.0.38. No deployment, publishing, live generation or flag change was made for this implementation.
