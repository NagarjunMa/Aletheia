# Credit pricing

Risk: Critical — changes what a request debits from a user's credit balance.

`CREDIT_BILLING_ENABLED` stays off, so nothing is charged in production until it is turned on.
No migration: `reserve_generation_credits` already takes the cost from the server.

## Prices

| Action                             | Credits                                                     |
| ---------------------------------- | ----------------------------------------------------------- |
| LinkedIn connection note           | 2                                                           |
| Cold email or InMail               | 3                                                           |
| Application answers                | 2 for each question in the request (1 to 5 questions)       |
| Application answers, old extension | 4 for the request, whatever the number of questions         |
| Creating claims for a project      | free, 10 runs a user a day (`CLAIM_EXTRACTION_DAILY_LIMIT`) |
| A draft that fails after the debit | refunded in full                                            |

A new account gets 40 credits once. That covers 10 notes, 3 emails and one five-question
application (39 credits). A test in `lib/billing/credits.test.ts` keeps this true.

Packs (no checkout exists yet): Starter $5 for 60, Plus $7 for 100, Pro $20 for 350.

## Why these numbers

Estimated model cost, from two measured runs in `ale-85-shared-verification.md` and the replays:
a note about 4 cents (up to 10 with a rewrite), an email or InMail about 6, an application
answer about 4 a question, a claims run about 4. **These are estimates. Token use is not
stored, so compare one week of provider spend with the dashboard request counts before
relying on them.**

- One credit covers about 2 cents of cost. The cheapest pack credit sells for 5.7 cents.
- A five-question application for a flat 4 credits cost up to 20 cents, so it is priced by question.
- Pro at 500 credits sold a credit for 4 cents, below the worst-case cost of 5.

## Old extensions

Extensions before 1.0.42 show "4 credits" on the application button. The server reads the
extension version (`applicationAnswerContract`) and charges those requests the flat 4, so
nobody pays more than the button said. One question from an old extension costs 4, not 2.
Raise `MINIMUM_SUPPORTED_EXTENSION_VERSION` to 1.0.42 after it is published to end the flat price.

## Order for turning billing on

1. Merge this change. Billing stays off.
2. Publish extension 1.0.42 to the Chrome Web Store and set `CHROME_WEB_STORE_PUBLISHED_VERSION`.
3. Raise `MINIMUM_SUPPORTED_EXTENSION_VERSION` to 1.0.42, so every request pays the price the
   site states. Until then a single question from an older extension costs 4, not the 2 on the
   pricing page.
4. Only then set `CREDIT_BILLING_ENABLED=true`.

A request that costs more than the balance is refused with the cost and the balance, and for
application answers the number of questions the balance covers. Nothing can be bought until
checkout exists, so a user who uses all 40 credits cannot continue.

## Known gaps

- The server trusts the extension version header. A caller that sends an older version, or
  none, pays the flat 4 for up to five questions. Nobody is overcharged, but it is a way to
  underpay until the minimum supported version is raised to 1.0.42.
- The response check accepts either price for a request; it cannot tell which one the caller's
  version should have paid.
- With the default of 10 claims runs a day, "Create claims" for more than 10 projects stops at
  the limit and the rest wait until the next day.

- The debit is for every question sent. A request either returns all answers or fails and is
  refunded in full; there is no partial refund.
- A user with fewer credits than the request costs gets `INSUFFICIENT_CREDITS` even if a
  smaller request would fit. The extension does not show the balance next to the price.
- Claims runs are free and limited only by the daily cap. A production
  `CLAIM_EXTRACTION_DAILY_LIMIT` setting overrides the new default of 10.
- No checkout. `apply_credit_purchase` exists, but nothing calls it.
- The packaged-extension browser spec for the new label could not run locally; CI runs it.

## Rollback

Revert the commit. Ledger rows keep the amount that was debited, and refunds use that stored
amount, so earlier debits stay correct under either price list.
