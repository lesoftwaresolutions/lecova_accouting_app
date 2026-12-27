# LECOVA environment variables

Names and purpose only. **No values are recorded here or anywhere in the repository.**
Set secrets in the hosting provider's secret store (for Replit: Secrets), never in a committed file.

Legend: **Secret** = must be kept private. **Public** = safe to ship in the browser/app bundle (it identifies, it does not authorise).

## API server (`artifacts/api-server`)

| Name | Required | Kind | Purpose / default |
|---|---|---|---|
| `DATABASE_URL` | Yes | Secret | PostgreSQL connection string. |
| `FIREBASE_PROJECT_ID` | Yes in production | Public | Firebase project whose ID tokens the API accepts (checks issuer and audience). |
| `STORAGE_ENCRYPTION_KEY` | Yes in production | Secret | 32 random bytes, base64. Encrypts uploaded receipts and statements at rest (AES-256-GCM). **If lost, stored files cannot be read.** Generate with `openssl rand -base64 32` and keep a copy in a password manager. |
| `CORS_ORIGINS` | Yes in production | Config | Comma-separated web origins allowed to call the API (e.g. the web app's URL). |
| `BETA_ADMIN_EMAILS` | Recommended | Config | Comma-separated verified emails that may manage beta invites. |
| `BETA_INVITE_ONLY` | No | Config | Default on. Only set to `false` with explicit approval (it would open sign-up). |
| `REQUIRE_EMAIL_VERIFIED` | No | Config | Default on. Users must verify their email before using financial data. |
| `STORAGE_DRIVER` | No | Config | `local` (default, files under `STORAGE_DIR`) or `s3` (any S3-compatible store). |
| `STORAGE_DIR` | No | Config | Local upload folder. Default `.data/uploads` (git-ignored). Must be on persistent disk. |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT` | If `s3` | Config | Bucket, region and endpoint (e.g. a Cloudflare R2 or Backblaze B2 endpoint). |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | If `s3` | Secret | Bucket credentials. Use a key limited to this one bucket. |
| `MAX_UPLOAD_MB` | No | Config | Upload size limit. Default 15. |
| `RATE_LIMIT_PER_MINUTE` | No | Config | General API limit per user/IP. Default 300. |
| `UPLOADS_PER_10_MIN` | No | Config | Upload limit per user. Default 40. |
| `TRUST_PROXY` | Behind a proxy | Config | Hop count (e.g. `1`) so rate limits see real client IPs. |
| `OCR_CACHE_DIR` | No | Config | Where the OCR engine caches its language data. Default `.data/ocr-cache`. |
| `LOG_LEVEL` | No | Config | `info` by default. Logs never include document contents or tokens. |
| `NODE_ENV` | Yes | Config | `production` in any deployed environment. |
| `AUTH_DEV_BYPASS` | **Never in production** | Config | Local testing only. Works only when `NODE_ENV=development` as well. |
| `PORT` | Host-set | Config | Listening port. |

## Web app (`artifacts/uk-sme-accounting`)

| Name | Required | Kind | Purpose |
|---|---|---|---|
| `VITE_FIREBASE_API_KEY` (or `EXPO_PUBLIC_FIREBASE_API_KEY`) | Yes | Public | Firebase Web API key. The `EXPO_PUBLIC_FIREBASE_*` names are also read so one set of Replit secrets serves web and mobile. |
| `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID` | Yes | Public | Firebase web config. |
| `BASE_PATH`, `PORT` | Build/dev | Config | Existing Replit settings. |
| `API_PROXY_TARGET` | Dev only | Config | Proxies `/api` to a local API during development. |
| `VITE_AUTH_DEV_BYPASS` | **Never in production** | Config | Shows the local test sign-in. Only works in a development build. |
| `VITE_DATA_BACKEND` | No | Config | Unset = existing API server + Firebase sign-in. `supabase` = Supabase Auth, database, storage and Edge Functions (stage 7). Without the two settings below the app shows the Firebase/API mode, never a half-configured Supabase. |
| `VITE_SUPABASE_URL` | If `supabase` | Public | Project URL, e.g. `https://<project-ref>.supabase.co`. |
| `VITE_SUPABASE_ANON_KEY` | If `supabase` | Public | The project's **anon (public)** key. Safe in the browser because row-level security decides access. **Never the service-role key.** |

## Mobile app (`artifacts/lecova-mobile`)

| Name | Required | Kind | Purpose |
|---|---|---|---|
| `EXPO_PUBLIC_FIREBASE_API_KEY`, `..._AUTH_DOMAIN`, `..._PROJECT_ID`, `..._APP_ID`, `..._MESSAGING_SENDER_ID` | Yes | Public | Firebase config (existing). |
| `EXPO_PUBLIC_DATA_BACKEND` | No | Config | Unset = existing Firestore storage (current beta). `api` = shared API server. `supabase` = Supabase (stage 8). **Do not switch for beta testers until the Firestore migration is approved and run.** |
| `EXPO_PUBLIC_API_URL` | If `api` | Public | Base URL of the API server (without `/api`). |
| `EXPO_PUBLIC_SUPABASE_URL` | If `supabase` | Public | Project URL. If it or the key is missing, a `supabase` build shows a "Connect LECOVA's Supabase project" screen; it never falls back to Firestore. |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | If `supabase` | Public | The project's **anon (public)** key. **Never the service-role key.** |
| `EXPO_PUBLIC_DOCUMENT_READER_URL` | For receipt/statement reading | Public | Full URL of the hosted reader page (`…/ocr/engine.html`, served by the web app). Without it, uploads still work and the details are typed in by hand. |

## Migration tool (`scripts`)

| Name | Required | Kind | Purpose |
|---|---|---|---|
| `DATABASE_URL` | plan/apply | Secret | Target database. |
| `FIREBASE_PROJECT_ID` | export | Public | Project to read. |
| `FIRESTORE_ACCESS_TOKEN` | export | Secret | Short-lived OAuth token with **read** access (e.g. `gcloud auth print-access-token`). Do not store it. |
| `LECOVA_MIGRATION_APPROVED` | apply | Config | Must be `yes` to write. Set only for the approved run. |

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
