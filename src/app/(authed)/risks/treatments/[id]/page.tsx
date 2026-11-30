import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { treatmentTransitionAction, updateTreatmentAction } from "@/features/risks/actions";
import { getRisk, getTreatment, listRiskCapas, listRiskFiles, listUserOptions, ownsTreatmentOf } from "@/features/risks/repository";
import { flashFrom, riskViewer } from "@/features/risks/viewer";
import {
  TREATMENT_STATUS_LABEL,
  TREATMENT_TYPE_HELP,
  TREATMENT_TYPE_LABEL,
  canResubmitTreatment,
  canTakeTreatmentAction,
  canViewRisk,
  type TreatmentAction,
} from "@/features/risks/rules";
import { Card, FileInput, Flash, RiskNav, btnPrimary, btnSecondary, fmtDate, fmtDateTime, inputCls, labelCls } from "@/features/risks/ui";
import { CAPA_STATUS_LABEL, type CapaStatus } from "@/features/capa/types";

const STEPS: { action: TreatmentAction; label: string; primary: boolean; noteLabel: string; noteRequired: boolean; files: boolean }[] = [
  { action: "approve", label: "Approve decision", primary: true, noteLabel: "Decision note (required for an acceptance)", noteRequired: false, files: false },
  { action: "return", label: "Return for changes", primary: false, noteLabel: "What needs to change", noteRequired: true, files: false },
  { action: "start", label: "Start work", primary: true, noteLabel: "Note (optional)", noteRequired: false, files: false },
  { action: "submit", label: "Submit for verification", primary: true, noteLabel: "What was done", noteRequired: true, files: true },
  { action: "verify", label: "Verify and close", primary: true, noteLabel: "Verification result", noteRequired: true, files: true },
  { action: "reject_verification", label: "Return — not effective yet", primary: false, noteLabel: "Why it is not verified", noteRequired: true, files: false },
  { action: "cancel", label: "Cancel treatment", primary: false, noteLabel: "Reason", noteRequired: true, files: false },
];

