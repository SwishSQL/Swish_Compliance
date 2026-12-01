import "server-only";
import { queryAll } from "@/lib/db";
import { canViewSop, type SopStatus } from "@/features/sops/types";
import { canViewCapa } from "@/features/capa/workflow";
import type { CapaStatus } from "@/features/capa/types";

/**
 * The compliance chain around one record:
 *
 *   SOP → Control → Test → Checklist → Audit result → CAPA
 *
 * Given any record on that chain, find the records linked to it in each
 * step, so every record page can show the same trail and a user can walk
 * from an SOP to the CAPA its audits raised (and back).
 *
 * Relationships used — the same ones the rest of the app already relies on:
 *  - Control ↔ SOP: control_links (entity_type 'sop'), plus the SOP its
 *    framework or domain belongs to.
 *  - Control → Test: checks.control_id.
 *  - Test → Checklist: the questions linked to the test
 *    (check_checklist_items), plus the legacy checks.checklist_template_id.
 *  - Audit → Test: audit_tests; Audit → SOP: audit_sops / audits.policy_id.
 *  - CAPA → finding: (source_audit_id, source_item_id); CAPA → Control:
 *    control_links (entity_type 'capa').
 *
 * Every list is filtered for the viewer: SOPs and CAPAs with the same rule
 * as their own pages, audits with the audit page's rule. Records the viewer
 * may not open are counted as "hidden", never named.
 */

export type LinkedKind = "sop" | "control" | "test" | "checklist" | "audit" | "capa";

export type LinkedItem = {
  id: number;
  label: string;
  href: string;
  /** Short status text, e.g. "Approved", "Failing", "Closed". */
  status: string | null;
  tone: "good" | "warn" | "bad" | "neutral";
  /** Extra line, e.g. the audit date and score. */
  meta: string | null;
};

export type LinkedGroup = {
  kind: LinkedKind;
  items: LinkedItem[];
  /** Linked but not shown because the viewer may not open them. */
  hidden: number;
  /** More than the display limit exist. */
  more: number;
};

export type Viewer = {
  id: number;
  permissions: ReadonlySet<string>;
  fullScope: boolean;
  departmentIds: readonly number[];
};

type Ids = {
  sops: number[];
  controls: number[];
  tests: number[];
  checklists: number[];
  audits: number[];
  capas: number[];
};

const LIMIT = 25;

const json = (xs: number[]) => JSON.stringify(xs);

async function ids(sql: string, params: unknown[]): Promise<number[]> {
  const rows = await queryAll<{ id: number }>(sql, params);
  return [...new Set(rows.map((r) => r.id))];
}

/* ─── Steps of the chain, as id sets ─────────────────────────────── */

/** Controls linked to these SOPs (directly, or through framework / domain). */
const controlsOfSops = (sopIds: number[]) =>
  sopIds.length === 0
    ? Promise.resolve([])
    : ids(
        `SELECT c.id FROM controls c
         WHERE c.is_active = 1 AND (
           EXISTS (SELECT 1 FROM control_links cl
                   WHERE cl.control_id = c.id AND cl.entity_type = 'sop'
                     AND cl.entity_id IN (SELECT CAST(value AS INT) FROM OPENJSON($1)))
           OR EXISTS (SELECT 1 FROM sop_framework_membership sm
                      WHERE sm.framework_id = c.framework_id
                        AND sm.sop_id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))))`,
        [json(sopIds)]
      );

/** SOPs these controls belong to (the reverse of controlsOfSops). */
const sopsOfControls = (controlIds: number[]) =>
  controlIds.length === 0
    ? Promise.resolve([])
    : ids(
        `SELECT cl.entity_id AS id FROM control_links cl
         WHERE cl.entity_type = 'sop'
           AND cl.control_id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
         UNION
         SELECT sm.sop_id FROM controls c
         JOIN sop_framework_membership sm ON sm.framework_id = c.framework_id
         WHERE c.id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))`,
        [json(controlIds)]
      );

const testsOfControls = (controlIds: number[]) =>
  controlIds.length === 0
    ? Promise.resolve([])
    : ids(
        `SELECT id FROM checks
         WHERE is_active = 1 AND control_id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))`,
        [json(controlIds)]
      );

