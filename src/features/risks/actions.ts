"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser, type AuthUser } from "@/lib/auth/guard";
import { getUserScope } from "@/lib/auth/access";
import { execute, queryAll, queryOne } from "@/lib/db";
import { extractAttachments } from "@/lib/attachments";
import { notify } from "@/features/notifications/service";
import { createCapa, getCapa } from "@/features/capa/repository";
import { canAssignCapa, canViewCapa } from "@/features/capa/workflow";
import {
  addHistory,
  addRiskFile,
  approveAssessment,
  createIncident,
  createIndicator,
  createRisk,
  createTreatment,
  getAssessment,
  getIncident,
  getIndicator,
  getOpenAssessment,
  getRisk,
  getRiskConfig,
  getTreatment,
  insertAssessment,
  insertObservation,
  linkCapa,
  listRiskFindings,
  linkControl,
  linkSop,
  ownsTreatmentOf,
  requestReviews,
  returnAssessment,
  saveRiskConfig,
  setIncidentCapa,
  setIncidentStatus,
  setRiskStatus,
  setTreatmentStatus,
  unlinkCapa,
  unlinkControl,
  unlinkSop,
  updateAssessmentProposal,
  updateRiskContext,
  updateTreatmentPlan,
  type RiskRow,
} from "./repository";
import {
  INDICATOR_FREQUENCIES,
  RISK_CATEGORIES,
  TREATMENT_STATUS_LABEL,
  TREATMENT_TYPE_LABEL,
  addMonths,
  bandFor,
  canCreateRiskFor,
  canDecideAssessment,
  canEditRisk,
  canResubmitTreatment,
  canTakeTreatmentAction,
  canViewRisk,
  configProblem,
  isBreach,
  nextTreatmentStatus,
  validRating,
  BAND_LABEL,
  type RiskActor,
  type RiskConfig,
  type TreatmentAction,
} from "./rules";

/* ─── Helpers ────────────────────────────────────────────────────── */

async function actorFor(user: AuthUser): Promise<RiskActor> {
  const scope = await getUserScope(user.id, user);
  return {
    id: user.id,
    permissions: user.permissions,
    fullScope: scope.full,
    departmentIds: scope.departmentIds,
  };
}

const opt = (v: FormDataEntryValue | null) => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" ? null : t;
};
const optId = (v: FormDataEntryValue | null) => {
  const t = opt(v);
  return t && /^\d{1,9}$/.test(t) && Number(t) > 0 ? Number(t) : null;
};
const reqId = (v: FormDataEntryValue | null, what: string) => {
  const n = optId(v);
  if (n === null) throw new Error(`Missing ${what}.`);
  return n;
};
const optDate = (v: FormDataEntryValue | null) => {
  const t = opt(v);
  return t && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
};
const int = (v: FormDataEntryValue | null) => {
  const t = opt(v);
  return t && /^\d{1,2}$/.test(t) ? Number(t) : NaN;
};
const today = () => new Date().toISOString().slice(0, 10);

function back(path: string, msg: { ok?: string; error?: string }): never {
  const p = new URLSearchParams();
  if (msg.ok) p.set("ok", msg.ok);
  if (msg.error) p.set("error", msg.error);
  redirect(`${path}${path.includes("?") ? "&" : "?"}${p.toString()}`);
}

const riskPath = (id: number, tab?: string) => `/risks/register/${id}${tab ? `?tab=${tab}` : ""}`;

async function loadRiskFor(
  user: AuthUser,
  riskId: number,
  need: "view" | "edit"
): Promise<{ risk: RiskRow; actor: RiskActor }> {
  const risk = await getRisk(riskId);
  if (!risk) throw new Error("Risk not found.");
  const actor = await actorFor(user);
  const ownsTreatment = await ownsTreatmentOf(riskId, user.id);
  if (!canViewRisk(actor, risk, { ownsTreatment })) throw new Error("You don't have access to this risk.");
  if (need === "edit" && !canEditRisk(actor, risk)) {
    throw new Error("Only the risk owner or a risk editor for this department can change it.");
  }
  return { risk, actor };
}

async function attachFiles(
  fd: FormData,
  riskId: number,
  entity: "assessment" | "treatment" | "observation" | "incident",
  entityId: number,
  userId: number
): Promise<number> {
  const files = await extractAttachments(fd, "files");
  for (const f of files) {
    await addRiskFile({
      risk_id: riskId,
      entity_type: entity,
      entity_id: entityId,
      file_url: f.dataUrl,
      file_name: f.name,
      file_mime: f.mime,
      file_size: f.size,
      uploaded_by: userId,
    });
  }
  return files.length;
}

