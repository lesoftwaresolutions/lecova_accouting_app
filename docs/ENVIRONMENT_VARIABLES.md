# LECOVA environment variables

Names and purpose only. **No values are recorded here or anywhere in the repository.**
Set secrets in the hosting provider's secret store (for Replit: Secrets), never in a committed file.

Legend: **Secret** = must be kept private. **Public** = safe to ship in the browser/app bundle (it identifies, it does not authorise).

Since stage 11 LECOVA has one backend, the LECOVA Supabase project. The API
server (Express), its PostgreSQL database and Firebase were removed, and so were
their settings (`DATABASE_URL`, `FIREBASE_PROJECT_ID`, `STORAGE_ENCRYPTION_KEY`,
`CORS_ORIGINS`, `VITE_FIREBASE_*`, `EXPO_PUBLIC_FIREBASE_*`, `EXPO_PUBLIC_API_URL`,
`VITE_DATA_BACKEND`, `EXPO_PUBLIC_DATA_BACKEND` and the rest). If any of them are
still set in Replit Secrets they are ignored; they can be deleted there.

## Web app (`artifacts/uk-sme-accounting`)

| Name | Required | Kind | Purpose |
|---|---|---|---|
| `VITE_SUPABASE_URL` | Yes | Public | Project URL, e.g. `https://<project-ref>.supabase.co`. Without it (or the key) the app shows "Sign-in is not configured". |
| `VITE_SUPABASE_ANON_KEY` | Yes | Public | The project's publishable (`sb_publishable_…`) or anon key. Safe in the browser because Row Level Security decides access. **Never the secret or service-role key.** |
| `BASE_PATH`, `PORT` | Build/dev | Config | Existing Replit settings. |

## Mobile app (`artifacts/lecova-mobile`)

| Name | Required | Kind | Purpose |
|---|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Yes | Public | Project URL. If it or the key is missing, the app shows a "Connect LECOVA's Supabase project" screen. |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Yes | Public | The project's publishable or anon key. **Never the secret or service-role key.** |
| `EXPO_PUBLIC_DOCUMENT_READER_URL` | For receipt/statement reading | Public | Full URL of the hosted reader page (`…/ocr/engine.html`, served by the web app). Without it, uploads still work and the details are typed in by hand. |

## Edge Functions (set as Supabase function secrets)

| Name | Required | Kind | Purpose |
|---|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Set by Supabase | Public / Public / **Secret** | Provided to every function by Supabase itself. The service-role (secret) key is used only by `cleanup-uploads`. |
| `ALLOWED_ORIGINS` | At launch | Config | Comma-separated web origins allowed to call the functions from a browser (see below). |

## Hosted Supabase project (stage 10)

The project's own settings, kept in Supabase and never in this repository:

| Name | Where | Kind | Purpose |
|---|---|---|---|
| Publishable key (`sb_publishable_…`) | App builds (`VITE_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`) | Public | Recommended key for the web and phone apps. The older `anon` key also works. |
| Secret key (`sb_secret_…`) | Server-side jobs only | **Secret** | On the hosted project the functions' `SUPABASE_SERVICE_ROLE_KEY` holds this key, so the scheduled `cleanup-uploads` job must send it, alone, as `Authorization: Bearer …`. Never in an app, GitHub or chat. |
| `ALLOWED_ORIGINS` | Edge Function secret | Config | Not set yet (any website may call the functions; every call still needs a signed-in user's token). Set to the Replit web address at launch. |
| Supabase personal access token | Operator only | **Secret** | Used by Supabase's management tools to apply migrations and deploy functions. Grants access to all of the account's projects: keep it out of the repository, and revoke it when not needed. |

## Tests against the hosted project (dummy data only)

| Name | Used by | Kind | Purpose |
|---|---|---|---|
| `SUPABASE_API` | `supabase/tests/functions/*.m*s` | Config | Project URL. Default: the local stack. |
| `SQL_CMD` | same | Config | `python3 supabase/tests/tools/hosted-sql.py` for the hosted project. Default: the local database container. |
| `HOSTED_PROJECT_REF`, `SUPABASE_ACCESS_TOKEN` | `hosted-sql.py`, `hosted-test-cleanup.sh` | Config / **Secret** | Which project, and the management token. |
| `TEST_PASSWORD` | function tests, `e2e-supabase.cjs`, `native-helpers.test.mts` | **Secret** | The hosted dummy accounts' password. It is random and differs from the local one, because the hosted project is reachable from the internet. |
| `SUPABASE_HOST` | `e2e-supabase.cjs` | Config | Host name of the hosted project, used to pick out its requests. |
| `SINCE` | `hosted-test-cleanup.sh` | Config | Test run start time; only entries created since then are removed. |

## Applying changes to the hosted project (operator, with approval)

These steps use no extra settings, but each needs the owner's approval first (see `docs/LECOVA_SAFE_DEVELOPMENT_GUIDELINES.md`). Make a backup before step 1 (`docs/BACKUP_AND_RESTORE.md`).

1. **Database:** `supabase db push` applies the migrations in `supabase/migrations/` that the project does not have yet. To see which those are first, run `supabase migration list`. `20261227130000_review_fixes.sql` (PR #1 review) is not on the hosted project yet; its rollback is `supabase/snippets/rollback-20261227130000_review_fixes.sql`.
2. **Edge Functions:** the bundles are generated and not committed, so build them before every deploy:
   ```bash
   pnpm --filter @workspace/edge-functions run build
   supabase functions deploy reports exports documents-intake cleanup-uploads
   ```
   Keep `verify_jwt` as in `supabase/config.jsonc`: on for all functions except `cleanup-uploads`, which checks the secret key in its own code.
3. **Sign-in settings** are not in the repository's migrations. Set them in the dashboard (Authentication):
   - site address and return addresses;
   - minimum password length 8, matching both apps and `supabase/config.jsonc`;
   - custom SMTP;
   - the "before user created" hook pointing at `public.hook_before_user_created`.
