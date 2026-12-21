# LECOVA £0/month pre-launch cost plan

The software itself needs no paid service: OCR (Tesseract), PDF reading and writing, spreadsheet import and export, encryption and the assistant all run inside the LECOVA API server. There are no per-use AI or OCR fees.

What still costs money is **hosting**. The options below are commonly advertised free tiers. **None of these terms has been verified for this report.** Free tiers change often. Check each provider's current pricing page before choosing, and do not sign up or enter card details without approving a budget first.

| Need | Current (Replit) | Free-tier candidates (verify) | Points to check |
|---|---|---|---|
| PostgreSQL | Replit database | Neon, Supabase | Storage limit (often around 0.5 GB), whether idle databases pause, whether backups or point-in-time restore are included on free plans |
| API server (Node) | Replit deployment | Render, Fly.io, Koyeb, Google Cloud Run | RAM (OCR wants at least 512 MB, ideally 1 GB), sleeping when idle (first request slow), persistent disk (needed if `STORAGE_DRIVER=local`) |
| Web app (static files) | Replit | Firebase Hosting, Cloudflare Pages, Netlify | Bandwidth limits |
| Uploaded documents | Local disk | Cloudflare R2, Backblaze B2 (S3-compatible) | Free storage and request allowance; egress fees |
| Sign-in | Firebase Auth | Firebase Auth (Spark plan) | Email/password sign-in is free on Spark; phone/SMS sign-in is not, so do not enable it |
| Mobile builds | – | Expo EAS free tier, or local builds | Build queue limits. App store fees are not hosting: Apple about £79/year, Google about £20 once (verify) |
| Email (invoices, alerts) | Not used | Not needed yet | Firebase sends verification emails at no cost |

## Risks of staying at £0

- **Backups.** Free database tiers may not include restorable backups. Before any real customer data is stored, either confirm the tier has backups or schedule a `pg_dump` to private storage.
- **Sleeping servers.** Free hosts often stop idle servers, so the first request after a pause can take 30 seconds or more. This is acceptable for a beta.
- **Memory.** OCR on a 512 MB server can fail under load. The upload rate limits keep this manageable for a small beta.
- **Keeping the existing Replit setup** is the lowest-risk choice until you approve a move. Its cost depends on your Replit plan, which this report did not check.

No service has been bought, upgraded or activated.