async function log(user: AuthUser, action: string, entity: string, id: number, details: object) {
  await execute(
    `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [user.id, user.email, action, entity, id, JSON.stringify(details)]
  );
}

const actorRef = (u: AuthUser) => ({ id: u.id, name: u.displayName, role: u.role });
const histUser = (u: AuthUser) => ({ id: u.id, displayName: u.displayName });
const scoreText = (l: number | null, i: number | null, cfg: RiskConfig) =>
  l === null || i === null ? "not yet approved" : `${l}×${i} = ${l * i} (${BAND_LABEL[bandFor(l * i, cfg)]})`;

function readRatings(fd: FormData, prefix: string, cfg: RiskConfig, label: string) {
  const l = int(fd.get(`${prefix}_likelihood`));
  const i = int(fd.get(`${prefix}_impact`));
  if (!validRating(l, cfg) || !validRating(i, cfg)) {
    throw new Error(`Choose ${label} likelihood and impact between 1 and ${cfg.scale}.`);
  }
  return { l, i };
}

/** Users who can approve risk decisions (for notifications). */
async function approverIds(excludeId: number): Promise<number[]> {
  const rows = await queryAll<{ id: number }>(
    `SELECT DISTINCT u.id FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     WHERE u.is_active = 1 AND u.id <> $1
       AND (u.role IN ('business_excellence','ceo') OR ur.role IN ('business_excellence','ceo'))`,
    [excludeId]
  );
  return rows.map((r) => r.id);
}

/* ─── Risk record ────────────────────────────────────────────────── */

const ContextSchema = z.object({
  title: z.string().trim().min(3, "Give the risk a title (3+ characters).").max(255),
  category: z.enum(RISK_CATEGORIES),
  scope: z.string().trim().max(500).nullable(),
  business_process: z.string().trim().max(255).nullable(),
  cause: z.string().trim().min(3, "Describe the cause.").max(4000),
  event_description: z.string().trim().min(3, "Describe the risk event.").max(4000),
  consequence: z.string().trim().min(3, "Describe the consequence.").max(4000),
});

function readContext(fd: FormData) {
  const r = ContextSchema.safeParse({
    title: opt(fd.get("title")) ?? "",
    category: opt(fd.get("category")) ?? "",
    scope: opt(fd.get("scope")),
    business_process: opt(fd.get("business_process")),
    cause: opt(fd.get("cause")) ?? "",
    event_description: opt(fd.get("event_description")) ?? "",
    consequence: opt(fd.get("consequence")) ?? "",
  });
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? "Check the risk details.");
  return r.data;
}

export async function createRiskAction(fd: FormData) {
  const user = await requireUser();
  const actor = await actorFor(user);
  const cfg = await getRiskConfig();
  let id: number;
  try {
    const ctx = readContext(fd);
    const departmentId = optId(fd.get("department_id"));
    if (!canCreateRiskFor(actor, departmentId)) {
      throw new Error("You can only create risks for your own department(s).");
    }
    const ownerId = optId(fd.get("owner_id"));
    if (!ownerId) throw new Error("Choose a risk owner.");
    const inh = readRatings(fd, "inherent", cfg, "inherent");
    const tgt = readRatings(fd, "target", cfg, "target");
    const res = readRatings(fd, "residual", cfg, "current (residual)");
    const rationale = opt(fd.get("rationale"));
    if (!rationale) throw new Error("Explain the proposed residual score.");

    id = await createRisk({
      ...ctx,
      department_id: departmentId,
      owner_id: ownerId,
      inherent_likelihood: inh.l,
      inherent_impact: inh.i,
      target_likelihood: tgt.l,
      target_impact: tgt.i,
      created_by: user.id,
    });
    const assessmentId = await insertAssessment({
      risk_id: id,
      kind: "initial",
      likelihood: res.l,
      impact: res.i,
      rationale,
      evidence_note: opt(fd.get("evidence_note")),
      status: "pending",
      source: "manual",
      created_by: user.id,
    });
    await attachFiles(fd, id, "assessment", assessmentId, user.id);
    await addHistory(
      id,
      "risk:created",
      `Risk created. Inherent ${scoreText(inh.l, inh.i, cfg)}, target ${scoreText(tgt.l, tgt.i, cfg)}; initial residual ${scoreText(res.l, res.i, cfg)} submitted for approval.`,
      { ...ctx, department_id: departmentId, owner_id: ownerId },
      histUser(user)
    );
    await log(user, "risk:created", "risk", id, { title: ctx.title });
    await notify({
      audience: { userIds: await approverIds(user.id) },
      actor: actorRef(user),
      kind: "risk:assessment_submitted",
      title: `New risk awaiting approval: "${ctx.title}"`,
      body: `Initial residual ${scoreText(res.l, res.i, cfg)}.`,
      severity: "info",
      entity: { type: "risk", id, href: riskPath(id, "assessments") },
    });
    if (ownerId !== user.id) {
      await notify({
        audience: { userIds: [ownerId] },
        actor: actorRef(user),
        kind: "risk:owner_assigned",
        title: `You own a new risk: "${ctx.title}"`,
        severity: "info",
        entity: { type: "risk", id, href: riskPath(id) },
      });
    }
  } catch (e) {
    back("/risks/register/new", { error: e instanceof Error ? e.message : "Could not create the risk." });
  }
  revalidatePath("/risks");
  redirect(riskPath(id!));
}

export async function updateRiskAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  try {
    const { risk, actor } = await loadRiskFor(user, riskId, "edit");
    const cfg = await getRiskConfig();
    const ctx = readContext(fd);
    const departmentId = optId(fd.get("department_id"));
    if (departmentId !== risk.department_id && !canCreateRiskFor(actor, departmentId)) {
      throw new Error("You can only move a risk to one of your own departments.");
    }
    const ownerId = optId(fd.get("owner_id"));
    if (!ownerId) throw new Error("Choose a risk owner.");
    const tgt = readRatings(fd, "target", cfg, "target");
    const review = optDate(fd.get("next_review_date"));
    await updateRiskContext(riskId, {
      ...ctx,
      department_id: departmentId,
      owner_id: ownerId,
      target_likelihood: tgt.l,
      target_impact: tgt.i,
      next_review_date: review,
    });
    const changed: string[] = [];
    const before = risk as unknown as Record<string, unknown>;
    for (const k of Object.keys(ctx) as (keyof typeof ctx)[]) {
      if ((before[k] ?? null) !== (ctx[k] ?? null)) changed.push(k.replace(/_/g, " "));
    }
    if (departmentId !== risk.department_id) changed.push("department");
    if (ownerId !== risk.owner_id) changed.push("owner");
    if (tgt.l !== risk.target_likelihood || tgt.i !== risk.target_impact) {
      changed.push(`target (${risk.target_likelihood}×${risk.target_impact} → ${tgt.l}×${tgt.i})`);
    }
    if (review !== risk.next_review_date) changed.push(`next review date (${risk.next_review_date ?? "none"} → ${review ?? "none"})`);
    if (changed.length > 0) {
      await addHistory(riskId, "risk:updated", `Updated ${changed.join(", ")}.`, { before: {
        title: risk.title, category: risk.category, department_id: risk.department_id, owner_id: risk.owner_id,
        scope: risk.scope, business_process: risk.business_process, cause: risk.cause,
        event_description: risk.event_description, consequence: risk.consequence,
        target: [risk.target_likelihood, risk.target_impact], next_review_date: risk.next_review_date,
      } }, histUser(user));
      await log(user, "risk:updated", "risk", riskId, { changed });
    }
    if (ownerId !== risk.owner_id) {
      await notify({
        audience: { userIds: [ownerId] },
        actor: actorRef(user),
        kind: "risk:owner_assigned",
        title: `You now own the risk "${ctx.title}"`,
        severity: "info",
        entity: { type: "risk", id: riskId, href: riskPath(riskId) },
      });
    }
  } catch (e) {
    back(riskPath(riskId, "overview"), { error: e instanceof Error ? e.message : "Could not save." });
  }
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "overview"), { ok: "Risk details saved." });
}

export async function setRiskClosedAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  const close = fd.get("close") === "1";
  try {
    const { risk } = await loadRiskFor(user, riskId, "edit");
    const reason = opt(fd.get("reason"));
    if (close && !reason) throw new Error("Give a reason for closing the risk.");
    const to = close ? "closed" : risk.residual_likelihood !== null ? "active" : "draft";
    await setRiskStatus(riskId, to);
    await addHistory(riskId, close ? "risk:closed" : "risk:reopened", close ? `Risk closed: ${reason}` : "Risk reopened.", null, histUser(user));
    await log(user, close ? "risk:closed" : "risk:reopened", "risk", riskId, { reason });
  } catch (e) {
    back(riskPath(riskId, "overview"), { error: e instanceof Error ? e.message : "Could not change the status." });
  }
  revalidatePath("/risks");
  back(riskPath(riskId, "overview"), { ok: close ? "Risk closed." : "Risk reopened." });
}

/* ─── Assessments ────────────────────────────────────────────────── */

export async function proposeAssessmentAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  const submit = fd.get("submit") === "1";
  try {
    const { risk } = await loadRiskFor(user, riskId, "edit");
    if (risk.status === "closed") throw new Error("Reopen the risk before reassessing it.");
    const cfg = await getRiskConfig();
    const res = readRatings(fd, "residual", cfg, "residual");
    const rationale = opt(fd.get("rationale"));
    if (!rationale) throw new Error("Explain the proposed score — what changed and why.");
    const evidence = opt(fd.get("evidence_note"));

    const open = await getOpenAssessment(riskId);
    if (open?.status === "pending") {
      throw new Error("An assessment is already awaiting approval. Wait for the decision, or ask the approver to return it.");
    }
    let assessmentId: number;
    if (open) {
      await updateAssessmentProposal(open.id, {
        likelihood: res.l,
        impact: res.i,
        rationale,
        evidence_note: evidence,
        submit,
        user_id: user.id,
      });
      assessmentId = open.id;
    } else {
      assessmentId = await insertAssessment({
        risk_id: riskId,
        kind: risk.residual_assessment_id ? "reassessment" : "initial",
        likelihood: res.l,
        impact: res.i,
        rationale,
        evidence_note: evidence,
        status: submit ? "pending" : "draft",
        source: "manual",
        created_by: user.id,
      });
    }
    const n = await attachFiles(fd, riskId, "assessment", assessmentId, user.id);
    await addHistory(
      riskId,
      submit ? "assessment:submitted" : "assessment:saved",
      `${submit ? "Submitted" : "Saved draft of"} reassessment #${assessmentId}: proposed residual ${scoreText(res.l, res.i, cfg)} (approved now: ${scoreText(risk.residual_likelihood, risk.residual_impact, cfg)}).${n ? ` ${n} evidence file(s) attached.` : ""}`,
      { assessment_id: assessmentId, likelihood: res.l, impact: res.i, rationale },
      histUser(user)
    );
    if (submit) {
      await log(user, "risk:assessment_submitted", "risk", riskId, { assessment_id: assessmentId });
      await notify({
        audience: { userIds: await approverIds(user.id) },
        actor: actorRef(user),
        kind: "risk:assessment_submitted",
        title: `Risk reassessment awaiting approval: "${risk.title}"`,
        body: `Proposed residual ${scoreText(res.l, res.i, cfg)}.`,
        severity: "info",
        entity: { type: "risk", id: riskId, href: riskPath(riskId, "assessments") },
      });
    }
  } catch (e) {
    back(riskPath(riskId, "assessments"), { error: e instanceof Error ? e.message : "Could not save the assessment." });
  }
  revalidatePath("/risks");
  back(riskPath(riskId, "assessments"), {
    ok: submit ? "Reassessment submitted for approval." : "Draft saved.",
  });
}

