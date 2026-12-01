CREATE TABLE dbo.audit_selected_checklists (
  audit_id INT NOT NULL REFERENCES dbo.audits(id),
  template_id INT NOT NULL REFERENCES dbo.checklist_templates(id),
  PRIMARY KEY (audit_id, template_id)
);
CREATE INDEX IX_audit_selected_checklists_template
  ON dbo.audit_selected_checklists(template_id, audit_id);
GO
-- Checklist questions can come from explicit item links or a whole-checklist link.
CREATE OR ALTER VIEW dbo.audit_test_questions AS
SELECT cci.check_id, i.id AS checklist_item_id, i.template_id
FROM dbo.check_checklist_items cci
JOIN dbo.checklist_items i ON i.id = cci.checklist_item_id AND i.is_active = 1
JOIN dbo.checklist_templates t ON t.id = i.template_id AND t.is_active = 1
UNION
SELECT ch.id, i.id, i.template_id
FROM dbo.checks ch
JOIN dbo.checklist_templates t ON t.id = ch.checklist_template_id AND t.is_active = 1
JOIN dbo.checklist_items i ON i.template_id = t.id AND i.is_active = 1
WHERE NOT EXISTS (
  SELECT 1 FROM dbo.check_checklist_items cci
  JOIN dbo.checklist_items linked ON linked.id = cci.checklist_item_id
  WHERE cci.check_id = ch.id AND linked.template_id = t.id AND linked.is_active = 1
);
GO
CREATE OR ALTER TRIGGER dbo.trg_capture_audit_test_questions ON dbo.audit_tests AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  INSERT INTO dbo.audit_question_scope (audit_id, check_id, checklist_item_id)
  SELECT link.audit_id, link.check_id, q.checklist_item_id
  FROM inserted link
  JOIN dbo.audits a ON a.id = link.audit_id
  JOIN dbo.audit_test_questions q ON q.check_id = link.check_id
  WHERE (a.template_id IS NULL OR q.template_id = a.template_id)
    AND (NOT EXISTS (SELECT 1 FROM dbo.audit_selected_checklists s WHERE s.audit_id = link.audit_id)
      OR EXISTS (SELECT 1 FROM dbo.audit_selected_checklists s
                 WHERE s.audit_id = link.audit_id AND s.template_id = q.template_id));
END;
GO
-- Populate only empty, open audits that already have a confirmed test or checklist scope.
-- Completed audits and any audit with saved responses or frozen questions are left untouched.
CREATE OR ALTER PROCEDURE dbo.backfill_open_audit_worksheets AS
BEGIN
  SET NOCOUNT ON;
  SELECT a.id, a.template_id INTO #empty_audits
  FROM dbo.audits a
  WHERE a.status = N'in_progress'
    AND NOT EXISTS (SELECT 1 FROM dbo.audit_question_scope q WHERE q.audit_id = a.id)
    AND NOT EXISTS (SELECT 1 FROM dbo.audit_responses r WHERE r.audit_id = a.id);

  INSERT INTO dbo.audit_question_scope (audit_id, check_id, checklist_item_id)
  SELECT a.id, at.check_id, q.checklist_item_id
  FROM #empty_audits a
  JOIN dbo.audit_tests at ON at.audit_id = a.id
  JOIN dbo.audit_test_questions q ON q.check_id = at.check_id
  WHERE a.template_id IS NULL OR q.template_id = a.template_id;

  INSERT INTO dbo.audit_question_scope (audit_id, check_id, checklist_item_id)
  SELECT a.id, NULL, i.id
  FROM #empty_audits a
  JOIN dbo.checklist_templates t ON t.id = a.template_id AND t.is_active = 1
  JOIN dbo.checklist_items i ON i.template_id = t.id AND i.is_active = 1
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.audit_question_scope q WHERE q.audit_id = a.id AND q.checklist_item_id = i.id
  );
  DROP TABLE #empty_audits;
END;
GO
EXEC dbo.backfill_open_audit_worksheets;
GO
CREATE OR ALTER TRIGGER dbo.trg_audits_on_delete ON dbo.audits INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  DELETE FROM dbo.audit_selected_checklists WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_question_scope WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_attachments WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_responses WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_sops WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_tests WHERE audit_id IN (SELECT id FROM deleted);
  UPDATE dbo.corrective_actions SET source_audit_id = NULL WHERE source_audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audits WHERE id IN (SELECT id FROM deleted);
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_checklist_templates_on_delete ON dbo.checklist_templates INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF EXISTS (SELECT 1 FROM dbo.audit_selected_checklists q JOIN deleted d ON d.id = q.template_id)
     OR EXISTS (SELECT 1 FROM dbo.audits a JOIN deleted d ON d.id = a.template_id)
    OR EXISTS (SELECT 1 FROM dbo.audit_question_scope q
       JOIN dbo.checklist_items i ON i.id = q.checklist_item_id JOIN deleted d ON d.id = i.template_id)
    OR EXISTS (SELECT 1 FROM dbo.check_results r JOIN deleted d ON d.id = r.checklist_template_id)
    THROW 51000, 'This checklist is used in an audit or test result. Archive it instead.', 1;
  DELETE FROM dbo.checklist_items WHERE template_id IN (SELECT id FROM deleted);
  UPDATE dbo.check_results SET checklist_template_id = NULL WHERE checklist_template_id IN (SELECT id FROM deleted);
  UPDATE dbo.checks SET checklist_template_id = NULL WHERE checklist_template_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.checklist_templates WHERE id IN (SELECT id FROM deleted);
END;
GO
