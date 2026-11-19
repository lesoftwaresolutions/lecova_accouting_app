# LECOVA Mobile

Native Expo app for invited LECOVA beta testers. It uses the Firebase JavaScript
SDK for email/password authentication and Firestore records. The mobile and web
accounting stores are separate today; they do not synchronize. The product
roadmap targets a shared backend and database. See
`../../docs/LECOVA_PRODUCT_SCOPE_AND_ROADMAP.md` for the target architecture and
staged plan. The existing PostgreSQL Rider example remains separate and is not
imported.

## Firebase setup

1. Create or select a Firebase project on the Spark plan.
2. Enable Email/Password in Firebase Authentication.
3. Create a Cloud Firestore database.
4. Apply `firestore.rules` in the Firebase Console before allowing sign-up.
5. Add the Firebase web app configuration using the Replit Secrets flow:
   - `EXPO_PUBLIC_FIREBASE_API_KEY`
   - `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN`
   - `EXPO_PUBLIC_FIREBASE_PROJECT_ID`
   - `EXPO_PUBLIC_FIREBASE_APP_ID`
   - `EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`

These are Firebase client configuration values. Never put a Firebase
service-account private key or Admin SDK credential in the mobile app.

The Firestore data model is scoped to `users/{uid}`. Each account's transactions
and mileage records are stored in subcollections below that user document. The
rules deny access to other users' paths and validate the fields written by the
app.

## Current limits

- The app does not read or migrate the existing PostgreSQL demo records.
- It does not submit Self Assessment returns or provide tax advice.
- Receipt image storage, Cloud Functions and other Blaze-only services are not
  configured or used.
- The public beta remains invite-only; there are no app-store download links.