export async function decideAssessmentAction(fd: FormData) {
  const user = await requireUser();
  const assessmentId = reqId(fd.get("assessment_id"), "assessment");
  const decision = fd.get("decision") === "approve" ? "approve" : "return";
  let riskId = 0;
  try {
    const a = await getAssessment(assessmentId);
    if (!a) throw new Error("Assessment not found.");
    riskId = a.risk_id;
    const { risk, actor } = await loadRiskFor(user, riskId, "view");
    if (!canDecideAssessment(actor, a, risk)) {
      throw new Error("Only a risk approver who did not submit this assessment can decide it.");
    }
    const note = opt(fd.get("decision_note"));
    const cfg = await getRiskConfig();
    if (decision === "return") {
      if (!note) throw new Error("Say what needs to change when returning an assessment.");
      await returnAssessment(assessmentId, user.id, note);
      await addHistory(riskId, "assessment:returned", `Reassessment #${assessmentId} returned: ${note}`, { assessment_id: assessmentId }, histUser(user));
    } else {
      const nextReview = optDate(fd.get("next_review_date")) ?? addMonths(today(), cfg.reviewMonths);
      await approveAssessment({
        assessment_id: assessmentId,
        risk_id: riskId,
        likelihood: a.likelihood!,
        impact: a.impact!,
        decided_by: user.id,
        decision_note: note,
        next_review_date: nextReview,
      });
      await addHistory(
        riskId,
        "assessment:approved",
        `Reassessment #${assessmentId} approved. Residual ${scoreText(risk.residual_likelihood, risk.residual_impact, cfg)} → ${scoreText(a.likelihood, a.impact, cfg)}. Next review ${nextReview}.${note ? ` Note: ${note}` : ""}`,
        {
          assessment_id: assessmentId,
          previous: risk.residual_likelihood === null ? null : [risk.residual_likelihood, risk.residual_impact],
          approved: [a.likelihood, a.impact],
          previous_assessment_id: risk.residual_assessment_id,
        },
        histUser(user)
      );
    }
    await log(user, `risk:assessment_${decision === "approve" ? "approved" : "returned"}`, "risk", riskId, { assessment_id: assessmentId });
    const audience = [a.submitted_by, risk.owner_id].filter((x): x is number => x !== null);
    await notify({
      audience: { userIds: audience },
      actor: actorRef(user),
      kind: decision === "approve" ? "risk:assessment_approved" : "risk:assessment_returned",
      title:
        decision === "approve"
          ? `Risk assessment approved: "${risk.title}"`
          : `Risk assessment returned: "${risk.title}"`,
      body: note ?? undefined,
      severity: decision === "approve" ? "success" : "warning",
      entity: { type: "risk", id: riskId, href: riskPath(riskId, "assessments") },
    });
  } catch (e) {
    back(riskId ? riskPath(riskId, "assessments") : "/risks/reviews", {
      error: e instanceof Error ? e.message : "Could not record the decision.",
    });
  }
  revalidatePath("/risks");
  back(riskPath(riskId, "assessments"), {
    ok: decision === "approve" ? "Assessment approved — the official residual score is updated." : "Assessment returned to the owner.",
  });
}