const checklistsOfTests = (testIds: number[]) =>
  testIds.length === 0
    ? Promise.resolve([])
    : ids(
        `SELECT i.template_id AS id FROM check_checklist_items cci
         JOIN checklist_items i ON i.id = cci.checklist_item_id
         WHERE cci.check_id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
         UNION
         SELECT checklist_template_id FROM checks
         WHERE checklist_template_id IS NOT NULL
           AND id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))`,
        [json(testIds)]
      );

/** Submitted / closed / in-progress audits that ran any of these tests. */
const auditsOfTests = (testIds: number[]) =>
  testIds.length === 0
    ? Promise.resolve([])
    : ids(
        `SELECT DISTINCT at.audit_id AS id FROM audit_tests at
         JOIN audits a ON a.id = at.audit_id AND a.status <> 'cancelled'
         WHERE at.check_id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))`,
        [json(testIds)]
      );

/** CAPAs raised from findings on these tests' questions in these audits,
 *  plus CAPAs linked straight to these controls. */
const capasOf = (auditIds: number[], testIds: number[], controlIds: number[]) =>
  ids(
    `SELECT ca.id FROM corrective_actions ca
     WHERE ca.source_audit_id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
       AND EXISTS (
         SELECT 1 FROM audit_tests at
         JOIN audit_question_scope cci ON cci.audit_id = at.audit_id AND cci.check_id = at.check_id
         WHERE at.audit_id = ca.source_audit_id
           AND cci.checklist_item_id = ca.source_item_id
           AND at.check_id IN (SELECT CAST(value AS INT) FROM OPENJSON($2)))
     UNION
     SELECT cl.entity_id FROM control_links cl
     WHERE cl.entity_type = 'capa'
       AND cl.control_id IN (SELECT CAST(value AS INT) FROM OPENJSON($3))`,
    [json(auditIds), json(testIds), json(controlIds)]
  );

const controlsOfTests = (testIds: number[]) =>
  testIds.length === 0
    ? Promise.resolve([])
    : ids(
        `SELECT control_id AS id FROM checks
         WHERE control_id IS NOT NULL AND id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))`,
        [json(testIds)]
      );

