import "server-only";
import { z } from "zod";
import { text } from "./guard";

export const accountSchema = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9-]{1,12}$/, "The code can have letters, digits and dashes (up to 12)."),
  name: z.string().trim().min(1, "Enter a name.").max(80),
  description: text(200),
  isMoney: z.boolean().default(false),
  active: z.boolean().default(true),
});