/* ─── Links: controls, SOPs ──────────────────────────────────────── */

export async function linkControlAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  try {
    await loadRiskFor(user, riskId, "edit");
    const controlId = reqId(fd.get("control_id"), "control");
    const c = await queryOne<{ label: string }>(
      `SELECT CONCAT(COALESCE(code + N' · ', N''), name) AS label FROM controls WHERE id = $1`,
      [controlId]
    );
    if (!c) throw new Error("Control not found.");
    if (await linkControl(riskId, controlId, opt(fd.get("note")), user.id)) {
      await addHistory(riskId, "link:control_added", `Linked control ${c.label}.`, { control_id: controlId }, histUser(user));
    }
  } catch (e) {
    back(riskPath(riskId, "controls"), { error: e instanceof Error ? e.message : "Could not link the control." });
  }
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "controls"), { ok: "Control linked." });
}

export async function unlinkControlAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  const controlId = reqId(fd.get("control_id"), "control");
  try {
    await loadRiskFor(user, riskId, "edit");
    await unlinkControl(riskId, controlId);
    await addHistory(riskId, "link:control_removed", `Unlinked control #${controlId}.`, { control_id: controlId }, histUser(user));
  } catch (e) {
    back(riskPath(riskId, "controls"), { error: e instanceof Error ? e.message : "Could not unlink." });
  }
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "controls"), { ok: "Control unlinked." });
}

export async function linkSopAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  try {
    await loadRiskFor(user, riskId, "edit");
    const sopId = reqId(fd.get("sop_id"), "SOP");
    const s = await queryOne<{ title: string }>(`SELECT title FROM sops WHERE id = $1`, [sopId]);
    if (!s) throw new Error("SOP not found.");
    if (await linkSop(riskId, sopId, user.id)) {
      await addHistory(riskId, "link:sop_added", `Linked SOP "${s.title}" directly.`, { sop_id: sopId }, histUser(user));
    }
  } catch (e) {
    back(riskPath(riskId, "controls"), { error: e instanceof Error ? e.message : "Could not link the SOP." });
  }
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "controls"), { ok: "SOP linked." });
}

export async function unlinkSopAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  const sopId = reqId(fd.get("sop_id"), "SOP");
  try {
    await loadRiskFor(user, riskId, "edit");
    await unlinkSop(riskId, sopId);
    await addHistory(riskId, "link:sop_removed", `Removed direct link to SOP #${sopId}.`, { sop_id: sopId }, histUser(user));
  } catch (e) {
    back(riskPath(riskId, "controls"), { error: e instanceof Error ? e.message : "Could not unlink." });
  }
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "controls"), { ok: "SOP unlinked." });
}

/* ─── Treatments ─────────────────────────────────────────────────── */

const TREATMENT_TYPES = ["mitigate", "accept", "avoid", "transfer"] as const;

function readTreatment(fd: FormData) {
  const title = opt(fd.get("title"));
  if (!title || title.length < 3) throw new Error("Give the treatment a title.");
  const type = opt(fd.get("treatment_type")) as (typeof TREATMENT_TYPES)[number] | null;
  if (!type || !TREATMENT_TYPES.includes(type)) throw new Error("Choose a treatment type.");
  const ownerId = optId(fd.get("owner_id"));
  const due = optDate(fd.get("due_date"));
  const outcome = opt(fd.get("expected_outcome"));
  const transferParty = opt(fd.get("transfer_party"));
  if (!outcome) throw new Error("Describe the expected outcome.");
  if (type !== "accept") {
    if (!ownerId) throw new Error("Choose a treatment owner.");
    if (!due) throw new Error("Set a deadline.");
  }
  if (type === "transfer" && !transferParty) throw new Error("Name who the risk is transferred to.");
  return {
    title,
    treatment_type: type,
    owner_id: ownerId,
    due_date: due,
    expected_outcome: outcome,
    evidence_required: opt(fd.get("evidence_required")),
    plan_detail: opt(fd.get("plan_detail")),
    transfer_party: type === "transfer" ? transferParty : null,
  };
}

export async function createTreatmentAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  try {
    const { risk } = await loadRiskFor(user, riskId, "edit");
    if (risk.status === "closed") throw new Error("Reopen the risk before adding treatments.");
    const t = readTreatment(fd);
    const id = await createTreatment({ ...t, risk_id: riskId, department_id: risk.department_id, created_by: user.id });
    await addHistory(
      riskId,
      "treatment:proposed",
      `Proposed ${TREATMENT_TYPE_LABEL[t.treatment_type].toLowerCase()} treatment "${t.title}"${t.due_date ? `, due ${t.due_date}` : ""}.`,
      { treatment_id: id, ...t },
      histUser(user)
    );
    await log(user, "risk:treatment_proposed", "risk", riskId, { treatment_id: id });
    await notify({
      audience: { userIds: await approverIds(user.id) },
      actor: actorRef(user),
      kind: "risk:treatment_proposed",
      title: `Treatment decision needed: "${t.title}"`,
      body: `${TREATMENT_TYPE_LABEL[t.treatment_type]} — risk "${risk.title}".`,
      severity: "info",
      entity: { type: "risk", id: riskId, href: `/risks/treatments/${id}` },
    });
  } catch (e) {
    back(riskPath(riskId, "actions"), { error: e instanceof Error ? e.message : "Could not create the treatment." });
  }
  revalidatePath("/risks");
  back(riskPath(riskId, "actions"), { ok: "Treatment proposed — awaiting an approver's decision." });
}

