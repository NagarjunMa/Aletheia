# Cited LinkedIn notes

Risk: Critical — changes the prompts and the release decision for notes sent under the user's name.
Server flag `CITED_NOTES_ENABLED`, default off. It also needs `REVIEWED_DRAFTS_ENABLED` and
`REVIEWED_WRITER_VERIFIER_ENABLED`.

## When it runs

Only for a LinkedIn connection note with a real post, when every usable fact is an approved claim
(see [evidence claim ingestion](evidence-claim-ingestion.md)). Every other case keeps the existing
writer and verifier workflow: a user with whole-field facts on any usable project, two explicitly
selected stories, no post, email, InMail and application answers.

## How it works

1. The server ranks the approved claims against the post and offers the best ones that can be stated
   whole: up to 6 at 200 characters, up to 8 at 300. A claim is never cropped. A statement over 110
   characters (200) or 190 (300) with no short version is not offered.
2. The writer gets each claim and the post as separate documents with Citations, plus the verified
   recipient digest when it exists. Raw profile text is not sent. It returns only the middle.
3. The server removes any greeting, closing or sender commitment the writer added, with the existing
   workflow's rule. It then checks that at least one approved claim is stated, every sentence is cited, each quote is in its document, each
   number is in the quote, and the final note passes the limit, safety and excluded-claim checks. An overlong note loses its last extra claim,
   but never part of a claim told in two sentences.
4. One judge call applies the standard the claim judge applies to claims: a sentence may not add
   information, change the meaning, or drop a condition, qualifier, scope or number, or state an intention. The judge sees the
   whole claim when only part of it is cited.
5. At most one rewrite and one more judge call (four calls in total). Approvals are checked again on
   the exact note, then the server's greeting and closing go out with it.

## What stops a note, and what does not

| Finding                                           | Result                                                |
| ------------------------------------------------- | ----------------------------------------------------- |
| Unfaithful, uncited or excluded after the rewrite | 422, "said more than your approved claims support"    |
| Too long after the rewrite                        | 422 note-limit guidance                               |
| Unrelated (relevance 1), or no claim stated       | 422, matching evidence needed                         |
| Weak match (relevance 2)                          | One rewrite that names better claims, then it is sent |
| Partial match (3), unclear style, better claims   | Sent; recorded as a code in `cited.note.decision`     |
| The optional rewrite fails or runs out of time    | The faithful first draft is sent                      |
| Malformed reply, false quote or unsafe text       | 502, as today                                         |

Relevance and style are the judge's opinion, so they do not refuse a faithful note. In the spike, two
fully supported notes were refused as "unclear", and a note the user had rated relevant scored 2.

## Evidence

Prototype, live, 26 invented cases and one real case (2026-12-16), with claims from the production
extractor and claim judge: 0 unfaithful notes released on 11 negative cases in every run. The
measured run released 13 of 16 answerable cases; the three refusals were the style and relevance
decisions changed above, and all three were released when rerun. Today's workflow released 9 of 16.

## Known limits

- This code has not been measured live. The figures above are the prototype's. Differences: claims are
  ranked by the existing production ranker, and the judge no longer lists fact-to-requirement pairs.
- Human relevance ratings of these notes are pending. Most prototype notes scored a partial match.
- A user must have claims on every usable project before this path applies.
- Judge verdicts vary between runs.

Rollback: set `CITED_NOTES_ENABLED` to false and redeploy.
