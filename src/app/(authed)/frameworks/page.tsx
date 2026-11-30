import Link from "next/link";
import { requirePermission, canEditSops } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { listFrameworks } from "@/features/frameworks/repository";
import { getUserScope, getScopedIds } from "@/lib/auth/access";
import FilterBar from "@/features/filters/FilterBar";
import { EmptyRow, PageIntro, Pill, PrimaryLink, Register, StatusRibbon, TitleCell } from "@/features/shell/library";
import { frameworkMatches, idParam, loadLineage } from "@/features/filters/lineage";
import FrameworkMapView, { ViewSwitch } from "@/features/library/FrameworkMapView";

type Search = {
  search?: string;
  domain?: string;
  category?: string;
  status?: string;
  department?: string;
  brand?: string;
  /** "list" = the plain register; anything else = the Mapping view. */
  view?: string;
  sop?: string;
  control?: string;
};

export default async function FrameworksPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requirePermission("grc.view");
  const sp = await searchParams;
  // The Mapping view is the default way in; the plain list stays available.
  if (sp.view !== "list") return <FrameworkMapView user={user} sp={sp} />;
  const [allFrameworks, lin] = await Promise.all([listFrameworks(), loadLineage()]);
  // Access scoping: non-privileged users only see frameworks in their
  // mapped domains.
  const scope = await getUserScope(user.id, user);
  const scopedIds = await getScopedIds(scope);
  const scoped = scopedIds
    ? allFrameworks.filter((f) => scopedIds.frameworkIds.includes(f.id))
    : allFrameworks;

  // Filters (user spec 2026-11-08).
  const q = sp.search?.trim().toLowerCase();
  const filt = { domain: idParam(sp.domain), department: idParam(sp.department), brand: idParam(sp.brand) };
  const categories = [...new Set(scoped.map((f) => f.category).filter((c): c is string => !!c))].sort();
  const matching = scoped.filter(
    (f) =>
      (!q || [f.code, f.name, f.category, f.description, f.owner_name].some((v) => v?.toLowerCase().includes(q))) &&
      (!sp.category || f.category === sp.category) &&
      frameworkMatches(lin, f.id, filt)
  );
  const status = sp.status === "active" || sp.status === "inactive" ? sp.status : null;
  const frameworks = status ? matching.filter((f) => (status === "active" ? f.is_active : !f.is_active)) : matching;
  const domainOf = new Map(lin.frameworks.map((f) => [f.id, f.domain_id]));
  const domainName = new Map(lin.domains.map((d) => [d.id, d.name]));
  const qs = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) p.set(k, v);
    const str = p.toString();
    return str ? `/frameworks?${str}` : "/frameworks";
  };
  const visibleDomainIds = new Set(scoped.map((f) => domainOf.get(f.id)));

  // NOTE: the old ECS GRC bundle importer banner is gone (2026-07-07,
  // user decision). It re-imported a legacy 24-framework demo bundle
  // that conflicted with the SOP_GRC workbook GRC: clicking it created
  // duplicate domains (ECS-DOM / HR-DOM / IT-DOM), re-parented 42
  // frameworks away from their workbook domains, and injected 23
  // duplicate checklists with 383 questions. The GRC source of truth
  // is the workbook import now.

  return (
    <Workspace
      section="Compliance Library / Frameworks"
      subtitle="Frameworks"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <PageIntro
        title="Framework register"
        purpose="The compliance programmes your controls belong to. Only active frameworks are audited and reported."
        actions={
          <>
            <ViewSwitch current="list" />
            {canEditSops(user) && <PrimaryLink href="/frameworks/new">New framework</PrimaryLink>}
          </>
        }
      />

      <StatusRibbon
        noun="frameworks"
        total={matching.length}
        active={status}
        allHref={qs({ status: undefined })}
        items={[
          { key: "active", label: "Active", tone: "green", n: matching.filter((f) => f.is_active).length, href: qs({ status: "active" }) },
          { key: "inactive", label: "Not active yet", tone: "grey", n: matching.filter((f) => !f.is_active).length, href: qs({ status: "inactive" }) },
        ]}
      />

      <FilterBar
        action="/frameworks"
        search={sp.search}
        searchPlaceholder="Search by name, code, category or owner"
        hidden={{ status: status ?? undefined, view: "list" }}
        selects={[
          { name: "domain", label: "Domain", options: lin.domains.filter((d) => visibleDomainIds.has(d.id)), value: sp.domain },
          { name: "category", label: "Category", options: categories.map((c) => ({ id: c, name: c })), value: sp.category },
          { name: "department", label: "Department", options: lin.departments, value: sp.department },
          { name: "brand", label: "Brand", options: lin.brands, value: sp.brand },
        ]}
      />

      <Register footer={`Showing ${frameworks.length} of ${scoped.length} frameworks`}>
        <thead>
          <tr>
            <th>Framework</th>
            <th>Domain</th>
            <th>Owner</th>
            <th>Controls</th>
            <th>Review cycle</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {frameworks.length === 0 && <EmptyRow cols={6}>No frameworks match these filters.</EmptyRow>}
          {frameworks.map((f) => {
            const domainId = domainOf.get(f.id);
            return (
              <tr key={f.id}>
                <td>
                  <TitleCell href={`/frameworks/${f.id}`} code={f.code} title={f.name} sub={f.category ?? undefined} />
                </td>
                <td className="text-gray-700">
                  {domainId ? (
                    <Link href={`/domains/${domainId}`} className="hover:underline">{domainName.get(domainId) ?? "—"}</Link>
                  ) : (
                    <span className="text-gray-400">None</span>
                  )}
                </td>
                <td className="text-gray-700">{f.owner_name ?? f.owner_label ?? <span className="text-gray-400">—</span>}</td>
                <td className="tabular-nums text-gray-700">
                  {f.active_control_count}
                  {f.control_count !== f.active_control_count && <span className="text-gray-400"> of {f.control_count}</span>}
                </td>
                <td className="text-gray-700">{f.review_frequency ?? <span className="text-gray-400">—</span>}</td>
                <td>
                  {f.is_active ? (
                    <Pill tone="bg-emerald-50 text-emerald-700 border-emerald-200">Active</Pill>
                  ) : (
                    <Pill tone="bg-gray-100 text-gray-600 border-gray-200">Not active</Pill>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Register>
    </Workspace>
  );
}
