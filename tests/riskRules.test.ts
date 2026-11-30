import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  DEFAULT_RISK_CONFIG,
  addMonths,
  bandFor,
  bandRanges,
  canCreateRiskFor,
  canDecideAssessment,
  canEditRisk,
  canTakeTreatmentAction,
  canViewRisk,
  configProblem,
  currentScore,
  isBreach,
  nextTreatmentStatus,
  parseRegisterFilters,
  withinTolerance,
  type RiskActor,
  type TreatmentRef,
} from "../src/features/risks/rules.ts";
import { effectivePermissions } from "../src/lib/auth/permissions.ts";
import { splitBatches } from "../scripts/splitBatches.mjs";

const cfg = DEFAULT_RISK_CONFIG;
const actor = (roles: string[], over: Partial<RiskActor> = {}): RiskActor => ({
  id: 1,
  permissions: effectivePermissions(roles),
  fullScope: roles.some((r) => ["compliance", "business_excellence", "ceo", "opex", "admin"].includes(r)),
  departmentIds: [],
  ...over,
});
const procurement = { department_id: 10, owner_id: 50, created_by: 60 };

test("score bands and tolerance on the default 5×5 matrix", () => {
  assert.equal(bandFor(4, cfg), "low");
  assert.equal(bandFor(5, cfg), "moderate");
  assert.equal(bandFor(9, cfg), "moderate");
  assert.equal(bandFor(10, cfg), "high");
  assert.equal(bandFor(16, cfg), "high");
  assert.equal(bandFor(17, cfg), "critical");
  assert.equal(bandFor(25, cfg), "critical");
  assert.equal(withinTolerance(9, cfg), true); // the Procurement target of 8 is within
  assert.equal(withinTolerance(12, cfg), false);
  assert.deepEqual(bandRanges(cfg).map((b) => [b.from, b.to]), [[1, 4], [5, 9], [10, 16], [17, 25]]);
});

test("config validation mirrors the database checks", () => {
  assert.equal(configProblem(cfg), null);
  assert.match(configProblem({ ...cfg, highMin: 5 })!, /Bands must rise/);
  assert.match(configProblem({ ...cfg, toleranceMax: 26 })!, /Tolerance/);
  assert.match(configProblem({ ...cfg, scale: 4 })!, /labels|Bands/);
  assert.equal(
    configProblem({ ...cfg, scale: 4, criticalMin: 13, highMin: 8, moderateMin: 4, toleranceMax: 6, likelihoodLabels: ["a", "b", "c", "d"], impactLabels: ["a", "b", "c", "d"] }),
    null
  );
});

test("current score uses the approved residual, else inherent", () => {
  assert.deepEqual(
    currentScore({ inherent_likelihood: 4, inherent_impact: 4, residual_likelihood: 3, residual_impact: 4 }),
    { score: 12, basis: "residual" }
  );
  assert.deepEqual(
    currentScore({ inherent_likelihood: 4, inherent_impact: 4, residual_likelihood: null, residual_impact: null }),
    { score: 16, basis: "inherent" }
  );
});

test("visibility: own department with risk.view, own risks always, others never", () => {
  const dm = actor(["department_manager"], { id: 2, departmentIds: [10] });
  const otherDm = actor(["department_manager"], { id: 3, departmentIds: [20] });
  const member = actor(["department_member"], { id: 50, departmentIds: [10] });
  const stranger = actor(["department_member"], { id: 4, departmentIds: [10] });
  assert.equal(canViewRisk(dm, procurement), true);
  assert.equal(canViewRisk(otherDm, procurement), false);
  assert.equal(canViewRisk(member, procurement), true); // the owner
  assert.equal(canViewRisk(stranger, procurement), false);
  assert.equal(canViewRisk(stranger, procurement, { ownsTreatment: true }), true);
  assert.equal(canViewRisk(actor(["ceo"]), procurement), true);
});

