import { fileURLToPath } from "node:url";

/** Absolute path of the `public` schema migrations (drizzle.config.ts). */
export const publicMigrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));
