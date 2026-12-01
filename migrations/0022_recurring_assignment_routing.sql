ALTER TABLE service_templates ADD COLUMN filing_required INTEGER NOT NULL DEFAULT 0 CHECK(filing_required IN (0,1));
ALTER TABLE service_enrollments ADD COLUMN reviewer_id TEXT REFERENCES users(id)
 CHECK(reviewer_id IS NULL OR reviewer_id IS NOT assignee_id);
