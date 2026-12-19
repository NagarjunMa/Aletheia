# Branded emails

Shared email design, the welcome email, and the Supabase Auth templates.

## What exists

- `emails/` holds React Email components. `components/Layout.tsx` is the shared
  frame: logo, card, sign-off ("With regards, The Aletheia team") and footer.
- `emails/welcome.tsx` is the welcome email. The app sends it through Resend.
- `emails/auth.tsx` holds the account emails Supabase sends: confirm signup,
  reset password, change email and password changed. `npm run email:export`
  writes them to `supabase/templates/`; see the README there for pasting them
  into the dashboard.
- `public/email/aletheia-lockup.png` is the logo. Email clients do not load
  SVG or custom fonts, so the Flaviotte wordmark is an image.
- `npm run email:preview` opens the React Email preview on port 3030.

## Welcome email

`app/auth/callback/route.ts` calls `sendWelcomeEmail` after the response is
sent, when an email confirmation or OAuth sign-in completes.

It sends only when all of these hold:

- `WELCOME_EMAIL_ENABLED=true` (default off)
- the account has a confirmed email
- the account was created in the last 7 days
- `app_metadata.welcome_email_sent_at` is not set

The account is marked before the send, and the Resend idempotency key is
`welcome/<user id>`, so an account gets at most one welcome email. A failed
send is logged and not retried. Logs carry codes and a truncated user id only.

Known gap: if Supabase email confirmation is turned off, a password sign-up
never reaches the callback and gets no welcome email.

## Environment

| Variable                   | Purpose                                                 |
| -------------------------- | ------------------------------------------------------- |
| `WELCOME_EMAIL_ENABLED`    | `true` turns the welcome email on. Default off.         |
| `TRANSACTIONAL_EMAIL_FROM` | Sender, for example `Aletheia <no-reply@aletheia.live>` |
| `RESEND_API_KEY`           | Resend key with sending access                          |

## Enabling in production

1. Deploy, so the logo is served.
2. Paste the Supabase templates (see `supabase/templates/README.md`).
3. Set `TRANSACTIONAL_EMAIL_FROM` and `WELCOME_EMAIL_ENABLED=true`, then
   redeploy.

Rollback: unset `WELCOME_EMAIL_ENABLED` and redeploy. The Supabase templates
are restored from the dashboard's "Reset to default".

## Not included

Monthly product updates need an opt-in, an unsubscribe link and a postal
address, and are not built.
