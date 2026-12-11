ALTER TABLE "show_segment" ADD COLUMN "trip_map_id" text;--> statement-breakpoint
ALTER TABLE "show_segment" ADD CONSTRAINT "show_segment_trip_map_id_trip_map_id_fk" FOREIGN KEY ("trip_map_id") REFERENCES "public"."trip_map"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "show_segment_trip_map_id_idx" ON "show_segment" USING btree ("trip_map_id");
