/**
 * Single source of truth for the Reports page's numbers.
 *
 * Every KPI is defined ONCE here as a table + WHERE clause. The Reports page
 * counts with it and the drill-down page (/reports/records) lists with it,
 * so a card's total and the records behind it can never drift apart.
 *
 * Pure (no DB, no server-only) so the definitions are unit-tested.
 * Reports is organisation-wide: both pages require `records.view_all`, so
 * count and list always run under the same scope.
 */

/** A CAPA is OPEN in every status except closed and the two legacy end
 *  states (verified, rejected). Used by the Open / Overdue KPIs, the
 *  severity chart and "Controls needing attention". */
export const OPEN_CAPA_STATUSES = [
  "open",
  "assigned",
  "in_progress",
  "pending_manager_review",
  "pending_compliance_verification",
  "returned",
  "submitted",
] as const;

const quoted = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(",");

export function openCapaSql(alias: string): string {
  return `${alias}.status IN (${quoted(OPEN_CAPA_STATUSES)})`;
}

/** An audit is DONE once submitted (awaiting review) or closed (finalized). */
export const DONE_AUDIT_STATUSES = ["submitted", "closed"] as const;
export function doneAuditSql(alias: string): string {
  return `${alias}.status IN (${quoted(DONE_AUDIT_STATUSES)})`;
}

/** SOP statuses that are somewhere in the review / approval workflow. */
export const SOP_IN_REVIEW_STATUSES = [
  "pending_opex",
  "pending_dept_validation",
  "pending_compliance",
  "pending_business_excellence",
  "pending_ceo",
  "returned_to_dm",
  "returned_to_compliance",
  "returned_to_be",
] as const;
export function sopInReviewSql(alias: string): string {
  return `${alias}.status IN (${quoted(SOP_IN_REVIEW_STATUSES)})`;
}

const TODAY_SQL = `CAST(SYSUTCDATETIME() AS DATE)`;

export type KpiKey =
  | "total_sops"
  | "audits_done"
  | "open_capas"
  | "overdue_capas"
  | "failing_tests"
  | "controls";

export type KpiEntity = "sop" | "audit" | "capa" | "test" | "control";

export type KpiDefinition = {
  key: KpiKey;
  label: string;
  entity: KpiEntity;
  table: string;
  /** Alias the WHERE clause is written against. */
  alias: string;
  where: string;
  /** Plain-language rule, shown on the drill-down page. */
  definition: string;
};

export const KPIS: Record<KpiKey, KpiDefinition> = {
  total_sops: {
    key: "total_sops",
    label: "Total SOPs",
    entity: "sop",
    table: "sops",
    alias: "s",
    where: "s.status <> 'archived'",
    definition:
      "Every SOP record in the register except archived ones — including drafts, revisions in progress and rejected SOPs.",
  },
  audits_done: {
    key: "audits_done",
    label: "Audits done",
    entity: "audit",
    table: "audits",
    alias: "a",
    where: doneAuditSql("a"),
    definition:
      "Audits that have been submitted or closed. In-progress and cancelled audits are not counted.",
  },
  open_capas: {
    key: "open_capas",
    label: "Open CAPAs",
    entity: "capa",
    table: "corrective_actions",
    alias: "ca",
    where: openCapaSql("ca"),
    definition:
      "Corrective actions in any status other than Closed (and the legacy Verified / Returned end states).",
  },
  overdue_capas: {
    key: "overdue_capas",
    label: "Overdue CAPAs",
    entity: "capa",
    table: "corrective_actions",
    alias: "ca",
    where: `${openCapaSql("ca")} AND ca.due_date < ${TODAY_SQL}`,
    definition:
      "Open CAPAs whose due date is before today. CAPAs with no due date are never overdue.",
  },
  failing_tests: {
    key: "failing_tests",
    label: "Failing tests",
    entity: "test",
    table: "checks",
    alias: "ch",
    where: `ch.is_active = 1 AND ch.last_status = 'failing'`,
    definition: "Active tests whose latest recorded result is Failing.",
  },
  controls: {
    key: "controls",
    label: "Controls",
    entity: "control",
    table: "controls",
    alias: "c",
    where: `c.is_active = 1`,
    definition: "Active controls, in any health status.",
  },
};

export const KPI_ORDER: KpiKey[] = [
  "total_sops",
  "audits_done",
  "open_capas",
  "overdue_capas",
  "failing_tests",
  "controls",
];

export function isKpiKey(x: string | undefined | null): x is KpiKey {
  return !!x && Object.prototype.hasOwnProperty.call(KPIS, x);
}

/** Scalar sub-query giving a KPI's total — same WHERE as its drill-down. */
export function kpiCountSql(key: KpiKey): string {
  const k = KPIS[key];
  return `(SELECT COUNT(*) FROM ${k.table} ${k.alias} WHERE ${k.where})`;
}

export function kpiHref(key: KpiKey): string {
  return `/reports/records?kpi=${key}`;
}

/* ─── Compliance Health ──────────────────────────────────────────── */

export type HealthComponentKey =
  | "sop_approval"
  | "audit_average"
  | "control_health"
  | "capa_closure";

