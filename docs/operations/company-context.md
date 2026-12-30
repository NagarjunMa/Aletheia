# Company context from a linked page

Server flag `COMPANY_CONTEXT_ENABLED`, default off in code (on in Preview and, since 2026-12-30, in
production). It only changes requests that already use the
cited LinkedIn note (`CITED_NOTES_ENABLED`) or the cited first email and InMail
(`CITED_EMAILS_ENABLED`).

## When it runs

For a person at a company that has posted no job. The user puts the company's link in the job
description box, alone or beside a short brief. The server reads that page when all of these hold:

- the box holds a link (`https://…` or `http://…`) and fewer than 25 other words. An address with
  no scheme counts only when it is all the box holds (`acme.com`) or starts with `www.`, so a line
  such as `ASP.NET` in a stack list is never read as a site. A real job description with links in it
  is used as written and nothing is read;
- the cited note or the cited first email would run for this request (their flags, an email mode
  they cover, fewer than two selected stories, no message focus), so a page is never read for a
  request that cannot cite it;
- the address is a public https page: no IP address, port, sign-in details or internal host name.

Only the first link is read, and only that one page.

## How it works

1. `fetchCompanyPage` reads the page: 5 seconds, the first 400,000 bytes, `text/html` or
   `text/plain`, at most three redirects, each checked again. Every address the host resolves to is
   checked inside the lookup the connection itself uses, so a private, loopback, link-local or
   reserved address is refused even when the name changes between check and connection. The request
   carries a generic user agent and nothing about the user.
2. `pageText` keeps the title, the meta description and the visible text, without scripts, styles,
   navigation, footers or forms, up to 12,000 characters. It reads the first 200,000 characters in
   one forward pass, so a page built to make a reader rescan it cannot hold the server.
3. One call to the digest model returns up to 6 passages that say what the company builds or offers.
   Funding, hiring, press, customer quotes and pricing are excluded by instruction. The server keeps
   a passage only when it is found word for word on one line of the page text, has at least 4 words
   and does not read like an instruction.
4. The user's brief (without the link) and the kept passages become one document, `target:company`
   for a note and `company` for an email. The link's page stands in for the job text, so the cited
   path runs as it does with no job description: an email has no requirement labels.
5. The writer cites what the company builds, then the user's approved claims. It is told never to say
   the company is hiring or has raised money, and never to state the user's ideas for the product.
6. The server adds a line for the user to replace with their own idea. A note gets
   `[Add how you would improve it.]` before the closing, only when the whole note still fits the
   limit; it never costs a claim or the greeting. An email gets
   `[Add one line: how you would improve what they have built.]` before the closing question, counted
   in the word limit. The line is the server's text: it is not judged and has no source.

The page read and the model call share 8 seconds and run alongside the recipient digest, not after
it. On any failure (page unreachable, not a text page,
nothing usable, provider error, timeout) the request continues exactly as it would without the flag.

## Records

`company_context` with `outcome` (`success`, `empty`, `failure`), `errorCode`, `keptCount`,
`droppedCount`, `pageChars` and `durationMs`. The timing event carries `companyContext: "used"`.
`cited.note.decision` and `cited.email.decision` add `company_context` and `placeholder_added`.
The address, the page and the passages are never logged.

## Known limits

- Not run against a live model. Route tests cover the wiring with the page read and the model stubbed.
- A site that draws its text with JavaScript gives only its title and meta description.
- One page only. A link to a job posting is read the same way; it is not treated as a job description.
- The extra model call is admitted with the request, as the recipient digest is, and is not charged
  work units of its own.
- The user must replace the bracketed line before sending. The extension does not flag it.

Rollback: set `COMPANY_CONTEXT_ENABLED` to false and redeploy.