export async function updateTreatmentAction(fd: FormData) {
  const user = await requireUser();
  const id = reqId(fd.get("treatment_id"), "treatment");
  try {
    const t = await getTreatment(id);
    if (!t) throw new Error("Treatment not found.");
    const { risk, actor } = await loadRiskFor(user, t.risk_id, "view");
    if (!canResubmitTreatment(actor, risk, t)) throw new Error("Only a returned treatment can be changed and resubmitted.");
    const input = readTreatment(fd);
    await updateTreatmentPlan(id, user.id, input);
    await addHistory(t.risk_id, "treatment:resubmitted", `Resubmitted treatment ${t.code ?? `#${id}`} "${input.title}".`, { treatment_id: id, ...input }, histUser(user));
  } catch (e) {
    back(`/risks/treatments/${id}`, { error: e instanceof Error ? e.message : "Could not save." });
  }
  revalidatePath(`/risks/treatments/${id}`);
  back(`/risks/treatments/${id}`, { ok: "Treatment resubmitted for a decision." });
}

export async function treatmentTransitionAction(fd: FormData) {
  const user = await requireUser();
  const id = reqId(fd.get("treatment_id"), "treatment");
  const action = opt(fd.get("action")) as TreatmentAction | null;
  let message = "Saved.";
  try {
    const t = await getTreatment(id);
    if (!t) throw new Error("Treatment not found.");
    const { risk, actor } = await loadRiskFor(user, t.risk_id, "view");
    if (!action) throw new Error("Unknown action.");
    const to = nextTreatmentStatus(t, action);
    if (!to || !canTakeTreatmentAction(actor, risk, t, action)) {
      throw new Error(
        action === "verify" || action === "reject_verification"
          ? "Verification must be done by a risk verifier who neither owns nor submitted this treatment."
          : action === "approve" || action === "return"
            ? "The decision must be taken by a risk approver who did not propose this treatment."
            : "You can't take this step on this treatment now."
      );
    }
    const note = opt(fd.get("note"));
    if ((action === "return" || action === "reject_verification" || action === "cancel") && !note) {
      throw new Error("Add a note explaining why.");
    }
    if (action === "submit" && !note) throw new Error("Describe what was done.");
    if (action === "verify" && !note) throw new Error("Record the verification result.");
    if (action === "approve" && t.treatment_type === "accept" && !note) {
      throw new Error("Record the acceptance decision and its justification.");
    }
    const ok = await setTreatmentStatus(id, t.status, to, user.id, note);
    if (!ok) throw new Error("The treatment changed in the meantime — reload and try again.");
    const files = await attachFiles(fd, t.risk_id, "treatment", id, user.id);
    await addHistory(
      t.risk_id,
      `treatment:${action}`,
      `Treatment ${t.code ?? `#${id}`} "${t.title}": ${TREATMENT_STATUS_LABEL[t.status]} → ${TREATMENT_STATUS_LABEL[to]}.${note ? ` ${note}` : ""}${files ? ` ${files} evidence file(s).` : ""}`,
      { treatment_id: id, from: t.status, to },
      histUser(user)
    );
    await log(user, `risk:treatment_${action}`, "risk", t.risk_id, { treatment_id: id, from: t.status, to });

    const owner = t.owner_id ? [t.owner_id] : [];
    if (action === "approve" || action === "return") {
      await notify({
        audience: { userIds: [...owner, ...(t.created_by ? [t.created_by] : [])] },
        actor: actorRef(user),
        kind: `risk:treatment_${action}`,
        title: action === "approve" ? `Treatment approved: "${t.title}"` : `Treatment returned: "${t.title}"`,
        body: note ?? undefined,
        severity: action === "approve" ? "success" : "warning",
        entity: { type: "risk", id: t.risk_id, href: `/risks/treatments/${id}` },
      });
    } else if (action === "submit") {
      await notify({
        audience: { roles: ["compliance", "business_excellence"] },
        actor: actorRef(user),
        kind: "risk:treatment_submitted",
        title: `Treatment ready for verification: "${t.title}"`,
        severity: "info",
        entity: { type: "risk", id: t.risk_id, href: `/risks/treatments/${id}` },
      });
    } else if (action === "verify" || action === "reject_verification") {
      await notify({
        audience: { userIds: [...owner, ...(risk.owner_id ? [risk.owner_id] : [])] },
        actor: actorRef(user),
        kind: `risk:treatment_${action}`,
        title: action === "verify" ? `Treatment verified: "${t.title}"` : `Treatment returned after verification: "${t.title}"`,
        body: note ?? undefined,
        severity: action === "verify" ? "success" : "warning",
        entity: { type: "risk", id: t.risk_id, href: `/risks/treatments/${id}` },
      });
    }
    if (action === "verify") {
      // Verified work is evidence for a reassessment; the score itself only
      // changes when that reassessment is approved.
      await requestReviews(
        [t.risk_id],
        { source: "treatment_verified", ref: `Treatment ${t.code ?? `#${id}`} verified`, href: `/risks/treatments/${id}` },
        histUser(user)
      );
      message = "Treatment verified. A risk review has been opened so the owner can reassess the residual score.";
    } else {
      message = `Treatment is now: ${TREATMENT_STATUS_LABEL[to]}.`;
    }
  } catch (e) {
    back(`/risks/treatments/${id}`, { error: e instanceof Error ? e.message : "Could not update the treatment." });
  }
  revalidatePath("/risks");
  revalidatePath("/roadmap");
  back(`/risks/treatments/${id}`, { ok: message });
}

/* ─── CAPAs ──────────────────────────────────────────────────────── */

export async function linkCapaAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  try {
    const { actor } = await loadRiskFor(user, riskId, "edit");
    const capaId = reqId(fd.get("capa_id"), "CAPA");
    const capa = await getCapa(capaId);
    if (!capa || !canViewCapa(actor, capa)) throw new Error("CAPA not found.");
    const treatmentId = optId(fd.get("treatment_id"));
    if (treatmentId) {
      const t = await getTreatment(treatmentId);
      if (!t || t.risk_id !== riskId) throw new Error("That treatment belongs to another risk.");
    }
    if (await linkCapa(riskId, capaId, treatmentId, user.id)) {
      await addHistory(riskId, "link:capa_added", `Linked CAPA ${capa.code ?? `#${capaId}`} "${capa.title}".`, { capa_id: capaId, treatment_id: treatmentId }, histUser(user));
    }
  } catch (e) {
    back(riskPath(riskId, "actions"), { error: e instanceof Error ? e.message : "Could not link the CAPA." });
  }
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "actions"), { ok: "CAPA linked." });
}

