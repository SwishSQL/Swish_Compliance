import Link from "next/link";
import type { TestChecklist } from "./testChecklistData";

/**
 * Every checklist linked to a test, each as an open section with all its
 * questions — the auditor reads the whole test on one page. A question's
 * controls are shown when that mapping exists.
 */
export default function TestChecklists({ checklists }: { checklists: TestChecklist[] }) {
  if (checklists.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-dashed border-amber-400 p-5 text-sm text-amber-900 mb-4">
        No checklist is linked to this test yet, so it has no questions.
      </div>
    );
  }
  const total = checklists.reduce((a, c) => a + c.questions.length, 0);
  return (
    <section aria-label="Checklists and questions" className="mb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2 px-1">
        <h3 className="text-sm font-semibold text-gray-900">
          {checklists.length} checklist{checklists.length === 1 ? "" : "s"}, {total} question{total === 1 ? "" : "s"}
        </h3>
        {checklists.length > 1 && (
          <nav aria-label="Jump to checklist" className="flex flex-wrap gap-x-3 text-xs">
            {checklists.map((c) => (
              <a key={c.template_id} href={`#checklist-${c.template_id}`} className="text-brand-700 hover:underline">
                {c.template_code ?? c.template_name}
              </a>
            ))}
          </nav>
        )}
      </div>
      <div className="space-y-3">
        {checklists.map((c) => {
          const critical = c.questions.filter((q) => q.is_critical).length;
          let lastSection: string | null = null;
          return (
            <section key={c.template_id} id={`checklist-${c.template_id}`} className="bg-white rounded-xl border border-gray-200 scroll-mt-20">
              <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 pt-4 pb-3 border-b border-gray-100">
                <div className="min-w-0 flex-1">
                  {c.template_code && <div className="text-[11px] text-gray-500 tabular-nums">{c.template_code}</div>}
                  <Link href={`/checklists/templates/${c.template_id}`} className="text-base font-semibold text-gray-900 hover:text-brand-700 hover:underline">
                    {c.template_name}
                  </Link>
                </div>
                <span className="text-xs text-gray-500">
                  {c.questions.length} question{c.questions.length === 1 ? "" : "s"}
                  {critical > 0 && <span className="text-red-700">, {critical} critical</span>}
                  {c.link === "whole" && ", whole checklist linked"}
                </span>
              </header>
              <ol className="divide-y divide-gray-100">
                {c.questions.map((q, i) => {
                  const showSection = q.section && q.section !== lastSection;
                  lastSection = q.section;
                  return (
                    <li key={q.item_id}>
                      {showSection && (
                        <div className="px-5 pt-3 pb-1 text-xs font-semibold text-gray-600 bg-gray-50/60">{q.section}</div>
                      )}
                      <div className="px-5 py-2.5 grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2">
                        <span className="text-xs text-gray-400 tabular-nums pt-0.5">{i + 1}</span>
                        <div className="min-w-0">
                          <p className="text-sm text-gray-900">
                            {q.question}
                            {q.is_critical && (
                              <span className="ml-2 inline-flex px-1.5 py-px text-[11px] font-medium bg-red-50 text-red-700 border border-red-200 rounded">
                                Critical
                              </span>
                            )}
                          </p>
                          <div className="text-xs text-gray-500 mt-0.5 flex flex-wrap gap-x-3">
                            {q.item_code && <span className="tabular-nums">{q.item_code}</span>}
                            {q.weight !== 1 && <span>Weight {q.weight}</span>}
                            {q.controls.length > 0 && (
                              <span>
                                Control:{" "}
                                {q.controls.map((ctl, k) => (
                                  <span key={ctl.id}>
                                    <Link href={`/controls/${ctl.id}`} className="text-brand-700 hover:underline">
                                      {ctl.code ?? ctl.name}
                                    </Link>
                                    {k < q.controls.length - 1 ? ", " : ""}
                                  </span>
                                ))}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
    </section>
  );
}
