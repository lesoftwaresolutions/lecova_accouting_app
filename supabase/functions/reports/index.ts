// Entry point for the "reports" Edge Function. The code is in
// lib/edge-functions/src/reports.ts; build the bundle before serving or deploying:
//   pnpm --filter @workspace/edge-functions run build
import { handler } from "./bundle.js";

Deno.serve(handler);
