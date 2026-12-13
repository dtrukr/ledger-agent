import { z } from "zod";

// The shape of every tool, as in Regnio: a Zod input with a description on
// every field, a read-only hint, and a handler. The hint decides whether the
// agent may run it freely or has to ask the person first.
export type LedgerTool<S extends z.ZodType = z.ZodType> = {
  name: string;
  title: string;
  description: string;
  input: S;
  hints: { readOnly: boolean };
  handler: (input: z.infer<S>) => unknown;
};

export function defineTool<S extends z.ZodType>(tool: LedgerTool<S>): LedgerTool {
  return tool as unknown as LedgerTool;
}

// Where a record can be opened, so every answer can cite its source.
export function recordUrl(type: string, id: string) {
  return `/records/${type}/${encodeURIComponent(id)}`;
}

// A mistake in the request the agent can fix and retry.
export class ToolError extends Error {}

export const dateParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export function assertOrdered(from: string | undefined, to: string | undefined, field: string) {
  if (from && to && from > to) throw new ToolError(`${field} must not be later than the end of the range.`);
}

// Regnio's list envelope, so the agent sees the same shape for every list.
export function listResponse<T>(resource: string, items: T[], extra: Record<string, unknown> = {}) {
  return { [resource]: items, count: items.length, ...extra };
}
