---
name: Accounting data platform
description: The accounting app uses the project's built-in PostgreSQL and Drizzle layer for its first-party records.
---

The first-party accounting records are stored through the monorepo's built-in PostgreSQL and Drizzle layer rather than an external Supabase connection.

**Why:** The Replit project already provides a managed PostgreSQL database and shared DB package, which avoids adding an external credential dependency for the initial product build.

**How to apply:** Keep future accounting entities in `lib/db/src/schema`, expose them through the shared API server, and preserve environment-based configuration if an external provider is added later.