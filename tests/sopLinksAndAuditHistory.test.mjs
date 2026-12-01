import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { splitBatches } from "../scripts/splitBatches.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const batches = splitBatches(read("sql/010_sop_links_and_audit_history.sql"));
const batch = (name) => {
  const statement = batches.find((text) => text.includes(name));
  assert.ok(statement, name);
  return statement;
};

test("migration backfills live test links, legacy checklists and historical answers", () => {
  const backfill = batch("CREATE OR ALTER PROCEDURE dbo.backfill_sop_links_and_audit_scope");
  assert.match(backfill, /SELECT id, sop_id FROM dbo\.domains/);
  assert.match(backfill, /SELECT id, sop_id FROM dbo\.frameworks/);
  assert.match(backfill, /FROM dbo\.audit_tests at/);
  assert.match(backfill, /FROM dbo\.audits a JOIN dbo\.checklist_items i ON i\.template_id = a\.template_id/);
  assert.match(backfill, /SELECT r\.audit_id, NULL, r\.item_id FROM dbo\.audit_responses/);
  assert.doesNotMatch(backfill, /DELETE|UPDATE|TRUNCATE/i);
});

test("new audit scope captures active questions once and historical reads use captured membership", () => {
  const capture = batch("CREATE OR ALTER TRIGGER dbo.trg_capture_audit_test_questions");
  assert.match(capture, /i\.is_active = 1/);
  assert.match(capture, /t\.is_active = 1/);
  const repository = read("src/features/audits/repository.ts");
  assert.match(repository, /FROM audit_question_scope q\s+JOIN audits a/);
  assert.doesNotMatch(repository, /JOIN check_checklist_items/);
});

test("hard delete guards audit history and deleting SOPs leaves linked records intact", () => {
  const question = batch("CREATE OR ALTER TRIGGER dbo.trg_checklist_items_on_delete");
  assert.ok(question.indexOf("THROW") < question.indexOf("DELETE FROM dbo.audit_responses"));
  for (const name of ["sops", "domains", "frameworks", "controls", "checklist_templates"]) {
    assert.match(batch(`CREATE OR ALTER TRIGGER dbo.trg_${name}_on_delete`), /THROW[^\n]*Archive it instead/);
  }
  const sop = batch("CREATE OR ALTER TRIGGER dbo.trg_sops_on_delete");
  assert.doesNotMatch(sop, /DELETE FROM dbo\.(domains|frameworks|controls|checks)\b/);
});

test("permanent test deletion protects audits, frozen scope and recorded results", () => {
  const migration = read("sql/011_protect_test_history.sql");
  const firstDelete = migration.indexOf("DELETE FROM");
  for (const table of ["audit_tests", "audit_question_scope", "check_results"]) {
    assert.ok(migration.indexOf(`FROM dbo.${table} `) > 0);
    assert.ok(migration.indexOf(`FROM dbo.${table} `) < firstDelete);
  }
  assert.doesNotMatch(migration, /DELETE FROM dbo\.(audit_tests|audit_question_scope|check_results)\b/);
  assert.match(migration, /THROW[^\n]*Archive it instead/);
});

test("test detail exposes the shared delete dialog and archive under the existing permission", () => {
  const page = read("src/app/(authed)/tests/[id]/page.tsx");
  assert.match(page, /canDeleteOrArchive\(user\)[\s\S]*<ArchiveLibraryRecord kind="check"[\s\S]*<DeleteEntityButton entityType="check"/);
});

test("test metadata can be edited without updating audit scope or results", () => {
  const page = read("src/app/(authed)/tests/[id]/page.tsx");
  assert.match(page, /const canEdit = canEditSops\(user\)/);
  assert.match(page, /canEdit && <EditLibraryRecord kind="check" record=\{check\}/);

  const action = read("src/features/library/recordActions.ts")
    .split("export async function updateLibraryRecordAction")[1]
    .split("export async function setLibraryArchiveAction")[0];
  assert.match(action, /canEditSops\(user\)/);
  assert.match(action, /sopLinkScope\(user, "test", id\)/);
  assert.match(action, /UPDATE \$\{table\} SET name = \$2, description = \$3 WHERE id = \$1/);
  assert.doesNotMatch(action, /audit_responses|audit_question_scope|audit_tests|check_results/);
});

test("audit questions include the legacy whole-checklist links available at assignment", () => {
  const sql = splitBatches(read("sql/012_load_audit_checklist_questions.sql"));
  const questions = sql.find((statement) => statement.includes("CREATE OR ALTER VIEW dbo.audit_test_questions"));
  assert.match(questions, /FROM dbo\.check_checklist_items/);
  assert.match(questions, /t\.id = ch\.checklist_template_id AND t\.is_active = 1/);
  assert.match(questions, /i\.template_id = t\.id AND i\.is_active = 1/);
  const scope = read("src/features/audits/scope.ts");
  assert.match(scope, /COUNT\(DISTINCT q\.checklist_item_id\)/);
  assert.match(scope, /FROM audit_test_questions q/);
});

test("assigned checklists are frozen at creation, with all active questions and no duplicates in scoring", () => {
  const actions = read("src/features/audits/actions.ts");
  const create = actions.split("export async function createAuditAction")[1].split("export async function ")[0];
  assert.ok(create.indexOf("INSERT INTO audit_selected_checklists") < create.indexOf("await captureAuditWorksheet"));
  assert.match(create, /if \(!questionCount\) redirect/);
  const repository = read("src/features/audits/repository.ts");
  assert.match(repository, /captureAuditWorksheet[\s\S]*INSERT INTO audit_question_scope[\s\S]*audit_selected_checklists[\s\S]*COUNT\(DISTINCT checklist_item_id\)/);
  assert.match(repository, /FROM checklist_items i[\s\S]*LEFT JOIN audit_responses r[\s\S]*WHERE i\.id IN \(\s*SELECT q\.checklist_item_id FROM audit_question_scope/);
});

test("the worksheet backfill only touches empty open audits and empty audits cannot be submitted", () => {
  const sql = read("sql/012_load_audit_checklist_questions.sql");
  const backfill = sql.split("CREATE OR ALTER PROCEDURE dbo.backfill_open_audit_worksheets")[1].split("\nGO")[0];
  assert.match(backfill, /a\.status = N'in_progress'/);
  assert.match(backfill, /NOT EXISTS \(SELECT 1 FROM dbo\.audit_question_scope q WHERE q\.audit_id = a\.id\)/);
  assert.match(backfill, /NOT EXISTS \(SELECT 1 FROM dbo\.audit_responses r WHERE r\.audit_id = a\.id\)/);
  assert.doesNotMatch(backfill, /(UPDATE|DELETE FROM) dbo\.(audits|audit_responses)/);
  const repository = read("src/features/audits/repository.ts");
  assert.match(repository, /status = 'in_progress'\s+AND EXISTS \(SELECT 1 FROM audit_question_scope WHERE audit_id = \$1\)/);
});
