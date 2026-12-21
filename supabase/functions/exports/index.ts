// Entry point for the "exports" Edge Function. The code is in
// lib/edge-functions/src/exports.ts; build the bundle before serving or deploying:
//   pnpm --filter @workspace/edge-functions run build
import { handler } from "./bundle.js";

Deno.serve(handler);
