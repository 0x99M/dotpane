ALTER TABLE "panes" ADD COLUMN "write_hosts" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "secrets" ADD COLUMN "placement" text DEFAULT 'header' NOT NULL;--> statement-breakpoint
-- LR-64: keys already connected to a pane keep working wherever that pane puts them; new keys,
-- and keys not in use, go in one header unless their owner allows more.
UPDATE "secrets" SET "placement" = 'anywhere' WHERE "id" IN (SELECT "secret_id" FROM "instance_secret_bindings" UNION SELECT "secret_id" FROM "preview_bindings");
