import { isRealOpenAIKey } from "./mcp-client.js";

export type LlmProviderName =
  | "gemini"
  | "groq"
  | "openrouter"
  | "custom"
  | "openai"
  | "mcp_direct";

export interface ResolvedLlmConfig {
  provider: LlmProviderName;
  mode: "openai" | "openai_compat" | "mcp_direct";
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

function isRealKey(key: string | undefined): boolean {
  if (!key) return false;
  const trimmed = key.trim();
  if (trimmed.length < 16) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.includes("your_") ||
    lower.includes("your-") ||
    lower.includes("placeholder") ||
    lower.includes("example") ||
    lower.includes("replace") ||
    lower.includes("xxxx") ||
    lower === "changeme"
  ) {
    return false;
  }
  return true;
}

export function resolveLlmConfig(): ResolvedLlmConfig {
  const forcedMode = process.env.AGENT_MODE?.trim().toLowerCase();
  if (forcedMode === "mcp_direct" || forcedMode === "fallback") {
    return { provider: "mcp_direct", mode: "mcp_direct" };
  }

  // 1. Explicit custom OpenAI-compatible override
  const customKey = process.env.LLM_API_KEY?.trim();
  const customBase = process.env.LLM_BASE_URL?.trim();
  if (isRealKey(customKey) && customBase) {
    return {
      provider: "custom",
      mode: "openai_compat",
      apiKey: customKey,
      baseUrl: customBase.replace(/\/+$/, ""),
      model: process.env.LLM_MODEL?.trim() || "openai/gpt-oss-120b",
    };
  }

  // 2. Google Gemini (preferred free tier via AI Studio OpenAI-compatible endpoint)
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (isRealKey(geminiKey)) {
    return {
      provider: "gemini",
      mode: "openai_compat",
      apiKey: geminiKey,
      baseUrl: (
        process.env.GEMINI_BASE_URL ||
        "https://generativelanguage.googleapis.com/v1beta/openai"
      ).replace(/\/+$/, ""),
      model:
        process.env.GEMINI_MODEL?.trim() ||
        process.env.LLM_MODEL?.trim() ||
        "gemini-3.5-flash-lite",
    };
  }

  // 3. Groq (fast free tier OpenAI-compatible tool calling)
  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (isRealKey(groqKey)) {
    return {
      provider: "groq",
      mode: "openai_compat",
      apiKey: groqKey,
      baseUrl: (process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/+$/, ""),
      model:
        process.env.GROQ_MODEL?.trim() ||
        process.env.LLM_MODEL?.trim() ||
        "openai/gpt-oss-120b",
    };
  }

  // 4. OpenRouter (supports :free models)
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (isRealKey(openRouterKey)) {
    return {
      provider: "openrouter",
      mode: "openai_compat",
      apiKey: openRouterKey,
      baseUrl: (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(
        /\/+$/,
        ""
      ),
      model:
        process.env.OPENROUTER_MODEL?.trim() ||
        process.env.LLM_MODEL?.trim() ||
        "openrouter/free",
    };
  }

  // 5. OpenAI (paid API via @openai/agents SDK)
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (forcedMode === "openai" || isRealOpenAIKey(openAiKey)) {
    return {
      provider: "openai",
      mode: "openai",
      apiKey: openAiKey,
      model: process.env.OPENAI_MODEL?.trim() || "gpt-4.1-mini",
    };
  }

  // 6. Zero-key deterministic MCP direct fallback
  return { provider: "mcp_direct", mode: "mcp_direct" };
}
