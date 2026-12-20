import "server-only";
import { queryAll, queryOne, execute, withTransaction } from "@/lib/db";
import type { TxClient } from "@/lib/db";
import type { Sop, SopStatus } from "./types";

const SOP_SELECT = `
  s.id, s.code, s.title, s.description, s.version, s.status, s.revision_of_id, s.workflow_route, s.file_url,
  (SELECT COUNT(*) FROM sop_attachments sa WHERE sa.sop_id = s.id) AS attachment_count,
  s.brand_id, b.name AS brand_name,
  s.department_id, d.name AS department_name,
  s.owner_id, u_o.display_name AS owner_name,
  s.created_by, u_c.display_name AS created_by_name,
  s.approved_by, u_a.display_name AS approved_by_name,
  s.approved_at, s.effective_date, s.review_date, s.created_at, s.updated_at,
  s.brand_is_function, s.is_all_departments,
  s.purpose, s.scope, s.process_flow, s.roles_responsibilities,
  s.inputs_outputs, s.tools_forms, s.kpis,
  s.ownership_review, s.appendices, s.signatures_approval,
  -- Every department this SOP applies to (migration 052). department_id
  -- above is still the first of these, kept for the joins and scope walks
  -- that predate the junction.
  COALESCE(
    '[' + (SELECT STRING_AGG(CAST(sd.department_id AS NVARCHAR(MAX)), ',')
                  WITHIN GROUP (ORDER BY dep.name)
             FROM sop_departments sd JOIN departments dep ON dep.id = sd.department_id
             WHERE sd.sop_id = s.id) + ']',
    '[]'
  ) AS department_ids__json,
  COALESCE(
    '[' + (SELECT STRING_AGG('"' + STRING_ESCAPE(CAST(dep.name AS NVARCHAR(MAX)), 'json') + '"', ',')
                  WITHIN GROUP (ORDER BY dep.name)
             FROM sop_departments sd JOIN departments dep ON dep.id = sd.department_id
             WHERE sd.sop_id = s.id) + ']',
    '[]'
  ) AS department_names__json
FROM sops s
LEFT JOIN brands       b   ON b.id   = s.brand_id
LEFT JOIN departments  d   ON d.id   = s.department_id
LEFT JOIN users        u_o ON u_o.id = s.owner_id
LEFT JOIN users        u_c ON u_c.id = s.created_by
LEFT JOIN users        u_a ON u_a.id = s.approved_by
`;

export type ListFilters = {
  status?: SopStatus;
  search?: string;
  brandId?: number;
  departmentId?: number;
  limit?: number;
  offset?: number;
};

