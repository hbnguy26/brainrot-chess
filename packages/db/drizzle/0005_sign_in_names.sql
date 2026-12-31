ALTER TABLE "players" ADD COLUMN "google_sub" text;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "lichess_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "players_google_sub_idx" ON "players" USING btree ("google_sub") WHERE "players"."google_sub" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "players_lichess_id_idx" ON "players" USING btree ("lichess_id") WHERE "players"."lichess_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "players_display_name_idx" ON "players" USING btree (lower("display_name")) WHERE "players"."display_name" is not null;