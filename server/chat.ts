import { randomBytes } from "node:crypto";
import {
  convertToModelMessages,
  createUIMessageStream,
  pipeUIMessageStreamToResponse,
  stepCountIs,
  streamText,
  validateUIMessages,
} from "ai";
import type { Request, Response } from "express";
import { z } from "zod";
import { getModel, type ModelConfig } from "./model.ts";
import { getSystemPrompt } from "./prompt.ts";
import { assistantDataPartSchemas, messageTextFromUiMessage, type AssistantUIMessage } from "./shared.ts";
import { addMessage, createRun, getApproval, getOrCreateConversation, setApprovalDecision, setRunStatus, upsertApproval } from "./store.ts";
import { createToolSet } from "./tools/registry.ts";

// Ported from Regnio's chat endpoint: one POST per turn, the answer streamed
// back as an AI SDK UI message stream (text, tool steps, approval requests).
export const MAX_TOOL_STEPS = 12;

const INTERRUPTED_MESSAGE = "The agent stopped before the task was done. Anything it prepared is saved as a draft.";

// Signs every approval request, so an approval the browser sends back must
// belong to the exact tool call the server asked about.
const APPROVAL_SECRET = `ledger-agent-approval:${process.env.AI_APPROVAL_SECRET || randomBytes(32).toString("hex")}`;

const chatSchema = z.object({
  id: z.string().optional(),
  trigger: z.enum(["submit-message", "regenerate-message"]).optional(),
  messageId: z.string().optional(),
  conversationId: z.string().optional(),
  model: z.string().optional(),
  messages: z.array(z.unknown()),
});

type ToolPartLike = { type: string; toolName?: string; state?: string; input?: unknown; approval?: { id: string; approved?: boolean; reason?: string } };

function toolNameOfPart(part: ToolPartLike) {
  if (part.type === "dynamic-tool") return part.toolName ?? "tool";
  return part.type.startsWith("tool-") ? part.type.slice("tool-".length) : part.type;
}

// Tool calls in a message that wait for, or got, the person's answer.
function approvalParts(message: { parts: unknown[] } | undefined, state: "approval-requested" | "approval-responded") {
  if (!message) return [];
  return (message.parts as ToolPartLike[]).filter(
    (part) => (part.type === "dynamic-tool" || part.type.startsWith("tool-")) && part.state === state && part.approval?.id,
  );
}

// The person answered one or more approval requests: record who decided what.
function recordApprovalDecisions(message: { parts: unknown[] } | undefined, runId: string) {
  for (const part of approvalParts(message, "approval-responded")) {
    const approvalId = part.approval!.id;
    const existing = getApproval(approvalId);
    if (!existing) upsertApproval({ id: approvalId, runId, toolName: toolNameOfPart(part), payload: part.input ?? null });
    else if (existing.status !== "PENDING") continue;
    setApprovalDecision(approvalId, part.approval!.approved ? "APPROVED" : "DENIED", part.approval!.reason);
  }
}

