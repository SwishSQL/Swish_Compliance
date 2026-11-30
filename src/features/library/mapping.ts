import "server-only";
import { queryAll } from "@/lib/db";
import { getScopedIds, getUserScope } from "@/lib/auth/access";
import type { AuthUser } from "@/lib/auth/guard";
import { canViewSop, type SopStatus } from "@/features/sops/types";
import type { LibraryMap, LinkVia, MapFramework } from "./mapRules";
export * from "./mapRules";

/*
 * The Compliance Library map: which SOPs, Domains, Controls and Tests each
 * Framework is connected to — from the STORED links only, never by
 * matching names.
 *
 * SOP ↔ Framework, the same rule the SOP, Framework and audit-scoping code
 * already use, plus links through controls:
 *   framework    frameworks.sop_id names the SOP
 *   domain       the framework's domain names the SOP (domains.sop_id)
 *   home_domain  the framework sits in the SOP's home domain (sops.home_domain_id)
 *   control      a control of the framework is linked to the SOP (control_links 'sop')
 *
 * A Control is RELEVANT to an SOP inside a framework when the control is
 * linked to that SOP directly, or the framework itself belongs to the SOP
 * (framework / domain link). A framework that only shares the SOP's home
 * domain, or reaches it through another control, contributes its other
 * controls as wider framework coverage, not as this SOP's controls.
 *
 * Permissions: frameworks and controls follow the user's domain scope
 * (getScopedIds), SOPs follow canViewSop. Counts are taken AFTER filtering,
 * so a user never sees a number that includes records they can't open.
 */

type SopRow = {
  id: number;
  code: string | null;
  title: string;
  status: SopStatus;
  created_by: number | null;
  owner_id: number | null;
  is_all_departments: boolean;
  department_ids: number[];
};

/** SOPs this user may open (same rule as the SOP page). */
async function visibleSops(user: AuthUser): Promise<Map<number, SopRow>> {
  const scope = await getUserScope(user.id, user);
  const rows = await queryAll<SopRow>(
    `SELECT s.id, s.code, s.title, s.status, s.created_by, s.owner_id, s.is_all_departments,
            COALESCE('[' + (SELECT STRING_AGG(CAST(sd.department_id AS NVARCHAR(MAX)), ',')
                            FROM sop_departments sd WHERE sd.sop_id = s.id) + ']', '[]') AS department_ids__json
     FROM sops s`
  );
  const actor = { id: user.id, permissions: user.permissions, departmentIds: scope.departmentIds, fullScope: scope.full };
  return new Map(rows.filter((s) => canViewSop(actor, s)).map((s) => [s.id, s]));
}

/** Every stored SOP ↔ Framework link, with how it was made. */
async function sopFrameworkLinks(): Promise<{ sop_id: number; framework_id: number; via: LinkVia }[]> {
  return queryAll(
    `SELECT f.sop_id AS sop_id, f.id AS framework_id, N'framework' AS via
     FROM frameworks f WHERE f.sop_id IS NOT NULL
     UNION
     SELECT d.sop_id, f.id, N'domain'
     FROM frameworks f JOIN domains d ON d.id = f.domain_id WHERE d.sop_id IS NOT NULL
     UNION
     SELECT s.id, f.id, N'home_domain'
     FROM frameworks f JOIN sops s ON s.home_domain_id = f.domain_id
     UNION
     SELECT cl.entity_id, c.framework_id, N'control'
     FROM control_links cl
     JOIN controls c ON c.id = cl.control_id
     WHERE cl.entity_type = 'sop' AND c.framework_id IS NOT NULL`
  );
}

