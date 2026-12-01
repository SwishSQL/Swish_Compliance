import Link from "next/link";
import { requirePermission } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import EmptyState from "@/features/shell/EmptyState";
import { queryAll, queryOne } from "@/lib/db";
import { openAuditFindingsSql, listControlRates } from "@/features/controls/repository";
import { combineRates } from "@/features/controls/types";
import {
  BAND_ATTENTION_MIN,
  BAND_HEALTHY_MIN,
  BAND_LABEL,
  bandFor,
  complianceHealth,
  doneAuditSql,
  kpiCountSql,
  kpiHref,
  openCapaSql,
  rankBrands,
  ratio,
  resolveAuditWindow,
  sopInReviewSql,
  type AuditWindow,
  type BrandScore,
  type HealthBand,
  type HealthComponent,
} from "@/features/reports/metrics";
import { SOP_STATUS_LABEL, type SopStatus } from "@/features/sops/types";
import { CAPA_STATUS_LABEL, type CapaStatus } from "@/features/capa/types";
import { FINDING_THRESHOLD_PERCENT } from "@/features/audits/types";

/* ────────────────────────────────────────────────────────────────── */
/*  Server-side data layer                                            */
/* ────────────────────────────────────────────────────────────────── */

type Overview = {
  total_sops: number;
  approved_sops: number;
  pending_sops: number;
  total_audits: number;
  audits_this_week: number;
  audits_last_week: number;
  scored_audits: number;
  avg_score: number | null;
  total_capas: number;
  open_capas: number;
  closed_capas: number;
  overdue_capas: number;
  capas_this_week: number;
  total_checks: number;
  failing_checks: number;
  passing_checks: number;
  total_controls: number;
  healthy_controls: number;
  at_risk_controls: number;
  failing_controls: number;
  total_frameworks: number;
  active_frameworks: number;
  total_checklists: number;
  total_users: number;
};

type WindowStats = {
  audits: number;
  avg_score: number | null;
  healthy: number;
  attention: number;
  at_risk: number;
};
type WindowAudit = {
  id: number;
  day: string;
  score: number;
  department_name: string | null;
  brand_name: string | null;
  critical_failed: number;
};
type StatusBreakdown = { label: string; n: number };
type ControlRisk = { id: number; name: string; code: string | null; open_capas: number; health_status: string };
type ActivityRow = {
  action: string;
  entity: string | null;
  entity_id: number | null;
  user_name: string;
  created_at: string;
};
type FrameworkRow = {
  id: number;
  name: string;
  category: string | null;
  is_active: boolean;
  total_controls: number;
  healthy_controls: number;
  at_risk_controls: number;
  failing_controls: number;
  unknown_controls: number;
};
type ChecklistUsage = {
  id: number;
  name: string;
  category: string | null;
  audit_count: number;
};

