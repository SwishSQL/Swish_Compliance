import { RISK_CATEGORIES, type RiskConfig } from "./rules";
import { RatingSelect, inputCls, labelCls } from "./ui";

/** The risk-context fields shared by the New and Edit forms. */
export default function RiskContextFields({
  cfg,
  departments,
  users,
  value,
}: {
  cfg: RiskConfig;
  departments: { id: number; label: string }[];
  users: { id: number; label: string }[];
  value?: {
    title: string;
    category: string;
    department_id: number | null;
    owner_id: number | null;
    scope: string | null;
    business_process: string | null;
    cause: string | null;
    event_description: string | null;
    consequence: string | null;
    target_likelihood: number;
    target_impact: number;
  };
}) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <label className={`${labelCls} md:col-span-2`}>
        Risk title
        <input name="title" required minLength={3} maxLength={255} defaultValue={value?.title} className={inputCls} />
      </label>
      <label className={labelCls}>
        Category
        <select name="category" required defaultValue={value?.category ?? ""} className={inputCls}>
          <option value="" disabled>Choose…</option>
          {RISK_CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className={labelCls}>
        Department
        <select name="department_id" defaultValue={value?.department_id ?? ""} className={inputCls}>
          <option value="">No department (organisation-wide)</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>{d.label}</option>
          ))}
        </select>
      </label>
      <label className={labelCls}>
        Risk owner
        <select name="owner_id" required defaultValue={value?.owner_id ?? ""} className={inputCls}>
          <option value="" disabled>Choose…</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>{u.label}</option>
          ))}
        </select>
      </label>
      <label className={labelCls}>
        Business process
        <input name="business_process" maxLength={255} defaultValue={value?.business_process ?? ""} className={inputCls} />
      </label>
      <label className={`${labelCls} md:col-span-2`}>
        Scope
        <input name="scope" maxLength={500} defaultValue={value?.scope ?? ""} placeholder="Sites, brands, activities covered" className={inputCls} />
      </label>
      <label className={labelCls}>
        Cause
        <textarea name="cause" required rows={3} defaultValue={value?.cause ?? ""} className={inputCls} />
      </label>
      <label className={labelCls}>
        Risk event
        <textarea name="event_description" required rows={3} defaultValue={value?.event_description ?? ""} className={inputCls} />
      </label>
      <label className={`${labelCls} md:col-span-2`}>
        Consequence
        <textarea name="consequence" required rows={2} defaultValue={value?.consequence ?? ""} className={inputCls} />
      </label>
      <fieldset className="md:col-span-2 grid grid-cols-2 gap-3 border border-gray-200 rounded-xl p-3">
        <legend className="text-xs font-semibold text-gray-700 px-1">Target risk (where the treatments should bring it)</legend>
        <RatingSelect name="target_likelihood" label="Target likelihood" labels={cfg.likelihoodLabels} defaultValue={value?.target_likelihood} />
        <RatingSelect name="target_impact" label="Target impact" labels={cfg.impactLabels} defaultValue={value?.target_impact} />
      </fieldset>
    </div>
  );
}
