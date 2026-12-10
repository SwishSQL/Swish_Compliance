// Builds the blank SOP_GRC import template: public/templates/SOP_GRC_Blank_Template.xlsx
//
//   node scripts/make-import-template.mjs
//
// The columns below are exactly the ones src/lib/grcImport/importWorkbook.ts reads.
// Keep the two in step: when the importer starts reading a new column, add it here.
// Importable sheets are header-only on purpose — an example row left in by mistake
// would be imported. The worked example lives on the "Read me" sheet, which the
// importer ignores.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import XLSX from "xlsx";

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../public/templates/SOP_GRC_Blank_Template.xlsx");

// [column, required?, what it is]
const SHEETS = {
  Departments: [
    ["DEPARTMENT ID", "Yes", "Your own short code for the department, e.g. DEPT-PROC. Other sheets point to it."],
    ["DEPARTMENT NAME", "Yes", "Must match a department that already exists under Administration → Departments, spelled the same."],
  ],
  SOPs: [
    ["CODE", "Yes", "Unique SOP code, e.g. PO-SOP-001. Re-uploading the same code updates that SOP."],
    ["TITLE", "Yes", "SOP title."],
    ["VERSION", "No", "e.g. 1.0. Defaults to 1.0."],
    ["EFFECTIVE DATE", "No", "dd/mm/yyyy, e.g. 15/01/2026."],
    ["NEXT REVIEW DATE", "No", "A review cycle in words, e.g. Every 6 months, Quarterly, Annual. Needs an effective date to work out the review date."],
    ["PURPOSE", "No", "SOP content section."],
    ["SCOPE", "No", "SOP content section."],
    ["PROCESS FLOW", "No", "SOP content section."],
    ["ROLES & RESPONSIBILITIES", "No", "SOP content section."],
    ["INPUTS & OUTPUTS", "No", "SOP content section."],
    ["TOOLS & FORMS", "No", "SOP content section."],
    ["KEY PERFORMANCE INDICATORS (KPIs)", "No", "SOP content section."],
    ["OWNERSHIP & REVIEW", "No", "SOP content section."],
    ["APPENDICES - READY TO USE FORMS", "No", "SOP content section."],
    ["SIGNATURES & APPROVAL", "No", "SOP content section."],
  ],
  Domains: [
    ["DEPARTMENT ID", "Yes", "A DEPARTMENT ID from the Departments sheet. This is the department the SOP is audited under."],
    ["DOMAIN ID", "Yes", "Unique domain code, e.g. DOM-PROC-PO."],
    ["DOMAIN NAME", "Yes", "Domain name."],
    ["DOMAIN DESCRIPTION", "No", ""],
    ["RELATED SOP CODE", "Yes", "The SOP's CODE. Links the domain to that SOP, and gives the SOP its department."],
    ["DOMAIN REVIEW SCOPE & METHOD", "No", "How the domain is reviewed."],
    ["GO TO / OBTAIN", "No", "Where to go and what to obtain."],
    ["REVIEW", "No", "What to review."],
    ["HOW TO VERIFY", "No", ""],
  ],
  Frameworks: [
    ["DEPARTMENT ID", "Yes", "A DEPARTMENT ID from the Departments sheet."],
    ["FRAMEWORK ID", "Yes", "Unique framework code, e.g. FW-PROC-PO."],
    ["DOMAIN ID", "Yes", "The DOMAIN ID this framework sits under."],
    ["DOMAIN NAME", "No", "Shown as the framework's category."],
    ["FRAMEWORK NAME", "Yes", ""],
    ["FRAMEWORK DESCRIPTION", "No", ""],
    ["RELATED SOP CODE", "Yes", "The SOP's CODE."],
    ["RELATED SOP TITLE", "No", "Shown next to the code as the framework's reference."],
  ],
  Controls: [
    ["CONTROL ID", "Yes", "Unique control code, e.g. CTRL-PROC-001."],
    ["FRAMEWORK ID", "Yes", "The FRAMEWORK ID this control belongs to."],
    ["CONTROL NAME", "Yes", ""],
    ["CONTROL OBJECTIVE", "No", "Stored as the control's requirement."],
    ["CONTROL DESCRIPTION", "No", ""],
    ["RELATED SOP CODE", "No", "Links the control to that SOP."],
    ["RELATED PROCESS STEP", "No", "Stored as the clause reference."],
    ["RISK / ISSUE COVERED", "No", "Added to the control description."],
    ["CONTROL OWNER", "No", "Stored as the control's category."],
    ["REVIEWER PROMPT / WHAT TO ASK FOR", "No", "Guidance shown to the auditor."],
  ],
  "Tests & Evidences": [
    ["TEST ID", "Yes", "Unique test code, e.g. TST-PROC-001."],
    ["CONTROL ID", "Yes", "The CONTROL ID this test checks."],
    ["TEST NAME", "Yes", ""],
    ["TEST PROCEDURE", "No", "How to perform the test."],
    ["TEST FREQUENCY", "No", "e.g. Monthly, Quarterly."],
    ["EVIDENCE ID", "No", ""],
    ["EVIDENCE NAME", "No", ""],
    ["EVIDENCE DESCRIPTION", "No", ""],
    ["EVIDENCE OWNER", "No", "Stored as the performer role."],
  ],
  Checklists: [
    ["CHECKLIST ID", "Yes", "Unique checklist code, e.g. CHK-PROC-001."],
    ["TEST ID", "Yes", "The TEST ID this checklist belongs to. One checklist per test."],
    ["DOMAIN NAME", "No", "Shown as the checklist's category."],
    ["CHECKLIST NAME", "Yes", ""],
    ["CHECKLIST DESCRIPTION", "No", ""],
  ],
  Questions: [
    ["QUESTION ID", "No", "Leave empty and the system numbers it, e.g. CHK-PROC-001-Q01."],
    ["CHECKLIST ID", "Yes", "The CHECKLIST ID the question belongs to. A code that is not on the Checklists sheet stops the import."],
    ["TEST ID", "Yes", "The TEST ID the question is asked under (links the question to the test)."],
    ["QUESTION", "Yes", "The question text."],
    ["ANSWER TYPE", "No", "e.g. Yes / No / N/A."],
    ["EXPECTED ANSWER", "No", "e.g. Yes."],
    ["EVIDENCE REQUIRED", "No", "Yes or No, or a description."],
    ["MANDATORY", "No", "Yes marks the question as critical."],
    ["FINDING TRIGGER", "No", "What counts as a finding. The value on the first question row is used as every test's fail criteria."],
    ["SECTION", "No", "Groups questions on the audit page."],
    ["REVIEW NOTE", "No", ""],
  ],
  "HTML Maps": [
    ["SOP CODE", "No", "Optional sheet. The SOP's CODE."],
    ["DRIVE URL", "No", "A link to the SOP document, shown as the SOP's file link."],
    ["STATUS", "No", "Current marks the preferred link when a SOP has several."],
  ],
};

