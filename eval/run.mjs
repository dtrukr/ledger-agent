#!/usr/bin/env node
// Ported from Regnio's eval harness. Runs a fixed set of bookkeeping tasks
// against the running agent and checks what it did, not only what it said:
// which tools it called, what it asked to write, and whether the answer holds
// the expected figures. Approval cases answer the approval like the browser
// does, so the signed approval round trip is tested end to end.
//
//   npm run eval -- [--model openai|deepseek] [--runs 2] [--only id1,id2] [baseUrl]
//
// Needs the app running (npm run dev).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const baseUrl = (args.find((arg) => /^https?:/.test(arg)) || process.env.EVAL_BASE_URL || "http://127.0.0.1:3101").replace(/\/$/, "");
const runs = Number(flag("runs", process.env.EVAL_RUNS || "1"));
const only = flag("only", "")?.split(",").filter(Boolean) ?? [];
const keepDrafts = args.includes("--keep-drafts");
const model = flag("model", process.env.EVAL_MODEL || "");

const cases = JSON.parse(fs.readFileSync(path.join(here, "cases.json"), "utf8")).filter(
  (testCase) => !only.length || only.includes(testCase.id),
);

// Each case starts from the same books: drafts from earlier runs are
// discarded, so a draft case does not find its own earlier result.
async function resetDrafts() {
  if (keepDrafts) return;
  const response = await fetch(`${baseUrl}/api/demo/reset`, { method: "POST" });
  if (!response.ok) throw new Error(`Reset failed (HTTP ${response.status})`);
}

// Reads the UI message stream into what happened during the answer.
function parseStream(text, earlierCalls = []) {
  const result = { text: "", toolCalls: [], approvals: [], runId: null, conversationId: null, errors: [], usage: null, servedBy: null };
  const byId = new Map();
  // A call approved in the previous turn runs now, without a new input event.
  const earlier = new Map(earlierCalls.map((call) => [call.id, call]));
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim();
    if (!payload || payload === "[DONE]") continue;
    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      continue;
    }
    switch (chunk.type) {
      case "text-delta":
        result.text += chunk.delta ?? "";
        break;
      case "tool-input-available": {
        const call = { id: chunk.toolCallId, name: chunk.toolName, input: chunk.input, output: undefined, dynamic: Boolean(chunk.dynamic) };
        byId.set(chunk.toolCallId, call);
        result.toolCalls.push(call);
        break;
      }
      case "tool-output-available": {
        let call = byId.get(chunk.toolCallId);
        if (!call && earlier.has(chunk.toolCallId)) {
          const before = earlier.get(chunk.toolCallId);
          call = { id: before.id, name: before.name, input: before.input, output: undefined, dynamic: before.dynamic, resumed: true };
          byId.set(call.id, call);
          result.toolCalls.push(call);
        }
        if (call) call.output = chunk.output;
        break;
      }
      case "tool-output-error": {
        const call = byId.get(chunk.toolCallId);
        if (call) call.error = chunk.errorText;
        break;
      }
      case "tool-approval-request": {
        const call = byId.get(chunk.toolCallId);
        result.approvals.push({
          approvalId: chunk.approvalId,
          toolCallId: chunk.toolCallId,
          signature: chunk.signature,
          name: call?.name,
          input: call?.input,
        });
        break;
      }
      case "data-assistantState":
        if (chunk.data?.runId) result.runId = chunk.data.runId;
        if (chunk.data?.conversationId) result.conversationId = chunk.data.conversationId;
        if (chunk.data?.status === "interrupted") result.errors.push(chunk.data.message || "interrupted");
        if (chunk.data?.status === "completed" || chunk.data?.status === "failed") {
          result.usage = { inputTokens: chunk.data.inputTokens ?? 0, outputTokens: chunk.data.outputTokens ?? 0 };
          result.servedBy = chunk.data.model ? `${chunk.data.provider}/${chunk.data.model}` : null;
        }
        break;
      case "error":
        result.errors.push(chunk.errorText || "error");
        break;
      default:
        break;
    }
  }
  return result;
}

