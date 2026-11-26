import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerReadTools } from './tools/read.js';

/**
 * A NEW McpServer is built per request.
 *
 * CVE-2026-25536 / GHSA-345p-7cg4-v4c7 describes a cross-client data leak when
 * a single McpServer or StreamableHTTPServerTransport instance is reused across
 * requests in stateless mode. Fresh instances per request is the documented
 * mitigation.
 */
export function buildServer() {
  const server = new McpServer({
    name: 'ga4-mcp',
    version: '1.0.0',
  });

  registerReadTools(server);
  return server;
}
