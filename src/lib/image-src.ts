import "server-only";
import { z } from "zod";

/** A picture's address: one of our own files, or a link to another https site. */
export const imageUrl = z
  .string()
  .trim()
  .max(600)
  .refine((v) => v === "" || /^\/(?!\/)[^\s<>"'\\]*$/.test(v) || /^https:\/\/[^\s<>"'\\]+$/i.test(v), "Use an uploaded photo or a link that starts with https://");
