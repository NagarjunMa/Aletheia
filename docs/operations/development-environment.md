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

Merge the release pull request with "Create a merge commit". A rebase or squash merge gives `main`
new commit ids, so the two branches drift even when their files match (this happened on 2026-12-30);
repair it by merging `main` back into `development`.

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

## Testing the extension against a preview

The store build of the extension talks only to `aletheia.live`. To test a
preview before a release, make a development build that adds exactly one more
address:

```sh
cd ascendia-extension
node build.mjs --dev-api-origin=https://aletheia-git-development-<team>.vercel.app
```

- It is written to `ascendia-extension/dist-dev/` (git-ignored), named
  "… (Development)", and defaults to the address given. Production stays allowed.
- Load it in Chrome: `chrome://extensions` → Developer mode → **Load unpacked** →
  `ascendia-extension/dist-dev`. Copy the ID Chrome shows for it.
- In Vercel, set the **Preview** value of `CHROME_EXTENSION_IDS` to that ID and
  redeploy the preview. The ID stays the same while the folder path does.
- The address must be a plain `https` origin and cannot be production. The
  option cannot be combined with the store packaging (`--artifact-dir`), and a
  test fails if a preview address appears in the store build.

Never upload `dist-dev/` to the Chrome Web Store.

### What is not copied

- User rows, résumé files and auth users. Create test accounts in development.
- Auth settings, SMTP and OAuth providers (dashboard configuration).
- Feature flags and other Vercel variables; set Preview values as needed.
