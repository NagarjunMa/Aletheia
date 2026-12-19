# Supabase Auth email templates

These files are generated from `emails/auth.tsx` by `npm run email:export`. Do
not edit them by hand; a unit test fails when they differ from the source.

Supabase sends these emails itself, so each file is pasted into the dashboard:
**Authentication → Emails → Templates**. Set the subject, switch the editor to
source view, and paste the whole file.

| Dashboard template                       | File                    | Subject                             |
| ---------------------------------------- | ----------------------- | ----------------------------------- |
| Confirm signup                           | `confirm-signup.html`   | Confirm your email for Aletheia     |
| Reset password                           | `reset-password.html`   | Reset your Aletheia password        |
| Change email address                     | `change-email.html`     | Confirm your new email for Aletheia |
| Password changed (security notification) | `password-changed.html` | Your Aletheia password was changed  |

The password-changed notification is a separate toggle in the dashboard and is
off by default.

The logo is loaded from `https://www.aletheia.live/email/aletheia-lockup.png`,
so paste the templates only after that file is deployed.
