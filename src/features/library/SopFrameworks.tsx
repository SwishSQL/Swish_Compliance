import "server-only";
import Link from "next/link";
import type { AuthUser } from "@/lib/auth/guard";
import { frameworksForSop, loadLibraryMap, VIA_LABEL } from "./mapping";

const HEALTH: Record<string, { dot: string; label: string }> = {
  healthy: { dot: "bg-emerald-500", label: "Healthy" },
  at_risk: { dot: "bg-amber-500", label: "At risk" },
  failing: { dot: "bg-red-500", label: "Failing" },
  unknown: { dot: "bg-gray-300", label: "Not measured" },
};

/**
 * SOP → Frameworks: each framework linked to this SOP with its Domain, the
 * Controls relevant to this SOP, and their Tests — one click from here to
 * the framework (carrying this SOP as context) or straight to a test.
 */
export default async function SopFrameworks({ sopId, user }: { sopId: number; user: AuthUser }) {
  const map = await loadLibraryMap(user);
  const linked = frameworksForSop(map, sopId);

  if (linked.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-dashed border-amber-400 p-6 text-sm text-amber-900 mb-4">
        No framework is mapped to this SOP yet{user.permissions.has("grc.view") ? "" : " that you can see"}. Link one from
        the Approval &amp; details tab, or from the framework&apos;s page.
      </div>
    );
  }

  return (
    <div className="space-y-3 mb-4">
      {linked.map(({ framework: f, via, controls, tests }) => (
        <section key={f.id} className="bg-white rounded-xl border border-gray-200">
          <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-gray-100">
            <div className="min-w-0">
              <div className="text-[11px] text-gray-500 tabular-nums">{f.code}</div>
              <Link href={`/frameworks/${f.id}?sop=${sopId}`} className="text-base font-semibold text-gray-900 hover:text-brand-700 hover:underline underline-offset-2">
                {f.name}
              </Link>
              <div className="text-xs text-gray-500 mt-0.5">
                Domain:{" "}
                {f.domain ? (
                  <Link href={`/domains/${f.domain.id}`} className="text-gray-700 hover:underline">{f.domain.name}</Link>
                ) : (
                  <span className="text-amber-800">none</span>
                )}
                <span className="mx-1.5 text-gray-300" aria-hidden="true">|</span>
                <span title={via.map((v) => VIA_LABEL[v]).join("; ")}>Linked because: {via.map((v) => VIA_LABEL[v].toLowerCase()).join("; ")}</span>
              </div>
            </div>
            <Link
              href={`/frameworks/${f.id}?sop=${sopId}`}
              className="shrink-0 inline-flex items-center bg-white hover:bg-gray-50 text-gray-800 border border-gray-300 px-3 py-1.5 rounded-lg text-sm font-medium"
            >
              Open framework
            </Link>
          </header>
          {controls.length === 0 ? (
            <p className="px-5 py-4 text-sm text-amber-900">
              No control of this framework is linked to this SOP. The framework&apos;s other controls are listed on its page.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {controls.map((c) => {
                const ct = tests.filter((t) => t.control_id === c.id);
                const h = HEALTH[c.health_status] ?? HEALTH.unknown;
                return (
                  <li key={c.id} className="px-5 py-3 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-x-6 gap-y-1">
                    <div className="min-w-0">
                      <Link href={`/controls/${c.id}`} className="text-sm text-gray-900 hover:text-brand-700 hover:underline">
                        {c.code && <span className="text-gray-500 tabular-nums mr-1.5">{c.code}</span>}
                        {c.name}
                      </Link>
                      <div className="text-xs text-gray-500 flex items-center gap-1.5 mt-0.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${h.dot}`} aria-hidden="true" /> {h.label}
                      </div>
                    </div>
                    <div className="text-sm">
                      {ct.length === 0 ? (
                        <span className="text-xs text-gray-500">No tests yet</span>
                      ) : (
                        <ul className="space-y-0.5">
                          {ct.map((t) => (
                            <li key={t.id}>
                              <Link href={`/tests/${t.id}?sop=${sopId}&fw=${f.id}`} className="text-brand-700 hover:underline">
                                {t.code ? `${t.code} ` : ""}
                                {t.name}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
