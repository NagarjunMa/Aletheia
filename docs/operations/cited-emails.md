# Cited first emails and InMail

Risk: Critical — changes the prompts and release decision for emails sent under the user's name.
Server flag `CITED_EMAILS_ENABLED`, default off. It needs `REVIEWED_DRAFTS_ENABLED` and replaces the
reviewed email workflow, so it does not need `REVIEWED_EMAIL_VERIFIER_ENABLED`.

## When it runs

First emails and founder or CEO outreach, for cold email and InMail, when every usable fact is an
approved claim and at most one story is selected. Follow-ups, clarifications and every other case keep
the existing path.

## The message

The server writes the subject ("A brief introduction"), the greeting ("Hi Cal," when the name is
corroborated by the profile, otherwise "Hi there,"), the closing question ("Would you be open to a brief
chat?") and, for cold email only, the signature. The writer writes three parts from documents with
Citations: approved claims, the user's saved motivation and goals, the job description and the
recipient's profile.

1. **Why I am writing:** one or two sentences citing something specific in the job or the profile.
2. **Pointers, most important requirement first:** one to three lines rendered by the server as
   `- Requirement: claim`. The requirement is copied word for word from the job description (or the
   profile when there is none), at most 12 words, and checked by the server. The claim is one approved
   claim in its own words, checked word for word. Each pointer uses a different claim.
3. **Closing, in a fixed shape:** "<Company> is looking for <words from the job>. I bring <the pointers'
   work, in the claims' words>. I would be grateful for the chance to help with <a problem the job names>."
   At most 45 words, or 30 in InMail, which also keeps at most two pointers.

The judge (the application judge with email rules) checks every sentence and each pointer line, quoted
with its requirement, and that the message does its job. One rewrite is allowed; a true first draft is
sent if an optional rewrite fails. Approvals are rechecked on the exact message before release.

The server drops a sentence that cites nothing, drops a pointer whose label is not in the job or that
does not use one approved claim word for word, and drops the last pointer while the message is too long.
A rewrite lists every problem at once.

In the rewrite, a pointer whose only fault is its label (not in the job description, over 12 words or
repeated) is kept as a plain bullet with its claim whole, recorded as `pointer_unlabelled`. A short job
description gives the writer little to copy a label from; before this, every pointer was dropped and the
request ended in a 502.

## Outcomes

| Finding                              | Result                                    |
| ------------------------------------ | ----------------------------------------- |
| No claim relates to the role at all  | 422, matching evidence needed             |
| Untrue or too long after the rewrite | 422, "said more than your claims support" |
| Malformed reply or a model fault     | 502, as today                             |

## Evidence

Live on 2026-12-18, 6 requests (4 for an invented candidate, a cold email and an InMail for one real
profile), rerun after each round of fixes ($1.03 in total):

- First version: none sent; one filler sentence, one bad pointer or a few extra words refused a whole email.
- After dropping those parts instead: 5 of 6 sent, but openings claimed the candidate's work "fits closely",
  and without a job description pointers were labelled with the recipient's background.
- Final full run, with the fixed opening and the skills-list closing: 3 of 6 sent, with nothing untrue
  found in the invented emails. Refused: one for repeating the job in the closing (now counted as padding,
  not untrue), one for dropping "prototype" in the skills list (the writer is now told to keep it), and the
  real InMail for running over 120 words twice. The last two fixes have not been run live.

## Evidence

Live on 2026-12-18, 6 requests (4 for an invented candidate, a cold email and an InMail for one real
profile), rerun after each round of fixes ($1.03 in total):

- First version: none sent; one filler sentence, one bad pointer or a few extra words refused a whole email.
- After dropping those parts instead: 5 of 6 sent, but openings claimed the candidate's work "fits closely",
  and without a job description pointers were labelled with the recipient's background.
- Final full run, with the fixed opening and the skills-list closing: 3 of 6 sent, with nothing untrue
  found in the invented emails. Refused: one for repeating the job in the closing (now counted as padding,
  not untrue), one for dropping "prototype" in the skills list (the writer is now told to keep it), and the
  real InMail for running over 120 words twice. The last two fixes have not been run live.

## Known limits

- InMail (80 to 120 words) is tight for this shape and can still be refused as too long.
- Follow-ups keep the old writer.
- The subject line is fixed.

Rollback: set `CITED_EMAILS_ENABLED` to false and redeploy.
