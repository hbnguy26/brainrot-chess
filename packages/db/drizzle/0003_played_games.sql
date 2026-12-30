CREATE TABLE "played_games" (
	"id" uuid PRIMARY KEY NOT NULL,
	"player_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"opponent" text,
	"rules_code" char(6) NOT NULL,
	"chaos" boolean NOT NULL,
	"plies" smallint NOT NULL,
	"result" "game_result",
	"end_reason" text,
	"replay" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "played_games_mode" CHECK ("played_games"."mode" in ('pvp', 'bot')),
	CONSTRAINT "played_games_opponent" CHECK (("played_games"."mode" = 'pvp') = ("played_games"."opponent" is null)),
	CONSTRAINT "played_games_result_finished" CHECK (("played_games"."result" is null) = ("played_games"."finished_at" is null))
);
--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "excluded_from_stats" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "played_games" ADD CONSTRAINT "played_games_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "played_games_player_idx" ON "played_games" USING btree ("player_id","started_at");--> statement-breakpoint
CREATE INDEX "played_games_started_idx" ON "played_games" USING btree ("started_at");