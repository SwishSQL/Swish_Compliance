import Link from "next/link";
import { requireUser } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { getRiskConfig, listDepartmentOptions, listRisks, listUserOptions } from "@/features/risks/repository";
import { riskViewer } from "@/features/risks/viewer";
import {
  BAND_LABEL,
  RISK_CATEGORIES,
  RISK_STATUS_LABEL,
  bandFor,
  currentScore,
  parseRegisterFilters,
  withinTolerance,
  type RiskBand,
} from "@/features/risks/rules";
import { RiskNav, ScoreBadge, fmtDate, inputCls, labelCls } from "@/features/risks/ui";

export default async function RiskRegisterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const viewer = await riskViewer(user);
  const sp = await searchParams;
  const f = parseRegisterFilters(sp);
  const [cfg, rows, departments, users] = await Promise.all([
    getRiskConfig(),
    listRisks(viewer, f),
    listDepartmentOptions(),
    listUserOptions(),
  ]);
  // Level and tolerance are computed from the scores, so filter here.
  const risks = rows.filter((r) => {
    const cs = currentScore(r);
    if (f.level && bandFor(cs.score, cfg) !== f.level) return false;
    if (f.tolerance) {
      if (r.residual_likelihood === null || r.residual_impact === null) return false;
      const within = withinTolerance(r.residual_likelihood * r.residual_impact, cfg);
      if ((f.tolerance === "above") === within) return false;
    }
    return true;
  });
  const filtering = Object.values(f).some((v) => v !== null);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Workspace
      section="Risk Management / Register"
      subtitle="Every risk you can see, with inherent, approved residual and target scores"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks/register" canConfigure={user.permissions.has("risk.configure")} />

      <form
        method="get"
        action="/risks/register"
        className="bg-white rounded-2xl border border-gray-200 shadow-sm px-4 py-3 mb-3 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3 items-end"
      >
        <label className={`${labelCls} col-span-2`}>
          Search
          <input name="q" defaultValue={f.q ?? ""} placeholder="Title, code, scope, process" className={inputCls} />
        </label>
        <label className={labelCls}>
          Department
          <select name="department" defaultValue={f.department ?? ""} className={inputCls}>
            <option value="">All</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.label}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Owner
          <select name="owner" defaultValue={f.owner ?? ""} className={inputCls}>
            <option value="">All</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.label}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Category
          <select name="category" defaultValue={f.category ?? ""} className={inputCls}>
            <option value="">All</option>
            {RISK_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Status
          <select name="status" defaultValue={f.status ?? ""} className={inputCls}>
            <option value="">All</option>
            {Object.entries(RISK_STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Risk level
          <select name="level" defaultValue={f.level ?? ""} className={inputCls}>
            <option value="">All</option>
            {(Object.keys(BAND_LABEL) as RiskBand[]).map((b) => (
              <option key={b} value={b}>{BAND_LABEL[b]}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Tolerance
          <select name="tolerance" defaultValue={f.tolerance ?? ""} className={inputCls}>
            <option value="">All</option>
            <option value="above">Above tolerance</option>
            <option value="within">Within tolerance</option>
          </select>
        </label>
        <div className="col-span-2 md:col-span-4 lg:col-span-8 flex flex-wrap items-center gap-3">
          <button className="bg-brand-700 hover:bg-brand-800 text-white px-4 py-1.5 rounded-lg text-xs font-medium">Apply</button>
          {filtering && (
            <Link href="/risks/register" className="text-xs text-brand-700 hover:underline">Clear filters</Link>
          )}
          <span className="text-xs text-gray-500">
            Level uses the approved residual score, or the inherent score until one is approved.
          </span>
          {user.permissions.has("risk.edit") && (
            <Link href="/risks/register/new" className="ml-auto bg-brand-700 hover:bg-brand-800 text-white px-4 py-1.5 rounded-lg text-xs font-medium">
              + New risk
            </Link>
          )}
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium">Risk</th>
                <th className="text-left px-3 py-2.5 font-medium">Department / scope</th>
                <th className="text-left px-3 py-2.5 font-medium">Owner</th>
                <th className="text-left px-3 py-2.5 font-medium">Inherent</th>
                <th className="text-left px-3 py-2.5 font-medium">Approved residual</th>
                <th className="text-left px-3 py-2.5 font-medium">Target</th>
                <th className="text-left px-3 py-2.5 font-medium">Next review</th>
                <th className="text-left px-3 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {risks.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-gray-400">
                    {filtering ? "No risks match these filters." : "No risks recorded yet."}
                  </td>
                </tr>
              )}
              {risks.map((r) => (
                <tr key={r.id} className="border-t border-gray-100 hover:bg-gray-50 align-top">
                  <td className="px-4 py-2.5">
                    <Link href={`/risks/register/${r.id}`} className="text-brand-700 font-medium hover:underline">
                      {r.title}
                    </Link>
                    <div className="text-[11px] text-gray-500">{r.code} · {r.category}</div>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-gray-700">
                    {r.department_name ?? "—"}
                    {r.scope && <div className="text-gray-500 truncate max-w-[220px]">{r.scope}</div>}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-gray-700">{r.owner_name ?? "—"}</td>
                  <td className="px-3 py-2.5"><ScoreBadge likelihood={r.inherent_likelihood} impact={r.inherent_impact} cfg={cfg} /></td>
                  <td className="px-3 py-2.5"><ScoreBadge likelihood={r.residual_likelihood} impact={r.residual_impact} cfg={cfg} showTolerance /></td>
                  <td className="px-3 py-2.5"><ScoreBadge likelihood={r.target_likelihood} impact={r.target_impact} cfg={cfg} /></td>
                  <td className={`px-3 py-2.5 text-xs tabular-nums ${r.next_review_date && r.next_review_date < today && r.status !== "closed" ? "text-red-700 font-semibold" : "text-gray-700"}`}>
                    {fmtDate(r.next_review_date)}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-gray-700">
                    {RISK_STATUS_LABEL[r.status]}
                    {r.open_review_status === "pending" && <div className="text-amber-700">Reassessment awaiting approval</div>}
                    {(r.open_review_status === "draft" || r.open_review_status === "returned") && (
                      <div className="text-amber-700">Review requested</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[11px] text-gray-400 mt-2 px-1">
        {risks.length} risk{risks.length === 1 ? "" : "s"} shown. Tolerance: approved residual of {cfg.toleranceMax} or less.
      </p>
    </Workspace>
  );
}