test("editing: owner, or risk.edit within scope; creation limited to own departments", () => {
  assert.equal(canEditRisk(actor(["department_member"], { id: 50 }), procurement), true);
  assert.equal(canEditRisk(actor(["department_manager"], { departmentIds: [10] }), procurement), true);
  assert.equal(canEditRisk(actor(["department_manager"], { departmentIds: [20] }), procurement), false);
  assert.equal(canEditRisk(actor(["ceo"]), procurement), false); // views and approves, doesn't edit
  assert.equal(canCreateRiskFor(actor(["department_manager"], { departmentIds: [10] }), 10), true);
  assert.equal(canCreateRiskFor(actor(["department_manager"], { departmentIds: [10] }), null), false);
  assert.equal(canCreateRiskFor(actor(["compliance"]), null), true);
});

test("assessment approval: approvers only, never their own submission", () => {
  const ibe = actor(["business_excellence"], { id: 7 });
  const compliance = actor(["compliance"], { id: 8 });
  const pending = { status: "pending" as const, submitted_by: 50, created_by: 50 };
  assert.equal(canDecideAssessment(ibe, pending, procurement), true);
  assert.equal(canDecideAssessment(actor(["ceo"], { id: 9 }), pending, procurement), true);
  assert.equal(canDecideAssessment(compliance, pending, procurement), false);
  assert.equal(canDecideAssessment(ibe, { ...pending, submitted_by: 7 }, procurement), false);
  assert.equal(canDecideAssessment(ibe, { ...pending, status: "draft" }, procurement), false);
  // An approver outside the risk's department can't decide it.
  const outOfScope = { ...actor(["department_manager"], { id: 11, departmentIds: [20] }), permissions: new Set(["risk.approve"]) };
  assert.equal(canDecideAssessment(outOfScope, pending, procurement), false);
});

test("treatment workflow: decision, work, verification — with segregation of duties", () => {
  const t: TreatmentRef = { status: "proposed", treatment_type: "mitigate", owner_id: 50, created_by: 60, submitted_by: null };
  assert.equal(nextTreatmentStatus(t, "approve"), "approved");
  assert.equal(nextTreatmentStatus({ ...t, treatment_type: "accept" }, "approve"), "accepted");
  assert.equal(nextTreatmentStatus({ ...t, status: "approved" }, "start"), "in_progress");
  assert.equal(nextTreatmentStatus({ ...t, status: "in_progress" }, "submit"), "pending_verification");
  assert.equal(nextTreatmentStatus({ ...t, status: "pending_verification" }, "verify"), "verified");
  assert.equal(nextTreatmentStatus({ ...t, status: "pending_verification" }, "reject_verification"), "in_progress");
  assert.equal(nextTreatmentStatus({ ...t, status: "verified" }, "cancel"), null);
  assert.equal(nextTreatmentStatus(t, "verify"), null);

  const ibe = actor(["business_excellence"], { id: 7 });
  assert.equal(canTakeTreatmentAction(ibe, procurement, t, "approve"), true);
  assert.equal(canTakeTreatmentAction(actor(["business_excellence"], { id: 60 }), procurement, t, "approve"), false); // proposed it
  // Whoever rewrote and resubmitted it can't approve it either.
  assert.equal(canTakeTreatmentAction(ibe, procurement, { ...t, proposed_by: 7 }, "approve"), false);

  const owner = actor(["department_member"], { id: 50 });
  assert.equal(canTakeTreatmentAction(owner, procurement, { ...t, status: "approved" }, "start"), true);
  assert.equal(canTakeTreatmentAction(owner, procurement, { ...t, status: "in_progress" }, "submit"), true);

  const submitted: TreatmentRef = { ...t, status: "pending_verification", submitted_by: 50 };
  const compliance = actor(["compliance"], { id: 8 });
  assert.equal(canTakeTreatmentAction(compliance, procurement, submitted, "verify"), true);
  assert.equal(canTakeTreatmentAction(owner, procurement, submitted, "verify"), false);
  assert.equal(canTakeTreatmentAction(actor(["compliance"], { id: 50 }), procurement, submitted, "verify"), false);
  assert.equal(canTakeTreatmentAction(actor(["department_manager"], { departmentIds: [10] }), procurement, submitted, "verify"), false);
});

