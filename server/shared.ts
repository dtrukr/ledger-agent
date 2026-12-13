import type { UIMessage } from "ai";
import { z } from "zod";

// Copied from Regnio: the one custom data part the server streams next to the
// answer, so the browser knows the run and conversation it belongs to.
export const assistantStatePartSchema = z.object({
  conversationId: z.string().optional(),
  runId: z.string().optional(),
  status: z.enum(["started", "completed", "failed", "interrupted"]).optional(),
  message: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  ms: z.number().optional(),
});

export const assistantDataPartSchemas = {
  assistantState: assistantStatePartSchema,
};

export type AssistantDataParts = {
  assistantState: z.infer<typeof assistantStatePartSchema>;
};

export type AssistantUIMessage = UIMessage<never, AssistantDataParts>;

export function messageTextFromUiMessage(message: Pick<AssistantUIMessage, "parts">) {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("")
    .trim();
}
