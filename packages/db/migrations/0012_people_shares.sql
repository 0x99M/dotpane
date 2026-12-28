CREATE TABLE "people_share_emails" (
	"share_id" uuid NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_share_emails_share_id_email_pk" PRIMARY KEY("share_id","email"),
	CONSTRAINT "people_share_emails_email_lowercase" CHECK ("email" = lower("email"))
);
--> statement-breakpoint
CREATE TABLE "people_share_groups" (
	"share_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	CONSTRAINT "people_share_groups_share_id_group_id_pk" PRIMARY KEY("share_id","group_id")
);
--> statement-breakpoint
CREATE TABLE "people_shares" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"canvas_id" uuid NOT NULL,
	"keys" text DEFAULT 'owner' NOT NULL,
	"blur" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_shares_canvas_id_unique" UNIQUE("canvas_id"),
	CONSTRAINT "people_shares_keys_valid" CHECK ("people_shares"."keys" IN ('owner', 'viewer'))
);
--> statement-breakpoint
CREATE TABLE "share_group_members" (
	"group_id" uuid NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_group_members_group_id_email_pk" PRIMARY KEY("group_id","email"),
	CONSTRAINT "share_group_members_email_lowercase" CHECK ("email" = lower("email"))
);
--> statement-breakpoint
CREATE TABLE "share_groups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_groups_user_name_unique" UNIQUE("user_id","name"),
	CONSTRAINT "share_groups_name_length" CHECK (length("share_groups"."name") between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "share_viewer_keys" (
	"viewer_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"secret_id" uuid NOT NULL,
	CONSTRAINT "share_viewer_keys_viewer_id_slot_pk" PRIMARY KEY("viewer_id","slot")
);
--> statement-breakpoint
CREATE TABLE "share_viewers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"people_share_id" uuid,
	"link_share_id" uuid,
	"user_id" uuid NOT NULL,
	"approved_hosts" text[],
	"opened_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_viewers_people_user_unique" UNIQUE("people_share_id","user_id"),
	CONSTRAINT "share_viewers_link_user_unique" UNIQUE("link_share_id","user_id"),
	CONSTRAINT "share_viewers_one_share" CHECK (("share_viewers"."people_share_id" IS NULL) <> ("share_viewers"."link_share_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "canvas_shares" ADD COLUMN "keys" text DEFAULT 'owner' NOT NULL;--> statement-breakpoint
ALTER TABLE "people_share_emails" ADD CONSTRAINT "people_share_emails_share_id_people_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."people_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_share_groups" ADD CONSTRAINT "people_share_groups_share_id_people_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."people_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_share_groups" ADD CONSTRAINT "people_share_groups_group_id_share_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."share_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_shares" ADD CONSTRAINT "people_shares_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_shares" ADD CONSTRAINT "people_shares_canvas_id_canvases_id_fk" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_group_members" ADD CONSTRAINT "share_group_members_group_id_share_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."share_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_groups" ADD CONSTRAINT "share_groups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_viewer_keys" ADD CONSTRAINT "share_viewer_keys_viewer_id_share_viewers_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."share_viewers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_viewer_keys" ADD CONSTRAINT "share_viewer_keys_secret_id_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."secrets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_viewers" ADD CONSTRAINT "share_viewers_people_share_id_people_shares_id_fk" FOREIGN KEY ("people_share_id") REFERENCES "public"."people_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_viewers" ADD CONSTRAINT "share_viewers_link_share_id_canvas_shares_id_fk" FOREIGN KEY ("link_share_id") REFERENCES "public"."canvas_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_viewers" ADD CONSTRAINT "share_viewers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "people_share_emails_email_idx" ON "people_share_emails" USING btree ("email");--> statement-breakpoint
CREATE INDEX "people_share_groups_group_idx" ON "people_share_groups" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "people_shares_user_idx" ON "people_shares" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "share_group_members_email_idx" ON "share_group_members" USING btree ("email");--> statement-breakpoint
CREATE INDEX "share_viewer_keys_secret_idx" ON "share_viewer_keys" USING btree ("secret_id");--> statement-breakpoint
CREATE INDEX "share_viewers_user_idx" ON "share_viewers" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "canvas_shares" ADD CONSTRAINT "canvas_shares_keys_valid" CHECK ("canvas_shares"."keys" IN ('owner', 'viewer'));