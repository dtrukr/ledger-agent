import { z } from "zod";
import { readDb } from "../db.ts";
import { defineTool, listResponse, recordUrl } from "./types.ts";

export const companyTools = [
  defineTool({
    name: "list_accounts",
    title: "List chart of accounts",
    description:
      "Returns the chart of accounts: account_no (a string such as \"1000\"), name, type (revenue, expense, asset, vat) and default VAT code. Use it before choosing accounts for a draft.",
    input: z.object({
      type: z.enum(["revenue", "expense", "asset", "vat"]).optional().describe("Only accounts of this type"),
    }),
    hints: { readOnly: true },
    handler: (input) => {
      const rows = (input.type
        ? readDb.prepare("select * from accounts where type = ? order by account_no").all(input.type)
        : readDb.prepare("select * from accounts order by account_no").all()) as { account_no: string }[];
      return listResponse("accounts", rows.map((row) => ({ ...row, url: recordUrl("account", row.account_no) })));
    },
  }),
  defineTool({
    name: "list_vat_codes",
    title: "List VAT codes",
    description: "Returns the VAT codes with name, rate in percent and direction (sales or purchase).",
    input: z.object({}),
    hints: { readOnly: true },
    handler: () => listResponse("vat_codes", readDb.prepare("select * from vat_codes order by code").all()),
  }),
];
