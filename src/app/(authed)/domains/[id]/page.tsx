import { ArchiveLibraryRecord, EditLibraryRecord } from "@/features/library/RecordManagement";
import LinkedSops from "@/features/sops/LinkedSops";
import Link from "next/link";
import { RecordHeader } from "@/features/shell/library";
import { notFound } from "next/navigation";
import { requirePermission, canDeleteOrArchive, canEditSops } from "@/lib/auth/guard";
import {
  linkFrameworkToDomainAction,
  linkControlToFrameworkAction,
} from "@/features/links/actions";
import Workspace from "@/features/shell/Workspace";
import {
  getDomain,
  listFrameworksForDomain,
} from "@/features/domains/repository";
import { queryAll } from "@/lib/db";
import DeleteEntityButton from "@/features/admin/delete/DeleteEntityButton";

export default async function DomainDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("grc.view");
  const { id: idStr } = await params;
  const id = Number(idStr);
  const domain = await getDomain(id);
  if (!domain) notFound();
  const frameworks = await listFrameworksForDomain(id);

  const DOMAIN_SOP_IDS = `SELECT sop_id FROM sop_domain_membership WHERE domain_id = $1`;
  const departments = await queryAll<{ id: number; name: string }>(
    `SELECT DISTINCT d.id, d.name
     FROM sops s JOIN departments d ON d.id = s.department_id
     WHERE s.id IN (${DOMAIN_SOP_IDS})
     ORDER BY d.name`,
    [id]
  );

  const canLink = canEditSops(user);
  type FwOpt = { id: number; name: string; domain_name: string | null };
  type CtrlOpt = { id: number; code: string | null; name: string; framework_name: string | null };
  const [linkableFrameworks, linkableControls]: [FwOpt[], CtrlOpt[]] =
    canLink
      ? await Promise.all([
          queryAll<FwOpt>(
            `SELECT f.id, f.name, d.name AS domain_name
             FROM frameworks f LEFT JOIN domains d ON d.id = f.domain_id
             WHERE f.domain_id IS NULL OR f.domain_id <> $1
             ORDER BY CASE WHEN f.domain_id IS NULL THEN 0 ELSE 1 END, f.name`,
            [id]
          ),
          queryAll<CtrlOpt>(
            `SELECT c.id, c.code, c.name, f.name AS framework_name
             FROM controls c LEFT JOIN frameworks f ON f.id = c.framework_id
             WHERE c.is_active = 1 AND (f.domain_id IS NULL OR f.domain_id <> $1)
             ORDER BY CASE WHEN c.framework_id IS NULL THEN 0 ELSE 1 END,
                      CASE WHEN c.code IS NULL OR c.code = '' THEN 0 ELSE 1 END, c.code, c.name`,
            [id]
          ),
        ])
      : [[], []];

  return (
    <Workspace
      section="Compliance Library / Domains"
      subtitle={domain.name}
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <RecordHeader
        back={{ href: "/domains", label: "Domains" }}
        code={domain.code}
        badges={
          domain.is_active ? (
            <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium border bg-emerald-50 text-emerald-700 border-emerald-200">Active</span>
          ) : (
            <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium border bg-gray-100 text-gray-600 border-gray-200">Inactive</span>
          )
        }
        title={domain.name}
        summary={domain.description}
        facts={[]}
        actions={
          canDeleteOrArchive(user) ? (
            <span className="ml-auto">
              <DeleteEntityButton entityType="domain" entityId={domain.id} label="Domain" />
            </span>
          ) : undefined
        }
      />

      {/* How to audit this domain — the workbook's review guidance
          (migration 049). Only rendered for domains that carry it; hand-
          created domains have none. */}
      {(domain.review_scope_method ||
        domain.evidence_to_obtain ||
        domain.review_focus ||
        domain.how_to_verify) && (
        <details className="group bg-white rounded-2xl border border-gray-200 shadow-sm mb-4">
          <summary className="cursor-pointer list-none px-6 py-4 flex items-center gap-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 rounded-2xl">
            <span className="transition-transform group-open:rotate-90 text-gray-400">
              ▶
            </span>
            How to audit this domain
          </summary>
          <div className="px-6 pb-5 pt-1 border-t border-gray-100 space-y-4">
            {(
              [
                ["Review scope & method", domain.review_scope_method],
                ["Go to / obtain", domain.evidence_to_obtain],
                ["Review", domain.review_focus],
                ["How to verify", domain.how_to_verify],
              ] as const
            )
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label}>
                  <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-1.5">
                    {label}
                  </div>
                  <p className="text-sm text-gray-700 whitespace-pre-line leading-relaxed">
                    {value}
                  </p>
                </div>
              ))}
          </div>
        </details>
      )}

      {canDeleteOrArchive(user) && <div className="mb-3 flex justify-end"><ArchiveLibraryRecord kind="domain" id={domain.id} active={domain.is_active} /></div>}
      {canLink && <EditLibraryRecord kind="domain" record={domain} />}
      <LinkedSops kind="domain" id={domain.id} active={domain.is_active} user={user} />
      {canLink && (linkableFrameworks.length > 0 || linkableControls.length > 0) && (
        <details open className="group bg-white rounded-2xl border-2 border-brand-200 shadow-sm mb-4">
          <summary className="cursor-pointer list-none px-4 py-3 flex items-center gap-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <span className="transition-transform group-open:rotate-90 text-gray-400">▶</span>
            Link a framework or control to this domain
          </summary>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 px-4 pb-4 pt-3 border-t border-gray-100">
            {linkableFrameworks.length > 0 && (
              <form action={linkFrameworkToDomainAction} className="flex items-end gap-2">
                <input type="hidden" name="domain_id" value={domain.id} />
                <div className="flex-1 min-w-0">
                  <label className="block text-xs font-medium text-gray-600 mb-1.5">Link framework</label>
                  <select name="framework_id" required defaultValue="" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white">
                    <option value="" disabled>Choose a framework…</option>
                    {linkableFrameworks.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}{f.domain_name ? ` (moves from: ${f.domain_name})` : " (unassigned)"}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="bg-brand-700 hover:bg-brand-800 text-white px-3 py-2 rounded-lg text-sm">Link</button>
              </form>
            )}
            {frameworks.length > 0 && linkableControls.length > 0 && (
              <form action={linkControlToFrameworkAction} className="md:col-span-2 flex flex-wrap items-end gap-2">
                <input type="hidden" name="domain_id" value={domain.id} />
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-xs font-medium text-gray-600 mb-1.5">Link control</label>
                  <select name="control_id" required defaultValue="" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white">
                    <option value="" disabled>Choose a control…</option>
                    {linkableControls.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code ? `${c.code} — ` : "[No ID] "}{c.name}
                        {c.framework_name ? ` (moves from: ${c.framework_name})` : " (unassigned)"}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-xs font-medium text-gray-600 mb-1.5">Under framework</label>
                  <select name="framework_id" required defaultValue="" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white">
                    <option value="" disabled>Choose one of this domain&apos;s frameworks…</option>
                    {frameworks.map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="bg-brand-700 hover:bg-brand-800 text-white px-3 py-2 rounded-lg text-sm">Link</button>
              </form>
            )}
            {frameworks.length === 0 && (
              <p className="md:col-span-2 text-xs text-gray-400">
                Link a framework first — controls are linked to a domain through one of its frameworks.
              </p>
            )}
          </div>
        </details>
      )}

      {/* Frameworks table */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-700">
            Frameworks ({frameworks.length})
          </h3>
          <Link
            href={`/frameworks/new?domain=${domain.id}`}
            className="text-sm text-brand-700 hover:underline"
          >
            + New Framework
          </Link>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 text-xs uppercase tracking-wider">
            <tr>
              <th className="text-left px-5 py-3 font-medium">Name</th>
              <th className="text-left px-5 py-3 font-medium w-40">Category</th>
              <th className="text-left px-5 py-3 font-medium w-24">Status</th>
            </tr>
          </thead>
          <tbody>
            {frameworks.length === 0 && (
              <tr>
                <td
                  colSpan={3}
                  className="px-5 py-12 text-center text-gray-400"
                >
                  No frameworks linked to this domain yet.
                </td>
              </tr>
            )}
            {frameworks.map((fw) => (
              <tr
                key={fw.id}
                className={`border-t border-gray-100 hover:bg-gray-50 ${
                  fw.is_active ? "" : "opacity-60"
                }`}
              >
                <td className="px-5 py-3">
                  <Link
                    href={`/frameworks/${fw.id}`}
                    className="font-medium text-brand-700 hover:underline"
                  >
                    {fw.name}
                  </Link>
                  {fw.description && (
                    <div className="text-xs text-gray-500 mt-0.5 line-clamp-2">
                      {fw.description}
                    </div>
                  )}
                </td>
                <td className="px-5 py-3 text-xs text-gray-600">
                  {fw.category ?? "—"}
                </td>
                <td className="px-5 py-3">
                  {fw.is_active ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Active
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-gray-500">
                      <span className="w-1.5 h-1.5 rounded-full bg-gray-400" />
                      Inactive
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Cross-reference panel — Departments in this domain */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
        <details className="group bg-white rounded-xl border border-gray-200 shadow-sm">
          <summary className="cursor-pointer list-none px-4 py-3 flex items-center gap-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <span className="transition-transform group-open:rotate-90 text-gray-400">▶</span>
            Departments ({departments.length})
          </summary>
          <ul className="border-t border-gray-100 divide-y divide-gray-100">
            {departments.length === 0 && <li className="px-4 py-3 text-xs text-gray-400">No linked departments.</li>}
            {departments.map((d) => (
              <li key={d.id} className="px-4 py-2 text-sm text-gray-800">{d.name}</li>
            ))}
          </ul>
        </details>
      </div>
    </Workspace>
  );
}
