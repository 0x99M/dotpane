CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"meta" jsonb,
	"ip" "inet",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "canvases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"columns" integer DEFAULT 12 NOT NULL,
	"cell_height" integer DEFAULT 64 NOT NULL,
	"position" integer NOT NULL,
	"layout_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "canvases_name_length" CHECK (length("canvases"."name") between 1 and 60),
	CONSTRAINT "canvases_columns_range" CHECK ("canvases"."columns" between 6 and 24),
	CONSTRAINT "canvases_cell_height_range" CHECK ("canvases"."cell_height" between 40 and 120)
);
--> statement-breakpoint
CREATE TABLE "instance_secret_bindings" (
	"instance_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"secret_id" uuid NOT NULL,
	CONSTRAINT "instance_secret_bindings_instance_id_slot_pk" PRIMARY KEY("instance_id","slot")
);
--> statement-breakpoint
CREATE TABLE "instance_storage" (
	"instance_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"size_bytes" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "instance_storage_instance_id_key_pk" PRIMARY KEY("instance_id","key"),
	CONSTRAINT "instance_storage_key_length" CHECK (length("instance_storage"."key") between 1 and 128)
);
--> statement-breakpoint
CREATE TABLE "instances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"canvas_id" uuid NOT NULL,
	"pane_id" uuid NOT NULL,
	"pinned_version_number" integer,
	"x" integer NOT NULL,
	"y" integer NOT NULL,
	"w" integer NOT NULL,
	"h" integer NOT NULL,
	"props" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "instances_geometry" CHECK ("instances"."x" >= 0 and "instances"."y" >= 0 and "instances"."w" >= 1 and "instances"."h" >= 1)
);
--> statement-breakpoint
CREATE TABLE "invites" (
	"email" text PRIMARY KEY NOT NULL,
	"invited_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "invites_email_lowercase" CHECK ("email" = lower("email"))
);
--> statement-breakpoint
CREATE TABLE "magic_links" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"request_ip" "inet",
	CONSTRAINT "magic_links_email_lowercase" CHECK ("email" = lower("email"))
);
--> statement-breakpoint
CREATE TABLE "pane_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"pane_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"html" text NOT NULL,
	"css" text NOT NULL,
	"js" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pane_versions_pane_number_unique" UNIQUE("pane_id","number"),
	CONSTRAINT "pane_versions_number_positive" CHECK ("pane_versions"."number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "panes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"draft_html" text DEFAULT '' NOT NULL,
	"draft_css" text DEFAULT '' NOT NULL,
	"draft_js" text DEFAULT '' NOT NULL,
	"draft_manifest" jsonb NOT NULL,
	"draft_updated_at" timestamp with time zone,
	"latest_version_number" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "panes_name_length" CHECK (length("panes"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "preview_bindings" (
	"pane_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"secret_id" uuid NOT NULL,
	CONSTRAINT "preview_bindings_pane_id_slot_pk" PRIMARY KEY("pane_id","slot")
);
--> statement-breakpoint
CREATE TABLE "proxy_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"instance_id" uuid,
	"pane_id" uuid,
	"method" text NOT NULL,
	"host" text NOT NULL,
	"url_template" text NOT NULL,
	"status" integer,
	"error_code" text,
	"duration_ms" integer NOT NULL,
	"response_bytes" integer,
	"cache_hit" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "secrets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"iv" "bytea" NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"auth_tag" "bytea" NOT NULL,
	"hint" text NOT NULL,
	"allowed_hosts" text[] NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secrets_user_name_unique" UNIQUE("user_id","name"),
	CONSTRAINT "secrets_name_format" CHECK ("secrets"."name" ~ '^[A-Z][A-Z0-9_]{0,63}$'),
	CONSTRAINT "secrets_allowed_hosts_count" CHECK (cardinality("secrets"."allowed_hosts") between 1 and 10)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_agent" text,
	"ip" "inet"
);
--> statement-breakpoint
CREATE TABLE "usage_monthly" (
	"user_id" uuid NOT NULL,
	"month" date NOT NULL,
	"proxy_calls" integer DEFAULT 0 NOT NULL,
	"cache_hits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_monthly_user_id_month_pk" PRIMARY KEY("user_id","month")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"avatar_url" text,
	"github_id" text,
	"wrapped_dek" text,
	"kms_key_id" text,
	"last_canvas_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_github_id_unique" UNIQUE("github_id"),
	CONSTRAINT "users_email_lowercase" CHECK ("email" = lower("email"))
);
--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_secret_bindings" ADD CONSTRAINT "instance_secret_bindings_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_secret_bindings" ADD CONSTRAINT "instance_secret_bindings_secret_id_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."secrets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_storage" ADD CONSTRAINT "instance_storage_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instances" ADD CONSTRAINT "instances_canvas_id_canvases_id_fk" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instances" ADD CONSTRAINT "instances_pane_id_panes_id_fk" FOREIGN KEY ("pane_id") REFERENCES "public"."panes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pane_versions" ADD CONSTRAINT "pane_versions_pane_id_panes_id_fk" FOREIGN KEY ("pane_id") REFERENCES "public"."panes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "panes" ADD CONSTRAINT "panes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_bindings" ADD CONSTRAINT "preview_bindings_pane_id_panes_id_fk" FOREIGN KEY ("pane_id") REFERENCES "public"."panes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_bindings" ADD CONSTRAINT "preview_bindings_secret_id_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."secrets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "secrets" ADD CONSTRAINT "secrets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_last_canvas_id_canvases_id_fk" FOREIGN KEY ("last_canvas_id") REFERENCES "public"."canvases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_user_created_idx" ON "audit_log" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_created_idx" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "canvases_user_position_idx" ON "canvases" USING btree ("user_id","position");--> statement-breakpoint
CREATE INDEX "instance_bindings_secret_idx" ON "instance_secret_bindings" USING btree ("secret_id");--> statement-breakpoint
CREATE INDEX "instances_canvas_idx" ON "instances" USING btree ("canvas_id");--> statement-breakpoint
CREATE INDEX "instances_pane_idx" ON "instances" USING btree ("pane_id");--> statement-breakpoint
CREATE INDEX "magic_links_created_idx" ON "magic_links" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "panes_user_updated_idx" ON "panes" USING btree ("user_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "preview_bindings_secret_idx" ON "preview_bindings" USING btree ("secret_id");--> statement-breakpoint
CREATE INDEX "proxy_logs_user_created_idx" ON "proxy_logs" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "proxy_logs_created_idx" ON "proxy_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");