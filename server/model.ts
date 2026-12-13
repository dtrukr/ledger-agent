import type { JSONValue } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createFailoverModel, describeFailoverError, type FailoverCandidate, type FailoverEvent, type ProviderModel } from "./failover.ts";

// The models the agent can run on. The person picks one per conversation in
// the UI; with AI_FALLBACK=1 the others take over when the chosen one refuses
// (no credit, bad key, rate limit, outage) before the answer starts.
export type ProviderId = "openai" | "deepseek";

type ProviderSpec = {
  id: ProviderId;
  label: string;
  modelId: () => string | undefined;
  configured: () => boolean;
  build: (sessionId: string) => ProviderModel;
  // Settings only this provider understands, passed to streamText.
  providerOptions?: Record<string, Record<string, JSONValue>>;
};

const env = (name: string) => process.env[name]?.trim() || undefined;

const PROVIDERS: ProviderSpec[] = [
  {
    id: "openai",
    label: "OpenAI",
    modelId: () => env("OPENAI_MODEL") ?? "gpt-5.6-sol",
    configured: () => Boolean(env("OPENAI_API_KEY")),
    // The Responses API: newer OpenAI models only combine reasoning with
    // function tools there. Run stateless (store: false, reasoning sent back
    // encrypted), so this server still holds the whole conversation.
    build: () => createOpenAI({ apiKey: env("OPENAI_API_KEY") }).responses(env("OPENAI_MODEL") ?? "gpt-5.6-sol") as ProviderModel,
    providerOptions: { openai: { store: false, include: ["reasoning.encrypted_content"], reasoningEffort: env("OPENAI_REASONING_EFFORT") ?? "low" } },
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    modelId: () => env("DEEPSEEK_MODEL") ?? "deepseek-chat",
    configured: () => Boolean(env("DEEPSEEK_API_KEY")),
    // Any OpenAI-compatible endpoint: DeepSeek itself, or a gateway such as
    // OpenCode Go. This provider sends DeepSeek's reasoning back on later
    // turns, which its thinking mode expects inside a tool loop.
    build: (sessionId) =>
      createOpenAICompatible({
        name: "deepseek",
        apiKey: env("DEEPSEEK_API_KEY"),
        baseURL: (env("DEEPSEEK_BASE_URL") ?? "https://api.deepseek.com/v1").replace(/\/$/, ""),
        headers: env("DEEPSEEK_BASE_URL")?.includes("opencode.ai")
          ? { "x-opencode-client": "ledger-agent", "x-opencode-session": sessionId }
          : undefined,
        includeUsage: true,
      }).chatModel(env("DEEPSEEK_MODEL") ?? "deepseek-chat") as ProviderModel,
  },
];

export function availableModels() {
  return PROVIDERS.filter((provider) => provider.configured()).map((provider) => ({
    id: provider.id,
    label: `${provider.label} · ${provider.modelId()}`,
  }));
}

export function defaultProvider(): ProviderId | undefined {
  const preferred = env("AI_PROVIDER") as ProviderId | undefined;
  const models = availableModels();
  return models.find((model) => model.id === preferred)?.id ?? models[0]?.id;
}

export type ModelConfig = {
  model: ProviderModel;
  providerName: string;
  modelId: string;
  servedBy: () => { providerName: string; modelId: string };
  providerOptions?: Record<string, Record<string, JSONValue>>;
};

export function getModel(options: { provider?: string; sessionId: string; onFailover?: (event: FailoverEvent) => void }): ModelConfig {
  const chosen = PROVIDERS.find((provider) => provider.id === (options.provider ?? defaultProvider()) && provider.configured());
  if (!chosen) throw new Error("No AI provider is configured. Set OPENAI_API_KEY or DEEPSEEK_API_KEY in .env.");
  const chain = [chosen, ...(env("AI_FALLBACK") === "1" ? PROVIDERS.filter((p) => p !== chosen && p.configured()) : [])];
  const candidates: FailoverCandidate[] = chain.map((provider) => ({
    model: provider.build(options.sessionId),
    modelId: provider.modelId()!,
    providerName: provider.id,
  }));

  if (candidates.length === 1) {
    const [only] = candidates;
    return { ...only, providerOptions: chosen.providerOptions, servedBy: () => ({ providerName: only.providerName, modelId: only.modelId }) };
  }
  const failover = createFailoverModel(candidates, (event) => {
    console.warn(`${event.from} refused (${describeFailoverError(event.error)}); trying ${event.to}`);
    options.onFailover?.(event);
  });
  // Each provider only reads its own key in providerOptions, so all can be passed.
  const providerOptions = Object.assign({}, ...chain.map((provider) => provider.providerOptions ?? {}));
  return { model: failover.model, providerName: candidates[0].providerName, modelId: candidates[0].modelId, servedBy: failover.servedBy, providerOptions };
}
