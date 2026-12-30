ALTER TABLE "daily_challenges" ADD COLUMN "rating" real DEFAULT 1500 NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_challenges" ADD COLUMN "rating_rd" real DEFAULT 350 NOT NULL;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "rating" real;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "rating_rd" real;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "rated_days" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "rated_day" date;