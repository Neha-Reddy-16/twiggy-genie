import { MCPServerStreamableHttp } from "@openai/agents";

const mcpServer = new MCPServerStreamableHttp({
  name: "Twiggy Genie Commerce MCP",
  url: process.env.MCP_SERVER_URL || "http://localhost:4000/mcp",
});

export async function checkMcpConnection() {
  try {
    await mcpServer.connect();

    const tools = await mcpServer.listTools();

    console.log("MCP connection successful!");
    console.log("Available tools:");

    tools.forEach((tool) => {
      console.log(`- ${tool.name}`);
    });

    return tools;
  } finally {
    await mcpServer.close();
  }
}