/** Resolve every step of the chain for one anchor record. */
async function resolveChain(kind: LinkedKind, id: number): Promise<Ids> {
  switch (kind) {
    case "sop": {
      const controls = await controlsOfSops([id]);
      const [inheritedTests, directTests] = await Promise.all([
        testsOfControls(controls),
        ids(`SELECT st.test_id AS id FROM sop_tests st JOIN checks ch ON ch.id = st.test_id
             WHERE st.sop_id = $1 AND ch.is_active = 1`, [id]),
      ]);
      const tests = [...new Set([...inheritedTests, ...directTests])];
      // Audits performed against this SOP — not every audit that happened
      // to share one of its tests with another SOP.
      const [checklists, audits] = await Promise.all([
        checklistsOfTests(tests),
        ids(
          `SELECT a.id FROM audits a
           WHERE a.status <> 'cancelled'
             AND (a.policy_id = $1
                  OR EXISTS (SELECT 1 FROM audit_sops x WHERE x.audit_id = a.id AND x.sop_id = $1))`,
          [id]
        ),
      ]);
      const capas = await capasOf(audits, tests, controls);
      return { sops: [id], controls, tests, checklists, audits, capas };
    }
    case "control": {
      const controls = [id];
      const tests = await testsOfControls(controls);
      const [sops, checklists, audits] = await Promise.all([
        sopsOfControls(controls),
        checklistsOfTests(tests),
        auditsOfTests(tests),
      ]);
      const capas = await capasOf(audits, tests, controls);
      return { sops, controls, tests, checklists, audits, capas };
    }
    case "test": {
      const tests = [id];
      const controls = await controlsOfTests(tests);
      const [inherited, direct, checklists, audits] = await Promise.all([
        sopsOfControls(controls),
        ids(`SELECT sop_id AS id FROM sop_tests WHERE test_id = $1`, [id]),
        checklistsOfTests(tests),
        auditsOfTests(tests),
      ]);
      // Only this test's findings — not every CAPA of its control.
      const capas = await capasOf(audits, tests, []);
      return { sops: [...new Set([...inherited, ...direct])], controls, tests, checklists, audits, capas };
    }
    case "checklist": {
      const tests = await ids(
        `SELECT cci.check_id AS id FROM check_checklist_items cci
         JOIN checklist_items i ON i.id = cci.checklist_item_id
         WHERE i.template_id = $1
         UNION SELECT id FROM checks WHERE checklist_template_id = $1`,
        [id]
      );
      const controls = await controlsOfTests(tests);
      const [sops, audits, capas] = await Promise.all([
        sopsOfControls(controls),
        ids(
          `SELECT a.id FROM audits a
           WHERE a.status <> 'cancelled' AND (a.template_id = $1 OR EXISTS (
             SELECT 1 FROM audit_tests at
             JOIN audit_question_scope cci ON cci.audit_id = at.audit_id AND cci.check_id = at.check_id
             JOIN checklist_items i ON i.id = cci.checklist_item_id
             WHERE at.audit_id = a.id AND i.template_id = $1))`,
          [id]
        ),
        ids(
          `SELECT ca.id FROM corrective_actions ca
           JOIN checklist_items i ON i.id = ca.source_item_id
           WHERE i.template_id = $1`,
          [id]
        ),
      ]);
      return { sops, controls, tests, checklists: [id], audits, capas };
    }
    case "audit": {
      const tests = await ids(`SELECT check_id AS id FROM audit_tests WHERE audit_id = $1`, [id]);
      const controls = await controlsOfTests(tests);
      const [sops, checklists, capas] = await Promise.all([
        ids(
          `SELECT sop_id AS id FROM audit_sops WHERE audit_id = $1
           UNION SELECT policy_id FROM audits WHERE id = $1 AND policy_id IS NOT NULL`,
          [id]
        ),
        ids(`SELECT DISTINCT i.template_id AS id FROM audit_question_scope q
             JOIN checklist_items i ON i.id = q.checklist_item_id WHERE q.audit_id = $1`, [id]),
        ids(`SELECT id FROM corrective_actions WHERE source_audit_id = $1`, [id]),
      ]);
      return { sops, controls, tests, checklists, audits: [id], capas };
    }
    case "capa": {
      const audits = await ids(
        `SELECT source_audit_id AS id FROM corrective_actions
         WHERE id = $1 AND source_audit_id IS NOT NULL`,
        [id]
      );
      // The tests in that audit that asked the failed question.
      const tests = await ids(
        `SELECT at.check_id AS id FROM corrective_actions ca
         JOIN audit_tests at ON at.audit_id = ca.source_audit_id
         JOIN check_checklist_items cci
           ON cci.check_id = at.check_id AND cci.checklist_item_id = ca.source_item_id
         WHERE ca.id = $1`,
        [id]
      );
      const linkedControls = await ids(
        `SELECT control_id AS id FROM control_links WHERE entity_type = 'capa' AND entity_id = $1`,
        [id]
      );
      const controls = [...new Set([...(await controlsOfTests(tests)), ...linkedControls])];
      const [sops, checklists] = await Promise.all([
        sopsOfControls(controls),
        ids(
          `SELECT i.template_id AS id FROM corrective_actions ca
           JOIN checklist_items i ON i.id = ca.source_item_id WHERE ca.id = $1`,
          [id]
        ),
      ]);
      return { sops, controls, tests, checklists, audits, capas: [id] };
    }
  }
}

/* ─── Display rows (with per-viewer filtering) ───────────────────── */

const SOP_TONE: Partial<Record<SopStatus, LinkedItem["tone"]>> = {
  approved: "good",
  rejected: "bad",
  archived: "neutral",
  draft: "neutral",
};
const HEALTH: Record<string, [string, LinkedItem["tone"]]> = {
  healthy: ["Healthy", "good"],
  at_risk: ["At risk", "warn"],
  failing: ["Failing", "bad"],
  unknown: ["Not measured", "neutral"],
};
const TEST_STATUS: Record<string, [string, LinkedItem["tone"]]> = {
  passing: ["Passing", "good"],
  failing: ["Failing", "bad"],
  pending_review: ["Pending review", "warn"],
  accepted_risk: ["Accepted risk", "warn"],
};
const AUDIT_STATUS: Record<string, [string, LinkedItem["tone"]]> = {
  in_progress: ["In progress", "warn"],
  submitted: ["Submitted", "neutral"],
  closed: ["Closed", "good"],
};

