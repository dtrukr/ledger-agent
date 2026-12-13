import { z } from "zod";
import { readDb } from "../db.ts";
import { assertOrdered, dateParam, defineTool, listResponse, recordUrl } from "./types.ts";

type Granularity = "month" | "quarter" | "year";

function periodKey(date: string, granularity: Granularity) {
  const [year, month] = date.split("-");
  if (granularity === "year") return year;
  if (granularity === "quarter") return `${year}-Q${Math.ceil(Number(month) / 3)}`;
  return `${year}-${month}`;
}

const round = (n: number) => Math.round(n * 100) / 100;

export const reportTools = [
  defineTool({
    name: "get_account_balances",
    title: "Get account activity per period",
    description:
      "Returns, per account and per period (month, quarter or year) between two dates, the opening balance, the debit and credit booked in the period, the movement (debit minus credit) and the closing balance. Only booked ledger entries count; drafts are excluded. Debit is positive and credit negative, so a revenue account has a negative movement: revenue for a period is the credit on revenue accounts.",
    input: z.object({
      from: dateParam.describe("Start of the range, YYYY-MM-DD (inclusive)"),
      to: dateParam.describe("End of the range, YYYY-MM-DD (inclusive)"),
      granularity: z.enum(["month", "quarter", "year"]).default("month").describe("Period size (default: month)"),
      account_type: z.enum(["revenue", "expense", "asset", "vat"]).optional().describe("Only accounts of this type"),
    }),
    hints: { readOnly: true },
    handler: (input) => {
      assertOrdered(input.from, input.to, "from");
      const typeFilter = input.account_type ? "and a.type = ?" : "";
      const typeParam = input.account_type ? [input.account_type] : [];
      const opening = new Map(
        (readDb
          .prepare(`select l.account_no, sum(l.amount) as total from journal_lines l join journal_entries e on e.id = l.entry_id
                    join accounts a on a.account_no = l.account_no where e.date < ? ${typeFilter} group by l.account_no`)
          .all(input.from, ...typeParam) as { account_no: string; total: number }[]).map((r) => [r.account_no, r.total]),
      );
      const lines = readDb
        .prepare(`select l.account_no, a.name, a.type, e.date, l.amount from journal_lines l join journal_entries e on e.id = l.entry_id
                  join accounts a on a.account_no = l.account_no where e.date between ? and ? ${typeFilter} order by l.account_no, e.date`)
        .all(input.from, input.to, ...typeParam) as { account_no: string; name: string; type: string; date: string; amount: number }[];

      const rows = new Map<string, { account_no: string; account_name: string; account_type: string; period: string; debit: number; credit: number }>();
      for (const line of lines) {
        const period = periodKey(line.date, input.granularity);
        const key = `${line.account_no}|${period}`;
        const row = rows.get(key) ?? { account_no: line.account_no, account_name: line.name, account_type: line.type, period, debit: 0, credit: 0 };
        if (line.amount >= 0) row.debit += line.amount; else row.credit += line.amount;
        rows.set(key, row);
      }
      const running = new Map(opening);
      const result = [...rows.values()]
        .sort((a, b) => a.account_no.localeCompare(b.account_no) || a.period.localeCompare(b.period))
        .map((row) => {
          const open = running.get(row.account_no) ?? 0;
          const movement = row.debit + row.credit;
          running.set(row.account_no, open + movement);
          return {
            ...row,
            opening: round(open),
            debit: round(row.debit),
            credit: round(row.credit),
            movement: round(movement),
            closing: round(open + movement),
            url: recordUrl("account", row.account_no),
          };
        });
      return { from: input.from, to: input.to, granularity: input.granularity, ...listResponse("account_balances", result) };
    },
  }),
];
