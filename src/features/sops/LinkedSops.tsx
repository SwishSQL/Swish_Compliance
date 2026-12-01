import Link from "next/link";
import MultiSelect from "@/features/admin/users/MultiSelect";
import { queryAll } from "@/lib/db";
import { canEditSops, type AuthUser } from "@/lib/auth/guard";
import { linkSopsAction, unlinkSopAction } from "./linkActions";
import { SOP_LINK_TARGETS, type SopLinkKind } from "./linkTargets";
import { LINK_SOP_COLUMNS, sopLinkScope } from "./linkVisibility";
import { canViewSop, type SopRef } from "./types";

type LinkRow = SopRef & { id: number; code: string | null; title: string; direct: number };

export default async function LinkedSops({ kind, id, active, user }: {
  kind: SopLinkKind;
  id: number;
  active: boolean;
  user: AuthUser;
}) {
  const target = SOP_LINK_TARGETS[kind];
  const { scope, targetAllowed } = await sopLinkScope(user, kind, id);
  if (!targetAllowed) return null;
  const canEdit = canEditSops(user);
  const actor = { id: user.id, permissions: user.permissions, departmentIds: scope.departmentIds, fullScope: scope.full };
  const links = `SELECT ${target.sopColumn} FROM ${target.links} WHERE ${target.targetColumn} = $1${target.qualifier}`;
  const inherited = kind === "domain" || kind === "framework"
    ? `SELECT sop_id FROM sop_${kind}_membership WHERE ${target.targetColumn} = $1`
    : links;
  const [linkedRows, optionRows] = await Promise.all([
    queryAll<LinkRow>(
      `SELECT ${LINK_SOP_COLUMNS}, CASE WHEN s.id IN (${links}) THEN 1 ELSE 0 END AS direct
       FROM sops s WHERE s.id IN (${inherited}) ORDER BY s.code, s.title`, [id]
    ),
    canEdit && active ? queryAll<LinkRow>(
      `SELECT ${LINK_SOP_COLUMNS}, 0 AS direct FROM sops s
       WHERE s.status <> 'archived' AND s.id NOT IN (${links}) ORDER BY s.code, s.title`, [id]
    ) : [],
  ]);
  const linked = linkedRows.filter((sop) => canViewSop(actor, sop));
  const options = optionRows.filter((sop) => canViewSop(actor, sop));

  return (
    <section className="mb-4 space-y-3 rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-gray-900">Linked SOPs ({linked.length})</h2>
      {linked.length === 0 && <p className="text-sm text-gray-500">No linked SOPs.</p>}
      {linked.length > 0 && (
        <ul className="divide-y divide-gray-100">
          {linked.map((sop) => (
            <li key={sop.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <Link className="text-brand-700 hover:underline" href={`/sops/${sop.id}`}>
                {[sop.code, sop.title].filter(Boolean).join(" · ")}
              </Link>
              {!sop.direct && <span className="text-xs text-gray-500">Inherited</span>}
              {canEdit && !!sop.direct && (
                <form action={unlinkSopAction.bind(null, kind)}>
                  <input type="hidden" name="target_id" value={id} />
                  <input type="hidden" name="sop_id" value={sop.id} />
                  <button className="text-xs text-gray-600 hover:text-red-700">Unlink</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      {options.length > 0 && (
        <form action={linkSopsAction.bind(null, kind)} className="flex items-end gap-3">
          <input type="hidden" name="target_id" value={id} />
          <div className="flex-1">
            <MultiSelect key={linked.map((sop) => sop.id).join(",")} name="sop_id" label="Add SOPs"
              options={options.map((sop) => ({ id: sop.id, name: [sop.code, sop.title].filter(Boolean).join(" · ") }))}
              placeholder="Select one or more SOPs…" />
          </div>
          <button className="rounded-lg bg-brand-700 px-3 py-2 text-sm font-medium text-white">Link SOPs</button>
        </form>
      )}
    </section>
  );
}
