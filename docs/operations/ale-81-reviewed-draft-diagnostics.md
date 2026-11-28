# ALE-81 reviewed draft diagnostics

Risk is **Critical** because the checks run beside private candidate evidence
and model output. The change adds structured diagnostics to the existing
server-side timing event. Public errors, wording rules, evidence selection,
channel limits, and reservation handling retain their existing contracts.

## Diagnose a reviewed draft rejection

Find `generation.timing` for the generation route by `operationId` or
`requestId`. Use `deployment`, `templateVersion`, `category`, `status`, and
`durationMs` to identify the request and release. In `reviewedChecks`, `failed`
is the first rejecting check and `lastPassed` is the last completed checkpoint.
On success the record has `lastPassed: "release"`. Refund handling preserves the
original rejection. Requests that never enter reviewed post-processing have no
`reviewedChecks` field. The log schema uses fixed check names and carries no
source IDs, reviewed text, prompts, drafts, or validator messages in this field.

| Fixture failure              | Failed check       | LinkedIn last passed | Application last passed  |
| ---------------------------- | ------------------ | -------------------- | ------------------------ |
| Wrong tool                   | `tool_name`        | `tool_envelope`      | `tool_envelope`          |
| Malformed gap                | `tool_input`       | `tool_name`          | Covered by shared parser |
| Missing expected item        | `item_ids`         | `tool_input`         | `tool_input`             |
| Malformed claim              | `claim_shape`      | `tool_name`          | `tool_name`              |
| Unknown source               | `claim_source`     | `item_ids`           | `application_framing`    |
| Unsupported wording          | `claim_wording`    | `claim_source`       | `claim_source`           |
| Draft outside channel bounds | `channel_limit`    | `content_proof`      | `content_proof`          |
| Approval changes in flight   | `approval_refresh` | `channel_limit`      | `channel_limit`          |

The exact checks behind the November 24 LinkedIn `PARSE_FAILED` and application
`CLAIM_SCHEMA` at revision `340781856b7d` are still unknown. Those logs establish
that both reached the provider. The earlier pre-provider 422 came from the
legacy path.

## Synthetic baseline

The Cal fixture accepts story `evidence:ae550000-1111-4111-8111-111111111111`
and expects a draft. The Overjet impact fixture accepts
`evidence:ae800000-1111-4111-8111-111111111110` and expects a draft. The unrelated
spectrometer question in the separate batch fixture allows a gap at slot 4.
Those IDs are fictional fixture labels kept in the test code and this record.

| Input                                       | Suitable story available in provider request | Mock selected acceptable story | Server verified displayed text | Released                   |
| ------------------------------------------- | -------------------------------------------- | ------------------------------ | ------------------------------ | -------------------------- |
| Cal without hashtag, 200 cap                | Yes                                          | Yes                            | Yes                            | 195 characters             |
| Cal copied with #AI, 200 cap                | Yes                                          | Yes                            | Yes                            | 195 characters             |
| Cal without hashtag, 300 cap                | Yes                                          | Yes                            | Yes                            | 216 characters             |
| Cal copied with #AI, 300 cap                | Yes                                          | Yes                            | Yes                            | 216 characters             |
| Overjet exact impact question, with JD      | Yes                                          | Yes                            | Yes                            | 200                        |
| Overjet exact impact question, blank JD     | Yes                                          | Yes                            | Yes                            | 200                        |
| Overjet rephrased impact question, with JD  | Yes                                          | Yes                            | Yes                            | 200                        |
| Overjet rephrased impact question, blank JD | Yes                                          | Yes                            | Yes                            | 200                        |
| Overjet batch with spectrometer at slot 4   | Other slots only                             | Gap at slot 4                  | No final draft                 | 422, reservations restored |

Availability comes from the inspected provider payload, selection from the
mocked tool input, verification from server provenance, and release from the
response plus its timing event. The Cal test uses the HTTP route. Overjet uses
the application service with real preparation and final validation. These
checks establish a controlled baseline. Live Claude story choice and draft
quality remain separate from it, alongside ALE-80's hosted acceptance.

Rollback is a revert of the telemetry change. No migration or flag change is
needed.
