ALTER TABLE "instances" DROP CONSTRAINT "instances_geometry";--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN "kind" text DEFAULT 'dashboard' NOT NULL;--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN "sections" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_kind" CHECK ("canvases"."kind" in ('dashboard', 'board'));--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_sections_array" CHECK (jsonb_typeof("canvases"."sections") = 'array');--> statement-breakpoint
ALTER TABLE "instances" ADD CONSTRAINT "instances_geometry" CHECK ("instances"."x" between -10000 and 10000 and "instances"."y" between -10000 and 10000 and "instances"."w" >= 1 and "instances"."h" >= 1);