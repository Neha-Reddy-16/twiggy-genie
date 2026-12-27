import { MCPServerStreamableHttp } from "@openai/agents";

export const MCP_SERVER_URL = (
  process.env.MCP_SERVER_URL || "http://localhost:4000/mcp"
).replace(/\/+$/, "");

export const COMMERCE_API_URL = (
  process.env.COMMERCE_API_URL || "http://localhost:3000"
).replace(/\/+$/, "");

export function createAuthenticatedMcpClient(
  token: string,
  blockedToolNames?: string[]
): MCPServerStreamableHttp {
  return new MCPServerStreamableHttp({
    name: "Twiggy Genie Commerce MCP",
    url: MCP_SERVER_URL,
    cacheToolsList: false,
    ...(blockedToolNames ? { toolFilter: { blockedToolNames } } : {}),
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
}

export async function checkMcpConnection(token: string) {
  const mcpServer = createAuthenticatedMcpClient(token);
  try {
    await mcpServer.connect();
    const tools = await mcpServer.listTools();
    return tools;
  } finally {
    await mcpServer.close();
  }
}

export function isRealOpenAIKey(key: string | undefined): boolean {
  if (!key) return false;
  const trimmed = key.trim();
  // Real OpenAI keys are typically 48+ chars (sk-proj-... is 100+ chars).
  if (trimmed.length < 40) return false;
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
  return trimmed.startsWith("sk-");
}
