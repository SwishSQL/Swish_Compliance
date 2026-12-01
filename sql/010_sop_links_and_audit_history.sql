-- Keep direct SOP assignments and freeze the question membership of existing audits.
CREATE TABLE dbo.sop_domains (
  domain_id INT NOT NULL REFERENCES dbo.domains(id),
  sop_id INT NOT NULL REFERENCES dbo.sops(id),
  PRIMARY KEY (domain_id, sop_id)
);
CREATE INDEX IX_sop_domains_sop ON dbo.sop_domains(sop_id, domain_id);

CREATE TABLE dbo.sop_frameworks (
  framework_id INT NOT NULL REFERENCES dbo.frameworks(id),
  sop_id INT NOT NULL REFERENCES dbo.sops(id),
  PRIMARY KEY (framework_id, sop_id)
);
CREATE INDEX IX_sop_frameworks_sop ON dbo.sop_frameworks(sop_id, framework_id);

CREATE TABLE dbo.sop_tests (
  test_id INT NOT NULL REFERENCES dbo.checks(id),
  sop_id INT NOT NULL REFERENCES dbo.sops(id),
  PRIMARY KEY (test_id, sop_id)
);
CREATE INDEX IX_sop_tests_sop ON dbo.sop_tests(sop_id, test_id);

ALTER TABLE dbo.checklist_items ADD is_active BIT NOT NULL
  CONSTRAINT DF_checklist_items_is_active DEFAULT 1;
GO
DROP INDEX uq_checklist_items_code ON dbo.checklist_items;
CREATE UNIQUE INDEX uq_checklist_items_code ON dbo.checklist_items (code)
WHERE code IS NOT NULL AND is_active = 1;
GO
CREATE TABLE dbo.audit_question_scope (
  id BIGINT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
  audit_id INT NOT NULL REFERENCES dbo.audits(id),
  check_id INT NULL REFERENCES dbo.checks(id),
  checklist_item_id INT NOT NULL REFERENCES dbo.checklist_items(id),
  UNIQUE (audit_id, check_id, checklist_item_id)
);
CREATE INDEX IX_audit_question_scope_item ON dbo.audit_question_scope(checklist_item_id, audit_id);

GO
CREATE OR ALTER PROCEDURE dbo.backfill_sop_links_and_audit_scope AS
BEGIN
  SET NOCOUNT ON;

  INSERT INTO dbo.sop_domains (domain_id, sop_id)
  SELECT id, sop_id FROM dbo.domains WHERE sop_id IS NOT NULL;

  INSERT INTO dbo.sop_frameworks (framework_id, sop_id)
  SELECT id, sop_id FROM dbo.frameworks WHERE sop_id IS NOT NULL;

  INSERT INTO dbo.audit_question_scope (audit_id, check_id, checklist_item_id)
  SELECT at.audit_id, at.check_id, cci.checklist_item_id
  FROM dbo.audit_tests at
  JOIN dbo.check_checklist_items cci ON cci.check_id = at.check_id
  UNION
  SELECT a.id, NULL, i.id
  FROM dbo.audits a JOIN dbo.checklist_items i ON i.template_id = a.template_id;

  -- Preserve answers even if live test links were changed before this migration.
  INSERT INTO dbo.audit_question_scope (audit_id, check_id, checklist_item_id)
  SELECT r.audit_id, NULL, r.item_id FROM dbo.audit_responses r
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.audit_question_scope q
    WHERE q.audit_id = r.audit_id AND q.checklist_item_id = r.item_id
  );
END;
GO
EXEC dbo.backfill_sop_links_and_audit_scope;
GO
CREATE OR ALTER TRIGGER dbo.trg_capture_audit_test_questions ON dbo.audit_tests AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  INSERT INTO dbo.audit_question_scope (audit_id, check_id, checklist_item_id)
  SELECT a.audit_id, a.check_id, i.id
  FROM inserted a JOIN dbo.check_checklist_items cci ON cci.check_id = a.check_id
  JOIN dbo.checklist_items i ON i.id = cci.checklist_item_id AND i.is_active = 1
  JOIN dbo.checklist_templates t ON t.id = i.template_id AND t.is_active = 1;
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_capture_audit_template_questions ON dbo.audits AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  INSERT INTO dbo.audit_question_scope (audit_id, check_id, checklist_item_id)
  SELECT a.id, NULL, i.id FROM inserted a
  JOIN dbo.checklist_templates t ON t.id = a.template_id AND t.is_active = 1
  JOIN dbo.checklist_items i ON i.template_id = t.id AND i.is_active = 1;
