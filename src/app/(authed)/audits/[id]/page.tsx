import { getUserScope } from "@/lib/auth/access";
import LinkedRecordsPanel from "@/features/links/LinkedRecordsPanel";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser, canDeleteOrArchive } from "@/lib/auth/guard";
import DeleteEntityButton from "@/features/admin/delete/DeleteEntityButton";
import Workspace from "@/features/shell/Workspace";
import {
  getAudit,
  listAuditScopeItems,
  listAuditAttachments,
} from "@/features/audits/repository";
import {
  closeAuditAction,
  reopenAuditAction,
  cancelAuditAction,
} from "@/features/audits/actions";
import AuditQuestionRow from "@/features/audits/AuditQuestionRow";
import AuditAttachments from "@/features/audits/AuditAttachments";
import { AuditAnswersProvider } from "@/features/audits/AuditAnswersContext";
import AuditSaveAllBar from "@/features/audits/AuditSaveAllBar";
import LoadAuditWorksheet from "@/features/audits/LoadAuditWorksheet";
import AuditSubmitSection from "@/features/audits/AuditSubmitSection";
import {
  AUDIT_STATUS_LABEL,
  AUDIT_STATUS_TONE,
} from "@/features/audits/types";
import { FINDING_THRESHOLD_PERCENT } from "@/features/audits/types";
import type { AuditScopeRow } from "@/features/audits/types";
import { evaluateCounts } from "@/features/audits/scoring";

/** How the audit was scoped (migration 042). Legacy audits have no value. */
const SCOPE_TYPE_LABEL: Record<string, string> = {
  full_sop: "Full SOP Audit",
  framework: "Framework Audit",
  domain: "Domain Audit",
};

