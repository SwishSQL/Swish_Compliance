import Link from "next/link";
import type { ReactNode } from "react";

/*
 * Register kit for the Compliance Library pages (SOPs, Domains, Frameworks,
 * Controls). One pattern everywhere:
 *
 *   intro      title, one line on what the page is for, the page's actions
 *   ribbon     the status breakdown — each segment is also the filter
 *   filters    search + selects (FilterBar)
 *   register   the table
 *
 * and, on a record page, a RecordHeader with the facts that identify it.
 * Labels are sentence case; colour carries status only.
 */

export function PageIntro({
  title,
  purpose,
  actions,
}: {
  title: string;
  purpose: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 mb-5">
      <div className="max-w-2xl">
        <h2 className="text-[22px] leading-7 font-semibold tracking-[-0.01em] text-gray-900">{title}</h2>
        <p className="text-sm text-gray-600 mt-1">{purpose}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export type RibbonTone = "green" | "amber" | "red" | "blue" | "grey";

const RIBBON_FILL: Record<RibbonTone, string> = {
  green: "bg-emerald-600",
  amber: "bg-amber-500",
  red: "bg-red-600",
  blue: "bg-sky-600",
  grey: "bg-gray-300",
};
const RIBBON_DOT: Record<RibbonTone, string> = {
  green: "bg-emerald-600",
  amber: "bg-amber-500",
  red: "bg-red-600",
  blue: "bg-sky-600",
  grey: "bg-gray-400",
};

export type RibbonItem = {
  key: string;
  label: string;
  n: number;
  tone: RibbonTone;
  href: string;
};

/**
 * Status breakdown that doubles as the filter. The bar shows the share of
 * each status; each segment below is a link that filters the register.
 */
export function StatusRibbon({
  items,
  active,
  allHref,
  total,
  noun,
}: {
  items: RibbonItem[];
  active: string | null;
  allHref: string;
  total: number;
  noun: string;
}) {
  const sum = items.reduce((a, i) => a + i.n, 0);
  return (
    <section aria-label={`${noun} by status`} className="bg-white rounded-xl border border-gray-200 mb-3 overflow-hidden">
      <div className="flex h-1.5 bg-gray-100" aria-hidden="true">
        {sum > 0 &&
          items.map((i) =>
            i.n > 0 ? <div key={i.key} className={RIBBON_FILL[i.tone]} style={{ width: `${(i.n / sum) * 100}%` }} /> : null
          )}
      </div>
      <nav className="flex flex-wrap" aria-label={`Filter ${noun} by status`}>
        <RibbonLink href={allHref} current={active === null} label={`All ${noun}`} n={total} />
        {items.map((i) => (
          <RibbonLink
            key={i.key}
            href={i.href}
            current={active === i.key}
            label={i.label}
            n={i.n}
            dot={RIBBON_DOT[i.tone]}
          />
        ))}
      </nav>
    </section>
  );
}

function RibbonLink({
  href,
  current,
  label,
  n,
  dot,
}: {
  href: string;
  current: boolean;
  label: string;
  n: number;
  dot?: string;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? "true" : undefined}
      className={`flex items-center gap-2 px-4 py-2.5 text-sm border-r border-gray-100 last:border-r-0 ${
        current ? "bg-brand-50 text-brand-900 font-semibold" : "text-gray-600 hover:bg-gray-50"
      }`}
    >
      {dot && <span className={`w-2 h-2 rounded-full ${dot}`} aria-hidden="true" />}
      <span>{label}</span>
      <span className={`tabular-nums ${current ? "text-brand-800" : "text-gray-900 font-semibold"}`}>{n}</span>
    </Link>
  );
}

/** The table shell used by every register. */
export function Register({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm register">{children}</table>
      </div>
      {footer && <div className="px-4 py-2.5 border-t border-gray-100 text-xs text-gray-500">{footer}</div>}
    </div>
  );
}

export function EmptyRow({ cols, children }: { cols: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={cols} className="px-5 py-12 text-center text-sm text-gray-500">
        {children}
      </td>
    </tr>
  );
}

/** Code above title — how people scan a controlled-document register. */
export function TitleCell({ href, code, title, sub }: { href: string; code: string | null; title: string; sub?: ReactNode }) {
  return (
    <div className="min-w-[220px]">
      {code && <div className="text-[11px] text-gray-500 tabular-nums">{code}</div>}
      <Link href={href} className="font-medium text-gray-900 hover:text-brand-700 hover:underline underline-offset-2">
        {title}
      </Link>
      {sub && <div className="text-xs text-gray-500 mt-0.5">{sub}</div>}
    </div>
  );
}

export function Pill({ tone, children, title }: { tone: string; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap ${tone}`}>
      {children}
    </span>
  );
}

export function PrimaryLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center bg-brand-700 hover:bg-brand-800 text-white px-4 py-2 rounded-lg text-sm font-medium">
      {children}
    </Link>
  );
}

export const secondaryBtn =
  "inline-flex items-center bg-white hover:bg-gray-50 text-gray-800 border border-gray-300 px-3.5 py-2 rounded-lg text-sm font-medium";

/**
 * Header for one record: what it is (code, status, version), its title and
 * summary, and the facts that identify it, with the record's actions.
 */
export function RecordHeader({
  code,
  badges,
  title,
  summary,
  facts,
  actions,
  back,
}: {
  code?: string | null;
  badges?: ReactNode;
  title: string;
  summary?: string | null;
  facts: { label: string; value: ReactNode }[];
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <section className="bg-white rounded-xl border border-gray-200 mb-4">
      <div className="p-6 pb-5">
        <div className="flex flex-wrap items-center gap-2 mb-2 text-xs text-gray-500">
          {back && (
            <Link href={back.href} className="hover:text-gray-800 hover:underline mr-1">
              {back.label}
            </Link>
          )}
          {back && code && <span aria-hidden="true">/</span>}
          {code && <span className="tabular-nums text-gray-700">{code}</span>}
          {badges}
        </div>
        <h2 className="text-2xl leading-8 font-semibold tracking-[-0.015em] text-gray-900">{title}</h2>
        {summary && <p className="text-[15px] leading-6 text-gray-600 mt-2 max-w-3xl whitespace-pre-line">{summary}</p>}
      </div>
      {facts.length > 0 && (
        <dl className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 border-t border-gray-100">
          {facts.map((f) => (
            <div key={f.label} className="px-6 py-3 border-b xl:border-b-0 border-r border-gray-100 last:border-r-0 min-w-0">
              <dt className="text-xs text-gray-500">{f.label}</dt>
              <dd className="text-sm text-gray-900 mt-0.5 truncate">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {actions && (
        <div className="flex flex-wrap items-center gap-2 px-6 py-3 border-t border-gray-100 bg-gray-50/60 rounded-b-xl">
          {actions}
        </div>
      )}
    </section>
  );
}

/**
 * The path the user took to reach a shared record (SOP → Framework → Test),
 * so "back" goes where they came from rather than to a default parent.
 */
export function PathTrail({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="You came from" className="flex flex-wrap items-center gap-1.5 text-sm mb-3">
      {items.map((it, i) => (
        <span key={i} className="flex items-center gap-1.5 min-w-0">
          {i > 0 && <span className="text-gray-300" aria-hidden="true">›</span>}
          {it.href ? (
            <Link href={it.href} className="text-brand-700 hover:underline truncate max-w-[320px]">{it.label}</Link>
          ) : (
            <span className="text-gray-700 truncate max-w-[320px]" aria-current="page">{it.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}