test("indicator breach is strictly past the threshold, in either direction", () => {
  assert.equal(isBreach(5.1, 5, "above"), true);
  assert.equal(isBreach(5, 5, "above"), false);
  assert.equal(isBreach(94.9, 95, "below"), true);
  assert.equal(isBreach(95, 95, "below"), false);
});

test("review date adds months and clamps to the month's end", () => {
  assert.equal(addMonths("2026-11-30", 6), "2027-05-30");
  assert.equal(addMonths("2026-08-31", 6), "2027-02-28");
  assert.equal(addMonths("2027-12-15", 1), "2028-01-15");
});

test("register filters accept only known values", () => {
  assert.deepEqual(parseRegisterFilters({ department: "10", category: "Financial", level: "high", tolerance: "above", status: "active" }), {
    department: 10, owner: null, category: "Financial", status: "active", level: "high", tolerance: "above", q: null,
  });
  const junk = parseRegisterFilters({ department: "1;--", category: "x", level: "huge", tolerance: "sideways", status: "lost" });
  assert.deepEqual([junk.department, junk.category, junk.level, junk.tolerance, junk.status], [null, null, null, null, null]);
});

test("permissions: approvers and verifiers as designed; members get none", () => {
  assert.ok(effectivePermissions(["business_excellence"]).has("risk.approve"));
  assert.ok(effectivePermissions(["ceo"]).has("risk.approve"));
  assert.ok(!effectivePermissions(["compliance"]).has("risk.approve"));
  assert.ok(effectivePermissions(["compliance"]).has("risk.verify"));
  assert.ok(effectivePermissions(["department_manager"]).has("risk.edit"));
  assert.ok(!effectivePermissions(["admin"]).has("risk.approve"));
  assert.equal(effectivePermissions(["department_member"]).size, 0);
});

test("migration 009 is additive and re-runnable, and history is append-only", () => {
  const sql = fs.readFileSync(new URL("../sql/009_risk_management.sql", import.meta.url), "utf8");
  const batches = splitBatches(sql);
  for (const b of batches) {
    const body = b.trim();
    if (!body) continue;
    assert.ok(
      /^IF (OBJECT_ID|NOT EXISTS)/.test(body) || /^CREATE OR ALTER TRIGGER/.test(body) || /^--/.test(body) || /^\/\*/.test(body),
      `batch must be guarded: ${body.slice(0, 80)}`
    );
  }
  assert.doesNotMatch(sql, /\bDROP\b|\bALTER TABLE dbo\.(sops|controls|audits|corrective_actions|users)\b/i);
  assert.match(sql, /INSTEAD OF UPDATE, DELETE/);
  // Bands default to the same values as the app's fallback config.
  assert.match(sql, /DF_risk_config_moderate DEFAULT 5/);
  assert.match(sql, /DF_risk_config_high DEFAULT 10/);
  assert.match(sql, /DF_risk_config_critical DEFAULT 17/);
  assert.match(sql, /DF_risk_config_tolerance DEFAULT 9/);
});

test("generated codes pad without wrapping, and half-scored rows are refused", () => {
  const repo = fs.readFileSync(new URL("../src/features/risks/repository.ts", import.meta.url), "utf8");
  assert.doesNotMatch(repo, /RIGHT\(CONCAT/);
  const sql = fs.readFileSync(new URL("../sql/009_risk_management.sql", import.meta.url), "utf8");
  assert.match(sql, /residual_likelihood IS NOT NULL AND residual_impact IS NOT NULL/);
  assert.match(sql, /likelihood IS NOT NULL AND impact IS NOT NULL/);
});

test("score changes only through an approved assessment", () => {
  const repo = fs.readFileSync(new URL("../src/features/risks/repository.ts", import.meta.url), "utf8");
  const writes = repo.match(/residual_likelihood = \$\d/g) ?? [];
  assert.equal(writes.length, 1, "only approveAssessment writes the residual score");
  const i = repo.indexOf("export async function approveAssessment");
  const j = repo.indexOf("residual_likelihood = $");
  assert.ok(i > 0 && j > i && j < repo.indexOf("export async function returnAssessment"));
});
