import { archiveQuestionAction, editQuestionAction } from "./questionActions";
import DeleteItemButton from "./DeleteItemButton";

export default function QuestionManagement({ item, canEdit, canDelete }: {
  item: {
    id: number; template_id: number; question: string; guidance: string | null;
    weight: number; is_critical: boolean; is_active: boolean; has_history: boolean;
  };
  canEdit: boolean;
  canDelete: boolean;
}) {
  if (!item.is_active) return <span className="text-xs text-gray-500">Archived</span>;
  return (
    <div className="mt-2 flex flex-wrap gap-3 text-xs">
      {canEdit && (
        <details className="min-w-0">
          <summary className="cursor-pointer font-medium text-brand-700">Edit question</summary>
          <form action={editQuestionAction} className="mt-2 space-y-2 text-left">
            <input type="hidden" name="id" value={item.id} />
            <label className="block">Question
              <textarea className="block w-full rounded border border-gray-300 p-2"
                name="question" defaultValue={item.question} required rows={3} />
            </label>
            <label className="block">Guidance
              <textarea className="block w-full rounded border border-gray-300 p-2"
                name="guidance" defaultValue={item.guidance ?? ""} rows={2} />
            </label>
            <label className="block">Weight
              <input className="ml-2 w-16 rounded border border-gray-300 p-1" name="weight"
                type="number" min={1} max={10} defaultValue={item.weight} required />
            </label>
            <label className="flex gap-2">
              <input type="checkbox" name="is_critical" defaultChecked={item.is_critical} />
              Critical
            </label>
            {item.has_history && <p className="text-gray-600">Changes create a new version for future audits.</p>}
            <button className="rounded bg-brand-700 px-3 py-1.5 font-medium text-white">Save question</button>
          </form>
        </details>
      )}
      {canDelete && (
        <form action={archiveQuestionAction.bind(null, item.id)}>
          <button className="text-gray-700 hover:underline">Archive</button>
        </form>
      )}
      {canDelete && !item.has_history && (
        <DeleteItemButton itemId={item.id} templateId={item.template_id} question={item.question} />
      )}
    </div>
  );
}
