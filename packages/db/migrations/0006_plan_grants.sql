CREATE TABLE "plan_grants" (
	"email" text PRIMARY KEY NOT NULL,
	"plan" text NOT NULL,
	"granted_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_grants_email_lowercase" CHECK ("email" = lower("email")),
	CONSTRAINT "plan_grants_plan_valid" CHECK ("plan_grants"."plan" IN ('pro', 'max'))
);
--> statement-breakpoint
-- The Free plan (FR-12.7) starts with this migration: everyone who had an account or an invite
-- before it keeps the limits they had, which were Pro's (OQ-83 promised it).
INSERT INTO "plan_grants" ("email", "plan", "granted_by")
SELECT "email", 'pro', 'before-free-plan' FROM "users"
UNION
SELECT "email", 'pro', 'before-free-plan' FROM "invites"
ON CONFLICT ("email") DO NOTHING;
