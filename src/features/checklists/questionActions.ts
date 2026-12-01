"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canDeleteOrArchive, canEditSops, requireUser } from "@/lib/auth/guard";
import { withTransaction } from "@/lib/db";

const editSchema = z.object({
  id: z.coerce.number().int().positive(),
  question: z.string().trim().min(1),
  guidance: z.string().trim(),
  weight: z.coerce.number().int().min(1).max(10),
});

function refreshQuestions(templateId: number) {
  revalidatePath("/questions");
  revalidatePath(`/checklists/templates/${templateId}`);
  revalidatePath("/audits/new");
}

export async function editQuestionAction(formData: FormData) {
  const user = await requireUser();
  if (!canEditSops(user)) throw new Error("Not authorized.");
  const data = editSchema.parse(Object.fromEntries(formData));
  const guidance = data.guidance || null;
  const critical = formData.get("is_critical") === "on";

  const templateId = await withTransaction(async (client) => {
    const { rows: [original] } = await client.query<{
      template_id: number; question: string; guidance: string | null; weight: number;
      is_critical: boolean; is_active: boolean; has_history: boolean;
    }>(
      `SELECT template_id, question, guidance, weight, is_critical, is_active,
         CAST(CASE WHEN
           EXISTS (SELECT 1 FROM audit_question_scope WHERE checklist_item_id = $1)
           OR EXISTS (SELECT 1 FROM audit_responses WHERE item_id = $1)
           OR EXISTS (SELECT 1 FROM checklist_item_answers WHERE item_id = $1)
           OR EXISTS (SELECT 1 FROM corrective_actions WHERE source_item_id = $1)
         THEN 1 ELSE 0 END AS BIT) AS has_history
       FROM checklist_items WITH (UPDLOCK, HOLDLOCK) WHERE id = $1`, [data.id]
    );
    if (!original?.is_active) throw new Error("Choose an active question.");
    if (original.question === data.question && original.guidance === guidance &&
        original.weight === data.weight && original.is_critical === critical) return original.template_id;

    let replacementId: number | null = null;
    const values = [data.id, data.question, guidance, data.weight, critical];
    if (original.has_history) {
      await client.query("UPDATE checklist_items SET is_active = 0 WHERE id = $1", [data.id]);
      const { rows: [replacement] } = await client.query<{ id: number }>(
        `INSERT INTO checklist_items (template_id, sort_order, question, guidance, weight, is_critical, section, code)
         OUTPUT INSERTED.id
         SELECT template_id, sort_order, $2, $3, $4, $5, section, code
         FROM checklist_items WHERE id = $1`, values
      );
      replacementId = replacement.id;
      await client.query(
        `INSERT INTO check_checklist_items (check_id, checklist_item_id)
         SELECT check_id, $2 FROM check_checklist_items WHERE checklist_item_id = $1`,
        [data.id, replacementId]
      );
    } else {
      await client.query(
        `UPDATE checklist_items SET question = $2, guidance = $3, weight = $4, is_critical = $5
         WHERE id = $1`, values
      );
    }
    await client.query(
      `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id, details)
       VALUES ($1, $2, $3, 'checklist_item', $4, $5)`,
      [user.id, user.email, replacementId ? "checklist_item:revised" : "checklist_item:updated",
        data.id, JSON.stringify({ replacement_id: replacementId, template_id: original.template_id })]
    );
    return original.template_id;
  });
  refreshQuestions(templateId);
}

export async function archiveQuestionAction(itemId: number) {
  const user = await requireUser();
  if (!canDeleteOrArchive(user)) throw new Error("Not authorized.");
  z.number().int().positive().parse(itemId);
  const templateId = await withTransaction(async (client) => {
    const { rows: [item] } = await client.query<{ template_id: number }>(
      `DECLARE @archived TABLE (template_id INT);
       UPDATE checklist_items SET is_active = 0
       OUTPUT INSERTED.template_id INTO @archived WHERE id = $1 AND is_active = 1;
       SELECT template_id FROM @archived`, [itemId]
    );
    if (!item) return null;
    await client.query(
      `INSERT INTO audit_logs (user_id, user_email, action, entity, entity_id)
       VALUES ($1, $2, 'checklist_item:archived', 'checklist_item', $3)`,
      [user.id, user.email, itemId]
    );
    return item.template_id;
  });
  if (templateId !== null) refreshQuestions(templateId);
}
