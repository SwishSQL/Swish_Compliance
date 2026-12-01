import "server-only";
import { getScopedIds, getUserScope } from "@/lib/auth/access";
import type { AuthUser } from "@/lib/auth/guard";
import { queryOne } from "@/lib/db";
import type { SopLinkKind } from "./linkTargets";

export const LINK_SOP_COLUMNS = `s.id, s.code, s.title, s.status, s.created_by, s.owner_id,
  s.department_id, s.is_all_departments, s.workflow_route,
  COALESCE((SELECT '[' + STRING_AGG(CAST(sd.department_id AS NVARCHAR(MAX)), ',') + ']'
            FROM sop_departments sd WHERE sd.sop_id = s.id), '[]') AS department_ids__json`;

export async function sopLinkScope(user: AuthUser, kind: SopLinkKind, id: number) {
  const scope = await getUserScope(user.id, user);
  const ids = await getScopedIds(scope);
  if (!ids) return { scope, targetAllowed: true };
  if (kind === "domain") return { scope, targetAllowed: ids.domainIds.includes(id) };
  if (kind === "framework") return { scope, targetAllowed: ids.frameworkIds.includes(id) };
  if (kind === "control") return { scope, targetAllowed: ids.controlIds.includes(id) };
  const test = await queryOne<{ control_id: number | null }>(
    "SELECT control_id FROM checks WHERE id = $1", [id]
  );
  return { scope, targetAllowed: test?.control_id != null && ids.controlIds.includes(test.control_id) };
}
