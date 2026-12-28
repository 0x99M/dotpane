ALTER TABLE "listings" ADD COLUMN "approved_version" integer;--> statement-breakpoint
ALTER TABLE "panes" ADD COLUMN "held_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "selling_blocked_at" timestamp with time zone;--> statement-breakpoint
-- LR-51: listings on the Marketplace before the review queue stay live at the version they show.
UPDATE "listings" SET "approved_version" = "latest_version" WHERE "status" = 'published' AND "latest_version" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_approved_version" CHECK ("listings"."approved_version" IS NULL OR ("listings"."approved_version" >= 1 AND "listings"."approved_version" <= "listings"."latest_version"));