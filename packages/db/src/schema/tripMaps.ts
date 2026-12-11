import { pgTable, text, timestamp, jsonb } from "drizzle-orm/pg-core"
import { user } from "./auth"

/**
 * Studio copies of Trip Map JSON (ADR 0263). Rooms still load maps by pasting
 * JSON into plugin settings (ADR 0215); this table is the hosted editor store.
 */
export const tripMap = pgTable("trip_map", {
  id: text("id").primaryKey(),
  document: jsonb("document").notNull(),
  hash: text("hash").notNull(),
  updatedBy: text("updated_by")
    .notNull()
    .references(() => user.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
})
