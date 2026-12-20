"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  requireUser,
  canCreateSops,
  can,
  type AuthUser,
} from "@/lib/auth/guard";
import { getUserScope } from "@/lib/auth/access";
import { departmentManagerIds, sopDepartmentIds } from "@/lib/auth/people";
import { execute } from "@/lib/db";
import {
  createSop,
  updateSop,
  setSopStatus,
  getSopById,
  addSopAttachments,
  countSopAttachments,
  deleteSopAttachments,
  MAX_SOP_ATTACHMENTS,
  setSopLink,
  getOpenRevision,
  createSopRevision,
  setSopRoute,
  recordSopApproval,
} from "./repository";
import {
  findTransition,
  transitionBlocker,
  isSopLocked,
  canEditSopFields,
  canManageSop,
  nextSopVersion,
  routeForAuthor,
  firstReviewStage,
  type SopActor,
  type SopStatus,
} from "./types";

/** The workflow actor: permissions + the departments the user is scoped to. */
async function sopActor(user: AuthUser): Promise<SopActor> {
  const scope = await getUserScope(user.id, user);
  return { id: user.id, permissions: user.permissions, departmentIds: scope.departmentIds };
}

/** Who reviews at a stage that isn't a whole role (department validation). */
async function stageReviewerIds(next: SopStatus, sopId: number): Promise<number[]> {
  if (next !== "pending_dept_validation") return [];
  return departmentManagerIds(await sopDepartmentIds(sopId));
}
import { notify } from "@/features/notifications/service";
import { extractAttachments, MAX_UPLOAD_BATCH_BYTES } from "@/lib/attachments";
import { eligibleUserIds } from "./acknowledgments/repository";

/** Build the notification audience + copy for a given SOP transition. */
type SopNotifPlan = {
  audience: { roles?: string[]; userIds?: number[] };
  title: string;
  body: string;
  severity: "info" | "success" | "warning" | "critical";
};

function planSopNotification(
  next: SopStatus,
  sopTitle: string,
  sopId: number,
  ownerId: number | null,
  actorName: string,
  comment: string | null,
  stageUserIds: number[] = []
): SopNotifPlan | null {
  const ownerArr = ownerId ? [ownerId] : [];
  switch (next) {
    case "pending_opex":
      return {
        audience: { roles: ["opex"] },
        title: `New SOP awaiting OPEX review: "${sopTitle}"`,
        body: `Submitted by ${actorName}. Open it to approve, return or reject.`,
        severity: "info",
      };
    case "pending_dept_validation":
      return {
        audience: { userIds: stageUserIds },
        title: `SOP awaiting your department validation: "${sopTitle}"`,
        body: `${actorName} (OPEX) prepared this SOP for your department. Validate it or return it.`,
        severity: "info",
      };
    case "rejected":
      return {
        audience: { userIds: ownerArr },
        title: `Your SOP "${sopTitle}" was rejected`,
        body: comment ? `Reason: "${comment}"` : "Open it to see the reason.",
        severity: "warning",
      };
    case "pending_compliance":
      return {
        audience: { roles: ["compliance"] },
        title: `New SOP awaiting Compliance review: "${sopTitle}"`,
        body: `Submitted by ${actorName}. Open it to approve or reject.`,
        severity: "info",
      };
    case "pending_business_excellence":
      return {
        audience: { roles: ["business_excellence"], userIds: ownerArr },
        title: `SOP forwarded to Business Excellence: "${sopTitle}"`,
        body: comment
          ? `Compliance approved with note: "${comment}"`
          : `Compliance approved and forwarded to BE.`,
        severity: "info",
      };
    case "pending_ceo":
      return {
        audience: { roles: ["ceo"], userIds: ownerArr },
        title: `SOP awaiting final CEO approval: "${sopTitle}"`,
        body: comment
          ? `Business Excellence approved with note: "${comment}"`
          : `Business Excellence approved and forwarded to the CEO.`,
        severity: "info",
      };
    case "approved":
      return {
        audience: {
          roles: ["compliance", "business_excellence", "admin"],
          userIds: ownerArr,
        },
        title: `SOP "${sopTitle}" was given final CEO approval 🎉`,
        body: comment
          ? `CEO comment: "${comment}". The SOP is now locked and active.`
          : `The SOP is now locked and active.`,
        severity: "success",
      };
    case "returned_to_dm":
      return {
        audience: { userIds: ownerArr },
        title: `Your SOP "${sopTitle}" was returned for changes`,
        body: comment ? `Reviewer comment: "${comment}"` : "Review the comment and resubmit.",
        severity: "warning",
      };
    case "returned_to_compliance":
      return {
        audience: { roles: ["compliance"], userIds: ownerArr },
        title: `SOP "${sopTitle}" was returned to Compliance`,
        body: comment
          ? `BE comment: "${comment}". Apply the changes and resubmit.`
          : `Apply the requested changes and resubmit.`,
        severity: "warning",
      };
    case "returned_to_be":
      return {
        audience: { roles: ["business_excellence"], userIds: ownerArr },
        title: `SOP "${sopTitle}" was returned to Business Excellence`,
        body: comment
          ? `CEO comment: "${comment}". Apply the changes and resubmit.`
          : `Apply the requested changes and resubmit.`,
        severity: "warning",
      };
    case "archived":
      return {
        audience: { roles: ["admin"], userIds: ownerArr },
        title: `SOP "${sopTitle}" was archived`,
        body: `${actorName} archived the SOP.`,
        severity: "info",
      };
    default:
      return null;
  }
}

