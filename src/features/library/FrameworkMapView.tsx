import Link from "next/link";
import type { AuthUser } from "@/lib/auth/guard";
import { canEditSops } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { PageIntro, PrimaryLink } from "@/features/shell/library";
import { filterMap, idParam, loadLibraryMap } from "./mapping";
import FrameworkMap from "./FrameworkMap";

export function ViewSwitch({ current }: { current: "map" | "list" }) {
  return (
    <div role="group" aria-label="View" className="inline-flex rounded-lg border border-gray-300 bg-white p-0.5 text-sm">
      {(
        [
          ["map", "Mapping", "/frameworks"],
          ["list", "List", "/frameworks?view=list"],
        ] as const
      ).map(([key, label, href]) => (
        <Link
          key={key}
          href={href}
          aria-current={current === key ? "page" : undefined}
          className={`px-3 py-1.5 rounded-md ${current === key ? "bg-brand-700 text-white" : "text-gray-700 hover:bg-gray-50"}`}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}

/**
 * Frameworks → Mapping view (the default): search and pick a Domain, SOP or
 * Control to see the frameworks connected to it, with every link visible
 * in the row.
 */
export default async function FrameworkMapView({
  user,
  sp,
}: {
  user: AuthUser;
  sp: { search?: string; domain?: string; sop?: string; control?: string };
}) {
  const map = await loadLibraryMap(user);
  const filters = {
    search: sp.search?.trim() ? sp.search.trim().slice(0, 100) : null,
    domain: idParam(sp.domain),
    sop: idParam(sp.sop),
    control: idParam(sp.control),
  };
  // A filter value the user can't see (or that doesn't exist) is ignored.
  if (filters.domain && !map.domains.some((d) => d.id === filters.domain)) filters.domain = null;
  if (filters.sop && !map.sops.some((s) => s.id === filters.sop)) filters.sop = null;
  if (filters.control && !map.controls.some((c) => c.id === filters.control)) filters.control = null;
  const rows = filterMap(map.frameworks, filters);
  const filtering = !!(filters.search || filters.domain || filters.sop || filters.control);

  const noSop = map.frameworks.filter((f) => f.sops.length === 0).length;
  const noControl = map.frameworks.filter((f) => f.controls.length === 0).length;
  const select =
    "w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-500";

  return (
    <Workspace section="Compliance Library / Frameworks" subtitle="Frameworks" sessionLabel="Session" userLabel={user.displayName}>
      <PageIntro
        title="Framework map"
        purpose="See which SOPs, domain and controls each framework is linked to. Pick a domain, SOP or control to find the frameworks connected to it."
        actions={
          <>
            <ViewSwitch current="map" />
            {canEditSops(user) && <PrimaryLink href="/frameworks/new">New framework</PrimaryLink>}
          </>
        }
      />

      <form method="get" action="/frameworks" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1.2fr_1.2fr_auto] gap-2 items-end mb-3">
        <label className="text-xs text-gray-500">
          Search
          <input type="search" name="search" defaultValue={sp.search ?? ""} placeholder="Framework, SOP, control or domain — name or code" className={`${select} mt-1`} />
        </label>
        <label className="text-xs text-gray-500">
          Domain
          <select name="domain" defaultValue={filters.domain ?? ""} className={`${select} mt-1`}>
            <option value="">Any domain</option>
            {map.domains.map((d) => (
              <option key={d.id} value={d.id}>{d.code ? `${d.code} — ` : ""}{d.name}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-gray-500">
          SOP
          <select name="sop" defaultValue={filters.sop ?? ""} className={`${select} mt-1`}>
            <option value="">Any SOP</option>
            {map.sops.map((s) => (
              <option key={s.id} value={s.id}>{s.code ? `${s.code} — ` : ""}{s.title}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-gray-500">
          Control
          <select name="control" defaultValue={filters.control ?? ""} className={`${select} mt-1`}>
            <option value="">Any control</option>
            {map.controls.map((c) => (
              <option key={c.id} value={c.id}>{c.code ? `${c.code} — ` : ""}{c.name}</option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <button type="submit" className="bg-brand-700 hover:bg-brand-800 text-white px-4 py-2 rounded-lg text-sm font-medium">Show</button>
          {filtering && (
            <Link href="/frameworks" className="px-3 py-2 text-sm text-gray-500 hover:text-gray-800">Clear</Link>
          )}
        </div>
      </form>

      <p className="text-xs text-gray-500 mb-2">
        Showing {rows.length} of {map.frameworks.length} frameworks you can see.
        {noSop > 0 && <> {noSop} have no SOP mapped.</>}
        {noControl > 0 && <> {noControl} have no control mapped.</>}
        {" "}Hover an SOP to see how it is linked.
      </p>

      <FrameworkMap frameworks={rows} focusSop={filters.sop} focusControl={filters.control} />
    </Workspace>
  );
}
