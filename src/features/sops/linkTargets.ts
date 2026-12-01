import "server-only";

export const SOP_LINK_TARGETS = {
  domain: { table: "domains", links: "sop_domains", targetColumn: "domain_id", sopColumn: "sop_id", qualifier: "", path: "/domains" },
  framework: { table: "frameworks", links: "sop_frameworks", targetColumn: "framework_id", sopColumn: "sop_id", qualifier: "", path: "/frameworks" },
  control: { table: "controls", links: "control_links", targetColumn: "control_id", sopColumn: "entity_id", qualifier: " AND entity_type = N'sop'", path: "/controls" },
  test: { table: "checks", links: "sop_tests", targetColumn: "test_id", sopColumn: "sop_id", qualifier: "", path: "/tests" },
} as const;

export type SopLinkKind = keyof typeof SOP_LINK_TARGETS;