/**
 * Edit notification — fire when someone saves the SOP in a returned
 * state so the OTHER side knows the rework is in progress. Quiet when
 * SOP is in a forward-flowing status (the role's own court is normal,
 * not noteworthy).
 */
type EditNotifPlan = {
  audience: { roles?: string[]; userIds?: number[] };
  title: string;
  body: string;
};

function planSopEditNotification(
  role: string,
  status: SopStatus,
  sopTitle: string,
  actorName: string,
  ownerId: number | null
): EditNotifPlan | null {
  const ownerArr = ownerId ? [ownerId] : [];
  // DM saving → ping Compliance (they're waiting for the resubmit).
  if (role === "department_manager") {
    if (status === "returned_to_dm" || status === "returned_to_compliance") {
      return {
        audience: { roles: ["compliance"] },
        title: `DM edited SOP "${sopTitle}"`,
        body: `${actorName} updated the content. Review the changes and approve or reject.`,
      };
    }
  }
  // Compliance saving in returned_to_compliance → ping the DM so they
  // see the SOP is moving even if they don't act on it themselves.
  if (role === "compliance" && status === "returned_to_compliance") {
    return {
      audience: { userIds: ownerArr },
      title: `Compliance edited your SOP "${sopTitle}"`,
      body: `${actorName} updated the content. You can review or wait for the resubmit to BE.`,
    };
  }
  return null;
}

/** Trim, drop empty strings to null, and cap at 30k characters so a single
 *  cell from an Excel paste can't blow up the form. */
const sectionField = z
  .string()
  .trim()
  .max(30000, "Section content is too long")
  .optional()
  .nullable();


/** Pull every selected department out of the multi-select, which posts
 *  one repeated "department_ids" entry per chosen department. */
function selectedDepartmentIds(formData: FormData): number[] {
  const out: number[] = [];
  for (const v of formData.getAll("department_ids")) {
    if (typeof v === "string" && v !== "") {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0) out.push(n);
    }
  }
  return Array.from(new Set(out));
}

const CreateSchema = z.object({
  code: z.string().trim().optional().nullable(),
  title: z.string().trim().min(1, "Title is required"),
  description: z.string().trim().optional().nullable(),
  version: z.string().trim().optional(),
  file_url: z.string().trim().url().optional().nullable().or(z.literal("")),
  brand_id: z.coerce.number().int().positive().optional().nullable(),
  department_id: z.coerce.number().int().positive().optional().nullable(),
  effective_date: z.string().optional().nullable(),
  review_date: z.string().optional().nullable(),
  // 10 structured sections
  purpose:                sectionField,
  scope:                  sectionField,
  process_flow:           sectionField,
  roles_responsibilities: sectionField,
  inputs_outputs:         sectionField,
  tools_forms:            sectionField,
  kpis:                   sectionField,
  ownership_review:       sectionField,
  appendices:             sectionField,
  signatures_approval:    sectionField,
});

/**
 * Every file posted under `attachment_file` (the picker allows several),
 * validated one by one, after checking the SOP would not end up with more
 * than MAX_SOP_ATTACHMENTS files.
 */
