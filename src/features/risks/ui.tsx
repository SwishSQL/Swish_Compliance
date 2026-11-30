import Link from "next/link";
import {
  BAND_LABEL,
  bandFor,
  withinTolerance,
  type RiskBand,
  type RiskConfig,
} from "./rules";

/* Shared building blocks for the Risk Management pages. Server components. */

export const BAND_TONE: Record<RiskBand, string> = {
  low: "bg-emerald-50 text-emerald-800 border-emerald-200",
  moderate: "bg-amber-50 text-amber-800 border-amber-200",
  high: "bg-orange-50 text-orange-800 border-orange-200",
  critical: "bg-red-50 text-red-800 border-red-200",
};

/** Heat-map cell fills, light enough for dark text in both themes. */
export const BAND_CELL: Record<RiskBand, string> = {
  low: "bg-emerald-100 hover:bg-emerald-200",
  moderate: "bg-amber-100 hover:bg-amber-200",
  high: "bg-orange-200 hover:bg-orange-300",
  critical: "bg-red-200 hover:bg-red-300",
};

const NAV = [
  { href: "/risks", label: "Risk Overview" },
  { href: "/risks/register", label: "Risk Register" },
  { href: "/risks/heatmap", label: "Heat Map & Appetite" },
  { href: "/risks/reviews", label: "Risk Reviews" },
  { href: "/risks/indicators", label: "Indicators & Incidents" },
];

export function RiskNav({ current, canConfigure }: { current: string; canConfigure: boolean }) {
  const items = canConfigure ? [...NAV, { href: "/risks/settings", label: "Matrix settings" }] : NAV;
  return (
    <nav aria-label="Risk Management" className="flex flex-wrap gap-1.5 mb-4">
      {items.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          aria-current={current === n.href ? "page" : undefined}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
            current === n.href
              ? "bg-brand-700 text-white border-brand-700"
              : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
          }`}
        >
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

/** "12 · High" with the band colour, plus an above-tolerance flag. */
export function ScoreBadge({
  likelihood,
  impact,
  cfg,
  showTolerance = false,
  empty = "Not approved",
}: {
  likelihood: number | null;
  impact: number | null;
  cfg: RiskConfig;
  showTolerance?: boolean;
  empty?: string;
}) {
  if (likelihood === null || impact === null) {
    return (
      <span className="inline-flex px-2 py-0.5 rounded-full border text-[11px] font-medium bg-gray-100 text-gray-600 border-gray-200">
        {empty}
      </span>
    );
  }
  const score = likelihood * impact;
  const band = bandFor(score, cfg);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-semibold tabular-nums ${BAND_TONE[band]}`}
        title={`Likelihood ${likelihood} (${cfg.likelihoodLabels[likelihood - 1] ?? ""}) × impact ${impact} (${cfg.impactLabels[impact - 1] ?? ""})`}
      >
        {score} · {BAND_LABEL[band]}
      </span>
      {showTolerance && !withinTolerance(score, cfg) && (
        <span className="inline-flex px-1.5 py-0.5 rounded border text-[10px] font-semibold bg-red-600 text-white border-red-700">
          Above tolerance
        </span>
      )}
    </span>
  );
}

export function Flash({ ok, error }: { ok?: string; error?: string }) {
  if (!ok && !error) return null;
  return (
    <div
      role={error ? "alert" : "status"}
      className={`mb-4 rounded-xl border px-4 py-3 text-sm ${
        error ? "bg-red-50 border-red-200 text-red-800" : "bg-emerald-50 border-emerald-200 text-emerald-800"
      }`}
    >
      {error ?? ok}
    </div>
  );
}

export function RatingSelect({
  name,
  label,
  labels,
  defaultValue,
  required = true,
}: {
  name: string;
  label: string;
  labels: string[];
  defaultValue?: number | null;
  required?: boolean;
}) {
  return (
    <label className="block text-xs font-medium text-gray-600">
      {label}
      <select
        name={name}
        required={required}
        defaultValue={defaultValue ?? ""}
        className="mt-1 block w-full px-2 py-1.5 border border-gray-300 rounded-lg text-sm text-gray-900 bg-white"
      >
        <option value="" disabled>
          Choose…
        </option>
        {labels.map((l, i) => (
          <option key={i} value={i + 1}>
            {i + 1} — {l}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Card({
  title,
  eyebrow,
  right,
  children,
  className = "",
}: {
  title?: string;
  eyebrow?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-white rounded-2xl border border-gray-200 shadow-sm p-5 ${className}`}>
      {(title || eyebrow || right) && (
        <div className="flex flex-wrap items-end justify-between gap-2 mb-3">
          <div>
            {eyebrow && (
              <div className="text-[10px] uppercase tracking-[0.2em] text-gray-400 font-semibold mb-0.5">
                {eyebrow}
              </div>
            )}
            {title && <h3 className="text-sm font-semibold text-gray-800">{title}</h3>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  href,
  alert = false,
}: {
  label: string;
  value: number | string;
  hint?: string;
  href?: string;
  alert?: boolean;
}) {
  const body = (
    <>
      <div className={`text-2xl font-bold tabular-nums leading-tight ${alert ? "text-red-700" : "text-gray-900"}`}>
        {value}
      </div>
      <div className="text-[11px] font-semibold text-gray-800 mt-1">{label}</div>
      {hint && <div className="text-[10px] text-gray-500 mt-0.5">{hint}</div>}
    </>
  );
  const cls = `block rounded-xl border p-3.5 ${alert ? "border-red-200 bg-red-50" : "border-gray-200 bg-white"}`;
  return href ? (
    <Link href={href} className={`${cls} hover:shadow-md transition-shadow`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export const inputCls =
  "mt-1 block w-full px-2.5 py-1.5 border border-gray-300 rounded-lg text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500";
export const labelCls = "block text-xs font-medium text-gray-600";
export const btnPrimary =
  "inline-flex items-center bg-brand-700 hover:bg-brand-800 text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50";
export const btnSecondary =
  "inline-flex items-center bg-white hover:bg-gray-50 text-gray-800 border border-gray-300 px-4 py-2 rounded-lg text-sm font-medium";
export const btnDanger =
  "inline-flex items-center bg-white hover:bg-red-50 text-red-700 border border-red-200 px-4 py-2 rounded-lg text-sm font-medium";

export function FileInput() {
  return (
    <label className={labelCls}>
      Evidence files (optional)
      <input
        type="file"
        name="files"
        multiple
        className="mt-1 block w-full text-xs text-gray-700 file:mr-3 file:px-3 file:py-1.5 file:rounded-md file:border-0 file:bg-brand-50 file:text-brand-700 file:font-medium"
      />
      <span className="block text-[10px] text-gray-400 mt-0.5">Any document, sheet, photo or scan — up to 10 MB each.</span>
    </label>
  );
}

export function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v.length === 10 ? `${v}T00:00:00Z` : v) : v;
  return Number.isNaN(d.getTime()) ? "—" : d.toISOString().slice(0, 10);
}

export function fmtDateTime(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v;
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}
