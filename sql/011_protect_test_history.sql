-- A test with recorded results or audit history must be archived.
CREATE OR ALTER TRIGGER dbo.trg_checks_on_delete ON dbo.checks INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;

  IF EXISTS (SELECT 1 FROM dbo.audit_tests a JOIN deleted d ON d.id = a.check_id)
    OR EXISTS (SELECT 1 FROM dbo.audit_question_scope q JOIN deleted d ON d.id = q.check_id)
    OR EXISTS (SELECT 1 FROM dbo.check_results r JOIN deleted d ON d.id = r.check_id)
    THROW 51000, 'This test has audit history or recorded results. Archive it instead.', 1;

  DELETE FROM dbo.control_links
  WHERE entity_type = N'check' AND entity_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.sop_tests WHERE test_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.check_checklist_items WHERE check_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.checks WHERE id IN (SELECT id FROM deleted);
END;
GO
