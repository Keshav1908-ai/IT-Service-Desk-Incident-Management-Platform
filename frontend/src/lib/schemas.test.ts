import { describe, expect, it } from "vitest";

import { loginSchema, passwordChangeSchema, ticketSchema, toTicketPayload, validateAttachment } from "./schemas";

const validTicket = {
  title: "VPN disconnects every 20 minutes",
  description: "Since this morning the VPN client drops and reconnects repeatedly.",
  category_id: "3",
  subcategory_id: "",
  impact: "medium" as const,
  urgency: "high" as const,
  affected_department_id: "",
  affected_service: " VPN ",
  contact_method: "email" as const,
  contact_details: "",
  requester_id: "",
};

describe("loginSchema", () => {
  it("requires a valid email and a password", () => {
    const r = loginSchema.safeParse({ email: "not-an-email", password: "" });
    expect(r.success).toBe(false);
    const fields = r.error!.issues.map((i) => i.path[0]);
    expect(fields).toContain("email");
    expect(fields).toContain("password");
  });

  it("trims and accepts good credentials", () => {
    const r = loginSchema.safeParse({ email: "  admin@demo.example.com ", password: "x" });
    expect(r.success).toBe(true);
    expect(r.data!.email).toBe("admin@demo.example.com");
  });
});

describe("ticketSchema", () => {
  it("accepts a complete ticket", () => {
    expect(ticketSchema.safeParse(validTicket).success).toBe(true);
  });

  it.each([
    ["title", "VPN", "at least 5"],
    ["description", "broken", "at least 10"],
    ["category_id", "", "Choose a category"],
  ])("rejects a short or missing %s", (field, value, message) => {
    const r = ticketSchema.safeParse({ ...validTicket, [field]: value });
    expect(r.success).toBe(false);
    const issue = r.error!.issues.find((i) => i.path[0] === field)!;
    expect(issue.message).toContain(message);
  });

  it("rejects unknown impact levels", () => {
    expect(ticketSchema.safeParse({ ...validTicket, impact: "critical" }).success).toBe(false);
  });

  it("builds the API payload with numeric ids and nulls for blanks", () => {
    const payload = toTicketPayload(ticketSchema.parse(validTicket));
    expect(payload).toMatchObject({
      category_id: 3, subcategory_id: null, affected_department_id: null, requester_id: null,
      affected_service: "VPN", contact_details: null, impact: "medium", urgency: "high",
    });
  });
});

describe("passwordChangeSchema", () => {
  it("mirrors the backend policy: 8+ characters with letters and numbers", () => {
    expect(passwordChangeSchema.safeParse({ current_password: "old", new_password: "abcdefgh", confirm: "abcdefgh" }).success).toBe(false);
    expect(passwordChangeSchema.safeParse({ current_password: "old", new_password: "abc12", confirm: "abc12" }).success).toBe(false);
    expect(passwordChangeSchema.safeParse({ current_password: "old", new_password: "Relay2026", confirm: "Relay2026" }).success).toBe(true);
  });

  it("requires the confirmation to match", () => {
    const r = passwordChangeSchema.safeParse({ current_password: "old", new_password: "Relay2026", confirm: "Relay2027" });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0].path).toEqual(["confirm"]);
  });
});

describe("validateAttachment", () => {
  const file = (name: string, size: number) => new File([new Uint8Array(size)], name);
  it("allows common evidence files", () => {
    expect(validateAttachment(file("screenshot.png", 2048))).toBeNull();
    expect(validateAttachment(file("vpn.LOG", 10))).toBeNull();
  });
  it("rejects executables, empty and oversized files", () => {
    expect(validateAttachment(file("setup.exe", 10))).toMatch(/not allowed/);
    expect(validateAttachment(file("empty.txt", 0))).toMatch(/empty/);
    expect(validateAttachment(file("huge.zip", 11 * 1024 * 1024))).toMatch(/larger than/);
  });
});
