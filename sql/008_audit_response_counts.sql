/*
 * Aggregate audit answers: Yes / No / N-A CASE COUNTS per question.
 *
 * The auditor reviews the cases in a workbook (attached at the audit level)
 * and records the totals per question. A question's applicable compliance is
 * Yes / (Yes + No) x 100, compared with the pass threshold BEFORE rounding
 * (src/features/audits/scoring.ts and AUDIT_RESPONSE_*_SQL in types.ts).
 *
 *  - yes_count / no_count / na_count: the totals. All three NULL = answered
 *    the old way (percentages only) or not answered.
 *  - yes_percent / no_percent / na_percent stay, and are still filled in for
 *    count-based answers (rounded, summing to 100) so every existing reader
 *    keeps working. Pass/fail and scores use the counts when they exist.
 *
 * Existing answers, scores, approvals and evidence are not touched.
 * Additive only. Safe to run more than once.
 */
IF COL_LENGTH(N'dbo.audit_responses', N'yes_count') IS NULL
BEGIN
  ALTER TABLE dbo.audit_responses ADD
    yes_count INT NULL,
    no_count  INT NULL,
    na_count  INT NULL;
END
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = N'audit_responses_count_chk'
    AND parent_object_id = OBJECT_ID(N'dbo.audit_responses')
)
BEGIN
  ALTER TABLE dbo.audit_responses ADD CONSTRAINT audit_responses_count_chk CHECK (
    (yes_count IS NULL AND no_count IS NULL AND na_count IS NULL)
    OR (
      -- IS NOT NULL is explicit: a CHECK only rejects FALSE, so without it
      -- a row with one count set and the others NULL would pass as UNKNOWN.
      yes_count IS NOT NULL AND no_count IS NOT NULL AND na_count IS NOT NULL
      AND yes_count BETWEEN 0 AND 1000000
      AND no_count BETWEEN 0 AND 1000000
      AND na_count BETWEEN 0 AND 1000000
    )
  );
END
GO
