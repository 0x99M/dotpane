ALTER TABLE "panes" ADD COLUMN "gallery_slug" text;--> statement-breakpoint
ALTER TABLE "panes" ADD CONSTRAINT "panes_gallery_slug_length" CHECK (length("panes"."gallery_slug") between 1 and 64);