export async function unlinkCapaAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  const capaId = reqId(fd.get("capa_id"), "CAPA");
  try {
    await loadRiskFor(user, riskId, "edit");
    await unlinkCapa(riskId, capaId);
    await addHistory(riskId, "link:capa_removed", `Unlinked CAPA #${capaId}.`, { capa_id: capaId }, histUser(user));
  } catch (e) {
    back(riskPath(riskId, "actions"), { error: e instanceof Error ? e.message : "Could not unlink." });
  }
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "actions"), { ok: "CAPA unlinked." });
}

/**
 * Raise a CAPA through the existing corrective-action workflow and link it
 * to the risk (and optionally a treatment). When raised from an audit
 * finding, the CAPA keeps that audit and question as its source, so the
 * finding, audit, control and evidence stay connected.
 */
export async function raiseCapaAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  let capaId = 0;
  try {
    const { risk, actor } = await loadRiskFor(user, riskId, "edit");
    // Same rule as creating a CAPA on the CAPA page.
    const capaActor = { id: actor.id, permissions: actor.permissions, departmentIds: actor.departmentIds };
    if (!canAssignCapa(capaActor, risk.department_id)) {
      throw new Error("Only Compliance, the IBE Manager or this department's manager can raise CAPAs for it. Link an existing CAPA instead.");
    }
    const title = opt(fd.get("title"));
    if (!title) throw new Error("Give the CAPA a title.");
    const severity = (opt(fd.get("severity")) ?? "medium") as "low" | "medium" | "high" | "critical";
    if (!["low", "medium", "high", "critical"].includes(severity)) throw new Error("Choose a severity.");
    const sourceAuditId = optId(fd.get("source_audit_id"));
    const sourceItemId = optId(fd.get("source_item_id"));
    if (sourceAuditId || sourceItemId) {
      const findings = await listRiskFindings(riskId);
      if (!findings.some((f) => f.audit_id === sourceAuditId && f.item_id === sourceItemId)) {
        throw new Error("That finding isn't a failed question on this risk's controls.");
      }
    }
    if (sourceAuditId && sourceItemId) {
      const existing = await queryOne<{ id: number }>(
        `SELECT TOP 1 id FROM corrective_actions WHERE source_audit_id = $1 AND source_item_id = $2`,
        [sourceAuditId, sourceItemId]
      );
      if (existing) throw new Error("That finding already has a CAPA — link it instead.");
    }
    const assignee = optId(fd.get("assigned_to"));
    if (assignee) {
      if (!user.permissions.has("capa.assign_any")) {
        const ok = await queryOne<{ id: number }>(
          `SELECT u.id FROM users u WHERE u.id = $1 AND u.is_active = 1
             AND (u.department_id = $2 OR EXISTS (SELECT 1 FROM user_departments ud
                                                  WHERE ud.user_id = u.id AND ud.department_id = $2))`,
          [assignee, risk.department_id]
        );
        if (!ok) throw new Error("A department manager can only assign CAPAs to members of that department.");
      }
    }
    const treatmentId = optId(fd.get("treatment_id"));
    if (treatmentId) {
      const t = await getTreatment(treatmentId);
      if (!t || t.risk_id !== riskId) throw new Error("That treatment belongs to another risk.");
    }
    capaId = await createCapa({
      title,
      description: opt(fd.get("description")) ?? `Raised from risk ${risk.code ?? `#${riskId}`} "${risk.title}".`,
      severity,
      source_audit_id: sourceAuditId,
      source_item_id: sourceAuditId ? sourceItemId : null,
      department_id: risk.department_id,
      assigned_to: assignee,
      due_date: optDate(fd.get("due_date")),
      created_by: user.id,
    });
    await linkCapa(riskId, capaId, treatmentId, user.id);
    await log(user, "create", "capa", capaId, { title, from_risk: riskId });
    await addHistory(riskId, "capa:raised", `Raised CAPA "${title}"${sourceAuditId ? ` from the Audit #${sourceAuditId} finding` : ""}.`, { capa_id: capaId, treatment_id: treatmentId }, histUser(user));
    await notify({
      audience: assignee ? { userIds: [assignee] } : { roles: ["compliance"] },
      actor: actorRef(user),
      kind: "capa:created",
      title: assignee ? `New CAPA assigned to you: "${title}"` : `New CAPA pending assignment: "${title}"`,
      body: `Raised from risk "${risk.title}".`,
      severity: severity === "critical" ? "critical" : "info",
      entity: { type: "capa", id: capaId, href: `/capa/${capaId}` },
    });
  } catch (e) {
    back(riskPath(riskId, "actions"), { error: e instanceof Error ? e.message : "Could not raise the CAPA." });
  }
  revalidatePath("/capa");
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "actions"), { ok: "CAPA raised and linked. It follows the normal CAPA workflow." });
}

/* ─── Indicators ─────────────────────────────────────────────────── */

export async function createIndicatorAction(fd: FormData) {
  const user = await requireUser();
  const riskId = reqId(fd.get("risk_id"), "risk");
  try {
    await loadRiskFor(user, riskId, "edit");
    const type = opt(fd.get("indicator_type"));
    if (type !== "KRI" && type !== "KCI") throw new Error("Choose KRI or KCI.");
    const name = opt(fd.get("name"));
    if (!name) throw new Error("Name the indicator.");
    const definition = opt(fd.get("definition"));
    if (!definition) throw new Error("Define how it is measured.");
    const frequency = opt(fd.get("frequency"));
    if (!frequency || !(INDICATOR_FREQUENCIES as readonly string[]).includes(frequency)) throw new Error("Choose a frequency.");
    const direction = opt(fd.get("direction"));
    if (direction !== "above" && direction !== "below") throw new Error("Choose when the threshold is breached.");
    const threshold = Number(opt(fd.get("threshold")));
    if (!Number.isFinite(threshold) || Math.abs(threshold) >= 1e13) throw new Error("Enter a numeric threshold.");
    const controlId = type === "KCI" ? optId(fd.get("control_id")) : null;
    const id = await createIndicator({
      risk_id: riskId,
      indicator_type: type,
      name,
      definition,
      control_id: controlId,
      owner_id: optId(fd.get("owner_id")),
      frequency,
      unit: opt(fd.get("unit")),
      direction,
      threshold,
      created_by: user.id,
    });
    await addHistory(riskId, "indicator:created", `Added ${type} "${name}" (breach when ${direction} ${threshold}).`, { indicator_id: id }, histUser(user));
  } catch (e) {
    back(riskPath(riskId, "signals"), { error: e instanceof Error ? e.message : "Could not add the indicator." });
  }
  revalidatePath(`/risks/register/${riskId}`);
  back(riskPath(riskId, "signals"), { ok: "Indicator added." });
}

