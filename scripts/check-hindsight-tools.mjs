const url = process.env.HINDSIGHT_MCP_URL;
const key = process.env.HINDSIGHT_API_KEY;

if (!url || !key) {
  throw new Error("Missing HINDSIGHT_MCP_URL or HINDSIGHT_API_KEY");
}

const headers = {
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream"
};

async function sendMcpRequest(body) {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${text}`);
  }

  return text;
}

// 1. Initialize the MCP connection
const initialization = await sendMcpRequest({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: {
      name: "socios-hindsight-check",
      version: "1.0.0"
    }
  }
});

console.log("Initialization response:", initialization);

// 2. Notify the server that initialization is complete
await sendMcpRequest({
  jsonrpc: "2.0",
  method: "notifications/initialized"
});

// 3. List available tools
const tools = await sendMcpRequest({
  jsonrpc: "2.0",
  id: 2,
  method: "tools/list",
  params: {}
});

console.log("Tools response:", tools);