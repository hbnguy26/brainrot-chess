CREATE TYPE "public"."game_mode" AS ENUM('daily', 'online', 'bot');--> statement-breakpoint
CREATE TYPE "public"."game_result" AS ENUM('white', 'black', 'draw');--> statement-breakpoint
CREATE TABLE "daily_challenges" (
	"day" date PRIMARY KEY NOT NULL,
	"number" integer NOT NULL,
	"ruleset_code" char(6) NOT NULL,
	"bot_level" smallint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_challenges_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "daily_entries" (
	"day" date NOT NULL,
	"player_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"won" boolean,
	"ply_count" smallint,
	"score" integer,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "daily_entries_day_player_id_pk" PRIMARY KEY("day","player_id"),
	CONSTRAINT "daily_entries_game_id_unique" UNIQUE("game_id")
);
--> statement-breakpoint
CREATE TABLE "daily_stats" (
	"day" date PRIMARY KEY NOT NULL,
	"games" integer NOT NULL,
	"finished" integer NOT NULL,
	"wins" integer NOT NULL,
	"win_rate_low" real,
	"win_rate_high" real,
	"avg_plies" real,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" uuid PRIMARY KEY NOT NULL,
	"mode" "game_mode" NOT NULL,
	"ruleset_code" char(6) NOT NULL,
	"white_player_id" uuid,
	"black_player_id" uuid,
	"result" "game_result",
	"end_reason" text,
	"ply_count" smallint DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "games_result_finished" CHECK (("games"."result" is null) = ("games"."finished_at" is null))
);
--> statement-breakpoint
CREATE TABLE "moves" (
	"game_id" uuid NOT NULL,
	"ply" smallint NOT NULL,
	"from_sq" smallint NOT NULL,
	"to_sq" smallint NOT NULL,
	"rules_after" char(6),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moves_game_id_ply_pk" PRIMARY KEY("game_id","ply"),
	CONSTRAINT "moves_ply_positive" CHECK ("moves"."ply" >= 1),
	CONSTRAINT "moves_squares_on_board" CHECK ("moves"."from_sq" between 0 and 63 and "moves"."to_sq" between 0 and 63)
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" uuid PRIMARY KEY NOT NULL,
	"display_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rulesets" (
	"code" char(6) PRIMARY KEY NOT NULL,
	"is_broken" boolean,
	"first_played_by" uuid,
	"first_played_at" timestamp with time zone,
	CONSTRAINT "rulesets_code_format" CHECK ("rulesets"."code" ~ '^[pnbrqk]{6}$')
);
--> statement-breakpoint
ALTER TABLE "daily_challenges" ADD CONSTRAINT "daily_challenges_ruleset_code_rulesets_code_fk" FOREIGN KEY ("ruleset_code") REFERENCES "public"."rulesets"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_entries" ADD CONSTRAINT "daily_entries_day_daily_challenges_day_fk" FOREIGN KEY ("day") REFERENCES "public"."daily_challenges"("day") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_entries" ADD CONSTRAINT "daily_entries_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_entries" ADD CONSTRAINT "daily_entries_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_stats" ADD CONSTRAINT "daily_stats_day_daily_challenges_day_fk" FOREIGN KEY ("day") REFERENCES "public"."daily_challenges"("day") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_ruleset_code_rulesets_code_fk" FOREIGN KEY ("ruleset_code") REFERENCES "public"."rulesets"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_white_player_id_players_id_fk" FOREIGN KEY ("white_player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_black_player_id_players_id_fk" FOREIGN KEY ("black_player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moves" ADD CONSTRAINT "moves_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rulesets" ADD CONSTRAINT "rulesets_first_played_by_players_id_fk" FOREIGN KEY ("first_played_by") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "daily_entries_day_score_idx" ON "daily_entries" USING btree ("day","score");--> statement-breakpoint
CREATE INDEX "daily_entries_player_day_idx" ON "daily_entries" USING btree ("player_id","day");--> statement-breakpoint
CREATE INDEX "games_ruleset_idx" ON "games" USING btree ("ruleset_code");