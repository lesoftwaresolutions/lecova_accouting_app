# LECOVA £0/month cost plan

Updated 2026-12-27 for the Supabase-only backend (stage 11 onwards). The earlier plan, written for the Express API server, Replit PostgreSQL and Firebase, is in git history.

No paid service, API or upgrade is used, and none may be added without an approved budget. The software needs no per-use fees: document reading (OCR) runs on the user's own device, and PDF and spreadsheet exports and the assistant run in free Edge Functions.

| Need | What LECOVA uses | Cost | Free-plan limits to watch (check Supabase's pricing page; they change) |
|---|---|---|---|
| Sign-in | Supabase Auth (email and password only) | £0 | Monthly active users. Do not enable phone/SMS sign-in, which is paid |
| Database | Supabase PostgreSQL | £0 | Database size (500 MB at the time of writing). **The free plan includes no downloadable backups:** see `docs/BACKUP_AND_RESTORE.md` |
| Receipts and statements | Supabase Storage, private bucket `documents` | £0 | 1 GB in total. LECOVA limits each business to 250 MB and each file to 15 MB |
| Reports, exports, upload checks, clean-up | Supabase Edge Functions | £0 | Monthly calls and 2 seconds of CPU per call; this is why OCR runs on the device |
| Clean-up schedule (stage 12) | `pg_cron` and `pg_net` extensions | £0 | Included in every plan |
| Web app and website | Replit (unchanged for now) | Depends on your Replit plan, which was not checked | |
| Phone app during development | Expo Go | £0 | Store builds and fees are only needed at launch: Apple about £79/year, Google about £20 once (verify) |
| Email (invites, password resets) | Supabase built-in email for now; free SMTP chosen in stage 12 | £0 | Built-in email sends only about 2 messages an hour. Free SMTP candidates: Brevo (300/day), SMTP2GO (1,000/month), Resend (3,000/month, 100/day) |

## Risks of staying at £0

- **No automatic backups you can restore.** Make the regular backup in `docs/BACKUP_AND_RESTORE.md` before any real data is stored.
- **Pausing.** Supabase pauses free projects after about a week with no activity. Nothing is lost, and it is restarted from the dashboard, but the apps cannot connect while it is paused.
- **Storage.** 1 GB fills up after a few thousand receipt photos. The per-business limit and the clean-up job keep it under control for a small beta.
- **Email limits.** Until free SMTP is set up, invite and password-reset emails are limited to about 2 an hour.

No service has been bought, upgraded or activated.