export default async function AuditDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser();
  const { id: idStr } = await params;
  const id = Number(idStr);
  const audit = await getAudit(id);
  if (!audit) notFound();

  // Visibility gate: creator, assignee, admin, AND the reviewer roles
  // (compliance / business_excellence / ceo). Reviewers get notified
  // about submissions and closures; they need to OPEN the audit to act
  // on the notification. Edit rights stay narrower — only
  // creator/assignee/admin can record/edit responses (see below).
  // Visibility (docs/RBAC.md §6/§8): organisation-wide users; the creator,
  // assigned auditor, auditee and reviewer; and the audited department's
  // managers (they see their department's results and findings).
  const isOwner = audit.auditor_id === user.id;
  const isAssignee = audit.assigned_to === user.id;
  const scope = await getUserScope(user.id, user);
  const isReviewer = scope.full;
  const isDeptViewer =
    user.permissions.has("capa.monitor") &&
    audit.department_id != null &&
    scope.departmentIds.includes(audit.department_id);
  const isParticipant = audit.auditee_id === user.id || audit.reviewer_id === user.id;
  if (!isOwner && !isAssignee && !isReviewer && !isDeptViewer && !isParticipant) notFound();
  const canFinalize = user.permissions.has("audit.finalize") && !isAssignee;

  const [scopeRows, attachments] = await Promise.all([
    listAuditScopeItems(id),
    listAuditAttachments(id),
  ]);

  // Editing rules: creator + assignee + admin can edit; never edit a
  // closed audit. Reviewers see the audit read-only — the radio buttons
  // and Save controls in AuditQuestionRow are disabled for them.
  const isClosed = audit.status === "closed";
  const canEdit =
    !isClosed &&
    audit.status !== "cancelled" &&
    (isAssignee || (isOwner && user.permissions.has("audit.create")));
  const isOpen = audit.status === "in_progress" && canEdit;

  // Group scope rows: control → source (test · checklist) → questions.
  // Every selected control is on the same page; the same question can sit
  // under more than one control on purpose — it is one stored answer, shown
  // in each place it applies.
  const grouped = groupByControl(scopeRows);
  const testCount = new Set(scopeRows.map((r) => r.test_id).filter(Boolean)).size;

  // One entry per DISTINCT question: audit_responses is unique on
  // (audit_id, item_id), so progress and findings must not double count a
  // question that appears under several controls.
  const uniqueRows = [...new Map(scopeRows.map((r) => [r.item_id, r])).values()];
  const uniqueTotal = uniqueRows.length;
  let uniqueAnswered = 0;
  let uniqueFailed = 0;
  for (const r of uniqueRows) {
    const o = rowOutcome(r);
    if (o !== "no_data") uniqueAnswered += 1;
    if (o === "fail") uniqueFailed += 1;
  }

  const answerSeed = uniqueRows.map((r) => ({
    itemId: r.item_id,
    yesCount: r.yes_count,
    noCount: r.no_count,
    naCount: r.na_count,
    yesPercent: r.yes_percent,
    noPercent: r.no_percent,
    naPercent: r.na_percent,
    notes: r.notes,
  }));

  const auditFallbackLabel = `Audit — ${audit.department_name ?? "Unscoped"} (${new Date(audit.audit_date).toLocaleDateString()})`;
  const headerTitle = audit.template_name
    ? `${audit.template_name} — ${audit.department_name ?? "Unscoped"}`
    : auditFallbackLabel;

  return (
    <Workspace
      section="Assurance / Audits"
      subtitle={headerTitle}
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      {/* ─── Header card ─── */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 mb-4">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3 mb-3 flex-wrap">
              <span
                className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border ${AUDIT_STATUS_TONE[audit.status]}`}
              >
                {AUDIT_STATUS_LABEL[audit.status]}
              </span>
              <span className="text-xs text-gray-500">
                {new Date(audit.audit_date).toLocaleDateString()}
              </span>
              {audit.template_category && (
                <span className="text-xs text-brand-700">{audit.template_category}</span>
              )}
            </div>

            {/* Scope chain (biggest → smallest). Renders even when some  */}
            {/* levels are missing on legacy audits — the empty ones show */}
            {/* a dash.                                                   */}
            <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-2">
              Audit scope
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
              <Field label={audit.policy_ids.length > 1 ? "Policies / SOPs" : "Policy / SOP"}>
                {audit.policy_ids.length > 1 ? (
                  <span className="flex flex-wrap gap-x-1.5 gap-y-1">
                    {audit.policy_ids.map((id, i) => (
                      <Link
                        key={id}
                        href={`/sops/${id}`}
                        className="text-brand-700 hover:underline"
                      >
                        {audit.policy_titles[i]}
                        {i < audit.policy_ids.length - 1 ? "," : ""}
                      </Link>
                    ))}
                  </span>
                ) : audit.policy_id ? (
                  <Link
                    href={`/sops/${audit.policy_id}`}
                    className="text-brand-700 hover:underline"
                  >
                    {audit.policy_code ? `${audit.policy_code} · ` : ""}
                    {audit.policy_title}
                  </Link>
                ) : "—"}
              </Field>
              <Field label="Scope type">
                {audit.scope_type ? SCOPE_TYPE_LABEL[audit.scope_type] ?? audit.scope_type : "—"}
              </Field>
              <Field label="Domain">
                {audit.domain_id ? (
                  <Link
                    href={`/domains/${audit.domain_id}`}
                    className="text-brand-700 hover:underline"
                  >
                    {audit.domain_name}
                  </Link>
                ) : "—"}
              </Field>
              <Field label="Framework">
                {audit.framework_id ? (
                  <Link
                    href={`/frameworks/${audit.framework_id}`}
                    className="text-brand-700 hover:underline"
                  >
                    {audit.framework_code} · {audit.framework_name}
                  </Link>
                ) : "—"}
              </Field>
              <Field label="Control">
                {audit.control_id ? (
                  <Link
                    href={`/controls/${audit.control_id}`}
                    className="text-brand-700 hover:underline"
                  >
                    {audit.control_code ? `${audit.control_code} · ` : ""}
                    {audit.control_name}
                  </Link>
                ) : "—"}
              </Field>
              <Field label="Tests">
                {testCount > 0
                  ? `${grouped.length} control${grouped.length === 1 ? "" : "s"} · ${testCount} test${testCount === 1 ? "" : "s"}`
                  : "—"}
              </Field>
            </div>

            {/* Operational + ownership row */}
            <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-2">
              Context & ownership
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Field label="Brand">{audit.brand_name ?? "—"}</Field>
              <Field label="Department">{audit.department_name ?? "—"}</Field>
              <Field label="Location">{audit.location ?? "—"}</Field>
              <Field label="Auditor (creator)">{audit.auditor_name ?? "—"}</Field>
              <Field label="Assigned to">
                {audit.assigned_to_name ?? (
                  <span className="text-gray-400">No one yet</span>
                )}
              </Field>
              <Field label="Start at">
                {audit.start_at
                  ? new Date(audit.start_at).toLocaleString()
                  : "—"}
              </Field>
              <Field label="End at">
                {audit.end_at ? new Date(audit.end_at).toLocaleString() : "—"}
              </Field>
              <Field label="Auditee (dept. rep)">
                {audit.auditee_name ?? "—"}
              </Field>
              <Field label="Reviewer / approver">
                {audit.reviewer_name ?? "—"}
              </Field>
            </div>

            {(audit.objective || audit.notes) && (
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                {audit.objective && (
                  <Field label="Objective">{audit.objective}</Field>
                )}
                {audit.notes && <Field label="Notes">{audit.notes}</Field>}
              </div>
            )}
          </div>

          <div className="flex flex-col items-end gap-3 shrink-0">
            {canDeleteOrArchive(user) && (
              <DeleteEntityButton entityType="audit" entityId={audit.id} label="Audit" />
            )}
            {audit.score !== null && (
              <div className="text-right">
              <div
                className={`text-4xl font-bold ${
                  Number(audit.score) >= 90
                    ? "text-emerald-600"
                    : Number(audit.score) >= 70
                    ? "text-amber-600"
                    : "text-red-600"
                }`}
              >
                {Number(audit.score).toFixed(1)}%
              </div>
              <div className="text-xs uppercase tracking-wider text-gray-500">
                Score
              </div>
              {audit.critical_failed > 0 && (
                <div className="text-xs text-red-700 mt-1 font-medium">
                  {audit.critical_failed} critical fail
                  {audit.critical_failed > 1 ? "s" : ""}
                </div>
              )}
              </div>
            )}
          </div>
        </div>

        <div className="text-xs text-gray-500 pt-3 border-t border-gray-100">
          {isOpen
            ? `${uniqueAnswered} of ${uniqueTotal} questions with totals${
                uniqueFailed > 0
                  ? ` — ${uniqueFailed} below ${FINDING_THRESHOLD_PERCENT}%`
                  : ""
              }`
            : audit.summary
            ? (
              <span>
                <span className="font-medium text-gray-700">Summary:</span>{" "}
                {audit.summary}
              </span>
            )
            : "Submitted with no summary."}
        </div>
      </div>

      <LinkedRecordsPanel kind="audit" id={id} user={user} />

      {/* Edit-rights notice */}
      {isClosed && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 mb-4 flex items-start gap-3">
          <span className="text-xl leading-none">🔒</span>
          <div className="text-sm text-emerald-900">
            <div className="font-semibold mb-0.5">This audit is closed</div>
            <div className="text-xs text-emerald-800">
              No further changes are allowed by any user.
            </div>
          </div>
        </div>
      )}
      {/* Reviewer view: compliance / BE / CEO landed here from a
          notification but can't edit responses. We tell them why
          (they're not the auditor or assignee) so they don't go
          hunting for missing Save buttons. */}
      {!isClosed && !canEdit && isReviewer && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-4 flex items-start gap-3">
          <span className="text-xl leading-none">👁️</span>
          <div className="text-sm text-amber-900">
            <div className="font-semibold mb-0.5">Read-only view</div>
            <div className="text-xs text-amber-800">
              You can review this audit but only the auditor who created it
              {audit.auditor_name ? <> ({audit.auditor_name})</> : null}
              {audit.assigned_to_name ? <>, the user it&rsquo;s assigned to ({audit.assigned_to_name}),</> : null} or an admin can record responses.
            </div>
          </div>
        </div>
      )}

      {/* ─── Worksheet: every control's questions on one page ───
          Everything from here down shares one AuditAnswersProvider so a
          single "Save all" bar (and Submit) can write every answer at
          once, instead of a Save per question. */}
      <AuditAnswersProvider
        key={`${audit.id}:${uniqueTotal > 0}`}
        auditId={audit.id}
        canEdit={isOpen}
        initial={answerSeed}
      >
      {grouped.length === 0 ? (
        <section className="mb-4 space-y-3 rounded-2xl border border-gray-200 bg-white p-6">
          <h3 className="font-semibold text-gray-900">No questions loaded for this audit</h3>
          {isOpen && (
            <>
              <p className="text-sm text-gray-600">Preview the questions from this audit’s saved scope before loading them.</p>
              <LoadAuditWorksheet auditId={audit.id} />
            </>
          )}
        </section>
      ) : (
        <div className="mb-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-100 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h3 className="text-sm font-semibold text-gray-800">Audit worksheet</h3>
              <p className="text-xs text-gray-500">
                For each question enter either the Yes, No and N/A case counts from your review workbook,
                or a Yes / No / N/A percentage split that adds up to 100. Compliance = Yes ÷ (Yes + No); N/A is left out. A question
                passes at {FINDING_THRESHOLD_PERCENT}% or above, compared before rounding.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-600 text-[10px] uppercase tracking-wider">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium w-10">#</th>
                    <th className="text-left px-3 py-2 font-medium">Question</th>
                    <th className="text-right px-3 py-2 font-medium w-20">Yes</th>
                    <th className="text-right px-3 py-2 font-medium w-20">No</th>
                    <th className="text-right px-3 py-2 font-medium w-20">N/A</th>
                    <th className="text-left px-3 py-2 font-medium w-28">Reviewed</th>
                    <th className="text-left px-3 py-2 font-medium w-36">Compliance / result</th>
                    <th className="text-left px-3 py-2 font-medium">Auditor note</th>
                  </tr>
                </thead>
                {grouped.map((ctl) => (
                  <tbody key={ctl.key} id={ctl.control_id ? `control-${ctl.control_id}` : undefined}>
                    <tr className="bg-brand-50/70 border-t-2 border-gray-200">
                      <th colSpan={8} scope="rowgroup" className="text-left px-3 py-2.5 font-normal">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[10px] uppercase tracking-[0.18em] text-gray-500 font-semibold">
                            Control
                          </span>
                          {ctl.control_id ? (
                            <Link
                              href={`/controls/${ctl.control_id}`}
                              className="text-sm font-semibold text-brand-800 hover:underline"
                            >
                              {ctl.control_code ? `${ctl.control_code} · ` : ""}
                              {ctl.control_name}
                            </Link>
                          ) : (
                            <span className="text-sm font-semibold text-gray-700">
                              Tests not linked to a control
                            </span>
                          )}
                          <span className="ml-auto text-xs text-gray-500">
                            {ctl.questionCount} question{ctl.questionCount === 1 ? "" : "s"}
                          </span>
                        </div>
                      </th>
                    </tr>
                    {ctl.sources.map((src) => (
                      <SourceRows key={src.key} src={src} />
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          </div>

          {/* The one Save for every question above. */}
          <AuditSaveAllBar />
        </div>
      )}

      {/* ─── Actions ─── */}
      {isOpen && (
        <div id="workbook" className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 space-y-5">
          <h3 className="text-sm font-semibold text-gray-700">Review workbook &amp; submit</h3>

          {/* Review workbook + any other evidence, at the audit level — sits
              ABOVE the form so files persist even if the auditor doesn't
              submit yet. AuditAttachments owns its own server actions; the
              Submit form below stays isolated. */}
          <AuditAttachments
            auditId={audit.id}
            attachments={attachments}
            canEdit={canEdit}
          />

          {/* Submit flushes any unsaved answers first — see
              AuditSubmitSection. */}
          <AuditSubmitSection
            auditId={audit.id}
            questionCount={uniqueTotal}
            canCancel={user.permissions.has("audit.cancel")}
            cancelAction={cancelAuditAction}
          />
        </div>
      )}
      </AuditAnswersProvider>

      {/* Cancelled banner — replaces all action UI. */}
      {audit.status === "cancelled" && (
        <div className="bg-gray-50 border border-gray-300 rounded-2xl p-6 mb-4 text-center">
          <div className="text-3xl mb-2">🚫</div>
          <div className="text-sm font-semibold text-gray-800">
            This audit was cancelled
          </div>
          <div className="text-xs text-gray-500 mt-1">
            No responses, scores, or further actions can be recorded.
          </div>
        </div>
      )}

      {/* Read-only attachments for submitted/closed audits — so reviewers
          can still download the files the auditor uploaded. */}
      {!isOpen && attachments.length > 0 && (
        <div id="workbook" className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 mb-4">
          <AuditAttachments
            auditId={audit.id}
            attachments={attachments}
            canEdit={false}
          />
        </div>
      )}

      {audit.status === "submitted" && (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-gray-600 flex-1 min-w-[260px]">
            Submitted{" "}
            {audit.submitted_at && new Date(audit.submitted_at).toLocaleString()}
            .{" "}
            {canFinalize
              ? "Review the results and evidence, then finalize. Finalizing locks the results and creates CAPAs for failed tests."
              : canEdit
              ? "Awaiting Compliance review. You can reopen it to correct answers until it is finalized."
              : "Awaiting Compliance review and finalization."}
          </div>
          {(canEdit || canFinalize) && (
            <div className="flex gap-2">
              {canEdit && (
              <form action={reopenAuditAction}>
                <input type="hidden" name="id" value={audit.id} />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 bg-white hover:bg-gray-50 text-gray-800 border border-gray-300 px-4 py-2 rounded-lg text-sm font-medium"
                >
                  Edit audit
                </button>
              </form>
              )}
              {canFinalize && (
              <form action={closeAuditAction}>
                <input type="hidden" name="id" value={audit.id} />
                <button
                  type="submit"
                  className="bg-brand-700 hover:bg-brand-800 text-white px-4 py-2 rounded-lg text-sm font-medium"
                >
                  Finalize audit
                </button>
              </form>
              )}
            </div>
          )}
        </div>
      )}
    </Workspace>
  );
}

/* ─── Helpers ─────────────────────────────────────────────────────── */

type GroupedSource = {
  key: string;
  test_id: number;
  test_code: string | null;
  test_name: string;
  template_id: number;
  template_code: string | null;
  template_name: string;
  items: AuditScopeRow[];
};

type GroupedControl = {
  key: string;
  control_id: number | null;
  control_code: string | null;
  control_name: string | null;
  questionCount: number;
  sources: GroupedSource[];
};

/**
 * Walks the flat (test, item) list once (already ordered control → test →
 * checklist → question by the query) and builds control → source → items.
 * A "source" is the test + checklist the questions came from, kept visible
 * above each block of questions.
 */
function groupByControl(rows: AuditScopeRow[]): GroupedControl[] {
  const controls: GroupedControl[] = [];
  const ctlIdx = new Map<string, GroupedControl>();
  const srcIdx = new Map<string, GroupedSource>();

  for (const r of rows) {
    const ck = r.control_id === null ? "none" : String(r.control_id);
    let ctl = ctlIdx.get(ck);
    if (!ctl) {
      ctl = {
        key: ck,
        control_id: r.control_id,
        control_code: r.control_code,
        control_name: r.control_name,
        questionCount: 0,
        sources: [],
      };
      ctlIdx.set(ck, ctl);
      controls.push(ctl);
    }
    const sk = `${ck}-${r.test_id}-${r.template_id}`;
    let src = srcIdx.get(sk);
    if (!src) {
      src = {
        key: sk,
        test_id: r.test_id,
        test_code: r.test_code,
        test_name: r.test_name,
        template_id: r.template_id,
        template_code: r.template_code,
        template_name: r.template_name,
        items: [],
      };
      srcIdx.set(sk, src);
      ctl.sources.push(src);
    }
    src.items.push(r);
    ctl.questionCount += 1;
  }
  return controls;
}

/** Stored outcome of one question: counts when present, else the older
 *  percentage answer — the same rule the score uses. */
function rowOutcome(r: AuditScopeRow): "no_data" | "no_applicable" | "pass" | "fail" {
  if (r.yes_count !== null) {
    return evaluateCounts(r.yes_count, r.no_count, r.na_count).result;
  }
  if (r.yes_percent === null) return "no_data";
  return evaluateCounts(r.yes_percent, r.no_percent, r.na_percent).result;
}

function SourceRows({ src }: { src: GroupedSource }) {
  return (
    <>
      <tr className="bg-gray-50/70 border-t border-gray-100">
        <td colSpan={8} className="px-3 py-1.5 text-xs text-gray-600">
          <span className="text-[10px] uppercase tracking-wider text-gray-400 mr-1.5">Test</span>
          <Link href={`/tests/${src.test_id}`} className="text-gray-800 hover:underline">
            {src.test_code ? `${src.test_code} · ` : ""}
            {src.test_name}
          </Link>
          <span className="text-[10px] uppercase tracking-wider text-gray-400 ml-4 mr-1.5">
            Checklist
          </span>
          <Link
            href={`/checklists/templates/${src.template_id}`}
            className="text-gray-800 hover:underline"
          >
            {src.template_code ? `${src.template_code} · ` : ""}
            {src.template_name}
          </Link>
        </td>
      </tr>
      {src.items.map((item, idx) => (
        <AuditQuestionRow
          key={`${src.key}-${item.item_id}`}
          itemId={item.item_id}
          question={item.question}
          weight={item.weight}
          isCritical={item.is_critical}
          itemNo={idx + 1}
        />
      ))}
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-0.5">
        {label}
      </div>
      <div className="text-sm text-gray-900 truncate">{children}</div>
    </div>
  );
}