export async function recordObservationAction(fd: FormData) {
  const user = await requireUser();
  const indicatorId = reqId(fd.get("indicator_id"), "indicator");
  const returnTo = opt(fd.get("return_to")) === "monitor" ? "/risks/indicators" : null;
  let riskId = 0;
  let message = "Observation recorded.";
  try {
    const ind = await getIndicator(indicatorId);
    if (!ind) throw new Error("Indicator not found.");
    riskId = ind.risk_id;
    const { risk, actor } = await loadRiskFor(user, riskId, "view");
    if (!canEditRisk(actor, risk) && ind.owner_id !== user.id) {
      throw new Error("Only the indicator owner, the risk owner or a risk editor can record values.");
    }
    const value = Number(opt(fd.get("value")));
    if (!Number.isFinite(value) || Math.abs(value) >= 1e13) throw new Error("Enter a numeric value.");
    if (ind.unit === "%" && (value < 0 || value > 100)) throw new Error("A percentage must be between 0 and 100.");
    const observedOn = optDate(fd.get("observed_on")) ?? today();
    if (observedOn > today()) throw new Error("The observation date can't be in the future.");
    const breach = isBreach(value, ind.threshold, ind.direction);
    const obsId = await insertObservation({
      indicator_id: indicatorId,
      observed_on: observedOn,
      value,
      threshold_at: ind.threshold,
      is_breach: breach,
      note: opt(fd.get("note")),
      recorded_by: user.id,
    });
    const files = await attachFiles(fd, riskId, "observation", obsId, user.id);
    await addHistory(
      riskId,
      breach ? "indicator:breach" : "indicator:observation",
      `${ind.indicator_type} ${ind.code ?? ""} "${ind.name}": ${value}${ind.unit ?? ""} on ${observedOn} — ${breach ? `BREACH (threshold ${ind.direction} ${ind.threshold})` : "within threshold"}.${files ? ` ${files} file(s).` : ""}`,
      { indicator_id: indicatorId, observation_id: obsId, value, breach },
      histUser(user)
    );
    if (breach) {
      await requestReviews(
        [riskId],
        { source: "indicator_breach", ref: `${ind.code ?? ind.name} breached: ${value}${ind.unit ?? ""}`, href: riskPath(riskId, "signals") },
        histUser(user)
      );
      await notify({
        audience: { userIds: [risk.owner_id, ind.owner_id].filter((x): x is number => x !== null) },
        actor: actorRef(user),
        kind: "risk:indicator_breach",
        title: `${ind.indicator_type} threshold breached: "${ind.name}"`,
        body: `${value}${ind.unit ?? ""} on ${observedOn} (threshold ${ind.direction} ${ind.threshold}). Risk "${risk.title}" needs a review.`,
        severity: "warning",
        entity: { type: "risk", id: riskId, href: riskPath(riskId, "signals") },
      });
      message = "Threshold breached — a risk review has been opened and the owner notified.";
    }
  } catch (e) {
    back(returnTo ?? (riskId ? riskPath(riskId, "signals") : "/risks/indicators"), {
      error: e instanceof Error ? e.message : "Could not record the value.",
    });
  }
  revalidatePath("/risks");
  back(returnTo ?? riskPath(riskId, "signals"), { ok: message });
}

/* ─── Incidents ──────────────────────────────────────────────────── */

