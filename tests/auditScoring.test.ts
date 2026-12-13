import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  QUESTION_PASS_THRESHOLD_PERCENT,
  MAX_CASE_COUNT,
  countsToPercents,
  evaluateCounts,
  formatPerformance,
  parseCount,
  responseForCounts,
} from "../src/features/audits/scoring.ts";
import {
  AUDIT_RESPONSE_ANSWERED_SQL,
  AUDIT_RESPONSE_PERFORMANCE_SQL,
  FINDING_THRESHOLD_PERCENT,
} from "../src/features/audits/types.ts";
import { splitBatches } from "../scripts/splitBatches.mjs";

test("question rule: exactly 90% passes", () => {
  const r = evaluateCounts(9, 1, 0);
  assert.equal(r.result, "pass");
  assert.equal(r.performance, 90);
  assert.equal(evaluateCounts(225, 25, 40).result, "pass"); // 90% of 250 applicable
});

test("question rule: just below 90% fails, compared before rounding", () => {
  // 899 / 1000 = 89.9% — would read "90%" if rounded first.
  assert.equal(evaluateCounts(899, 101, 0).result, "fail");
  // 89.996% must not sneak through either.
  assert.equal(evaluateCounts(22499, 2501, 0).result, "fail");
  assert.equal(evaluateCounts(22500, 2500, 0).result, "pass");
  assert.equal(evaluateCounts(0, 5, 0).result, "fail");
});

test("question rule: N/A is excluded from the denominator", () => {
  const r = evaluateCounts(18, 2, 227);
  assert.equal(r.total, 247);
  assert.equal(r.applicable, 20);
  assert.equal(r.result, "pass");
});

test("question rule: all N/A is 'no applicable cases', nothing entered is 'no data'", () => {
  assert.equal(evaluateCounts(0, 0, 12).result, "no_applicable");
  assert.equal(evaluateCounts(0, 0, 12).performance, null);
  assert.equal(evaluateCounts(0, 0, 0).result, "no_data");
  assert.equal(evaluateCounts(null, null, null).result, "no_data");
});

test("stored response follows the counts", () => {
  assert.equal(responseForCounts(9, 1, 0), "pass");
  assert.equal(responseForCounts(8, 2, 0), "fail");
  assert.equal(responseForCounts(0, 0, 3), "na");
  assert.equal(responseForCounts(0, 0, 0), null);
});

test("display percentages always sum to 100", () => {
  for (const [y, n, x] of [
    [1, 1, 1],
    [899, 101, 0],
    [18, 2, 227],
    [1, 0, 999],
    [0, 0, 7],
    [333, 333, 334],
  ]) {
    const p = countsToPercents(y, n, x)!;
    assert.equal(p.yes + p.no + p.na, 100, `${y}/${n}/${x}`);
    assert.ok(p.yes >= 0 && p.no >= 0 && p.na >= 0);
  }
  assert.equal(countsToPercents(0, 0, 0), null);
});

test("performance display never rounds a fail up to the threshold", () => {
  assert.equal(formatPerformance(evaluateCounts(22499, 2501, 0).performance), "89.99%");
  assert.equal(formatPerformance(90), "90.00%");
  assert.equal(formatPerformance(null), "—");
});

test("count boxes: digits, separators, Arabic-Indic digits, blanks, junk", () => {
  assert.equal(parseCount(""), null);
  assert.equal(parseCount("  "), null);
  assert.equal(parseCount("247"), 247);
  assert.equal(parseCount("1,250"), 1250);
  assert.equal(parseCount("٢٤٧"), 247);
  assert.equal(parseCount("۲۴۷"), 247);
  assert.equal(parseCount("12.5"), undefined);
  assert.equal(parseCount("-3"), undefined);
  assert.equal(parseCount("abc"), undefined);
  assert.equal(parseCount(String(MAX_CASE_COUNT)), MAX_CASE_COUNT);
  assert.equal(parseCount(String(MAX_CASE_COUNT + 1)), undefined);
});

test("the UI rule and the SQL rule share one threshold", () => {
  assert.equal(QUESTION_PASS_THRESHOLD_PERCENT, FINDING_THRESHOLD_PERCENT);
});

test("SQL scoring reads counts first and falls back to percentages", () => {
  for (const sql of [AUDIT_RESPONSE_ANSWERED_SQL, AUDIT_RESPONSE_PERFORMANCE_SQL]) {
    assert.match(sql, /COALESCE\(r\.yes_count, r\.yes_percent\)/);
    assert.match(sql, /COALESCE\(r\.no_count, r\.no_percent\)/);
  }
  // Largest numerator (MAX_CASE_COUNT x 100) fits the DECIMAL(9,0) cast.
  assert.ok(String(MAX_CASE_COUNT * 100).length <= 9);
});

test("migration 008 is additive, re-runnable and matches the count limit", () => {
  const sql = fs.readFileSync(new URL("../sql/008_audit_response_counts.sql", import.meta.url), "utf8");
  const batches = splitBatches(sql);
  assert.equal(batches.length, 2);
  assert.match(batches[0], /COL_LENGTH\(N'dbo\.audit_responses', N'yes_count'\) IS NULL/);
  assert.match(batches[1], /IF NOT EXISTS/);
  assert.ok(sql.includes(`BETWEEN 0 AND ${MAX_CASE_COUNT}`));
  assert.doesNotMatch(sql, /\bDROP\b|\bDELETE\b|\bUPDATE\b/i);
});

test("percentage entry: whole numbers adding up to 100, same pass rule", async () => {
  const { parsePercentEntry } = await import("../src/features/audits/scoring.ts");
  assert.deepEqual(parsePercentEntry("90", "10", ""), { values: { yes: 90, no: 10, na: 0 }, problem: null });
  assert.equal(parsePercentEntry("", "", "").values, null);
  assert.match(parsePercentEntry("80", "10", "").problem!, /90%/);
  assert.match(parsePercentEntry("120", "0", "").problem!, /0–100|100%/);
  assert.equal(parsePercentEntry("9.5", "", "").problem, "Whole numbers only");
  assert.equal(evaluateCounts(90, 10, 0).result, "pass");
  assert.equal(evaluateCounts(89, 11, 0).result, "fail");
  assert.equal(evaluateCounts(0, 0, 100).result, "no_applicable");
});

test("every CAPA status fits the corrective_actions.status column", async () => {
  const sql = fs.readFileSync(new URL("../sql/010_capa_status_length.sql", import.meta.url), "utf8");
  const width = Number(/ALTER COLUMN status NVARCHAR\((\d+)\)/.exec(sql)![1]);
  const types = fs.readFileSync(new URL("../src/features/capa/types.ts", import.meta.url), "utf8");
  const statuses = [...(/export type CapaStatus =([\s\S]*?);/.exec(types)![1].matchAll(/"([a-z_]+)"/g))].map((m) => m[1]);
  assert.ok(statuses.includes("pending_compliance_verification"));
  for (const s of statuses) assert.ok(s.length <= width, `${s} (${s.length}) > ${width}`);
});
