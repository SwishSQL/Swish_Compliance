import Link from "next/link";
import { requirePermission, canEditSops } from "@/lib/auth/guard";
import Workspace from "@/features/shell/Workspace";
import { listControls, listControlRates } from "@/features/controls/repository";
import ControlRatesBadges from "@/features/controls/ControlRatesBadges";
import { listFrameworks } from "@/features/frameworks/repository";
import { getUserScope, getScopedIds } from "@/lib/auth/access";
import { recomputeAllControlsAction } from "@/features/controls/actions";
import { HEALTH_LABEL, HEALTH_TONE, HEALTH_DOT, type ControlHealth } from "@/features/controls/types";
import {
  EmptyRow,
  PageIntro,
  Pill,
  PrimaryLink,
  Register,
  StatusRibbon,
  TitleCell,
  secondaryBtn,
  type RibbonTone,
} from "@/features/shell/library";

const HEALTH_ORDER: { key: ControlHealth; tone: RibbonTone }[] = [
  { key: "failing", tone: "red" },
  { key: "at_risk", tone: "amber" },
  { key: "healthy", tone: "green" },
  { key: "unknown", tone: "grey" },
];

type Search = { search?: string; health?: string; framework?: string };

export default async function ControlsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requirePermission("grc.view");
  const sp = await searchParams;
  const frameworkId = sp.framework && /^\d+$/.test(sp.framework) ? Number(sp.framework) : undefined;
  const health = HEALTH_ORDER.some((h) => h.key === sp.health) ? (sp.health as ControlHealth) : undefined;

  // All controls for the ribbon counts; the health filter is applied below.
  const allControls = await listControls({ search: sp.search, framework_id: frameworkId });
  // Access scoping: non-privileged users only see controls under
  // frameworks in their mapped domains.
  const scope = await getUserScope(user.id, user);
  const scopedIds = await getScopedIds(scope);
  const scoped = scopedIds
    ? allControls.filter((c) => c.framework_id != null && scopedIds.frameworkIds.includes(c.framework_id))
    : allControls;
  const controls = health ? scoped.filter((c) => c.health_status === health) : scoped;
  const [frameworks, rates] = await Promise.all([listFrameworks(), listControlRates()]);

  const qs = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    const next = { search: sp.search, framework: sp.framework, health, ...patch };
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/controls?${s}` : "/controls";
  };
  const filtering = !!sp.search || !!frameworkId;

  return (
    <Workspace
      section="Compliance Library / Controls"
      subtitle="Controls"
      sessionLabel="Session"
      userLabel={user.displayName}
    >
      <PageIntro
        title="Control register"
        purpose="The checks that keep each framework in place. Health comes from the latest audit answers and test results."
        actions={
          <>
            <form action={recomputeAllControlsAction}>
              <button className={secondaryBtn} title="Recalculate every control's health from the latest audits and tests">
                Recalculate health
              </button>
            </form>
            {canEditSops(user) && <PrimaryLink href="/controls/new">New control</PrimaryLink>}
          </>
        }
      />

      <StatusRibbon
        noun="controls"
        total={scoped.length}
        active={health ?? null}
        allHref={qs({ health: undefined })}
        items={HEALTH_ORDER.map((h) => ({
          key: h.key,
          label: HEALTH_LABEL[h.key],
          tone: h.tone,
          n: scoped.filter((c) => c.health_status === h.key).length,
          href: qs({ health: h.key }),
        }))}
      />

      <form method="get" action="/controls" className="flex flex-wrap items-end gap-2 mb-3">
        {health && <input type="hidden" name="health" value={health} />}
        <label className="flex-1 min-w-[220px] max-w-md">
          <span className="sr-only">Search controls</span>
          <input
            type="search"
            name="search"
            defaultValue={sp.search ?? ""}
            placeholder="Search by name or code"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </label>
        <label>
          <span className="sr-only">Framework</span>
          <select
            name="framework"
            defaultValue={sp.framework ?? ""}
            className="max-w-[280px] px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">All frameworks</option>
            {frameworks.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
        </label>
        <button type="submit" className={secondaryBtn}>Search</button>
        {filtering && (
          <Link href={qs({ search: undefined, framework: undefined })} className="text-sm text-gray-500 hover:text-gray-800 px-2 py-2">
            Clear
          </Link>
        )}
      </form>

      <Register footer={`Showing ${controls.length} of ${scoped.length} controls`}>
        <thead>
          <tr>
            <th>Control</th>
            <th>Framework</th>
            <th>Owner</th>
            <th>Health</th>
            <th title="Share of Yes, No and N/A across this control's audit answers">Audit answers</th>
            <th>Linked</th>
          </tr>
        </thead>
        <tbody>
          {controls.length === 0 && (
            <EmptyRow cols={6}>
              {filtering || health ? "No controls match these filters." : "No controls yet."}
            </EmptyRow>
          )}
          {controls.map((c) => (
            <tr key={c.id}>
              <td>
                <TitleCell href={`/controls/${c.id}`} code={c.code} title={c.name} />
              </td>
              <td className="text-gray-700 max-w-[240px]">
                {c.framework_name ? (
                  <Link href={`/frameworks/${c.framework_id}`} className="hover:underline">{c.framework_name}</Link>
                ) : (
                  <span className="text-gray-400">None</span>
                )}
              </td>
              <td className="text-gray-700">{c.owner_name ?? <span className="text-gray-400">—</span>}</td>
              <td>
                <Pill tone={HEALTH_TONE[c.health_status]}>
                  <span className={`w-1.5 h-1.5 rounded-full ${HEALTH_DOT[c.health_status]}`} aria-hidden="true" />
                  {HEALTH_LABEL[c.health_status]}
                </Pill>
              </td>
              <td>
                <ControlRatesBadges rates={rates.get(c.id)} />
              </td>
              <td className="text-gray-600 whitespace-nowrap">
                {c.linked_sops} SOP{c.linked_sops === 1 ? "" : "s"}, {c.linked_checks} test{c.linked_checks === 1 ? "" : "s"}
                {c.open_capas > 0 && <span className="text-amber-800">, {c.open_capas} open CAPA{c.open_capas === 1 ? "" : "s"}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </Register>
    </Workspace>
  );
}