export async function chat(req: Request, res: Response) {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid chat payload" });
    return;
  }
  const body = parsed.data;
  const uiMessages = await validateUIMessages<AssistantUIMessage>({ messages: body.messages, dataSchemas: assistantDataPartSchemas });

  const latestUserMessage = [...uiMessages].reverse().find((message) => message.role === "user");
  const latestUserText = latestUserMessage ? messageTextFromUiMessage(latestUserMessage) : "";
  const conversationId = getOrCreateConversation(body.conversationId, latestUserText || "Conversation");

  // After an approval the browser sends the same answer back to continue it;
  // only a new message from the person is stored as one.
  const lastMessage = uiMessages.at(-1);
  if (body.trigger === "submit-message" && latestUserText && lastMessage?.role === "user") {
    addMessage({ conversationId, role: "user", content: latestUserText });
  }

  const failovers: { from: string; to: string }[] = [];
  let modelConfig: ModelConfig;
  try {
    modelConfig = getModel({ provider: body.model, sessionId: conversationId, onFailover: (event) => failovers.push({ from: event.from, to: event.to }) });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "No model configured" });
    return;
  }
  const { model, servedBy } = modelConfig;
  const runId = createRun(conversationId, modelConfig.providerName, modelConfig.modelId);
  if (lastMessage?.role === "assistant") recordApprovalDecisions(lastMessage, runId);

  const tools = createToolSet({
    onToolResult: ({ toolName, input, output }) =>
      addMessage({ conversationId, runId, role: "tool", content: toolName, toolName, toolInput: input, toolOutput: output, ...servedByFields(servedBy) }),
  });

  const started = Date.now();

  // The person pressed stop, or left: the model and its tool calls stop too.
  const stopped = new AbortController();
  res.on("close", () => {
    if (res.writableEnded) return;
    stopped.abort();
    setRunStatus(runId, "STOPPED", { ms: Date.now() - started, servedBy: servedBy(), failovers }, "Stopped by the person");
  });

  let interrupted: string | null = null;
  let usage: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number } | null = null;

  const stream = createUIMessageStream<AssistantUIMessage>({
    originalMessages: uiMessages,
    async execute({ writer }) {
      writer.write({
        type: "data-assistantState",
        data: { conversationId, runId, status: "started", provider: modelConfig.providerName, model: modelConfig.modelId },
        transient: true,
      });

      const result = streamText({
        model,
        system: getSystemPrompt(),
        // A stopped answer can leave a tool call without a result behind.
        messages: await convertToModelMessages(uiMessages, { ignoreIncompleteToolCalls: true }),
        tools,
        abortSignal: stopped.signal,
        stopWhen: stepCountIs(MAX_TOOL_STEPS),
        providerOptions: modelConfig.providerOptions,
        // The browser cannot approve a call the server did not ask about.
        experimental_toolApprovalSecret: APPROVAL_SECRET,
        onError: ({ error }) => {
          console.error("Agent run failed", error);
          interrupted = error instanceof Error ? error.message : "Unknown error";
        },
      });

      writer.merge(result.toUIMessageStream({ sendFinish: false }));

      try {
        const steps = await result.steps;
        const total = await result.totalUsage;
        usage = { inputTokens: total.inputTokens, outputTokens: total.outputTokens, cachedInputTokens: total.cachedInputTokens };
        if (steps.length >= MAX_TOOL_STEPS && steps.at(-1)?.finishReason === "tool-calls") {
          interrupted = `Stopped after ${MAX_TOOL_STEPS} steps without finishing.`;
        }
      } catch (error) {
        interrupted ??= error instanceof Error ? error.message : "Unknown error";
      }

      if (interrupted) {
        writer.write({ type: "data-assistantState", data: { conversationId, runId, status: "interrupted", message: INTERRUPTED_MESSAGE } });
      }
      writer.write({
        type: "data-assistantState",
        data: {
          conversationId,
          runId,
          status: interrupted ? "failed" : "completed",
          ...providerFields(servedBy),
          inputTokens: (usage as { inputTokens?: number } | null)?.inputTokens,
          outputTokens: (usage as { outputTokens?: number } | null)?.outputTokens,
          ms: Date.now() - started,
        },
        transient: true,
      });
      writer.write({ type: "finish" });
    },
    onFinish: ({ responseMessage }) => {
      const text = [messageTextFromUiMessage(responseMessage), interrupted ? INTERRUPTED_MESSAGE : ""].filter(Boolean).join("\n\n");
      if (text) addMessage({ conversationId, runId, role: "assistant", content: text, ...servedByFields(servedBy) });

      // Tool calls now waiting for the person: one pending approval each.
      const pending = approvalParts(responseMessage, "approval-requested");
      for (const part of pending) upsertApproval({ id: part.approval!.id, runId, toolName: toolNameOfPart(part), payload: part.input ?? null });

      setRunStatus(
        runId,
        stopped.signal.aborted ? "STOPPED" : interrupted ? "FAILED" : pending.length ? "WAITING_APPROVAL" : "COMPLETED",
        { responseMessageId: responseMessage.id, usage, ms: Date.now() - started, servedBy: servedBy(), failovers },
        stopped.signal.aborted ? "Stopped by the person" : interrupted ?? undefined,
      );
    },
    onError: (error) => (error instanceof Error ? error.message : "Agent error"),
  });

  pipeUIMessageStreamToResponse({ response: res, stream });
}

function servedByFields(servedBy: ModelConfig["servedBy"]) {
  const served = servedBy();
  return { provider: served.providerName, model: served.modelId };
}

function providerFields(servedBy: ModelConfig["servedBy"]) {
  return servedByFields(servedBy);
}
