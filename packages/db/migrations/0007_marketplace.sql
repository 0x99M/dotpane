CREATE TABLE "key_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key_id" uuid,
	"store" text,
	"store_key_hash" text,
	"listing_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "key_redemptions_key_user_listing" UNIQUE("key_id","user_id","listing_id"),
	CONSTRAINT "key_redemptions_store_key_listing" UNIQUE("store_key_hash","listing_id"),
	CONSTRAINT "key_redemptions_one_kind" CHECK (("key_redemptions"."key_id" IS NULL) <> ("key_redemptions"."store_key_hash" IS NULL) AND ("key_redemptions"."store_key_hash" IS NULL) = ("key_redemptions"."store" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "license_key_listings" (
	"key_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	CONSTRAINT "license_key_listings_key_id_listing_id_pk" PRIMARY KEY("key_id","listing_id")
);
--> statement-breakpoint
CREATE TABLE "license_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seller_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"max_accounts" integer DEFAULT 1 NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "license_keys_key_hash_unique" UNIQUE("key_hash"),
	CONSTRAINT "license_keys_max_accounts" CHECK ("license_keys"."max_accounts" between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "listing_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"listing_id" uuid NOT NULL,
	"reporter_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_reports_once" UNIQUE("listing_id","reporter_id"),
	CONSTRAINT "listing_reports_reason_length" CHECK (length("listing_reports"."reason") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "listing_versions" (
	"listing_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"html" text NOT NULL,
	"css" text NOT NULL,
	"js" text NOT NULL,
	"manifest_text" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"code_hash" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_versions_listing_id_number_pk" PRIMARY KEY("listing_id","number"),
	CONSTRAINT "listing_versions_notes_length" CHECK (length("listing_versions"."notes") <= 500)
);
--> statement-breakpoint
CREATE TABLE "listings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seller_id" uuid NOT NULL,
	"source_pane_id" uuid,
	"name" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"access" text NOT NULL,
	"license" text NOT NULL,
	"license_text" text DEFAULT '' NOT NULL,
	"buy_url" text,
	"gumroad_product_id" text,
	"lemon_squeezy_product_id" text,
	"status" text NOT NULL,
	"latest_version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listings_name_length" CHECK (length("listings"."name") between 1 and 80),
	CONSTRAINT "listings_summary_length" CHECK (length("listings"."summary") <= 140),
	CONSTRAINT "listings_description_length" CHECK (length("listings"."description") <= 4000),
	CONSTRAINT "listings_license_text_length" CHECK (length("listings"."license_text") <= 2000),
	CONSTRAINT "listings_buy_url" CHECK ("listings"."buy_url" IS NULL OR ("listings"."buy_url" LIKE 'https://%' AND length("listings"."buy_url") <= 2048)),
	CONSTRAINT "listings_published_has_version" CHECK ("listings"."status" <> 'published' OR "listings"."latest_version" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "seller_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"display_name" text NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"store_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seller_profiles_handle_unique" UNIQUE("handle"),
	CONSTRAINT "seller_profiles_handle_format" CHECK ("seller_profiles"."handle" ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'),
	CONSTRAINT "seller_profiles_name_length" CHECK (length("seller_profiles"."display_name") between 1 and 60),
	CONSTRAINT "seller_profiles_bio_length" CHECK (length("seller_profiles"."bio") <= 400),
	CONSTRAINT "seller_profiles_store_url" CHECK ("seller_profiles"."store_url" IS NULL OR ("seller_profiles"."store_url" LIKE 'https://%' AND length("seller_profiles"."store_url") <= 2048))
);
--> statement-breakpoint
ALTER TABLE "plan_grants" DROP CONSTRAINT "plan_grants_plan_valid";--> statement-breakpoint
ALTER TABLE "panes" ADD COLUMN "listing_id" uuid;--> statement-breakpoint
ALTER TABLE "panes" ADD COLUMN "listing_version" integer;--> statement-breakpoint
ALTER TABLE "panes" ADD COLUMN "redemption_id" uuid;--> statement-breakpoint
ALTER TABLE "key_redemptions" ADD CONSTRAINT "key_redemptions_key_id_license_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."license_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_redemptions" ADD CONSTRAINT "key_redemptions_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_redemptions" ADD CONSTRAINT "key_redemptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "license_key_listings" ADD CONSTRAINT "license_key_listings_key_id_license_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."license_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "license_key_listings" ADD CONSTRAINT "license_key_listings_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "license_keys" ADD CONSTRAINT "license_keys_seller_id_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_reports" ADD CONSTRAINT "listing_reports_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_reports" ADD CONSTRAINT "listing_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_versions" ADD CONSTRAINT "listing_versions_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_seller_id_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_source_pane_id_panes_id_fk" FOREIGN KEY ("source_pane_id") REFERENCES "public"."panes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_profiles" ADD CONSTRAINT "seller_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "key_redemptions_listing_idx" ON "key_redemptions" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE INDEX "license_key_listings_listing_idx" ON "license_key_listings" USING btree ("listing_id");--> statement-breakpoint
CREATE INDEX "license_keys_seller_idx" ON "license_keys" USING btree ("seller_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "listing_versions_code_hash_idx" ON "listing_versions" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "listings_seller_idx" ON "listings" USING btree ("seller_id");--> statement-breakpoint
CREATE INDEX "listings_status_idx" ON "listings" USING btree ("status","updated_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "panes" ADD CONSTRAINT "panes_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "panes" ADD CONSTRAINT "panes_redemption_id_key_redemptions_id_fk" FOREIGN KEY ("redemption_id") REFERENCES "public"."key_redemptions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_grants" ADD CONSTRAINT "plan_grants_plan_valid" CHECK ("plan_grants"."plan" IN ('pro', 'max', 'ultra'));