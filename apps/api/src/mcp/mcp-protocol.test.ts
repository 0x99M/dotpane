// The MCP protocol layer, the pane guide and the MCP request check (FR-14, SEC-22, SEC-23).
import { readFileSync } from 'node:fs';

import type { User } from '@dotpane/db';
import { describe, expect, it, vi } from 'vitest';

import { mcpRequestAllowed } from '../http/csrf.ts';
import { AppError } from '../http/problem.ts';
import { PANE_GUIDE } from './mcp-guide.ts';
import { GUIDE_URI, handleMcp, type DispatchContext } from './mcp-protocol.ts';
import { TOOLS, type ToolContext, listTools } from './mcp-tools.ts';

const ID = '01930000-0000-7000-8000-0000000000a1';

function context(over: Partial<ToolContext> = {}, scope: 'read' | 'build' = 'build') {
  const recorded: [string, boolean][] = [];
  const ctx: DispatchContext = {
    scope,
    requestId: 'req-1',
    recordCall: (tool, ok) => {
      recorded.push([tool, ok]);
      return Promise.resolve();
    },
    tools: {
      user: { id: ID } as User,
      appOrigin: 'https://dotpane.test',
      ...(over as object),
    } as ToolContext,
  };
  return { ctx, recorded };
}
const call = (id: number, method: string, params?: unknown) => ({
  jsonrpc: '2.0',
  id,
  method,
  ...(params === undefined ? {} : { params }),
});
interface Reply {
  status: number;
  body: { result?: Record<string, unknown>; error?: { code: number } };
}
const run = async (body: unknown, ctx = context().ctx, header?: string) =>
  (await handleMcp(body, header, ctx)) as unknown as Reply;
const toolCall = async (name: string, args: unknown, ctx = context().ctx) => {
  const r = await run(call(9, 'tools/call', { name, arguments: args }), ctx);
  const result = r.body.result as { isError: boolean; content: { text: string }[] };
  return {
    isError: result.isError,
    data: JSON.parse(result.content[0]?.text ?? 'null') as Record<string, unknown>,
  };
};

describe('TC-MCP-002 the MCP protocol (FR-14.3)', () => {
  it('initialize answers with the asked version when supported, otherwise the newest', async () => {
    const asked = await run(
      call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} }),
    );
    expect(asked.body.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'dotpane' },
    });
    const unknown = await run(call(2, 'initialize', { protocolVersion: '1999-01-01' }));
    expect(unknown.body.result?.['protocolVersion']).toBe('2025-11-25');
    expect((await run(call(3, 'initialize', {}))).body.error?.code).toBe(-32602);
  });

  it('refuses batches, non-JSON-RPC bodies and unsupported protocol headers; accepts notifications', async () => {
    expect((await run([call(1, 'ping')])).status).toBe(400);
    expect((await run({ id: 1, method: 'ping' })).status).toBe(400);
    expect((await run('ping')).status).toBe(400);
    expect((await run(call(1, 'ping'), context().ctx, '2020-01-01')).status).toBe(400);
    expect((await run(call(1, 'ping'), context().ctx, '2025-06-18')).body.result).toEqual({});
    expect(
      await handleMcp(
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        undefined,
        context().ctx,
      ),
    ).toEqual({
      status: 202,
      body: null,
    });
    expect((await run(call(4, 'prompts/list'))).body.error?.code).toBe(-32601);
  });

  it('tools/list: a read token sees only read-only tools; every tool has an object schema', async () => {
    const names = (r: Reply) => (r.body.result?.['tools'] as { name: string }[]).map((t) => t.name);
    const all = names(await run(call(1, 'tools/list')));
    const read = names(await run(call(1, 'tools/list'), context({}, 'read').ctx));
    expect(all).toEqual(TOOLS.map((t) => t.name));
    expect(read).toEqual(TOOLS.filter((t) => t.scope === 'read').map((t) => t.name));
    expect(read).not.toContain('create_pane');
    for (const t of listTools('build')) {
      expect(t.inputSchema).toMatchObject({ type: 'object' });
      expect(t.annotations.readOnlyHint).toBe(
        TOOLS.find((x) => x.name === t.name)?.scope === 'read',
      );
    }
  });

  it('SEC-22: no tool creates, changes, binds or deletes secrets, or deletes anything', () => {
    const names = TOOLS.map((t) => t.name).join(' ');
    expect(names).not.toMatch(/delete|remove|bind|secret_value|storage/u);
    expect(TOOLS.filter((t) => t.name.includes('secret')).map((t) => t.name)).toEqual([
      'list_secrets',
    ]);
  });

  it('the guide is a resource and a tool', async () => {
    const list = await run(call(1, 'resources/list'));
    expect(list.body.result?.['resources']).toEqual([expect.objectContaining({ uri: GUIDE_URI })]);
    const read = await run(call(2, 'resources/read', { uri: GUIDE_URI }));
    expect(JSON.stringify(read.body.result)).toContain('Writing a Dotpane pane');
    expect(
      (await run(call(3, 'resources/read', { uri: 'file:///etc/passwd' }))).body.error?.code,
    ).toBe(-32002);
    expect((await toolCall('get_pane_guide', {})).data['guide']).toBe(PANE_GUIDE);
  });

  it('tools/call: unknown tools, build tools on a read token and bad arguments are tool errors', async () => {
    expect((await toolCall('drop_tables', {})).isError).toBe(true);
    const { ctx, recorded } = context({}, 'read');
    const refused = await toolCall('create_canvas', { name: 'X' }, ctx);
    expect(refused).toMatchObject({ isError: true, data: { code: 'FORBIDDEN' } });
    // No tool name: a tool error that names what is missing, and nothing to record.
    for (const params of [{}, { name: 42 }]) {
      const nameless = await run(call(8, 'tools/call', params), ctx);
      expect(nameless.body.result).toMatchObject({
        isError: true,
        content: [
          { type: 'text', text: JSON.stringify({ error: 'tools/call needs a tool name.' }) },
        ],
      });
      expect(nameless.body.result).not.toHaveProperty('structuredContent');
    }
    const bad = await toolCall('get_canvas', { canvasId: 'nope', extra: 1 });
    expect(bad).toMatchObject({ isError: true, data: { code: 'VALIDATION_FAILED' } });
    expect(recorded).toEqual([['create_canvas', false]]);
  });

  it('tools/call: a result, an API error, and an unexpected failure (thrown, still recorded)', async () => {
    const list = vi.fn(() =>
      Promise.resolve([{ name: 'GH', allowedHosts: ['api.github.com'], hint: '…cret', id: ID }]),
    );
    const { ctx, recorded } = context({ secrets: { list } as never });
    const ok = await toolCall('list_secrets', {}, ctx);
    expect(ok).toEqual({
      isError: false,
      data: { secrets: [{ name: 'GH', allowedHosts: ['api.github.com'] }] },
    });

    const failing = context({
      canvases: {
        create: () => Promise.reject(new AppError(409, 'LIMIT_REACHED', 'Too many.')),
      } as never,
    });
    expect(await toolCall('create_canvas', { name: 'X' }, failing.ctx)).toEqual({
      isError: true,
      data: { code: 'LIMIT_REACHED', message: 'Too many.' },
    });
    const broken = context({
      canvases: { list: () => Promise.reject(new Error('db down')) } as never,
    });
    await expect(run(call(5, 'tools/call', { name: 'list_canvases' }), broken.ctx)).rejects.toThrow(
      'db down',
    );
    expect([...recorded, ...failing.recorded, ...broken.recorded]).toEqual([
      ['list_secrets', true],
      ['create_canvas', false],
      ['list_canvases', false],
    ]);
  });
});