/** The whole map, filtered to what this user may see. */
export async function loadLibraryMap(user: AuthUser): Promise<LibraryMap> {
  const scope = await getUserScope(user.id, user);
  const scoped = await getScopedIds(scope);
  const [frameworks, controls, controlSops, tests, links, sops] = await Promise.all([
    queryAll<{
      id: number;
      code: string;
      name: string;
      category: string | null;
      is_active: boolean;
      domain_id: number | null;
      domain_name: string | null;
      domain_code: string | null;
    }>(
      `SELECT f.id, f.code, f.name, f.category, f.is_active,
              d.id AS domain_id, d.name AS domain_name, d.code AS domain_code
       FROM frameworks f LEFT JOIN domains d ON d.id = f.domain_id
       ORDER BY f.is_active DESC, f.code, f.name`
    ),
    queryAll<{ id: number; code: string | null; name: string; health_status: string; framework_id: number }>(
      `SELECT id, code, name, health_status, framework_id FROM controls
       WHERE is_active = 1 AND framework_id IS NOT NULL
       ORDER BY CASE WHEN code IS NULL THEN 1 ELSE 0 END, code, name`
    ),
    queryAll<{ control_id: number; sop_id: number }>(
      `SELECT control_id, entity_id AS sop_id FROM control_links WHERE entity_type = 'sop'`
    ),
    queryAll<{ id: number; code: string | null; name: string; control_id: number; last_status: string | null; framework_id: number }>(
      `SELECT ch.id, ch.code, ch.name, ch.control_id, ch.last_status, c.framework_id
       FROM checks ch JOIN controls c ON c.id = ch.control_id
       WHERE ch.is_active = 1 AND c.is_active = 1 AND c.framework_id IS NOT NULL
       ORDER BY CASE WHEN ch.code IS NULL THEN 1 ELSE 0 END, ch.code, ch.name`
    ),
    sopFrameworkLinks(),
    visibleSops(user),
  ]);

  const fwAllowed = (id: number) => !scoped || scoped.frameworkIds.includes(id);
  const sopsOfControl = new Map<number, number[]>();
  for (const cs of controlSops) {
    if (!sops.has(cs.sop_id)) continue;
    sopsOfControl.set(cs.control_id, [...(sopsOfControl.get(cs.control_id) ?? []), cs.sop_id]);
  }

  const out: MapFramework[] = frameworks
    .filter((f) => fwAllowed(f.id))
    .map((f) => {
      const via = new Map<number, Set<LinkVia>>();
      for (const l of links) {
        if (l.framework_id !== f.id || !sops.has(l.sop_id)) continue;
        if (!via.has(l.sop_id)) via.set(l.sop_id, new Set());
        via.get(l.sop_id)!.add(l.via);
      }
      return {
        id: f.id,
        code: f.code,
        name: f.name,
        category: f.category,
        is_active: f.is_active,
        domain: f.domain_id ? { id: f.domain_id, name: f.domain_name ?? "", code: f.domain_code } : null,
        sops: [...via.entries()]
          .map(([sid, v]) => {
            const s = sops.get(sid)!;
            return { id: s.id, code: s.code, title: s.title, status: s.status, via: [...v] };
          })
          .sort((a, b) => (a.code ?? a.title).localeCompare(b.code ?? b.title)),
        controls: controls
          .filter((c) => c.framework_id === f.id)
          .map((c) => ({ id: c.id, code: c.code, name: c.name, health_status: c.health_status, sop_ids: sopsOfControl.get(c.id) ?? [] })),
        tests: tests
          .filter((t) => t.framework_id === f.id)
          .map((t) => ({ id: t.id, code: t.code, name: t.name, control_id: t.control_id, last_status: t.last_status })),
      };
    });

  const domainOpts = new Map<number, { id: number; name: string; code: string | null }>();
  const sopOpts = new Map<number, { id: number; code: string | null; title: string }>();
  const ctlOpts = new Map<number, { id: number; code: string | null; name: string }>();
  for (const f of out) {
    if (f.domain) domainOpts.set(f.domain.id, f.domain);
    for (const s of f.sops) sopOpts.set(s.id, { id: s.id, code: s.code, title: s.title });
    for (const c of f.controls) ctlOpts.set(c.id, { id: c.id, code: c.code, name: c.name });
  }
  const byLabel = <T>(label: (x: T) => string) => (a: T, b: T) => label(a).localeCompare(label(b));
  return {
    frameworks: out,
    domains: [...domainOpts.values()].sort(byLabel((d) => d.name)),
    sops: [...sopOpts.values()].sort(byLabel((s) => `${s.code ?? ""} ${s.title}`)),
    controls: [...ctlOpts.values()].sort(byLabel((c) => `${c.code ?? "~"} ${c.name}`)),
  };
}

