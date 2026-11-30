import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { queryAll, queryOne } from "@/lib/db";
import { KPIS, KPI_ORDER, isKpiKey, kpiHref, type KpiDefinition } from "@/features/reports/metrics";
import { SOP_STATUS_LABEL, type SopStatus } from "@/features/sops/types";
import { CAPA_STATUS_LABEL, type CapaStatus } from "@/features/capa/types";
import { AUDIT_STATUS_LABEL, type AuditStatus } from "@/features/audits/types";

/** Rows shown per page. The total above the table is always the full count. */
const PAGE_SIZE = 200;

type Row = {
  id: number;
  code: string | null;
  title: string;
  status: string | null;
  context: string | null;
  owner: string | null;
  date: string | null;
  extra: string | null;
};

/**
 * The records behind one Reports KPI card.
 *
 * Counts and lists with the SAME table + WHERE clause the card uses
 * (features/reports/metrics.ts) and under the same permission as Reports
 * itself, so the total here always equals the number on the card.
 */
export default async function ReportRecordsPage({
  searchParams,
}: {
  searchParams: Promise<{ kpi?: string; page?: string }>;
}) {
  const user = await requirePermission("records.view_all");
  const sp = await searchParams;
  if (!isKpiKey(sp.kpi)) notFound();
  const kpi = KPIS[sp.kpi];
  // Clamped so OFFSET always gets a small whole number (?page=1e309 etc.).
  const page = Math.min(Math.max(1, Math.floor(Number(sp.page) || 1)), 100_000);
  const offset = (page - 1) * PAGE_SIZE;

  const total =
    (
      await queryOne<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ${kpi.table} ${kpi.alias} WHERE ${kpi.where}`
      )
    )?.n ?? 0;
  const rows = await queryAll<Row>(listSql(kpi), [offset, PAGE_SIZE]);
  const cols = COLUMNS[kpi.entity];
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Workspace
      section="Workspace / Reports"
      subtitle={`${kpi.label} — records behind the number`}
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 mb-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-1">
              {kpi.label}
            </div>
            <div className="text-4xl font-bold text-gray-900 tabular-nums leading-none">
              {total.toLocaleString()}
            </div>
          </div>
          <p className="text-sm text-gray-600 max-w-xl">
            <span className="font-medium text-gray-800">What is counted: </span>
            {kpi.definition}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-gray-100">
          <Link href="/reports" className="text-xs text-brand-700 hover:underline mr-2 self-center">
            ← Back to Reports
          </Link>
          {KPI_ORDER.map((k) => (
            <Link
              key={k}
              href={kpiHref(k)}
              aria-current={k === kpi.key ? "page" : undefined}
              className={`px-2.5 py-1 rounded-full text-xs border ${
                k === kpi.key
                  ? "bg-brand-700 text-white border-brand-700"
                  : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
              }`}
            >
              {KPIS[k].label}
            </Link>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase tracking-wider">
              <tr>
                <th className="text-left px-5 py-3 font-medium">{cols.title}</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
                <th className="text-left px-4 py-3 font-medium">{cols.context}</th>
                <th className="text-left px-4 py-3 font-medium">{cols.owner}</th>
                <th className="text-left px-4 py-3 font-medium">{cols.date}</th>
                <th className="text-left px-4 py-3 font-medium">{cols.extra}</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-gray-400">
                    {total === 0 ? "No records match this number right now." : "No records on this page."}
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-gray-100 hover:bg-gray-50">
                  <td className="px-5 py-2.5">
                    <Link href={`${cols.href}/${r.id}`} className="text-brand-700 font-medium hover:underline">
                      {r.code ? `${r.code} · ` : ""}
                      {r.title}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">
                    {statusLabel(kpi, r.status)}
                  </td>
                  <td className="px-4 py-2.5 text-gray-600">{r.context ?? "—"}</td>
                  <td className="px-4 py-2.5 text-gray-600">{r.owner ?? "—"}</td>
                  <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap tabular-nums">
                    {r.date ? new Date(r.date).toLocaleDateString() : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">{r.extra ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-gray-100 text-xs text-gray-600">
            <span>
              Showing {(offset + 1).toLocaleString()}–
              {Math.min(offset + rows.length, total).toLocaleString()} of {total.toLocaleString()}
            </span>
            <span className="flex gap-3">
              {page > 1 && (
                <Link href={`${kpiHref(kpi.key)}&page=${page - 1}`} className="text-brand-700 hover:underline">
                  ← Previous
                </Link>
              )}
              {page < lastPage && (
                <Link href={`${kpiHref(kpi.key)}&page=${page + 1}`} className="text-brand-700 hover:underline">
                  Next →
                </Link>
              )}
            </span>
          </div>
        )}
      </div>
    </Workspace>
  );
}

const COLUMNS: Record<
  KpiDefinition["entity"],
  { href: string; title: string; context: string; owner: string; date: string; extra: string }
> = {
  sop: { href: "/sops", title: "SOP", context: "Department", owner: "Owner", date: "Last updated", extra: "Version" },
  audit: { href: "/audits", title: "Audit", context: "Department", owner: "Auditor", date: "Submitted", extra: "Overall score" },
  capa: { href: "/capa", title: "CAPA", context: "Department", owner: "Assigned to", date: "Due date", extra: "Severity" },
  test: { href: "/tests", title: "Test", context: "Control", owner: "Owner", date: "Next due", extra: "Frequency" },
  control: { href: "/controls", title: "Control", context: "Framework", owner: "Owner", date: "Health updated", extra: "Type" },
};

function statusLabel(kpi: KpiDefinition, status: string | null): string {
  if (!status) return "—";
  const map: Record<string, string> | null =
    kpi.entity === "sop"
      ? (SOP_STATUS_LABEL as Record<SopStatus, string>)
      : kpi.entity === "capa"
        ? (CAPA_STATUS_LABEL as Record<CapaStatus, string>)
        : kpi.entity === "audit"
          ? (AUDIT_STATUS_LABEL as Record<AuditStatus, string>)
          : null;
  const label = map?.[status] ?? status.replace(/_/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** One list query per record type; the WHERE comes from the KPI itself. */
function listSql(kpi: KpiDefinition): string {
  const page = `OFFSET $1 ROWS FETCH NEXT $2 ROWS ONLY`;
  switch (kpi.entity) {
    case "sop":
      return `SELECT s.id, s.code, s.title, s.status,
                d.name AS [context], u.display_name AS [owner],
                CONVERT(NVARCHAR(33), s.updated_at, 127) AS [date], s.version AS extra
              FROM sops s
              LEFT JOIN departments d ON d.id = s.department_id
              LEFT JOIN users u ON u.id = s.owner_id
              WHERE ${kpi.where}
              ORDER BY s.updated_at DESC, s.id DESC ${page}`;
    case "audit":
      return `SELECT a.id, CAST(NULL AS NVARCHAR(40)) AS code,
                CONCAT('Audit #', a.id, COALESCE(N' — ' + b.name, N'')) AS title, a.status,
                d.name AS [context], COALESCE(u2.display_name, u.display_name) AS [owner],
                CONVERT(NVARCHAR(33), a.submitted_at, 127) AS [date],
                CASE WHEN a.score IS NULL THEN NULL
                     ELSE CAST(CAST(a.score AS DECIMAL(5,1)) AS NVARCHAR(10)) + '%' END AS extra
              FROM audits a
              LEFT JOIN departments d ON d.id = a.department_id
              LEFT JOIN brands b ON b.id = a.brand_id
              LEFT JOIN users u ON u.id = a.auditor_id
              LEFT JOIN users u2 ON u2.id = a.assigned_to
              WHERE ${kpi.where}
              ORDER BY a.submitted_at DESC, a.id DESC ${page}`;
    case "capa":
      return `SELECT ca.id, ca.code, ca.title, ca.status,
                d.name AS [context], u.display_name AS [owner],
                CONVERT(NVARCHAR(10), ca.due_date, 23) AS [date], ca.severity AS extra
              FROM corrective_actions ca
              LEFT JOIN departments d ON d.id = ca.department_id
              LEFT JOIN users u ON u.id = ca.assigned_to
              WHERE ${kpi.where}
              ORDER BY CASE WHEN ca.due_date IS NULL THEN 1 ELSE 0 END, ca.due_date, ca.id ${page}`;
    case "test":
      return `SELECT ch.id, ch.code, ch.name AS title, ch.last_status AS status,
                c.name AS [context], u.display_name AS [owner],
                CONVERT(NVARCHAR(10), ch.next_due_date, 23) AS [date], ch.frequency AS extra
              FROM checks ch
              LEFT JOIN controls c ON c.id = ch.control_id
              LEFT JOIN users u ON u.id = ch.owner_user_id
              WHERE ${kpi.where}
              ORDER BY ch.code, ch.id ${page}`;
    case "control":
      return `SELECT c.id, c.code, c.name AS title, c.health_status AS status,
                f.name AS [context], u.display_name AS [owner],
                CONVERT(NVARCHAR(33), c.health_updated_at, 127) AS [date], c.control_type AS extra
              FROM controls c
              LEFT JOIN frameworks f ON f.id = c.framework_id
              LEFT JOIN users u ON u.id = c.owner_user_id
              WHERE ${kpi.where}
              ORDER BY CASE c.health_status WHEN 'failing' THEN 0 WHEN 'at_risk' THEN 1
                                            WHEN 'unknown' THEN 2 ELSE 3 END, c.code, c.id ${page}`;
  }
}
