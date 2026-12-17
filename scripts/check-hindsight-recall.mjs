const url = process.env.HINDSIGHT_MCP_URL;
const key = process.env.HINDSIGHT_API_KEY;

const headers = {
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream"
};

async function mcp(method, params = {}, id = 1) {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params
    })
  });

  const body = await response.text();
  console.log(`\n${method} HTTP:`, response.status);

  const data = body.match(/^data: (.+)$/m)?.[1];
  if (!data) {
    console.log(body.slice(0, 2000));
    return null;
  }

  const result = JSON.parse(data);
  if (result.error) throw new Error(JSON.stringify(result.error));
  return result.result;
}

await mcp("initialize", {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "hiab-test", version: "1.0.0" }
});

await fetch(url, {
  method: "POST",
  headers,
  body: JSON.stringify({
    jsonrpc: "2.0",
    method: "notifications/initialized"
  })
});

const result = await mcp("tools/call", {
  name: "recall",
  arguments: {
    query: "Team project decisions and setup details for HIAB",
    max_tokens: 1000
  }
}, 2);

console.log("\nHindsight recall result:");
console.log(JSON.stringify(result, null, 2));