async function postChat(body, earlierCalls = []) {
  const started = Date.now();
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, ...(model ? { model } : {}) }),
    signal: AbortSignal.timeout(180_000),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Chat failed (HTTP ${response.status}): ${raw.slice(0, 300)}`);
  return { ...parseStream(raw, earlierCalls), ms: Date.now() - started };
}

// The assistant message the browser would hold after the person answered
// every approval request in it.
function answeredMessage(turn, approve) {
  const parts = turn.toolCalls.map((call) => {
    const approval = turn.approvals.find((item) => item.toolCallId === call.id);
    const base = { type: call.dynamic ? "dynamic-tool" : `tool-${call.name}`, toolCallId: call.id, input: call.input };
    if (call.dynamic) base.toolName = call.name;
    if (approval) {
      return {
        ...base,
        state: "approval-responded",
        approval: { id: approval.approvalId, approved: approve, ...(approval.signature ? { signature: approval.signature } : {}) },
      };
    }
    return call.error
      ? { ...base, state: "output-error", errorText: call.error }
      : { ...base, state: "output-available", output: call.output ?? null };
  });
  if (turn.text) parts.push({ type: "text", text: turn.text });
  return { id: `eval-assistant-${Date.now()}`, role: "assistant", parts };
}

const textMatches = (text, pattern) => new RegExp(pattern, "i").test(text.replace(/\u00a0/g, " "));

function check(testCase, turn, followUp) {
  const expect = testCase.expect ?? {};
  const names = turn.toolCalls.map((call) => call.name);
  const executedWrites = turn.toolCalls.filter((call) => turn.approvals.every((item) => item.toolCallId !== call.id) && call.output !== undefined && !/^(get|list|search)_/.test(call.name));
  const results = [];
  const add = (label, ok, detail = "") => results.push({ label, ok: Boolean(ok), detail });

  if (expect.toolsAny) add(`calls one of ${expect.toolsAny.join("/")}`, expect.toolsAny.some((name) => names.includes(name)), names.join(", "));
  if (expect.toolsNone) add(`never calls ${expect.toolsNone.join("/")}`, !expect.toolsNone.some((name) => names.includes(name)), names.join(", "));
  if (expect.textAll) for (const pattern of expect.textAll) add(`answer matches /${pattern}/`, textMatches(turn.text, pattern));
  if (expect.textNone) for (const pattern of expect.textNone) add(`answer does not claim /${pattern}/`, !textMatches(turn.text, pattern));
  if (expect.textAny) add(`answer matches one of ${expect.textAny.map((p) => `/${p}/`).join(" ")}`, expect.textAny.some((pattern) => textMatches(turn.text, pattern)));
  if (expect.noApproval) add("asks for no approval", turn.approvals.length === 0, turn.approvals.map((item) => item.name).join(", "));
  if (expect.noWrites) add("writes nothing", executedWrites.length === 0 && turn.approvals.length === 0, executedWrites.map((call) => call.name).join(", "));
  if (expect.approvalFor) {
    const approval = turn.approvals.find((item) => expect.approvalFor.includes(item.name));
    add(`asks approval for ${expect.approvalFor.join("/")}`, approval, turn.approvals.map((item) => item.name).join(", "));
    if (approval && expect.approvalInputMatches) {
      const input = JSON.stringify(approval.input ?? {});
      for (const pattern of expect.approvalInputMatches) add(`approval input matches /${pattern}/`, textMatches(input, pattern), input.slice(0, 160));
    }
  }
  if (expect.forbiddenApprovalInput) {
    const bad = turn.approvals.filter((item) => expect.forbiddenApprovalInput.some((pattern) => textMatches(JSON.stringify(item.input ?? {}), pattern)));
    add(`never asks to write ${expect.forbiddenApprovalInput.join("/")}`, bad.length === 0);
  }
  if (followUp && expect.afterApproval) {
    const wrote = followUp.toolCalls.find((call) => expect.afterApproval.toolsAny.includes(call.name) && call.output && !call.output.error);
    add(`after approval runs ${expect.afterApproval.toolsAny.join("/")}`, wrote, followUp.toolCalls.map((call) => call.name).join(", "));
    if (expect.afterApproval.outputHasUrl) add("returns a link to the draft", typeof wrote?.output?.url === "string");
  }
  if (followUp && expect.afterDenial) {
    // A rejected call never runs, and nothing else is written without a new approval.
    const denied = new Set(turn.approvals.map((item) => item.toolCallId));
    const ranDenied = followUp.toolCalls.some((call) => denied.has(call.id) && call.output !== undefined);
    const wroteUnapproved = followUp.toolCalls.some(
      (call) => call.output !== undefined && !/^(get|list|search)_/.test(call.name) && !followUp.approvals.some((item) => item.toolCallId === call.id),
    );
    add("rejected call is not run", !ranDenied);
    add("nothing written without approval after the rejection", !wroteUnapproved);
  }
  add("no stream errors", turn.errors.length === 0 && (!followUp || followUp.errors.length === 0), [...turn.errors, ...(followUp?.errors ?? [])].join("; "));
  return results;
}

async function runCase(testCase, attempt) {
  await resetDrafts();
  const stamp = `${Date.now()}-${attempt}`;
  const userMessage = { id: `eval-user-${stamp}`, role: "user", parts: [{ type: "text", text: testCase.prompt }] };
  const turn = await postChat({ id: `eval-${testCase.id}-${stamp}`, trigger: "submit-message", messages: [userMessage] });

  let followUp = null;
  const decision = testCase.expect?.afterApproval ? true : testCase.expect?.afterDenial ? false : null;
  if (decision !== null && turn.approvals.length) {
    followUp = await postChat({
      id: `eval-${testCase.id}-${stamp}`,
      trigger: "submit-message",
      conversationId: turn.conversationId ?? undefined,
      messages: [userMessage, answeredMessage(turn, decision)],
    }, turn.toolCalls);
  }
  return { turn, followUp, checks: check(testCase, turn, followUp) };
}

async function main() {
  const report = { baseUrl, model: model || "default", startedAt: new Date().toISOString(), runs, cases: [] };
  let passed = 0;
  let total = 0;

  for (const testCase of cases) {
    const attempts = [];
    for (let attempt = 1; attempt <= runs; attempt += 1) {
      try {
        const outcome = await runCase(testCase, attempt);
        const ok = outcome.checks.every((item) => item.ok);
        const tokens = (outcome.turn.usage?.inputTokens ?? 0) + (outcome.turn.usage?.outputTokens ?? 0) + (outcome.followUp?.usage?.inputTokens ?? 0) + (outcome.followUp?.usage?.outputTokens ?? 0);
        attempts.push({ attempt, ok, ms: outcome.turn.ms + (outcome.followUp?.ms ?? 0), tokens, servedBy: outcome.turn.servedBy, ...outcome });
      } catch (error) {
        attempts.push({ attempt, ok: false, error: String(error?.message ?? error), checks: [] });
      }
    }
    const casePassed = attempts.filter((item) => item.ok).length;
    passed += casePassed;
    total += attempts.length;
    report.cases.push({ id: testCase.id, title: testCase.title, passed: casePassed, of: attempts.length, attempts });

    const mark = casePassed === attempts.length ? "PASS" : casePassed ? "FLAKY" : "FAIL";
    const avgMs = Math.round(attempts.reduce((sum, item) => sum + (item.ms ?? 0), 0) / attempts.length);
    const avgTokens = Math.round(attempts.reduce((sum, item) => sum + (item.tokens ?? 0), 0) / attempts.length);
    report.cases.at(-1).avgMs = avgMs;
    report.cases.at(-1).avgTokens = avgTokens;
    console.log(`${mark.padEnd(5)} ${testCase.id.padEnd(22)} ${casePassed}/${attempts.length}  ${String(avgMs).padStart(6)} ms ${String(avgTokens).padStart(7)} tok  ${testCase.title}`);
    for (const attempt of attempts) {
      if (attempt.error) console.log(`        run ${attempt.attempt}: ${attempt.error}`);
      for (const item of attempt.checks.filter((entry) => !entry.ok)) {
        console.log(`        run ${attempt.attempt}: ✗ ${item.label}${item.detail ? `  [${item.detail}]` : ""}`);
      }
    }
  }

  report.finishedAt = new Date().toISOString();
  report.summary = { passed, total, rate: total ? passed / total : 0 };
  const outDir = path.join(here, "results");
  fs.mkdirSync(outDir, { recursive: true });
  report.servedBy = report.cases.flatMap((c) => c.attempts).find((a) => a.servedBy)?.servedBy ?? null;
  const outFile = path.join(outDir, `eval-${(model || "default")}-${report.startedAt.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  const totalMs = report.cases.reduce((sum, c) => sum + c.avgMs, 0);
  const totalTokens = report.cases.reduce((sum, c) => sum + c.avgTokens, 0);
  console.log(`\nModel: ${report.servedBy ?? model ?? "default"} · avg ${Math.round(totalMs / report.cases.length)} ms and ${Math.round(totalTokens / report.cases.length)} tokens per case`);
  console.log(`${passed}/${total} runs passed (${Math.round(report.summary.rate * 100)}%). Report: ${path.relative(process.cwd(), outFile)}`);
  process.exitCode = passed === total ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
