import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p: string) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

test("every record page on the chain shows the linked-records trail, after its own access check", () => {
  const pages: [string, string, RegExp][] = [
    ["../src/app/(authed)/sops/[id]/page.tsx", "sop", /canViewSop\(/],
    ["../src/app/(authed)/controls/[id]/page.tsx", "control", /requirePermission\("grc\.view"\)/],
    ["../src/app/(authed)/tests/[id]/page.tsx", "test", /requirePermission\("grc\.view"\)/],
    ["../src/app/(authed)/checklists/templates/[id]/page.tsx", "checklist", /requirePermission\("grc\.view"\)/],
    ["../src/app/(authed)/audits/[id]/page.tsx", "audit", /if \(!isOwner && !isAssignee/],
    ["../src/app/(authed)/capa/[id]/page.tsx", "capa", /canViewCapa\(/],
  ];
  for (const [path, kind, gate] of pages) {
    const src = read(path);
    const panel = src.indexOf(`<LinkedRecordsPanel kind="${kind}" id={id} user={user} />`);
    assert.ok(panel > 0, `${kind}: panel missing`);
    const g = src.search(gate);
    assert.ok(g > 0 && g < panel, `${kind}: access check must come before the panel`);
  }
});

test("linked SOPs, audits and CAPAs are filtered with the same rules as their own pages", () => {
  const src = read("../src/features/links/linkedRecords.ts");
  assert.match(src, /rows\.filter\(\(r\) => canViewSop\(viewer, r\)\)/);
  assert.match(src, /rows\.filter\(\(r\) => canViewCapa\(viewer, r\)\)/);
  assert.match(src, /viewer\.permissions\.has\("capa\.monitor"\)/);
  // Ids are passed as one JSON parameter, never spliced into the SQL.
  assert.doesNotMatch(src, /IN \(\$\{/);
});

test("the trail shows the six steps in chain order", () => {
  const src = read("../src/features/links/linkedRecords.ts");
  const order = ["sopItems(", "controlItems(", "testItems(", "checklistItems(", "auditItems(", "capaItems("];
  const at = src.indexOf("return Promise.all([");
  let last = at;
  for (const fn of order) {
    const i = src.indexOf(fn, last);
    assert.ok(i > last, `${fn} out of order`);
    last = i;
  }
});
