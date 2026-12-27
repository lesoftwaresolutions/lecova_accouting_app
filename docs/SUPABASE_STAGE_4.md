# LECOVA Supabase — Stage 4 report: private file storage

Date: 2026-12-21 · Branch: `lecova-supabase` · Scope: **local Supabase only, dummy files only**.
The hosted LECOVA Supabase project was not touched. LHR was not touched. The existing app is unchanged.

## What changed
New migration `supabase/migrations/20261221150000_document_storage.sql`. It replaces `lib/storage.ts` and the upload part of `services/documents.ts`.

- **Private bucket `documents`:**
  - Not public, no public addresses.
  - 15 MB per file, the same as the current `MAX_UPLOAD_MB`.
  - Allowed types: JPEG, PNG, WebP, HEIC/HEIF (iPhone photos), TIFF, PDF, CSV and Excel (.xlsx). Web pages, SVG, scripts and archives are refused.
- **One folder per business:** `<business id>/<random id>`. Original file names are never used in the storage path, as before.
- **Storage rules:**
  - Members of a business can read its files. Owners and editors can upload.
  - Nobody can overwrite (upsert) or delete a stored file. Files are evidence for the accounts; Express also kept files when a document was discarded.
  - Signed-out users and other businesses see nothing.
- **Upload limits that protect the free plan's 1 GB:**
  - 40 uploads per person per 10 minutes, the same as the current `UPLOADS_PER_10_MIN`.
  - **250 MB per business** (new; a beta limit that can be raised).
- **`register_document`:** records an upload after it lands in storage.
  - It takes the file's **size and type from storage, not from the app**.
  - It checks that the file sits in that business's folder, was uploaded by the same person, and is not already recorded.
  - It cleans up the file name.
  - The same file again (same SHA-256) returns the existing document, as in Express. A previously discarded file is brought back for review.
- **`find_document_by_hash`:** the app can check for a duplicate before uploading.
- **Document records:**
  - They can no longer be created directly; only `register_document` creates them.
  - A **confirmed document cannot be discarded**. This rule existed in Express and is now enforced by the database.

App flow (stages 7–8):
1. Work out the SHA-256 (Web Crypto on web; `expo-crypto` on mobile, which works in Expo Go).
2. Call `find_document_by_hash`.
3. Upload with the Supabase client.
4. Call `register_document`.
5. Show the file using a short-lived signed link.

## Tests and results
- `supabase db reset` (from empty) then `supabase test db`: **223/223 pass**.
  - New `04_storage`: 37 tests.
  - `02_rls` and `03_business_rules` were adjusted: they recorded documents directly, which is no longer allowed.
- **Real requests to the Storage API with dummy accounts and files:**

| Check | Result |
|---|---|
| Alice uploads a receipt to her folder | 200 |
| Bob uploads into Alice's folder | refused (403, row-level security) |
| Alice uploads an HTML page | refused (415, type not allowed) |
| Alice uploads a 16 MB PDF | refused (413, too large) |
| Alice uploads using the original file name | refused (403) |
| Alice overwrites her file (upsert) | refused (403) |
| Signed-out upload | refused (403) |
| Alice downloads her file | 200, byte-for-byte identical |
| Bob / signed out / public address download | refused (400, not found) |
| Alice makes a 60-second signed link | works without sign-in until it expires |
| Bob makes a signed link to Alice's file | refused (not found) |
| Alice deletes her file through the API | nothing deleted; the file is still there |
| Bob lists Alice's folder | empty |
| Alice records the upload (`register_document`) | size 3,022 bytes and type `image/jpeg` taken from storage, matching the real file |

- **Bug found and fixed during testing:** a programming mistake in the first version of `register_document` made it return an empty result. The test caught it before commit. The other functions were checked and do not have the same mistake.

## Changes from the current app, for your decision
1. **No app-level encryption of files.**
   - The Express server can encrypt each file with its own key (`STORAGE_ENCRYPTION_KEY`) before storing it.
   - Supabase Storage already encrypts everything at rest (AES-256), and the files are private behind the access rules above.
   - Adding our own encryption layer would mean sending every file through an Edge Function. That is limited to 2 seconds of CPU on the free plan, and it would stop the apps from uploading directly.
   - **Recommendation:** rely on Supabase's at-rest encryption for the beta. Documents are recorded as `encrypted = false`.
2. **File contents are not inspected at upload.**
   - Storage checks the file type the app declares, not the file's actual bytes as Express does.
   - A file with a false label (for example a web page labelled as a JPEG) is accepted, but it is served back only as that image type, only to members of that business, and from Supabase's storage address, not the LECOVA site.
   - **Planned:** the receipt-reading step (stage 6) and the statement import will check the real file type and mark the document `failed` if it does not match.
3. **The SHA-256 fingerprint comes from the app.** It is only used to spot duplicates within the same business, so a wrong value can only affect that business.
4. **Leftover uploads:** files uploaded but never recorded (for example a duplicate, or an app closed mid-upload) stay in storage. Supabase blocks deleting them from the database, so a small clean-up job is planned for stage 5. They count towards the 250 MB business limit.
5. **New 250 MB limit per business.**

## Not in this stage (planned)
- Reading receipts (OCR) and statements, including the real file-type check: stages 5–6.
- Clean-up of leftover uploads: stage 5.
- App changes: stages 7–8.

## Rollback
Local only: run `git revert <this commit>`, or delete `20261221150000_document_storage.sql` and run `supabase db reset`. Nothing hosted exists, and no real files were used.
