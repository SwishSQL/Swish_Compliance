import { setLibraryArchiveAction, updateLibraryRecordAction, type EditableLibraryRecord } from "./recordActions";

export function ArchiveLibraryRecord({ kind, id, active }: {
  kind: "domain" | "framework" | "control" | "check" | "checklist_template";
  id: number;
  active: boolean;
}) {
  return (
    <form action={setLibraryArchiveAction.bind(null, kind, id, active)}>
      <button className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-700">
        {active ? "Archive" : "Restore"}
      </button>
    </form>
  );
}

export function EditLibraryRecord({ kind, record }: {
  kind: EditableLibraryRecord;
  record: { id: number; name: string; description: string | null };
}) {
  return (
    <details className="mb-4 rounded-xl border border-gray-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-medium text-brand-700">Edit {kind === "check" ? "test" : kind}</summary>
      <form action={updateLibraryRecordAction.bind(null, kind)} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={record.id} />
        <label className="block text-sm">Name
          <input name="name" defaultValue={record.name} required maxLength={kind === "check" ? 255 : 200}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
        </label>
        <label className="block text-sm">Description
          <textarea name="description" defaultValue={record.description ?? ""} rows={3} maxLength={10000}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
        </label>
        <button className="rounded-lg bg-brand-700 px-3 py-2 text-sm font-medium text-white">Save changes</button>
      </form>
    </details>
  );
}
