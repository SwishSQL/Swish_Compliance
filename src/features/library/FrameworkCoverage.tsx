import Link from "next/link";
import type { MapControl, MapFramework, MapTest } from "./mapRules";
import { controlRelevantToSop, VIA_LABEL } from "./mapRules";

const HEALTH: Record<string, { dot: string; label: string }> = {
  healthy: { dot: "bg-emerald-500", label: "Healthy" },
  at_risk: { dot: "bg-amber-500", label: "At risk" },
  failing: { dot: "bg-red-500", label: "Failing" },
  unknown: { dot: "bg-gray-300", label: "Not measured" },
};
const TEST: Record<string, string> = {
  passing: "Passing",
  failing: "Failing",
  pending_review: "Pending review",
  accepted_risk: "Accepted risk",
};

function ControlBlock({
  c,
  tests,
  testHref,
}: {
  c: MapControl;
  tests: MapTest[];
  testHref: (t: MapTest) => string;
}) {
  const h = HEALTH[c.health_status] ?? HEALTH.unknown;
  return (
    <li className="px-5 py-3 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-x-6 gap-y-1.5">
      <div className="min-w-0">
        <Link href={`/controls/${c.id}`} className="text-sm text-gray-900 hover:text-brand-700 hover:underline">
          {c.code && <span className="text-gray-500 tabular-nums mr-1.5">{c.code}</span>}
          {c.name}
        </Link>
        <div className="text-xs text-gray-500 flex items-center gap-1.5 mt-0.5">
          <span className={`w-1.5 h-1.5 rounded-full ${h.dot}`} aria-hidden="true" /> {h.label}
        </div>
      </div>
      <div>
        {tests.length === 0 ? (
          <span className="text-xs text-gray-500">No tests yet</span>
        ) : (
          <ul className="space-y-1">
            {tests.map((t) => (
              <li key={t.id} className="flex flex-wrap items-baseline gap-x-2">
                <Link href={testHref(t)} className="text-sm text-brand-700 hover:underline">
                  {t.code ? `${t.code} ` : ""}
                  {t.name}
                </Link>
                <span className="text-xs text-gray-500">{t.last_status ? TEST[t.last_status] ?? t.last_status : "Not run yet"}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/**
 * A framework's SOPs and its Tests grouped by Control. With an SOP context
 * (the user came from that SOP), the controls and tests relevant to the SOP
 * are listed first and marked; the rest of the framework is shown apart as
 * wider coverage.
 */
export default function FrameworkCoverage({ fw, sopId }: { fw: MapFramework; sopId: number | null }) {
  const ctxSop = sopId ? fw.sops.find((s) => s.id === sopId) ?? null : null;
  const testsOf = (c: MapControl) => fw.tests.filter((t) => t.control_id === c.id);
  const testHref = (t: MapTest) => `/tests/${t.id}?fw=${fw.id}${ctxSop ? `&sop=${ctxSop.id}` : ""}`;
  const relevant = ctxSop ? fw.controls.filter((c) => controlRelevantToSop(fw, c, ctxSop.id)) : [];
  const relevantIds = new Set(relevant.map((c) => c.id));
  const others = fw.controls.filter((c) => !relevantIds.has(c.id));
  const testCount = (cs: MapControl[]) => cs.reduce((a, c) => a + testsOf(c).length, 0);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4 mb-4">
      <div className="space-y-3 min-w-0">
        {ctxSop && (
          <section className="bg-white rounded-xl border-2 border-brand-200">
            <header className="px-5 pt-4 pb-3 border-b border-gray-100">
              <h3 className="text-sm font-semibold text-gray-900">
                For {ctxSop.code ? `${ctxSop.code} ` : ""}{ctxSop.title}
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                {relevant.length} control{relevant.length === 1 ? "" : "s"} and {testCount(relevant)} test
                {testCount(relevant) === 1 ? "" : "s"} relevant to this SOP.
              </p>
            </header>
            {relevant.length === 0 ? (
              <p className="px-5 py-4 text-sm text-amber-900">
                No control of this framework is linked to this SOP. The framework reaches it only through{" "}
                {ctxSop.via.map((v) => VIA_LABEL[v].toLowerCase()).join("; ")}.
              </p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {relevant.map((c) => (
                  <ControlBlock key={c.id} c={c} tests={testsOf(c)} testHref={testHref} />
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="bg-white rounded-xl border border-gray-200">
          <header className="px-5 pt-4 pb-3 border-b border-gray-100">
            <h3 className="text-sm font-semibold text-gray-900">
              {ctxSop ? "Wider framework coverage" : "Tests by control"}
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              {ctxSop
                ? `${others.length} other control${others.length === 1 ? "" : "s"} of this framework, not linked to this SOP.`
                : `${fw.controls.length} control${fw.controls.length === 1 ? "" : "s"}, ${fw.tests.length} test${fw.tests.length === 1 ? "" : "s"}. Open any test directly.`}
            </p>
          </header>
          {(ctxSop ? others : fw.controls).length === 0 ? (
            <p className="px-5 py-4 text-sm text-gray-500">
              {fw.controls.length === 0 ? "No control mapped to this framework." : "Every control of this framework is relevant to this SOP."}
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {(ctxSop ? others : fw.controls).map((c) => (
                <ControlBlock key={c.id} c={c} tests={testsOf(c)} testHref={testHref} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <aside className="bg-white rounded-xl border border-gray-200 self-start">
        <h3 className="px-5 pt-4 pb-2 text-sm font-semibold text-gray-900">Related SOPs</h3>
        {fw.sops.length === 0 ? (
          <p className="px-5 pb-4 text-sm text-amber-900">No SOP mapped to this framework.</p>
        ) : (
          <ul className="px-5 pb-4 space-y-2">
            {fw.sops.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/sops/${s.id}?tab=frameworks`}
                  className={`text-sm hover:underline ${s.id === ctxSop?.id ? "font-semibold text-brand-800" : "text-gray-900"}`}
                >
                  {s.code && <span className="text-gray-500 tabular-nums mr-1.5">{s.code}</span>}
                  {s.title}
                </Link>
                <div className="text-xs text-gray-500">{s.via.map((v) => VIA_LABEL[v]).join("; ")}</div>
                {s.id !== ctxSop?.id && (
                  <Link href={`/frameworks/${fw.id}?sop=${s.id}`} className="text-xs text-brand-700 hover:underline">
                    View this framework for this SOP
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