async function extractSopFiles(formData: FormData, existing: number) {
  const files = await extractAttachments(formData, "attachment_file");
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_UPLOAD_BATCH_BYTES) {
    throw new Error(
      `These files add up to more than ${Math.round(MAX_UPLOAD_BATCH_BYTES / 1024 / 1024)} MB. Upload them in smaller groups.`
    );
  }
  if (existing + files.length > MAX_SOP_ATTACHMENTS) {
    throw new Error(
      `A SOP can hold up to ${MAX_SOP_ATTACHMENTS} files. It has ${existing}; remove some before adding ${files.length} more.`
    );
  }
  return files;
}

/** The attachment ids ticked under `name` (checkboxes), as numbers. */
function idsFrom(formData: FormData, name: string): number[] {
  return formData
    .getAll(name)
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
}

/**
 * SOP creation. Per the v2 workflow, only the Department Manager (and admin
 * for support) can create SOPs, and the new SOP goes straight into the
 * Compliance team's review queue.
 */
export async function createSopAction(formData: FormData) {
  const user = await requireUser();
  if (!canCreateSops(user)) {
    throw new Error("You are not allowed to create SOPs.");
  }

  const files = await extractSopFiles(formData, 0);

  const raw = Object.fromEntries(formData.entries());
  delete (raw as Record<string, unknown>).attachment_file;

  // Normalize: turn empty strings into null so the DB stores NULL, not "".
  const blankToNull = (v: FormDataEntryValue | undefined) =>
    v === "" || v === undefined ? null : v;

  // The Brand select uses the sentinel "__function__" to mean "Brand /
  // Function" (the SOP spans every brand). The Department select uses
  // "__all__" for "All departments". Lift those into boolean flags BEFORE
  // Zod parsing so the *_id Zod number coercion never sees them.
  const brandIsFunction = raw.brand_id === "__function__";
  const isAllDepartments = raw.department_id === "__all__";
  if (brandIsFunction) (raw as Record<string, unknown>).brand_id = "";
  if (isAllDepartments) (raw as Record<string, unknown>).department_id = "";

  const parsed = CreateSchema.parse({
    ...raw,
    file_url: blankToNull(raw.file_url),
    code: blankToNull(raw.code),
    description: blankToNull(raw.description),
    brand_id: blankToNull(raw.brand_id),
    department_id: blankToNull(raw.department_id),
    effective_date: blankToNull(raw.effective_date),
    review_date: blankToNull(raw.review_date),
    purpose:                blankToNull(raw.purpose),
    scope:                  blankToNull(raw.scope),
    process_flow:           blankToNull(raw.process_flow),
    roles_responsibilities: blankToNull(raw.roles_responsibilities),
    inputs_outputs:         blankToNull(raw.inputs_outputs),
    tools_forms:            blankToNull(raw.tools_forms),
    kpis:                   blankToNull(raw.kpis),
    ownership_review:       blankToNull(raw.ownership_review),
    appendices:             blankToNull(raw.appendices),
    signatures_approval:    blankToNull(raw.signatures_approval),
  });

  // A department manager may only create SOPs for their own department(s).
  const departmentIds = selectedDepartmentIds(formData);
  if (!can(user, "sop.create_any")) {
    const scope = await getUserScope(user.id, user);
    const wanted = [...departmentIds, ...(parsed.department_id ? [parsed.department_id] : [])];
    if (isAllDepartments || wanted.length === 0 || wanted.some((d) => !scope.departmentIds.includes(d))) {
      throw new Error("You can only create SOPs for your own department(s).");
    }
  }

  const id = await createSop({
    ...parsed,
    file_url: parsed.file_url || null,
    attachments: files,
    brand_is_function: brandIsFunction,
    is_all_departments: isAllDepartments,
    department_ids: departmentIds,
    created_by: user.id,
  });

  // New SOPs are submitted on creation, to the first review stage of their
  // route (docs/RBAC.md §4): OPEX for DM / Compliance / IBE authors,
  // department validation for OPEX authors.
  const route = routeForAuthor(user);
  const firstStage = firstReviewStage(route);
  await setSopRoute(id, route);
  await setSopStatus(id, firstStage, null);
  await recordSopApproval({
    sopId: id,
    version: parsed.version ?? "1.0",
    approverId: user.id,
    approverName: user.displayName,
    approverRole: user.role,
    decision: "submit",
    from: "draft",
    to: firstStage,
    comment: null,
  });

  await execute(
    `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
     VALUES ($1, $2, 'create', 'sop', $3, $4)`,
    [
      user.id,
      user.email,
      id,
      JSON.stringify({
        title: parsed.title,
        attachments: files.map((f) => f.name),
        user_name: user.displayName,
        user_role: user.role,
      }),
    ]
  );
  await execute(
    `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
     VALUES ($1, $2, $3, 'sop', $4, $5)`,
    [
      user.id,
      user.email,
      `sop:${firstStage}`,
      id,
      JSON.stringify({
        from: "draft",
        to: firstStage,
        route,
        user_name: user.displayName,
        user_role: user.role,
      }),
    ]
  );

  // Notify the first-stage reviewers.
  const plan = planSopNotification(
    firstStage,
    parsed.title,
    id,
    user.id,
    user.displayName,
    null,
    await stageReviewerIds(firstStage, id)
  );
  if (plan) {
    await notify({
      audience: plan.audience,
      actor: { id: user.id, name: user.displayName, role: user.role },
      kind: `sop:${firstStage}`,
      title: plan.title,
      body: plan.body,
      severity: plan.severity,
      entity: { type: "sop", id, href: `/sops/${id}` },
    });
  }

  revalidatePath("/sops");
  redirect(`/sops/${id}`);
}

