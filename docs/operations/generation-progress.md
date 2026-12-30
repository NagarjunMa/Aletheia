# Live generation progress

Server flag `GENERATION_PROGRESS_ENABLED`, default off in code (on in Preview and, since 2026-12-30,
in production), and extension 1.0.45 or later. The extension
shows each real step of a LinkedIn note, first email or InMail as the server starts it, in place of
an elapsed timer and a time estimate.

## What the user sees

A step list under the Generate button. The newest step spins; earlier ones are ticked.

| Step code   | Line shown                                        | Reported when                                    |
| ----------- | ------------------------------------------------- | ------------------------------------------------ |
| `recipient` | Reading the recipient's profile                   | the recipient digest call starts                 |
| `company`   | Reading _site_, then what came of it              | the linked company page is read, and after       |
| `write`     | Writing from your approved claims                 | the writer call starts                           |
| `check`     | Checking every sentence against your claims       | the judge call starts                            |
| `rewrite`   | Rewriting once, with the reason                   | the one rewrite starts                           |
| `shorten`   | Shortening an answer that ran over its word limit | the shortening call starts (application answers) |
| `recheck`   | Checking the rewrite                              | the second judge call starts                     |
| `confirm`   | Confirming your claims are still approved         | the approval recheck starts, before release      |

Application answers report the same steps with their own wording ("Writing from your confirmed
projects and résumé", "Checking every sentence against your information"), because they are written
from projects and the résumé, not from approved claims. They need extension 1.0.46.

When the request ends the list collapses to one line, "Finished in N steps" (adding "with one
rewrite") or "Stopped after N steps", and can be opened again. With no reported step the panel is
hidden as before. A request that runs past two minutes says so; no time or estimate is shown. The
list is cleared with the draft it produced, for example when the user moves to another profile. The
linked page is read alongside the profile, so both of those steps can be in progress together.

## How it works

1. The extension sends `Accept: application/x-ndjson, application/json` with a generation request.
2. With the flag on, the server collects step events. Until the first one, nothing changes: a
   request that ends early (sign-in, validation, limits, version) gets its ordinary JSON reply and
   status.
3. From the first step the reply is newline-delimited JSON with status 200: one
   `{"type":"progress","step":…}` line per step, then one
   `{"type":"result","status":…,"headers":…,"body":…}` line with the real status, headers and body.
4. The service worker reads the lines inside the request's existing time limit, relays each known
   step to the popup, and rebuilds an ordinary reply from the last line. Everything after that
   (errors, retry guidance, quota headers) runs as before. A stream that ends with no result line is
   treated as a 502.

Steps come from the same points that already record content-free logs: the workflow caller reports
each model call as it starts, the cited workflows report the reason codes of a rewrite, and the
approval recheck reports itself.

## Privacy and safety

- An event holds a step code, and at most a rewrite reason (`too_long`, `unsupported`,
  `closer_claim`, `format`) or a page outcome (`used`, `unavailable`). No name, address, claim, page
  or draft text. The site name in "Reading _site_" is read by the popup from the user's own input.
- The extension accepts only known codes and never shows server text as a step.
- The popup accepts step messages only from its own background worker, for the request in flight.
- `Set-Cookie` is not copied into the result line.

## Known limits

- Not run against a live deployment. Whether Vercel delivers each line as it is written, without
  buffering, is unverified.
- Server logs for the HTTP layer show 200 for a streamed request; `generation.timing` and
  `request.complete` keep the real status.
- The older writer and verifier workflow reports its calls but not the reason for a rewrite.
- The popup's step list is covered by a browser test with a stubbed background worker and by a
  rendered image of its states. It has not been seen in a loaded extension against a real server.

Rollback: set `GENERATION_PROGRESS_ENABLED` to false and redeploy. Extension 1.0.45 then shows
"Working on your draft" with no steps.
