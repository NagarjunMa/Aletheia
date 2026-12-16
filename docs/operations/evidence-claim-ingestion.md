# Evidence claim ingestion

Risk: Critical — this adds a table with row-level security, a privileged-schema
RPC and a new model call, and changes which approved text reaches generation.
Everything is behind two flags that default off.

## Contract

- `candidate_claims` stores atomic claims for one project (`evidence_id`) or
  one résumé (`resume_id`). Each row has a 12–200 character `statement`
  (12–400 once the automatic-claims migration is applied), an
  optional short form of at most 90 characters, a `kind`, the source field and
  span, a `source_hash` of the reviewed source, `user_edited` and `approved_at`.
- `claim_extraction_usage` counts extractions per user per day. Users can read
  it but cannot write it. `reserve_claim_extraction(p_limit)` is the only
  writer and is granted to `authenticated`. Calling it directly only inflates
  the caller's own counter.
- Statuses: pending (`approved_at` is null), approved (`approved_at` set and
  `source_hash` equals the current source hash) and needs re-approval (the
  source changed). Editing a project or replacing a résumé sets
  `approved_at = null` through a trigger; claims are never deleted. A claim
  approved against an older `source_hash` is not delivered.
- With `AUTO_CLAIMS_ENABLED` off, extraction runs only when the user clicks
  "Suggest claims" and nothing is approved automatically. At most 12 approved
  and 24 total claims per source. With the flag on, see
  [Automatic claims](#automatic-claims).

## Flags and cap

- `CLAIM_INGESTION_ENABLED` (server, default off) allows suggest and review
  actions.
- `NEXT_PUBLIC_CLAIM_INGESTION_ENABLED` (build-time, default off) shows the
  review UI. Changing it needs a redeploy.
- `CLAIM_EXTRACTION_DAILY_LIMIT` (default 20 per user per day). Quota
  infrastructure failures deny the request and make no model call.

## Delivery rule

- For a source with approved current claims, the claims (and approved short
  forms) replace its whole-field facts. A source with no approved current
  claims behaves exactly as v1.
- Résumé claims replace the v1 résumé facts for that résumé. The résumé hash is
  computed over `parsed_text.trim()`.
- Claim statements are rewritten text, so they skip the field-containment
  check; excluded-claim filtering and final grounding validation still apply.
  `modules/grounding` and generation admission are unchanged.

## Privacy

- Logs carry events, stages, outcomes, durations, error codes and counts only.
  No evidence text, claim text or prompts are logged.
- `candidate_claims` has owner-only RLS (`auth.uid() = user_id`). No service
  role is used for user-facing reads or writes.
- Extraction input is escaped into `<user_input>`; output passes the injection
  and unsafe-text checks, and each span and number is verified server side.

## Claims prompt

When `NEXT_PUBLIC_CLAIM_INGESTION_ENABLED` is `true`, the evidence section shows a
status banner ("Turn your projects into approved claims") if any confirmed
project has no approved claims. "Create claims" opens the first such project's
review with the claims panel already open; "Not now" hides the banner in this
browser (localStorage, stored with the count of projects that needed claims, so
it returns when that count grows). With the flag off nothing renders. The prompt
depends on the public flag only, so both flags must change together. Known
limits: it cannot see the server flag, it does not cover the résumé (the editor
does not receive résumé claim status), and it does not detect claims
invalidated by an edit until the page reloads with fresh data.

## Automatic claims

Risk: Critical — a second model call and automatic approval of model-written
text that reaches outreach. Behind the server flag `AUTO_CLAIMS_ENABLED`
(default off), which also needs `CLAIM_INGESTION_ENABLED`. With the flag off,
every action, prompt and screen behaves as described above.

Product rule: a claim contains only information the user entered in the
project (title, context, actions, outcome, metrics, skills) or résumé. Nothing
essential (condition, qualifier, scope, number) is cropped to fit a length and
nothing is added. Length limits are targets, not reasons to change content.

### Why

One run on 7 real projects (2026-12-16): 79 claims were generated. An
independent judge rated 64 of 67 faithful and found 0 with added information.
The extractor discarded 43 of the 79 for format reasons, not faithfulness:

| Reason                                                    | Count |
| --------------------------------------------------------- | ----- |
| Short version over 90 characters (whole claim dropped)    | 39    |
| Statement over 200 characters                             | 9     |
| Span not copied exactly                                   | 6     |
| Number present in the evidence but not in the quoted span | 4     |

Regex qualifier and name checks blocked 10 or more faithful claims and missed
1 of 3 judge-flagged claims. Meaning is therefore checked by a model judge.

### Behavior

- `generateClaims({ sourceKind, sourceId })` has the same authentication,
  ownership check and daily quota as `suggestClaims`. One quota unit covers one
  run, which makes up to two model calls: extraction, then the judge. The
  default of 20 units a day therefore allows up to 40 model calls per user.
- Time limit: a run has 50 seconds in total. Each model call gets the remaining
  time, at most 30 seconds. If fewer than 15 seconds remain before the judge
  call, the judge is skipped and the claims are stored as pending
  (`judgeOutcome` `deadline`). The dashboard page sets `maxDuration = 60` for
  its server actions.
- A reply that did not end with `tool_use` (cut off at the 8,000-token limit,
  refused or otherwise incomplete) fails extraction and stores nothing, so a
  statement cut mid-sentence cannot be stored.
- Extraction (`extractClaimsWithRepair`) repairs format problems instead of
  rejecting the claim:
  - A short statement outside 8–90 characters is dropped; the claim is kept.
  - A statement up to 400 characters is kept whole. It is never trimmed. Over
    400 it is rejected. The prompt asks the model to split long statements.
  - Each number in the statement must appear in some field of the source, or
    the claim is rejected. If only the short statement has such a number, only
    the short statement is dropped.
  - A span is located exactly, then with the tolerant matcher (curly quotes,
    whitespace, compatibility forms). If it is not found, is too short, or does
    not hold the claim's numbers, the claim is kept with a 0/0 span, so later
    edits are checked against the whole source. The model is asked for the
    shortest supporting span (300 characters); a span over 600 characters
    rejects the claim.
  - The extraction tool is sent with `strict: true`, so the model returns a
    real array. Without it, text containing double quotes came back as a
    string with unescaped quotes that could not be parsed, which failed that
    project every time. Strict schemas cannot carry `maxItems` or length
    keywords, so the 24-claim limit is stated in the prompt and the tool text
    and enforced by the server; more than 24 claims still fails the run.
  - In that strict schema `short_statement` is required and nullable. When it
    was optional, the model left it out of every claim (0 of 128 in a live
    run); required with null allowed, it writes one where the claim can be
    shortened without loss (8 of 14 on one project) and null otherwise.
  - Seen in a live run and tolerated on this path only: the claims array sent
    as a JSON string is parsed (anything but an array still fails), and a
    `short_statement` of null, empty or whitespace means no short statement.
  - Schema, unsafe-text and injection checks are unchanged.
- The judge (`lib/ai/claim-judge.ts`) makes one strict forced-tool call at
  temperature 0 with a 30-second timeout and no retries. Evidence and claims
  are escaped inside `<user_input>`. It rates the statement and the short
  statement separately as `faithful`, `adds_information`, `drops_condition` or
  `changes_meaning`. A missing, malformed or duplicated verdict is not faithful.
- Only a claim with a faithful statement is stored approved
  (`approved_at = now()`, `user_edited = false`). A statement that is not
  faithful is discarded. A short statement that is not faithful is stored as
  null.
- Fallback: if the judge errors, times out, is cut off, refuses, returns
  unusable output or is skipped for lack of time, the extracted claims are
  stored as pending, as `suggestClaims` does, and existing approved claims are
  left in place. Nothing is approved without a faithful verdict.
- Regeneration: rows with `user_edited = true` are never deleted or
  overwritten, and an identical generated statement is skipped. A statement
  repeated within one batch is stored once. After the new batch is inserted,
  every other unedited row for the source created at or before that batch is
  deleted, including rows a concurrent run stored in the meantime. A run never
  deletes rows inserted after its own, so overlapping runs end with one batch:
  the one inserted last. If the insert returns no row, nothing is deleted. If the run stores nothing, existing rows
  stay. The result and the status line say how many previously approved claims
  were replaced.
- Limits: 24 claims and 12 approved claims per source. Approved claims the
  user edited count toward the 12. Faithful claims are ordered by where they
  appear in the evidence (field order title, context, actions, outcome,
  metrics, skills, résumé, then position in the field; a claim with no located
  span sorts at the start of its field). Claims past the approved limit are
  stored as pending in that order.
- Log event `candidate_claims.generate`: outcome, `judgeOutcome`
  (`success`, `failed`, `invalid`, `skipped`, `deadline`), extracted, rejected, judged,
  approved, pending and discarded counts, `shortsDropped`, the repair counts and
  `durationMs`. No text is logged.

### Triggers and screens

- After a project is saved confirmed, or confirmed through fact review, the
  browser calls `generateClaims` for it. The save does not wait. The entry shows
  "Creating claims…" and then the result. There is no automatic re-run when the
  text is unchanged and the project has approved claims, or when a run already
  finished on that text in this page session (thin text, everything discarded
  or a judge failure). The "Create claims" buttons can still re-run.
- All runs started from the page, including the claim review's button, go
  through one queue in the browser, so they do not overlap. Runs from two tabs
  can overlap; the server-side cleanup above makes them converge.
- The prompt moves to the top of the profile editor and shows "X of Y projects
  have claims" with a progress bar. "Create claims" runs every project that
  needs claims, one at a time, and opens no review. "Not now" collapses it to
  one line that keeps the count. It stops on the daily limit. It is the only
  progress display; the dashboard has no separate notice.
- A project whose run left pending claims for its current text is shown as
  "N need your review", not as needing claims, and "Create claims" skips it.
  This is known only for runs made in the current page session; after a reload
  such a project counts as needing claims again.
- The résumé uses the same action from the "Create claims" button in its claim
  review. Nothing runs on upload.
- The claim review stays the place to view, edit and delete claims, and accepts
  statements up to 400 characters while the flag is on. A user edit sets
  `user_edited = true` and is not judged.

### Enablement order

Each production step needs explicit authorization. None is done.

1. Apply `supabase/migrations/20261216120000_candidate_claims_statement_400.sql`
   (statement check becomes 12–400 characters). Without it, an insert with a
   statement over 200 characters fails and the whole batch is not stored.
2. Set `AUTO_CLAIMS_ENABLED=true` in the Vercel project, with both claim
   ingestion flags already on.
3. Redeploy, then verify on one account: saving a confirmed project creates
   approved claims; an edit regenerates them; an edited claim survives.

### Rollback

Set `AUTO_CLAIMS_ENABLED=false` and redeploy. Stored claims stay approved and
delivered. Leave the migration applied. With the flag off the claim review
accepts statements up to 200 characters for approving, keeping or editing, but
it can still delete (reject) a stored claim of any stored length. A review that
keeps or approves a longer automatic claim unchanged cannot be saved: delete
that claim, shorten it, or turn the flag back on.

### Known gaps

1. No hosted run of the new extraction prompt or the judge has been made from
   this code; tests use mocks. The numbers above come from the measurement run.
2. The judge is a model. A wrong `faithful` verdict approves a claim without a
   person reading it. The number check and unsafe-text checks still apply, and
   the user can edit or delete any claim.
3. A statement over 300 characters cannot fit a LinkedIn note and is not chosen
   for one; it is still used for email, InMail and application answers (tested
   in `modules/candidate-context/application/auto-claims-long-statement.integration.test.ts`).
4. Generation is started by the browser. Closing the page before it finishes
   can leave a project without claims; the prompt still counts it.
5. The prompt and the dashboard notice do not count the résumé.
6. The insert and the delete are still two writes. Duplicate approved batches
   from overlapping runs are fixed: each run removes every unedited row outside
   its own batch that is no newer than it. If a run's delete fails after its
   insert, extra unedited rows can remain until the next run. Two batches with
   the same `created_at` would remove each other; the next run restores claims.
7. No browser check of the new screens has been made.

## Rollback

Turn both flags off. The table and RPC stay dormant and generation returns to
v1 behavior for every source. No client change is needed beyond the redeploy for
the public flag.

## Release gates not done

- The migration `20261211170000_candidate_claims.sql` is not applied to
  production.
- No hosted extraction-quality test has run; local tests use mocks.
- Neither flag is enabled anywhere.
- Independent security review is pending.

## Known gaps

1. LinkedIn delivers exactly one candidate fact per connection note, so a short
   form only helps if it is a paraphrase. With a 200-character limit, an
   over-long statement plus a short form that is a substring of it, the project
   contributes nothing (tested in
   `modules/candidate-context/application/evidence-claims.integration.test.ts`).
   The extraction prompt now asks for reworded short statements.
2. An excluded-claims match on any claim statement or any raw project field
   removes the whole record. Exclusion checks see both, so approving claims
   never weakens an exclusion; only approved claim text reaches the model. The
   fixed title of the synthetic résumé-claims record is also scanned.
3. Suggest and save writes are not atomic, and concurrent suggests can
   duplicate pending rows (the user's own rows only). Suggest inserts new rows
   before deleting superseded unedited pending rows by id, so a failed insert
   loses nothing; a failed delete after a successful insert can leave extra
   pending rows (and more than 24) until the user rejects them. Approved and
   user-edited pending claims are never replaced by a new suggestion.
4. The 12-approved and 24-total limits are enforced in the server action, not
   the database.
5. The shared `scanForInjection` heuristic misses "Ignore all previous
   instructions". This is pre-existing and affects every user of the heuristic.
6. Legacy v1 partial-excerpt approvals stay on the old substring rule until a
   source adopts claims.
7. Insert RLS checks `user_id` only, so a user can attach a claim row to another
   user's `evidence_id`. This is harmless to that user because every loader
   filters on `user_id`, but consider a `WITH CHECK` that the referenced source
   belongs to the caller.
8. Claim verification is limited to the cited span and its numbers. A span must
   be verbatim and at least 12 characters, or the whole field when the field is
   shorter; a joined Skills or Metrics field counts as one field. Employer,
   tool and other entity names in a statement are not checked against the
   span, so a reviewer must catch an added name. The extraction prompt does not
   yet state the 12-character minimum, so short spans are simply rejected.
9. Numbers are compared as digits by value: thousands separators and a trailing
   percent sign are ignored, so "14%" matches "14 percent". Number words
   ("fourteen", "a dozen") are not recognized, so a number written as a word
   in a statement is not checked.

## Enablement checklist (production)

Status 2026-12-14: steps 1-3 are done. The `candidate_claims` migration was applied on 2026-12-13 (version `20261213035217`) and both flags were turned on by the owner. Steps 4 and 5 remain as the verification and watch list; the checklist stays as the reference for rollback and for other environments.

Do these in order, after the claims code and the claims prompt are merged to `main` and deployed with both flags still off. Each step that changes production needs explicit authorization.

1. **Back up and check:** confirm `candidate_claims` and `claim_extraction_usage` do not exist in production, and that `supabase/migrations/20261211170000_candidate_claims.sql` is the newest unapplied migration.
2. **Apply the migration** (Supabase CLI or SQL editor). Verify: both tables exist with RLS enabled, the two triggers exist, `reserve_claim_extraction` is executable by `authenticated` only.
3. **Set both flags in the Vercel project and redeploy** (the public one is build-time): `CLAIM_INGESTION_ENABLED=true`, `NEXT_PUBLIC_CLAIM_INGESTION_ENABLED=true`. Optionally set `CLAIM_EXTRACTION_DAILY_LIMIT` (default 20).
4. **Verify on one account:** the "Turn your projects into approved claims" notice appears; "Suggest claims" returns claims; approving one makes it appear as an approved fact in generation; editing the project returns it to needing approval; a second account cannot see the first account's claims.
5. **Watch:** error codes on the claim actions (content-free), daily-limit hits, and extraction failures for the first day.

Rollback: set both flags to false and redeploy. The tables stay dormant and nothing reads them. Do not drop the tables.

## Claims and the generation input limit

One request accepts at most 48 reviewed facts and 18,000 characters. Approved claims count twice
when they have a short statement, so about three projects with 12 claims each exceed it. Until
2026-12-16 that failed every reviewed note, email and application answer with
`400 REVIEWED_CONTEXT_TOO_LARGE`. Now, when claims exceed the limit, whole-field facts are kept,
then the best claim of each project, then the remaining claims, best match for the job post or
question first. A claim keeps both of its forms. Evidence without claims still needs a smaller
selection, as before. Rechecking approvals after a draft is not limited, because it sends nothing
to a model.
