import Link from "next/link";
import { requireUser } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import EmptyState from "@/features/shell/EmptyState";
import { createIncidentAction, incidentFollowUpAction, recordObservationAction } from "@/features/risks/actions";
import { getRiskConfig, listDepartmentOptions, listIncidents, listIndicators, listRisks } from "@/features/risks/repository";
import { flashFrom, riskViewer } from "@/features/risks/viewer";
import { canEditRisk } from "@/features/risks/rules";
import { Card, FileInput, Flash, RiskNav, btnPrimary, inputCls, labelCls } from "@/features/risks/ui";
import { CAPA_STATUS_LABEL, type CapaStatus } from "@/features/capa/types";

export default async function IndicatorsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; ok?: string; error?: string }>;
}) {
  const user = await requireUser();
  const viewer = await riskViewer(user);
  const sp = await searchParams;
  const tab = sp.tab === "incidents" ? "incidents" : "indicators";
  const [, indicators, incidents, risks, departments] = await Promise.all([
    getRiskConfig(),
    listIndicators(viewer),
    listIncidents(viewer),
    listRisks(viewer),
    listDepartmentOptions(),
  ]);
  const editable = risks.filter((r) => r.status !== "closed" && canEditRisk(viewer, r));
  const editableIds = new Set(editable.map((r) => r.id));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Workspace
      section="Risk Management / Indicators & incidents"
      subtitle="KRIs, KCIs and incidents across the risks you can see"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks/indicators" canConfigure={user.permissions.has("risk.configure")} />
      <Flash {...flashFrom(sp)} />

      <div className="flex gap-1 mb-4 border-b border-gray-200">
        {[
          { key: "indicators", label: `Indicators (${indicators.length})` },
          { key: "incidents", label: `Incidents (${incidents.length})` },
        ].map((t) => (
          <Link
            key={t.key}
            href={`/risks/indicators?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={`px-3 py-2 text-xs font-semibold border-b-2 -mb-px ${tab === t.key ? "border-brand-700 text-brand-800" : "border-transparent text-gray-500 hover:text-gray-800"}`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === "indicators" && (
        <Card title="Indicators" eyebrow="Breaches first. New indicators are added from the risk's Indicators & Incidents tab.">
          {indicators.length === 0 ? (
            <EmptyState icon="⌁" text="No indicators defined yet." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Indicator</th>
                    <th className="text-left px-3 py-2 font-medium">Related risk</th>
                    <th className="text-left px-3 py-2 font-medium">Owner · frequency</th>
                    <th className="text-left px-3 py-2 font-medium">Threshold</th>
                    <th className="text-left px-3 py-2 font-medium">Latest</th>
                    <th className="text-left px-3 py-2 font-medium">Record a value</th>
                  </tr>
                </thead>
                <tbody>
                  {indicators.map((i) => {
                    const canRecord = editableIds.has(i.risk_id) || i.owner_id === user.id;
                    return (
                      <tr key={i.id} className="border-t border-gray-100 align-top">
                        <td className="px-3 py-2">
                          <div className="font-medium text-gray-900">{i.code} · {i.name}</div>
                          <div className="text-[11px] text-gray-500">{i.indicator_type === "KRI" ? "Key risk indicator" : "Key control indicator"}{i.control_name ? ` · ${i.control_name}` : ""}</div>
                        </td>
                        <td className="px-3 py-2 text-xs">
                          <Link href={`/risks/register/${i.risk_id}?tab=signals`} className="text-brand-700 hover:underline">{i.risk_code} · {i.risk_title}</Link>
                        </td>
                        <td className="px-3 py-2 text-xs">{i.owner_name ?? "—"} · {i.frequency}</td>
                        <td className="px-3 py-2 text-xs whitespace-nowrap">Breach if {i.direction} {i.threshold}{i.unit ?? ""}</td>
                        <td className="px-3 py-2 text-xs whitespace-nowrap">
                          {i.last_value === null ? (
                            <span className="text-gray-400">No values yet</span>
                          ) : (
                            <span className={`font-semibold ${i.last_breach ? "text-red-700" : "text-emerald-700"}`}>
                              {i.last_value}{i.unit ?? ""} · {i.last_breach ? "breach" : "within"}
                              <span className="block font-normal text-gray-500">{i.last_observed_on}</span>
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {canRecord ? (
                            <form action={recordObservationAction} encType="multipart/form-data" className="flex flex-wrap items-end gap-1.5">
                              <input type="hidden" name="indicator_id" value={i.id} />
                              <input type="hidden" name="return_to" value="monitor" />
                              <input name="value" required inputMode="decimal" placeholder="Value" aria-label={`Value for ${i.name}`} className="w-20 px-2 py-1 border border-gray-300 rounded text-xs" />
                              <input type="date" name="observed_on" defaultValue={today} max={today} aria-label="Date observed" className="px-2 py-1 border border-gray-300 rounded text-xs" />
                              <input name="note" placeholder="Note" aria-label="Note" className="w-28 px-2 py-1 border border-gray-300 rounded text-xs" />
                              <button className="bg-brand-700 text-white px-2.5 py-1 rounded text-xs">Record</button>
                            </form>
                          ) : (
                            <span className="text-[11px] text-gray-400">Owner or risk editor records values</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === "incidents" && (
        <div className="space-y-4">
          {editable.length > 0 && (
            <details className="bg-white rounded-2xl border border-gray-200 shadow-sm">
              <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-brand-700">+ Record an incident</summary>
              <form action={createIncidentAction} encType="multipart/form-data" className="px-5 pb-5 grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className={`${labelCls} md:col-span-2`}>
                  Title
                  <input name="title" required className={inputCls} />
                </label>
                <label className={labelCls}>
                  Date
                  <input type="date" name="occurred_on" required max={today} defaultValue={today} className={inputCls} />
                </label>
                <label className={labelCls}>
                  Department
                  <select name="department_id" defaultValue="" className={inputCls}>
                    <option value="">—</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>{d.label}</option>
                    ))}
                  </select>
                </label>
                <label className={labelCls}>
                  Severity
                  <select name="severity" defaultValue="medium" className={inputCls}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </label>
                <FileInput />
                <label className={`${labelCls} md:col-span-3`}>
                  Linked risks (one or more — hold Ctrl / ⌘ to pick several)
                  <select name="risk_ids" multiple required size={Math.min(6, editable.length)} className={inputCls}>
                    {editable.map((r) => (
                      <option key={r.id} value={r.id}>{r.code} · {r.title}</option>
                    ))}
                  </select>
                </label>
                <label className={`${labelCls} md:col-span-3`}>
                  Impact
                  <textarea name="impact" required rows={2} className={inputCls} />
                </label>
                <label className={`${labelCls} md:col-span-3`}>
                  What happened
                  <textarea name="description" rows={2} className={inputCls} />
                </label>
                <div className="md:col-span-3"><button className={btnPrimary}>Record incident</button></div>
              </form>
            </details>
          )}

          <Card title="Incidents">
            {incidents.length === 0 ? (
              <EmptyState icon="⚡" text="No incidents recorded." />
            ) : (
              <ul className="divide-y divide-gray-100">
                {incidents.map((i) => {
                  const canManage = i.created_by === user.id || i.risks.some((r) => editableIds.has(r.id));
                  return (
                    <li key={i.id} id={`incident-${i.id}`} className="py-3 text-sm scroll-mt-24">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-gray-900">{i.code} · {i.title}</span>
                        <span className="text-[11px] text-gray-500">
                          {i.occurred_on} · {i.department_name ?? "No department"} · {i.severity} · {i.status.replace("_", " ")}
                        </span>
                      </div>
                      {i.impact && <div className="text-xs text-gray-700 mt-0.5">Impact: {i.impact}</div>}
                      {i.description && <div className="text-xs text-gray-600 whitespace-pre-wrap">{i.description}</div>}
                      <div className="text-[11px] mt-1 flex flex-wrap gap-x-3">
                        {i.risks.map((r) => (
                          <Link key={r.id} href={`/risks/register/${r.id}?tab=signals`} className="text-brand-700 hover:underline">
                            {r.code} · {r.title}
                          </Link>
                        ))}
                      </div>
                      <div className="text-[11px] mt-1">
                        Follow-up:{" "}
                        {i.capa_id ? (
                          <Link href={`/capa/${i.capa_id}`} className="text-brand-700 hover:underline">
                            {i.capa_code ?? `CAPA #${i.capa_id}`} · {CAPA_STATUS_LABEL[i.capa_status as CapaStatus] ?? i.capa_status}
                          </Link>
                        ) : (
                          <span className="text-amber-700">none yet</span>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex flex-wrap gap-3 mt-2">
                          <form action={incidentFollowUpAction} className="flex items-center gap-1.5">
                            <input type="hidden" name="incident_id" value={i.id} />
                            <input type="hidden" name="op" value="status" />
                            <select name="status" defaultValue={i.status} aria-label="Incident status" className="px-2 py-1 border border-gray-300 rounded text-xs">
                              <option value="open">Open</option>
                              <option value="under_review">Under review</option>
                              <option value="closed">Closed</option>
                            </select>
                            <button className="text-xs text-brand-700 underline">Set status</button>
                          </form>
                          {!i.capa_id && (
                            <>
                              <form action={incidentFollowUpAction} className="flex items-center gap-1.5">
                                <input type="hidden" name="incident_id" value={i.id} />
                                <input type="hidden" name="op" value="link_capa" />
                                <input name="capa_id" required inputMode="numeric" placeholder="CAPA id" aria-label="Existing CAPA id" className="w-20 px-2 py-1 border border-gray-300 rounded text-xs" />
                                <button className="text-xs text-brand-700 underline">Link existing CAPA</button>
                              </form>
                              <form action={incidentFollowUpAction} className="flex items-center gap-1.5">
                                <input type="hidden" name="incident_id" value={i.id} />
                                <input type="hidden" name="op" value="raise_capa" />
                                <input type="date" name="due_date" aria-label="CAPA due date" className="px-2 py-1 border border-gray-300 rounded text-xs" />
                                <button className="text-xs text-brand-700 underline">Raise CAPA</button>
                              </form>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}
    </Workspace>
  );
}
