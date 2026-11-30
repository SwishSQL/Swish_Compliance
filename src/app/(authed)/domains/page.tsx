import { requirePermission, canEditSops, canDeleteOrArchive } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import {
  listDomains,
  listFrameworksByDomain,
  listSopsByDomain,
} from "@/features/domains/repository";
import { getUserScope } from "@/lib/auth/access";
import DomainAccordionGrid from "@/features/domains/DomainAccordionGrid";
import FilterBar from "@/features/filters/FilterBar";
import { PageIntro, PrimaryLink, StatusRibbon } from "@/features/shell/library";
import { domainMatches, idParam, loadLineage } from "@/features/filters/lineage";

type Search = { search?: string; status?: string; department?: string; brand?: string };

export default async function DomainsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requirePermission("grc.view");
  const sp = await searchParams;
  const [allDomains, frameworksByDomain, sopsByDomain, lin] = await Promise.all([
    listDomains(true),
    listFrameworksByDomain(),
    listSopsByDomain(),
    loadLineage(),
  ]);

  // Access scoping: non-privileged users only see their mapped domains.
  const scope = await getUserScope(user.id, user);
  const scoped = scope.full
    ? allDomains
    : allDomains.filter((d) => scope.domainIds.includes(d.id));

  // Filters (user spec 2026-11-08). Inactive domains were never listed;
  // they show only when "Inactive" or "Any status" is picked.
  const status = sp.status === "inactive" ? "inactive" : sp.status === "all" ? "all" : "active";
  const q = sp.search?.trim().toLowerCase();
  const filt = { department: idParam(sp.department), brand: idParam(sp.brand) };
  const matching = scoped.filter(
    (d) =>
      (!q || [d.code, d.name, d.description].some((v) => v?.toLowerCase().includes(q))) &&
      domainMatches(lin, d.id, filt)
  );
  const domains = matching.filter((d) => status === "all" || (status === "active" ? d.is_active : !d.is_active));
  const qs = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) p.set(k, v);
    const str = p.toString();
    return str ? `/domains?${str}` : "/domains";
  };

  // Assemble each domain's expand-in-place data once here, server-side,
  // so DomainAccordionGrid only ever renders — it never fetches.
  const domainsWithDetail = domains.map((d) => {
    const sops = sopsByDomain.get(d.id) ?? [];
    const departments = [
      ...new Map(
        sops
          .filter((s) => s.department_id != null)
          .map((s) => [s.department_id as number, { id: s.department_id as number, name: s.department_name! }])
      ).values(),
    ].sort((a, b) => a.name.localeCompare(b.name));

    return {
      ...d,
      frameworks: frameworksByDomain.get(d.id) ?? [],
      sops,
      departments,
    };
  });

  return (
    <Workspace
      section="Compliance Library / Domains"
      subtitle="Domains"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <PageIntro
        title="Domains"
        purpose="Areas of responsibility. Each groups the frameworks, SOPs and departments it covers — open one to see them."
        actions={canEditSops(user) ? <PrimaryLink href="/domains/new">New domain</PrimaryLink> : undefined}
      />

      <StatusRibbon
        noun="domains"
        total={matching.length}
        active={status === "all" ? null : status}
        allHref={qs({ status: "all" })}
        items={[
          { key: "active", label: "Active", tone: "green", n: matching.filter((d) => d.is_active).length, href: qs({ status: undefined }) },
          { key: "inactive", label: "Inactive", tone: "grey", n: matching.filter((d) => !d.is_active).length, href: qs({ status: "inactive" }) },
        ]}
      />

      <FilterBar
        action="/domains"
        search={sp.search}
        searchPlaceholder="Search by name, code or description"
        hidden={{ status: sp.status }}
        selects={[
          { name: "department", label: "Department", options: lin.departments, value: sp.department },
          { name: "brand", label: "Brand", options: lin.brands, value: sp.brand },
        ]}
        count={{ shown: domains.length, total: scoped.length, noun: "domains" }}
      />

      {domains.length === 0 && (
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-12 text-center text-gray-400">
          {matching.length === 0
            ? "No domains match these filters."
            : "No domains with this status. Pick another status above."}
        </div>
      )}

      <DomainAccordionGrid
        domains={domainsWithDetail}
        canEdit={canEditSops(user)}
        canDelete={canDeleteOrArchive(user)}
      />
    </Workspace>
  );
}
