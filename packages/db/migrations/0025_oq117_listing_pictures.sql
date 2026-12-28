CREATE TABLE "listing_pictures" (
	"listing_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"mime" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" "bytea" NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_pictures_listing_id_version_kind_pk" PRIMARY KEY("listing_id","version","kind"),
	CONSTRAINT "listing_pictures_kind" CHECK ("listing_pictures"."kind" in ('usual', 'wide', 'phone')),
	CONSTRAINT "listing_pictures_mime" CHECK ("listing_pictures"."mime" in ('image/png', 'image/webp')),
	CONSTRAINT "listing_pictures_bytes" CHECK (octet_length("listing_pictures"."bytes") between 1 and 524288)
);
--> statement-breakpoint
ALTER TABLE "listing_pictures" ADD CONSTRAINT "listing_pictures_version_fk" FOREIGN KEY ("listing_id","version") REFERENCES "public"."listing_versions"("listing_id","number") ON DELETE cascade ON UPDATE no action;