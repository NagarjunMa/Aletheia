# Development environment

New work is tested on a development branch and a separate development database
before it reaches production users.

## Flow

1. Branch from `development` and open the pull request against `development`.
2. Vercel builds a preview for the pull request and for `development` itself.
   Previews use the development Supabase project.
3. Test on the `development` preview.
4. Open a `development` → `main` pull request to release. Merging it deploys to
   production.

Hotfixes may still target `main`; merge `main` back into `development`
afterwards so the two do not drift.

CI runs on pull requests to both `main` and `development`.

## Environments

| Environment | Git branch                   | Supabase project             |
| ----------- | ---------------------------- | ---------------------------- |
| Production  | `main`                       | `gzmkloodyhngejchomqj`       |
| Preview     | `development`, pull requests | the development project      |
| Local       | any                          | whichever `.env.local` names |

## Development Supabase project

The development project holds the same structure as production and no
production user data.

### One-time setup

1. Create a project in the Supabase dashboard (same region as production).
   Save the database password.
2. Copy the structure from production:

   ```sh
   # .env.dev-setup is untracked; never commit connection strings.
   set -a; source .env.dev-setup; set +a
   scripts/copy-schema-to-dev.sh
   ```

   `.env.dev-setup` holds `PROD_DB_URL` and `DEV_DB_URL`, the Session pooler
   connection strings from each project's **Connect** dialog. The script reads
   structure only, refuses a development URL that names the production
   project, refuses a development database that already has tables, and ends by
   comparing object counts between the two.

3. In the development project's dashboard, under **Authentication**:
   - **URL Configuration:** set the site URL to the `development` preview URL
     and add `http://localhost:3000/**` and the Vercel preview pattern to the
     redirect URLs.
   - **Emails:** paste the templates from `supabase/templates/` if the designed
     emails are wanted. The built-in mailer is enough for testing.
   - **Providers:** Google and GitHub sign-in need their own OAuth redirect
     entries for the development project; email sign-in works without them.
4. In Vercel, set the **Preview** values of `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to the
   development project. Leave the Production values unchanged.

### Migrations

Apply every new migration to the development project first, test it there, and
apply it to production only as part of the release. Record both in the pull
request.

### What is not copied

- User rows, résumé files and auth users. Create test accounts in development.
- Auth settings, SMTP and OAuth providers (dashboard configuration).
- Feature flags and other Vercel variables; set Preview values as needed.
