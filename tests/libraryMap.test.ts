import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  contextQuery,
  controlRelevantToSop,
  filterMap,
  frameworksForSop,
  idParam,
  type LibraryMap,
  type MapFramework,
} from "../src/features/library/mapRules.ts";

// Procurement framework shared by two SOPs: SOP 1 owns it (frameworks.sop_id),
// SOP 2 reaches it only through one control linked to it.
const proc: MapFramework = {
  id: 10,
  code: "FW-PROC",
  name: "Procurement controls",
  category: "Finance",
  is_active: true,
  domain: { id: 3, name: "Procurement", code: "DOM-PRC" },
  sops: [
    { id: 1, code: "PRC-01", title: "Procurement SOP", status: "approved", via: ["framework"] },
    { id: 2, code: "FIN-04", title: "Payments SOP", status: "approved", via: ["control"] },
  ],
  controls: [
    { id: 100, code: "C-PO", name: "PO approval", health_status: "healthy", sop_ids: [] },
    { id: 101, code: "C-FIN", name: "Finance clearance", health_status: "failing", sop_ids: [2] },
  ],
  tests: [
    { id: 1000, code: "T-1", name: "PO sample", control_id: 100, last_status: null },
    { id: 1001, code: "T-2", name: "Clearance sample", control_id: 101, last_status: "failing" },
  ],
};
const unmapped: MapFramework = {
  id: 11, code: "FW-X", name: "Orphan", category: null, is_active: false, domain: null, sops: [], controls: [], tests: [],
};
const map: LibraryMap = { frameworks: [proc, unmapped], domains: [], sops: [], controls: [] };

test("relevance: the owning SOP gets every control; a control-linked SOP only its own", () => {
  assert.equal(controlRelevantToSop(proc, proc.controls[0], 1), true);
  assert.equal(controlRelevantToSop(proc, proc.controls[1], 1), true);
  assert.equal(controlRelevantToSop(proc, proc.controls[0], 2), false);
  assert.equal(controlRelevantToSop(proc, proc.controls[1], 2), true);
  assert.equal(controlRelevantToSop(proc, proc.controls[0], 99), false);
});

test("SOP → frameworks, with only that SOP's controls and tests", () => {
  const forPayments = frameworksForSop(map, 2);
  assert.equal(forPayments.length, 1);
  assert.deepEqual(forPayments[0].controls.map((c) => c.id), [101]);
  assert.deepEqual(forPayments[0].tests.map((t) => t.id), [1001]);
  assert.deepEqual(forPayments[0].via, ["control"]);
  assert.equal(frameworksForSop(map, 1)[0].tests.length, 2);
  assert.equal(frameworksForSop(map, 42).length, 0);
});

test("map filters: by SOP, control, domain and text across every visible value", () => {
  const ids = (xs: MapFramework[]) => xs.map((f) => f.id);
  const none = { search: null, domain: null, sop: null, control: null };
  assert.deepEqual(ids(filterMap(map.frameworks, { ...none, sop: 1 })), [10]);
  assert.deepEqual(ids(filterMap(map.frameworks, { ...none, control: 101 })), [10]);
  assert.deepEqual(ids(filterMap(map.frameworks, { ...none, domain: 3 })), [10]);
  assert.deepEqual(ids(filterMap(map.frameworks, { ...none, search: "fin-04" })), [10]); // SOP code
  assert.deepEqual(ids(filterMap(map.frameworks, { ...none, search: "clearance" })), [10]); // control name
  assert.deepEqual(ids(filterMap(map.frameworks, { ...none, search: "orphan" })), [11]);
  assert.deepEqual(ids(filterMap(map.frameworks, { ...none, sop: 1, control: 999 })), []);
});

test("context links and ids from the query string", () => {
  assert.equal(contextQuery({ sop: 1, fw: 10 }), "?sop=1&fw=10");
  assert.equal(contextQuery({}), "");
  assert.equal(idParam("12"), 12);
  assert.equal(idParam("0"), null);
  assert.equal(idParam("1 OR 1=1"), null);
  assert.equal(idParam(undefined), null);
});

test("links come only from stored relationships, never from matching names", () => {
  const src = fs.readFileSync(new URL("../src/features/library/mapping.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /LIKE|SOUNDEX|DIFFERENCE\(/i);
  for (const link of ["FROM sop_frameworks l", "JOIN sop_domains d", "s.home_domain_id = f.domain_id", "cl.entity_type = 'sop'"]) {
    assert.ok(src.includes(link), link);
  }
  // SOPs are filtered by the SOP page's own rule, frameworks by domain scope.
  assert.match(src, /canViewSop\(actor, s\)/);
  assert.match(src, /scoped\.frameworkIds\.includes/);
});

test("Frameworks opens on the Mapping view; the list stays available", () => {
  const page = fs.readFileSync(new URL("../src/app/(authed)/frameworks/page.tsx", import.meta.url), "utf8");
  assert.match(page, /if \(sp\.view !== "list"\) return <FrameworkMapView/);
});
