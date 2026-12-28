DROP INDEX "license_keys_seller_idx";--> statement-breakpoint
DROP INDEX "listings_status_idx";--> statement-breakpoint
DROP INDEX "panes_user_updated_idx";--> statement-breakpoint
DROP INDEX "proxy_logs_user_created_idx";--> statement-breakpoint
CREATE INDEX "audit_log_target_idx" ON "audit_log" USING btree ("target_id") WHERE "audit_log"."target_type" IN ('invite', 'plan');--> statement-breakpoint
CREATE INDEX "magic_links_email_idx" ON "magic_links" USING btree ("email");--> statement-breakpoint
CREATE INDEX "referral_rewards_pending_idx" ON "referral_rewards" USING btree ("created_at","id") WHERE "referral_rewards"."applied_at" IS NULL;--> statement-breakpoint
CREATE INDEX "referrals_unqualified_idx" ON "referrals" USING btree ("created_at") WHERE "referrals"."qualified_at" IS NULL;--> statement-breakpoint
CREATE INDEX "referrals_qualified_idx" ON "referrals" USING btree ("inviter_id") WHERE "referrals"."qualified_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "license_keys_seller_idx" ON "license_keys" USING btree ("seller_id","created_at");--> statement-breakpoint
CREATE INDEX "listings_status_idx" ON "listings" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "panes_user_updated_idx" ON "panes" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "proxy_logs_user_created_idx" ON "proxy_logs" USING btree ("user_id","created_at","id");--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_sections_size" CHECK (case when jsonb_typeof("canvases"."sections") = 'array' then jsonb_array_length("canvases"."sections") <= 50 and length("canvases"."sections"::text) <= 20000 else true end);--> statement-breakpoint
ALTER TABLE "oauth_clients" ADD CONSTRAINT "oauth_clients_redirect_uris_size" CHECK (case when jsonb_typeof("oauth_clients"."redirect_uris") = 'array' then jsonb_array_length("oauth_clients"."redirect_uris") between 1 and 5 and length("oauth_clients"."redirect_uris"::text) <= 20100 else false end);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_name_length" CHECK ("users"."name" IS NULL OR length("users"."name") <= 100);