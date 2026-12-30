import "server-only";
import bcrypt from "bcryptjs";
import { z } from "zod";

const COST = 12;

/** Rules for a new staff password. bcrypt reads 72 bytes at most, so longer ones are refused rather than cut short. */
export const newPassword = z
  .string()
  .min(10, "Use at least 10 characters for the password")
  .refine((p) => Buffer.byteLength(p) <= 72, "Use at most 72 characters for the password")
  .refine((p) => new Set(p.toLowerCase()).size >= 5, "Choose a password that is harder to guess")
  .refine((p) => !isWellKnown(p), "Choose a password that is harder to guess");

/** Passwords anyone would try first, including any that starts from the shop's name. */
export function isWellKnown(p: string): boolean {
  const plain = p.toLowerCase().replace(/[^a-z]/g, "");
  return ["password", "passw", "admin", "elaadmin", "elaandco", "ela", "elacuisine", "kitchen", "elakitchen", "qwerty", "qwertyuiop", "welcome", "letmein", "changeme", ""].includes(plain);
}

export const hashPassword = (p: string) => bcrypt.hash(p, COST);
export const needsRehash = (hash: string) => bcrypt.getRounds(hash) < COST;

let decoy: Promise<string> | null = null;
/** Always does the same work, so the time taken doesn't reveal whether a username exists. */
export async function checkPassword(p: string, hash: string | null): Promise<boolean> {
  const ok = await bcrypt.compare(p, hash ?? (await (decoy ??= bcrypt.hash("no such account", COST))));
  return ok && hash !== null;
}
