import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  runAudit,
  createDefaultRules,
  createCoreRules,
  createDiagnosticPackRules,
  DIAGNOSTIC_RULE_PACKS,
} from '../../../src/index.js';
import { runCli } from '../../../src/cli.js';
import { ExitCode } from '../../../src/cli/exit-codes.js';

function createTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prodaudit-fbd-'));
  for (const [relPath, content] of Object.entries(files)) {
    const abs = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
  }
  return dir;
}

describe('Diagnostic Rule Packs (frontend-backend-diagnostic integration)', () => {
  it('registers all 6 diagnostic rule packs alongside core rules by default', () => {
    expect(DIAGNOSTIC_RULE_PACKS).toHaveLength(6);
    expect(createDiagnosticPackRules()).toHaveLength(6);
    expect(createDefaultRules()).toHaveLength(createCoreRules().length + 6);
    expect(createDefaultRules(['core'])).toHaveLength(createCoreRules().length);
    expect(createDefaultRules(['diagnostic'])).toHaveLength(6);
    expect(createDefaultRules(['frontend', 'security'])).toHaveLength(2);
  });

  it('detects frontend API hygiene issues (FE-URL-001, FE-ERR-001, FE-HDR-001, FE-ABRT-001)', async () => {
    const dir = createTempProject({
      'package.json': JSON.stringify({ name: 'fe-app', version: '1.0.0' }),
      'src/Client.tsx': `
        import { useEffect } from 'react';
        export function Client() {
          useEffect(() => {
            fetch('/api//users').catch(() => {});
            fetch('/api/orders', { method: 'POST', body: JSON.stringify({ id: 1 }) });
          }, []);
          return null;
        }
      `,
    });

    try {
      const report = await runAudit(dir, { packs: ['frontend'] });
      const ids = report.findings.map((f) => f.ruleId);
      expect(ids).toContain('FE-URL-001');
      expect(ids).toContain('FE-ERR-001');
      expect(ids).toContain('FE-HDR-001');
      expect(ids).toContain('FE-ABRT-001');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects backend CORS, HTTP 200 error, and missing /health issues (BE-CORS-001, BE-ERR-001, BE-HLTH-001)', async () => {
    const dir = createTempProject({
      'package.json': JSON.stringify({ name: 'be-app', version: '1.0.0' }),
      'src/server.ts': `
        import express from 'express';
        import cors from 'cors';
        const app = express();
        app.use(cors({ origin: '*', credentials: true }));
        app.get('/api/users', (_req, res) => {
          res.status(200).json({ error: 'Database offline' });
        });
        app.listen(4000);
      `,
    });

    try {
      const report = await runAudit(dir, { packs: ['backend'] });
      const ids = report.findings.map((f) => f.ruleId);
      expect(ids).toContain('BE-CORS-001');
      expect(ids).toContain('BE-ERR-001');
      expect(ids).toContain('BE-HLTH-001');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects security pack issues (SEC-STORE-001, SEC-INJ-001, SEC-REDIR-001, SEC-LEAK-001, SEC-CSRF-001)', async () => {
    const dir = createTempProject({
      'package.json': JSON.stringify({ name: 'sec-app', version: '1.0.0' }),
      'src/auth.ts': `
        import cookieParser from 'cookie-parser';
        localStorage.setItem('auth_token', 'jwt');
        export function handler(app: any, db: any) {
          app.use(cookieParser());
          app.post('/api/profile', async (req: any, res: any) => {
            try {
              await db.query(\`SELECT * FROM users WHERE id = \${req.body.id}\`);
              res.redirect(req.query.next);
            } catch (err: any) {
              res.status(500).json({ message: 'fail', stack: err.stack });
            }
          });
        }
      `,
    });

    try {
      const report = await runAudit(dir, { packs: ['security'] });
      const ids = report.findings.map((f) => f.ruleId);
      expect(ids).toContain('SEC-STORE-001');
      expect(ids).toContain('SEC-INJ-001');
      expect(ids).toContain('SEC-REDIR-001');
      expect(ids).toContain('SEC-LEAK-001');
      expect(ids).toContain('SEC-CSRF-001');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects caching, env boundary, and contract drift issues (NET-CACHE-001, ENV-SEC-001, ENV-URL-001, CON-RSP-001)', async () => {
    const dir = createTempProject({
      'package.json': JSON.stringify({ name: 'full-app', version: '1.0.0' }),
      '.env.example':
        'NEXT_PUBLIC_API_URL=http://localhost:3001\nNEXT_PUBLIC_STRIPE_SECRET_KEY=placeholder\n',
      'src/server.ts': `
        import express from 'express';
        const app = express();
        app.post('/api/orders', (_req, res) => {
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.json({ order_total: 42, created_at: '2026-01-01' });
        });
        app.listen(4000);
      `,
      'src/client.ts': `
        export async function loadOrder() {
          const response = await fetch('/api/orders').then((r) => r.json());
          return response.orderTotal;
        }
      `,
    });

    try {
      const report = await runAudit(dir, { packs: ['caching', 'env', 'contract'] });
      const ids = report.findings.map((f) => f.ruleId);
      expect(ids).toContain('NET-CACHE-001');
      expect(ids).toContain('ENV-SEC-001');
      expect(ids).toContain('ENV-URL-001');
      expect(ids).toContain('CON-RSP-001');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports --packs filtering in CLI and rejects unknown pack names', async () => {
    const dir = createTempProject({
      'package.json': JSON.stringify({ name: 'cli-pack-test', version: '1.0.0' }),
      'src/ok.ts': 'export const ok = true;\n',
    });

    try {
      const validExit = await runCli([
        'node',
        'cli.js',
        dir,
        '--packs',
        'frontend,caching',
        '--format',
        'json',
      ]);
      expect(validExit).toBe(ExitCode.OK);

      const invalidExit = await runCli(['node', 'cli.js', dir, '--packs', 'not-a-pack']);
      expect(invalidExit).toBe(ExitCode.INVALID_CONFIG_OR_USAGE);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