export type HealthComponent = {
  key: HealthComponentKey;
  label: string;
  /** Exact percentage, or null when there is nothing to measure yet. */
  value: number | null;
  /** "12 of 40 SOPs" — the numbers behind the percentage. */
  basis: string;
  /** How the percentage is defined. */
  rule: string;
};

export type HealthBand = "healthy" | "attention" | "at_risk" | "no_data";

/** Score bands used for Compliance Health, brand averages and the audit
 *  chart. Display bands only — NOT the rule that passes a question. */
export const BAND_HEALTHY_MIN = 90;
export const BAND_ATTENTION_MIN = 70;

export function bandFor(score: number | null): HealthBand {
  if (score === null || !Number.isFinite(score)) return "no_data";
  if (score >= BAND_HEALTHY_MIN) return "healthy";
  if (score >= BAND_ATTENTION_MIN) return "attention";
  return "at_risk";
}

export const BAND_LABEL: Record<HealthBand, string> = {
  healthy: "Healthy",
  attention: "Needs attention",
  at_risk: "At risk",
  no_data: "Not enough data",
};

/**
 * Overall Compliance Health: the four components weighted equally.
 *
 * A component that has data counts even when it is 0%. A component with
 * nothing to measure yet (for example no CAPAs exist) is left out and the
 * remaining ones share the weight equally — the result says how many were
 * counted so the page can show it.
 */
export function complianceHealth(components: HealthComponent[]): {
  score: number | null;
  band: HealthBand;
  counted: number;
  /** Share each counted component carries, e.g. 25 when all four count. */
  weightPercent: number | null;
} {
  const withData = components.filter(
    (c) => c.value !== null && Number.isFinite(c.value)
  );
  if (withData.length === 0) {
    return { score: null, band: "no_data", counted: 0, weightPercent: null };
  }
  const score =
    withData.reduce((sum, c) => sum + (c.value as number), 0) / withData.length;
  return {
    score,
    band: bandFor(score),
    counted: withData.length,
    weightPercent: 100 / withData.length,
  };
}

/** Exact percentage or null when the denominator is zero. */
export function ratio(num: number | null | undefined, den: number | null | undefined): number | null {
  if (!den || den <= 0) return null;
  return ((num ?? 0) / den) * 100;
}

/* ─── Audit activity window ──────────────────────────────────────── */

export type AuditWindow = {
  /** Inclusive YYYY-MM-DD bounds; null = unbounded. */
  from: string | null;
  to: string | null;
  preset: "30" | "90" | "365" | "all" | "custom";
  label: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(s: string | undefined): string | null {
  if (!s || !ISO_DATE.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

function daysAgo(today: string, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Resolve the audit-activity window from the page's query string.
 * `range` = 30 | 90 | 365 | all, or explicit `from` / `to` dates (which
 * win when either is valid). Default: last 30 days. Dates are UTC days of
 * the audit's submission.
 */
export function resolveAuditWindow(
  params: { range?: string; from?: string; to?: string },
  today: string
): AuditWindow {
  let from = validDate(params.from);
  let to = validDate(params.to);
  if (from || to) {
    if (from && to && from > to) [from, to] = [to, from];
    return {
      from,
      to,
      preset: "custom",
      label: `${from ?? "the start"} to ${to ?? "today"}`,
    };
  }
  if (params.range === "all") {
    return { from: null, to: null, preset: "all", label: "All submitted audits" };
  }
  const days = params.range === "90" ? 90 : params.range === "365" ? 365 : 30;
  return {
    // "Last 30 days" = today and the 29 days before it.
    from: daysAgo(today, days - 1),
    to: today,
    preset: String(days) as "30" | "90" | "365",
    label: days === 365 ? "Last 12 months" : `Last ${days} days`,
  };
}

/* ─── Brand rankings ─────────────────────────────────────────────── */

export type BrandScore = {
  brand_id: number | null;
  brand_name: string | null;
  audits: number;
  avg_score: number | null;
  critical: number;
};

/**
 * Split brands into two lists that can never overlap:
 *   strongest — average at or above the Healthy band, best first;
 *   attention — average below it, worst first.
 * Audits with no brand ("Unassigned") stay in the full table but are left
 * out of both rankings, as is any brand without a scored audit.
 */
export function rankBrands(
  rows: BrandScore[],
  limit = 5
): { strongest: BrandScore[]; attention: BrandScore[] } {
  const ranked = rows.filter((r) => r.brand_id !== null && r.avg_score !== null);
  const byName = (a: BrandScore, b: BrandScore) =>
    (a.brand_name ?? "").localeCompare(b.brand_name ?? "");
  const strongest = ranked
    .filter((r) => (r.avg_score as number) >= BAND_HEALTHY_MIN)
    .sort((a, b) => (b.avg_score as number) - (a.avg_score as number) || byName(a, b))
    .slice(0, limit);
  const attention = ranked
    .filter((r) => (r.avg_score as number) < BAND_HEALTHY_MIN)
    .sort((a, b) => (a.avg_score as number) - (b.avg_score as number) || byName(a, b))
    .slice(0, limit);
  return { strongest, attention };
}