/** Audits drawn in the activity chart (most recent in the window). */
const CHART_AUDIT_LIMIT = 60;

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const user = await requirePermission("records.view_all");
  const sp = await searchParams;
  const auditWindow = resolveAuditWindow(sp, new Date().toISOString().slice(0, 10));

  /* ── Headline counts ──────────────────────────────────────────── */
  // The six KPI totals come from features/reports/metrics.ts — the same
  // definitions the drill-down page lists with.
  const overview = await queryOne<Overview>(
    `SELECT
       ${kpiCountSql("total_sops")}                                                  AS total_sops,
       (SELECT COUNT(*) FROM sops WHERE status = 'approved')                         AS approved_sops,
       (SELECT COUNT(*) FROM sops s WHERE ${sopInReviewSql("s")})                    AS pending_sops,

       ${kpiCountSql("audits_done")}                                                 AS total_audits,
       (SELECT COUNT(*) FROM audits a
         WHERE ${doneAuditSql("a")}
           AND a.submitted_at >= DATEADD(day, -7, SYSUTCDATETIME()))                 AS audits_this_week,
       (SELECT COUNT(*) FROM audits a
         WHERE ${doneAuditSql("a")}
           AND a.submitted_at >= DATEADD(day, -14, SYSUTCDATETIME())
           AND a.submitted_at <  DATEADD(day, -7, SYSUTCDATETIME()))                 AS audits_last_week,
       (SELECT COUNT(*) FROM audits a
         WHERE ${doneAuditSql("a")} AND a.score IS NOT NULL)                         AS scored_audits,
       (SELECT CAST(AVG(CAST(a.score AS DECIMAL(18,4))) AS FLOAT) FROM audits a
         WHERE ${doneAuditSql("a")} AND a.score IS NOT NULL)                         AS avg_score,

       (SELECT COUNT(*) FROM corrective_actions)                                     AS total_capas,
       ${kpiCountSql("open_capas")}                                                  AS open_capas,
       (SELECT COUNT(*) FROM corrective_actions WHERE status = 'closed')             AS closed_capas,
       ${kpiCountSql("overdue_capas")}                                               AS overdue_capas,
       (SELECT COUNT(*) FROM corrective_actions
         WHERE created_at >= DATEADD(day, -7, SYSUTCDATETIME()))                     AS capas_this_week,

       (SELECT COUNT(*) FROM checks WHERE is_active = 1)                             AS total_checks,
       ${kpiCountSql("failing_tests")}                                               AS failing_checks,
       (SELECT COUNT(*) FROM checks WHERE is_active = 1 AND last_status = 'passing') AS passing_checks,

       ${kpiCountSql("controls")}                                                    AS total_controls,
       (SELECT COUNT(*) FROM controls WHERE is_active = 1 AND health_status = 'healthy') AS healthy_controls,
       (SELECT COUNT(*) FROM controls WHERE is_active = 1 AND health_status = 'at_risk') AS at_risk_controls,
       (SELECT COUNT(*) FROM controls WHERE is_active = 1 AND health_status = 'failing') AS failing_controls,

       (SELECT COUNT(*) FROM frameworks)                                             AS total_frameworks,
       (SELECT COUNT(*) FROM frameworks WHERE is_active = 1)                         AS active_frameworks,

       (SELECT COUNT(*) FROM checklist_templates WHERE is_active = 1)                AS total_checklists,
       (SELECT COUNT(*) FROM users WHERE is_active = 1)                              AS total_users`
  );

  /* ── Audit activity in the selected window ────────────────────── */
  // Window = UTC day the audit was submitted, both ends inclusive. NULL
  // bounds are open-ended; the CASTs keep SQL Server from guessing the
  // type of a NULL parameter.
  const windowWhere = `${doneAuditSql("a")} AND a.score IS NOT NULL
       AND (CAST($1 AS DATE) IS NULL OR CAST(a.submitted_at AS DATE) >= CAST($1 AS DATE))
       AND (CAST($2 AS DATE) IS NULL OR CAST(a.submitted_at AS DATE) <= CAST($2 AS DATE))`;
  const windowParams = [auditWindow.from, auditWindow.to];
  const windowStats = await queryOne<WindowStats>(
    `SELECT COUNT(*) AS audits,
            CAST(AVG(CAST(a.score AS DECIMAL(18,4))) AS FLOAT) AS avg_score,
            COALESCE(SUM(CASE WHEN a.score >= ${BAND_HEALTHY_MIN} THEN 1 ELSE 0 END), 0) AS healthy,
            COALESCE(SUM(CASE WHEN a.score < ${BAND_HEALTHY_MIN} AND a.score >= ${BAND_ATTENTION_MIN} THEN 1 ELSE 0 END), 0) AS attention,
            COALESCE(SUM(CASE WHEN a.score < ${BAND_ATTENTION_MIN} THEN 1 ELSE 0 END), 0) AS at_risk
     FROM audits a
     WHERE ${windowWhere}`,
    windowParams
  );
  const windowAudits = await queryAll<WindowAudit>(
    `SELECT TOP (${CHART_AUDIT_LIMIT})
            a.id,
            CONVERT(NVARCHAR(10), CAST(a.submitted_at AS DATE), 23) AS day,
            CAST(a.score AS FLOAT) AS score,
            d.name AS department_name, b.name AS brand_name, a.critical_failed
     FROM audits a
     LEFT JOIN departments d ON d.id = a.department_id
     LEFT JOIN brands b ON b.id = a.brand_id
     WHERE ${windowWhere}
     ORDER BY a.submitted_at DESC, a.id DESC`,
    windowParams
  );

  /* ── SOP status breakdown ─────────────────────────────────────── */
  const sopByStatus = (
    await queryAll<{ status: string; n: number }>(
      `SELECT status, COUNT(*) AS n FROM sops GROUP BY status ORDER BY n DESC, status`
    )
  ).map((r) => ({
    label: SOP_STATUS_LABEL[r.status as SopStatus] ?? initcap(r.status.replace(/_/g, " ")),
    n: r.n,
  }));

  /* ── CAPA by severity (open only — same "open" as the KPI) ────── */
  const capaBySeverity = (
    await queryAll<{ severity: string; n: number }>(
      `SELECT ca.severity, COUNT(*) AS n
       FROM corrective_actions ca
       WHERE ${openCapaSql("ca")}
       GROUP BY ca.severity
       ORDER BY
         CASE ca.severity
           WHEN 'critical' THEN 1
           WHEN 'high' THEN 2
           WHEN 'medium' THEN 3
           WHEN 'low' THEN 4
           ELSE 5
         END`
    )
  ).map((r) => ({ label: initcap(r.severity), n: r.n }));

  /* ── CAPA by status (all) ─────────────────────────────────────── */
  const capaByStatus = (
    await queryAll<{ status: string; n: number }>(
      `SELECT status, COUNT(*) AS n
       FROM corrective_actions GROUP BY status ORDER BY n DESC, status`
    )
  ).map((r) => ({
    label: CAPA_STATUS_LABEL[r.status as CapaStatus] ?? initcap(r.status.replace(/_/g, " ")),
    n: r.n,
  }));

  /* ── Audit score per brand ────────────────────────────────────── */
  // Audits with no brand form one "Unassigned" row (brand_id NULL): shown
  // in the table, left out of both rankings.
  const byBrand = await queryAll<BrandScore>(
    `SELECT
       b.id   AS brand_id,
       b.name AS brand_name,
       COUNT(*)                                            AS audits,
       CAST(AVG(CAST(a.score AS DECIMAL(18,4))) AS FLOAT)  AS avg_score,
       COALESCE(SUM(a.critical_failed), 0)                 AS critical
     FROM audits a
     LEFT JOIN brands b ON b.id = a.brand_id
     WHERE ${doneAuditSql("a")} AND a.score IS NOT NULL
     GROUP BY b.id, b.name
     ORDER BY CASE WHEN b.id IS NULL THEN 1 ELSE 0 END,
              AVG(CAST(a.score AS DECIMAL(18,4))) DESC, b.name`
  );
  const { strongest: topBrands, attention: bottomBrands } = rankBrands(byBrand);

  /* ── Top controls needing attention ───────────────────────────── */
  const topFailingControls = await queryAll<ControlRisk>(
    `SELECT TOP (8) c.id, c.name, c.code, c.health_status,
       (SELECT COUNT(*) FROM corrective_actions ca
        JOIN control_links cl ON cl.entity_type = 'capa' AND cl.entity_id = ca.id
        WHERE cl.control_id = c.id AND ${openCapaSql("ca")})
       + ${openAuditFindingsSql("c.id")} AS open_capas
     FROM controls c
     WHERE c.is_active = 1 AND c.health_status IN ('failing','at_risk')
     ORDER BY CASE WHEN c.health_status = 'failing' THEN 1 ELSE 0 END DESC, open_capas DESC`
  );

  /* ── Control answer rates (Yes = success, No = failure, N/A left out) ── */
  const controlRates = await listControlRates();
  const overallRates = combineRates(controlRates.values());

  /* ── Recent activity (audit_logs) ─────────────────────────────── */
  const activity = await queryAll<ActivityRow>(
    `SELECT TOP (12) al.action, al.entity, al.entity_id,
            COALESCE(u.display_name, al.user_email, 'System') AS user_name,
            al.created_at
     FROM audit_logs al
     LEFT JOIN users u ON u.id = al.user_id
     ORDER BY al.created_at DESC`
  );

  /* ── Framework coverage ───────────────────────────────────────── */
  const frameworks = await queryAll<FrameworkRow>(
    `SELECT TOP (12) f.id, f.name, f.category, f.is_active,
       COUNT(c.id)                                                               AS total_controls,
       COALESCE(SUM(CASE WHEN c.health_status = 'healthy' THEN 1 ELSE 0 END), 0) AS healthy_controls,
       COALESCE(SUM(CASE WHEN c.health_status = 'at_risk' THEN 1 ELSE 0 END), 0) AS at_risk_controls,
       COALESCE(SUM(CASE WHEN c.health_status = 'failing' THEN 1 ELSE 0 END), 0) AS failing_controls,
       COALESCE(SUM(CASE WHEN c.id IS NOT NULL
                          AND c.health_status NOT IN ('healthy','at_risk','failing')
                         THEN 1 ELSE 0 END), 0)                                  AS unknown_controls
     FROM frameworks f
     LEFT JOIN controls c ON c.framework_id = f.id AND c.is_active = 1
     GROUP BY f.id, f.name, f.category, f.is_active
     ORDER BY f.is_active DESC, total_controls DESC, f.name`
  );

  /* ── Checklist usage — completed audits that actually used it ──── */
  // An audit "uses" a checklist when one of its tests asks a question
  // from it (or, for older audits, when it was created from the template).
  const checklistUsage = await queryAll<ChecklistUsage>(
    `SELECT TOP (6) t.id, t.name, t.category, u.audit_count
     FROM checklist_templates t
     CROSS APPLY (
       SELECT COUNT(*) AS audit_count
       FROM audits a
       WHERE ${doneAuditSql("a")}
         AND (a.template_id = t.id
              OR EXISTS (
                SELECT 1
                FROM audit_tests at
                JOIN check_checklist_items cci ON cci.check_id = at.check_id
                JOIN checklist_items i ON i.id = cci.checklist_item_id
                WHERE at.audit_id = a.id AND i.template_id = t.id))
     ) u
     WHERE u.audit_count > 0
     ORDER BY u.audit_count DESC, t.name ASC`
  );

  /* ── Compliance Health ────────────────────────────────────────── */
  const o = overview;
  const components: HealthComponent[] = [
    {
      key: "sop_approval",
      label: "SOP Approval",
      value: ratio(o?.approved_sops, o?.total_sops),
      basis: `${o?.approved_sops ?? 0} approved of ${o?.total_sops ?? 0} SOPs`,
      rule: "Approved SOPs ÷ all SOP records in any status (drafts, revisions, rejected and archived included).",
    },
    {
      key: "audit_average",
      label: "Audit Average",
      value: o?.avg_score ?? null,
      basis: `${o?.scored_audits ?? 0} scored audit${o?.scored_audits === 1 ? "" : "s"}`,
      rule: "Mean overall score of every submitted or closed audit. Each audit's score is its weighted question compliance, set when it is submitted.",
    },
    {
      key: "control_health",
      label: "Control Health",
      value: overallRates.score,
      basis:
        overallRates.questions > 0
          ? `${overallRates.questions} audited answer${overallRates.questions === 1 ? "" : "s"} · ${o?.failing_controls ?? 0} failing control${o?.failing_controls === 1 ? "" : "s"}`
          : "no control audited yet",
      rule: "Yes ÷ (Yes + No) pooled over every answer recorded against a control's tests in submitted or closed audits. N/A is left out.",
    },
    {
      key: "capa_closure",
      label: "CAPA Closure",
      value: ratio(o?.closed_capas, o?.total_capas),
      basis: `${o?.closed_capas ?? 0} closed of ${o?.total_capas ?? 0} CAPAs`,
      rule: "CAPAs in status Closed ÷ all CAPAs ever raised.",
    },
  ];
  const health = complianceHealth(components);

  const auditsTrend = (o?.audits_this_week ?? 0) - (o?.audits_last_week ?? 0);

  return (
    <Workspace
      section="Workspace / Reports"
      subtitle="Executive rollups across SOPs, audits, CAPAs, tests, controls, frameworks"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      {/* ──────────────────────────────────────────────────────────── */}
      {/*  1. HERO — Compliance Health                                 */}
      {/* ──────────────────────────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-3xl border border-emerald-700/30 dark:border-white/10 bg-gradient-to-br from-[#10523a] via-[#0d4730] to-[#0a3a28] dark:from-[#1a1a1a] dark:via-[#141414] dark:to-[#0d0d0d] text-white p-6 md:p-8 mb-6 shadow-xl">
        {/* Decorative orbs */}
        <div className="absolute -top-32 -right-32 w-80 h-80 rounded-full bg-emerald-500/20 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-brand-500/10 blur-3xl pointer-events-none" />

        <div className="relative grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-6 items-center">
          {/* Left — overall score */}
          <div>
            <div className="text-[10px] uppercase tracking-[0.3em] font-semibold text-emerald-300/80 mb-3">
              Compliance Health
            </div>
            <div className="flex items-end gap-3 mb-4">
              <div className="text-7xl md:text-8xl font-black tracking-tighter leading-none bg-gradient-to-b from-white to-emerald-200/80 bg-clip-text text-transparent">
                {health.score === null ? "—" : Math.round(health.score)}
              </div>
              {health.score !== null && (
                <div className="text-3xl font-light text-emerald-300/70 pb-3">%</div>
              )}
              <div
                className={`mb-3 px-2.5 py-1 rounded-full text-[10px] uppercase tracking-wider font-semibold ${HERO_BAND_TONE[health.band]}`}
              >
                {BAND_LABEL[health.band]}
              </div>
            </div>
            <p className="text-sm text-emerald-100/80 max-w-md leading-relaxed">
              {health.counted === 4
                ? "The average of SOP Approval, Audit Average, Control Health and CAPA Closure, each counting 25%."
                : health.counted === 0
                  ? "No component has data yet, so there is no overall score."
                  : `The average of the ${health.counted} component${health.counted === 1 ? "" : "s"} that have data. Components with nothing to measure yet are left out.`}
            </p>
          </div>

          {/* Right — the four components */}
          <div className="grid grid-cols-2 gap-3">
            {components.map((c) => (
              <HeroMetric
                key={c.key}
                label={c.label}
                value={c.value === null ? "No data" : `${fmt1(c.value)}%`}
                caption={c.basis}
              />
            ))}
          </div>
        </div>

        <details className="relative mt-5 pt-4 border-t border-white/10 group">
          <summary className="cursor-pointer text-xs font-medium text-emerald-200 hover:text-white list-none inline-flex items-center gap-1.5">
            <span className="group-open:rotate-90 transition-transform">▶</span>
            How each number is calculated
          </summary>
          <dl className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-xs">
            {components.map((c) => (
              <div key={c.key}>
                <dt className="font-semibold text-white">
                  {c.label}
                  <span className="font-normal text-emerald-200/70">
                    {" "}
                    ·{" "}
                    {c.value === null
                      ? "no data — not counted"
                      : `${fmt1(c.value)}% · weight ${fmt1(health.weightPercent ?? 0)}%`}
                  </span>
                </dt>
                <dd className="text-emerald-100/75 mt-0.5">
                  {c.rule} <span className="text-emerald-200/60">Now: {c.basis}.</span>
                </dd>
              </div>
            ))}
            <div className="md:col-span-2 text-emerald-100/75">
              <span className="font-semibold text-white">Overall status: </span>
              Healthy at {BAND_HEALTHY_MIN}% or above, Needs attention from {BAND_ATTENTION_MIN}%
              to under {BAND_HEALTHY_MIN}%, At risk under {BAND_ATTENTION_MIN}%. A component at
              0% still counts; only a component with nothing to measure is left out.
            </div>
          </dl>
        </details>
      </section>

      {/* ──────────────────────────────────────────────────────────── */}
      {/*  2. KPI STRIP — each card opens the records it counts        */}
      {/* ──────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        <Kpi
          href={kpiHref("total_sops")}
          icon="📋"
          label="Total SOPs"
          value={o?.total_sops ?? 0}
          sub={o?.pending_sops ? `${o.pending_sops} in review` : "none in review"}
          tint="indigo"
        />
        <Kpi
          href={kpiHref("audits_done")}
          icon="🔍"
          label="Audits done"
          value={o?.total_audits ?? 0}
          sub={`${o?.audits_this_week ?? 0} in the last 7 days`}
          trend={auditsTrend}
          tint="emerald"
        />
        <Kpi
          href={kpiHref("open_capas")}
          icon="⚠️"
          label="Open CAPAs"
          value={o?.open_capas ?? 0}
          sub={`${o?.capas_this_week ?? 0} raised in the last 7 days`}
          tint="amber"
        />
        <Kpi
          href={kpiHref("overdue_capas")}
          icon="🚨"
          label="Overdue CAPAs"
          value={o?.overdue_capas ?? 0}
          sub="open and past due date"
          tint={o?.overdue_capas && o.overdue_capas > 0 ? "red" : "slate"}
        />
        <Kpi
          href={kpiHref("failing_tests")}
          icon="🧪"
          label="Failing tests"
          value={o?.failing_checks ?? 0}
          sub={`${o?.passing_checks ?? 0} passing of ${o?.total_checks ?? 0} active`}
          tint={o?.failing_checks && o.failing_checks > 0 ? "red" : "emerald"}
        />
        <Kpi
          href={kpiHref("controls")}
          icon="🛡️"
          label="Controls"
          value={o?.total_controls ?? 0}
          sub={`${o?.failing_controls ?? 0} failing · ${o?.at_risk_controls ?? 0} at risk`}
          tint="slate"
        />
      </div>

      {/* ──────────────────────────────────────────────────────────── */}
      {/*  3. AUDIT ACTIVITY — date range, score bands, audit results  */}
      {/* ──────────────────────────────────────────────────────────── */}
      <Section title="Audit activity" eyebrow={`By submission date · ${auditWindow.label}`}>
        <AuditActivity
          auditWindow={auditWindow}
          stats={windowStats ?? { audits: 0, avg_score: null, healthy: 0, attention: 0, at_risk: 0 }}
          audits={windowAudits}
        />
      </Section>

      {/* ──────────────────────────────────────────────────────────── */}
      {/*  4. SOPs by status · Open CAPAs by severity · Top checklists */}
      {/* ──────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <ChartCard title="SOPs by status" eyebrow="Workflow snapshot">
          <Donut
            data={sopByStatus}
            palette={["#10b981", "#f59e0b", "#6366f1", "#ec4899", "#a78bfa", "#64748b", "#0ea5e9", "#f97316", "#14b8a6", "#ef4444", "#84cc16", "#94a3b8"]}
            emptyLabel="No SOPs registered yet."
          />
        </ChartCard>

        <ChartCard title="Open CAPAs by severity" eyebrow="Same CAPAs as the Open CAPAs card">
          <Donut
            data={capaBySeverity}
            palette={["#dc2626", "#f97316", "#f59e0b", "#10b981"]}
            emptyLabel="No open CAPAs."
          />
        </ChartCard>

        <ChartCard title="Top checklists" eyebrow="By completed audits that used them">
          <ChecklistUsageList rows={checklistUsage} />
        </ChartCard>
      </div>

      {/* ──────────────────────────────────────────────────────────── */}
      {/*  5. BRANDS — strongest · needing attention · full table      */}
      {/* ──────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        <BrandLeaderboard
          title="🏆 Strongest brands"
          eyebrow={`Average audit score ${BAND_HEALTHY_MIN}% or above · best first`}
          rows={topBrands}
          tone="good"
          emptyText={
            byBrand.some((b) => b.brand_id !== null)
              ? `No brand averages ${BAND_HEALTHY_MIN}% or above yet.`
              : "No scored audits are assigned to a brand yet."
          }
        />
        <BrandLeaderboard
          title="🚧 Brands needing attention"
          eyebrow={`Average audit score under ${BAND_HEALTHY_MIN}% · lowest first`}
          rows={bottomBrands}
          tone="bad"
          emptyText={
            byBrand.some((b) => b.brand_id !== null)
              ? `Every ranked brand averages ${BAND_HEALTHY_MIN}% or above.`
              : "No scored audits are assigned to a brand yet."
          }
        />
      </div>

      <Section
        title="Audit performance by brand"
        eyebrow="All brands · submitted and closed audits"
      >
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase tracking-wider">
              <tr>
                <th className="text-left px-5 py-3 font-medium">Brand</th>
                <th className="text-left px-5 py-3 font-medium">Audits</th>
                <th className="text-left px-5 py-3 font-medium">Avg score</th>
                <th className="text-left px-5 py-3 font-medium">Score bar</th>
                <th className="text-left px-5 py-3 font-medium">Critical fails</th>
              </tr>
            </thead>
            <tbody>
              {byBrand.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-gray-400">
                    No completed audits yet.
                  </td>
                </tr>
              )}
              {byBrand.map((r) => {
                const unassigned = r.brand_id === null;
                return (
                  <tr
                    key={r.brand_id ?? "unassigned"}
                    className={`border-t border-gray-100 ${unassigned ? "bg-gray-50/60" : ""}`}
                  >
                    <td className="px-5 py-3 font-medium text-gray-900">
                      {unassigned ? (
                        <span title="Audits recorded without a brand. Shown here for completeness; not included in either ranking.">
                          Unassigned
                          <span className="ml-2 text-[10px] uppercase tracking-wider font-medium text-gray-500 border border-gray-300 rounded-full px-1.5 py-0.5">
                            not ranked
                          </span>
                        </span>
                      ) : (
                        r.brand_name
                      )}
                    </td>
                    <td className="px-5 py-3 text-gray-600 tabular-nums">{r.audits}</td>
                    <td className="px-5 py-3">
                      <span className={`font-semibold tabular-nums ${BAND_TEXT[bandFor(r.avg_score)]}`}>
                        {r.avg_score === null ? "—" : `${fmt1(r.avg_score)}%`}
                      </span>
                    </td>
                    <td className="px-5 py-3 min-w-[160px]">
                      <ScoreBar pct={r.avg_score ?? 0} />
                    </td>
                    <td className="px-5 py-3">
                      {r.critical > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-50 text-red-700 border border-red-200">
                          {r.critical}
                        </span>
                      ) : (
                        <span className="text-gray-400 text-xs">0</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      </Section>

      {/* ──────────────────────────────────────────────────────────── */}
      {/*  6. Controls needing attention · Recent activity             */}
      {/* ──────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4 mb-6">
        <ChartCard title="Controls needing attention" eyebrow="Failing and at-risk controls">
          {topFailingControls.length === 0 ? (
            <EmptyState icon="🛡️" text="All controls are healthy or not yet measured." />
          ) : (
            <ul className="space-y-2">
              {topFailingControls.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between gap-3 p-2.5 rounded-lg hover:bg-gray-50 transition-colors"
                >
                  <Link
                    href={`/controls/${c.id}`}
                    className="text-sm text-gray-800 hover:text-brand-700 hover:underline flex-1 truncate"
                  >
                    {c.code ? `${c.code} · ` : ""}
                    {c.name}
                  </Link>
                  <span
                    className={`text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full font-medium ${
                      c.health_status === "failing"
                        ? "bg-red-50 text-red-700 border border-red-200"
                        : "bg-amber-50 text-amber-700 border border-amber-200"
                    }`}
                  >
                    {c.health_status === "failing" ? "Failing" : "At risk"}
                  </span>
                  {controlRates.get(c.id) && (
                    <span
                      className="text-xs font-medium text-red-700 min-w-[84px] text-right"
                      title="Failure rate: the share of No answers across this control's audit answers"
                    >
                      {Math.round(controlRates.get(c.id)!.failure)}% failure
                    </span>
                  )}
                  <span className="text-xs font-medium text-gray-600 min-w-[60px] text-right">
                    {c.open_capas} CAPA{c.open_capas === 1 ? "" : "s"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </ChartCard>

        <ChartCard title="Recent activity" eyebrow="Last events">
          {activity.length === 0 ? (
            <EmptyState icon="📡" text="Nothing logged yet." />
          ) : (
            <ul className="space-y-2.5">
              {activity.map((row, i) => {
                const { icon, label, tone } = describeActivity(row.action, row.entity);
                return (
                  <li key={i} className="flex items-start gap-3 text-sm">
                    <span
                      className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-xs ${tone}`}
                    >
                      {icon}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-gray-800 truncate">
                        <span className="font-medium">{row.user_name}</span>{" "}
                        <span className="text-gray-500">{label}</span>
                      </div>
                      <div className="text-[11px] text-gray-400">
                        {timeAgo(row.created_at)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </ChartCard>
      </div>

      {/* ──────────────────────────────────────────────────────────── */}
      {/*  7. FRAMEWORK COVERAGE — mapped controls and their status    */}
      {/* ──────────────────────────────────────────────────────────── */}
      <Section
        title="Framework coverage"
        eyebrow="Active controls mapped to each framework, by health"
        right={
          <Link href="/frameworks" className="text-xs text-brand-700 hover:underline">
            All frameworks →
          </Link>
        }
      >
        {frameworks.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-8 text-center text-gray-400">
            No frameworks defined yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {frameworks.map((fw) => (
              <Link
                key={fw.id}
                href={`/frameworks/${fw.id}`}
                className="group block bg-white rounded-2xl border border-gray-200 shadow-sm p-4 hover:shadow-md hover:border-brand-200 transition-all"
              >
                <div className="flex items-start justify-between mb-2">
                  <div className="text-[10px] uppercase tracking-widest text-gray-400 font-medium">
                    {fw.category ?? "—"}
                  </div>
                  {fw.is_active ? (
                    <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Active
                    </span>
                  ) : (
                    <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-gray-50 text-gray-500 border border-gray-200">
                      Draft
                    </span>
                  )}
                </div>
                <div className="text-sm font-semibold text-gray-900 mb-2 truncate group-hover:text-brand-700 transition-colors">
                  {fw.name}
                </div>
                <div className="flex items-baseline gap-2 mb-2">
                  <span className="text-2xl font-bold text-gray-900 tabular-nums">{fw.total_controls}</span>
                  <span className="text-xs text-gray-500">
                    mapped control{fw.total_controls === 1 ? "" : "s"}
                  </span>
                </div>
                {fw.total_controls === 0 ? (
                  <div className="text-[11px] text-gray-400">No controls mapped yet.</div>
                ) : (
                  <>
                    <StatusStack
                      parts={[
                        { n: fw.healthy_controls, cls: "bg-emerald-500" },
                        { n: fw.at_risk_controls, cls: "bg-amber-500" },
                        { n: fw.failing_controls, cls: "bg-red-500" },
                        { n: fw.unknown_controls, cls: "bg-gray-300" },
                      ]}
                    />
                    <div className="text-[11px] text-gray-600 mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5">
                      <span><b className="text-emerald-700">{fw.healthy_controls}</b> healthy</span>
                      <span><b className="text-amber-700">{fw.at_risk_controls}</b> at risk</span>
                      <span><b className="text-red-700">{fw.failing_controls}</b> failing</span>
                      <span><b className="text-gray-700">{fw.unknown_controls}</b> not measured</span>
                    </div>
                  </>
                )}
              </Link>
            ))}
          </div>
        )}
      </Section>

      {/* ──────────────────────────────────────────────────────────── */}
      {/*  8. CAPAs by status · System inventory                       */}
      {/* ──────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <ChartCard title="CAPAs by status" eyebrow="Every CAPA, by workflow status">
          {capaByStatus.length === 0 ? (
            <EmptyState icon="✅" text="No CAPAs in the system yet." />
          ) : (
            <ul className="space-y-2">
              {capaByStatus.map((r) => {
                const max = Math.max(...capaByStatus.map((x) => x.n));
                const w = Math.round((r.n / max) * 100);
                return (
                  <li key={r.label}>
                    <div className="flex items-center justify-between text-sm mb-1">
                      <span className="text-gray-700">{r.label}</span>
                      <span className="font-semibold tabular-nums">{r.n}</span>
                    </div>
                    <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-brand-500 to-brand-700"
                        style={{ width: `${w}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </ChartCard>

        <ChartCard title="System inventory" eyebrow="At a glance">
          <ul className="space-y-2.5 text-sm">
            <InventoryRow icon="📋" label="SOPs registered" n={o?.total_sops ?? 0} />
            <InventoryRow icon="📑" label="Active checklist templates" n={o?.total_checklists ?? 0} />
            <InventoryRow icon="🔍" label="Audits performed" n={o?.total_audits ?? 0} />
            <InventoryRow icon="🧪" label="Active tests" n={o?.total_checks ?? 0} />
            <InventoryRow icon="🛡️" label="Active controls" n={o?.total_controls ?? 0} />
            <InventoryRow icon="🏛️" label="Frameworks (active)" n={`${o?.active_frameworks ?? 0} / ${o?.total_frameworks ?? 0}`} />
            <InventoryRow icon="👥" label="Active users" n={o?.total_users ?? 0} />
          </ul>
        </ChartCard>
      </div>
    </Workspace>
  );
}

/* ────────────────────────────────────────────────────────────────── */
/*  Band styling                                                      */
/* ────────────────────────────────────────────────────────────────── */

const HERO_BAND_TONE: Record<HealthBand, string> = {
  healthy: "bg-emerald-500/20 text-emerald-300 border border-emerald-400/30",
  attention: "bg-amber-500/20 text-amber-300 border border-amber-400/30",
  at_risk: "bg-red-500/20 text-red-300 border border-red-400/30",
  no_data: "bg-white/10 text-emerald-100 border border-white/20",
};

const BAND_TEXT: Record<HealthBand, string> = {
  healthy: "text-emerald-700",
  attention: "text-amber-700",
  at_risk: "text-red-700",
  no_data: "text-gray-400",
};

const BAND_FILL: Record<HealthBand, string> = {
  healthy: "bg-emerald-500",
  attention: "bg-amber-500",
  at_risk: "bg-red-500",
  no_data: "bg-gray-300",
};

function fmt1(n: number): string {
  return (Math.round(n * 10) / 10).toFixed(1);
}

/** Stacked bar of control health counts for one framework. */
function StatusStack({ parts }: { parts: { n: number; cls: string }[] }) {
  const total = parts.reduce((a, p) => a + p.n, 0);
  if (total === 0) return null;
  return (
    <div className="flex h-2 rounded-full bg-gray-100 overflow-hidden">
      {parts.map((p, i) =>
        p.n > 0 ? (
          <div key={i} className={p.cls} style={{ width: `${(p.n / total) * 100}%` }} />
        ) : null
      )}
    </div>
  );
}

/**
 * Audit activity: a date-range selector, the window's totals split into
 * score bands, and one clickable column per audit result.
 */
function AuditActivity({
  auditWindow,
  stats,
  audits,
}: {
  auditWindow: AuditWindow;
  stats: WindowStats;
  audits: WindowAudit[];
}) {
  const presets: { key: AuditWindow["preset"]; label: string; href: string }[] = [
    { key: "30", label: "Last 30 days", href: "/reports?range=30" },
    { key: "90", label: "Last 90 days", href: "/reports?range=90" },
    { key: "365", label: "Last 12 months", href: "/reports?range=365" },
    { key: "all", label: "All", href: "/reports?range=all" },
  ];
  // Oldest on the left, newest on the right.
  const columns = [...audits].reverse();
  const truncated = stats.audits > audits.length;

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
      {/* Date range */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3 mb-4">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Date range">
          {presets.map((p) => (
            <Link
              key={p.key}
              href={p.href}
              scroll={false}
              aria-current={auditWindow.preset === p.key ? "true" : undefined}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                auditWindow.preset === p.key
                  ? "bg-brand-700 text-white border-brand-700"
                  : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
              }`}
            >
              {p.label}
            </Link>
          ))}
        </div>
        <form action="/reports" method="get" className="flex flex-wrap items-end gap-2">
          <label className="text-[10px] uppercase tracking-wider text-gray-500">
            From
            <input
              type="date"
              name="from"
              defaultValue={auditWindow.preset === "custom" ? auditWindow.from ?? "" : ""}
              className="block mt-0.5 px-2 py-1 border border-gray-300 rounded text-xs text-gray-800"
            />
          </label>
          <label className="text-[10px] uppercase tracking-wider text-gray-500">
            To
            <input
              type="date"
              name="to"
              defaultValue={auditWindow.preset === "custom" ? auditWindow.to ?? "" : ""}
              className="block mt-0.5 px-2 py-1 border border-gray-300 rounded text-xs text-gray-800"
            />
          </label>
          <button
            type="submit"
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
              auditWindow.preset === "custom"
                ? "bg-brand-700 text-white border-brand-700"
                : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"
            }`}
          >
            Apply dates
          </button>
        </form>
      </div>

      {/* Window totals */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        <WindowStat label="Audits submitted" value={String(stats.audits)} />
        <WindowStat
          label="Average overall score"
          value={stats.avg_score === null ? "—" : `${fmt1(stats.avg_score)}%`}
          tone={BAND_TEXT[bandFor(stats.avg_score)]}
        />
        <WindowStat label={`${BAND_HEALTHY_MIN}% or higher`} value={String(stats.healthy)} dot="bg-emerald-500" />
        <WindowStat
          label={`${BAND_ATTENTION_MIN}% to under ${BAND_HEALTHY_MIN}%`}
          value={String(stats.attention)}
          dot="bg-amber-500"
        />
        <WindowStat label={`Under ${BAND_ATTENTION_MIN}%`} value={String(stats.at_risk)} dot="bg-red-500" />
      </div>

      {columns.length === 0 ? (
        <EmptyState icon="📊" text={`No audits were submitted in this period (${auditWindow.label.toLowerCase()}).`} />
      ) : (
        <>
          <div className="flex items-end gap-1 h-40 border-b border-gray-200 relative">
            {/* Band guide lines */}
            <div
              className="absolute left-0 right-0 border-t border-dashed border-emerald-300 pointer-events-none"
              style={{ bottom: `${BAND_HEALTHY_MIN}%` }}
            />
            <div
              className="absolute left-0 right-0 border-t border-dashed border-amber-300 pointer-events-none"
              style={{ bottom: `${BAND_ATTENTION_MIN}%` }}
            />
            {columns.map((a) => {
              const label = `Audit #${a.id} · ${a.day} · ${fmt1(a.score)}%${
                a.department_name ? ` · ${a.department_name}` : ""
              }${a.brand_name ? ` · ${a.brand_name}` : ""}`;
              return (
                <Link
                  key={a.id}
                  href={`/audits/${a.id}`}
                  title={label}
                  aria-label={label}
                  className="group relative flex-1 min-w-[6px] max-w-[40px] h-full flex items-end focus:outline-none"
                >
                  <span
                    className={`block w-full rounded-t-sm ${BAND_FILL[bandFor(a.score)]} group-hover:opacity-75 group-focus-visible:ring-2 group-focus-visible:ring-brand-600`}
                    style={{ height: `${Math.max(3, Math.min(100, a.score))}%` }}
                  />
                </Link>
              );
            })}
          </div>
          <div className="flex justify-between text-[10px] text-gray-400 mt-1">
            <span>{columns[0].day}</span>
            <span>{columns[columns.length - 1].day}</span>
          </div>

          <details className="mt-3 group">
            <summary className="cursor-pointer text-xs font-medium text-brand-700 hover:underline list-none inline-flex items-center gap-1.5">
              <span className="group-open:rotate-90 transition-transform">▶</span>
              List the {columns.length} audit result{columns.length === 1 ? "" : "s"} in the chart
            </summary>
            <div className="mt-2 max-h-72 overflow-y-auto border border-gray-100 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 text-gray-500 uppercase tracking-wider text-[10px] sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Audit</th>
                    <th className="text-left px-3 py-2 font-medium">Submitted</th>
                    <th className="text-left px-3 py-2 font-medium">Department</th>
                    <th className="text-left px-3 py-2 font-medium">Brand</th>
                    <th className="text-right px-3 py-2 font-medium">Overall score</th>
                    <th className="text-right px-3 py-2 font-medium">Critical fails</th>
                  </tr>
                </thead>
                <tbody>
                  {audits.map((a) => (
                    <tr key={a.id} className="border-t border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-1.5">
                        <Link href={`/audits/${a.id}`} className="text-brand-700 font-medium hover:underline">
                          Audit #{a.id}
                        </Link>
                      </td>
                      <td className="px-3 py-1.5 text-gray-600 tabular-nums">{a.day}</td>
                      <td className="px-3 py-1.5 text-gray-600">{a.department_name ?? "—"}</td>
                      <td className="px-3 py-1.5 text-gray-600">{a.brand_name ?? "Unassigned"}</td>
                      <td className={`px-3 py-1.5 text-right font-semibold tabular-nums ${BAND_TEXT[bandFor(a.score)]}`}>
                        {fmt1(a.score)}%
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-gray-600">{a.critical_failed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}

      <div className="mt-4 pt-3 border-t border-gray-100 text-[11px] text-gray-500 leading-relaxed">
        <span className="font-semibold text-gray-700">Chart legend — overall audit score: </span>
        each column is one audit, as tall as its overall score, coloured green at {BAND_HEALTHY_MIN}%
        or higher, amber from {BAND_ATTENTION_MIN}% to under {BAND_HEALTHY_MIN}%, red under{" "}
        {BAND_ATTENTION_MIN}%. The dashed lines mark {BAND_HEALTHY_MIN}% and {BAND_ATTENTION_MIN}%.
        {truncated && (
          <> The chart shows the {audits.length} most recent of {stats.audits} audits in this period; the totals above cover all of them.</>
        )}
        <br />
        <span className="font-semibold text-gray-700">Not the pass rule: </span>
        these colours only group audits for reading. Whether a single question passes is decided
        separately — Yes ÷ (Yes + No) at {FINDING_THRESHOLD_PERCENT}% or above.
      </div>
    </div>
  );
}

function WindowStat({
  label,
  value,
  tone = "text-gray-900",
  dot,
}: {
  label: string;
  value: string;
  tone?: string;
  dot?: string;
}) {
  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2">
      <div className={`text-xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-[10px] uppercase tracking-wider text-gray-500 mt-0.5 flex items-center gap-1.5">
        {dot && <span className={`w-2 h-2 rounded-sm ${dot}`} />}
        {label}
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────── */
/*  Helpers                                                           */
/* ────────────────────────────────────────────────────────────────── */

// PostgreSQL INITCAP: first letter of each alphanumeric run upper-cased,
// the rest lower-cased.
function initcap(s: string): string {
  return s
    .toLowerCase()
    .replace(/(^|[^a-z0-9])([a-z])/g, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

function describeActivity(action: string, entity: string | null): {
  icon: string;
  label: string;
  tone: string;
} {
  // Status-flavored actions take priority
  if (action.startsWith("check_result:")) {
    const status = action.split(":")[1];
    if (status === "failing") return { icon: "🔴", label: "logged a failing test", tone: "bg-red-50 text-red-700" };
    if (status === "passing") return { icon: "🟢", label: "logged a passing test", tone: "bg-emerald-50 text-emerald-700" };
    return { icon: "🧪", label: `logged test (${status})`, tone: "bg-amber-50 text-amber-700" };
  }
  if (action === "audit:submitted") return { icon: "📤", label: "submitted an audit", tone: "bg-indigo-50 text-indigo-700" };
  if (action === "audit:closed") return { icon: "🔒", label: "closed an audit", tone: "bg-emerald-50 text-emerald-700" };
  if (action === "audit:reopened") return { icon: "🔓", label: "reopened an audit", tone: "bg-amber-50 text-amber-700" };
  if (action === "sop:approved") return { icon: "✅", label: "approved an SOP", tone: "bg-emerald-50 text-emerald-700" };
  if (action === "sop:rejected") return { icon: "✋", label: "rejected an SOP", tone: "bg-red-50 text-red-700" };
  if (action === "create") {
    const verb = `created ${entityLabel(entity)}`;
    return { icon: "✨", label: verb, tone: "bg-brand-50 text-brand-700" };
  }
  if (action === "update") return { icon: "✏️", label: `updated ${entityLabel(entity)}`, tone: "bg-gray-100 text-gray-700" };
  if (action === "delete") return { icon: "🗑️", label: `deleted ${entityLabel(entity)}`, tone: "bg-red-50 text-red-700" };
  return { icon: "•", label: action.replace(/[:_]/g, " "), tone: "bg-gray-100 text-gray-600" };
}

function entityLabel(entity: string | null): string {
  if (!entity) return "an item";
  return entity.replace(/_/g, " ");
}

/* ────────────────────────────────────────────────────────────────── */
/*  Subcomponents                                                     */
/* ────────────────────────────────────────────────────────────────── */

function HeroMetric({
  label,
  value,
  caption,
}: {
  label: string;
  value: string;
  caption: string;
}) {
  return (
    <div className="bg-white/[0.06] border border-white/[0.08] rounded-xl p-4 backdrop-blur-sm">
      <div className="text-[10px] uppercase tracking-widest text-emerald-200/70 font-medium mb-1.5">
        {label}
      </div>
      <div className="text-2xl font-bold text-white tracking-tight">{value}</div>
      <div className="text-[11px] text-emerald-200/50 mt-0.5">{caption}</div>
    </div>
  );
}

function Kpi({
  href,
  icon,
  label,
  value,
  sub,
  trend,
  tint = "slate",
}: {
  /** The drill-down listing exactly the records this number counts. */
  href: string;
  icon: string;
  label: string;
  value: string | number;
  sub?: string;
  trend?: number;
  tint?: "indigo" | "emerald" | "amber" | "red" | "slate";
}) {
  const tints: Record<string, string> = {
    indigo: "bg-indigo-50 text-indigo-700 border-indigo-100",
    emerald: "bg-emerald-50 text-emerald-700 border-emerald-100",
    amber: "bg-amber-50 text-amber-700 border-amber-100",
    red: "bg-red-50 text-red-700 border-red-100",
    slate: "bg-slate-50 text-slate-700 border-slate-100",
  };
  return (
    <Link
      href={href}
      title={`Open the records behind ${label}`}
      className="group block bg-white rounded-xl border border-gray-200 shadow-sm p-3.5 hover:shadow-md hover:border-brand-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 transition-all"
    >
      <div className="flex items-start justify-between mb-2">
        <div
          className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm border ${tints[tint]}`}
        >
          <span>{icon}</span>
        </div>
        {typeof trend === "number" && trend !== 0 && (
          <span
            className={`text-[10px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded-full ${
              trend > 0
                ? "bg-emerald-50 text-emerald-700"
                : "bg-red-50 text-red-700"
            }`}
          >
            {trend > 0 ? "▲" : "▼"} {Math.abs(trend)}
          </span>
        )}
      </div>
      <div className="text-2xl font-bold text-gray-900 leading-tight tabular-nums">{value}</div>
      <div className="text-[10px] uppercase tracking-widest text-gray-400 font-medium mt-1">
        {label}
      </div>
      {sub && <div className="text-[11px] text-gray-500 mt-0.5 truncate">{sub}</div>}
      <div className="text-[11px] text-brand-700 mt-1.5 group-hover:underline">View records →</div>
    </Link>
  );
}

function Section({
  title,
  eyebrow,
  right,
  children,
}: {
  title: string;
  eyebrow?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-6">
      <div className="flex items-end justify-between mb-3 gap-3">
        <div>
          {eyebrow && (
            <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-0.5">
              {eyebrow}
            </div>
          )}
          <h3 className="text-base font-semibold text-gray-900">{title}</h3>
        </div>
        {right && <div className="shrink-0">{right}</div>}
      </div>
      {children}
    </div>
  );
}

function ChartCard({
  title,
  eyebrow,
  children,
}: {
  title: string;
  eyebrow?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
      {eyebrow && (
        <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-0.5">
          {eyebrow}
        </div>
      )}
      <h3 className="text-sm font-semibold text-gray-800 mb-3">{title}</h3>
      {children}
    </div>
  );
}

function InventoryRow({
  icon,
  label,
  n,
}: {
  icon: string;
  label: string;
  n: number | string;
}) {
  return (
    <li className="flex items-center justify-between py-1.5 border-b border-gray-100 last:border-0">
      <span className="text-gray-700 inline-flex items-center gap-2">
        <span className="text-base">{icon}</span> {label}
      </span>
      <span className="font-semibold text-gray-900 tabular-nums">{n}</span>
    </li>
  );
}

function ScoreBar({ pct: p }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, p));
  const tone =
    clamped >= BAND_HEALTHY_MIN
      ? "from-emerald-400 to-emerald-600"
      : clamped >= BAND_ATTENTION_MIN
        ? "from-amber-400 to-amber-600"
        : clamped > 0
          ? "from-red-400 to-red-600"
          : "from-gray-300 to-gray-400";
  return (
    <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
      <div
        className={`h-full rounded-full bg-gradient-to-r ${tone} transition-all`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

function BrandLeaderboard({
  title,
  eyebrow,
  rows,
  tone,
  emptyText,
}: {
  title: string;
  eyebrow: string;
  rows: BrandScore[];
  tone: "good" | "bad";
  emptyText: string;
}) {
  return (
    <ChartCard title={title} eyebrow={eyebrow}>
      {rows.length === 0 ? (
        <EmptyState icon="📊" text={emptyText} />
      ) : (
        <ol className="space-y-2.5">
          {rows.map((r, i) => (
            <li key={r.brand_id ?? i} className="flex items-center gap-3">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  tone === "good"
                    ? i === 0
                      ? "bg-amber-100 text-amber-700"
                      : "bg-emerald-50 text-emerald-700"
                    : "bg-red-50 text-red-700"
                }`}
              >
                {i + 1}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-gray-900 truncate">{r.brand_name}</div>
                <div className="text-[11px] text-gray-500">
                  {r.audits} audit{r.audits === 1 ? "" : "s"}
                  {r.critical > 0 && (
                    <span className="ml-1.5 text-red-600">· {r.critical} critical</span>
                  )}
                </div>
              </div>
              <div className={`text-lg font-bold tabular-nums ${BAND_TEXT[bandFor(r.avg_score)]}`}>
                {r.avg_score === null ? "—" : `${fmt1(r.avg_score)}%`}
              </div>
            </li>
          ))}
        </ol>
      )}
    </ChartCard>
  );
}

function ChecklistUsageList({ rows }: { rows: ChecklistUsage[] }) {
  if (rows.length === 0) {
    return <EmptyState icon="📑" text="No completed audit has used a checklist yet." />;
  }
  const max = Math.max(1, ...rows.map((r) => r.audit_count));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => {
        const w = Math.max(4, Math.round((r.audit_count / max) * 100));
        return (
          <li key={r.id}>
            <Link
              href={`/checklists/templates/${r.id}`}
              className="block group"
            >
              <div className="flex items-baseline justify-between gap-2 mb-1">
                <span className="text-sm font-medium text-gray-800 group-hover:text-brand-700 truncate">
                  {r.name}
                </span>
                <span className="text-xs font-semibold text-gray-600 tabular-nums shrink-0">
                  {r.audit_count} audit{r.audit_count === 1 ? "" : "s"}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-brand-400 to-brand-600 transition-all"
                  style={{ width: `${w}%` }}
                />
              </div>
              {r.category && (
                <div className="text-[10px] uppercase tracking-wider text-gray-400 mt-0.5">
                  {r.category}
                </div>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/* ────────────────────────────────────────────────────────────────── */
/*  Charts — pure SVG, no libraries                                   */
/* ────────────────────────────────────────────────────────────────── */

function Donut({
  data,
  palette,
  emptyLabel = "No data yet.",
}: {
  data: StatusBreakdown[];
  palette: string[];
  emptyLabel?: string;
}) {
  const total = data.reduce((a, b) => a + b.n, 0);
  if (total === 0) return <EmptyState icon="◯" text={emptyLabel} />;

  const radius = 60;
  const stroke = 16;
  const circ = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex items-center gap-5">
      <svg viewBox="0 0 160 160" className="w-32 h-32 shrink-0 -rotate-90">
        <circle cx="80" cy="80" r={radius} fill="none" stroke="#f1f5f9" strokeWidth={stroke} />
        {data.map((slice, i) => {
          const len = (slice.n / total) * circ;
          const seg = (
            <circle
              key={i}
              cx="80"
              cy="80"
              r={radius}
              fill="none"
              stroke={palette[i % palette.length]}
              strokeWidth={stroke}
              strokeDasharray={`${len} ${circ - len}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
            />
          );
          offset += len;
          return seg;
        })}
        {/* Centre total */}
        <g transform="rotate(90 80 80)">
          <text
            x="80"
            y="76"
            textAnchor="middle"
            className="fill-gray-900"
            style={{ fontSize: 22, fontWeight: 700 }}
          >
            {total}
          </text>
          <text
            x="80"
            y="93"
            textAnchor="middle"
            className="fill-gray-400"
            style={{ fontSize: 9, letterSpacing: 1.5, textTransform: "uppercase" }}
          >
            Total
          </text>
        </g>
      </svg>

      <ul className="flex-1 space-y-1.5 text-xs">
        {data.map((slice, i) => {
          const p = Math.round((slice.n / total) * 100);
          return (
            <li key={i} className="flex items-center gap-2">
              <span
                className="w-2.5 h-2.5 rounded-sm shrink-0"
                style={{ background: palette[i % palette.length] }}
              />
              <span className="flex-1 text-gray-700 truncate">{slice.label}</span>
              <span className="text-gray-500 tabular-nums">{slice.n}</span>
              <span className="text-gray-400 tabular-nums w-9 text-right">{p}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