const UpdateSchema = z.object({
  id: z.coerce.number().int().positive(),
  code: z.string().trim().optional().nullable(),
  title: z.string().trim().min(1, "Title is required"),
  description: z.string().trim().optional().nullable(),
  file_url: z.string().trim().url().optional().nullable().or(z.literal("")),
  brand_id: z.coerce.number().int().positive().optional().nullable(),
  department_id: z.coerce.number().int().positive().optional().nullable(),
  effective_date: z.string().optional().nullable(),
  review_date: z.string().optional().nullable(),
  purpose:                sectionField,
  scope:                  sectionField,
  process_flow:           sectionField,
  roles_responsibilities: sectionField,
  inputs_outputs:         sectionField,
  tools_forms:            sectionField,
  kpis:                   sectionField,
  ownership_review:       sectionField,
  appendices:             sectionField,
  signatures_approval:    sectionField,
});

/**
 * Edit SOP content (header + the 10 sections + attachment). The status
 * is left untouched — the user picks a transition button separately if
 * they want to resubmit.
 *
 * On save we ping the other side of the workflow (DM → Compliance,
 * Compliance in returned → DM) so they're aware the rework is moving.
 * Forward-flow edits (compliance editing while in their court) stay
 * silent to avoid notification fatigue.
 */
export async function updateSopAction(formData: FormData) {
  const user = await requireUser();
  const idRaw = Number(formData.get("id"));
  if (!Number.isFinite(idRaw) || idRaw <= 0) {
    throw new Error("Invalid SOP id.");
  }
  const current = await getSopById(idRaw);
  if (!current) throw new Error("SOP not found.");
  if (!canEditSopFields(await sopActor(user), current)) {
    throw new Error(`You can't edit this SOP while it is "${current.status}".`);
  }

  const removeIds = idsFrom(formData, "remove_attachment_id");
  const existingFiles = await countSopAttachments(idRaw);
  const files = await extractSopFiles(formData, Math.max(0, existingFiles - removeIds.length));

  const raw = Object.fromEntries(formData.entries());
  delete (raw as Record<string, unknown>).attachment_file;
  delete (raw as Record<string, unknown>).remove_attachment_id;

  const blankToNull = (v: FormDataEntryValue | undefined) =>
    v === "" || v === undefined ? null : v;

  // Same sentinel handling as create — "__function__" / "__all__" become
  // boolean flags so Zod doesn't see them.
  const brandIsFunction = raw.brand_id === "__function__";
  const isAllDepartments = raw.department_id === "__all__";
  if (brandIsFunction) (raw as Record<string, unknown>).brand_id = "";
  if (isAllDepartments) (raw as Record<string, unknown>).department_id = "";

  const parsed = UpdateSchema.parse({
    ...raw,
    file_url: blankToNull(raw.file_url),
    code: blankToNull(raw.code),
    description: blankToNull(raw.description),
    brand_id: blankToNull(raw.brand_id),
    department_id: blankToNull(raw.department_id),
    effective_date: blankToNull(raw.effective_date),
    review_date: blankToNull(raw.review_date),
    purpose:                blankToNull(raw.purpose),
    scope:                  blankToNull(raw.scope),
    process_flow:           blankToNull(raw.process_flow),
    roles_responsibilities: blankToNull(raw.roles_responsibilities),
    inputs_outputs:         blankToNull(raw.inputs_outputs),
    tools_forms:            blankToNull(raw.tools_forms),
    kpis:                   blankToNull(raw.kpis),
    ownership_review:       blankToNull(raw.ownership_review),
    appendices:             blankToNull(raw.appendices),
    signatures_approval:    blankToNull(raw.signatures_approval),
  });

  await updateSop({
    id: parsed.id,
    code: parsed.code ?? null,
    title: parsed.title,
    description: parsed.description ?? null,
    file_url: parsed.file_url || null,
    brand_id: parsed.brand_id ?? null,
    department_id: parsed.department_id ?? null,
    department_ids: selectedDepartmentIds(formData),
    effective_date: parsed.effective_date ?? null,
    review_date: parsed.review_date ?? null,
    brand_is_function: brandIsFunction,
    is_all_departments: isAllDepartments,
    purpose: parsed.purpose ?? null,
    scope: parsed.scope ?? null,
    process_flow: parsed.process_flow ?? null,
    roles_responsibilities: parsed.roles_responsibilities ?? null,
    inputs_outputs: parsed.inputs_outputs ?? null,
    tools_forms: parsed.tools_forms ?? null,
    kpis: parsed.kpis ?? null,
    ownership_review: parsed.ownership_review ?? null,
    appendices: parsed.appendices ?? null,
    signatures_approval: parsed.signatures_approval ?? null,
  });
  const removedNames = await deleteSopAttachments(parsed.id, removeIds);
  await addSopAttachments(parsed.id, files, user.id);

  await execute(
    `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
     VALUES ($1, $2, 'sop:updated', 'sop', $3, $4)`,
    [
      user.id,
      user.email,
      parsed.id,
      JSON.stringify({
        user_name: user.displayName,
        user_role: user.role,
        status_at_edit: current.status,
        title_changed: current.title !== parsed.title,
        attachments_added: files.map((f) => f.name),
        attachments_removed: removedNames,
      }),
    ]
  );

  // Notify the OTHER side of the workflow so rework momentum is visible.
  const editPlan = planSopEditNotification(
    user.role,
    current.status,
    parsed.title,
    user.displayName,
    current.created_by ?? current.owner_id
  );
  if (editPlan) {
    await notify({
      audience: editPlan.audience,
      actor: { id: user.id, name: user.displayName, role: user.role },
      kind: "sop:updated",
      title: editPlan.title,
      body: editPlan.body,
      severity: "info",
      entity: { type: "sop", id: parsed.id, href: `/sops/${parsed.id}` },
    });
  }

  revalidatePath("/sops");
  revalidatePath(`/sops/${parsed.id}`);
  // Land on the SOP detail page after saving. Without this the edit
  // form re-rendered in place with zero visible change — users clicked
  // Save repeatedly (22 times in one prod session) believing it was
  // broken, while every click had in fact saved successfully.
  redirect(`/sops/${parsed.id}`);
}

