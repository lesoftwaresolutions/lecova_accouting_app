import type { Request } from "express";
import { auditLogTable, db } from "@workspace/db";
import { logger } from "./logger";

/**
 * Append-only audit trail for important financial actions. Details must never
 * contain secrets or document contents; keep them to ids and changed fields.
 */
export async function audit(
  req: Request,
  action: string,
  entity: string,
  entityId: string | null,
  details?: Record<string, unknown>,
  executor: Pick<typeof db, "insert"> = db,
): Promise<void> {
  try {
    await executor.insert(auditLogTable).values({
      businessId: req.ctx?.business?.id ?? null,
      profileId: req.ctx?.profile.id ?? null,
      action,
      entity,
      entityId,
      details: details ?? null,
    });
  } catch (err) {
    // Never let audit logging break the user's action, but make it visible.
    logger.error({ err, action, entity }, "Audit log write failed");
  }
}
