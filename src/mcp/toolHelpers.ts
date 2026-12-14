import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { z } from 'zod';
import { ResultEnvelopeSchema } from '../contracts/errors.ts';
import type { AppContext } from '../app/context.ts';
import { dispatchTool } from './dispatcher.ts';

export interface ToolRegistrationSpec {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodObject<z.ZodRawShape>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

export function registerWorkbenchTool(server: McpServer, ctx: AppContext, spec: ToolRegistrationSpec): void {
  server.registerTool(
    spec.name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema: spec.inputSchema,
      outputSchema: ResultEnvelopeSchema,
      annotations: spec.annotations,
    },
    async (args) => {
      const start = Date.now();
      const envelope = await dispatchTool(ctx, spec.name, args);
      ctx.log('mcp.tool_call', {
        tool: spec.name,
        status: envelope.status,
        workspace_id: envelope.workspace_id ?? null,
        duration_ms: Date.now() - start,
        error_code: envelope.error?.code ?? null,
      });
      return {
        isError: envelope.status === 'error',
        structuredContent: envelope as unknown as Record<string, unknown>,
        content: [{ type: 'text', text: JSON.stringify(envelope) }],
      };
    }
  );
}
