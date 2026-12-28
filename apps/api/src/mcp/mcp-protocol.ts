// The MCP protocol over Streamable HTTP, stateless (FR-14.3): one JSON-RPC message per POST, a
// JSON answer, no server-side session and no event stream. Implemented here rather than with an
// SDK so every message is validated with our own schemas and nothing else is exposed. Supported:
// initialize, ping, tools/list, tools/call, resources/list, resources/read. Batches are refused.
import { MCP } from '@dotpane/shared';
import * as z from 'zod';

import { toProblem } from '../http/problem.ts';
import { jsonInputProblem } from '../http/zod-pipe.ts';
import { PANE_GUIDE } from './mcp-guide.ts';
import { type ToolContext, type ToolScope, listTools, toolByName } from './mcp-tools.ts';

export const GUIDE_URI = 'dotpane://guide/panes';

export interface McpReply {
  status: number;
  /** null: no body (202 for notifications and responses). */
  body: unknown;
}

export interface DispatchContext {
  tools: ToolContext;
  scope: ToolScope;
  requestId: string;
  /** Called once per tools/call, after it ran: the audit log line (FR-14.5). */
  recordCall(tool: string, ok: boolean): Promise<void>;
}

const JsonRpcId = z.union([z.string().max(200), z.int()]);
const Message = z.looseObject({
  jsonrpc: z.literal('2.0'),
  id: JsonRpcId.optional(),
  method: z.string().max(100).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const InitializeParams = z.looseObject({ protocolVersion: z.string().max(40) });
const CallParams = z.looseObject({
  name: z.string().max(100),
  arguments: z.record(z.string(), z.unknown()).optional(),
});
const ReadParams = z.looseObject({ uri: z.string().max(200) });

const INSTRUCTIONS =
  "Dotpane builds dashboards: canvases on a grid, each holding panes (small HTML/CSS/JS components that call APIs through Dotpane's proxy). " +
  'Call get_pane_guide before writing a pane. Prefer a Gallery pane (list_gallery) when one fits. ' +
  'You cannot see or set the value of a key (a secret); when a pane needs one, give the user the canvas link so they can choose it in Dotpane.';

const rpcError = (id: string | number | null, code: number, message: string, status = 200) => ({
  status,
  body: { jsonrpc: '2.0', id, error: { code, message } },
});
const rpcResult = (id: string | number, result: unknown) => ({
  status: 200,
  body: { jsonrpc: '2.0', id, result },
});
const toolResult = (data: unknown, isError: boolean) => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  ...(isError ? {} : { structuredContent: data }),
  isError,
});

const SUPPORTED: readonly string[] = MCP.protocolVersions;

export async function handleMcp(
  body: unknown,
  protocolVersionHeader: string | undefined,
  ctx: DispatchContext,
): Promise<McpReply> {
  if (protocolVersionHeader !== undefined && !SUPPORTED.includes(protocolVersionHeader))
    return rpcError(null, -32600, 'Unsupported MCP-Protocol-Version.', 400);
  if (Array.isArray(body)) return rpcError(null, -32600, 'Batches are not supported.', 400);
  const parsed = Message.safeParse(body);
  if (!parsed.success) return rpcError(null, -32600, 'Not a JSON-RPC 2.0 message.', 400);
  const msg = parsed.data;
  // A notification (no id) or a client's response (no method): accepted, nothing to answer.
  if (msg.method === undefined || msg.id === undefined) return { status: 202, body: null };
  const id = msg.id;
  const params = msg.params ?? {};

  switch (msg.method) {
    case 'initialize': {
      const p = InitializeParams.safeParse(params);
      if (!p.success) return rpcError(id, -32602, 'initialize needs a protocolVersion.');
      const asked = p.data.protocolVersion;
      return rpcResult(id, {
        protocolVersion: SUPPORTED.includes(asked) ? asked : MCP.protocolVersions[0],
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: 'dotpane', title: 'Dotpane', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, { tools: listTools(ctx.scope) });
    case 'resources/list':
      return rpcResult(id, {
        resources: [
          {
            uri: GUIDE_URI,
            name: 'pane-guide',
            title: 'How to write a Dotpane pane',
            mimeType: 'text/markdown',
          },
        ],
      });
    case 'resources/read': {
      const p = ReadParams.safeParse(params);
      if (!p.success || p.data.uri !== GUIDE_URI)
        return rpcError(id, -32002, 'Resource not found.');
      return rpcResult(id, {
        contents: [{ uri: GUIDE_URI, mimeType: 'text/markdown', text: PANE_GUIDE }],
      });
    }
    case 'tools/call':
      return rpcResult(id, await callTool(params, ctx));
    default:
      return rpcError(id, -32601, 'Method not found.');
  }
}

async function callTool(params: Record<string, unknown>, ctx: DispatchContext) {
  const p = CallParams.safeParse(params);
  if (!p.success) return toolResult({ error: 'tools/call needs a tool name.' }, true);
  const tool = toolByName(p.data.name);
  if (tool === undefined) return toolResult({ error: `There is no tool "${p.data.name}".` }, true);
  if (tool.scope === 'build' && ctx.scope !== 'build') {
    await ctx.recordCall(tool.name, false);
    return toolResult(
      {
        code: 'FORBIDDEN',
        message: 'This access token can only read. Make one that can build in Dotpane, Account.',
      },
      true,
    );
  }
  // LR-63: the check every other body gets (no NUL, no deep nesting), before the tool's schema.
  const unsafe = jsonInputProblem(p.data.arguments ?? {});
  const input = unsafe === null ? tool.input.safeParse(p.data.arguments ?? {}) : undefined;
  if (input?.success !== true) {
    await ctx.recordCall(tool.name, false);
    return toolResult(
      {
        code: 'VALIDATION_FAILED',
        message: unsafe ?? 'Invalid arguments.',
        errors: (input?.error.issues ?? []).map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
      true,
    );
  }
  try {
    const data = await tool.run(ctx.tools, input.data as never);
    await ctx.recordCall(tool.name, true);
    return toolResult(data, false);
  } catch (e) {
    const problem = toProblem(e, ctx.requestId);
    await ctx.recordCall(tool.name, false);
    // Unexpected failures go up to the controller (logged, a JSON-RPC internal error).
    if (problem.unexpected) throw e;
    const b = problem.body;
    return toolResult(
      {
        code: b.code,
        message: b.detail,
        ...(b.errors === undefined ? {} : { errors: b.errors }),
      },
      true,
    );
  }
}
