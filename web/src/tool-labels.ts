// Ported from Regnio's tool-labels.ts with the English strings inlined.

export const L = {
  thinking: "Thinking…",
  stepStopped: " (stopped)",
  stepDenied: " (rejected)",
  stepFailed: " (failed)",
  stepApproved: " (approved)",
  details: "Show details",
  request: "Request",
  response: "Response",
  wantsTo: "Needs your approval:",
  approvalNote: "Nothing is booked. If you approve, it is saved as a draft for you to review.",
  approve: "Approve",
  deny: "Reject",
  deniedReason: "Rejected by the user",
  draftCardNote: "Review and book it yourself. Nothing is booked yet.",
  open: "Open",
  openDraft: "Open draft",
  currency: "kr.",
  numberLocale: "en-GB",
  fields: {
    date: "Date",
    text: "Text",
    description: "Description",
    bank_transaction_id: "Bank line",
    amount: "Amount",
    reasoning: "Reasoning",
  } as Record<string, string>,
  account: "Account",
  noAccount: "No account chosen",
  debit: "debit",
  credit: "credit",
  vat: "VAT",
  moreLines: (count: number) => `… and ${count} more lines`,
};

const TOOL_LABELS: Record<string, string> = {
  search_glossary: "Checking the company glossary",
  list_accounts: "Looking up the chart of accounts",
  list_vat_codes: "Looking up VAT codes",
  list_invoices: "Searching invoices",
  get_invoice: "Opening the invoice",
  get_account_balances: "Reading account balances",
  search_bank_transactions: "Searching bank lines",
  create_draft: "Creating a draft",
  _default: "Looking in the books",
};

export function toolLabel(toolName: string) {
  return TOOL_LABELS[toolName] ?? TOOL_LABELS._default;
}

// A tool that prepared something returns a link to it, shown as a card.
export function preparedRecordLink(toolName: string, output: unknown): { label: string; href: string } | null {
  if (!/^(create|update|propose)_/.test(toolName)) return null;
  const url = (output as { url?: unknown } | null)?.url;
  return typeof url === "string" ? { label: L.openDraft, href: url } : null;
}

type RecordLike = Record<string, unknown>;

function recordName(record: RecordLike, fallback: string): string {
  const pick = ["invoice_no", "term", "account_no", "name", "text", "description", "date"];
  for (const key of pick) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      const label = value.trim().slice(0, 40);
      if (key === "account_no") return `${label}${typeof record.period === "string" ? ` · ${record.period}` : ""}`;
      return label;
    }
    if (typeof value === "number") return String(value);
  }
  return fallback;
}

// The records a lookup returned, so the person can open what the answer is
// built on. Tools that prepared something already show their own card.
export function sourceLinks(toolName: string, output: unknown, max = 4): { label: string; href: string }[] {
  if (/^(create|update|propose)_/.test(toolName)) return [];
  if (!output || typeof output !== "object") return [];

  const candidates: RecordLike[] = [];
  const root = output as RecordLike;
  if (typeof root.url === "string") candidates.push(root);
  for (const value of Object.values(root)) {
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item === "object" && typeof (item as RecordLike).url === "string") candidates.push(item as RecordLike);
    }
  }

  const links: { label: string; href: string }[] = [];
  const seen = new Set<string>();
  for (const record of candidates) {
    const href = record.url as string;
    if (seen.has(href)) continue;
    seen.add(href);
    links.push({ label: recordName(record, L.open), href });
    if (links.length >= max) break;
  }
  return links;
}

const PREVIEW_FIELDS = ["date", "text", "description", "bank_transaction_id", "amount", "reasoning"];

export function formatAmount(value: unknown) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return String(value ?? "");
  return number.toLocaleString(L.numberLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// What the person is asked to approve, in plain words instead of JSON.
export function approvalPreview(input: unknown): { fields: [string, string][]; lines: string[] } {
  const record = (input && typeof input === "object" ? input : {}) as RecordLike;
  const fields: [string, string][] = [];
  for (const key of PREVIEW_FIELDS) {
    const label = L.fields[key] ?? key;
    const value = record[key];
    if (value === undefined || value === null || value === "") continue;
    fields.push([label, key === "amount" ? `${formatAmount(value)} ${L.currency}` : String(value).slice(0, 200)]);
  }

  const lines: string[] = [];
  const rawLines = Array.isArray(record.lines) ? record.lines : [];
  for (const raw of rawLines.slice(0, 8)) {
    const line = (raw && typeof raw === "object" ? raw : {}) as RecordLike;
    const account = line.account_no ?? "";
    // Draft lines are signed: positive is debit, negative is credit.
    const signed = Number(line.amount ?? 0);
    const side = signed > 0 ? L.debit : signed < 0 ? L.credit : "";
    const text = typeof line.text === "string" ? line.text : "";
    const vat = line.vat_code ? ` · ${L.vat} ${String(line.vat_code)}` : "";
    lines.push(
      `${account ? `${L.account} ${String(account)}` : L.noAccount}${side ? ` ${side}` : ""} ${formatAmount(Math.abs(signed))} ${L.currency}${vat}${text ? ` · ${text}` : ""}`.trim(),
    );
  }
  if (rawLines.length > 8) lines.push(L.moreLines(rawLines.length - 8));
  return { fields, lines };
}

// Pretty JSON for the details view, cut so a big list does not flood the chat.
export function detailsJson(value: unknown, max = 4000) {
  let text: string;
  try {
    text = JSON.stringify(value ?? null, null, 2) ?? "null";
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
}
