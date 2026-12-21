import { and, eq } from "drizzle-orm";
import {
  clientsTable,
  db,
  documentsTable,
  vehiclesTable,
} from "@workspace/db";
import { badRequest } from "./http";

/**
 * Confirms that ids supplied by the client belong to the active business.
 * Prevents linking a record to another business's contact, vehicle or document.
 */
export async function assertLinksBelong(
  businessId: string,
  links: { contactId?: string | null; vehicleId?: string | null; documentId?: string | null },
): Promise<void> {
  const checks: Promise<void>[] = [];
  if (links.contactId) {
    checks.push(
      db
        .select({ id: clientsTable.id })
        .from(clientsTable)
        .where(and(eq(clientsTable.id, links.contactId), eq(clientsTable.businessId, businessId)))
        .then((r) => {
          if (!r.length) throw badRequest("That customer or supplier was not found");
        }),
    );
  }
  if (links.vehicleId) {
    checks.push(
      db
        .select({ id: vehiclesTable.id })
        .from(vehiclesTable)
        .where(and(eq(vehiclesTable.id, links.vehicleId), eq(vehiclesTable.businessId, businessId)))
        .then((r) => {
          if (!r.length) throw badRequest("That vehicle was not found");
        }),
    );
  }
  if (links.documentId) {
    checks.push(
      db
        .select({ id: documentsTable.id })
        .from(documentsTable)
        .where(and(eq(documentsTable.id, links.documentId), eq(documentsTable.businessId, businessId)))
        .then((r) => {
          if (!r.length) throw badRequest("That document was not found");
        }),
    );
  }
  await Promise.all(checks);
}
