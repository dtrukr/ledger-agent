import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db, now } from "../db.ts";
import { dateParam, defineTool, recordUrl, ToolError } from "./types.ts";

export const reasoning = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .describe("Why you are making this entry, in a sentence or two, written for the company; shown with the draft.");

const draftLines = z
  .array(
    z.object({
      account_no: z
        .union([z.string().min(1).max(20), z.number().int().positive().transform(String)])
        .nullable()
        .optional()
        .describe("Account number (account_no in list_accounts). Leave it out when unsure: the line stays unfinished rather than wrong."),
      vat_code: z
        .string()
        .min(1)
        .max(20)
        .nullable()
        .optional()
        .describe("VAT code from list_vat_codes, or null for none. The amount is the GROSS amount; VAT is split out when a person books the draft."),
      amount: z.number().describe("Signed amount: positive = debit (expense, asset), negative = credit (income, bank payment out)."),
      text: z.string().max(500).nullable().optional().describe("Line text"),
    }),
  )
  .min(1)
  .max(50);

type DraftLine = z.infer<typeof draftLines>[number];

export function readDraft(id: string) {
  const draft = db.prepare("select * from drafts where id = ?").get(id) as
    | { id: string; date: string; text: string; reasoning: string; bank_transaction_id: string | null; created_at: string }
    | undefined;
  if (!draft) return null;
  const lines = db.prepare("select account_no, vat_code, amount, text from draft_lines where draft_id = ? order by id").all(id) as DraftLine[];
  const total = Math.round(lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;
  return {
    transaction_id: draft.id,
    status: "draft",
    booked: false,
    date: draft.date,
    text: draft.text,
    reasoning: draft.reasoning,
    bank_transaction_id: draft.bank_transaction_id,
    lines,
    balanced: total === 0,
    url: recordUrl("draft", draft.id),
  };
}

export const journalTools = [
  defineTool({
    name: "create_draft",
    title: "Create draft transaction",
    description:
      "Creates a draft (kladde) from explicit lines: one line per account, signed, balancing to 0. Pass bank_transaction_id to prepare it for a bank line: then one line must be on the bank's ledger account 5810 with the bank line's amount and sign. Nothing is booked: a person reviews and books the draft. The person is asked to approve this call before it runs. Returns the draft with its transaction_id and a url.",
    input: z.object({
      date: dateParam.describe("Transaction date, YYYY-MM-DD"),
      text: z.string().min(1).max(500).describe("What the transaction is"),
      lines: draftLines.describe("The draft's lines; they must sum to 0"),
      bank_transaction_id: z.string().max(100).optional().describe("The bank line this draft books (from search_bank_transactions)"),
      reasoning,
    }),
    hints: { readOnly: false },
    handler: (input) => {
      const company = db.prepare("select locked_until from company where id = 1").get() as { locked_until: string | null };
      if (company.locked_until && input.date <= company.locked_until) {
        throw new ToolError(`The period up to ${company.locked_until} is locked. Use a later date or ask the person.`);
      }
      for (const line of input.lines) {
        if (line.account_no && !db.prepare("select 1 from accounts where account_no = ?").get(line.account_no)) {
          throw new ToolError(`Account ${line.account_no} does not exist. Check list_accounts.`);
        }
        if (line.vat_code && !db.prepare("select 1 from vat_codes where code = ?").get(line.vat_code)) {
          throw new ToolError(`VAT code ${line.vat_code} does not exist. Check list_vat_codes.`);
        }
      }
      if (input.bank_transaction_id && !db.prepare("select 1 from bank_lines where id = ?").get(input.bank_transaction_id)) {
        throw new ToolError(`Bank line ${input.bank_transaction_id} does not exist.`);
      }

      const id = `draft-${randomUUID().slice(0, 8)}`;
      const insertLine = db.prepare("insert into draft_lines (draft_id, account_no, vat_code, amount, text) values (?, ?, ?, ?, ?)");
      db.transaction(() => {
        db.prepare("insert into drafts (id, date, text, reasoning, bank_transaction_id, created_at) values (?, ?, ?, ?, ?, ?)").run(
          id, input.date, input.text, input.reasoning, input.bank_transaction_id ?? null, now(),
        );
        for (const line of input.lines) insertLine.run(id, line.account_no ?? null, line.vat_code ?? null, line.amount, line.text ?? null);
      })();
      return readDraft(id);
    },
  }),
];
