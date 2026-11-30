import Link from "next/link";
import type { ControlAuditResultRow, ControlAuditWorkbook } from "./repository";
import { evaluateCounts, formatPerformance } from "@/features/audits/scoring";
import { CAPA_STATUS_LABEL } from "@/features/capa/types";
import type { CapaStatus } from "@/features/capa/types";

/**
 * "Audit results" on a control: for each submitted / closed audit that
 * covered the control, its questions with the Yes / No / N-A totals, the
 * question-level Pass / Fail, the auditor's note, the linked CAPA and the
 * workbook attached to the audit.
 *
 * The question-level result (Pass at 90% or above) is a different thing
 * from the audit's overall weighted score shown next to the audit title —
 * both are labelled so they aren't confused.
 */
export default function ControlAuditResults({
  controlId,
  rows,
  workbooks,
}: {
  controlId: number;
  rows: ControlAuditResultRow[];
  workbooks: ControlAuditWorkbook[];
}) {
  const audits: { id: number; first: ControlAuditResultRow; rows: ControlAuditResultRow[] }[] = [];
  const idx = new Map<number, number>();
  for (const r of rows) {
    let i = idx.get(r.audit_id);
    if (i === undefined) {
      i = audits.length;
      idx.set(r.audit_id, i);
      audits.push({ id: r.audit_id, first: r, rows: [] });
    }
    audits[i].rows.push(r);
  }

  return (
    <div className="mb-3">
      <div className="flex items-center justify-between mb-2 px-1">
        <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
          Audit results ({audits.length})
        </h3>
        <span className="text-[11px] text-gray-400">
          Question passes at 90% or above · Yes ÷ (Yes + No)
        </span>
      </div>

      {audits.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm px-5 py-6 text-sm text-gray-400 text-center">
          No submitted audit has covered this control yet, or none that you have
          access to.
        </div>
      ) : (
        <div className="space-y-2">
          {audits.map((a, n) => {
            const files = workbooks.filter((w) => w.audit_id === a.id);
            const failed = a.rows.filter((r) => outcome(r) === "fail").length;
            return (
              <details
                key={a.id}
                open={n === 0}
                className="group bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden"
              >
                <summary className="px-5 py-3 cursor-pointer flex flex-wrap items-center gap-x-3 gap-y-1 hover:bg-gray-50">
                  <span className="text-gray-400 group-open:rotate-90 transition-transform">▶</span>
                  <span className="text-sm font-semibold text-gray-800">
                    Audit #{a.id}
                    {a.first.department_name ? ` — ${a.first.department_name}` : ""}
                  </span>
                  <span className="text-xs text-gray-500">
                    {new Date(a.first.audit_date).toLocaleDateString()}
                  </span>
                  <span className="text-xs text-gray-500 capitalize">
                    {a.first.audit_status.replace("_", " ")}
                  </span>
                  <span className="ml-auto text-xs text-gray-600">
                    {failed > 0 ? (
                      <span className="text-red-700 font-medium">
                        {failed} of {a.rows.length} failed
                      </span>
                    ) : (
                      <span className="text-emerald-700 font-medium">
                        {a.rows.length} question{a.rows.length === 1 ? "" : "s"}, none failed
                      </span>
                    )}
                    {a.first.audit_score !== null && (
                      <span className="text-gray-400">
                        {" "}
                        · overall audit score {Number(a.first.audit_score).toFixed(1)}%
                      </span>
                    )}
                  </span>
                </summary>

                <div className="px-5 py-2.5 border-t border-gray-100 bg-gray-50/60 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <Link
                    href={`/audits/${a.id}#control-${controlId}`}
                    className="text-brand-700 font-medium hover:underline"
                  >
                    Open audit result →
                  </Link>
                  {files.length === 0 ? (
                    <span className="text-gray-400">No workbook attached</span>
                  ) : (
                    files.map((f) => (
                      <Link
                        key={f.id}
                        href={`/audits/${a.id}#workbook`}
                        className="text-gray-700 hover:underline"
                        title="Opens the audit's attachments"
                      >
                        📊 {f.file_name}
                      </Link>
                    ))
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
                      <tr>
                        <th className="text-left px-5 py-2 font-medium">Question</th>
                        <th className="text-right px-3 py-2 font-medium">Yes</th>
                        <th className="text-right px-3 py-2 font-medium">No</th>
                        <th className="text-right px-3 py-2 font-medium">N/A</th>
                        <th className="text-left px-3 py-2 font-medium">Result</th>
                        <th className="text-left px-3 py-2 font-medium">Auditor note</th>
                        <th className="text-left px-3 py-2 font-medium">CAPA</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.rows.map((r) => {
                        const counted = r.yes_count !== null;
                        const ev = counted
                          ? evaluateCounts(r.yes_count, r.no_count, r.na_count)
                          : evaluateCounts(r.yes_percent, r.no_percent, r.na_percent);
                        const cell = (c: number | null, p: number | null) =>
                          counted ? (c ?? 0).toLocaleString() : `${p ?? 0}%`;
                        return (
                          <tr key={r.item_id} className="border-t border-gray-100 align-top">
                            <td className="px-5 py-2 text-gray-900">
                              {r.question}
                              {r.is_critical && (
                                <span className="ml-2 inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium bg-red-100 text-red-700 rounded">
                                  CRITICAL
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">{cell(r.yes_count, r.yes_percent)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{cell(r.no_count, r.no_percent)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{cell(r.na_count, r.na_percent)}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {ev.result === "pass" || ev.result === "fail" ? (
                                <span className="inline-flex items-center gap-2">
                                  <span className="tabular-nums font-medium">
                                    {formatPerformance(ev.performance)}
                                  </span>
                                  <span
                                    className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                      ev.result === "pass"
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                        : "bg-red-50 text-red-700 border-red-200"
                                    }`}
                                  >
                                    {ev.result === "pass" ? "Pass" : "Fail"}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-xs text-gray-500">
                                  {ev.result === "no_applicable" ? "No applicable cases" : "No data"}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-xs text-gray-700 whitespace-pre-wrap min-w-[160px]">
                              {r.notes || <span className="text-gray-300">—</span>}
                            </td>
                            <td className="px-3 py-2 text-xs whitespace-nowrap">
                              {r.capa_id ? (
                                <Link href={`/capa/${r.capa_id}`} className="text-brand-700 hover:underline">
                                  {r.capa_code ?? `CAPA #${r.capa_id}`}
                                  {r.capa_status && (
                                    <span className="text-gray-500">
                                      {" "}
                                      · {CAPA_STATUS_LABEL[r.capa_status as CapaStatus] ?? r.capa_status}
                                    </span>
                                  )}
                                </Link>
                              ) : (
                                <span className="text-gray-300">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}

function outcome(r: ControlAuditResultRow) {
  return r.yes_count !== null
    ? evaluateCounts(r.yes_count, r.no_count, r.na_count).result
    : evaluateCounts(r.yes_percent, r.no_percent, r.na_percent).result;
}
