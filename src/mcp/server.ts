import '../runtimeGuard.ts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { AppContext } from '../app/context.ts';
import { PRODUCT_NAME, PRODUCT_VERSION } from '../version.ts';
import { registerCoreTools } from './registerCoreTools.ts';
import { registerWorkflowTools } from './registerWorkflowTools.ts';

function parseDataDir(argv: string[]): string {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1]) {
      return resolve(argv[i + 1]!);
    }
  }
  if (process.env.PLUGIN_DATA) return resolve(process.env.PLUGIN_DATA);
  if (process.env.CLAUDE_PLUGIN_DATA) return resolve(process.env.CLAUDE_PLUGIN_DATA);
  return resolve(tmpdir(), 'ads-workbench-data');
}

export function createWorkbenchMcpServer(ctx: AppContext): McpServer {
  const server = new McpServer(
    { name: PRODUCT_NAME, version: PRODUCT_VERSION },
    { capabilities: { tools: {} } }
  );
  registerCoreTools(server, ctx);
  registerWorkflowTools(server, ctx);
  return server;
}

/** The CLI ships beside the server bundle (runtime/cli.mjs); from source it is src/cli/main.ts. */
function findCliEntry(): string | undefined {
  const here = process.argv[1] ? dirname(resolve(process.argv[1])) : null;
  if (!here) return undefined;
  return [join(here, 'cli.mjs'), join(here, '..', 'cli', 'main.ts')].find((p) => existsSync(p));
}

async function main(): Promise<void> {
  const dataDir = parseDataDir(process.argv.slice(2));
  const ctx = new AppContext({ dataDir, cliEntryPath: findCliEntry() });
  const server = createWorkbenchMcpServer(ctx);
  const transport = new StdioServerTransport();

  const shutdown = () => {
    ctx.log('mcp.shutdown', { data_dir: dataDir });
    ctx.closeAll();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  ctx.log('mcp.start', { name: PRODUCT_NAME, version: PRODUCT_VERSION, data_dir: dataDir, node: process.version });
  await server.connect(transport);
}

const isDirectEntry = process.argv[1] && (
  process.argv[1].endsWith('server.ts') ||
  process.argv[1].endsWith('server.mjs')
);

if (isDirectEntry) {
  main().catch((err) => {
    process.stderr.write(`Fatal MCP startup error: ${err instanceof Error ? err.stack : String(err)}\n`);
    process.exit(1);
  });
}
