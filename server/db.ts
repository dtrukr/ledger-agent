import Database from "better-sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seed } from "./seed.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB_FILE = process.env.LEDGER_DB ?? path.join(root, "ledger.db");

const SCHEMA = `
create table if not exists company (
  id integer primary key check (id = 1),
  name text not null, address text, city text, zip text, country text, currency text, vat_number text,
  locked_until text
);
create table if not exists vat_codes (
  code text primary key, name text not null, rate real not null, direction text not null
);
create table if not exists accounts (
  account_no text primary key, name text not null, type text not null, vat_code text
);
create table if not exists contacts (
  id text primary key, name text not null, kind text not null, city text, zip text
);
create table if not exists invoices (
  id text primary key, invoice_no text not null unique, contact_id text not null references contacts(id),
  date text not null, due_date text not null, status text not null, description text not null,
  hours real not null, rate real not null, net real not null, vat real not null, gross real not null,
  paid_date text
);
create table if not exists journal_entries (
  id text primary key, date text not null, text text not null, source text
);
create table if not exists journal_lines (
  id integer primary key autoincrement, entry_id text not null references journal_entries(id),
  account_no text not null references accounts(account_no), amount real not null
);
create table if not exists bank_lines (
  id text primary key, date text not null, text text not null, amount real not null, state text not null
);
create table if not exists drafts (
  id text primary key, date text not null, text text not null, reasoning text not null,
  bank_transaction_id text, created_at text not null
);
create table if not exists draft_lines (
  id integer primary key autoincrement, draft_id text not null references drafts(id),
  account_no text, vat_code text, amount real not null, text text
);

-- What the assistant did: one run per answer, every tool call, every approval.
create table if not exists conversations (id text primary key, title text not null, created_at text not null);
create table if not exists runs (
  id text primary key, conversation_id text not null, provider text not null, model text not null,
  status text not null, trace_json text, error text, started_at text not null, ended_at text
);
create table if not exists messages (
  id integer primary key autoincrement, conversation_id text not null, run_id text, role text not null,
  content text not null, tool_name text, tool_input text, tool_output text, provider text, model text,
  created_at text not null
);
create table if not exists approvals (
  id text primary key, run_id text not null, tool_name text not null, payload_json text,
  status text not null, reason text, decided_at text, created_at text not null
);
`;

export const db = new Database(DB_FILE);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(SCHEMA);

const seeded = db.prepare("select count(*) as n from company").get() as { n: number };
if (seeded.n === 0) seed(db);

// The connection the read tools use: SQLite refuses any write on it.
export const readDb = new Database(DB_FILE, { readonly: true, fileMustExist: true });

export const now = () => new Date().toISOString();
