import { z } from "zod";
import { readDb } from "../db.ts";
import { assertOrdered, dateParam, defineTool, listResponse, recordUrl, ToolError } from "./types.ts";

type InvoiceRow = {
  id: string; invoice_no: string; contact_id: string; contact_name: string; date: string; due_date: string;
  status: string; description: string; hours: number; rate: number; net: number; vat: number; gross: number; paid_date: string | null;
};

const SELECT = `select i.*, c.name as contact_name from invoices i join contacts c on c.id = i.contact_id`;

export function invoiceDto(row: InvoiceRow) {
  const booked = row.status !== "DRAFT";
  const paid = row.status === "PAID" ? row.gross : 0;
  return {
    invoice_id: row.id,
    invoice_no: row.invoice_no,
    customer: row.contact_name,
    date: row.date,
    due_date: row.due_date,
    status: row.status,
    booked,
    description: row.description,
    net: row.net,
    vat: row.vat,
    gross: row.gross,
    amount_paid: paid,
    // What the customer still owes. A draft is not owed by anyone yet.
    balance: booked ? row.gross - paid : null,
    paid_date: row.paid_date,
    currency: "DKK",
    url: recordUrl("invoice", row.id),
  };
}

export const invoiceTools = [
  defineTool({
    name: "list_invoices",
    title: "List sales invoices",
    description:
      "Lists sales invoices, newest first, with status, dates, customer, net/VAT/gross, amount_paid and balance (what is still owed). Statuses: DRAFT (not booked, nobody owes it), SENT (booked, awaiting payment), OVERDUE (booked, past due and unpaid), PAID. Filter by status, customer name or invoice date.",
    input: z.object({
      status: z.enum(["DRAFT", "SENT", "OVERDUE", "PAID"]).optional().describe("Only invoices with this status"),
      customer: z.string().max(100).optional().describe("Case-insensitive part of the customer's name"),
      from_date: dateParam.optional().describe("Only invoices dated on or after this date, YYYY-MM-DD"),
      to_date: dateParam.optional().describe("Only invoices dated on or before this date, YYYY-MM-DD"),
    }),
    hints: { readOnly: true },
    handler: (input) => {
      assertOrdered(input.from_date, input.to_date, "from_date");
      const where: string[] = [];
      const params: unknown[] = [];
      if (input.status) { where.push("i.status = ?"); params.push(input.status); }
      if (input.customer) { where.push("c.name like ?"); params.push(`%${input.customer}%`); }
      if (input.from_date) { where.push("i.date >= ?"); params.push(input.from_date); }
      if (input.to_date) { where.push("i.date <= ?"); params.push(input.to_date); }
      const rows = readDb
        .prepare(`${SELECT}${where.length ? ` where ${where.join(" and ")}` : ""} order by i.date desc`)
        .all(...params) as InvoiceRow[];
      return listResponse("invoices", rows.map(invoiceDto));
    },
  }),
  defineTool({
    name: "get_invoice",
    title: "Get invoice",
    description: "Reads one sales invoice by invoice_id or invoice_no (for example INV-1003), with hours, rate and totals.",
    input: z.object({
      invoice: z.string().min(1).max(100).describe("invoice_id from list_invoices, or the invoice number such as INV-1003"),
    }),
    hints: { readOnly: true },
    handler: (input) => {
      const row = readDb.prepare(`${SELECT} where i.id = ? or i.invoice_no = ? collate nocase`).get(input.invoice, input.invoice) as InvoiceRow | undefined;
      if (!row) throw new ToolError(`No invoice ${input.invoice}.`);
      return { ...invoiceDto(row), hours: row.hours, rate: row.rate };
    },
  }),
];
