import { randomUUID } from "node:crypto";
import { db, now } from "./db.ts";

// The audit trail, ported from Regnio's AI store: conversations, one run per
// answer, every tool call with its input and output, every approval decision.
export function getOrCreateConversation(id: string | undefined, title: string) {
  if (id && db.prepare("select 1 from conversations where id = ?").get(id)) return id;
  const conversationId = id ?? randomUUID();
  db.prepare("insert into conversations (id, title, created_at) values (?, ?, ?)").run(conversationId, title.slice(0, 120), now());
  return conversationId;
}

export function createRun(conversationId: string, provider: string, model: string) {
  const id = randomUUID();
  db.prepare("insert into runs (id, conversation_id, provider, model, status, started_at) values (?, ?, ?, ?, 'RUNNING', ?)").run(
    id, conversationId, provider, model, now(),
  );
  return id;
}

export function setRunStatus(runId: string, status: string, trace?: unknown, error?: string) {
  db.prepare("update runs set status = ?, trace_json = ?, error = ?, ended_at = ? where id = ?").run(
    status, trace ? JSON.stringify(trace) : null, error ?? null, now(), runId,
  );
}

export function addMessage(message: {
  conversationId: string; runId?: string; role: "user" | "assistant" | "tool"; content: string;
  toolName?: string; toolInput?: unknown; toolOutput?: unknown; provider?: string; model?: string;
}) {
  db.prepare(
    `insert into messages (conversation_id, run_id, role, content, tool_name, tool_input, tool_output, provider, model, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    message.conversationId, message.runId ?? null, message.role, message.content, message.toolName ?? null,
    message.toolInput === undefined ? null : JSON.stringify(message.toolInput),
    message.toolOutput === undefined ? null : JSON.stringify(message.toolOutput),
    message.provider ?? null, message.model ?? null, now(),
  );
}

export function upsertApproval(approval: { id: string; runId: string; toolName: string; payload: unknown }) {
  db.prepare(
    `insert into approvals (id, run_id, tool_name, payload_json, status, created_at) values (?, ?, ?, ?, 'PENDING', ?)
     on conflict(id) do nothing`,
  ).run(approval.id, approval.runId, approval.toolName, JSON.stringify(approval.payload ?? null), now());
}

export function getApproval(id: string) {
  return db.prepare("select * from approvals where id = ?").get(id) as { id: string; status: string } | undefined;
}

export function setApprovalDecision(id: string, status: "APPROVED" | "DENIED", reason?: string) {
  db.prepare("update approvals set status = ?, reason = ?, decided_at = ? where id = ?").run(status, reason ?? null, now(), id);
}
