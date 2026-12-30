import "server-only";
import { prisma } from "./db";
import type { SessionUser } from "./auth";

/**
 * Whether this person may attach these files to a complaint: complaint files
 * only, and (for a customer) only ones they uploaded themselves. Attaching a
 * file is what lets a customer open it, so somebody else's must be refused.
 */
export async function mayAttach(s: SessionUser, urls: string[]): Promise<boolean> {
  const ids = [...new Set(urls.map((u) => u.split("/").pop()!))];
  if (!ids.length) return true;
  const found = await prisma.mediaAsset.count({ where: { id: { in: ids }, kind: "ticket", ...(s.role === "customer" ? { uploadedById: s.sub } : {}) } });
  return found === ids.length;
}
