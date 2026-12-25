# Cited LinkedIn notes

Risk: Critical — changes the prompts and the release decision for notes sent under the user's name.
Server flag `CITED_NOTES_ENABLED`, default off. It also needs `REVIEWED_DRAFTS_ENABLED` and
`REVIEWED_WRITER_VERIFIER_ENABLED`.

## When it runs

Only for a LinkedIn connection note, when every usable fact is an approved claim (see
[evidence claim ingestion](evidence-claim-ingestion.md)) and there is something to cite about the
other side: a real post, or with no post the recipient digest when it says something about the
recipient's work. Every other case keeps the existing writer and verifier workflow: a user with
whole-field facts on any usable project, two explicitly selected stories, no post and no usable
digest, email, InMail and application answers.

### With no job description

The note is one sentence about what the recipient builds or works on, cited from the digest of their
own words, then one approved claim. The claims are ranked against the digest and the judge scores how
closely they relate to that work. There is no stated need, so an unrelated claim earns one rewrite and
the faithful note is then sent; it is never refused as unrelated. Faithfulness rules are unchanged. The
writer is told never to say the recipient is hiring and never to state the candidate's plans.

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

| Finding                                            | Result                                                |
| -------------------------------------------------- | ----------------------------------------------------- |
| Unfaithful, uncited or excluded after the rewrite  | 422, "said more than your approved claims support"    |
| A rewrite sentence with no source, a claim remains | That sentence is removed; the rest is judged and sent |
| Too long after the rewrite                         | 422 note-limit guidance                               |
| Unrelated (relevance 1), or no claim stated        | 422, matching evidence needed                         |
| Weak match (relevance 2)                           | One rewrite that names better claims, then it is sent |
| Partial match (3), unclear style, better claims    | Sent; recorded as a code in `cited.note.decision`     |
| The optional rewrite fails or runs out of time     | The faithful first draft is sent                      |
| Malformed reply, false quote or unsafe text        | 502, as today                                         |

Relevance and style are the judge's opinion, so they do not refuse a faithful note. In the spike, two
fully supported notes were refused as "unclear", and a note the user had rated relevant scored 2.

## Time limit

A reviewed email, InMail or LinkedIn draft gets 45 seconds when the request comes from extension
1.0.40 or later, which waits 60 seconds. Older extensions stop waiting after 30, so they keep the
24-second limit. Application answers are unchanged.

In production on 2026-12-16 a note that needed a rewrite passed 24 seconds and returned a 504. The
judge took 7 to 8 seconds per check. It now explains only failing sentences, names at most two better
claims, and refers to claims as `c1`, `c2` instead of writing out long ids.

## Evidence

This code (`cited-note-2`), live, one run on 2026-12-16 over 26 invented cases and one real case, with
claims from the production extractor and claim judge and production-length ids:

- 16 of 16 answerable cases released. The workflow it replaces released 9 of 16 on the same cases.
- No unfaithful note on 11 negative cases: 7 were corrected or written safely, 4 were refused. The
  invented-case notes were also read against their claims.
- Median 4.5 seconds and 2 calls per released note. The slowest took 10.6 seconds and 4 calls.
  `cited-note-1` took a median of 7.2 and at most 16.2 seconds.

## Known limits

- The run excludes sign-in, data loading and the recipient digest, which take about 5 to 7 seconds.
- Human relevance ratings of these notes are pending. Many were scored a partial match.
- A condition saved as its own claim is not repeated when a note uses a different claim.
- A user must have claims on every usable project before this path applies.
- Judge verdicts vary between runs.
- The no-post note has not been run against a live model.

Rollback: set `CITED_NOTES_ENABLED` to false and redeploy.
