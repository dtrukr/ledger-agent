// Rebuilds the demo database from scratch: npm run seed
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = process.env.LEDGER_DB ?? path.join(root, "ledger.db");
for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });
const { db } = await import("./db.ts");
const count = (table: string) => (db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
console.log(`Seeded ${file}: ${count("invoices")} invoices, ${count("journal_entries")} ledger entries, ${count("bank_lines")} bank lines.`);
