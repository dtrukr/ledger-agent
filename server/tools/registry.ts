import { tool, type ToolSet } from "ai";
import { bankTools } from "./bank.ts";
import { companyTools } from "./company.ts";
import { glossaryTools } from "./glossary.ts";
import { invoiceTools } from "./invoices.ts";
import { journalTools } from "./journal.ts";
import { reportTools } from "./reports.ts";
import { ToolError, type LedgerTool } from "./types.ts";

// Every tool the agent has. There is no tool that books, sends or deletes:
// the agent cannot do those things, whatever it is told.
export const ledgerTools: LedgerTool[] = [...glossaryTools, ...companyTools, ...invoiceTools, ...reportTools, ...bankTools, ...journalTools];

// The tools as the AI SDK sees them. Anything that writes waits for the person
// to approve that exact call (ported from Regnio's createAssistantToolSet).
export function createToolSet(params: {
  onToolResult?: (event: { toolName: string; input: unknown; output: unknown }) => void;
}) {
  const entries = ledgerTools.map((ledgerTool) => {
    const sdkTool = tool({
      description: ledgerTool.description,
      inputSchema: ledgerTool.input,
      needsApproval: !ledgerTool.hints.readOnly,
      execute: async (input) => {
        let output: unknown;
        try {
          output = await ledgerTool.handler(input);
        } catch (error) {
          // The agent sees what went wrong and can correct its request.
          output = { error: error instanceof ToolError ? error.message : `Tool failed: ${error instanceof Error ? error.message : String(error)}` };
          if (!(error instanceof ToolError)) console.error(`${ledgerTool.name} failed`, error);
        }
        params.onToolResult?.({ toolName: ledgerTool.name, input, output });
        return output;
      },
    });
    return [ledgerTool.name, sdkTool] as const;
  });
  return Object.fromEntries(entries) as ToolSet;
}
