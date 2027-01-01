CREATE TABLE "GstRecord" (
 "id" UUID PRIMARY KEY, "kind" TEXT NOT NULL, "period" TEXT NOT NULL,
 "registration" TEXT NOT NULL, "actorId" UUID NOT NULL REFERENCES "User"("id"),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "payload" JSONB NOT NULL
);
CREATE INDEX "GstRecord_registration_kind_period_createdAt_idx" ON "GstRecord"("registration","kind","period","createdAt");
ALTER TABLE "GstRecord" ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION prevent_gst_record_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'GST working papers are append only'; END; $$;
CREATE TRIGGER gst_record_immutable BEFORE UPDATE OR DELETE ON "GstRecord"
FOR EACH ROW EXECUTE FUNCTION prevent_gst_record_change();