describe('TC-MCP-014 pane templates (FR-14.7)', () => {
  it('lists the templates on a read token and returns one with its four files', async () => {
    const { ctx } = context({}, 'read');
    const list = await toolCall('list_pane_templates', {}, ctx);
    expect(list.isError).toBe(false);
    const templates = list.data['templates'] as { id: string; name: string; use: string }[];
    expect(templates.map((t) => t.id)).toContain('api-key');
    for (const t of templates) expect(Object.keys(t).sort()).toEqual(['id', 'name', 'use']);
    const one = await toolCall('get_pane_template', { id: 'basic-auth' }, ctx);
    expect(one.isError).toBe(false);
    const files = one.data['files'] as Record<string, string>;
    expect(Object.keys(files).sort()).toEqual(['css', 'html', 'js', 'manifest']);
    expect(files['js']).toContain('{{basic:JIRA_EMAIL:JIRA_TOKEN}}');
    expect(await toolCall('get_pane_template', { id: 'no-such-template' }, ctx)).toMatchObject({
      isError: true,
      data: { code: 'NOT_FOUND' },
    });
    expect(await toolCall('get_pane_template', { id: '../panes' }, ctx)).toMatchObject({
      isError: true,
      data: { code: 'VALIDATION_FAILED' },
    });
  });

  it('the guide points agents at the templates', () => {
    expect(PANE_GUIDE).toContain('list_pane_templates');
    expect(PANE_GUIDE).toContain('get_pane_template');
  });
});

describe('TC-MCP-001 the pane guide covers the whole dash API (FR-14.4)', () => {
  it('names every member of Dash and DashStorage in packages/sdk/src/dash.d.ts', () => {
    const dts = readFileSync(
      new URL('../../../../packages/sdk/src/dash.d.ts', import.meta.url),
      'utf8',
    );
    const members = (iface: string) => {
      const body = new RegExp(`interface ${iface} \\{([\\s\\S]*?)\\n\\}`, 'u').exec(dts)?.[1] ?? '';
      return [...body.matchAll(/^\s*(?:readonly\s+)?([a-zA-Z]+)[?(<:]/gmu)].map((m) => m[1]);
    };
    const dash = members('Dash');
    const storage = members('DashStorage');
    expect(dash.length).toBeGreaterThan(8);
    expect(storage.length).toBe(4);
    for (const m of dash) expect(PANE_GUIDE, `dash.${String(m)}`).toContain(`dash.${String(m)}`);
    for (const m of storage) expect(PANE_GUIDE).toContain(`dash.storage.${String(m)}`);
  });
});

describe('TC-MCP-007 the MCP request check (SEC-23)', () => {
  const json = { 'content-type': 'application/json' };
  it('refuses any Origin, and a POST that is not JSON', () => {
    expect(mcpRequestAllowed('POST', json)).toBe(true);
    expect(mcpRequestAllowed('POST', { 'content-type': 'application/json; charset=utf-8' })).toBe(
      true,
    );
    expect(mcpRequestAllowed('GET', {})).toBe(true);
    expect(mcpRequestAllowed('POST', { ...json, origin: 'https://evil.example' })).toBe(false);
    expect(mcpRequestAllowed('POST', { ...json, origin: 'https://dotpane.com' })).toBe(false);
    expect(mcpRequestAllowed('GET', { origin: 'null' })).toBe(false);
    expect(mcpRequestAllowed('POST', { 'content-type': 'text/plain' })).toBe(false);
    expect(mcpRequestAllowed('POST', {})).toBe(false);
  });
});
