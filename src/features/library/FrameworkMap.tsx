import Link from "next/link";
import type { MapFramework } from "./mapRules";
import { VIA_LABEL } from "./mapRules";

const SHOW = 3;

const HEALTH_DOT: Record<string, string> = {
  healthy: "bg-emerald-500",
  at_risk: "bg-amber-500",
  failing: "bg-red-500",
  unknown: "bg-gray-300",
};

function Missing({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded border border-dashed border-amber-400 bg-amber-50 text-amber-800 text-xs font-medium">
      {children}
    </span>
  );
}

/** First few items inline; the rest behind a native disclosure in the row. */
function Reveal<T>({
  items,
  render,
  noun,
}: {
  items: T[];
  render: (item: T) => React.ReactNode;
  noun: string;
}) {
  const head = items.slice(0, SHOW);
  const rest = items.slice(SHOW);
  return (
    <div className="space-y-1">
      {head.map(render)}
      {rest.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer list-none text-xs text-brand-700 hover:underline">
            <span className="group-open:hidden">Show {rest.length} more {noun}</span>
            <span className="hidden group-open:inline">Show fewer</span>
          </summary>
          <div className="space-y-1 mt-1">{rest.map(render)}</div>
        </details>
      )}
    </div>
  );
}

/**
 * The Framework map: one row per framework with its Domain, linked SOPs,
 * linked Controls and Tests in view, so links can be found before opening
 * anything. Highlights the SOP / Control the user filtered by.
 */
export default function FrameworkMap({
  frameworks,
  focusSop,
  focusControl,
}: {
  frameworks: MapFramework[];
  focusSop: number | null;
  focusControl: number | null;
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm register">
          <thead>
            <tr>
              <th className="w-[22%]">Framework</th>
              <th className="w-[15%]">Domain</th>
              <th className="w-[24%]">Linked SOPs</th>
              <th className="w-[27%]">Linked controls</th>
              <th className="w-[12%]">Tests</th>
            </tr>
          </thead>
          <tbody>
            {frameworks.length === 0 && (
              <tr>
                <td colSpan={5} className="px-5 py-12 text-center text-sm text-gray-500">
                  No framework is linked to this selection. Clear a filter to widen the map.
                </td>
              </tr>
            )}
            {frameworks.map((f) => {
              const ctx = focusSop ? `?sop=${focusSop}` : "";
              return (
                <tr key={f.id}>
                  <td>
                    <div className="text-[11px] text-gray-500 tabular-nums">{f.code}</div>
                    <Link href={`/frameworks/${f.id}${ctx}`} className="font-medium text-gray-900 hover:text-brand-700 hover:underline underline-offset-2">
                      {f.name}
                    </Link>
                    <div className="text-xs text-gray-500 mt-0.5">
                      {f.is_active ? "Active" : "Not active"}
                      {f.category ? `, ${f.category}` : ""}
                    </div>
                  </td>
                  <td>
                    {f.domain ? (
                      <Link href={`/domains/${f.domain.id}`} className="text-gray-800 hover:text-brand-700 hover:underline">
                        {f.domain.code && <span className="block text-[11px] text-gray-500">{f.domain.code}</span>}
                        {f.domain.name}
                      </Link>
                    ) : (
                      <Missing>No domain</Missing>
                    )}
                  </td>
                  <td>
                    {f.sops.length === 0 ? (
                      <Missing>No SOP mapped</Missing>
                    ) : (
                      <Reveal
                        items={[...f.sops].sort((a, b) => (a.id === focusSop ? -1 : b.id === focusSop ? 1 : 0))}
                        noun="SOPs"
                        render={(s) => (
                          <Link
                            key={s.id}
                            href={`/sops/${s.id}?tab=frameworks`}
                            title={s.via.map((v) => VIA_LABEL[v]).join("; ")}
                            className={`block leading-5 hover:underline ${s.id === focusSop ? "font-semibold text-brand-800" : "text-gray-800"}`}
                          >
                            {s.code && <span className="text-gray-500 tabular-nums mr-1.5">{s.code}</span>}
                            {s.title}
                          </Link>
                        )}
                      />
                    )}
                  </td>
                  <td>
                    {f.controls.length === 0 ? (
                      <Missing>No control mapped</Missing>
                    ) : (
                      <Reveal
                        items={[...f.controls].sort((a, b) => (a.id === focusControl ? -1 : b.id === focusControl ? 1 : 0))}
                        noun="controls"
                        render={(c) => (
                          <Link
                            key={c.id}
                            href={`/controls/${c.id}`}
                            className={`flex items-start gap-1.5 leading-5 hover:underline ${c.id === focusControl ? "font-semibold text-brand-800" : "text-gray-800"}`}
                          >
                            <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${HEALTH_DOT[c.health_status] ?? "bg-gray-300"}`} aria-hidden="true" />
                            <span>
                              {c.code && <span className="text-gray-500 tabular-nums mr-1.5">{c.code}</span>}
                              {c.name}
                            </span>
                          </Link>
                        )}
                      />
                    )}
                  </td>
                  <td>
                    {f.tests.length === 0 ? (
                      <span className="text-xs text-gray-500">No tests</span>
                    ) : (
                      <details className="group">
                        <summary className="cursor-pointer list-none text-sm text-gray-800 hover:text-brand-700">
                          <span className="tabular-nums font-semibold">{f.tests.length}</span> test{f.tests.length === 1 ? "" : "s"}
                          <span className="text-xs text-brand-700 ml-1.5 group-open:hidden">list</span>
                        </summary>
                        <ul className="mt-1 space-y-1">
                          {f.tests.map((t) => (
                            <li key={t.id}>
                              <Link href={`/tests/${t.id}?fw=${f.id}${focusSop ? `&sop=${focusSop}` : ""}`} className="text-xs text-gray-700 hover:text-brand-700 hover:underline">
                                {t.code ? `${t.code} ` : ""}
                                {t.name}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
