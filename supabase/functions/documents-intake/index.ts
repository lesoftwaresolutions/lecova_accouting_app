// Entry point for the "documents-intake" Edge Function. The code is in
// lib/edge-functions/src/documents-intake.ts; build the bundle before serving or deploying:
//   pnpm --filter @workspace/edge-functions run build
import { handler } from "./bundle.js";

Deno.serve(handler);
