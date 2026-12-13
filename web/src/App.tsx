import { Chat, useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from "ai";
import { AlertTriangle, ArrowRight, Ban, BookOpen, Check, ChevronRight, Link2, Loader2, RotateCcw, Send, ShieldCheck, Square, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { AssistantText } from "./AssistantText";
import { approvalPreview, detailsJson, formatAmount, L, preparedRecordLink, sourceLinks, toolLabel } from "./tool-labels";

// Ported from Regnio's AssistantPanel: the same Chat transport, tool steps,
// source chips and approval card, without Regnio's app shell.

type AssistantState = { conversationId?: string; runId?: string; status?: string; message?: string; provider?: string; model?: string };
type AssistantMessage = UIMessage<never, { assistantState: AssistantState }>;
type ModelOption = { id: string; label: string };

const EXAMPLES = [
  "Which customers owe us money right now, and how much?",
  "What was our revenue excluding VAT in Q3 2026?",
  "Create a draft for the rent that was paid from the bank on 1 December 2026, 12,500 kr.",
  "Go through all unbooked bank lines from November and tell me what each one is.",
];

// What the next request carries besides the messages. Kept outside React so
// the transport always reads the current choice.
const session: { conversationId: string | null; model: string | null } = { conversationId: null, model: null };

function createChat() {
  return new Chat<AssistantMessage>({
    transport: new DefaultChatTransport({
      api: "/api/chat",
      body: () => ({ conversationId: session.conversationId ?? undefined, model: session.model ?? undefined }),
    }),
    // Once the person has approved or rejected every waiting tool call, the
    // answer continues on its own.
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onData: (part) => {
      if (part.type === "data-assistantState" && part.data.conversationId && !session.conversationId) {
        session.conversationId = part.data.conversationId;
      }
    },
  });
}

export function App() {
  const [chat, setChat] = useState(createChat);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [model, setModel] = useState<string>("");
  const [record, setRecord] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/models")
      .then((response) => response.json())
      .then((data: { models: ModelOption[]; default: string | null }) => {
        setModels(data.models);
        const initial = data.default ?? data.models[0]?.id ?? "";
        setModel(initial);
        session.model = initial || null;
      });
  }, []);

  function newConversation() {
    void chat.stop();
    session.conversationId = null;
    setChat(createChat());
    setRecord(null);
  }

  async function resetDemo() {
    await fetch("/api/demo/reset", { method: "POST" });
    newConversation();
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <div className="font-semibold">Ledger Agent</div>
          <div className="text-xs text-muted-foreground">Nordlys Design ApS · fictional test company · nothing is booked without you</div>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">Model</span>
            <select
              data-testid="model-picker"
              className="rounded-md border border-border bg-white px-2 py-1.5"
              value={model}
              onChange={(event) => {
                setModel(event.target.value);
                session.model = event.target.value;
              }}
            >
              {models.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <Button variant="outline" onClick={newConversation}>
            New chat
          </Button>
          <Button variant="outline" onClick={() => void resetDemo()} title="Discard drafts and start over">
            <RotateCcw className="mr-1 h-3.5 w-3.5" />
            Reset demo
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <AssistantChat key={chat.id} chat={chat} onOpen={setRecord} />
        </main>
        {record ? <RecordPanel href={record} onClose={() => setRecord(null)} /> : null}
      </div>
    </div>
  );
}

function Button({ children, variant = "primary", className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "outline" }) {
  const look =
    variant === "primary"
      ? "bg-accent text-white hover:opacity-90"
      : "border border-border bg-white text-foreground hover:bg-muted";
  return (
    <button
      className={`inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${look} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

function ToolDetails({ input, output }: { input: unknown; output: unknown }) {
  return (
    <details data-testid="tool-details" className="group mt-1 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground">
        <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" />
        {L.details}
      </summary>
      <div className="mt-1 space-y-1.5 rounded-lg border border-border/60 bg-muted/40 p-2">
        <div>
          <div className="mb-0.5 font-medium text-muted-foreground">{L.request}</div>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-snug">{detailsJson(input)}</pre>
        </div>
        {output !== undefined ? (
          <div>
            <div className="mb-0.5 font-medium text-muted-foreground">{L.response}</div>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-snug">{detailsJson(output)}</pre>
          </div>
        ) : null}
      </div>
    </details>
  );
}

function ApprovalCard({ chat, name, input, approvalId }: { chat: Chat<AssistantMessage>; name: string; input: unknown; approvalId: string }) {
  const { fields, lines } = approvalPreview(input);
  const [sent, setSent] = useState(false);
  const answer = (approved: boolean) => {
    setSent(true);
    void chat.addToolApprovalResponse({ id: approvalId, approved, reason: approved ? undefined : L.deniedReason });
  };

  return (
    <div data-testid="approval-card" className="mt-2 rounded-xl border border-amber-500/60 bg-amber-50 px-3 py-2.5 text-sm">
      <div className="flex items-center gap-1.5 font-medium">
        <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" />
        {L.wantsTo} {toolLabel(name)}
      </div>
      {fields.length ? (
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {fields.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {lines.length ? (
        <ul className="mt-1.5 space-y-0.5">
          {lines.map((line, index) => (
            <li key={index} className="font-mono text-[11px]">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-1.5 text-xs text-muted-foreground">{L.approvalNote}</p>
      <div className="mt-2 flex gap-2">
        <Button disabled={sent} data-testid="approve" onClick={() => answer(true)}>
          <Check className="mr-1 h-3.5 w-3.5" />
          {L.approve}
        </Button>
        <Button variant="outline" disabled={sent} data-testid="deny" onClick={() => answer(false)}>
          <X className="mr-1 h-3.5 w-3.5" />
          {L.deny}
        </Button>
      </div>
      <ToolDetails input={input} output={undefined} />
    </div>
  );
}

type ToolPart = Extract<AssistantMessage["parts"][number], { toolCallId: string }>;

function ToolStep({ chat, part, live, onOpen }: { chat: Chat<AssistantMessage>; part: ToolPart; live: boolean; onOpen: (href: string) => void }) {
  const name = getToolName(part);
  const unfinished = part.state === "input-streaming" || part.state === "input-available" || part.state === "approval-responded";
  const running = unfinished && live;
  const denied = part.state === "output-denied";
  const failed = part.state === "output-error" || (part.state === "output-available" && typeof (part.output as { error?: unknown } | null)?.error === "string");
  const done = part.state === "output-available" && !failed;
  const link = done ? preparedRecordLink(name, part.output) : null;
  const sources = done ? sourceLinks(name, part.output) : [];

  if (part.state === "approval-requested") {
    return (
      <div data-testid="tool-step" data-tool={name} data-state={part.state}>
        <ApprovalCard chat={chat} name={name} input={part.input} approvalId={part.approval.id} />
      </div>
    );
  }

  return (
    <div data-testid="tool-step" data-tool={name} data-state={part.state}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {running ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
        ) : unfinished ? (
          <Square className="h-3 w-3 shrink-0" />
        ) : denied ? (
          <Ban className="h-3 w-3 shrink-0" />
        ) : failed ? (
          <AlertTriangle className="h-3 w-3 shrink-0 text-destructive" />
        ) : (
          <Check className="h-3 w-3 shrink-0 text-accent" />
        )}
        <span>
          {toolLabel(name)}
          {running ? "…" : unfinished ? L.stepStopped : denied ? L.stepDenied : failed ? L.stepFailed : ""}
          {part.approval?.approved && done ? L.stepApproved : ""}
        </span>
      </div>
      {sources.length ? (
        <div data-testid="sources" className="mt-1 flex flex-wrap gap-1 pl-5">
          {sources.map((source) => (
            <button
              key={source.href}
              onClick={() => onOpen(source.href)}
              className="inline-flex max-w-[16rem] items-center gap-1 truncate rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Link2 className="h-3 w-3 shrink-0" />
              <span className="truncate">{source.label}</span>
            </button>
          ))}
        </div>
      ) : null}
      {link ? (
        <button
          onClick={() => onOpen(link.href)}
          data-testid="draft-card"
          className="mt-2 flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-white px-3 py-2 text-left text-sm font-medium hover:bg-muted"
        >
          <span>
            {link.label}
            <span className="block text-xs font-normal text-muted-foreground">{L.draftCardNote}</span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0" />
        </button>
      ) : null}
      {part.state !== "input-streaming" ? (
        <div className="pl-5">
          <ToolDetails input={part.input} output={part.state === "output-available" ? part.output : undefined} />
        </div>
      ) : null}
    </div>
  );
}

// `live`: the answer is still being written, so an unfinished step is running.
function MessageBubble({ chat, message, live, onOpen }: { chat: Chat<AssistantMessage>; message: AssistantMessage; live: boolean; onOpen: (href: string) => void }) {
  if (message.role === "user") {
    return (
      <div data-testid="message-user" className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl bg-foreground px-3.5 py-2 text-sm text-background">
        {message.parts.map((part) => (part.type === "text" ? part.text : "")).join("")}
      </div>
    );
  }

  return (
    <div data-testid="message-assistant" className="space-y-2">
      {message.parts.map((part, index) => {
        if (part.type === "text") {
          return part.text.trim() ? (
            <div key={index} className="rounded-2xl border border-border/70 bg-white px-3.5 py-2 text-sm">
              <AssistantText text={part.text} />
            </div>
          ) : null;
        }
        if (isToolUIPart(part)) return <ToolStep key={part.toolCallId} chat={chat} part={part} live={live} onOpen={onOpen} />;
        if (part.type === "data-assistantState" && part.data.status === "interrupted") {
          return (
            <div key={index} data-testid="interrupted" className="rounded-xl border border-amber-500/50 bg-amber-50 px-3.5 py-2 text-sm">
              {part.data.message}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

function AssistantChat({ chat, onOpen }: { chat: Chat<AssistantMessage>; onOpen: (href: string) => void }) {
  const { messages, status, error, stop, sendMessage } = useChat<AssistantMessage>({ chat });
  const [input, setInput] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  function submit(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setInput("");
    void sendMessage({ text: trimmed });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    submit(input);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit(input);
    }
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-4 px-5 py-6">
          {messages.length === 0 ? (
            <div className="space-y-3 pt-6">
              <p className="text-lg font-medium">Ask about the books, or ask for a draft.</p>
              <p className="text-sm text-muted-foreground">
                Every figure comes from a tool call you can open. Anything that writes waits for your approval.
              </p>
              <div className="grid gap-2 pt-2 sm:grid-cols-2">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    onClick={() => submit(example)}
                    className="rounded-xl border border-border bg-white px-3 py-2 text-left text-sm hover:bg-muted"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {messages.map((message, index) => (
            <MessageBubble key={message.id} chat={chat} message={message} live={busy && index === messages.length - 1} onOpen={onOpen} />
          ))}
          {status === "submitted" ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {L.thinking}
            </div>
          ) : null}
          {error ? (
            <div className="rounded-xl border border-destructive/40 bg-red-50 px-3.5 py-2 text-sm text-destructive">{error.message}</div>
          ) : null}
          <div ref={bottom} />
        </div>
      </div>
      <form onSubmit={onSubmit} className="border-t border-border bg-background">
        <div className="mx-auto flex max-w-3xl items-end gap-2 px-5 py-3">
          <textarea
            data-testid="composer"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            placeholder="Ask about the books…"
            className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-accent"
          />
          {busy ? (
            <Button variant="outline" type="button" title="Stop" data-testid="stop" onClick={() => void stop()}>
              <Square className="h-4 w-4" />
            </Button>
          ) : (
            <Button type="submit" disabled={!input.trim()} title="Send">
              <Send className="h-4 w-4" />
            </Button>
          )}
        </div>
      </form>
    </>
  );
}

// The record behind a source link, read straight from the books.
function RecordPanel({ href, onClose }: { href: string; onClose: () => void }) {
  const [data, setData] = useState<{ type: string; record: Record<string, unknown> } | { error: string } | null>(null);
  useEffect(() => {
    setData(null);
    void fetch(`/api${href}`)
      .then((response) => response.json())
      .then(setData)
      .catch(() => setData({ error: "Could not load the record." }));
  }, [href]);

  return (
    <aside data-testid="record-panel" className="w-[24rem] shrink-0 overflow-y-auto border-l border-border bg-white p-4 text-sm">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 font-medium">
          <BookOpen className="h-4 w-4" />
          Source record
        </div>
        <button onClick={onClose} title="Close" className="text-muted-foreground hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mb-3 font-mono text-[11px] text-muted-foreground">{href}</div>
      {!data ? <Loader2 className="h-4 w-4 animate-spin" /> : "error" in data ? <p>{data.error}</p> : <RecordView type={data.type} record={data.record} />}
    </aside>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border/50 py-1">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

function RecordView({ type, record }: { type: string; record: Record<string, unknown> }) {
  const amount = (value: unknown) => `${formatAmount(value)} ${L.currency}`;
  if (type === "glossary") {
    return (
      <div>
        <div className="mb-2 font-semibold">{String(record.term)}</div>
        <AssistantText text={String(record.text)} />
        <p className="mt-3 text-xs text-muted-foreground">From knowledge/glossary.md</p>
      </div>
    );
  }
  if (type === "account") {
    const entries = (record.entries as { date: string; text: string; amount: number }[]) ?? [];
    return (
      <div>
        <div className="mb-2 font-semibold">
          {String(record.account_no)} {String(record.name)}
        </div>
        <table className="w-full text-xs">
          <tbody>
            {entries.map((entry, index) => (
              <tr key={index} className="border-b border-border/40">
                <td className="py-1 pr-2 whitespace-nowrap">{entry.date}</td>
                <td className="py-1 pr-2">{entry.text}</td>
                <td className="py-1 text-right whitespace-nowrap">{formatAmount(entry.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (type === "draft") {
    const lines = (record.lines as { account_no: string | null; vat_code: string | null; amount: number; text: string | null }[]) ?? [];
    return (
      <div className="space-y-2">
        <div className="rounded-md bg-amber-50 px-2 py-1 text-xs">Draft: not booked</div>
        <Row label="Date">{String(record.date)}</Row>
        <Row label="Text">{String(record.text)}</Row>
        {lines.map((line, index) => (
          <Row key={index} label={`${line.account_no ?? "?"}${line.vat_code ? ` · ${line.vat_code}` : ""}`}>
            {amount(Math.abs(line.amount))} {line.amount >= 0 ? L.debit : L.credit}
          </Row>
        ))}
        <Row label="Balanced">{record.balanced ? "yes" : "no"}</Row>
        <p className="pt-1 text-xs text-muted-foreground">{String(record.reasoning)}</p>
      </div>
    );
  }
  return (
    <div>
      {Object.entries(record)
        .filter(([key]) => key !== "url")
        .map(([key, value]) => (
          <Row key={key} label={key.replace(/_/g, " ")}>
            {typeof value === "number" && /(net|vat|gross|amount|balance|paid)/.test(key) ? amount(value) : String(value ?? "")}
          </Row>
        ))}
    </div>
  );
}