export async function createIncidentAction(fd: FormData) {
  const user = await requireUser();
  const actor = await actorFor(user);
  const fromRisk = optId(fd.get("from_risk_id"));
  const home = fromRisk ? riskPath(fromRisk, "signals") : "/risks/indicators?tab=incidents";
  try {
    const title = opt(fd.get("title"));
    if (!title) throw new Error("Give the incident a title.");
    const occurredOn = optDate(fd.get("occurred_on"));
    if (!occurredOn || occurredOn > today()) throw new Error("Enter the date it happened (not in the future).");
    const severity = opt(fd.get("severity")) ?? "medium";
    if (!["low", "medium", "high", "critical"].includes(severity)) throw new Error("Choose a severity.");
    const impact = opt(fd.get("impact"));
    if (!impact) throw new Error("Describe the impact.");
    const riskIds = [...new Set(fd.getAll("risk_ids").map((v) => optId(v)).filter((x): x is number => x !== null))];
    if (riskIds.length === 0) throw new Error("Link the incident to at least one risk.");
    for (const rid of riskIds) {
      const r = await getRisk(rid);
      if (!r || !canEditRisk(actor, r)) throw new Error("You can only link incidents to risks you own or edit.");
      if (r.status === "closed") throw new Error(`Risk ${r.code ?? `#${rid}`} is closed — reopen it first.`);
    }
    const incidentDept = optId(fd.get("department_id"));
    if (incidentDept !== null && !actor.fullScope && !actor.departmentIds.includes(incidentDept)) {
      throw new Error("Choose one of your own departments for the incident.");
    }
    const id = await createIncident({
      title,
      occurred_on: occurredOn,
      department_id: incidentDept,
      severity,
      impact,
      description: opt(fd.get("description")),
      risk_ids: riskIds,
      created_by: user.id,
    });
    const files = await attachFiles(fd, riskIds[0], "incident", id, user.id);
    for (const rid of riskIds) {
      await addHistory(rid, "incident:recorded", `Incident "${title}" (${severity}) on ${occurredOn} linked.${files ? ` ${files} file(s).` : ""}`, { incident_id: id }, histUser(user));
    }
    await requestReviews(riskIds, { source: "incident", ref: `Incident "${title}" on ${occurredOn}`, href: `/risks/indicators?tab=incidents#incident-${id}` }, histUser(user));
    await log(user, "risk:incident_recorded", "risk_incident", id, { risk_ids: riskIds });
  } catch (e) {
    back(home, { error: e instanceof Error ? e.message : "Could not record the incident." });
  }
  revalidatePath("/risks");
  back(home, { ok: "Incident recorded and linked. A review was opened on each linked risk." });
}

export async function incidentFollowUpAction(fd: FormData) {
  const user = await requireUser();
  const actor = await actorFor(user);
  const id = reqId(fd.get("incident_id"), "incident");
  const home = `/risks/indicators?tab=incidents`;
  let message = "Saved.";
  try {
    const inc = await getIncident(id);
    if (!inc) throw new Error("Incident not found.");
    // Changes reach only the linked risks this user may edit.
    const all = await queryAll<{ risk_id: number }>(
      `SELECT risk_id FROM risk_incident_risks WHERE incident_id = $1`,
      [id]
    );
    const mine: { id: number }[] = [];
    for (const { risk_id } of all) {
      const risk = await getRisk(risk_id);
      if (risk && canEditRisk(actor, risk)) mine.push({ id: risk_id });
    }
    if (mine.length === 0) throw new Error("You can only update incidents on risks you own or edit.");
    const op = opt(fd.get("op"));
    if (op === "status") {
      const status = opt(fd.get("status"));
      if (!status || !["open", "under_review", "closed"].includes(status)) throw new Error("Choose a status.");
      await setIncidentStatus(id, status);
      for (const r of mine) {
        await addHistory(r.id, "incident:status", `Incident "${inc.title}" is now ${status.replace("_", " ")}.`, { incident_id: id }, histUser(user));
      }
      message = "Incident status updated.";
    } else if (op === "link_capa") {
      const capaId = reqId(fd.get("capa_id"), "CAPA");
      const capa = await getCapa(capaId);
      if (!capa || !canViewCapa(actor, capa)) throw new Error("CAPA not found.");
      await setIncidentCapa(id, capaId);
      for (const r of mine) {
        await linkCapa(r.id, capaId, null, user.id);
        await addHistory(r.id, "incident:capa", `CAPA #${capaId} linked as the follow-up of incident "${inc.title}".`, { incident_id: id, capa_id: capaId }, histUser(user));
      }
      message = "CAPA linked as the follow-up.";
    } else if (op === "raise_capa") {
      const capaActor = { id: actor.id, permissions: actor.permissions, departmentIds: actor.departmentIds };
      if (!canAssignCapa(capaActor, inc.department_id)) {
        throw new Error("Only Compliance, the IBE Manager or the department's manager can raise this CAPA. Link an existing one instead.");
      }
      const capaId = await createCapa({
        title: `Incident follow-up: ${inc.title}`,
        description: `${inc.impact ?? ""}\n\nRaised from incident ${inc.code ?? `#${id}`} on ${inc.occurred_on}.`.trim(),
        severity: inc.severity as "low" | "medium" | "high" | "critical",
        department_id: inc.department_id,
        assigned_to: null,
        due_date: optDate(fd.get("due_date")),
        created_by: user.id,
      });
      await setIncidentCapa(id, capaId);
      for (const r of mine) {
        await linkCapa(r.id, capaId, null, user.id);
        await addHistory(r.id, "incident:capa", `Raised CAPA #${capaId} as the follow-up of incident "${inc.title}".`, { incident_id: id, capa_id: capaId }, histUser(user));
      }
      await log(user, "create", "capa", capaId, { from_incident: id });
      await notify({
        audience: { roles: ["compliance"] },
        actor: actorRef(user),
        kind: "capa:created",
        title: `New CAPA pending assignment: "Incident follow-up: ${inc.title}"`,
        severity: inc.severity === "critical" ? "critical" : "info",
        entity: { type: "capa", id: capaId, href: `/capa/${capaId}` },
      });
      message = "CAPA raised through the CAPA workflow and linked.";
    } else {
      throw new Error("Unknown action.");
    }
  } catch (e) {
    back(home, { error: e instanceof Error ? e.message : "Could not update the incident." });
  }
  revalidatePath("/risks");
  back(home, { ok: message });
}

/* ─── Configuration ──────────────────────────────────────────────── */

export async function saveRiskConfigAction(fd: FormData) {
  const user = await requireUser();
  if (!user.permissions.has("risk.configure")) throw new Error("Not allowed.");
  try {
    const scale = int(fd.get("scale"));
    const labels = (k: string) =>
      String(fd.get(k) ?? "")
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    const cfg: RiskConfig = {
      scale,
      moderateMin: int(fd.get("moderate_min")),
      highMin: int(fd.get("high_min")),
      criticalMin: Number(opt(fd.get("critical_min"))),
      toleranceMax: Number(opt(fd.get("tolerance_max"))),
      likelihoodLabels: labels("likelihood_labels"),
      impactLabels: labels("impact_labels"),
      reviewMonths: int(fd.get("review_months")),
    };
    const problem = configProblem(cfg);
    if (problem) throw new Error(problem);
    // A smaller matrix would strand existing ratings above the new scale.
    const tooHigh = await queryOne<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM risks
               WHERE inherent_likelihood > $1 OR inherent_impact > $1 OR target_likelihood > $1
                  OR target_impact > $1 OR residual_likelihood > $1 OR residual_impact > $1)
            + (SELECT COUNT(DISTINCT risk_id) FROM risk_assessments
               WHERE status IN ('draft','pending','returned') AND (likelihood > $1 OR impact > $1)) AS n`,
      [cfg.scale]
    );
    if ((tooHigh?.n ?? 0) > 0) {
      throw new Error(`${tooHigh!.n} risk(s) are rated above ${cfg.scale}. Reassess them before shrinking the matrix.`);
    }
    const before = await getRiskConfig();
    await saveRiskConfig(cfg, user.id);
    await log(user, "risk:config_updated", "risk_config", 1, { before, after: cfg });
  } catch (e) {
    back("/risks/settings", { error: e instanceof Error ? e.message : "Could not save." });
  }
  revalidatePath("/risks");
  back("/risks/settings", { ok: "Risk matrix settings saved." });
}
