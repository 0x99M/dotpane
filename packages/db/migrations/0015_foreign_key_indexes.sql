CREATE INDEX "alerts_instance_idx" ON "alerts" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "alerts_canvas_idx" ON "alerts" USING btree ("canvas_id");--> statement-breakpoint
CREATE INDEX "key_redemptions_user_idx" ON "key_redemptions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "listing_reports_reporter_idx" ON "listing_reports" USING btree ("reporter_id");--> statement-breakpoint
CREATE INDEX "listings_source_pane_idx" ON "listings" USING btree ("source_pane_id") WHERE "listings"."source_pane_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "oauth_codes_grant_idx" ON "oauth_codes" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "oauth_grants_client_idx" ON "oauth_grants" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "panes_listing_idx" ON "panes" USING btree ("listing_id") WHERE "panes"."listing_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "panes_redemption_idx" ON "panes" USING btree ("redemption_id") WHERE "panes"."redemption_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "users_last_canvas_idx" ON "users" USING btree ("last_canvas_id") WHERE "users"."last_canvas_id" IS NOT NULL;