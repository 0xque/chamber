ALTER TABLE tasks ADD COLUMN submitted_by TEXT REFERENCES users(id);
ALTER TABLE tasks ADD COLUMN filing_required INTEGER NOT NULL DEFAULT 0 CHECK(filing_required IN (0,1));
ALTER TABLE filing_evidence ADD COLUMN confirms_filing INTEGER NOT NULL DEFAULT 0 CHECK(confirms_filing IN (0,1));
CREATE UNIQUE INDEX filing_confirmation_per_task
 ON filing_evidence(firm_id,task_id) WHERE confirms_filing=1;
