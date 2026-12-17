import { z } from "zod";

/** Client-side validation mirrors the backend's Pydantic rules; the server remains authoritative. */

export const loginSchema = z.object({
  email: z.string().trim().min(1, "Enter your email address").email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});
export type LoginValues = z.infer<typeof loginSchema>;

const level = z.enum(["high", "medium", "low"], { message: "Choose a level" });

export const ticketSchema = z.object({
  title: z.string().trim().min(5, "Use at least 5 characters so engineers can triage quickly").max(200, "Keep the title under 200 characters"),
  description: z.string().trim().min(10, "Describe the problem in at least 10 characters").max(20000, "Description is too long"),
  category_id: z.string().min(1, "Choose a category"),
  subcategory_id: z.string().optional(),
  impact: level,
  urgency: level,
  affected_department_id: z.string().optional(),
  affected_service: z.string().trim().max(150, "Keep this under 150 characters").optional(),
  contact_method: z.enum(["email", "phone", "chat", "in_person"]),
  contact_details: z.string().trim().max(255).optional(),
  requester_id: z.string().optional(),
});
export type TicketFormValues = z.infer<typeof ticketSchema>;

export function toTicketPayload(v: TicketFormValues) {
  const num = (s?: string) => (s ? Number(s) : null);
  return {
    title: v.title.trim(),
    description: v.description.trim(),
    category_id: Number(v.category_id),
    subcategory_id: num(v.subcategory_id),
    impact: v.impact,
    urgency: v.urgency,
    affected_department_id: num(v.affected_department_id),
    affected_service: v.affected_service?.trim() || null,
    contact_method: v.contact_method,
    contact_details: v.contact_details?.trim() || null,
    requester_id: num(v.requester_id),
  };
}

/** Mirrors backend password policy (app/schemas/user.py): 8+ characters with letters and numbers. */
export const passwordRule = z.string()
  .min(8, "Use at least 8 characters")
  .max(128, "Use at most 128 characters")
  .regex(/[A-Za-z]/, "Include at least one letter")
  .regex(/\d/, "Include at least one number");

export const passwordChangeSchema = z.object({
  current_password: z.string().min(1, "Enter your current password"),
  new_password: passwordRule,
  confirm: z.string(),
}).refine((v) => v.new_password === v.confirm, { path: ["confirm"], message: "Passwords don't match" })
  .refine((v) => v.new_password !== v.current_password, { path: ["new_password"], message: "Choose a password you haven't just used" });
export type PasswordChangeValues = z.infer<typeof passwordChangeSchema>;

export const ATTACHMENT_TYPES = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".txt", ".log", ".csv", ".json", ".xml", ".docx", ".xlsx", ".pptx", ".zip"];
export const MAX_ATTACHMENT_MB = 10;

export function validateAttachment(file: File): string | null {
  const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")).toLowerCase() : "";
  if (!ATTACHMENT_TYPES.includes(ext)) return `${file.name}: file type not allowed`;
  if (file.size > MAX_ATTACHMENT_MB * 1024 * 1024) return `${file.name}: larger than ${MAX_ATTACHMENT_MB} MB`;
  if (file.size === 0) return `${file.name}: file is empty`;
  return null;
}