export async function listSops(f: ListFilters = {}): Promise<{ rows: Sop[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (f.status) {
    params.push(f.status);
    conditions.push(`s.status = $${params.length}`);
  }
  if (f.search) {
    params.push(`%${f.search}%`);
    conditions.push(`(s.title LIKE $${params.length} OR s.code LIKE $${params.length})`);
  }
  if (f.brandId) {
    params.push(f.brandId);
    conditions.push(`s.brand_id = $${params.length}`);
  }
  if (f.departmentId) {
    params.push(f.departmentId);
    // Matches any of the SOP's departments, not just the first — the
    // junction was backfilled from department_id, so single-department
    // SOPs behave exactly as they did before migration 052.
    conditions.push(
      `EXISTS (SELECT 1 FROM sop_departments sd
                WHERE sd.sop_id = s.id AND sd.department_id = $${params.length})`
    );
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const limit = f.limit ?? 50;
  const offset = f.offset ?? 0;
  params.push(limit, offset);

  const rows = await queryAll<Sop>(
    `SELECT ${SOP_SELECT} ${where}
     ORDER BY s.updated_at DESC
     OFFSET $${params.length} ROWS FETCH NEXT $${params.length - 1} ROWS ONLY`,
    params
  );

  const totalRow = await queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM sops s ${where}`,
    params.slice(0, params.length - 2)
  );

  return { rows, total: totalRow?.total ?? 0 };
}

export async function getSopById(id: number): Promise<Sop | undefined> {
  return queryOne<Sop>(`SELECT ${SOP_SELECT} WHERE s.id = $1`, [id]);
}

export type CreateSopInput = {
  code?: string | null;
  title: string;
  description?: string | null;
  version?: string;
  file_url?: string | null;
  /** Files to attach on creation (sop_attachments, migration 011). */
  attachments?: NewSopAttachment[];
  brand_id?: number | null;
  department_id?: number | null;
  /** Every department this SOP applies to (migration 052). */
  department_ids?: number[];
  owner_id?: number | null;
  effective_date?: string | null;
  review_date?: string | null;
  created_by: number;
  // Scope flags (migration 020) — TRUE overrides the corresponding _id.
  brand_is_function?: boolean;
  is_all_departments?: boolean;
  // 10 structured sections - all optional
  purpose?: string | null;
  scope?: string | null;
  process_flow?: string | null;
  roles_responsibilities?: string | null;
  inputs_outputs?: string | null;
  tools_forms?: string | null;
  kpis?: string | null;
  ownership_review?: string | null;
  appendices?: string | null;
  signatures_approval?: string | null;
};

/**
 * Which departments a SOP applies to, resolved from the multi-select.
 *
 * `is_all_departments` already means "every department, including ones
 * added later", so it wins outright and leaves the junction empty rather
 * than freezing today's list into it. Otherwise the junction holds the
 * chosen departments, and `department_id` mirrors the first of them so
 * every pre-existing join and scope walk keeps resolving.
 */
function resolveDepartments(input: {
  is_all_departments?: boolean;
  department_ids?: number[];
  department_id?: number | null;
}): { departmentId: number | null; departmentIds: number[] } {
  if (input.is_all_departments) return { departmentId: null, departmentIds: [] };

  const ids = Array.from(
    new Set((input.department_ids ?? []).filter((n) => Number.isInteger(n) && n > 0))
  );
  // Callers that predate the multi-select still send a single id.
  if (ids.length === 0 && input.department_id != null) ids.push(input.department_id);

  return { departmentId: ids[0] ?? null, departmentIds: ids };
}

/** Rewrite a SOP's department links inside an existing transaction. */
async function replaceSopDepartments(
  client: TxClient,
  sopId: number,
  departmentIds: number[]
): Promise<void> {
  await client.query(`DELETE FROM sop_departments WHERE sop_id = $1`, [sopId]);
  for (const departmentId of departmentIds) {
    await client.query(
      `IF NOT EXISTS (SELECT 1 FROM sop_departments WHERE sop_id = $1 AND department_id = $2)
         INSERT INTO sop_departments (sop_id, department_id) VALUES ($1, $2)`,
      [sopId, departmentId]
    );
  }
}

export async function createSop(input: CreateSopInput): Promise<number> {
  // brand_id is meaningless when brand_is_function is true (the SOP spans
  // every brand); same logic for is_all_departments. Force the *_id columns
  // to NULL in those cases so the data on disk doesn't disagree with the
  // semantic flag.
  const brandId = input.brand_is_function ? null : input.brand_id ?? null;
  const { departmentId, departmentIds } = resolveDepartments(input);

  return withTransaction(async (client) => {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO sops
        (code, title, description, version, status, file_url,
         brand_id, department_id, owner_id, created_by, effective_date, review_date,
         brand_is_function, is_all_departments,
         purpose, scope, process_flow, roles_responsibilities,
         inputs_outputs, tools_forms, kpis,
         ownership_review, appendices, signatures_approval)
       OUTPUT INSERTED.id
       VALUES ($1, $2, $3, $4, 'draft', $5, $6, $7, $8, $9, $10, $11,
               $12, $13,
               $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
      [
        input.code ?? null,
        input.title,
        input.description ?? null,
        input.version ?? "1.0",
        input.file_url ?? null,
        brandId,
        departmentId,
        input.owner_id ?? input.created_by,
        input.created_by,
        input.effective_date ?? null,
        input.review_date ?? null,
        input.brand_is_function ?? false,
        input.is_all_departments ?? false,
        input.purpose ?? null,
        input.scope ?? null,
        input.process_flow ?? null,
        input.roles_responsibilities ?? null,
        input.inputs_outputs ?? null,
        input.tools_forms ?? null,
        input.kpis ?? null,
        input.ownership_review ?? null,
        input.appendices ?? null,
        input.signatures_approval ?? null,
      ]
    );
    const sopId = rows[0].id;
    await replaceSopDepartments(client, sopId, departmentIds);
    await insertSopAttachments(client, sopId, input.attachments ?? [], input.created_by);
    return sopId;
  });
}

export type UpdateSopInput = {
  id: number;
  code?: string | null;
  title: string;
  description?: string | null;
  file_url?: string | null;
  brand_id?: number | null;
  department_id?: number | null;
  /** Every department this SOP applies to (migration 052). */
  department_ids?: number[];
  owner_id?: number | null;
  effective_date?: string | null;
  review_date?: string | null;
  brand_is_function?: boolean;
  is_all_departments?: boolean;
  purpose?: string | null;
  scope?: string | null;
  process_flow?: string | null;
  roles_responsibilities?: string | null;
  inputs_outputs?: string | null;
  tools_forms?: string | null;
  kpis?: string | null;
  ownership_review?: string | null;
  appendices?: string | null;
  signatures_approval?: string | null;
};

/**
 * In-place edit of an SOP's content (title, description, 10 sections,
 * brand/dept/scope flags, dates, file URL). Status is NOT touched —
 * workflow stays driven by setSopStatus/transitionSopAction. Files live in
 * sop_attachments and are added / removed separately.
 */
export async function updateSop(input: UpdateSopInput): Promise<void> {
  const brandId = input.brand_is_function ? null : input.brand_id ?? null;
  const { departmentId, departmentIds } = resolveDepartments(input);

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE sops SET
         code                   = $2,
         title                  = $3,
         description            = $4,
         file_url               = $5,
         brand_id               = $6,
         department_id          = $7,
         owner_id               = COALESCE(CAST($8 AS INT), owner_id),
         effective_date         = $9,
         review_date            = $10,
         brand_is_function      = $11,
         is_all_departments     = $12,
         purpose                = $13,
         scope                  = $14,
         process_flow           = $15,
         roles_responsibilities = $16,
         inputs_outputs         = $17,
         tools_forms            = $18,
         kpis                   = $19,
         ownership_review       = $20,
         appendices             = $21,
         signatures_approval    = $22
       WHERE id = $1`,
      [
        input.id,
        input.code ?? null,
        input.title,
        input.description ?? null,
        input.file_url ?? null,
        brandId,
        departmentId,
        input.owner_id ?? null,
        input.effective_date ?? null,
        input.review_date ?? null,
        input.brand_is_function ?? false,
        input.is_all_departments ?? false,
        input.purpose ?? null,
        input.scope ?? null,
        input.process_flow ?? null,
        input.roles_responsibilities ?? null,
        input.inputs_outputs ?? null,
        input.tools_forms ?? null,
        input.kpis ?? null,
        input.ownership_review ?? null,
        input.appendices ?? null,
        input.signatures_approval ?? null,
      ]
    );
    await replaceSopDepartments(client, input.id, departmentIds);
  });
}

