import "server-only";
import { after } from "next/server";
import { audit, type AuditActor } from "./audit";
import { normalizePhone } from "./utils";
import { sendWhatsAppText } from "./whatsapp";
import { hit } from "./security";

/**
 * Something about a sign-in looks wrong: it goes on the audit trail (and so on
 * the admin dashboard) and to the owner's WhatsApp (ADMIN_NOTIFY_PHONE). The
 * same alert is raised once per 15 minutes, so an attack can't flood anyone.
 */
export async function securityAlert(o: { action: `security.${string}`; about: string; summary: string; actor?: AuditActor; metadata?: Record<string, unknown>; req: Request }) {
  if (!(await hit({ name: "alert", id: `${o.action}:${o.about}`, max: 1, seconds: 900 })).ok) return;
  await audit({ actor: o.actor ?? { type: "system", label: "security" }, action: o.action, entityType: "auth", summary: o.summary, metadata: o.metadata, req: o.req });
  const owner = normalizePhone(process.env.ADMIN_NOTIFY_PHONE || "");
  if (!owner || !(await hit({ name: "alert-send", id: owner, max: 6, seconds: 3600 })).ok) return;
  after(() => sendWhatsAppText(owner, `⚠️ *Sign-In Alert*\n${o.summary}\nOpen the admin panel to check it.`).catch(() => {}));
}
