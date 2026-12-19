
const url = process.env.HINDSIGHT_MCP_URL;
const key = process.env.HINDSIGHT_API_KEY;

if (!url || !key) {
  throw new Error(
    "Missing HINDSIGHT_MCP_URL or HINDSIGHT_API_KEY in environment."
  );
}

const response = await fetch(url, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream"
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "hiab-test", version: "1.0.0" }
    }
  })
});

if (!response.ok) {
  throw new Error(`Hindsight HTTP error: ${response.status}`);
}

console.log("HTTP status:", response.status);
console.log("Content type:", response.headers.get("content-type"));
console.log("Response:", (await response.text()).slice(0, 2000));
