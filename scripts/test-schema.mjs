// Writes src/lib/test-schema.json: the SQL that creates every table of
// prisma/schema.prisma. Test Mode runs it to make its own empty copy of the
// database. Part of every build, so it always matches the schema.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";

const cli = createRequire(import.meta.url).resolve("prisma/build/index.js");
const sql = execFileSync(process.execPath, [cli, "migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma/schema.prisma", "--script"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
  .replace(/^CREATE SCHEMA .*$/gm, "")
  .replace(/^--.*$/gm, "")
  .replace(/\n{2,}/g, "\n")
  .trim();
if (!sql.includes('CREATE TABLE "Order"') || /"public"/.test(sql)) throw new Error("Unexpected SQL from prisma migrate diff");
fs.writeFileSync("src/lib/test-schema.json", JSON.stringify({ sql }, null, 2) + "\n");