const titleCase = (s: string) => {
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

function group(kind: LinkedKind, all: LinkedItem[], hidden: number): LinkedGroup {
  return {
    kind,
    items: all.slice(0, LIMIT),
    hidden,
    more: Math.max(0, all.length - LIMIT),
  };
}

async function sopItems(idList: number[], viewer: Viewer): Promise<LinkedGroup> {
  if (idList.length === 0) return group("sop", [], 0);
  const rows = await queryAll<{
    id: number;
    code: string | null;
    title: string;
    version: string;
    status: SopStatus;
    created_by: number | null;
    owner_id: number | null;
    department_id: number | null;
    is_all_departments: boolean;
    department_ids: number[];
  }>(
    `SELECT s.id, s.code, s.title, s.version, s.status, s.created_by, s.owner_id,
            s.department_id, s.is_all_departments,
            COALESCE('[' + (SELECT STRING_AGG(CAST(sd.department_id AS NVARCHAR(MAX)), ',')
                            FROM sop_departments sd WHERE sd.sop_id = s.id) + ']', '[]')
              AS department_ids__json
     FROM sops s
     WHERE s.id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
     ORDER BY s.code, s.title`,
    [json(idList)]
  );
  const visible = rows.filter((r) => canViewSop(viewer, r));
  return group(
    "sop",
    visible.map((r) => ({
      id: r.id,
      label: `${r.code ? `${r.code} · ` : ""}${r.title}`,
      href: `/sops/${r.id}`,
      status: titleCase(r.status),
      tone: SOP_TONE[r.status] ?? "warn",
      meta: `Version ${r.version}`,
    })),
    rows.length - visible.length
  );
}

async function controlItems(idList: number[]): Promise<LinkedGroup> {
  if (idList.length === 0) return group("control", [], 0);
  const rows = await queryAll<{ id: number; code: string | null; name: string; health_status: string }>(
    `SELECT id, code, name, health_status FROM controls
     WHERE id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
     ORDER BY CASE WHEN code IS NULL THEN 1 ELSE 0 END, code, name`,
    [json(idList)]
  );
  return group(
    "control",
    rows.map((r) => {
      const [status, tone]: [string, LinkedItem["tone"]] =HEALTH[r.health_status] ?? [titleCase(r.health_status), "neutral"];
      return {
        id: r.id,
        label: `${r.code ? `${r.code} · ` : ""}${r.name}`,
        href: `/controls/${r.id}`,
        status,
        tone,
        meta: null,
      };
    }),
    0
  );
}

async function testItems(idList: number[]): Promise<LinkedGroup> {
  if (idList.length === 0) return group("test", [], 0);
  const rows = await queryAll<{ id: number; code: string | null; name: string; last_status: string | null }>(
    `SELECT id, code, name, last_status FROM checks
     WHERE id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
     ORDER BY CASE WHEN code IS NULL THEN 1 ELSE 0 END, code, name`,
    [json(idList)]
  );
  return group(
    "test",
    rows.map((r) => {
      const [status, tone]: [string, LinkedItem["tone"]] =r.last_status
        ? TEST_STATUS[r.last_status] ?? [titleCase(r.last_status), "neutral"]
        : ["No result yet", "neutral"];
      return {
        id: r.id,
        label: `${r.code ? `${r.code} · ` : ""}${r.name}`,
        href: `/tests/${r.id}`,
        status,
        tone,
        meta: null,
      };
    }),
    0
  );
}

async function checklistItems(idList: number[]): Promise<LinkedGroup> {
  if (idList.length === 0) return group("checklist", [], 0);
  const rows = await queryAll<{ id: number; code: string | null; name: string; questions: number }>(
    `SELECT t.id, t.code, t.name,
            (SELECT COUNT(*) FROM checklist_items i WHERE i.template_id = t.id) AS questions
     FROM checklist_templates t
     WHERE t.id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
     ORDER BY t.name`,
    [json(idList)]
  );
  return group(
    "checklist",
    rows.map((r) => ({
      id: r.id,
      label: `${r.code ? `${r.code} · ` : ""}${r.name}`,
      href: `/checklists/templates/${r.id}`,
      status: null,
      tone: "neutral" as const,
      meta: `${r.questions} question${r.questions === 1 ? "" : "s"}`,
    })),
    0
  );
}

async function auditItems(idList: number[], viewer: Viewer): Promise<LinkedGroup> {
  if (idList.length === 0) return group("audit", [], 0);
  const rows = await queryAll<{
    id: number;
    status: string;
    audit_date: string;
    score: number | null;
    department_id: number | null;
    department_name: string | null;
    auditor_id: number | null;
    assigned_to: number | null;
    auditee_id: number | null;
    reviewer_id: number | null;
    files: number;
  }>(
    `SELECT a.id, a.status, CONVERT(NVARCHAR(10), a.audit_date, 23) AS audit_date,
            CAST(a.score AS FLOAT) AS score,
            a.department_id, d.name AS department_name,
            a.auditor_id, a.assigned_to, a.auditee_id, a.reviewer_id,
            (SELECT COUNT(*) FROM audit_attachments x WHERE x.audit_id = a.id) AS files
     FROM audits a
     LEFT JOIN departments d ON d.id = a.department_id
     WHERE a.id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
     ORDER BY a.audit_date DESC, a.id DESC`,
    [json(idList)]
  );
  // Same rule as the audit page.
  const canSee = (r: (typeof rows)[number]) =>
    viewer.fullScope ||
    r.auditor_id === viewer.id ||
    r.assigned_to === viewer.id ||
    r.auditee_id === viewer.id ||
    r.reviewer_id === viewer.id ||
    (viewer.permissions.has("capa.monitor") &&
      r.department_id !== null &&
      viewer.departmentIds.includes(r.department_id));
  const visible = rows.filter(canSee);
  return group(
    "audit",
    visible.map((r) => {
      const [status, tone]: [string, LinkedItem["tone"]] =AUDIT_STATUS[r.status] ?? [titleCase(r.status), "neutral"];
      const parts = [r.audit_date];
      if (r.score !== null) parts.push(`overall ${r.score.toFixed(1)}%`);
      parts.push(r.files > 0 ? `${r.files} file${r.files === 1 ? "" : "s"}` : "no workbook");
      return {
        id: r.id,
        label: `Audit #${r.id}${r.department_name ? ` — ${r.department_name}` : ""}`,
        href: `/audits/${r.id}`,
        status,
        tone,
        meta: parts.join(" · "),
      };
    }),
    rows.length - visible.length
  );
}

async function capaItems(idList: number[], viewer: Viewer): Promise<LinkedGroup> {
  if (idList.length === 0) return group("capa", [], 0);
  const rows = await queryAll<{
    id: number;
    code: string | null;
    title: string;
    status: CapaStatus;
    severity: string | null;
    due: string | null;
    assigned_to: number | null;
    created_by: number | null;
    reviewer_id: number | null;
    department_id: number | null;
  }>(
    `SELECT id, code, title, status, severity,
            CONVERT(NVARCHAR(10), due_date, 23) AS due,
            assigned_to, created_by, reviewer_id, department_id
     FROM corrective_actions
     WHERE id IN (SELECT CAST(value AS INT) FROM OPENJSON($1))
     ORDER BY CASE WHEN status = 'closed' THEN 1 ELSE 0 END, due_date, id`,
    [json(idList)]
  );
  const visible = rows.filter((r) => canViewCapa(viewer, r));
  const today = new Date().toISOString().slice(0, 10);
  return group(
    "capa",
    visible.map((r) => {
      const closed = r.status === "closed" || r.status === "verified";
      const overdue = !closed && r.due !== null && r.due < today;
      return {
        id: r.id,
        label: `${r.code ? `${r.code} · ` : ""}${r.title}`,
        href: `/capa/${r.id}`,
        status: titleCase(r.status),
        tone: closed ? "good" : overdue ? "bad" : "warn",
        meta: [r.severity ? titleCase(r.severity) : null, r.due ? `due ${r.due}${overdue ? " (overdue)" : ""}` : null]
          .filter(Boolean)
          .join(" · ") || null,
      };
    }),
    rows.length - visible.length
  );
}

/** The whole trail for one record, in chain order. */
export async function getLinkedRecords(
  kind: LinkedKind,
  id: number,
  viewer: Viewer
): Promise<LinkedGroup[]> {
  const chain = await resolveChain(kind, id);
  return Promise.all([
    sopItems(chain.sops, viewer),
    controlItems(chain.controls),
    testItems(chain.tests),
    checklistItems(chain.checklists),
    auditItems(chain.audits, viewer),
    capaItems(chain.capas, viewer),
  ]);
}