export type SopFilesResult = { ok: boolean; message: string };

/**
 * Add one or more files to a SOP. Admin / Compliance / OPEX / BE and the
 * owning department manager may do this at any status (user spec
 * 2026-11-08); after approval the upload is logged as such.
 *
 * Returns a result instead of redirecting: the calling form shows the
 * message and refreshes the page (a redirect back to the same page is not
 * followed by the client router, which left the old file list on screen).
 */
export async function addSopAttachmentsAction(formData: FormData): Promise<SopFilesResult> {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  const current = await getSopById(id);
  if (!current) return { ok: false, message: "SOP not found." };
  if (!canManageSop(await sopActor(user), current)) {
    return { ok: false, message: "You don't have permission to change this SOP's files." };
  }

  let files: Awaited<ReturnType<typeof extractSopFiles>>;
  try {
    files = await extractSopFiles(formData, await countSopAttachments(id));
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "The files could not be read." };
  }
  if (files.length === 0) return { ok: false, message: "Pick at least one file to upload." };

  await addSopAttachments(id, files, user.id);
  await execute(
    `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
     VALUES ($1, $2, 'sop:attachment_added', 'sop', $3, $4)`,
    [
      user.id,
      user.email,
      id,
      JSON.stringify({
        names: files.map((f) => f.name),
        name: files.map((f) => f.name).join(", "),
        after_approval: isSopLocked(current.status),
        user_name: user.displayName,
        user_role: user.role,
      }),
    ]
  );
  revalidatePath(`/sops/${id}`);
  return {
    ok: true,
    message: `${files.length === 1 ? "1 file" : `${files.length} files`} uploaded. The upload is recorded in the history.`,
  };
}

