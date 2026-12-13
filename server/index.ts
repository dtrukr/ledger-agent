import express from "express";
import { chat } from "./chat.ts";
import { db } from "./db.ts";
import { availableModels, defaultProvider } from "./model.ts";
import { readGlossary } from "./tools/glossary.ts";
import { invoiceDto } from "./tools/invoices.ts";
import { readDraft } from "./tools/journal.ts";

const app = express();
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

// The models the UI can offer, and which one is used when none is picked.
app.get("/api/models", (_req, res) => {
  res.json({ models: availableModels(), default: defaultProvider() ?? null });
});

app.post("/api/chat", (req, res) => {
  chat(req, res).catch((error) => {
    console.error(error);
    if (!res.headersSent) res.status(500).json({ error: error instanceof Error ? error.message : "Agent error" });
  });
});

// The records the agent cites: every source link in an answer opens one.
app.get("/api/records/:type/:id", (req, res) => {
  const { type, id } = req.params;
  let record: unknown = null;
  if (type === "invoice") {
    const row = db.prepare("select i.*, c.name as contact_name from invoices i join contacts c on c.id = i.contact_id where i.id = ?").get(id);
    record = row ? invoiceDto(row as never) : null;
  } else if (type === "bank") {
    record = db.prepare("select * from bank_lines where id = ?").get(id) ?? null;
  } else if (type === "draft") {
    record = readDraft(id);
  } else if (type === "account") {
    const account = db.prepare("select * from accounts where account_no = ?").get(id);
    const entries = db
      .prepare(`select e.date, e.text, l.amount from journal_lines l join journal_entries e on e.id = l.entry_id
                where l.account_no = ? order by e.date`)
      .all(id);
    record = account ? { ...account, entries } : null;
  } else if (type === "glossary") {
    record = readGlossary().find((entry) => entry.slug === id) ?? null;
  }
  if (!record) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json({ type, id, record });
});

// Drafts the agent prepared, newest first, for the side panel.
app.get("/api/drafts", (_req, res) => {
  const ids = db.prepare("select id from drafts order by created_at desc").all() as { id: string }[];
  res.json({ drafts: ids.map((row) => readDraft(row.id)) });
});

// Back to the seeded books between demo runs: drafts and conversations go.
app.post("/api/demo/reset", (_req, res) => {
  db.transaction(() => {
    db.exec("delete from draft_lines; delete from drafts;");
  })();
  res.json({ ok: true });
});

const port = Number(process.env.PORT ?? 3101);
app.listen(port, () => {
  const models = availableModels();
  console.log(`Ledger Agent API on http://localhost:${port} (models: ${models.map((m) => m.label).join(", ") || "none configured"})`);
});