const wb = XLSX.utils.book_new();

// ── Read me ──────────────────────────────────────────────────────────
const readme = [
  ["SOP_GRC import template"],
  [""],
  ["How to use"],
  ["1. Fill the sheets, one row per record. Leave the header row as it is."],
  ["2. In the app: Administration → Import Data → choose this file → keep \"Preview only\" ticked → Preview import."],
  ["3. When the preview looks right, untick \"Preview only\" and upload the same file again."],
  [""],
  ["The chain"],
  ["Department → SOP → Domain → Framework → Control → Test → Checklist → Question."],
  ["Each row points at its parent by code: a Framework names its DOMAIN ID, a Control its FRAMEWORK ID, a Test its CONTROL ID,"],
  ["a Checklist its TEST ID, a Question its CHECKLIST ID and TEST ID. Codes must match exactly (same spelling and case)."],
  [""],
  ["Rules"],
  ["• Departments must already exist under Administration → Departments. DEPARTMENT NAME must match one; otherwise the whole import stops."],
  ["• Re-uploading is safe: every row is matched on its code and updated. Nothing is deleted if you leave a row out."],
  ["• Imported SOPs are saved as Approved (locked), so check the content before the real import."],
  ["• A SOP gets its department from the first Domain that names it (RELATED SOP CODE + DEPARTMENT ID)."],
  ["• Dates are dd/mm/yyyy. Empty cells are fine wherever the column is marked \"No\" below."],
  ["• Sheets the importer does not know (like this one) are ignored."],
  [""],
  ["Worked example: one row per sheet (do not paste these into the real sheets)"],
  ["Departments", "DEPT-PROC", "Procurement"],
  ["SOPs", "PO-SOP-001", "Purchase Order SOP", "1.0", "15/01/2026", "Every 6 months"],
  ["Domains", "DEPT-PROC", "DOM-PROC-PO", "Purchase order management", "", "PO-SOP-001"],
  ["Frameworks", "DEPT-PROC", "FW-PROC-PO", "DOM-PROC-PO", "Purchase order management", "End-to-end PO governance", "", "PO-SOP-001", "Purchase Order SOP"],
  ["Controls", "CTRL-PROC-001", "FW-PROC-PO", "Approval before commitment", "", "", "PO-SOP-001"],
  ["Tests & Evidences", "TST-PROC-001", "CTRL-PROC-001", "Verify approval before commitment", "Sample 25 POs and check the approval date", "Monthly"],
  ["Checklists", "CHK-PROC-001", "TST-PROC-001", "Purchase order management", "Approval before commitment checklist"],
  ["Questions", "", "CHK-PROC-001", "TST-PROC-001", "Was the PO approved before it was sent to the supplier?", "Yes / No / N/A", "Yes", "Yes", "Yes", "No"],
  [""],
  ["Columns"],
  ["Sheet", "Column", "Required", "What it is"],
  ...Object.entries(SHEETS).flatMap(([sheet, cols]) => cols.map(([c, req, note]) => [sheet, c, req, note])),
];
const rm = XLSX.utils.aoa_to_sheet(readme);
rm["!cols"] = [{ wch: 20 }, { wch: 36 }, { wch: 12 }, { wch: 90 }, { wch: 14 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 10 }];
XLSX.utils.book_append_sheet(wb, rm, "Read me");

// ── Importable sheets: headers only ─────────────────────────────────
for (const [sheet, cols] of Object.entries(SHEETS)) {
  const ws = XLSX.utils.aoa_to_sheet([cols.map(([c]) => c)]);
  ws["!cols"] = cols.map(([c]) => ({ wch: Math.max(16, Math.min(40, c.length + 4)) }));
  XLSX.utils.book_append_sheet(wb, ws, sheet);
}

mkdirSync(dirname(out), { recursive: true });
XLSX.writeFile(wb, out);
console.log("wrote", out);
