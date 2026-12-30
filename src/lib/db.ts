import { Prisma, PrismaClient } from "@prisma/client";
import { testToken } from "./test-token";

const make = (url?: string) =>
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    ...(url ? { datasourceUrl: url } : {}),
  });

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; testClient?: { run: string; client: PrismaClient } };

/** The real records, whatever mode the request is in. */
export const livePrisma = globalForPrisma.prisma ?? make();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = livePrisma;

export const testSchema = (run: string) => `ela_test_${run}`;

/** A client that only ever touches one test run's copy of the tables. */
export function testClient(run: string): PrismaClient {
  const held = globalForPrisma.testClient;
  if (held?.run === run) return held.client;
  void held?.client.$disconnect().catch(() => {});
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("schema", testSchema(run));
  const client = make(url.toString());
  globalForPrisma.testClient = { run, client };
  return client;
}

/** The database for the current request: the test copy in Test Mode, otherwise the real one. */
export const prisma = new Proxy(livePrisma, {
  get(_, key) {
    const t = testToken();
    const client = t ? testClient(t.run) : livePrisma;
    const value = Reflect.get(client, key);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

/** A table's full name for raw SQL, so it never depends on the connection's search path. */
export function table(name: Prisma.ModelName): Prisma.Sql {
  const t = testToken();
  return t ? Prisma.raw(`"${testSchema(t.run)}"."${name}"`) : liveTable(name);
}

/** The same, always for the real records. */
export function liveTable(name: Prisma.ModelName): Prisma.Sql {
  const schema = new URL(process.env.DATABASE_URL!).searchParams.get("schema") || "public";
  return Prisma.raw(`"${schema.replace(/"/g, "")}"."${name}"`);
}
