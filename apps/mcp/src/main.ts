// Runs the MCP server over stdio: HIAB_API_URL=… HIAB_AGENT_TOKEN=… npm run mcp:start
// stdout carries the protocol, so nothing else may be printed there.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './server.ts';

const apiUrl = process.env['HIAB_API_URL'];
const token = process.env['HIAB_AGENT_TOKEN'];
if (!apiUrl || !token) {
  process.stderr.write('Set HIAB_API_URL and HIAB_AGENT_TOKEN (from the Agents page).\n');
  process.exit(1);
}

const server = createMcpServer({ apiUrl, token });
await server.connect(new StdioServerTransport());
