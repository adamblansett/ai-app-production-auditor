import readline from 'node:readline';
import { loadConfig } from '../config/loader.js';
import { runAudit } from '../core/engine.js';
import { detectProject } from '../discovery/project-detector.js';
import { validateDirectory } from '../fs/path-utils.js';
import { formatJsonReport } from '../reporters/json-reporter.js';
import { formatMarkdownReport } from '../reporters/markdown-reporter.js';
import { formatSarifReport } from '../reporters/sarif-reporter.js';
import { SEVERITY_WEIGHT, type Severity } from '../models/finding.js';
import { createDefaultRules, type RulePackSelection } from '../rules/rule-registry.js';
import { DIAGNOSTIC_RULE_PACKS } from '../rules/diagnostic-packs.rule.js';

export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const MCP_SERVER_INFO = {
  name: 'ai-app-production-auditor',
  version: '0.3.0',
} as const;

const ALLOWED_PACKS: readonly RulePackSelection[] = [
  'all',
  'core',
  'diagnostic',
  'frontend',
  'backend',
  'security',
  'caching',
  'env',
  'contract',
];

const FIXABLE_RULE_IDS = new Set(['ENV001', 'ENV002', 'CFG003', 'BLD001', 'TST001']);

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export const MCP_TOOLS = [
  {
    name: 'audit_project',
    description:
      'Audit a local web app directory using ProdAudit 48h core rules plus all 6 frontend-backend-diagnostic rule packs (frontend, backend, security, caching, env, contract).',
    inputSchema: {
      type: 'object',
      properties: {
        targetDir: { type: 'string', description: 'Path to the project directory to audit.' },
        packs: {
          type: 'array',
          items: { type: 'string', enum: [...ALLOWED_PACKS] },
          description: 'Optional rule packs to execute (defaults to ["all"]).',
        },
        severity: {
          type: 'string',
          enum: ['critical', 'high', 'medium', 'low', 'info'],
          description: 'Optional minimum severity filter for returned findings.',
        },
        format: {
          type: 'string',
          enum: ['json', 'markdown', 'sarif'],
          description: 'Output format (defaults to "json").',
        },
        configPath: {
          type: 'string',
          description: 'Optional path to a custom auditor configuration file.',
        },
      },
      required: ['targetDir'],
    },
  },
  {
    name: 'detect_project',
    description:
      'Inspect a project directory and detect languages, frameworks, package managers, monorepo layout, and CI/test setup.',
    inputSchema: {
      type: 'object',
      properties: {
        targetDir: { type: 'string', description: 'Path to the project directory to inspect.' },
      },
      required: ['targetDir'],
    },
  },
  {
    name: 'list_audit_rules',
    description:
      'List available ProdAudit 48h core rules and integrated diagnostic rule packs with IDs, categories, severities, and pack metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        packs: {
          type: 'array',
          items: { type: 'string', enum: [...ALLOWED_PACKS] },
          description: 'Optional pack filter (defaults to ["all"]).',
        },
      },
    },
  },
  {
    name: 'preview_remediations',
    description:
      'Scan a project directory without modifying files and report deterministic safe auto-remediations that --fix can apply.',
    inputSchema: {
      type: 'object',
      properties: {
        targetDir: { type: 'string', description: 'Path to the project directory to inspect.' },
        packs: {
          type: 'array',
          items: { type: 'string', enum: [...ALLOWED_PACKS] },
          description: 'Optional rule packs to evaluate (defaults to ["all"]).',
        },
      },
      required: ['targetDir'],
    },
  },
] as const;

function parsePacksArg(raw: unknown): RulePackSelection[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error('Argument "packs" must be an array of rule pack names.');
  }
  const normalized = raw.map((item) => String(item).trim().toLowerCase());
  const invalid = normalized.filter((item) => !(ALLOWED_PACKS as readonly string[]).includes(item));
  if (normalized.length === 0 || invalid.length > 0) {
    throw new Error(
      `Invalid pack(s): ${invalid.join(', ') || '(empty)'}. Supported packs: ${ALLOWED_PACKS.join(', ')}.`,
    );
  }
  return normalized as RulePackSelection[];
}

function assertValidTargetDir(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error('Argument "targetDir" must be a non-empty directory path.');
  }
  const validation = validateDirectory(raw);
  if (!validation.valid) {
    throw new Error(validation.error || `Invalid target directory: ${raw}`);
  }
  return validation.resolvedPath;
}

