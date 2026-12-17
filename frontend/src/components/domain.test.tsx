import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { SLAInfo } from "@/lib/types";
import { renderUi } from "@/test/render";
import { PriorityBadge, SlaFuse, StatusBadge } from "./domain";

const sla = (over: Partial<SLAInfo>): SLAInfo => ({
  status: "on_track", percent_consumed: 20, remaining_seconds: 4 * 3600, is_paused: false,
  response_status: "met", response_remaining_seconds: null, policy_name: "P2 High", ...over,
});

describe("PriorityBadge", () => {
  it("pairs the priority code with a text label (never colour alone)", () => {
    renderUi(<PriorityBadge priority="P1" />);
    expect(screen.getByText("P1")).toBeInTheDocument();
    expect(screen.getByText("Critical")).toBeInTheDocument();
  });

  it("hides the label in compact mode and marks overrides", () => {
    renderUi(<PriorityBadge priority="P3" compact overridden />);
    expect(screen.queryByText("Medium")).not.toBeInTheDocument();
    expect(screen.getByLabelText("overridden")).toBeInTheDocument();
  });
});

describe("StatusBadge", () => {
  it("renders the human status name", () => {
    renderUi(<StatusBadge status="pending_requester" />);
    expect(screen.getByText("Pending requester")).toBeInTheDocument();
  });
});

describe("SlaFuse", () => {
  it("shows time remaining for a live clock", () => {
    renderUi(<SlaFuse sla={sla({})} />);
    expect(screen.getByText("4h left")).toBeInTheDocument();
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "20");
  });

  it("shows how long a breached ticket is overdue", () => {
    renderUi(<SlaFuse sla={sla({ status: "breached", percent_consumed: 130, remaining_seconds: -90 * 60 })} />);
    expect(screen.getByText("1h 30m over")).toBeInTheDocument();
    expect(screen.getByRole("meter")).toHaveAccessibleName("SLA Breached");
  });

  it("labels paused clocks", () => {
    renderUi(<SlaFuse sla={sla({ status: "paused", is_paused: true })} />);
    expect(screen.getByText("Paused")).toBeInTheDocument();
  });

  it("handles tickets with no SLA", () => {
    renderUi(<SlaFuse sla={sla({ status: null })} />);
    expect(screen.getByText("No SLA")).toBeInTheDocument();
  });
});