/* ─── Files (sop_attachments, migration 011) ─────────────────────── */

/** A validated upload, as produced by extractAttachments(). */
export type NewSopAttachment = { dataUrl: string; name: string; mime: string; size: number };

/** A SOP file without its content (the list on the SOP page). */
export type SopAttachment = {
  id: number;
  sop_id: number;
  file_name: string;
  file_mime: string | null;
  file_size: number | null;
  uploaded_by: number | null;
  uploaded_by_name: string | null;
  uploaded_at: string;
};

/** Most files one SOP may hold (each up to 10 MB). */
export const MAX_SOP_ATTACHMENTS = 30;

async function insertSopAttachments(
  client: TxClient,
  sopId: number,
  files: NewSopAttachment[],
  userId: number | null
): Promise<number[]> {
  const ids: number[] = [];
  for (const f of files) {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO sop_attachments (sop_id, file_name, file_mime, file_size, data_url, uploaded_by)
       OUTPUT INSERTED.id
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [sopId, f.name.slice(0, 400), f.mime.slice(0, 200), f.size, f.dataUrl, userId]
    );
    ids.push(rows[0].id);
  }
  return ids;
}

/** Add files to a SOP, all or none. */
export async function addSopAttachments(
  sopId: number,
  files: NewSopAttachment[],
  userId: number
): Promise<number[]> {
  if (files.length === 0) return [];
  return withTransaction((client) => insertSopAttachments(client, sopId, files, userId));
}

