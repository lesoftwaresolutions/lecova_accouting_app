# LECOVA Mobile

Native Expo app for invited LECOVA beta testers. It runs in Expo Go (no custom
development build) and uses the LECOVA Supabase project for everything:

- **Supabase Auth** for email and password sign-in. The invite list is checked
  by the database before any account is created.
- **Supabase PostgreSQL** with Row Level Security for the records, through the
  shared data layer `lib/supabase-api`. The phone and the web app show the
  same books.
- **Supabase Storage** for receipt images and statements (private bucket).
- **Supabase Edge Functions** for reports, exports and upload checks.

Receipts and statements are read on the phone (`lib/ocr-engine`, in a hidden
WebView). Documents are not sent to any reading service.

## Settings

Set these when building or starting the app:

- `EXPO_PUBLIC_SUPABASE_URL`: the project URL.
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`: the project's public anon (publishable) key.

Both are public client values: the key only allows what Row Level Security
lets a signed-in user do. Never put the service-role or secret key in the app.
Without them the app shows a setup screen.

Only the sign-in session is kept on the phone, in the system keychain or
keystore (`expo-secure-store`, included in Expo Go). No financial data is
stored on the device: records stay in the in-memory query cache.

See `../../docs/ENVIRONMENT_VARIABLES.md` for every setting.

## Current limits

- It does not submit Self Assessment returns or provide tax advice.
- The beta remains invite-only; there are no app-store download links.
