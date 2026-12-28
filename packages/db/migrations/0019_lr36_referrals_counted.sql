ALTER TABLE "users" ADD COLUMN "referrals_counted" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- LR-36: every invitee who counts today has counted at least once.
UPDATE "users" SET "referrals_counted" = c.n FROM (SELECT "inviter_id", count(*)::int AS n FROM "referrals" WHERE "qualified_at" IS NOT NULL GROUP BY "inviter_id") c WHERE c."inviter_id" = "users"."id";--> statement-breakpoint
CREATE INDEX "users_referrals_counted_idx" ON "users" USING btree ("referrals_counted") WHERE "users"."referrals_counted" > 0;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_referrals_counted" CHECK ("users"."referrals_counted" >= 0);