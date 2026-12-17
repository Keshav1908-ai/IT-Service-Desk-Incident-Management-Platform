import { describe, expect, it } from "vitest";

import { describeRule } from "./AutomationPage";

describe("describeRule", () => {
  it("explains auto-assignment in plain words", () => {
    expect(describeRule({ trigger_type: "ticket_created", conditions: { priorities: [] }, actions: { auto_assign: true } }))
      .toMatch(/assigned to the least-loaded available engineer/);
  });

  it("includes thresholds, priorities and targets", () => {
    const text = describeRule({ trigger_type: "unacknowledged", conditions: { minutes: 15, priorities: ["P1", "P2"] }, actions: { notify: "team_lead", escalate: true } });
    expect(text).toBe("If a P1/P2 ticket isn't acknowledged within 15 minutes, notify the team lead and mark it escalated.");
  });

  it("covers reopen rules", () => {
    expect(describeRule({ trigger_type: "repeated_reopen", conditions: { count: 2 }, actions: { notify: "manager", escalate: false } }))
      .toBe("If a ticket is reopened 2 or more times, notify IT managers.");
  });
});
