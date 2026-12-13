import "dotenv/config";
import { defineConfig } from "prisma/config";

const isPooler = (url: string | undefined) => !!url && /:6543(\/|\?|$)/.test(url);

const runtimeUrl = process.env["DATABASE_URL"];
const directUrl = process.env["DIRECT_URL"] || (isPooler(runtimeUrl) ? undefined : runtimeUrl);

// Migrations cannot run through the transaction pooler, so the CLI only ever
// receives a direct connection. If DIRECT_URL is missing, leave the URL unset
// instead of silently pointing migrations at port 6543.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: directUrl,
  },
});