function textContent(payload: unknown): { content: Array<{ type: 'text'; text: string }> } {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return { content: [{ type: 'text', text }] };
}

export async function handleMcpRequest(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;
  const method = req.method ?? '';
  const params = req.params ?? {};

  if (method === 'notifications/initialized' || method === '$/cancelRequest') {
    return null;
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: MCP_SERVER_INFO,
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }

  if (method === 'tools/call') {
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args = (params.arguments as Record<string, unknown> | undefined) ?? {};

    try {
      if (toolName === 'list_audit_rules') {
        const packs = parsePacksArg(args.packs);
        const rules = createDefaultRules(packs);
        const packByRuleId = new Map(DIAGNOSTIC_RULE_PACKS.map((p) => [p.ruleId, p.id]));
        return {
          jsonrpc: '2.0',
          id,
          result: textContent({
            count: rules.length,
            diagnosticPacks: DIAGNOSTIC_RULE_PACKS,
            rules: rules.map((r) => ({
              id: r.id,
              title: r.name,
              description: r.description,
              category: r.category,
              severity: r.defaultSeverity,
              pack: packByRuleId.get(r.id) ?? 'core',
            })),
          }),
        };
      }

      if (toolName === 'detect_project') {
        const resolvedDir = assertValidTargetDir(args.targetDir);
        const project = detectProject(resolvedDir);
        return { jsonrpc: '2.0', id, result: textContent(project) };
      }

      if (toolName === 'audit_project') {
        const resolvedDir = assertValidTargetDir(args.targetDir);
        const packs = parsePacksArg(args.packs);
        const format = String(args.format ?? 'json').toLowerCase();
        if (!['json', 'markdown', 'sarif'].includes(format)) {
          throw new Error(`Invalid format "${format}". Supported formats: json, markdown, sarif.`);
        }
        const configPath = typeof args.configPath === 'string' ? args.configPath : undefined;
        const { config } = loadConfig(resolvedDir, configPath);
        const report = await runAudit(resolvedDir, { config, packs, fix: false });

        let filteredReport = report;
        if (typeof args.severity === 'string' && args.severity.trim().length > 0) {
          const minSev = args.severity.trim().toLowerCase() as Severity;
          if (!(minSev in SEVERITY_WEIGHT)) {
            throw new Error(`Invalid severity "${args.severity}".`);
          }
          const minWeight = SEVERITY_WEIGHT[minSev];
          filteredReport = {
            ...report,
            findings: report.findings.filter((f) => SEVERITY_WEIGHT[f.severity] >= minWeight),
          };
        }

        const formatted =
          format === 'markdown'
            ? formatMarkdownReport(filteredReport)
            : format === 'sarif'
              ? formatSarifReport(filteredReport)
              : formatJsonReport(filteredReport);
        return { jsonrpc: '2.0', id, result: textContent(formatted) };
      }

      if (toolName === 'preview_remediations') {
        const resolvedDir = assertValidTargetDir(args.targetDir);
        const packs = parsePacksArg(args.packs);
        const { config } = loadConfig(resolvedDir);
        const report = await runAudit(resolvedDir, { config, packs, fix: false });
        const fixable = report.findings
          .filter((f) => FIXABLE_RULE_IDS.has(f.ruleId))
          .map((f) => ({
            ruleId: f.ruleId,
            title: f.title,
            severity: f.severity,
            file: f.file,
            remediation: f.remediation,
          }));
        return {
          jsonrpc: '2.0',
          id,
          result: textContent({
            targetDir: resolvedDir,
            totalFindings: report.findings.length,
            fixableCount: fixable.length,
            dryRun: true,
            remediations: fixable,
          }),
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      };
    }
  }

  if (req.id !== undefined) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  return null;
}

export async function startMcpServer(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<number> {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const pending: Promise<void>[] = [];

  const writeResponse = (response: JsonRpcResponse | null): void => {
    if (response !== null) {
      output.write(`${JSON.stringify(response)}\n`);
    }
  };

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch (err) {
      writeResponse({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
        },
      });
      return;
    }

    const job = handleMcpRequest(parsed)
      .then(writeResponse)
      .catch((err) => {
        writeResponse({
          jsonrpc: '2.0',
          id: parsed.id ?? null,
          error: {
            code: -32603,
            message: `Internal error: ${err instanceof Error ? err.message : String(err)}`,
          },
        });
      });
    pending.push(job);
  });

  await new Promise<void>((resolve) => {
    rl.once('close', () => resolve());
  });
  await Promise.allSettled(pending);
  return 0;
}
