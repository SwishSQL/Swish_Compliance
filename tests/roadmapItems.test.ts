import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  filterRoadmapItems,
  parseRoadmapFilters,
  roadmapOptions,
  roadmapQuery,
  sortRoadmapItems,
  summarizeRoadmap,
  type RoadmapFilters,
  type RoadmapItem,
} from "../src/features/roadmap/items.ts";

const TODAY = "2026-11-30";
const none: RoadmapFilters = { type: null, department: null, owner: null, status: null, due: null };

function item(over: Partial<RoadmapItem> & { key: string }): RoadmapItem {
  return {
    group: "capa",
    isCapa: true,
    title: over.key,
    href: "/x",
    source: "Audit #1 finding",
    sourceHref: "/audits/1",
    ownerId: 7,
    ownerName: "Owner Seven",
    departmentId: 10,
    departmentName: "Procurement",
    dueDate: null,
    statusKey: "capa:in_progress",
    statusLabel: "CAPA — In progress",
    severity: null,
    ...over,
  };
}

const items: RoadmapItem[] = [
  item({ key: "audit:1", group: "audit_work", isCapa: false, statusKey: "audit:in_progress", statusLabel: "Audit in progress", dueDate: "2026-12-05" }),
  item({ key: "audit:2", group: "verification", isCapa: false, statusKey: "audit:submitted", statusLabel: "Submitted — awaiting finalization", ownerId: null, ownerName: null }),
  item({ key: "finding:2:9", group: "awaiting_assignment", isCapa: false, statusKey: "finding:no_capa", statusLabel: "Finding — no CAPA yet", ownerId: null, ownerName: null }),
  item({ key: "capa:1", dueDate: "2026-11-29" }), // overdue
  item({ key: "capa:2", dueDate: "2026-11-30" }), // due today: not overdue
  item({ key: "capa:3", dueDate: "2026-12-20", departmentId: 20, departmentName: "Finance", ownerId: 8, ownerName: "Owner Eight" }),
  item({ key: "capa:4", group: "awaiting_assignment", statusKey: "capa:open", statusLabel: "CAPA — Open", ownerId: null, ownerName: null, departmentId: null, departmentName: null }),
  item({ key: "capa:5", group: "verification", statusKey: "capa:pending_compliance_verification", statusLabel: "CAPA — Pending compliance verification", dueDate: "2026-11-01" }),
];

const keys = (xs: RoadmapItem[]) => xs.map((x) => x.key);

test("summary: sections, and CAPA totals that cut across sections", () => {
  const s = summarizeRoadmap(items, TODAY);
  assert.equal(s.audit_work, 1);
  assert.equal(s.awaiting_assignment, 2); // finding without CAPA + unowned CAPA
  assert.equal(s.capa, 3);
  assert.equal(s.verification, 2); // submitted audit + CAPA in review
  assert.equal(s.open_capa, 5); // every CAPA, whatever its section
  assert.equal(s.overdue_capa, 2); // capa:1 and capa:5
  assert.equal(s.risk_treatment, 0);
});

test("due date: due today is not overdue; overdue and upcoming windows", () => {
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, due: "overdue" }, TODAY)), ["capa:1", "capa:5"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, due: "7" }, TODAY)), ["audit:1", "capa:2"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, due: "30" }, TODAY)), ["audit:1", "capa:2", "capa:3"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, due: "none" }, TODAY)), ["audit:2", "finding:2:9", "capa:4"]);
});

test("filters: department, owner, status and type combine", () => {
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, department: 20 }, TODAY)), ["capa:3"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, department: "none" }, TODAY)), ["capa:4"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, owner: "none" }, TODAY)), ["audit:2", "finding:2:9", "capa:4"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, owner: 8 }, TODAY)), ["capa:3"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, status: "capa:open" }, TODAY)), ["capa:4"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, type: "verification" }, TODAY)), ["audit:2", "capa:5"]);
  assert.deepEqual(keys(filterRoadmapItems(items, { ...none, type: "overdue_capa", department: 10 }, TODAY)), ["capa:1", "capa:5"]);
  assert.equal(filterRoadmapItems(items, { ...none, type: "open_capa" }, TODAY).length, 5);
  assert.equal(filterRoadmapItems(items, none, TODAY).length, items.length);
});

test("sort: overdue first, then nearest due date, undated last", () => {
  assert.deepEqual(keys(sortRoadmapItems(items, TODAY)), [
    "capa:5",
    "capa:1",
    "capa:2",
    "audit:1",
    "capa:3",
    "audit:2",
    "capa:4",
    "finding:2:9",
  ]);
});

test("filter options come from the items, with explicit 'none' choices", () => {
  const o = roadmapOptions(items);
  assert.deepEqual(o.departments.map((d) => d.label), ["Finance", "Procurement", "No department"]);
  assert.deepEqual(o.owners.map((d) => d.label), ["Owner Eight", "Owner Seven", "No owner yet"]);
  assert.ok(o.statuses.some((s) => s.value === "finding:no_capa"));
});

test("query string: parsed strictly and round-trips", () => {
  const f = parseRoadmapFilters({ type: "overdue_capa", department: "10", owner: "none", status: "capa:open", due: "7" });
  assert.deepEqual(f, { type: "overdue_capa", department: 10, owner: "none", status: "capa:open", due: "7" });
  assert.equal(roadmapQuery(f), "/roadmap?type=overdue_capa&department=10&owner=none&status=capa%3Aopen&due=7");
  assert.equal(roadmapQuery(none), "/roadmap");
  assert.deepEqual(
    parseRoadmapFilters({ type: "nope", department: "1 OR 1=1", owner: "-4", status: "x'; --", due: "soon" }),
    none
  );
});

test("Roadmap reads live from source records and shares Reports' open-CAPA rule", () => {
  const repo = fs.readFileSync(new URL("../src/features/roadmap/repository.ts", import.meta.url), "utf8");
  assert.ok(repo.includes('openCapaSql("ca")'));
  assert.doesNotMatch(repo, /INSERT|UPDATE |DELETE /);
  const page = fs.readFileSync(new URL("../src/app/(authed)/roadmap/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /pending_review'\)/); // the SOP status that never existed
  assert.ok(page.includes('requirePermission("records.view_all")'));
});
