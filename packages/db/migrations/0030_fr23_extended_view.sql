ALTER TABLE "canvases" ADD COLUMN "extended_opens" text DEFAULT 'hover' NOT NULL;--> statement-breakpoint
ALTER TABLE "instances" ADD COLUMN "extended_off" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_extended_opens" CHECK ("canvases"."extended_opens" in ('hover', 'button', 'off'));