/*
 * Pure parts of the Compliance Library map (types, relevance rule,
 * filtering, context links) — no DB, so they are unit-tested.
 * See ./mapping.ts for how the map is loaded and permission-filtered.
 */
import type { SopStatus } from "@/features/sops/types";

export type LinkVia = "framework" | "domain" | "home_domain" | "control";

export const VIA_LABEL: Record<LinkVia, string> = {
  framework: "Framework names this SOP",
  domain: "The framework's domain names this SOP",
  home_domain: "The framework is in this SOP's home domain",
  control: "A control of this framework is linked to this SOP",
};

export type MapSop = { id: number; code: string | null; title: string; status: SopStatus; via: LinkVia[] };
export type MapControl = { id: number; code: string | null; name: string; health_status: string; sop_ids: number[] };
export type MapTest = { id: number; code: string | null; name: string; control_id: number | null; last_status: string | null };

export type MapFramework = {
  id: number;
  code: string;
  name: string;
  category: string | null;
  is_active: boolean;
  domain: { id: number; name: string; code: string | null } | null;
  sops: MapSop[];
  controls: MapControl[];
  tests: MapTest[];
};

export type LibraryMap = {
  frameworks: MapFramework[];
  /** Filter options, limited to what the user may see. */
  domains: { id: number; name: string; code: string | null }[];
  sops: { id: number; code: string | null; title: string }[];
  controls: { id: number; code: string | null; name: string }[];
};

/** Whether a control counts as belonging to this SOP within its framework. */
export function controlRelevantToSop(fw: MapFramework, control: MapControl, sopId: number): boolean {
  if (control.sop_ids.includes(sopId)) return true;
  const link = fw.sops.find((s) => s.id === sopId);
  return !!link && (link.via.includes("framework") || link.via.includes("domain"));
}

/** Frameworks linked to one SOP, each with only the parts relevant to it. */
export function frameworksForSop(map: LibraryMap, sopId: number) {
  return map.frameworks
    .filter((f) => f.sops.some((s) => s.id === sopId))
    .map((f) => {
      const controls = f.controls.filter((c) => controlRelevantToSop(f, c, sopId));
      const ids = new Set(controls.map((c) => c.id));
      return {
        framework: f,
        via: f.sops.find((s) => s.id === sopId)!.via,
        controls,
        tests: f.tests.filter((t) => t.control_id !== null && ids.has(t.control_id)),
      };
    });
}

export type MapFilters = { search: string | null; domain: number | null; sop: number | null; control: number | null };

/** Frameworks matching the map filters. Search covers framework, domain,
 *  SOP and control codes / names — every value shown in the map. */
export function filterMap(frameworks: MapFramework[], f: MapFilters): MapFramework[] {
  const q = f.search?.toLowerCase() ?? null;
  return frameworks.filter((fw) => {
    if (f.domain && fw.domain?.id !== f.domain) return false;
    if (f.sop && !fw.sops.some((s) => s.id === f.sop)) return false;
    if (f.control && !fw.controls.some((c) => c.id === f.control)) return false;
    if (!q) return true;
    const hay = [
      fw.code,
      fw.name,
      fw.category,
      fw.domain?.name,
      fw.domain?.code,
      ...fw.sops.flatMap((s) => [s.code, s.title]),
      ...fw.controls.flatMap((c) => [c.code, c.name]),
    ];
    return hay.some((v) => v?.toLowerCase().includes(q));
  });
}

/** Read an id from the query string (positive integer) or null. */
export function idParam(v: string | undefined): number | null {
  return v && /^\d{1,9}$/.test(v) && Number(v) > 0 ? Number(v) : null;
}

/** Context carried along SOP → Framework → Test so shared records keep the
 *  path the user took. */
export function contextQuery(ctx: { sop?: number | null; fw?: number | null }): string {
  const p = new URLSearchParams();
  if (ctx.sop) p.set("sop", String(ctx.sop));
  if (ctx.fw) p.set("fw", String(ctx.fw));
  const s = p.toString();
  return s ? `?${s}` : "";
}
