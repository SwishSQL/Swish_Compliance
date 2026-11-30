import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import EmptyState from "@/features/shell/EmptyState";
import {
  decideAssessmentAction,
  createIndicatorAction,
  createIncidentAction,
  createTreatmentAction,
  linkCapaAction,
  linkControlAction,
  linkSopAction,
  proposeAssessmentAction,
  raiseCapaAction,
  recordObservationAction,
  setRiskClosedAction,
  unlinkCapaAction,
  unlinkControlAction,
  unlinkSopAction,
  updateRiskAction,
} from "@/features/risks/actions";
import {
  getRisk,
  getRiskConfig,
  listAssessments,
  listControlOptions,
  listDepartmentOptions,
  listHistory,
  listIncidents,
  listIndicators,
  listLinkableCapas,
  listRiskCapas,
  listRiskControls,
  listRiskFiles,
  listRiskFindings,
  listRiskSops,
  listSopOptions,
  listTreatments,
  listUserOptions,
  ownsTreatmentOf,
} from "@/features/risks/repository";
import { flashFrom, riskViewer } from "@/features/risks/viewer";
import {
  ASSESSMENT_STATUS_LABEL,
  INDICATOR_FREQUENCIES,
  RISK_STATUS_LABEL,
  SOURCE_LABEL,
  TREATMENT_STATUS_LABEL,
  TREATMENT_TYPE_HELP,
  TREATMENT_TYPE_LABEL,
  addMonths,
  canDecideAssessment,
  canEditRisk,
  canViewRisk,
  isTreatmentOpen,
  withinTolerance,
  type TreatmentType,
} from "@/features/risks/rules";
import RiskContextFields from "@/features/risks/RiskContextFields";
import {
  Card,
  FileInput,
  Flash,
  RatingSelect,
  RiskNav,
  ScoreBadge,
  btnDanger,
  btnPrimary,
  btnSecondary,
  fmtDate,
  fmtDateTime,
  inputCls,
  labelCls,
} from "@/features/risks/ui";
import { CAPA_STATUS_LABEL, type CapaStatus } from "@/features/capa/types";
import { canAssignCapa } from "@/features/capa/workflow";

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "assessments", label: "Assessments" },
  { key: "controls", label: "Controls" },
  { key: "actions", label: "Actions" },
  { key: "signals", label: "Indicators & Incidents" },
  { key: "history", label: "History" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const HEALTH_TONE: Record<string, string> = {
  healthy: "text-emerald-700",
  at_risk: "text-amber-700",
  failing: "text-red-700",
};

export default async function RiskRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; ok?: string; error?: string }>;
}) {
  const user = await requireUser();
  const { id: idStr } = await params;
  const id = Number(idStr);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const sp = await searchParams;
  const tab: TabKey = (TABS.find((t) => t.key === sp.tab)?.key ?? "overview") as TabKey;

  const risk = await getRisk(id);
  if (!risk) notFound();
  const viewer = await riskViewer(user);
  const ownsTreatment = await ownsTreatmentOf(id, user.id);
  if (!canViewRisk(viewer, risk, { ownsTreatment })) notFound();
  const canEdit = canEditRisk(viewer, risk);
  const cfg = await getRiskConfig();
  const today = new Date().toISOString().slice(0, 10);

  const residualScore =
    risk.residual_likelihood !== null && risk.residual_impact !== null
      ? risk.residual_likelihood * risk.residual_impact
      : null;

  return (
    <Workspace
      section="Risk Management / Register"
      subtitle={`${risk.code ?? `Risk #${risk.id}`} · ${risk.title}`}
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks/register" canConfigure={user.permissions.has("risk.configure")} />
      <Flash {...flashFrom(sp)} />

      {/* Header */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 mb-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[11px] text-gray-500 mb-1">
              {risk.category} · {risk.department_name ?? "No department"} · Owner {risk.owner_name ?? "—"} ·{" "}
              {RISK_STATUS_LABEL[risk.status]}
            </div>
            <h2 className="text-lg font-bold text-gray-900">{risk.title}</h2>
          </div>
          <div className="grid grid-cols-3 gap-3 text-center">
            {[
              { label: "Inherent", l: risk.inherent_likelihood, i: risk.inherent_impact, tol: false },
              { label: "Approved residual", l: risk.residual_likelihood, i: risk.residual_impact, tol: true },
              { label: "Target", l: risk.target_likelihood, i: risk.target_impact, tol: false },
            ].map((s) => (
              <div key={s.label} className="rounded-xl border border-gray-200 px-3 py-2 min-w-[120px]">
                <div className="text-[10px] uppercase tracking-wider text-gray-500 mb-1">{s.label}</div>
                <ScoreBadge likelihood={s.l} impact={s.i} cfg={cfg} showTolerance={s.tol} />
              </div>
            ))}
          </div>
        </div>
        <nav aria-label="Risk sections" className="flex flex-wrap gap-1 mt-4 border-b border-gray-200 -mb-5 -mx-5 px-5">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={`/risks/register/${id}?tab=${t.key}`}
              aria-current={tab === t.key ? "page" : undefined}
              className={`px-3 py-2 text-xs font-semibold border-b-2 -mb-px ${
                tab === t.key ? "border-brand-700 text-brand-800" : "border-transparent text-gray-500 hover:text-gray-800"
              }`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </div>

      {tab === "overview" && (
        <OverviewTab
          risk={risk}
          cfg={cfg}
          canEdit={canEdit}
          residualScore={residualScore}
          today={today}
        />
      )}
      {tab === "assessments" && <AssessmentsTab risk={risk} cfg={cfg} canEdit={canEdit} viewer={viewer} />}
      {tab === "controls" && <ControlsTab riskId={id} canEdit={canEdit} canOpenLibrary={user.permissions.has("grc.view")} />}
      {tab === "actions" && <ActionsTab riskId={id} canEdit={canEdit} closed={risk.status === "closed"} today={today} viewer={viewer} canRaiseCapa={canAssignCapa({ id: viewer.id, permissions: viewer.permissions, departmentIds: viewer.departmentIds }, risk.department_id)} />}
      {tab === "signals" && <SignalsTab riskId={id} canEdit={canEdit} viewer={viewer} userId={user.id} departmentId={risk.department_id} />}
      {tab === "history" && <HistoryTab riskId={id} />}
    </Workspace>
  );
}

/* ─── Overview ───────────────────────────────────────────────────── */

async function OverviewTab({
  risk,
  cfg,
  canEdit,
  residualScore,
  today,
}: {
  risk: NonNullable<Awaited<ReturnType<typeof getRisk>>>;
  cfg: Awaited<ReturnType<typeof getRiskConfig>>;
  canEdit: boolean;
  residualScore: number | null;
  today: string;
}) {
  const [departments, users] = canEdit
    ? await Promise.all([listDepartmentOptions(), listUserOptions()])
    : [[], []];
  const tolerance =
    residualScore === null
      ? { tone: "bg-gray-50 border-gray-200 text-gray-700", text: "No residual score has been approved yet, so tolerance can't be judged." }
      : withinTolerance(residualScore, cfg)
        ? { tone: "bg-emerald-50 border-emerald-200 text-emerald-800", text: `Within tolerance: approved residual ${residualScore} is at or below ${cfg.toleranceMax}.` }
        : { tone: "bg-red-50 border-red-200 text-red-800", text: `Above tolerance: approved residual ${residualScore} exceeds ${cfg.toleranceMax}. Treatment or acceptance is needed.` };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-4">
      <Card title="Risk context">
        <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-sm">
          {[
            ["Department", risk.department_name ?? "—"],
            ["Risk owner", risk.owner_name ?? "—"],
            ["Scope", risk.scope ?? "—"],
            ["Business process", risk.business_process ?? "—"],
            ["Cause", risk.cause ?? "—"],
            ["Risk event", risk.event_description ?? "—"],
            ["Consequence", risk.consequence ?? "—"],
            ["Category", risk.category],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-[10px] uppercase tracking-wider text-gray-400">{k}</dt>
              <dd className="text-gray-900 whitespace-pre-wrap">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <div className="space-y-4">
        <div className={`rounded-2xl border p-4 text-sm ${tolerance.tone}`}>
          <div className="font-semibold mb-1">Tolerance status</div>
          {tolerance.text}
        </div>
        <Card title="Review">
          <dl className="text-sm space-y-2">
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Residual approved</dt>
              <dd>{fmtDateTime(risk.residual_approved_at)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Next review</dt>
              <dd className={risk.next_review_date && risk.next_review_date < today ? "text-red-700 font-semibold" : ""}>
                {fmtDate(risk.next_review_date)}
                {risk.next_review_date && risk.next_review_date < today ? " (overdue)" : ""}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Open review</dt>
              <dd>{risk.open_review_status ? ASSESSMENT_STATUS_LABEL[risk.open_review_status] : "None"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Open treatments</dt>
              <dd>{risk.open_treatments}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2 mt-4">
            <Link href={`/risks/register/${risk.id}?tab=assessments`} className={btnSecondary}>Assess / reassess</Link>
            <Link href={`/risks/register/${risk.id}?tab=actions`} className={btnSecondary}>New treatment</Link>
          </div>
        </Card>
      </div>

      {canEdit && (
        <details className="lg:col-span-2 bg-white rounded-2xl border border-gray-200 shadow-sm">
          <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-gray-800">Edit risk details</summary>
          <form action={updateRiskAction} className="px-5 pb-5 space-y-4">
            <input type="hidden" name="risk_id" value={risk.id} />
            <RiskContextFields cfg={cfg} departments={departments} users={users} value={risk} />
            <label className={`${labelCls} max-w-xs`}>
              Next review date
              <input type="date" name="next_review_date" defaultValue={risk.next_review_date ?? ""} className={inputCls} />
            </label>
            <p className="text-xs text-gray-500">
              Inherent and residual scores change only through an assessment (Assessments tab), so every change keeps its approval trail.
            </p>
            <button className={btnPrimary}>Save details</button>
          </form>
          <form action={setRiskClosedAction} className="px-5 pb-5 flex flex-wrap items-end gap-3 border-t border-gray-100 pt-4">
            <input type="hidden" name="risk_id" value={risk.id} />
            {risk.status === "closed" ? (
              <>
                <input type="hidden" name="close" value="0" />
                <button className={btnSecondary}>Reopen risk</button>
              </>
            ) : (
              <>
                <input type="hidden" name="close" value="1" />
                <label className={`${labelCls} flex-1 min-w-[240px]`}>
                  Reason for closing
                  <input name="reason" required className={inputCls} placeholder="e.g. activity discontinued" />
                </label>
                <button className={btnDanger}>Close risk</button>
              </>
            )}
          </form>
        </details>
      )}
    </div>
  );
}

/* ─── Assessments ────────────────────────────────────────────────── */

async function AssessmentsTab({
  risk,
  cfg,
  canEdit,
  viewer,
}: {
  risk: NonNullable<Awaited<ReturnType<typeof getRisk>>>;
  cfg: Awaited<ReturnType<typeof getRiskConfig>>;
  canEdit: boolean;
  viewer: Awaited<ReturnType<typeof riskViewer>>;
}) {
  const riskId = risk.id;
  const closed = risk.status === "closed";
  const [assessments, files] = await Promise.all([listAssessments(riskId), listRiskFiles(riskId)]);
  const open = assessments.find((a) => a.status === "draft" || a.status === "returned" || a.status === "pending");
  const defaultReview = addMonths(new Date().toISOString().slice(0, 10), cfg.reviewMonths);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.2fr] gap-4">
      <div className="space-y-4">
        {canEdit && !closed && open?.status !== "pending" && (
          <Card
            title={open ? "Complete the requested review" : "Assess / reassess risk"}
            eyebrow={open ? `Requested because: ${SOURCE_LABEL[open.source]}${open.source_ref ? ` — ${open.source_ref}` : ""}` : "Creates a new assessment; the approved score changes only after approval"}
          >
            {open?.status === "returned" && open.decision_note && (
              <div className="mb-3 text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2">
                Returned by {open.decided_by_name ?? "approver"}: {open.decision_note}
              </div>
            )}
            <form action={proposeAssessmentAction} encType="multipart/form-data" className="space-y-3">
              <input type="hidden" name="risk_id" value={riskId} />
              <div className="grid grid-cols-2 gap-3">
                <RatingSelect name="residual_likelihood" label="Residual likelihood" labels={cfg.likelihoodLabels} defaultValue={open?.likelihood} />
                <RatingSelect name="residual_impact" label="Residual impact" labels={cfg.impactLabels} defaultValue={open?.impact} />
              </div>
              <label className={labelCls}>
                Rationale
                <textarea name="rationale" required rows={3} defaultValue={open?.rationale ?? ""} className={inputCls} placeholder="What changed, and why this score" />
              </label>
              <label className={labelCls}>
                Supporting evidence
                <textarea name="evidence_note" rows={2} defaultValue={open?.evidence_note ?? ""} className={inputCls} placeholder="Verified treatments, closed CAPAs, audit results, indicator values" />
              </label>
              <FileInput />
              <div className="flex flex-wrap gap-2">
                <button name="submit" value="1" className={btnPrimary}>Submit for approval</button>
                <button name="submit" value="0" className={btnSecondary}>Save draft</button>
              </div>
            </form>
          </Card>
        )}
        {open?.status === "pending" && (
          <Card title="Awaiting approval" eyebrow={`Submitted by ${open.submitted_by_name ?? "—"} on ${fmtDateTime(open.submitted_at)}`}>
            <div className="text-sm mb-2">
              Proposed residual: <ScoreBadge likelihood={open.likelihood} impact={open.impact} cfg={cfg} showTolerance />
            </div>
            <p className="text-sm text-gray-800 whitespace-pre-wrap mb-2">{open.rationale}</p>
            {open.evidence_note && <p className="text-xs text-gray-600 whitespace-pre-wrap mb-2">Evidence: {open.evidence_note}</p>}
            {canDecideAssessment(viewer, open, risk) ? (
              <form action={decideAssessmentAction} className="space-y-3 border-t border-gray-100 pt-3">
                <input type="hidden" name="assessment_id" value={open.id} />
                <label className={labelCls}>
                  Decision note (required to return)
                  <textarea name="decision_note" rows={2} className={inputCls} />
                </label>
                <label className={`${labelCls} max-w-xs`}>
                  Next review date
                  <input type="date" name="next_review_date" defaultValue={defaultReview} className={inputCls} />
                </label>
                <div className="flex gap-2">
                  <button name="decision" value="approve" className={btnPrimary}>Approve assessment</button>
                  <button name="decision" value="return" className={btnSecondary}>Return to owner</button>
                </div>
              </form>
            ) : (
              <p className="text-xs text-gray-500">
                {viewer.permissions.has("risk.approve")
                  ? "You submitted this assessment, so another approver must decide it."
                  : "A risk approver (IBE Manager or CEO by default) decides it."}
              </p>
            )}
          </Card>
        )}
      </div>

      <Card title="Assessment history" eyebrow="Newest first — approved assessments are never changed">
        {assessments.length === 0 ? (
          <EmptyState icon="◇" text="No assessments yet." />
        ) : (
          <ol className="space-y-3">
            {assessments.map((a) => {
              const aFiles = files.filter((f) => f.entity_type === "assessment" && f.entity_id === a.id);
              return (
                <li key={a.id} className="rounded-xl border border-gray-200 p-3">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <span className="text-xs font-semibold text-gray-800">#{a.id} · {a.kind === "initial" ? "Initial assessment" : "Reassessment"}</span>
                    <span className={`text-[11px] px-1.5 py-0.5 rounded border ${
                      a.status === "approved" ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : a.status === "pending" ? "bg-amber-50 text-amber-800 border-amber-200"
                        : a.status === "returned" ? "bg-red-50 text-red-700 border-red-200"
                        : "bg-gray-100 text-gray-600 border-gray-200"}`}>
                      {ASSESSMENT_STATUS_LABEL[a.status]}
                    </span>
                    <ScoreBadge likelihood={a.likelihood} impact={a.impact} cfg={cfg} empty="Not scored yet" />
                    <span className="text-[11px] text-gray-500 ml-auto">{SOURCE_LABEL[a.source]}</span>
                  </div>
                  {a.source_ref && (
                    <div className="text-[11px] text-gray-500 mb-1">
                      Trigger: {a.source_href ? <Link href={a.source_href} className="text-brand-700 hover:underline">{a.source_ref}</Link> : a.source_ref}
                    </div>
                  )}
                  {a.rationale && <p className="text-sm text-gray-800 whitespace-pre-wrap">{a.rationale}</p>}
                  {a.evidence_note && <p className="text-xs text-gray-600 whitespace-pre-wrap mt-1">Evidence: {a.evidence_note}</p>}
                  {aFiles.length > 0 && (
                    <ul className="mt-1 flex flex-wrap gap-2">
                      {aFiles.map((f) => (
                        <li key={f.id}>
                          <a href={`/risks/files/${f.id}`} className="text-xs text-brand-700 hover:underline">📎 {f.file_name}</a>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="text-[11px] text-gray-500 mt-2">
                    {a.submitted_at ? `Submitted by ${a.submitted_by_name ?? "—"} on ${fmtDateTime(a.submitted_at)}` : `Opened ${fmtDateTime(a.created_at)}${a.created_by_name ? ` by ${a.created_by_name}` : ""}`}
                    {a.decided_at && ` · ${a.status === "approved" ? "Approved" : "Returned"} by ${a.decided_by_name ?? "—"} on ${fmtDateTime(a.decided_at)}`}
                  </div>
                  {a.decision_note && <div className="text-xs text-gray-700 mt-1">Decision note: {a.decision_note}</div>}
                </li>
              );
            })}
          </ol>
        )}
      </Card>
    </div>
  );
}

/* ─── Controls ───────────────────────────────────────────────────── */

async function ControlsTab({ riskId, canEdit, canOpenLibrary }: { riskId: number; canEdit: boolean; canOpenLibrary: boolean }) {
  const [controls, sops, controlOptions, sopOptions] = await Promise.all([
    listRiskControls(riskId),
    listRiskSops(riskId),
    canEdit ? listControlOptions() : Promise.resolve([]),
    canEdit ? listSopOptions() : Promise.resolve([]),
  ]);
  const linked = new Set(controls.map((c) => c.control_id));

  return (
    <div className="space-y-4">
      <Card title="Linked controls" eyebrow="A risk can rely on controls from several SOPs, and a control can support several risks">
        {controls.length === 0 ? (
          <EmptyState icon="🛡️" text="No controls linked yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">Control</th>
                  <th className="text-left px-3 py-2 font-medium">Parent SOPs</th>
                  <th className="text-left px-3 py-2 font-medium">Health</th>
                  <th className="text-left px-3 py-2 font-medium">Latest audit result</th>
                  <th className="text-left px-3 py-2 font-medium">Evidence</th>
                  {canEdit && <th className="px-3 py-2" />}
                </tr>
              </thead>
              <tbody>
                {controls.map((c) => (
                  <tr key={c.control_id} className="border-t border-gray-100 align-top">
                    <td className="px-3 py-2">
                      {canOpenLibrary ? (
                        <Link href={`/controls/${c.control_id}`} className="text-brand-700 font-medium hover:underline">
                          {c.code ? `${c.code} · ` : ""}{c.name}
                        </Link>
                      ) : (
                        <span className="font-medium">{c.code ? `${c.code} · ` : ""}{c.name}</span>
                      )}
                      {c.note && <div className="text-[11px] text-gray-500">{c.note}</div>}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {c.sops.length === 0 ? "—" : c.sops.map((s, i) => (
                        <span key={s.id}>
                          <Link href={`/sops/${s.id}`} className="text-brand-700 hover:underline">{s.title}</Link>
                          {i < c.sops.length - 1 ? ", " : ""}
                        </span>
                      ))}
                    </td>
                    <td className={`px-3 py-2 text-xs font-medium capitalize ${HEALTH_TONE[c.health_status] ?? "text-gray-600"}`}>
                      {c.health_status.replace("_", " ")}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {c.last_audit_id ? (
                        <Link href={`/audits/${c.last_audit_id}#control-${c.control_id}`} className="text-brand-700 hover:underline">
                          Audit #{c.last_audit_id} · {fmtDate(c.last_audit_date)}
                        </Link>
                      ) : (
                        <span className="text-gray-400">Not audited</span>
                      )}
                      {c.last_audit_id && (
                        <div className={c.last_audit_failed ? "text-red-700" : "text-emerald-700"}>
                          {c.last_audit_failed ?? 0} of {c.last_audit_questions ?? 0} question(s) failed
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {c.last_audit_id ? (
                        <Link href={`/audits/${c.last_audit_id}#workbook`} className="text-brand-700 hover:underline">
                          📊 {c.last_audit_files ?? 0} file(s)
                        </Link>
                      ) : "—"}
                    </td>
                    {canEdit && (
                      <td className="px-3 py-2 text-right">
                        <form action={unlinkControlAction}>
                          <input type="hidden" name="risk_id" value={riskId} />
                          <input type="hidden" name="control_id" value={c.control_id} />
                          <button className="text-xs text-red-700 hover:underline">Unlink</button>
                        </form>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canEdit && (
          <form action={linkControlAction} className="mt-4 flex flex-wrap items-end gap-3 border-t border-gray-100 pt-4">
            <input type="hidden" name="risk_id" value={riskId} />
            <label className={`${labelCls} flex-1 min-w-[260px]`}>
              Link a control
              <select name="control_id" required defaultValue="" className={inputCls}>
                <option value="" disabled>Choose a control…</option>
                {controlOptions.filter((o) => !linked.has(o.id)).map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className={`${labelCls} flex-1 min-w-[200px]`}>
              How it addresses the risk (optional)
              <input name="note" maxLength={500} className={inputCls} />
            </label>
            <button className={btnPrimary}>Link control</button>
          </form>
        )}
      </Card>

      <Card title="SOPs" eyebrow="Direct links, and SOPs inherited through the linked controls">
        {sops.length === 0 ? (
          <EmptyState icon="📋" text="No SOPs linked directly or through controls." />
        ) : (
          <ul className="divide-y divide-gray-100">
            {sops.map((s) => (
              <li key={s.id} className="py-2 flex flex-wrap items-center gap-2 text-sm">
                <Link href={`/sops/${s.id}`} className="text-brand-700 hover:underline font-medium">
                  {s.code ? `${s.code} · ` : ""}{s.title}
                </Link>
                {s.direct && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded border bg-brand-50 text-brand-800 border-brand-200">Direct link</span>
                )}
                {s.via_controls && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded border bg-gray-100 text-gray-600 border-gray-200">
                    Inherited via {s.via_controls}
                  </span>
                )}
                {canEdit && s.direct && (
                  <form action={unlinkSopAction} className="ml-auto">
                    <input type="hidden" name="risk_id" value={riskId} />
                    <input type="hidden" name="sop_id" value={s.id} />
                    <button className="text-xs text-red-700 hover:underline">Remove direct link</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form action={linkSopAction} className="mt-4 flex flex-wrap items-end gap-3 border-t border-gray-100 pt-4">
            <input type="hidden" name="risk_id" value={riskId} />
            <label className={`${labelCls} flex-1 min-w-[260px]`}>
              Link an SOP directly
              <select name="sop_id" required defaultValue="" className={inputCls}>
                <option value="" disabled>Choose an SOP…</option>
                {sopOptions.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
            </label>
            <button className={btnPrimary}>Link SOP</button>
          </form>
        )}
      </Card>
    </div>
  );
}

/* ─── Actions: treatments + CAPAs ────────────────────────────────── */

async function ActionsTab({
  riskId,
  canEdit,
  closed,
  today,
  viewer,
  canRaiseCapa,
}: {
  riskId: number;
  canEdit: boolean;
  closed: boolean;
  today: string;
  viewer: Awaited<ReturnType<typeof riskViewer>>;
  canRaiseCapa: boolean;
}) {
  const [treatments, capas, findings, users, linkable] = await Promise.all([
    listTreatments(riskId),
    listRiskCapas(riskId),
    listRiskFindings(riskId),
    canEdit ? listUserOptions() : Promise.resolve([]),
    canEdit ? listLinkableCapas(riskId, viewer) : Promise.resolve([]),
  ]);
  const linkedCapa = new Set(capas.map((c) => c.capa_id));

  return (
    <div className="space-y-4">
      <Card title="Risk treatments">
        {treatments.length === 0 ? (
          <EmptyState icon="🧭" text="No treatments yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">Treatment</th>
                  <th className="text-left px-3 py-2 font-medium">Type</th>
                  <th className="text-left px-3 py-2 font-medium">Owner</th>
                  <th className="text-left px-3 py-2 font-medium">Due</th>
                  <th className="text-left px-3 py-2 font-medium">Status</th>
                  <th className="text-left px-3 py-2 font-medium">Verification</th>
                </tr>
              </thead>
              <tbody>
                {treatments.map((t) => (
                  <tr key={t.id} className="border-t border-gray-100 align-top">
                    <td className="px-3 py-2">
                      <Link href={`/risks/treatments/${t.id}`} className="text-brand-700 font-medium hover:underline">
                        {t.code ? `${t.code} · ` : ""}{t.title}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-xs">{TREATMENT_TYPE_LABEL[t.treatment_type]}</td>
                    <td className="px-3 py-2 text-xs">{t.owner_name ?? "—"}</td>
                    <td className={`px-3 py-2 text-xs tabular-nums ${t.due_date && t.due_date < today && isTreatmentOpen(t.status) ? "text-red-700 font-semibold" : ""}`}>
                      {fmtDate(t.due_date)}
                    </td>
                    <td className="px-3 py-2 text-xs">{TREATMENT_STATUS_LABEL[t.status]}</td>
                    <td className="px-3 py-2 text-xs text-gray-700">
                      {t.verified_at ? `Verified by ${t.verified_by_name ?? "—"} ${fmtDate(t.verified_at)}` : t.verification_note ? `Returned: ${t.verification_note}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canEdit && !closed && (
          <details className="mt-4 border-t border-gray-100 pt-4">
            <summary className="cursor-pointer text-sm font-semibold text-brand-700">+ New treatment</summary>
            <form action={createTreatmentAction} className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
              <input type="hidden" name="risk_id" value={riskId} />
              <label className={`${labelCls} md:col-span-2`}>
                Title
                <input name="title" required minLength={3} className={inputCls} />
              </label>
              <fieldset className="md:col-span-2">
                <legend className={labelCls}>Treatment type</legend>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mt-1">
                  {(Object.keys(TREATMENT_TYPE_LABEL) as TreatmentType[]).map((k, i) => (
                    <label key={k} className="flex gap-2 rounded-lg border border-gray-200 p-2 text-xs cursor-pointer has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
                      <input type="radio" name="treatment_type" value={k} defaultChecked={i === 0} required />
                      <span><b className="text-gray-900">{TREATMENT_TYPE_LABEL[k]}</b><br /><span className="text-gray-600">{TREATMENT_TYPE_HELP[k]}</span></span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className={labelCls}>
                Owner (required except for acceptance)
                <select name="owner_id" defaultValue="" className={inputCls}>
                  <option value="">—</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>{u.label}</option>
                  ))}
                </select>
              </label>
              <label className={labelCls}>
                Deadline (required except for acceptance)
                <input type="date" name="due_date" className={inputCls} />
              </label>
              <label className={labelCls}>
                Expected outcome
                <textarea name="expected_outcome" required rows={2} className={inputCls} placeholder="e.g. residual risk reduced to 8 or below" />
              </label>
              <label className={labelCls}>
                Evidence required to verify
                <textarea name="evidence_required" rows={2} className={inputCls} />
              </label>
              <label className={labelCls}>
                Plan
                <textarea name="plan_detail" rows={2} className={inputCls} />
              </label>
              <label className={labelCls}>
                Transferred to (transfer only)
                <input name="transfer_party" className={inputCls} placeholder="Insurer, supplier, contract" />
              </label>
              <div className="md:col-span-2">
                <button className={btnPrimary}>Propose treatment</button>
                <span className="text-xs text-gray-500 ml-3">A risk approver records the decision before work starts.</span>
              </div>
            </form>
          </details>
        )}
      </Card>

      <Card title="Linked CAPAs" eyebrow="Status is read live from the CAPA workflow — the same status shows on the CAPA page and Roadmap">
        {capas.length === 0 ? (
          <EmptyState icon="⚠️" text="No CAPAs linked." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">CAPA</th>
                  <th className="text-left px-3 py-2 font-medium">Source</th>
                  <th className="text-left px-3 py-2 font-medium">Owner</th>
                  <th className="text-left px-3 py-2 font-medium">Due</th>
                  <th className="text-left px-3 py-2 font-medium">Status</th>
                  <th className="text-left px-3 py-2 font-medium">Treatment</th>
                  {canEdit && <th className="px-3 py-2" />}
                </tr>
              </thead>
              <tbody>
                {capas.map((c) => (
                  <tr key={c.capa_id} className="border-t border-gray-100">
                    <td className="px-3 py-2">
                      <Link href={`/capa/${c.capa_id}`} className="text-brand-700 font-medium hover:underline">
                        {c.code ? `${c.code} · ` : ""}{c.title}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {c.source_audit_id ? <Link href={`/audits/${c.source_audit_id}`} className="hover:underline">Audit #{c.source_audit_id}</Link> : "Raised directly"}
                    </td>
                    <td className="px-3 py-2 text-xs">{c.assignee_name ?? <span className="text-amber-700">Unassigned</span>}</td>
                    <td className={`px-3 py-2 text-xs ${c.due_date && c.due_date < today && c.status !== "closed" ? "text-red-700 font-semibold" : ""}`}>{fmtDate(c.due_date)}</td>
                    <td className="px-3 py-2 text-xs">{CAPA_STATUS_LABEL[c.status as CapaStatus] ?? c.status}</td>
                    <td className="px-3 py-2 text-xs">
                      {c.treatment_id ? <Link href={`/risks/treatments/${c.treatment_id}`} className="hover:underline">{c.treatment_code}</Link> : "—"}
                    </td>
                    {canEdit && (
                      <td className="px-3 py-2 text-right">
                        <form action={unlinkCapaAction}>
                          <input type="hidden" name="risk_id" value={riskId} />
                          <input type="hidden" name="capa_id" value={c.capa_id} />
                          <button className="text-xs text-red-700 hover:underline">Unlink</button>
                        </form>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {canEdit && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4 border-t border-gray-100 pt-4">
            <form action={linkCapaAction} className="space-y-2">
              <input type="hidden" name="risk_id" value={riskId} />
              <div className="text-xs font-semibold text-gray-700">Link an existing CAPA</div>
              <select name="capa_id" required defaultValue="" className={inputCls}>
                <option value="" disabled>Choose a CAPA (related ones first)…</option>
                {linkable.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
              <select name="treatment_id" defaultValue="" className={inputCls}>
                <option value="">Not tied to a treatment</option>
                {treatments.map((t) => (
                  <option key={t.id} value={t.id}>{t.code} · {t.title}</option>
                ))}
              </select>
              <button className={btnSecondary}>Link CAPA</button>
            </form>
            {canRaiseCapa ? (
            <form action={raiseCapaAction} className="space-y-2">
              <input type="hidden" name="risk_id" value={riskId} />
              <div className="text-xs font-semibold text-gray-700">Raise a new CAPA (normal CAPA workflow)</div>
              <input name="title" required placeholder="What must be corrected" className={inputCls} />
              <div className="grid grid-cols-3 gap-2">
                <select name="severity" defaultValue="medium" className={inputCls}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
                <input type="date" name="due_date" className={inputCls} />
                <select name="assigned_to" defaultValue="" className={inputCls}>
                  <option value="">Unassigned</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>{u.label}</option>
                  ))}
                </select>
              </div>
              <select name="treatment_id" defaultValue="" className={inputCls}>
                <option value="">Not tied to a treatment</option>
                {treatments.map((t) => (
                  <option key={t.id} value={t.id}>{t.code} · {t.title}</option>
                ))}
              </select>
              <button className={btnPrimary}>Raise CAPA</button>
            </form>
            ) : (
              <p className="text-xs text-gray-500 self-center">
                New CAPAs for this department are raised by Compliance, the IBE Manager or the department&apos;s manager.
                Link an existing CAPA, or ask one of them.
              </p>
            )}
          </div>
        )}
      </Card>

      <Card title="Audit findings on the linked controls" eyebrow="Failed questions — trace each to its CAPA">
        {findings.length === 0 ? (
          <EmptyState icon="✓" text="No failed questions on the linked controls." />
        ) : (
          <ul className="divide-y divide-gray-100">
            {findings.map((f) => (
              <li key={`${f.audit_id}-${f.item_id}-${f.control_id}`} className="py-2.5 text-sm flex flex-wrap items-start gap-x-3 gap-y-1">
                <div className="flex-1 min-w-[260px]">
                  <div className="text-gray-900">{f.question}</div>
                  <div className="text-[11px] text-gray-500">
                    <Link href={`/audits/${f.audit_id}#control-${f.control_id}`} className="hover:underline">Audit #{f.audit_id}</Link>
                    {" · "}{f.audit_date}{" · "}{f.control_label}
                    {" · "}<Link href={`/audits/${f.audit_id}#workbook`} className="hover:underline">workbook</Link>
                  </div>
                </div>
                {f.capa_id ? (
                  <span className="flex items-center gap-2 text-xs">
                    <Link href={`/capa/${f.capa_id}`} className="text-brand-700 hover:underline">
                      {f.capa_code ?? `CAPA #${f.capa_id}`} · {CAPA_STATUS_LABEL[f.capa_status as CapaStatus] ?? f.capa_status}
                    </Link>
                    {canEdit && !linkedCapa.has(f.capa_id) && (
                      <form action={linkCapaAction}>
                        <input type="hidden" name="risk_id" value={riskId} />
                        <input type="hidden" name="capa_id" value={f.capa_id} />
                        <button className="text-xs text-brand-700 underline">Link to this risk</button>
                      </form>
                    )}
                    {linkedCapa.has(f.capa_id) && <span className="text-[10px] text-emerald-700">linked</span>}
                  </span>
                ) : canEdit && canRaiseCapa ? (
                  <form action={raiseCapaAction} className="flex items-center gap-2">
                    <input type="hidden" name="risk_id" value={riskId} />
                    <input type="hidden" name="source_audit_id" value={f.audit_id} />
                    <input type="hidden" name="source_item_id" value={f.item_id} />
                    <input type="hidden" name="title" value={`Audit #${f.audit_id} finding: ${f.question.slice(0, 200)}`} />
                    <input type="hidden" name="severity" value="medium" />
                    <button className="text-xs text-brand-700 underline">Raise CAPA from this finding</button>
                  </form>
                ) : (
                  <span className="text-xs text-amber-700">No CAPA yet</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/* ─── Indicators & incidents ─────────────────────────────────────── */

async function SignalsTab({
  riskId,
  canEdit,
  viewer,
  userId,
  departmentId,
}: {
  riskId: number;
  canEdit: boolean;
  viewer: Awaited<ReturnType<typeof riskViewer>>;
  userId: number;
  departmentId: number | null;
}) {
  const [indicators, incidents, users, controls, departments] = await Promise.all([
    listIndicators(viewer, riskId),
    listIncidents(viewer, riskId),
    canEdit ? listUserOptions() : Promise.resolve([]),
    canEdit ? listRiskControls(riskId) : Promise.resolve([]),
    canEdit ? listDepartmentOptions() : Promise.resolve([]),
  ]);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <Card title="Indicators" eyebrow="KRIs measure exposure; KCIs measure how a control performs">
        {indicators.length === 0 ? (
          <EmptyState icon="⌁" text="No indicators defined for this risk." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">Indicator</th>
                  <th className="text-left px-3 py-2 font-medium">Owner · frequency</th>
                  <th className="text-left px-3 py-2 font-medium">Threshold</th>
                  <th className="text-left px-3 py-2 font-medium">Latest</th>
                  <th className="text-left px-3 py-2 font-medium">Record a value</th>
                </tr>
              </thead>
              <tbody>
                {indicators.map((i) => (
                  <tr key={i.id} className="border-t border-gray-100 align-top">
                    <td className="px-3 py-2">
                      <div className="font-medium text-gray-900">{i.code} · {i.name}</div>
                      <div className="text-[11px] text-gray-500">{i.indicator_type}{i.control_name ? ` · control ${i.control_name}` : ""}</div>
                      {i.definition && <div className="text-[11px] text-gray-600 mt-0.5">{i.definition}</div>}
                    </td>
                    <td className="px-3 py-2 text-xs">{i.owner_name ?? "—"} · {i.frequency}</td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap">Breach if {i.direction} {i.threshold}{i.unit ?? ""}</td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap">
                      {i.last_value === null ? (
                        <span className="text-gray-400">No values yet</span>
                      ) : (
                        <>
                          <span className={`font-semibold ${i.last_breach ? "text-red-700" : "text-emerald-700"}`}>
                            {i.last_value}{i.unit ?? ""} {i.last_breach ? "· breach" : "· within"}
                          </span>
                          <div className="text-gray-500">{i.last_observed_on} · {i.observations} value(s)</div>
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {(canEdit || i.owner_id === userId) && (
                        <form action={recordObservationAction} encType="multipart/form-data" className="flex flex-wrap items-end gap-1.5">
                          <input type="hidden" name="indicator_id" value={i.id} />
                          <input name="value" required inputMode="decimal" placeholder="Value" className="w-20 px-2 py-1 border border-gray-300 rounded text-xs" />
                          <input type="date" name="observed_on" defaultValue={today} max={today} className="px-2 py-1 border border-gray-300 rounded text-xs" />
                          <input name="note" placeholder="Note" className="w-28 px-2 py-1 border border-gray-300 rounded text-xs" />
                          <input type="file" name="files" multiple className="w-40 text-[10px]" />
                          <button className="bg-brand-700 text-white px-2.5 py-1 rounded text-xs">Record</button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canEdit && (
          <details className="mt-4 border-t border-gray-100 pt-4">
            <summary className="cursor-pointer text-sm font-semibold text-brand-700">+ New indicator</summary>
            <form action={createIndicatorAction} className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
              <input type="hidden" name="risk_id" value={riskId} />
              <label className={labelCls}>
                Type
                <select name="indicator_type" required className={inputCls}>
                  <option value="KRI">KRI — risk exposure</option>
                  <option value="KCI">KCI — control performance</option>
                </select>
              </label>
              <label className={`${labelCls} md:col-span-2`}>
                Name
                <input name="name" required className={inputCls} />
              </label>
              <label className={`${labelCls} md:col-span-3`}>
                Measurement definition
                <textarea name="definition" required rows={2} className={inputCls} placeholder="What is counted, from which source, and how" />
              </label>
              <label className={labelCls}>
                Owner
                <select name="owner_id" defaultValue="" className={inputCls}>
                  <option value="">—</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>{u.label}</option>
                  ))}
                </select>
              </label>
              <label className={labelCls}>
                Frequency
                <select name="frequency" required className={inputCls}>
                  {INDICATOR_FREQUENCIES.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
              <label className={labelCls}>
                Unit
                <input name="unit" maxLength={30} placeholder="%, count, SAR…" className={inputCls} />
              </label>
              <label className={labelCls}>
                Breach when the value is
                <select name="direction" required className={inputCls}>
                  <option value="above">above the threshold</option>
                  <option value="below">below the threshold</option>
                </select>
              </label>
              <label className={labelCls}>
                Threshold
                <input name="threshold" required inputMode="decimal" className={inputCls} />
              </label>
              <label className={labelCls}>
                Control measured (KCI)
                <select name="control_id" defaultValue="" className={inputCls}>
                  <option value="">—</option>
                  {controls.map((c) => (
                    <option key={c.control_id} value={c.control_id}>{c.code ? `${c.code} · ` : ""}{c.name}</option>
                  ))}
                </select>
              </label>
              <div className="md:col-span-3"><button className={btnPrimary}>Add indicator</button></div>
            </form>
          </details>
        )}
      </Card>

      <Card title="Incidents linked to this risk">
        {incidents.length === 0 ? (
          <EmptyState icon="⚡" text="No incidents recorded." />
        ) : (
          <ul className="divide-y divide-gray-100">
            {incidents.map((i) => (
              <li key={i.id} className="py-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/risks/indicators?tab=incidents#incident-${i.id}`} className="font-medium text-brand-700 hover:underline">
                    {i.code} · {i.title}
                  </Link>
                  <span className="text-[11px] text-gray-500">{i.occurred_on} · {i.severity} · {i.status.replace("_", " ")}</span>
                  {i.capa_id && (
                    <Link href={`/capa/${i.capa_id}`} className="text-[11px] text-brand-700 hover:underline">
                      Follow-up {i.capa_code ?? `CAPA #${i.capa_id}`} · {CAPA_STATUS_LABEL[i.capa_status as CapaStatus] ?? i.capa_status}
                    </Link>
                  )}
                </div>
                {i.impact && <div className="text-xs text-gray-700 mt-0.5">Impact: {i.impact}</div>}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <details className="mt-4 border-t border-gray-100 pt-4">
            <summary className="cursor-pointer text-sm font-semibold text-brand-700">+ Record an incident</summary>
            <form action={createIncidentAction} encType="multipart/form-data" className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
              <input type="hidden" name="from_risk_id" value={riskId} />
              <input type="hidden" name="risk_ids" value={riskId} />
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
                <select name="department_id" defaultValue={departmentId ?? ""} className={inputCls}>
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
                Impact
                <textarea name="impact" required rows={2} className={inputCls} />
              </label>
              <label className={`${labelCls} md:col-span-3`}>
                What happened
                <textarea name="description" rows={2} className={inputCls} />
              </label>
              <div className="md:col-span-3 flex flex-wrap items-center gap-3">
                <button className={btnPrimary}>Record incident</button>
                <Link href="/risks/indicators?tab=incidents" className="text-xs text-brand-700 hover:underline">
                  Link to several risks from Indicators & Incidents →
                </Link>
              </div>
            </form>
          </details>
        )}
      </Card>
    </div>
  );
}

/* ─── History ────────────────────────────────────────────────────── */

async function HistoryTab({ riskId }: { riskId: number }) {
  const history = await listHistory(riskId);
  return (
    <Card title="History" eyebrow="Every change to details, links, assessments, approvals and actions — newest first">
      {history.length === 0 ? (
        <EmptyState icon="🕘" text="No history yet." />
      ) : (
        <ol className="relative border-l border-gray-200 ml-2 space-y-3">
          {history.map((h) => (
            <li key={h.id} className="ml-4">
              <span className="absolute -left-1.5 mt-1.5 w-3 h-3 rounded-full bg-brand-600 border-2 border-white" />
              <div className="text-[11px] text-gray-500">
                {fmtDateTime(h.created_at)} · {h.user_name ?? "System"} · <span className="font-mono">{h.action}</span>
              </div>
              <div className="text-sm text-gray-900">{h.summary}</div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
