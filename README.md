# Aletheia — Evidence-Backed Drafts for Professional Outreach

Aletheia helps professionals draft LinkedIn connection notes, first emails, InMail and job application answers from context they choose. Users review and edit every draft before sending. A draft may only state what the user has entered or approved: the server writes from the user's reviewed projects, résumé and claims, checks the exact final text against those sources, and refuses or flags what it cannot support.

**Pipeline:** feature branch → PR to `development` (CI + Vercel preview) → release PR `development` → `main` → Vercel deploys production.
**License:** MIT

---

## Quick Start

```bash
git clone <repository-url>
cd aletheia
npm ci
cp .env.local.example .env.local   # fill in required values (see below)
npm run dev                         # or: make dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Architecture

```
Chrome Extension (MV3)                  Next.js Web App
  background/service-worker.js            app/auth/        ← login, register, OAuth
  content/linkedin-reader.js              app/dashboard/   ← usage, activity, setup checklist
  content/auto-filler.js                  app/profile/     ← résumé, projects, claims review
  popup/ (side panel UI)                  app/settings/    ← preferences
  settings/                               app/install, demo, status, privacy, terms
         │ Bearer token                          │ Cookie auth
         ▼                                       ▼
         Next.js Server (Vercel)
           proxy.ts              ← auth refresh, security headers, CSP
           app/api/extension/
             generate/           ← POST  core generation endpoint (JSON or streamed steps)
             feedback/           ← POST  approval/rejection + style learning
             evidence/           ← GET   reviewed evidence for the picker
             config/             ← GET   user config for extension
             session/            ← GET   cookie → token bridge
             version/            ← GET   app + extension versions
           app/api/{auth/me,feedback,health,billing,resumes,profile,dashboard,settings}/
           app/api/internal/     ← daily cron jobs (cleanup, digests), CRON_SECRET only
           modules/              ← outreach, grounding, application-answer,
                                   candidate-context, dashboard, refund-review
                 │
        ┌────────┼────────┬─────────┐
        ▼        ▼        ▼         ▼
   Supabase  Anthropic  Sentry   Resend
   (DB+Auth) (Claude)   (errors) (email)
