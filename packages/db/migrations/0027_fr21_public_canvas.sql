CREATE TABLE "wall_draws" (
	"day" date PRIMARY KEY NOT NULL,
	"placements" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wall_panes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"source_pane_id" uuid,
	"name" text NOT NULL,
	"by" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"link" text NOT NULL,
	"categories" jsonb NOT NULL,
	"pending" jsonb,
	"pending_at" timestamp with time zone,
	"live" jsonb,
	"live_at" timestamp with time zone,
	"note" text,
	"rejected_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"size_plan" text DEFAULT 'free' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wall_panes_one_per_user" UNIQUE("user_id"),
	CONSTRAINT "wall_panes_name_length" CHECK (length("wall_panes"."name") between 1 and 80),
	CONSTRAINT "wall_panes_by_length" CHECK (length("wall_panes"."by") between 1 and 40),
	CONSTRAINT "wall_panes_tagline_length" CHECK (length("wall_panes"."tagline") <= 140),
	CONSTRAINT "wall_panes_link" CHECK ("wall_panes"."link" LIKE 'https://%' AND length("wall_panes"."link") <= 2048),
	CONSTRAINT "wall_panes_note_length" CHECK ("wall_panes"."note" IS NULL OR length("wall_panes"."note") <= 500),
	CONSTRAINT "wall_panes_size_plan" CHECK ("wall_panes"."size_plan" in ('free', 'pro', 'max', 'ultra')),
	CONSTRAINT "wall_panes_pending_at" CHECK (("wall_panes"."pending" IS NULL) = ("wall_panes"."pending_at" IS NULL)),
	CONSTRAINT "wall_panes_live_at" CHECK (("wall_panes"."live" IS NULL) = ("wall_panes"."live_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "wall_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"wall_pane_id" uuid NOT NULL,
	"reporter_id" uuid,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wall_reports_reason_length" CHECK (length("wall_reports"."reason") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "wall_panes" ADD CONSTRAINT "wall_panes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wall_panes" ADD CONSTRAINT "wall_panes_source_pane_id_panes_id_fk" FOREIGN KEY ("source_pane_id") REFERENCES "public"."panes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wall_reports" ADD CONSTRAINT "wall_reports_wall_pane_id_wall_panes_id_fk" FOREIGN KEY ("wall_pane_id") REFERENCES "public"."wall_panes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wall_reports" ADD CONSTRAINT "wall_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wall_panes_source_pane_idx" ON "wall_panes" USING btree ("source_pane_id") WHERE "wall_panes"."source_pane_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "wall_panes_pending_idx" ON "wall_panes" USING btree ("pending_at") WHERE "wall_panes"."pending" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "wall_reports_pane_idx" ON "wall_reports" USING btree ("wall_pane_id","created_at");--> statement-breakpoint
CREATE INDEX "wall_reports_reporter_idx" ON "wall_reports" USING btree ("reporter_id") WHERE "wall_reports"."reporter_id" IS NOT NULL;