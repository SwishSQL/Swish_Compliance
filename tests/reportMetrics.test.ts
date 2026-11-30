import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  KPIS,
  KPI_ORDER,
  OPEN_CAPA_STATUSES,
  bandFor,
  complianceHealth,
  isKpiKey,
  kpiCountSql,
  kpiHref,
  openCapaSql,
  rankBrands,
  ratio,
  resolveAuditWindow,
  type BrandScore,
  type HealthComponent,
} from "../src/features/reports/metrics.ts";

const part = (value: number | null): HealthComponent => ({
  key: "sop_approval",
  label: "x",
  value,
  basis: "",
  rule: "",
});

test("compliance health: four components count 25% each", () => {
  const h = complianceHealth([part(100), part(80), part(60), part(40)]);
  assert.equal(h.score, 70);
  assert.equal(h.weightPercent, 25);
  assert.equal(h.counted, 4);
  assert.equal(h.band, "attention");
});

test("compliance health: a component at 0% still counts", () => {
  const h = complianceHealth([part(100), part(100), part(100), part(0)]);
  assert.equal(h.score, 75);
  assert.equal(h.counted, 4);
});

test("compliance health: a component with no data is left out, not treated as zero", () => {
  const h = complianceHealth([part(90), part(null), part(90), part(null)]);
  assert.equal(h.score, 90);
  assert.equal(h.counted, 2);
  assert.equal(h.weightPercent, 50);
  const none = complianceHealth([part(null), part(null)]);
  assert.equal(none.score, null);
  assert.equal(none.band, "no_data");
});

test("score bands: 90 and 70 are the lower edges", () => {
  assert.equal(bandFor(90), "healthy");
  assert.equal(bandFor(89.99), "attention");
  assert.equal(bandFor(70), "attention");
  assert.equal(bandFor(69.99), "at_risk");
  assert.equal(bandFor(0), "at_risk");
  assert.equal(bandFor(null), "no_data");
});

test("ratio is null when there is nothing to measure", () => {
  assert.equal(ratio(0, 0), null);
  assert.equal(ratio(3, null), null);
  assert.equal(ratio(0, 4), 0);
  assert.equal(ratio(1, 4), 25);
});

test("every KPI has one definition used for both the count and the drill-down", () => {
  assert.deepEqual(Object.keys(KPIS).sort(), [...KPI_ORDER].sort());
  for (const key of KPI_ORDER) {
    const k = KPIS[key];
    assert.equal(kpiCountSql(key), `(SELECT COUNT(*) FROM ${k.table} ${k.alias} WHERE ${k.where})`);
    assert.equal(kpiHref(key), `/reports/records?kpi=${key}`);
    assert.ok(k.definition.length > 20);
  }
  // The drill-down page builds its WHERE from the same object, never its own.
  const page = fs.readFileSync(
    new URL("../src/app/(authed)/reports/records/page.tsx", import.meta.url),
    "utf8"
  );
  assert.ok(page.includes("WHERE ${kpi.where}"));
  assert.equal((page.match(/WHERE \$\{kpi\.where\}/g) ?? []).length, 6); // count + 5 lists
  const reports = fs.readFileSync(
    new URL("../src/app/(authed)/reports/page.tsx", import.meta.url),
    "utf8"
  );
  for (const key of KPI_ORDER) {
    assert.ok(reports.includes(`kpiCountSql("${key}")`), `count for ${key}`);
    assert.ok(reports.includes(`kpiHref("${key}")`), `link for ${key}`);
  }
});

test("open CAPA means the same thing everywhere on Reports", () => {
  assert.ok(!(OPEN_CAPA_STATUSES as readonly string[]).includes("closed"));
  assert.ok(!(OPEN_CAPA_STATUSES as readonly string[]).includes("verified"));
  assert.ok(!(OPEN_CAPA_STATUSES as readonly string[]).includes("rejected"));
  assert.equal(KPIS.open_capas.where, openCapaSql("ca"));
  assert.ok(KPIS.overdue_capas.where.startsWith(openCapaSql("ca")));
  const reports = fs.readFileSync(
    new URL("../src/app/(authed)/reports/page.tsx", import.meta.url),
    "utf8"
  );
  assert.doesNotMatch(reports, /status NOT IN \('closed','rejected'\)/);
});

test("KPI keys from the URL are validated", () => {
  assert.equal(isKpiKey("open_capas"), true);
  assert.equal(isKpiKey("toString"), false);
  assert.equal(isKpiKey("x'; DROP TABLE sops;--"), false);
  assert.equal(isKpiKey(undefined), false);
});

test("audit window: presets, custom dates and bad input", () => {
  const today = "2026-11-30";
  assert.deepEqual(resolveAuditWindow({}, today), {
    from: "2026-11-01",
    to: today,
    preset: "30",
    label: "Last 30 days",
  });
  assert.equal(resolveAuditWindow({ range: "90" }, today).from, "2026-09-02");
  assert.equal(resolveAuditWindow({ range: "365" }, today).label, "Last 12 months");
  const all = resolveAuditWindow({ range: "all" }, today);
  assert.equal(all.from, null);
  assert.equal(all.to, null);
  const custom = resolveAuditWindow({ from: "2026-10-31", to: "2026-10-01" }, today);
  assert.equal(custom.preset, "custom");
  assert.equal(custom.from, "2026-10-01"); // swapped into order
  assert.equal(custom.to, "2026-10-31");
  assert.equal(resolveAuditWindow({ from: "2026-10-05" }, today).to, null);
  // Not dates → ignored, default window.
  assert.equal(resolveAuditWindow({ from: "2026-13-40", to: "abc" }, today).preset, "30");
  assert.equal(resolveAuditWindow({ range: "7; DROP" }, today).preset, "30");
});

test("brand rankings: Unassigned is excluded and the two lists never overlap", () => {
  const rows: BrandScore[] = [
    { brand_id: null, brand_name: null, audits: 9, avg_score: 99, critical: 0 },
    { brand_id: 1, brand_name: "A", audits: 3, avg_score: 95, critical: 0 },
    { brand_id: 2, brand_name: "B", audits: 2, avg_score: 90, critical: 0 },
    { brand_id: 3, brand_name: "C", audits: 4, avg_score: 89.9, critical: 1 },
    { brand_id: 4, brand_name: "D", audits: 1, avg_score: 40, critical: 2 },
  ];
  const { strongest, attention } = rankBrands(rows);
  assert.deepEqual(strongest.map((r) => r.brand_name), ["A", "B"]);
  assert.deepEqual(attention.map((r) => r.brand_name), ["D", "C"]);
  const ids = new Set(strongest.map((r) => r.brand_id));
  assert.ok(attention.every((r) => !ids.has(r.brand_id)));
  // Only Unassigned has audits → both lists empty (the page shows an empty state).
  const only = rankBrands([rows[0]]);
  assert.equal(only.strongest.length, 0);
  assert.equal(only.attention.length, 0);
});