```

---

## Project Structure

```
aletheia/
├── app/
│   ├── api/
│   │   ├── extension/{generate,feedback,evidence,config,session,version}/
│   │   │   ├── route.ts        ← HTTP handler
│   │   │   ├── schema.ts       ← Zod schema (imported by route + tests)
│   │   │   └── route.test.ts   ← schema + handler tests
│   │   ├── {auth/me,feedback,health,billing,resumes,profile,dashboard,settings,admin}/
│   │   └── internal/{quality,refunds,resumes}/   ← cron routes
│   ├── auth/{login,register,callback,forgot-password,reset-password}/
│   ├── {dashboard,settings,profile,install,demo,status}/
│   ├── privacy/page.tsx, terms/page.tsx
│   └── layout.tsx, page.tsx, providers.tsx
│
├── modules/                     ← domain / application / infrastructure per area
│   ├── outreach/                ← generation service, admission, Anthropic repository
│   ├── grounding/               ← cited notes, emails and answers; understood answers;
│   │                              reviewed writer and verifier; meaning rules
│   ├── application-answer/      ← job application question handling
│   ├── candidate-context/       ← evidence, claims, career understanding
│   ├── dashboard/               ← activity metrics
│   └── refund-review/           ← refund queue and receipts
│
├── ascendia-extension/          ← Chrome MV3 extension (separate package)
│   ├── background/              ← service worker, auth, generation core
│   ├── content/                 ← LinkedIn reader, auto-filler, auth bridge
│   ├── popup/, settings/        ← side panel UI and settings page
│   ├── lib/                     ← logger, API origin, generation stream
│   ├── build.mjs                ← esbuild bundle (dist/, or dist-dev/ for a preview build)
│   └── manifest.json
│
├── components/
│   ├── landing/                 ← landing page sections
│   └── ShaderBackground.tsx     ← full-viewport evergreen gradient backdrop
│
├── lib/
│   ├── ai/
│   │   ├── prompts/             ← prompt builders, escaping, injection heuristic
│   │   ├── sanitizer.ts         ← sanitizeAIOutput() — content + safety filtering
│   │   ├── ai-fingerprint-detector.ts  ← style inspection
│   │   ├── claim-extraction.ts, claim-judge.ts, career-section.ts
│   │   └── style-analyzer.ts    ← analyzeStyle() + mergeStylePatterns()
│   ├── supabase/{client.ts,server.ts}
│   ├── database/types.ts        ← generated Supabase types
│   ├── logger.ts, logging-core.ts   ← Pino → stdout, redaction and code-only fields
│   ├── logger.edge.ts           ← proxy-compatible logger (proxy only)
│   ├── request-trace.ts         ← per-request timeline and root cause
│   ├── rule-records.ts          ← stored rule codes per generation request
│   └── cors.ts
│
├── supabase/migrations/         ← SQL migrations (timestamp_description.sql)
├── scripts/                     ← extension ZIP, request trace, policy check
├── e2e/                         ← Playwright tests
├── docs/
│   ├── agents/engineering-guide.md  ← canonical engineering conventions
│   ├── operations/              ← one contract per feature: flags, rollout, rollback
│   └── progress.txt             ← implementation and decision log
├── proxy.ts                     ← auth session refresh + security headers + CSP nonce
├── Makefile
└── AGENTS.md / CLAUDE.md        ← thin agent-tool entry points
```

---

## Environment Variables

Copy `.env.local.example` to `.env.local`.

### Required

| Variable                        | Where                                                  |
| ------------------------------- | ------------------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`      | Supabase → Settings → API                              |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Settings → API                              |
| `SUPABASE_SERVICE_ROLE_KEY`     | Supabase → Settings → API (server-only)                |
| `ANTHROPIC_API_KEY`             | [console.anthropic.com](https://console.anthropic.com) |

### Optional

| Variable                                       | Default                       | Purpose                                                              |
| ---------------------------------------------- | ----------------------------- | -------------------------------------------------------------------- |
| `NEXT_PUBLIC_APP_URL`                          | —                             | Canonical app URL (CORS allow-list)                                  |
| `CHROME_EXTENSION_ID` / `CHROME_EXTENSION_IDS` | —                             | Extension ids allowed to exchange a web session for a token          |
| `CRON_SECRET`                                  | —                             | Bearer secret for `app/api/internal/*`; cron jobs refuse without it  |
| `LOG_LEVEL`                                    | `debug` (dev) / `info` (prod) | Pino log level                                                       |
| `NEXT_PUBLIC_SENTRY_DSN` / `SENTRY_DSN`        | —                             | Sentry browser and server errors                                     |
| `RESEND_API_KEY` / `TRANSACTIONAL_EMAIL_FROM`  | —                             | Transactional email                                                  |
| `EXTENSION_DAILY_LIMIT`                        | `30`                          | Generation requests per user per day                                 |
| `GENERATION_BURST_LIMIT`                       | `6`                           | Generation starts per user per ten minutes                           |
| `GENERATION_WORK_UNIT_LIMIT`                   | `60`                          | Output-budget work units per user per 24 hours                       |
| `CREDIT_BILLING_ENABLED`                       | `false`                       | Enforce credit debits for generation                                 |
| `CREDIT_BILLING_UNLIMITED_EMAILS`              | —                             | Comma-separated verified emails that bypass credit debits in testing |
| `NEXT_TELEMETRY_DISABLED`                      | —                             | Set `1` to opt out of Next.js telemetry                              |

### Feature flags

Every flag defaults to off in code. A flag takes effect at build time on Vercel, so changing one needs a redeploy. Each has a contract in `docs/operations/` covering behavior, rollout and rollback.

| Flag                                                         | What it turns on                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `REVIEWED_DRAFTS_ENABLED`                                    | Drafts written only from facts the user reviewed                                 |
| `REVIEWED_WRITER_VERIFIER_ENABLED`                           | Writer plus verifier workflow for notes and answers                              |
| `CLAIM_INGESTION_ENABLED` (+ `NEXT_PUBLIC_` twin)            | Extract atomic claims from a project or résumé for the user to approve           |
| `AUTO_CLAIMS_ENABLED`                                        | Judge extracted claims and approve only faithful ones                            |
| `CITED_NOTES_ENABLED`                                        | LinkedIn notes built from approved claims with citations and one judge           |
| `CITED_EMAILS_ENABLED`                                       | First emails and InMail built from approved claims                               |
| `CITED_ANSWERS_ENABLED`                                      | Application answers (up to five questions) from approved claims                  |
| `CAREER_UNDERSTANDING_ENABLED`, `UNDERSTOOD_ANSWERS_ENABLED` | Answers written from confirmed projects and résumé in full, judged by meaning    |
| `COMPANY_CONTEXT_ENABLED`                                    | Read the page linked in the job description box and cite what the company builds |
| `GENERATION_PROGRESS_ENABLED`                                | Stream each real server step to the extension                                    |
| `MEANING_RULES_FLAG_ONLY`                                    | List of wording rules (or `all`) that flag a match without blocking              |
| `RULE_RECORDS_ENABLED`                                       | Store each generation request's rule codes (no user or request id)               |
| `NEXT_PUBLIC_RESUME_DIRECT_UPLOAD_ENABLED`                   | Direct résumé upload to private storage                                          |
| `WELCOME_EMAIL_ENABLED`, `RECIPIENT_DIGEST_ENABLED`          | Welcome email; recipient digest for notes                                        |
| `REFUND_REVIEW_ENABLED`, `RHETORICAL_PLANS_ENABLED`          | Refund review queue; constrained rhetorical plans                                |

---

## Development Commands

```bash
make help          # list all targets
make install       # install deps + initialize husky hooks
make setup         # install + env check
make dev           # start dev server on :3000
make build         # production build
make lint          # ESLint
make type-check    # tsc --noEmit
make format        # Prettier write
make test          # unit tests, single run
make guardrails    # guardrail tests (mandatory before lib/ai/ PRs)
make e2e-smoke     # Playwright @smoke tests (local server, no real APIs)
make e2e           # Run all Playwright E2E tests
make ci            # full pipeline: audit → lint → type-check → test → guardrails → build
make test-ext      # extension unit + integration tests
make extension-ci  # the extension audit and validation that CI runs
make build-ext     # extension esbuild → ascendia-extension/dist/
make clean         # rm -rf .next coverage node_modules/.cache
```

```bash
npm run build:extension   # build local Chrome Web Store upload artifact
                          # → ascendia-extension/dist/aletheia-extension.zip
npm run trace -- --env preview   # print a request's timeline and root cause from Vercel logs
npm run policy:check             # validate the engineering policy installation
```

See `Makefile` for every target.

---

## AI Pipeline

Every draft comes from `POST /api/extension/generate`. The rule that shapes the pipeline: a draft states only what the user entered or approved, and the check is on meaning, not on matching wording.

### 1 — Admission

Before any model call the server reserves a daily slot and checks one active generation per user, a burst limit and a 24-hour work budget. Admission fails closed: if the database check fails, the request is refused without calling the model. See `docs/operations/generation-admission.md`.

### 2 — Sources

The request is built from sources the user owns and has reviewed: confirmed projects, the résumé, approved claims, saved motivation, the selected profile or post, and the job description. With company context on, the page linked in the job description box is read under strict bounds. All user input is escaped with `escapeForXmlTag()` and screened by an injection heuristic before it reaches a prompt.

### 3 — Writing and checking

Which path runs depends on the category and the flags that are on:

| Output                     | Path                                                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| LinkedIn connection note   | Cited note: built from approved claims with citations, read by one judge                                                                      |
| First email, InMail        | Cited email: reason, requirement pointers and closing from approved claims                                                                    |
| Application answers        | Understood answers: written from the user's information in full, judged by meaning, returned with what to check instead of refusing the batch |
| Any of the above, fallback | Reviewed writer and verifier, then the earlier reviewed-draft and legacy paths                                                                |

Models are constants in `modules/outreach/infrastructure/anthropic.repository.ts`; never hardcode a model string elsewhere. Every model call has a timeout.

### 4 — Final validation

The exact final text is sanitized (`lib/ai/sanitizer.ts`: HTML stripping, PII redaction, injection and unsafe-content refusal), inspected for style without rewriting facts, validated against its sources, and held to the channel limit. A note is never truncated to fit. Invalid output fails with fair compensation; there is no hidden repair call.

| Category              | Format                   | Limit                           |
| --------------------- | ------------------------ | ------------------------------- |
| `linkedin_connection` | Plain text               | 300 characters (200 on request) |
| `cold_email`          | JSON `{ subject, body }` | Word limit per email mode       |
| `linkedin_inmail`     | JSON `{ subject, body }` | Word limit per email mode       |
| `yc_application`      | Up to five answers       | Word range per answer           |

### 5 — Root cause for every request

Each request records an ordered timeline of its own stages and names the first event that stopped it: the `request.trace` log event, the `X-Aletheia-Cause` response header, and `npm run trace`. Every rule logs a fixed name, never user text. Wording rules can be switched one by one from blocking to flag only, and rule codes can be stored for later analysis. See `docs/operations/rule-codes.md`.

### 6 — Style learning (feedback loop)

`POST /api/extension/feedback` synchronously inserts the `user_feedback` row, returns 200, then runs `analyzeStyle()` + `mergeStylePatterns()` fire-and-forget. Approved examples shape future prompts; they never override source support.

Each generate response includes `evalMetadata` (prompt version, model, category, timing, token counts). The extension echoes it back with feedback so results can be compared per prompt version.

---

## Database

Supabase (PostgreSQL + Auth). Row level security is on for every table.

**Main tables:**

| Table                                                            | Purpose                                                          |
| ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| `profiles`, `user_preferences`                                   | Account data, settings, learned style patterns                   |
| `user_resumes`, `resume_uploads`                                 | Résumés and the quarantined direct-upload pipeline               |
| `candidate_evidence`, `candidate_claims`, `candidate_profiles`   | Projects, approved atomic claims, application profile            |
| `candidate_understanding`, `understanding_build_usage`           | Stored career sections per source, and their daily build limit   |
| `generated_drafts`, `user_feedback`                              | Drafts and thumbs-up/down feedback with eval metadata            |
| `generation_daily_reservations`, `generation_admission_state`    | Admission: daily slots, burst and work budgets                   |
| `extension_rate_limits`, `public_feedback_limits`                | Fail-closed rate limits                                          |
| `user_credit_accounts`, `credit_ledger`                          | Credit billing                                                   |
| `refund_review_cases`, `refund_review_events`, `refund_receipts` | Refund review and receipts                                       |
| `dashboard_generation_activity`, `dashboard_activity_coverage`   | Dashboard metrics                                                |
| `generation_rule_records`                                        | Rule codes per generation request; server-only, 90-day retention |

**Migrations:** files in `supabase/migrations/` are named `<timestamp>_<description>.sql`. Apply a new migration to the development project first and to production only as part of a release. See `docs/operations/development-environment.md`.

**Regenerate TypeScript types:**

```bash
npx supabase gen types typescript --linked > lib/database/types.ts
```

Do not hand-edit `lib/database/types.ts`.

**RLS:** use `createClient()` (anon) for user queries. Only use `createStatelessServiceClient()` (service role) for background jobs.

---

## Extension Development

The Chrome extension lives in `ascendia-extension/` — separate codebase.

**Load in Chrome (developer):**

1. `chrome://extensions`
2. Enable "Developer mode" (top right)
3. Run `make build-ext`, then "Load unpacked" → select `ascendia-extension/dist/`

**Install in Chrome (end user):**

1. Visit the deployed app and click **Get Aletheia on Chrome**.
2. Install Aletheia from the official Chrome Web Store listing.
3. Sign in, add a résumé and projects, and review the claims in the dashboard.

The Chrome Web Store upload artifact is generated by `scripts/build-extension-zip.mjs`:

- Manual: run `npm ci` and `npm ci --prefix ascendia-extension`, then `npm run build:extension`. The ZIP uses the same bundled Chrome entry points as the unpacked build.

The zip is **gitignored** and written to `ascendia-extension/dist/`; it is not served by the web app. Version metadata exposed at `GET /api/extension/version` reports app version, extension version, commit SHA, and the configured Chrome Web Store URL.

**Key files:**

| File                              | Role                                                              |
| --------------------------------- | ----------------------------------------------------------------- |
| `background/service-worker.js`    | Routes popup messages: generate, auth, logout                     |
| `background/auth-core.js`         | Token lifecycle, session bridge, 20-min proactive refresh         |
| `background/generation-core.js`   | Request building, error and root-cause handling                   |
| `lib/generation-stream.js`        | Reads the streamed step list from the server                      |
| `popup/generation-progress.js`    | Shows each real generation step                                   |
| `content/linkedin-reader.js`      | Reads LinkedIn profile via `innerText`                            |
| `content/auto-filler.js`          | Fills LinkedIn compose box with generated draft                   |
| `popup/popup.js`                  | Main UI — triggers generation, captures feedback                  |
| `popup/popup-core.js`             | Pure functions: parsing, payload building, char counts            |
| `scripts/build-extension-zip.mjs` | jszip pipeline → `ascendia-extension/dist/aletheia-extension.zip` |

**Session bridge:** Extension uses a Bearer token. On first use, it exchanges the web-app session through `GET /api/extension/session`, stores the result in `chrome.storage.local`, and refreshes proactively every 20 minutes. A failed generation follows one bounded recovery path: silent web-app session exchange, one interactive sign-in, then one final generation retry. Session failures expose only stable `AUTH_*` / `SESSION_*` codes, never token or cookie data.

**Auth recovery workaround:** In the same Chrome profile, open `https://www.aletheia.live` and sign in. If the extension still shows a stale connection, disconnect it, select **Connect to Aletheia**, and retry only after it reports connected.

**Host permissions:** `www.linkedin.com`, `app.apollo.io`, `www.aletheia.live`, `aletheia.live`. The store build reaches production only.

**Development build:** to test against a preview, build a copy that may also reach exactly one preview address, then load `ascendia-extension/dist-dev/` unpacked. Never upload `dist-dev/` to the store.

```bash
cd ascendia-extension && node build.mjs --dev-api-origin=https://<preview-host>
```

Every extension change needs a version bump in `manifest.json` and `package.json`; CI checks it. Rebuild and reload after any change: `chrome://extensions` → refresh icon on the extension card.

---

## Testing

As of 2026-12-30: about 5,300 server unit tests, 17 guardrail tests and 468 extension tests, co-located with source, plus Playwright browser tests in `e2e/`.

### Unit tests — `make test`

| Test file                       | Coverage                                                              |
| ------------------------------- | --------------------------------------------------------------------- |
| `lib/ai/*.test.ts`              | Sanitizer, style inspection, prompt builders, claim extraction, judge |
| `modules/**/*.test.ts`          | Generation paths, grounding checks, admission, billing, refunds       |
| `app/api/**/*.test.ts`          | Auth guards, CORS, schemas, route handlers                            |
| `supabase/migrations/*.test.ts` | Migration contracts (RLS, grants, security-definer functions)         |
| `__tests__/helpers/`            | Module mocks for Supabase + Anthropic                                 |

Unit tests never call a real external API.

### Guardrail tests — `make guardrails`

Mandatory before any PR touching `lib/ai/`. Adversarial inputs: XSS, SQL injection, command injection, PII, hate speech and violence (including obfuscated forms), and prompt-injection phrasing.

### E2E tests — `make e2e-smoke`

Playwright, Chromium, `@smoke` tag. No real APIs. Safe with dummy env vars.

### Extension tests — `make test-ext`

Run from `ascendia-extension/`. Covers auth, profile extraction, popup logic, the generation stream and the full generate flow with `chrome.*` API mocks.

### Schemas in `schema.ts`

Each API route has a `schema.ts` sibling exporting the Zod schema, imported by both `route.ts` and `route.test.ts`. This keeps tests free of Next.js routing constraints.

---

## CI/CD & Local Hooks

Two long-lived branches. Vercel deploys `main` to production and `development` to a preview backed by a separate development Supabase project.

```
feature/* → PR to development
              ├── ci.yml  (no real APIs)
              │     Lint & Type Check: policy check, dependency audit, tsc, ESLint
              │     Unit Tests: unit tests with coverage gate, guardrails, database contracts
              │     Extension Security & Build: version bump, audit, extension tests, build
              │     Smoke Test & Health Check: next build, health check, browser smoke checks
              ├── engineering-policy.yml  (PR description: risk tier + verification evidence)
              └── Vercel preview

development → release PR to main  (merge with "Create a merge commit")
              └── Vercel deploys → production
```

Hotfixes may target `main` directly; merge `main` back into `development` afterwards.

**Release checklist:** apply new migrations to production, merge the release PR, set any new flags in Vercel production and redeploy, then publish the extension to the Chrome Web Store if its version changed. Details: `docs/operations/development-environment.md`.

**Branch protection on `main`:** the `ci.yml` checks must pass before merge.

**PR description:** must include `Risk: <tier> — <reason>` and a Verification section with at least one `Passed:`, `Failed:`, `Blocked:` or `Not run:` line.

**Husky pre-commit:** lint-staged formats and fixes staged files, then the hook runs the policy check, lint, type-check, unit tests, guardrails and a production build. Extension changes additionally run the version policy, the extension CI target and ZIP packaging.

---

## Adding a Feature

1. Branch from the latest `development`.
2. Create `schema.ts` next to the route with your Zod schema (never inline in `route.ts`), then `route.ts` and `route.test.ts` importing from it.
3. Put new behavior behind a server flag that defaults to off, and write its contract in `docs/operations/`.
4. Give each new stage and rule its own fixed log code (see `docs/operations/rule-codes.md`). Never log user text.
5. For any `lib/ai/` change: update `lib/ai/*.test.ts` and the guardrail tests.
6. Run `make ci` — all checks must pass locally.
7. Open the PR against `development`.

Full conventions are in `docs/agents/engineering-guide.md`.

---

## Security Hardening

28 production-readiness issues were reviewed across four tiers. See
`docs/audits/production-readiness-evaluation.md` for the historical audit.

### Tier 1 — Critical Security

| Measure                         | Implementation                                      | File                     |
| ------------------------------- | --------------------------------------------------- | ------------------------ |
| **Fail-closed rate limiting**   | Supabase RPC failure = denied. 1-min retry window.  | `route.ts`               |
| **Claude API timeout**          | 30s timeout on `messages.create()`. Explicit `504`. | `route.ts`               |
| **Session endpoint rate limit** | In-memory sliding window: 20 req/min/IP.            | `session/route.ts`       |
| **Prompt injection defense**    | `escapeForXmlTag()` on all user inputs.             | `linkedin-connection.ts` |

### Tier 2 — Security & Quality

| Measure                           | Implementation                                                       | File                     |
| --------------------------------- | -------------------------------------------------------------------- | ------------------------ |
| **Nonce-based CSP**               | `'nonce-{nonce}' 'strict-dynamic'` per request via `x-nonce` header. | `proxy.ts`, `layout.tsx` |
| **Anthropic 401 → 502**           | Upstream auth failure returns 502 Bad Gateway.                       | `route.ts`               |
| **Context-aware email redaction** | Emails preserved in cold email, redacted on LinkedIn.                | `sanitizer.ts`           |

### Tier 3 — Hardening

| Measure                   | Implementation                                                        | File        |
| ------------------------- | --------------------------------------------------------------------- | ----------- |
| **CORS**                  | No `*` for null-origin. Extensions send `chrome-extension://` origin. | `cors.ts`   |
| **Zod error details**     | 400 responses include `details: [{ field, message }]`.                | `route.ts`  |
| **Model string constant** | Single `CLAUDE_MODEL` constant.                                       | `route.ts`  |
| **Schema input limits**   | `profileUrl.max(2048)`, `resume.max(50k)`, `jd.max(20k)`.             | `schema.ts` |

### Tier 4 — MVP Right-Sizing (Phase 24)

Removed measurement theater while keeping the core product moat. See
`docs/audits/strategic-deletion.md`.

- AI pipeline LoC: 1,688 → 1,097 (-35%)
- Deps removed: 16 packages (zustand, react-query, OTel, Loki, PostHog, DOMPurify, webpack polyfills, pino-pretty)
- CI workflows: 3 → 1
- All moat preserved: prompt grounding, style learning, scraper, fail-closed rate limit, prompt escape, 30s timeout, Zod validation.

### Tier 5 — Anti-Phishing Trust Surface (Phase 29)

Triggered by Google Safe Browsing flagging `aletheia.live`. Added legal pages
(`app/privacy/page.tsx`, `app/terms/page.tsx`) with LinkedIn trademark
disclaimer, founder note with real identity (`components/landing/FounderNote.tsx`),
LinkedIn non-affiliation line in the footer, domain unified to `aletheia.live`,
and fabricated metric copy stripped from landing/auth/metadata.
Historical security and production-readiness records live in `docs/audits/`.

---

## Design System (web + extension)

Single visual language across landing, auth, dashboard, profile, settings, privacy, terms, and the Chrome extension popup + settings page.

**Background — `components/ShaderBackground.tsx`**

- Layered CSS radial gradients with a restrained animated drift and grain overlay.
- Palette: `#020403` canvas, `#091814` and `#1E4938` surfaces, `#285D49` action, `#367960` hover, `#78B49B` highlight/focus, `#F7FAF9` text, and `#AEBDB7` muted text.
- Mounted fixed (`inset:0`, `z-index:-1`) so all sections sit translucent above it.
- Extension popup + settings use a static radial-gradient approximation of the same palette (no WebGL inside the popup to keep the bundle light).

**Typography**

- Body/UI: **DM Sans**. Editorial display: **Cormorant Garamond**. Brand mark: **Flaviotte** (`public/fonts/Flaviotte.woff2`).
- Registered in `app/layout.tsx` as `--font-dm-sans`, `--font-cormorant`, and `--font-flaviotte`.
- Flaviotte is intentionally reserved for the Aletheia wordmark rather than long-form copy or interface controls.
- Extension mirrors the font via `@font-face` in `popup/popup.css` + `settings/settings.css`, sourcing `ascendia-extension/assets/fonts/Flaviotte.{woff2,woff}`.

**Primary CTA — `.btn-primary`**

- Deep Phthalo gradient `#1E4938 → #285D49`, restrained white rim, white label, and the shared 12px radius.
- Hover: bottom-up green ambient wash, one restrained white light pass, and a 1px lift without persistent decorative motion.
- `:active` 0.985 scale snap, `:focus-visible` double-ring outline, `prefers-reduced-motion` static fallback.

**Navbar glass — GSAP ScrollTrigger**

- Transparent over hero, crosses to `rgba(5,31,32,0.45)` + 18px backdrop blur + mint-tinted bottom border + soft shadow at ≥95% scroll progress past hero. Reverses on scroll-up.
- Mobile menu uses an orchestrated GSAP timeline pair (open `expo.out` + close `elastic.out(1, 0.45)`) rather than `framer-motion AnimatePresence`.

---

## Key Conventions

| Rule                       | Detail                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
| Supabase client            | `createClient()` = browser; `createStatelessServiceClient()` = server/admin. Never mix.                |
| Zod schemas                | Always in `schema.ts` — not inline in `route.ts`                                                       |
| SDK instantiation          | Lazy factory functions only — no module-level instances (breaks Vercel edge cold starts).              |
| Style learning / analytics | Fire-and-forget. Never `await` in generate response path.                                              |
| Logging                    | `createLogger('module')` from `lib/logger.ts`. No `console.log`. Middleware uses `lib/logger.edge.ts`. |
| API errors                 | Return `{ error: string, code?: string, details?: Array }` with correct HTTP status.                   |
| Security headers           | Via `proxy.ts` only — not ad-hoc in routes.                                                            |
| RLS                        | Never bypass with service role for user-facing queries.                                                |

---

## Monitoring & Health

| System            | Trigger          | Endpoint / check                                                      |
| ----------------- | ---------------- | --------------------------------------------------------------------- |
| **Health check**  | Always on        | `GET /api/health`                                                     |
| **Version**       | Always on        | `GET /api/extension/version`, `/status`                               |
| **Pino logging**  | Always on        | JSON to stdout → Vercel function logs; codes only, no content         |
| **Request trace** | Always on        | `request.trace` event, `X-Aletheia-Cause` header, `npm run trace`     |
| **Rule records**  | Flag             | `generation_rule_records` table (see `docs/operations/rule-codes.md`) |
| **Sentry**        | Set `SENTRY_DSN` | Client + server + edge error tracking                                 |

Logs never contain drafts, questions, profile text, prompts, tokens or email addresses. Vercel's Hobby plan keeps function logs for a short time, which is why rule codes can be stored in the database.
