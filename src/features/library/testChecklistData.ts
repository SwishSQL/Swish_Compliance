import "server-only";
import { queryAll } from "@/lib/db";

export type TestQuestion = {
  item_id: number;
  item_code: string | null;
  section: string | null;
  question: string;
  weight: number;
  is_critical: boolean;
  /** Controls this question is linked to, through any test that asks it. */
  controls: { id: number; code: string | null; name: string }[];
};

export type TestChecklist = {
  template_id: number;
  template_code: string | null;
  template_name: string;
  /** "questions" = this test asks selected questions of the checklist;
   *  "whole" = the test is linked to the whole checklist (older link). */
  link: "questions" | "whole";
  questions: TestQuestion[];
};

/**
 * Every checklist linked to a test, with its questions. Two stored links:
 *  - check_checklist_items: the questions this test asks (grouped by their
 *    checklist);
 *  - checks.checklist_template_id: an older whole-checklist link, shown in
 *    full when it isn't already covered by the question links.
 * A question's controls come from the tests that ask it (checks.control_id),
 * limited to `allowedControlIds` when the user is scoped.
 */
export async function listTestChecklists(
  checkId: number,
  allowedControlIds: number[] | null
): Promise<TestChecklist[]> {
  const rows = await queryAll<{
    template_id: number;
    template_code: string | null;
    template_name: string;
    link: "questions" | "whole";
    item_id: number;
    item_code: string | null;
    section: string | null;
    question: string;
    weight: number;
    is_critical: boolean;
    sort_order: number;
  }>(
    `WITH linked AS (
       SELECT ci.template_id, ci.id AS item_id, N'questions' AS link
       FROM check_checklist_items cci JOIN checklist_items ci ON ci.id = cci.checklist_item_id AND ci.is_active = 1
       WHERE cci.check_id = $1
       UNION ALL
       SELECT ci.template_id, ci.id, N'whole'
       FROM checks ch JOIN checklist_items ci ON ci.template_id = ch.checklist_template_id AND ci.is_active = 1
       WHERE ch.id = $1
         AND NOT EXISTS (SELECT 1 FROM check_checklist_items x
                         JOIN checklist_items xi ON xi.id = x.checklist_item_id AND xi.is_active = 1
                         WHERE x.check_id = $1 AND xi.template_id = ch.checklist_template_id)
     )
     SELECT t.id AS template_id, t.code AS template_code, t.name AS template_name, l.link,
            ci.id AS item_id, ci.code AS item_code, ci.section, ci.question, ci.weight,
            ci.is_critical, ci.sort_order
     FROM linked l
     JOIN checklist_items ci ON ci.id = l.item_id
     JOIN checklist_templates t ON t.id = l.template_id AND t.is_active = 1
     ORDER BY t.name, t.id, CASE WHEN ci.section IS NULL THEN 1 ELSE 0 END, ci.section, ci.sort_order, ci.id`,
    [checkId]
  );
  if (rows.length === 0) return [];

  const itemIds = [...new Set(rows.map((r) => r.item_id))];
  const ctl = await queryAll<{ item_id: number; id: number; code: string | null; name: string }>(
    `SELECT DISTINCT cci.checklist_item_id AS item_id, c.id, c.code, c.name
     FROM check_checklist_items cci
     JOIN checks ch ON ch.id = cci.check_id
     JOIN controls c ON c.id = ch.control_id AND c.is_active = 1
     WHERE cci.checklist_item_id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))`,
    [JSON.stringify(itemIds)]
  );
  const allowed = allowedControlIds ? new Set(allowedControlIds) : null;
  const byItem = new Map<number, { id: number; code: string | null; name: string }[]>();
  for (const c of ctl) {
    if (allowed && !allowed.has(c.id)) continue;
    byItem.set(c.item_id, [...(byItem.get(c.item_id) ?? []), { id: c.id, code: c.code, name: c.name }]);
  }

  const out: TestChecklist[] = [];
  for (const r of rows) {
    let t = out.find((x) => x.template_id === r.template_id);
    if (!t) {
      t = { template_id: r.template_id, template_code: r.template_code, template_name: r.template_name, link: r.link, questions: [] };
      out.push(t);
    }
    if (t.questions.some((q) => q.item_id === r.item_id)) continue;
    t.questions.push({
      item_id: r.item_id,
      item_code: r.item_code,
      section: r.section,
      question: r.question,
      weight: Number(r.weight ?? 1),
      is_critical: !!r.is_critical,
      controls: byItem.get(r.item_id) ?? [],
    });
  }
  return out;
}
