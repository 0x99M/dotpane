CREATE TABLE "wall_stats" (
	"wall_pane_id" uuid NOT NULL,
	"day" date NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"opens" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "wall_stats_wall_pane_id_day_pk" PRIMARY KEY("wall_pane_id","day"),
	CONSTRAINT "wall_stats_counts" CHECK ("wall_stats"."views" >= 0 AND "wall_stats"."opens" >= 0 AND "wall_stats"."clicks" >= 0)
);
--> statement-breakpoint
ALTER TABLE "wall_stats" ADD CONSTRAINT "wall_stats_wall_pane_id_wall_panes_id_fk" FOREIGN KEY ("wall_pane_id") REFERENCES "public"."wall_panes"("id") ON DELETE cascade ON UPDATE no action;