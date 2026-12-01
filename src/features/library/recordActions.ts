"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canDeleteOrArchive, canEditSops, requireUser } from "@/lib/auth/guard";
import { withTransaction } from "@/lib/db";
import { sopLinkScope } from "@/features/sops/linkVisibility";

const records = {
  domain: { table: "domains", path: "/domains" },
  framework: { table: "frameworks", path: "/frameworks" },
  control: { table: "controls", path: "/controls" },
  check: { table: "checks", path: "/tests" },
  checklist_template: { table: "checklist_templates", path: "/checklists/templates" },
} as const;
type Kind = keyof typeof records;

export type EditableLibraryRecord = "domain" | "framework" | "check";

export async function updateLibraryRecordAction(kind: EditableLibraryRecord, data: FormData) {
  const user = await requireUser();
  if (!canEditSops(user)) throw new Error("Not authorized.");
  if (kind !== "domain" && kind !== "framework" && kind !== "check") throw new Error("Invalid library record.");
  const id = z.coerce.number().int().positive().parse(data.get("id"));
  if (kind === "check" && !(await sopLinkScope(user, "test", id)).targetAllowed) {
    throw new Error("Not authorized for this test.");
  }
  const name = z.string().trim().min(1).max(kind === "check" ? 255 : 200).parse(data.get("name"));
  const description = z.string().trim().max(10000).parse(data.get("description")) || null;
  const { table, path } = records[kind];
  await withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE ${table} SET name = $2, description = $3 WHERE id = $1`,
      [id, name, description]
    );
    if (!updated.rowCount) throw new Error("Record not found.");
    await client.query(
      `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
       VALUES ($1, $2, 'update', $3, $4, $5)`,
      [user.id, user.email, kind, id, JSON.stringify({ name })]
    );
  });
  revalidatePath(path);
  revalidatePath(`${path}/${id}`);
}

export async function setLibraryArchiveAction(kind: Kind, id: number, archived: boolean) {
  const user = await requireUser();
  if (!canDeleteOrArchive(user)) throw new Error("Not authorized.");
  if (!Object.hasOwn(records, kind)) throw new Error("Invalid library record.");
  z.number().int().positive().parse(id);
  z.boolean().parse(archived);
  if (kind === "check" && !(await sopLinkScope(user, "test", id)).targetAllowed) {
    throw new Error("Not authorized for this test.");
  }
  const { table, path } = records[kind];
  await withTransaction(async (client) => {
    const changed = await client.query(
      `UPDATE ${table} SET is_active = $2 WHERE id = $1 AND is_active <> $2`,
      [id, !archived]
    );
    if (!changed.rowCount) return;
    await client.query(
      `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [user.id, user.email, archived ? "archive" : "restore", kind, id]
    );
  });
  revalidatePath(path);
  revalidatePath(`${path}/${id}`);
  revalidatePath("/audits/new");
}
