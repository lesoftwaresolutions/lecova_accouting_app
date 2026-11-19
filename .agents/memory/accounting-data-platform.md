---
name: Accounting data platform
description: The web accounting app uses PostgreSQL; LECOVA mobile uses Firebase Auth and Firestore separately.
---

The web accounting artifact continues to store its first-party records through the monorepo's built-in PostgreSQL and Drizzle layer. The LECOVA mobile app uses Firebase Auth and Firestore as a separate data source; the two are not synchronized or migrated.

**Why:** The user chose Firebase Auth and Firestore for the mobile app while preserving the existing web app's PostgreSQL data.

**How to apply:** Keep web accounting entities in the shared PostgreSQL/API layer and mobile records in the mobile Firebase project. Do not add cross-platform synchronization or migrate records unless requested.