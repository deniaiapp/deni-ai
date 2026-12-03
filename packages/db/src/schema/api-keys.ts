import { sql } from "drizzle-orm";
import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

import { user } from "./auth-schema";

export type ApiKeyKind = "manual" | "device";

export const apiKey = pgTable(
  "api_key",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // "manual": created in Settings, at most MAX_API_KEYS per account.
    // "device": issued by a browser sign-in of an app (device authorization);
    // not part of that quota, see apps/web/src/lib/api-key-quota.ts.
    kind: text("kind").$type<ApiKeyKind>().notNull().default("manual"),
    keyHash: text("key_hash").notNull().unique(),
    keyPrefix: text("key_prefix").notNull(),
    lastUsedAt: timestamp("last_used_at"),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("api_key_user_id_idx").on(table.userId),
    index("api_key_key_hash_idx").on(table.keyHash),
  ],
);
