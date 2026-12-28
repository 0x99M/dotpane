CREATE TABLE "billing" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"paddle_customer_id" text NOT NULL,
	"subscription_id" text,
	"status" text,
	"price_id" text,
	"period" text,
	"current_period_ends_at" timestamp with time zone,
	"cancels_at" timestamp with time zone,
	"event_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_paddle_customer_id_unique" UNIQUE("paddle_customer_id"),
	CONSTRAINT "billing_subscription_id_unique" UNIQUE("subscription_id"),
	CONSTRAINT "billing_status_valid" CHECK ("billing"."status" IS NULL OR "billing"."status" IN ('active', 'trialing', 'past_due', 'paused', 'canceled')),
	CONSTRAINT "billing_period_valid" CHECK ("billing"."period" IS NULL OR "billing"."period" IN ('month', 'year')),
	CONSTRAINT "billing_subscription_has_status" CHECK (("billing"."subscription_id" IS NULL) = ("billing"."status" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "billing" ADD CONSTRAINT "billing_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;