/** Remove one file from a SOP (same rule as adding). */
export async function removeSopAttachmentAction(formData: FormData): Promise<SopFilesResult> {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  const attachmentId = Number(formData.get("attachment_id"));
  const current = await getSopById(id);
  if (!current) return { ok: false, message: "SOP not found." };
  if (!canManageSop(await sopActor(user), current)) {
    return { ok: false, message: "You don't have permission to change this SOP's files." };
  }
  if (!Number.isInteger(attachmentId) || attachmentId <= 0) return { ok: false, message: "Invalid file." };

  const removed = await deleteSopAttachments(id, [attachmentId]);
  if (removed.length === 0) return { ok: false, message: "That file is no longer attached to this SOP." };
  await execute(
    `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
     VALUES ($1, $2, 'sop:attachment_removed', 'sop', $3, $4)`,
    [
      user.id,
      user.email,
      id,
      JSON.stringify({
        name: removed[0],
        removed_name: removed[0],
        after_approval: isSopLocked(current.status),
        user_name: user.displayName,
        user_role: user.role,
      }),
    ]
  );
  revalidatePath(`/sops/${id}`);
  return { ok: true, message: `"${removed[0]}" removed. The change is recorded in the history.` };
}

/**
 * Workflow transition. Validates against the central SOP_TRANSITIONS map:
 *   - the transition must exist
 *   - the caller's role must be in the transition's allowedRoles
 *   - if the transition requires a comment, it must be present
 * The comment is persisted with the user's name and role in audit_logs.details
 * so the Approval History can render it later even if the user changes role.
 */
export async function transitionSopAction(formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  const next = formData.get("status") as SopStatus;
  const commentRaw = (formData.get("comment") ?? "").toString().trim();
  const comment = commentRaw.length > 0 ? commentRaw.slice(0, 2000) : null;

  const current = await getSopById(id);
  if (!current) throw new Error("SOP not found.");
  if (isSopLocked(current.status) && next !== "archived") {
    throw new Error("This SOP is locked. No further modifications are allowed.");
  }

  const transition = findTransition(current, next);
  if (!transition) {
    throw new Error(
      `Transition from "${current.status}" to "${next}" is not allowed.`
    );
  }
  const blocker = transitionBlocker(await sopActor(user), current, transition);
  if (blocker) throw new Error(blocker);
  if (transition.commentRequired && !comment) {
    throw new Error("A comment is required for this action.");
  }

  await setSopStatus(id, next, next === "approved" ? user.id : null);
  await recordSopApproval({
    sopId: id,
    version: current.version,
    approverId: user.id,
    approverName: user.displayName,
    approverRole: user.role,
    decision: transition.decision,
    from: current.status,
    to: next,
    comment,
  });

  // A revision replaces the version it revises once it is approved.
  if (next === "approved" && current.revision_of_id) {
    const previous = await getSopById(current.revision_of_id);
    if (previous && previous.status === "approved") {
      await setSopStatus(previous.id, "archived", null);
      await execute(
        `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
         VALUES ($1, $2, 'sop:archived', 'sop', $3, $4)`,
        [
          user.id,
          user.email,
          previous.id,
          JSON.stringify({
            from: "approved",
            to: "archived",
            user_name: user.displayName,
            user_role: user.role,
            comment: `Replaced by version ${current.version} (SOP #${id}).`,
          }),
        ]
      );
      revalidatePath(`/sops/${previous.id}`);
    }
  }

  await execute(
    `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
     VALUES ($1, $2, $3, 'sop', $4, $5)`,
    [
      user.id,
      user.email,
      `sop:${next}`,
      id,
      JSON.stringify({
        from: current.status,
        to: next,
        user_name: user.displayName,
        user_role: user.role,
        ...(comment ? { comment } : {}),
      }),
    ]
  );

  // Fan the event out to the right audience via the notification service.
  const plan = planSopNotification(
    next,
    current.title,
    id,
    current.created_by ?? current.owner_id,
    user.displayName,
    comment,
    await stageReviewerIds(next, id)
  );
  if (plan) {
    await notify({
      audience: plan.audience,
      actor: { id: user.id, name: user.displayName, role: user.role },
      kind: `sop:${next}`,
      title: plan.title,
      body: plan.body,
      severity: plan.severity,
      entity: { type: "sop", id, href: `/sops/${id}` },
    });
  }

  // On final approval, fire a SECOND notification to everyone who is
  // expected to read the new SOP and click "I've read and understood".
  // This is the acknowledgment audience: active users in the same
  // department (or all users if the SOP has no department), plus admins.
  if (next === "approved") {
    const ackTargets = await eligibleUserIds(id);
    if (ackTargets.length > 0) {
      await notify({
        audience: {
          userIds: ackTargets,
          excludeActorId: user.id,
        },
        actor: { id: user.id, name: user.displayName, role: user.role },
        kind: "sop:please_acknowledge",
        title: `📖 Please read & acknowledge: "${current.title}"`,
        body: "A new SOP is now active. Open it and confirm you've read & understood.",
        severity: "info",
        entity: { type: "sop", id, href: `/sops/${id}` },
      });
    }
  }

  revalidatePath("/sops");
  revalidatePath(`/sops/${id}`);
  revalidatePath("/my-work");
}

