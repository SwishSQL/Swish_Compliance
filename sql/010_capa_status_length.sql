/*
 * corrective_actions.status was NVARCHAR(30), but the CAPA workflow's
 * "pending_compliance_verification" status is 31 characters. Forwarding a
 * CAPA from manager review to Compliance therefore failed with "String or
 * binary data would be truncated" and the CAPA page showed an application
 * error. Widen the column; no data changes.
 *
 * Widening an NVARCHAR keeps its default and the idx_capa_status index.
 * Safe to run more than once.
 */
IF EXISTS (
  SELECT 1 FROM sys.columns
  WHERE object_id = OBJECT_ID(N'dbo.corrective_actions') AND name = N'status' AND max_length < 80
)
  ALTER TABLE dbo.corrective_actions ALTER COLUMN status NVARCHAR(40) NOT NULL;
GO
