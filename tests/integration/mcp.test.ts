import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  handleMcpRequest,
  MCP_SERVER_INFO,
  MCP_TOOLS,
  startMcpServer,
  type JsonRpcResponse,
} from '../../src/mcp/server.js';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../../fixtures');

describe('stdio MCP server (--mcp)', () => {
  it('handles initialize, ping, and tools/list with 4 tools', async () => {
    const init = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(init?.result).toMatchObject({
      capabilities: { tools: {} },
      serverInfo: MCP_SERVER_INFO,
    });

    const ping = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'ping' });
    expect(ping?.result).toEqual({});

    const list = await handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    expect((list?.result as { tools: typeof MCP_TOOLS }).tools).toHaveLength(4);
  });

  it('lists all core rules and 6 diagnostic packs via list_audit_rules', async () => {
    const res = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'list_audit_rules', arguments: { packs: ['all'] } },
    });
    const text = (res?.result as { content: Array<{ text: string }> }).content[0]!.text;
    const payload = JSON.parse(text) as { count: number; diagnosticPacks: unknown[] };
    expect(payload.diagnosticPacks).toHaveLength(6);
    expect(payload.count).toBeGreaterThanOrEqual(14);
  });

  it('detects project metadata and audits fixtures across all packs', async () => {
    const detectRes = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'detect_project',
        arguments: { targetDir: path.join(FIXTURES_DIR, 'healthy-app') },
      },
    });
    const detectText = (detectRes?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(detectText.length).toBeGreaterThan(2);

    const credAudit = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'audit_project',
        arguments: {
          targetDir: path.join(FIXTURES_DIR, 'synthetic-credential-app'),
          packs: ['all'],
          format: 'json',
        },
      },
    });
    const auditText = (credAudit?.result as { content: Array<{ text: string }> }).content[0]!.text;
    const report = JSON.parse(auditText) as { findings: Array<{ ruleId: string }> };
    expect(report.findings.length).toBeGreaterThan(0);

    const sarifAudit = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'audit_project',
        arguments: {
          targetDir: path.join(FIXTURES_DIR, 'healthy-app'),
          format: 'sarif',
        },
      },
    });
    const sarifText = (sarifAudit?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(sarifText)).toHaveProperty('runs');

    const preview = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'preview_remediations',
        arguments: { targetDir: path.join(FIXTURES_DIR, 'env-inconsistent-app') },
      },
    });
    const previewText = (preview?.result as { content: Array<{ text: string }> }).content[0]!.text;
    const previewData = JSON.parse(previewText) as { dryRun: boolean };
    expect(previewData.dryRun).toBe(true);
  });

  it('returns clean errors for invalid paths and unknown tools', async () => {
    const badPath = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'audit_project',
        arguments: { targetDir: '/nonexistent/path/that/does/not/exist' },
      },
    });
    expect((badPath?.result as { isError?: boolean }).isError).toBe(true);

    const unknownTool = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'does_not_exist', arguments: {} },
    });
    expect(unknownTool?.error?.code).toBe(-32601);
  });

  it('streams newline-delimited JSON-RPC over stdio streams', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let rawOut = '';
    output.on('data', (chunk) => {
      rawOut += chunk.toString();
    });

    const serverPromise = startMcpServer(input, output);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`);
    input.write('not valid json\n');
    input.end();

    const code = await serverPromise;
    expect(code).toBe(0);

    const lines = rawOut
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as JsonRpcResponse);
    expect(lines).toHaveLength(2);
    expect(lines.some((r) => r.id === 1 && r.result !== undefined)).toBe(true);
    expect(lines.some((r) => r.error?.code === -32700)).toBe(true);
  });
});
