import Link from "next/link";
import { PathTrail, RecordHeader } from "@/features/shell/library";
import FrameworkCoverage from "@/features/library/FrameworkCoverage";
import { idParam, loadLibraryMap } from "@/features/library/mapping";
import { notFound } from "next/navigation";
import { requirePermission, canAccessAdmin, canDeleteOrArchive, canEditSops } from "@/lib/auth/guard";
import {
  linkControlToFrameworkAction,
  linkFrameworkToDomainAction,
} from "@/features/links/actions";
import {
  linkFrameworkToSopAction,
  unlinkFrameworkFromSopAction,
} from "@/features/sops/linkActions";
import DeleteEntityButton from "@/features/admin/delete/DeleteEntityButton";
import Workspace from "@/features/shell/Workspace";
import { getFramework } from "@/features/frameworks/repository";
import { listControls } from "@/features/controls/repository";
import { toggleFrameworkAction } from "@/features/frameworks/actions";
import { queryAll, queryOne } from "@/lib/db";
import { HEALTH_LABEL, HEALTH_TONE, HEALTH_DOT } from "@/features/controls/types";

export default async function FrameworkDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sop?: string }>;
}) {
  const user = await requirePermission("grc.view");
  const { id: idStr } = await params;
  const id = Number(idStr);
  const fw = await getFramework(id);
  if (!fw) notFound();
  // The map is already filtered to what this user may see: a framework
  // outside their scope is a 404, and only SOPs they can open are listed.
  const libraryMap = await loadLibraryMap(user);
  const mapFw = libraryMap.frameworks.find((f) => f.id === id);
  if (!mapFw) notFound();
  // SOP context (the user came from that SOP) — honoured only when the SOP
  // really is linked to this framework and visible to the user.
  const requestedSop = idParam((await searchParams).sop);
  const ctxSop = requestedSop ? mapFw.sops.find((s) => s.id === requestedSop) ?? null : null;
  const controls = await listControls({ framework_id: id });
  const isAdmin = canAccessAdmin(user);
  const canLink = canEditSops(user);
  // Controls not yet under this framework — candidates for "Link control".
  const linkableControls = canLink
    ? await queryAll<{ id: number; code: string | null; name: string; framework_name: string | null }>(
        `SELECT c.id, c.code, c.name, f.name AS framework_name
         FROM controls c
         LEFT JOIN frameworks f ON f.id = c.framework_id
         WHERE c.is_active = 1 AND (c.framework_id IS NULL OR c.framework_id <> $1)
         ORDER BY CASE WHEN c.framework_id IS NULL THEN 0 ELSE 1 END,
                  CASE WHEN c.code IS NULL OR c.code = '' THEN 0 ELSE 1 END, c.code, c.name`,
        [id]
      )
    : [];

  // Lineage: which domain this framework belongs to.
  const domain = await queryOne<{ id: number; name: string }>(
    `SELECT d.id, d.name FROM domains d
     JOIN frameworks f ON f.domain_id = d.id WHERE f.id = $1`,
    [id]
  );

  // Cross-references: the same rule the SOP page and audit scoping use —
  // a SOP belongs to this framework when the framework names it
  // (frameworks.sop_id), its domain names it (domains.sop_id), or the
  // framework's domain is the SOP's home domain.
  // `direct` = linked via frameworks.sop_id, the link this page can remove.
  const FW_SOP_IDS = `SELECT s.id FROM sops s
     JOIN frameworks f ON f.id = $1
     LEFT JOIN domains d ON d.id = f.domain_id
     WHERE s.id = f.sop_id OR s.id = d.sop_id OR s.home_domain_id = f.domain_id`;
  const fwSops = await queryAll<{ id: number; code: string | null; title: string; direct: number }>(
    `SELECT s.id, s.code, s.title,
            CASE WHEN s.id = (SELECT sop_id FROM frameworks WHERE id = $1) THEN 1 ELSE 0 END AS direct
     FROM sops s WHERE s.id IN (${FW_SOP_IDS})
     ORDER BY CASE WHEN s.code IS NULL THEN 1 ELSE 0 END, s.code, s.title`,
    [id]
  );
  const fwDepartments = await queryAll<{ id: number; name: string }>(
    `SELECT DISTINCT d.id, d.name
     FROM sops s JOIN departments d ON d.id = s.department_id
     WHERE s.id IN (${FW_SOP_IDS})
     ORDER BY d.name`,
    [id]
  );

  // "Link SOP" (only while the framework names none) and "Link domain".
  const hasDirectSop = fwSops.some((s) => s.direct === 1);
  const linkableSops =
    canLink && !hasDirectSop
      ? await queryAll<{ id: number; code: string | null; title: string }>(
          `SELECT id, code, title FROM sops WHERE status <> 'archived'
           ORDER BY CASE WHEN code IS NULL THEN 1 ELSE 0 END, code, title`
        )
      : [];
  const linkableDomains = canLink
    ? await queryAll<{ id: number; name: string }>(
        `SELECT id, name FROM domains
         WHERE is_active = 1 AND id <> COALESCE((SELECT domain_id FROM frameworks WHERE id = $1), 0)
         ORDER BY name`,
        [id]
      )
    : [];

  return (
    <Workspace
      section="Compliance Library / Frameworks"
      subtitle={fw.name}
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <PathTrail
        items={[
          ...(ctxSop
            ? [{ label: `${ctxSop.code ? `${ctxSop.code} ` : ""}${ctxSop.title}`, href: `/sops/${ctxSop.id}?tab=frameworks` }]
            : [{ label: "Framework map", href: "/frameworks" }]),
          { label: fw.name },
        ]}
      />
      <RecordHeader
        code={fw.code}
        badges={
          <>
            {fw.is_active ? (
              <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium border bg-emerald-50 text-emerald-700 border-emerald-200">Active</span>
            ) : (
              <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium border bg-gray-100 text-gray-600 border-gray-200">Not active</span>
            )}
            {fw.category && <span className="text-gray-600">{fw.category}</span>}
          </>
        }
        title={fw.name}
        summary={fw.description}
        facts={[
          {
            label: "Domain",
            value: domain ? (
              <Link href={`/domains/${domain.id}`} className="text-brand-700 hover:underline">{domain.name}</Link>
            ) : "—",
          },
          { label: "Controls", value: `${fw.active_control_count} active of ${fw.control_count}` },
          { label: "Audit frequency", value: fw.audit_frequency ?? fw.review_frequency ?? "—" },
          { label: "Owner", value: fw.owner_name ?? fw.owner_label ?? "—" },
          {
            label: "Activated",
            value: fw.activated_at
              ? `${new Date(fw.activated_at).toLocaleDateString()}${fw.activated_by_name ? ` by ${fw.activated_by_name}` : ""}`
              : "Not yet",
          },
        ]}
        actions={
          <>
            {isAdmin && (
              <form action={toggleFrameworkAction}>
                <input type="hidden" name="id" value={fw.id} />
                <input type="hidden" name="activate" value={fw.is_active ? "" : "true"} />
                <button
                  type="submit"
                  className={
                    fw.is_active
                      ? "inline-flex items-center bg-white hover:bg-gray-50 text-gray-800 border border-gray-300 px-3.5 py-2 rounded-lg text-sm font-medium"
                      : "inline-flex items-center bg-brand-700 hover:bg-brand-800 text-white px-4 py-2 rounded-lg text-sm font-medium"
                  }
                >
                  {fw.is_active ? "Deactivate framework" : "Activate framework"}
                </button>
              </form>
            )}
            <span className="ml-auto">
              {canDeleteOrArchive(user) && <DeleteEntityButton entityType="framework" entityId={fw.id} label="Framework" />}
            </span>
          </>
        }
      />

      <FrameworkCoverage fw={mapFw} sopId={ctxSop?.id ?? null} />

      {/* Reference / scope panel — shown only when populated */}
      {(fw.reference_source || fw.scope) && (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 mb-4 space-y-4">
          {fw.reference_source && (
            <div>
              <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-1">
                Reference source / standard
              </div>
              <div className="text-sm text-gray-800">{fw.reference_source}</div>
            </div>
          )}
          {fw.scope && (
            <div>
              <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-1">
                Scope / main controls
              </div>
              <div className="text-sm text-gray-800 whitespace-pre-wrap">{fw.scope}</div>
            </div>
          )}
        </div>
      )}

      {canLink && (linkableSops.length > 0 || linkableDomains.length > 0) && (
        <details open className="group bg-white rounded-2xl border-2 border-brand-200 shadow-sm mb-4">
          <summary className="cursor-pointer list-none px-4 py-3 flex items-center gap-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <span className="transition-transform group-open:rotate-90 text-gray-400">▶</span>
            🔗 Link a SOP or domain to this framework
          </summary>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 px-4 pb-4 pt-3 border-t border-gray-100">
            {linkableSops.length > 0 && (
              <form action={linkFrameworkToSopAction} className="flex items-end gap-2">
                <input type="hidden" name="target_id" value={fw.id} />
                <div className="flex-1 min-w-0">
                  <label className="block text-xs font-medium text-gray-600 mb-1.5">Link SOP</label>
                  <select name="sop_id" required defaultValue="" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white">
                    <option value="" disabled>Choose a SOP…</option>
                    {linkableSops.map((s) => (
                      <option key={s.id} value={s.id}>{s.code ? `${s.code} — ` : ""}{s.title}</option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="bg-brand-700 hover:bg-brand-800 text-white px-3 py-2 rounded-lg text-sm">Link</button>
              </form>
            )}
            {linkableDomains.length > 0 && (
              <form action={linkFrameworkToDomainAction} className="flex items-end gap-2">
                <input type="hidden" name="framework_id" value={fw.id} />
                <div className="flex-1 min-w-0">
                  <label className="block text-xs font-medium text-gray-600 mb-1.5">
                    {domain ? `Move to another domain (now: ${domain.name})` : "Link domain"}
                  </label>
                  <select name="domain_id" required defaultValue="" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white">
                    <option value="" disabled>Choose a domain…</option>
                    {linkableDomains.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="bg-brand-700 hover:bg-brand-800 text-white px-3 py-2 rounded-lg text-sm">Link</button>
              </form>
            )}
          </div>
        </details>
      )}

      {/* Linked controls */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-700">
            Controls under this framework ({controls.length})
          </h3>
          <Link
            href={`/controls/new?framework=${fw.id}`}
            className="text-sm text-brand-700 hover:underline"
          >
            + Add control
          </Link>
        </div>
        {canLink && linkableControls.length > 0 && (
          <form
            action={linkControlToFrameworkAction}
            className="px-5 py-3 border-b border-gray-100 bg-gray-50 flex flex-wrap items-end gap-2"
          >
            <input type="hidden" name="framework_id" value={fw.id} />
            <div className="flex-1 min-w-[240px]">
              <label className="block text-xs font-medium text-gray-600 mb-1.5">
                Link an existing control to this framework
              </label>
              <select name="control_id" required className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white">
                {linkableControls.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code ? `${c.code} — ` : "[No ID] "}{c.name}
                    {c.framework_name ? ` (moves from: ${c.framework_name})` : " (unassigned)"}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="bg-brand-700 hover:bg-brand-800 text-white px-3 py-2 rounded-lg text-sm">
              🔗 Link control
            </button>
          </form>
        )}
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 text-xs uppercase tracking-wider">
            <tr>
              <th className="text-left px-5 py-3 font-medium">Name</th>
              <th className="text-left px-5 py-3 font-medium">Health</th>
              <th className="text-left px-5 py-3 font-medium">Links</th>
            </tr>
          </thead>
          <tbody>
            {controls.length === 0 && (
              <tr>
                <td colSpan={3} className="px-5 py-10 text-center text-gray-400">
                  No controls under this framework yet.
                </td>
              </tr>
            )}
            {controls.map((c) => (
              <tr key={c.id} className="border-t border-gray-100 hover:bg-gray-50">
                <td className="px-5 py-3">
                  <Link href={`/controls/${c.id}`} className="font-medium text-brand-700 hover:underline">
                    {c.name}
                  </Link>
                </td>
                <td className="px-5 py-3">
                  <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium border ${HEALTH_TONE[c.health_status]}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${HEALTH_DOT[c.health_status]}`} />
                    {HEALTH_LABEL[c.health_status]}
                  </span>
                </td>
                <td className="px-5 py-3 text-xs text-gray-500">
                  {c.linked_sops} SOPs · {c.linked_checks} checks · {c.open_capas} open CAPAs
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Cross-reference panels — SOPs + Departments under this framework */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
        <details className="group bg-white rounded-xl border border-gray-200 shadow-sm">
          <summary className="cursor-pointer list-none px-4 py-3 flex items-center gap-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <span className="transition-transform group-open:rotate-90 text-gray-400">▶</span>
            SOPs ({fwSops.length})
          </summary>
          <ul className="border-t border-gray-100 divide-y divide-gray-100">
            {fwSops.length === 0 && <li className="px-4 py-3 text-xs text-gray-400">No linked SOPs.</li>}
            {fwSops.map((s) => (
              <li key={s.id} className="px-4 py-2 text-sm flex items-center justify-between gap-3">
                <Link href={`/sops/${s.id}`} className="text-brand-700 hover:underline">
                  {s.title}
                </Link>
                {canLink && s.direct === 1 && (
                  <form action={unlinkFrameworkFromSopAction}>
                    <input type="hidden" name="sop_id" value={s.id} />
                    <input type="hidden" name="target_id" value={fw.id} />
                    <button type="submit" className="text-xs text-red-600 hover:underline">Unlink</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </details>
        <details className="group bg-white rounded-xl border border-gray-200 shadow-sm">
          <summary className="cursor-pointer list-none px-4 py-3 flex items-center gap-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <span className="transition-transform group-open:rotate-90 text-gray-400">▶</span>
            Departments ({fwDepartments.length})
          </summary>
          <ul className="border-t border-gray-100 divide-y divide-gray-100">
            {fwDepartments.length === 0 && <li className="px-4 py-3 text-xs text-gray-400">No linked departments.</li>}
            {fwDepartments.map((d) => (
              <li key={d.id} className="px-4 py-2 text-sm text-gray-800">{d.name}</li>
            ))}
          </ul>
        </details>
      </div>

      <Link href="/frameworks" className="inline-block mt-4 text-sm text-gray-500 hover:text-gray-700">
        ← Back to all frameworks
      </Link>
    </Workspace>
  );
}

