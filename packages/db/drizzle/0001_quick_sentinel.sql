CREATE TABLE "daily_attempts" (
	"day" date NOT NULL,
	"player_id" uuid NOT NULL,
	"attempt" smallint NOT NULL,
	"game_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_attempts_day_player_id_attempt_pk" PRIMARY KEY("day","player_id","attempt"),
	CONSTRAINT "daily_attempts_game_id_unique" UNIQUE("game_id"),
	CONSTRAINT "daily_attempts_range" CHECK ("daily_attempts"."attempt" between 1 and 20)
);
--> statement-breakpoint
ALTER TABLE "daily_attempts" ADD CONSTRAINT "daily_attempts_day_daily_challenges_day_fk" FOREIGN KEY ("day") REFERENCES "public"."daily_challenges"("day") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_attempts" ADD CONSTRAINT "daily_attempts_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_attempts" ADD CONSTRAINT "daily_attempts_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Backfill: every existing daily entry is that player's attempt 1 (the ranked game).
INSERT INTO "daily_attempts" ("day", "player_id", "attempt", "game_id", "created_at")
SELECT "day", "player_id", 1, "game_id", "started_at" FROM "daily_entries"
ON CONFLICT DO NOTHING;
