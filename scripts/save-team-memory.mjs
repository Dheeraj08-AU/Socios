
const url = process.env.HINDSIGHT_MCP_URL;
const key = process.env.HINDSIGHT_API_KEY;

if (!url || !key) {
  throw new Error(
    "Missing HINDSIGHT_MCP_URL or HINDSIGHT_API_KEY."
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
    method: "tools/call",
    params: {
      name: "sync_retain",
      arguments: {
        content: "HIAB team setup: Person C created the Hindsight Cloud development organization and shared hiab-dev bank, invited teammates A and B, and verified Hindsight recall through direct MCP calls from Node.js. Groq is the team's approved AI model. Groq successfully received recalled hiab-dev memory and generated a response. The native Groq remote-MCP connection returned HTTP 424, so the working integration uses direct MCP calls from Node.js. No API keys or secrets are stored in this memory.",
        context: "work",
        document_id: "hiab-dev-setup-2026-12-17",
        tags: [
          "area:team-memory",
          "type:lesson",
          "author:person-c"
        ]
      }
    }
  })
});

if (!response.ok) {
  throw new Error(`Hindsight HTTP error: ${response.status}`);
}

console.log("HTTP:", response.status);
console.log(await response.text());