const LinkSchema = z.object({
  id: z.coerce.number().int().positive(),
  file_url: z
    .string()
    .trim()
    .max(2000)
    .refine((v) => v === "" || /^https?:\/\//i.test(v), "The link must start with http:// or https://"),
});

/**
 * Change only the SOP's external link. Allowed at any status — the approved
 * content stays locked — for the roles in canManageSop; audit-logged.
 */
export async function updateSopLinkAction(formData: FormData) {
  const user = await requireUser();
  const parsed = LinkSchema.safeParse({ id: formData.get("id"), file_url: formData.get("file_url") ?? "" });
  if (!parsed.success) {
    const id = Number(formData.get("id"));
    redirect(`/sops/${id}?tab=overview&error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid link.")}#files`);
  }
  const { id, file_url } = parsed.data;
  const current = await getSopById(id);
  if (!current) throw new Error("SOP not found.");
  if (!canManageSop(await sopActor(user), current)) {
    throw new Error("You don't have permission to change this SOP's link.");
  }
  const next = file_url === "" ? null : file_url;
  if (next !== current.file_url) {
    await setSopLink(id, next);
    await execute(
      `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
       VALUES ($1, $2, 'sop:link_updated', 'sop', $3, $4)`,
      [
        user.id,
        user.email,
        id,
        JSON.stringify({
          old_url: current.file_url,
          new_url: next,
          after_approval: isSopLocked(current.status),
          user_name: user.displayName,
          user_role: user.role,
        }),
      ]
    );
  }
  revalidatePath(`/sops/${id}`);
  redirect(`/sops/${id}?tab=overview&saved=link#files`);
}

/**
 * Edit an approved SOP by starting a new version: a draft copy (v1.0 →
 * v1.1) that goes through the normal approval workflow. The approved SOP
 * stays live and is archived when the new version is approved. If a new
 * version is already in progress, open that one instead of a second copy.
 */
export async function reviseSopAction(formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("id"));
  const current = await getSopById(id);
  if (!current) throw new Error("SOP not found.");
  if (current.status !== "approved") throw new Error("Only an approved SOP can get a new version.");
  if (!canManageSop(await sopActor(user), current)) {
    throw new Error("You don't have permission to start a new version of this SOP.");
  }

  const open = await getOpenRevision(id);
  if (open) redirect(`/sops/${open.id}/edit`);

  const version = nextSopVersion(current.version);
  const newId = await createSopRevision(id, version, user.id, routeForAuthor(user));
  await execute(
    `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
     VALUES ($1, $2, 'sop:revision_started', 'sop', $3, $4)`,
    [
      user.id,
      user.email,
      newId,
      JSON.stringify({
        revision_of: id,
        from_version: current.version,
        to_version: version,
        user_name: user.displayName,
        user_role: user.role,
      }),
    ]
  );
  revalidatePath("/sops");
  revalidatePath(`/sops/${id}`);
  redirect(`/sops/${newId}/edit`);
}
