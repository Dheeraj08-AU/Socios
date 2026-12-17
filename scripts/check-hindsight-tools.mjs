const url = process.env.HINDSIGHT_MCP_URL;
const key = process.env.HINDSIGHT_API_KEY;

const headers = {
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream"
};

// Complete MCP initialization
await fetch(url, {
  method: "POST",
  headers,
  body: JSON.stringify({
    jsonrpc: "2.0",
    method: "notifications/initialized"
  })
});

// Ask Hindsight for its available tools
const response = await fetch(url, {
  method: "POST",
  headers,
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {}
  })
});

console.log("HTTP status:", response.status);
console.log("Tools response:", (await response.text()).slice(0, 5000));
