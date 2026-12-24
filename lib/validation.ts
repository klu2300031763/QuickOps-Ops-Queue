import { skills } from "./types.ts";
import type { NewRequest } from "./types.ts";

export class ValidationError extends Error {
  fields: Record<string, string>;
  constructor(fields: Record<string, string>) {
    super("Invalid request");
    this.fields = fields;
  }
}
export function validateRequest(input: unknown): NewRequest {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ValidationError({ body: "Expected a JSON object." });
  }
  const value = input as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const title = typeof value.title === "string" ? value.title.trim() : "";
  if ([...title].length < 3 || [...title].length > 120) errors.title = "Enter 3–120 characters.";
  if (value.priority !== 1 && value.priority !== 2 && value.priority !== 3) errors.priority = "Choose priority 1, 2 or 3.";
  if (!skills.some(skill => skill === value.skill)) errors.skill = "Choose api, ui, data or security.";
  if (typeof value.effortPoints !== "number" || !Number.isInteger(value.effortPoints) || value.effortPoints < 1 || value.effortPoints > 5) errors.effortPoints = "Enter a whole number from 1 to 5.";
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { title, priority: value.priority, skill: value.skill, effortPoints: value.effortPoints } as NewRequest;
}