/** A SOP's files, oldest first, without their content. */
export async function listSopAttachments(sopId: number): Promise<SopAttachment[]> {
  return queryAll<SopAttachment>(
    `SELECT a.id, a.sop_id, a.file_name, a.file_mime, a.file_size, a.uploaded_by,
            u.display_name AS uploaded_by_name, a.uploaded_at
     FROM sop_attachments a
     LEFT JOIN users u ON u.id = a.uploaded_by
     WHERE a.sop_id = $1
     ORDER BY a.uploaded_at, a.id`,
    [sopId]
  );
}

export async function countSopAttachments(sopId: number): Promise<number> {
  const row = await queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sop_attachments WHERE sop_id = $1`,
    [sopId]
  );
  return row?.n ?? 0;
}

/** One file with its content (the download route). */
export async function getSopAttachment(
  id: number
): Promise<(SopAttachment & { data_url: string }) | undefined> {
  return queryOne(
    `SELECT a.id, a.sop_id, a.file_name, a.file_mime, a.file_size, a.uploaded_by,
            NULL AS uploaded_by_name, a.uploaded_at, a.data_url
     FROM sop_attachments a WHERE a.id = $1`,
    [id]
  );
}

/** Remove files of one SOP. Returns the names of the files removed. */
export async function deleteSopAttachments(sopId: number, ids: number[]): Promise<string[]> {
  if (ids.length === 0) return [];
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ file_name: string }>(
      `DELETE FROM sop_attachments
       OUTPUT DELETED.file_name
       WHERE sop_id = $1 AND id = ANY($2::int[])`,
      [sopId, ids]
    );
    return rows.map((r) => r.file_name);
  });
}

export type SopEvent = {
  id: number;
  action: string;
  user_email: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
};

/** Workflow / change history for a SOP, read from audit_logs. */
export async function listSopEvents(sopId: number): Promise<SopEvent[]> {
  return queryAll<SopEvent>(
    `SELECT TOP (100) id, action, user_email, details AS details__json, created_at
     FROM audit_logs
     WHERE entity = 'sop' AND entity_id = $1
     ORDER BY created_at DESC`,
    [sopId]
  );
}

/** Change only the external link (allowed at any status; see canManageSop). */
export async function setSopLink(id: number, url: string | null): Promise<void> {
  await execute(`UPDATE sops SET file_url = $1 WHERE id = $2`, [url, id]);
}

/** The open (not yet approved/archived) revision of an approved SOP, if any. */
export async function getOpenRevision(
  sopId: number
): Promise<{ id: number; version: string; status: SopStatus } | undefined> {
  return queryOne(
    `SELECT TOP (1) id, version, status FROM sops
     WHERE revision_of_id = $1 AND status NOT IN ('approved', 'archived', 'rejected')
     ORDER BY id DESC`,
    [sopId]
  );
}

/**
 * Start a new version of an approved SOP: a draft copy of its content,
 * departments, file and link, with the next minor version number. The
 * approved SOP is untouched and stays live until the copy is approved.
 */
export async function createSopRevision(
  sopId: number,
  version: string,
  userId: number,
  route: string
): Promise<number> {
  return withTransaction(async (tx) => {
    const res = await tx.query<{ id: number }>(
      `INSERT INTO sops
         (code, title, description, version, status, file_url, brand_id, department_id,
          owner_id, created_by, effective_date, review_date,
          purpose, scope, process_flow, roles_responsibilities, inputs_outputs,
          tools_forms, kpis, ownership_review, appendices, signatures_approval,
          brand_is_function, is_all_departments, home_domain_id, revision_of_id, workflow_route)
       OUTPUT INSERTED.id
       SELECT code, title, description, $2, 'draft', file_url, brand_id, department_id,
              owner_id, $3, effective_date, review_date,
              purpose, scope, process_flow, roles_responsibilities, inputs_outputs,
              tools_forms, kpis, ownership_review, appendices, signatures_approval,
              brand_is_function, is_all_departments, home_domain_id, id, $4
       FROM sops WHERE id = $1`,
      [sopId, version, userId, route]
    );
    const newId = res.rows[0].id;
    await tx.query(
      `INSERT INTO sop_departments (sop_id, department_id)
       SELECT $1, department_id FROM sop_departments WHERE sop_id = $2`,
      [newId, sopId]
    );
    // The new version starts with the same files; changing them there
    // leaves the approved version's files as they are.
    await tx.query(
      `INSERT INTO sop_attachments (sop_id, file_name, file_mime, file_size, data_url, uploaded_by, uploaded_at)
       SELECT $1, file_name, file_mime, file_size, data_url, uploaded_by, uploaded_at
       FROM sop_attachments WHERE sop_id = $2
       ORDER BY uploaded_at, id`,
      [newId, sopId]
    );
    return newId;
  });
}

export async function setSopStatus(
  id: number,
  status: SopStatus,
  approverId: number | null
): Promise<void> {
  if (status === "approved") {
    await execute(
      `UPDATE sops SET status = 'approved', approved_by = $1, approved_at = SYSUTCDATETIME() WHERE id = $2`,
      [approverId, id]
    );
  } else {
    await execute(`UPDATE sops SET status = $1 WHERE id = $2`, [status, id]);
  }
}

/** Set the approval route of a new SOP (migration 007). */
export async function setSopRoute(id: number, route: string): Promise<void> {
  await execute(`UPDATE sops SET workflow_route = $1 WHERE id = $2`, [route, id]);
}

export type SopApproval = {
  id: number;
  sop_id: number;
  sop_version: string | null;
  approver_id: number | null;
  approver_name: string | null;
  approver_role: string | null;
  decision: string;
  from_status: string;
  to_status: string;
  comment: string | null;
  decided_at: string;
};

/** One row per approval decision (docs/RBAC.md §4). */
export async function recordSopApproval(input: {
  sopId: number;
  version: string | null;
  approverId: number;
  approverName: string;
  approverRole: string;
  decision: string;
  from: string;
  to: string;
  comment: string | null;
}): Promise<void> {
  await execute(
    `INSERT INTO sop_approvals
       (sop_id, sop_version, approver_id, approver_name, approver_role, decision, from_status, to_status, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      input.sopId,
      input.version,
      input.approverId,
      input.approverName,
      input.approverRole,
      input.decision,
      input.from,
      input.to,
      input.comment,
    ]
  );
}

export async function listSopApprovals(sopId: number): Promise<SopApproval[]> {
  return queryAll<SopApproval>(
    `SELECT id, sop_id, sop_version, approver_id, approver_name, approver_role, decision,
            from_status, to_status, comment, decided_at
     FROM sop_approvals WHERE sop_id = $1 ORDER BY decided_at, id`,
    [sopId]
  );
}
