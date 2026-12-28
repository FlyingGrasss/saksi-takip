-- AI comment on one lab result. Only a finished text is stored.
CREATE TABLE "lab_interpretations" (
    "labResultId" UUID NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "text" VARCHAR(2000) NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "lab_interpretations_pkey" PRIMARY KEY ("labResultId"),
    CONSTRAINT "lab_interpretations_labResultId_fkey" FOREIGN KEY ("labResultId")
        REFERENCES "lab_results"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- As in the other tables: Prisma connects as the owner, nobody else gets access.
ALTER TABLE "lab_interpretations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "lab_interpretations" FROM PUBLIC;

DO $$
DECLARE
    role_name TEXT;
BEGIN
    FOR role_name IN
        SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
    LOOP
        EXECUTE format('REVOKE ALL ON TABLE "lab_interpretations" FROM %I', role_name);
    END LOOP;
END
$$;
