# Evidence claim ingestion

Risk: Critical — this adds a table with row-level security, a privileged-schema
RPC and a new model call, and changes which approved text reaches generation.
Everything is behind two flags that default off.

## Contract

- `candidate_claims` stores atomic claims for one project (`evidence_id`) or
  one résumé (`resume_id`). Each row has a 12–200 character `statement`, an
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
- Extraction runs only when the user clicks "Suggest claims". Nothing is
  approved automatically. At most 12 approved and 24 total claims per source.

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
