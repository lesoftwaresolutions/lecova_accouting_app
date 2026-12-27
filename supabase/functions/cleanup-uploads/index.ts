// Entry point for the "cleanup-uploads" Edge Function. The code is in
// lib/edge-functions/src/cleanup-uploads.ts; build the bundle before serving or deploying:
//   pnpm --filter @workspace/edge-functions run build
import { handler } from "./bundle.js";

Deno.serve(handler);