END;
GO
CREATE OR ALTER VIEW dbo.sop_domain_membership AS
SELECT domain_id, sop_id FROM dbo.sop_domains
UNION SELECT home_domain_id, id FROM dbo.sops WHERE home_domain_id IS NOT NULL;
GO
CREATE OR ALTER VIEW dbo.sop_framework_membership AS
SELECT framework_id, sop_id FROM dbo.sop_frameworks
UNION SELECT f.id, d.sop_id
FROM dbo.frameworks f JOIN dbo.sop_domain_membership d ON d.domain_id = f.domain_id;
GO
-- Full/Framework Audits use a framework's explicit assignments when present,
-- matching the precedence used before multiple SOP associations were added.
CREATE OR ALTER VIEW dbo.sop_audit_frameworks AS
SELECT framework_id, sop_id FROM dbo.sop_frameworks
UNION SELECT f.id, d.sop_id
FROM dbo.frameworks f JOIN dbo.sop_domains d ON d.domain_id = f.domain_id
WHERE NOT EXISTS (SELECT 1 FROM dbo.sop_frameworks x WHERE x.framework_id = f.id);
GO
CREATE OR ALTER TRIGGER dbo.trg_domains_legacy_sop ON dbo.domains AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT UPDATE(sop_id) RETURN;
  INSERT INTO dbo.sop_domains (domain_id, sop_id)
  SELECT i.id, i.sop_id FROM inserted i
  WHERE i.sop_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM dbo.sop_domains l WITH (UPDLOCK, HOLDLOCK)
    WHERE l.domain_id = i.id AND l.sop_id = i.sop_id
  );
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_frameworks_legacy_sop ON dbo.frameworks AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT UPDATE(sop_id) RETURN;
  INSERT INTO dbo.sop_frameworks (framework_id, sop_id)
  SELECT i.id, i.sop_id FROM inserted i
  WHERE i.sop_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM dbo.sop_frameworks l WITH (UPDLOCK, HOLDLOCK)
    WHERE l.framework_id = i.id AND l.sop_id = i.sop_id
  );
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_audits_on_delete ON dbo.audits INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  DELETE FROM dbo.audit_question_scope WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_attachments WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_responses WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_sops WHERE audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_tests WHERE audit_id IN (SELECT id FROM deleted);
  UPDATE dbo.corrective_actions SET source_audit_id = NULL WHERE source_audit_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audits WHERE id IN (SELECT id FROM deleted);
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_checklist_items_on_delete ON dbo.checklist_items INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF EXISTS (SELECT 1 FROM dbo.audit_question_scope q JOIN deleted d ON d.id = q.checklist_item_id)
    OR EXISTS (SELECT 1 FROM dbo.audit_responses r JOIN deleted d ON d.id = r.item_id)
    OR EXISTS (SELECT 1 FROM dbo.checklist_item_answers r JOIN deleted d ON d.id = r.item_id)
    OR EXISTS (SELECT 1 FROM dbo.corrective_actions c JOIN deleted d ON d.id = c.source_item_id)
    THROW 51000, 'This question has audit history. Archive it instead.', 1;
  DELETE FROM dbo.audit_responses WHERE item_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.check_checklist_items WHERE checklist_item_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.checklist_item_answers WHERE item_id IN (SELECT id FROM deleted);
  UPDATE dbo.corrective_actions SET source_item_id = NULL WHERE source_item_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.checklist_items WHERE id IN (SELECT id FROM deleted);
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_checks_on_delete ON dbo.checks INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF EXISTS (SELECT 1 FROM dbo.audit_tests a JOIN deleted d ON d.id = a.check_id)
    THROW 51000, 'This test is used in an audit. Archive it instead.', 1;
  DELETE FROM dbo.sop_tests WHERE test_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_tests WHERE check_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.check_checklist_items WHERE check_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.check_results WHERE check_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.checks WHERE id IN (SELECT id FROM deleted);
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_controls_on_delete ON dbo.controls INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF EXISTS (SELECT 1 FROM dbo.audits a JOIN deleted d ON d.id = a.control_id)
    OR EXISTS (SELECT 1 FROM dbo.audit_tests a JOIN dbo.checks c ON c.id = a.check_id JOIN deleted d ON d.id = c.control_id)
    THROW 51000, 'This control is used in an audit. Archive it instead.', 1;
  DELETE FROM dbo.control_links WHERE control_id IN (SELECT id FROM deleted);
  UPDATE dbo.audits SET control_id = NULL WHERE control_id IN (SELECT id FROM deleted);
  UPDATE dbo.checks SET control_id = NULL WHERE control_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.controls WHERE id IN (SELECT id FROM deleted);
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_domains_on_delete ON dbo.domains INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF EXISTS (SELECT 1 FROM dbo.audits a JOIN deleted d ON d.id = a.domain_id)
    OR EXISTS (
      SELECT 1 FROM dbo.audit_tests a JOIN dbo.checks ch ON ch.id = a.check_id
      JOIN dbo.controls c ON c.id = ch.control_id JOIN dbo.frameworks f ON f.id = c.framework_id
      JOIN deleted d ON d.id = f.domain_id
    )
    THROW 51000, 'This domain is used in an audit. Archive it instead.', 1;
  DELETE FROM dbo.sop_domains WHERE domain_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.user_domains WHERE domain_id IN (SELECT id FROM deleted);
  UPDATE dbo.audits SET domain_id = NULL WHERE domain_id IN (SELECT id FROM deleted);
  UPDATE dbo.frameworks SET domain_id = NULL WHERE domain_id IN (SELECT id FROM deleted);
  UPDATE dbo.sops SET home_domain_id = NULL WHERE home_domain_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.domains WHERE id IN (SELECT id FROM deleted);
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_frameworks_on_delete ON dbo.frameworks INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF EXISTS (SELECT 1 FROM dbo.audits a JOIN deleted d ON d.id = a.framework_id)
    OR EXISTS (
      SELECT 1 FROM dbo.audit_tests a JOIN dbo.checks ch ON ch.id = a.check_id
      JOIN dbo.controls c ON c.id = ch.control_id JOIN deleted d ON d.id = c.framework_id
    )
    THROW 51000, 'This framework is used in an audit. Archive it instead.', 1;
  DELETE FROM dbo.sop_frameworks WHERE framework_id IN (SELECT id FROM deleted);
  UPDATE dbo.audits SET framework_id = NULL WHERE framework_id IN (SELECT id FROM deleted);
  UPDATE dbo.controls SET framework_id = NULL WHERE framework_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.frameworks WHERE id IN (SELECT id FROM deleted);
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_sops_on_delete ON dbo.sops INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF EXISTS (SELECT 1 FROM dbo.audits a JOIN deleted d ON d.id = a.policy_id)
    OR EXISTS (SELECT 1 FROM dbo.audit_sops a JOIN deleted d ON d.id = a.sop_id)
    THROW 51000, 'This SOP is used in an audit. Archive it instead.', 1;
  DELETE FROM dbo.sop_domains WHERE sop_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.sop_frameworks WHERE sop_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.sop_tests WHERE sop_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.control_links WHERE entity_type = N'sop' AND entity_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.audit_sops WHERE sop_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.sop_acknowledgments WHERE sop_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.sop_departments WHERE sop_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.sop_versions WHERE sop_id IN (SELECT id FROM deleted);
  UPDATE dbo.audits SET policy_id = NULL WHERE policy_id IN (SELECT id FROM deleted);
  UPDATE dbo.domains SET sop_id = NULL WHERE sop_id IN (SELECT id FROM deleted);
  UPDATE dbo.frameworks SET sop_id = NULL WHERE sop_id IN (SELECT id FROM deleted);
  DELETE FROM dbo.sops WHERE id IN (SELECT id FROM deleted);
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_protect_audited_question ON dbo.checklist_items AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT (UPDATE(question) OR UPDATE(guidance) OR UPDATE(weight) OR UPDATE(is_critical)
    OR UPDATE(template_id) OR UPDATE(sort_order) OR UPDATE(section) OR UPDATE(code)) RETURN;
  IF EXISTS (
    SELECT 1 FROM inserted i JOIN deleted d ON d.id = i.id
    WHERE (EXISTS (SELECT 1 FROM dbo.audit_question_scope q WHERE q.checklist_item_id = d.id)
        OR EXISTS (SELECT 1 FROM dbo.audit_responses r WHERE r.item_id = d.id)
        OR EXISTS (SELECT 1 FROM dbo.checklist_item_answers a WHERE a.item_id = d.id)
        OR EXISTS (SELECT 1 FROM dbo.corrective_actions c WHERE c.source_item_id = d.id))
      AND EXISTS (
        SELECT i.question, i.guidance, i.weight, i.is_critical, i.template_id, i.sort_order, i.section, i.code
        EXCEPT
        SELECT d.question, d.guidance, d.weight, d.is_critical, d.template_id, d.sort_order, d.section, d.code
      )
  )
    THROW 51000, 'This question has audit history. Edit it in the library to create a new version.', 1;
END;
GO
CREATE OR ALTER TRIGGER dbo.trg_checklist_templates_on_delete ON dbo.checklist_templates INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF EXISTS (SELECT 1 FROM dbo.audits a JOIN deleted d ON d.id = a.template_id)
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
