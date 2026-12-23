import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const stories = sqliteTable("stories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  body: text("body").notNull(),
  summary: text("summary").notNull().default(""),
  mood: text("mood").notNull().default("温柔安静"),
  theme: text("theme").notNull().default(""),
  kind: text("kind", { enum: ["story", "podcast"] }).notNull().default("story"),
  audience: text("audience").notNull().default("大人"),
  lines: text("lines"),
  seriesId: integer("series_id"),
  chapter: integer("chapter").notNull().default(1),
  favorite: integer("favorite").notNull().default(0),
  playCount: integer("play_count").notNull().default(0),
  lastPlayedAt: integer("last_played_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