export default async function TreatmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const user = await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const t = await getTreatment(id);
  if (!t) notFound();
  const risk = await getRisk(t.risk_id);
  if (!risk) notFound();
  const viewer = await riskViewer(user);
  if (!canViewRisk(viewer, risk, { ownsTreatment: await ownsTreatmentOf(risk.id, user.id) })) notFound();

  const [files, capas] = await Promise.all([listRiskFiles(risk.id), listRiskCapas(risk.id)]);
  const myFiles = files.filter((f) => f.entity_type === "treatment" && f.entity_id === id);
  const myCapas = capas.filter((c) => c.treatment_id === id);
  const available = STEPS.filter((s) => canTakeTreatmentAction(viewer, risk, t, s.action));
  const resubmit = canResubmitTreatment(viewer, risk, t);
  const users = resubmit ? await listUserOptions() : [];
  const today = new Date().toISOString().slice(0, 10);
  const overdue = t.due_date !== null && t.due_date < today && ["approved", "in_progress", "proposed", "returned"].includes(t.status);

  return (
    <Workspace
      section="Risk Management / Treatment"
      subtitle={`${t.code ?? `Treatment #${t.id}`} · ${t.title}`}
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RiskNav current="/risks/register" canConfigure={user.permissions.has("risk.configure")} />
      <Flash {...flashFrom(await searchParams)} />

      <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-4">
        <Card
          title="Treatment plan"
          eyebrow={`${TREATMENT_TYPE_LABEL[t.treatment_type]} — ${TREATMENT_TYPE_HELP[t.treatment_type]}`}
          right={
            <Link href={`/risks/register/${risk.id}?tab=actions`} className="text-xs text-brand-700 hover:underline">
              ← {risk.code} · {risk.title}
            </Link>
          }
        >
          <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-sm">
            {[
              ["Status", TREATMENT_STATUS_LABEL[t.status]],
              ["Owner", t.owner_name ?? "—"],
              ["Department", t.department_name ?? "—"],
              ["Deadline", `${fmtDate(t.due_date)}${overdue ? " (overdue)" : ""}`],
              ["Expected outcome", t.expected_outcome ?? "—"],
              ["Evidence required", t.evidence_required ?? "—"],
              ["Plan", t.plan_detail ?? "—"],
              ...(t.treatment_type === "transfer" ? [["Transferred to", t.transfer_party ?? "—"]] : []),
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[10px] uppercase tracking-wider text-gray-400">{k}</dt>
                <dd className={`whitespace-pre-wrap ${k === "Deadline" && overdue ? "text-red-700 font-semibold" : "text-gray-900"}`}>{v}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card title="Decision, progress and verification">
          <ol className="space-y-3 text-sm">
            <li>
              <div className="text-[10px] uppercase tracking-wider text-gray-400">Decision</div>
              {t.decided_at ? (
                <div>
                  {t.status === "returned" ? "Returned" : "Approved"} by {t.decided_by_name ?? "—"} on {fmtDateTime(t.decided_at)}
                  {t.decision_note && <div className="text-gray-700 whitespace-pre-wrap">“{t.decision_note}”</div>}
                </div>
              ) : (
                <div className="text-gray-500">Awaiting a risk approver.</div>
              )}
            </li>
            <li>
              <div className="text-[10px] uppercase tracking-wider text-gray-400">Work done</div>
              {t.submitted_at ? (
                <div>
                  Submitted {fmtDateTime(t.submitted_at)}
                  {t.progress_note && <div className="text-gray-700 whitespace-pre-wrap">{t.progress_note}</div>}
                </div>
              ) : (
                <div className="text-gray-500">{t.treatment_type === "accept" ? "No work for an acceptance." : "Not submitted yet."}</div>
              )}
            </li>
            <li>
              <div className="text-[10px] uppercase tracking-wider text-gray-400">Verification</div>
              {t.verified_at ? (
                <div>
                  Verified by {t.verified_by_name ?? "—"} on {fmtDateTime(t.verified_at)}
                  {t.verification_note && <div className="text-gray-700 whitespace-pre-wrap">{t.verification_note}</div>}
                </div>
              ) : t.verification_note ? (
                <div className="text-amber-800">Last returned: {t.verification_note}</div>
              ) : (
                <div className="text-gray-500">Not verified.</div>
              )}
            </li>
          </ol>
          {myFiles.length > 0 && (
            <div className="mt-3 pt-3 border-t border-gray-100">
              <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1">Evidence</div>
              <ul className="space-y-1">
                {myFiles.map((f) => (
                  <li key={f.id}>
                    <a href={`/risks/files/${f.id}`} className="text-xs text-brand-700 hover:underline">📎 {f.file_name}</a>
                    <span className="text-[10px] text-gray-500"> · {f.uploaded_by_name ?? "—"} · {fmtDate(f.uploaded_at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {myCapas.length > 0 && (
            <div className="mt-3 pt-3 border-t border-gray-100">
              <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1">Linked CAPAs</div>
              <ul className="space-y-1">
                {myCapas.map((c) => (
                  <li key={c.capa_id} className="text-xs">
                    <Link href={`/capa/${c.capa_id}`} className="text-brand-700 hover:underline">{c.code ?? `CAPA #${c.capa_id}`} · {c.title}</Link>
                    <span className="text-gray-500"> · {CAPA_STATUS_LABEL[c.status as CapaStatus] ?? c.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        {available.length > 0 && (
          <Card title="Next step" className="lg:col-span-2">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {available.map((s) => (
                <form key={s.action} action={treatmentTransitionAction} encType="multipart/form-data" className="space-y-2 rounded-xl border border-gray-200 p-3">
                  <input type="hidden" name="treatment_id" value={t.id} />
                  <input type="hidden" name="action" value={s.action} />
                  <label className={labelCls}>
                    {s.noteLabel}
                    <textarea name="note" rows={2} required={s.noteRequired || (s.action === "approve" && t.treatment_type === "accept")} className={inputCls} />
                  </label>
                  {s.files && <FileInput />}
                  <button className={s.primary ? btnPrimary : btnSecondary}>{s.label}</button>
                </form>
              ))}
            </div>
          </Card>
        )}

        {resubmit && (
          <Card title="Change and resubmit" className="lg:col-span-2">
            <form action={updateTreatmentAction} className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input type="hidden" name="treatment_id" value={t.id} />
              <input type="hidden" name="treatment_type" value={t.treatment_type} />
              <label className={`${labelCls} md:col-span-2`}>
                Title
                <input name="title" required defaultValue={t.title} className={inputCls} />
              </label>
              <label className={labelCls}>
                Owner
                <select name="owner_id" defaultValue={t.owner_id ?? ""} className={inputCls}>
                  <option value="">—</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>{u.label}</option>
                  ))}
                </select>
              </label>
              <label className={labelCls}>
                Deadline
                <input type="date" name="due_date" defaultValue={t.due_date ?? ""} className={inputCls} />
              </label>
              <label className={labelCls}>
                Expected outcome
                <textarea name="expected_outcome" required rows={2} defaultValue={t.expected_outcome ?? ""} className={inputCls} />
              </label>
              <label className={labelCls}>
                Evidence required
                <textarea name="evidence_required" rows={2} defaultValue={t.evidence_required ?? ""} className={inputCls} />
              </label>
              <label className={labelCls}>
                Plan
                <textarea name="plan_detail" rows={2} defaultValue={t.plan_detail ?? ""} className={inputCls} />
              </label>
              <label className={labelCls}>
                Transferred to (transfer only)
                <input name="transfer_party" defaultValue={t.transfer_party ?? ""} className={inputCls} />
              </label>
              <div className="md:col-span-2"><button className={btnPrimary}>Resubmit for a decision</button></div>
            </form>
          </Card>
        )}
      </div>
    </Workspace>
  );
}
