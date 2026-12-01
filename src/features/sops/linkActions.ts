"use server";

import { revalidatePath } from "next/cache";
import { canEditSops, requireUser } from "@/lib/auth/guard";
import { withTransaction } from "@/lib/db";
import { SOP_LINK_TARGETS, type SopLinkKind } from "./linkTargets";
import { LINK_SOP_COLUMNS, sopLinkScope } from "./linkVisibility";
import { canViewSop, type SopRef } from "./types";

async function setLinks(formData: FormData, kind: SopLinkKind, link: boolean) {
  const user = await requireUser();
  if (!canEditSops(user)) throw new Error("Not authorized.");
  const targetId = Number(formData.get("target_id"));
  const sopIds = [...new Set(formData.getAll("sop_id").map(Number))];
  if (!Number.isSafeInteger(targetId) || targetId <= 0 || !sopIds.length ||
      sopIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error("Choose a valid record and at least one SOP.");
  }

  const target = SOP_LINK_TARGETS[kind];
  const { scope, targetAllowed } = await sopLinkScope(user, kind, targetId);
  if (!targetAllowed) throw new Error("Not authorized for this library record.");
  const actor = { id: user.id, permissions: user.permissions, departmentIds: scope.departmentIds, fullScope: scope.full };
  await withTransaction(async (client) => {
    const item = await client.query<{ id: number; is_active: boolean }>(
      `SELECT id, is_active FROM ${target.table} WITH (UPDLOCK, HOLDLOCK) WHERE id = $1`,
      [targetId]
    );
    if (!item.rows[0] || (link && !item.rows[0].is_active)) {
      throw new Error("Choose an active library record.");
    }

    for (const id of sopIds.sort((a, b) => a - b)) {
      const { rows: [sop] } = await client.query<SopRef>(
        `SELECT ${LINK_SOP_COLUMNS} FROM sops s WITH (UPDLOCK, HOLDLOCK) WHERE s.id = $1`, [id]
      );
      if (!sop || !canViewSop(actor, sop) || (link && sop.status === "archived")) {
        throw new Error("Choose an SOP that is not archived.");
      }

      const predicate = `${target.targetColumn} = $1 AND ${target.sopColumn} = $2${target.qualifier}`;
      const columns = `${target.targetColumn}, ${target.sopColumn}${kind === "control" ? ", entity_type, created_by" : ""}`;
      const values = kind === "control" ? "$1, $2, N'sop', $3" : "$1, $2";
      const change = link
        ? await client.query(
            `INSERT INTO ${target.links} (${columns})
             SELECT ${values} WHERE NOT EXISTS (
               SELECT 1 FROM ${target.links} WITH (UPDLOCK, HOLDLOCK) WHERE ${predicate}
             )`,
            kind === "control" ? [targetId, id, user.id] : [targetId, id]
          )
        : await client.query(`DELETE FROM ${target.links} WHERE ${predicate}`, [targetId, id]);
      if (!link && (kind === "domain" || kind === "framework")) {
        await client.query(
          `UPDATE ${target.table} SET sop_id = NULL WHERE id = $1 AND sop_id = $2`, [targetId, id]
        );
      }
      if (!change.rowCount) continue;
      await client.query(
        `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
         VALUES ($1, $2, $3, 'sop', $4, $5)`,
        [user.id, user.email, `sop:${kind}_${link ? "linked" : "unlinked"}`, id,
          JSON.stringify({ [`${kind}_id`]: targetId })]
      );
    }
  });

  for (const id of sopIds) revalidatePath(`/sops/${id}`);
  revalidatePath(target.path);
  revalidatePath(`${target.path}/${targetId}`);
  revalidatePath("/audits/new");
}

export async function linkSopsAction(kind: SopLinkKind, formData: FormData) {
  if (!Object.hasOwn(SOP_LINK_TARGETS, kind)) throw new Error("Invalid library record.");
  await setLinks(formData, kind, true);
}

export async function unlinkSopAction(kind: SopLinkKind, formData: FormData) {
  if (!Object.hasOwn(SOP_LINK_TARGETS, kind)) throw new Error("Invalid library record.");
  await setLinks(formData, kind, false);
}

export async function linkDomainToSopAction(formData: FormData) {
  await setLinks(formData, "domain", true);
}

export async function unlinkDomainFromSopAction(formData: FormData) {
  await setLinks(formData, "domain", false);
}

export async function linkFrameworkToSopAction(formData: FormData) {
  await setLinks(formData, "framework", true);
}

export async function unlinkFrameworkFromSopAction(formData: FormData) {
  await setLinks(formData, "framework", false);
}
