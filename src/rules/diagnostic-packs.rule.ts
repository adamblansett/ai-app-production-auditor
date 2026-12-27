import type { Rule, RuleContext, RuleResult } from '../models/rule.js';
import { createFinding, type Finding } from '../models/finding.js';

export type DiagnosticPackId = 'frontend' | 'backend' | 'security' | 'caching' | 'env' | 'contract';

export interface DiagnosticPackMetadata {
  id: DiagnosticPackId;
  ruleId: string;
  name: string;
  description: string;
  ruleCodes: readonly string[];
  sourcePackage: 'frontend-backend-diagnostic';
}

export const DIAGNOSTIC_RULE_PACKS: readonly DiagnosticPackMetadata[] = [
  {
    id: 'frontend',
    ruleId: 'FBD-FE',
    name: 'Diagnostic Pack: Frontend API Client Hygiene',
    description:
      'Detects duplicate slashes in API paths, silent Promise/catch error swallowing, missing Content-Type headers on JSON mutations, and uncancelled useEffect fetch calls.',
    ruleCodes: ['FE-URL-001', 'FE-ERR-001', 'FE-HDR-001', 'FE-ABRT-001'],
    sourcePackage: 'frontend-backend-diagnostic',
  },
  {
    id: 'backend',
    ruleId: 'FBD-BE',
    name: 'Diagnostic Pack: Backend API & Health Conventions',
    description:
      'Detects permissive CORS with credentials, HTTP 200 responses carrying error payloads, and missing /health endpoints in HTTP servers.',
    ruleCodes: ['BE-CORS-001', 'BE-ERR-001', 'BE-HLTH-001'],
    sourcePackage: 'frontend-backend-diagnostic',
  },
  {
    id: 'security',
    ruleId: 'FBD-SEC',
    name: 'Diagnostic Pack: Full-Stack Integration Security',
    description:
      'Detects tokens stored in localStorage/sessionStorage, raw SQL interpolation, open redirects, leaked stack traces, and cookie-authenticated mutations missing CSRF defenses.',
    ruleCodes: ['SEC-STORE-001', 'SEC-INJ-001', 'SEC-REDIR-001', 'SEC-LEAK-001', 'SEC-CSRF-001'],
    sourcePackage: 'frontend-backend-diagnostic',
  },
  {
    id: 'caching',
    ruleId: 'FBD-CACHE',
    name: 'Diagnostic Pack: Mutation Cache-Control Safety',
    description:
      'Detects public or cacheable Cache-Control headers on state-changing HTTP mutation handlers.',
    ruleCodes: ['NET-CACHE-001'],
    sourcePackage: 'frontend-backend-diagnostic',
  },
  {
    id: 'env',
    ruleId: 'FBD-ENV',
    name: 'Diagnostic Pack: Client/Server Environment Boundaries',
    description:
      'Detects server secrets exposed via NEXT_PUBLIC_/VITE_/REACT_APP_ client prefixes and frontend-to-backend local port mismatches.',
    ruleCodes: ['ENV-SEC-001', 'ENV-URL-001'],
    sourcePackage: 'frontend-backend-diagnostic',
  },
  {
    id: 'contract',
    ruleId: 'FBD-CON',
    name: 'Diagnostic Pack: API Response Contract Drift',
    description:
      'Detects snake_case vs camelCase field mismatches between backend JSON payloads and frontend consumers.',
    ruleCodes: ['CON-RSP-001'],
    sourcePackage: 'frontend-backend-diagnostic',
  },
] as const;

export const ALL_DIAGNOSTIC_PACK_IDS: readonly DiagnosticPackId[] = DIAGNOSTIC_RULE_PACKS.map(
  (p) => p.id,
);

const DOC_BASE = 'https://github.com/adamblansett/frontend-backend-diagnostic#rules';
const CODE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_PATH_RE =
  /(?:^|\/)(?:__tests__|tests?|fixtures?|mocks?|e2e)\/|\.(?:test|spec)\.[jt]sx?$/i;

function isSourceCodeFile(relativePath: string): boolean {
  return CODE_EXT_RE.test(relativePath) && !TEST_PATH_RE.test(relativePath);
}

function getLineNumber(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}

function getLineText(content: string, lineNumber: number): string {
  const lines = content.split(/\r?\n/);
  return (lines[lineNumber - 1] ?? '').trim().slice(0, 160);
}

export class FbdFrontendPackRule implements Rule {
  readonly id = 'FBD-FE';
  readonly name = 'Diagnostic Pack: Frontend API Client Hygiene';
  readonly description =
    'Detects duplicate slashes in API paths, silent error swallowing, missing JSON Content-Type headers, and uncancelled useEffect fetch calls.';
  readonly category = 'integration';
  readonly defaultSeverity = 'medium';
  readonly documentationUrl = DOC_BASE;

  execute(context: RuleContext): RuleResult {
    const findings: Finding[] = [];

    for (const file of context.files) {
      if (!isSourceCodeFile(file.relativePath)) {
        continue;
      }
      const content = context.getFileContent(file.relativePath);
      if (!content) {
        continue;
      }

      // FE-URL-001: Duplicate slashes in API URL construction
      const dupSlashRe =
        /(?:fetch|axios\.(?:get|post|put|patch|delete))\s*\(\s*[`'"]([^`'"]*\/api\/\/[^`'"]*)[`'"]/g;
      let match: RegExpExecArray | null;
      while ((match = dupSlashRe.exec(content)) !== null) {
        const line = getLineNumber(content, match.index);
        findings.push(
          createFinding({
            ruleId: 'FE-URL-001',
            title: `Duplicate slash in API path: "${match[1]}"`,
            severity: 'high',
            category: 'integration',
            message:
              'API client constructs a request URL containing a double slash ("//") in the path, which often causes 404 or redirect loops behind reverse proxies.',
            evidence: getLineText(content, line),
            file: file.relativePath,
            line,
            remediation:
              'Normalize base URLs by trimming trailing slashes and use URL joining helpers instead of raw string concatenation.',
            confidence: 'high',
            documentationUrl: this.documentationUrl,
          }),
        );
      }

      // FE-ERR-001: Silent error swallowing on network calls
      const silentCatchRe = /\.catch\s*\(\s*(?:\([^)]*\)|[a-zA-Z_$][\w$]*)?\s*=>\s*\{\s*\}\s*\)/g;
      while ((match = silentCatchRe.exec(content)) !== null) {
        const line = getLineNumber(content, match.index);
        findings.push(
          createFinding({
            ruleId: 'FE-ERR-001',
            title: 'Silent Promise error swallowing detected',
            severity: 'medium',
            category: 'reliability',
            message:
              'An empty .catch(() => {}) handler swallows failures silently, hiding failed API calls and leaving UI state stale.',
            evidence: getLineText(content, line),
            file: file.relativePath,
            line,
            remediation:
              'Handle errors explicitly by logging structured context, surfacing user feedback, or rethrowing to an ErrorBoundary.',
            confidence: 'high',
            documentationUrl: this.documentationUrl,
          }),
        );
      }

      // FE-HDR-001: fetch mutation with JSON.stringify missing Content-Type header
      const fetchMutationRe = /fetch\s*\([^,]+,\s*\{[\s\S]{0,400}?body\s*:\s*JSON\.stringify\s*\(/g;
      while ((match = fetchMutationRe.exec(content)) !== null) {
        const windowText = content.slice(match.index, Math.min(content.length, match.index + 500));
        if (!/content-type/i.test(windowText)) {
          const line = getLineNumber(content, match.index);
          findings.push(
            createFinding({
              ruleId: 'FE-HDR-001',
              title: 'JSON.stringify fetch body missing Content-Type header',
              severity: 'medium',
              category: 'integration',
              message:
                'A fetch() call serializes a JSON body without setting "Content-Type: application/json", causing strict backends to reject or ignore the payload.',
              evidence: getLineText(content, line),
              file: file.relativePath,
              line,
              remediation:
                'Add headers: { "Content-Type": "application/json" } (or use a shared typed API client wrapper).',
              confidence: 'medium',
              documentationUrl: this.documentationUrl,
            }),
          );
        }
      }

      // FE-ABRT-001: useEffect with fetch() but no AbortController / signal
      if (/\buseEffect\s*\(/.test(content) && /\bfetch\s*\(/.test(content)) {
        if (!/AbortController|signal\s*[:.]/.test(content)) {
          const idx = content.search(/\buseEffect\s*\(/);
          const line = getLineNumber(content, idx >= 0 ? idx : 0);
          findings.push(
            createFinding({
              ruleId: 'FE-ABRT-001',
              title: 'useEffect network request without AbortController cleanup',
              severity: 'low',
              category: 'reliability',
              message:
                'Component performs fetch() inside useEffect without an AbortController signal, risking race conditions and stale updates on unmount or rapid route changes.',
              evidence: getLineText(content, line),
              file: file.relativePath,
              line,
              remediation:
                'Create an AbortController inside useEffect, pass { signal: controller.signal } to fetch(), and call controller.abort() in the cleanup function.',
              confidence: 'medium',
              documentationUrl: this.documentationUrl,
            }),
          );
        }
      }
    }

    return {
      ruleId: this.id,
      name: this.name,
      description: this.description,
      findings,
    };
  }
}

export class FbdBackendPackRule implements Rule {
  readonly id = 'FBD-BE';
  readonly name = 'Diagnostic Pack: Backend API & Health Conventions';
  readonly description =
    'Detects permissive CORS with credentials, HTTP 200 error responses, and missing /health endpoints in HTTP servers.';
  readonly category = 'integration';
  readonly defaultSeverity = 'high';
  readonly documentationUrl = DOC_BASE;

  execute(context: RuleContext): RuleResult {
    const findings: Finding[] = [];
    let hasHttpServer = false;
    let hasHealthEndpoint = false;
    let serverEntryFile: string | null = null;

    for (const file of context.files) {
      if (!isSourceCodeFile(file.relativePath)) {
        continue;
      }
      const content = context.getFileContent(file.relativePath);
      if (!content) {
        continue;
      }

      if (
        /(?:express|fastify|koa)\s*\(|createServer\s*\(/.test(content) &&
        /\.listen\s*\(/.test(content)
      ) {
        hasHttpServer = true;
        if (!serverEntryFile) {
          serverEntryFile = file.relativePath;
        }
      }

      if (/['"`]\/(?:api\/)?(?:healthz?|readyz?|livez?|status)['"`]/.test(content)) {
        hasHealthEndpoint = true;
      }

      // BE-CORS-001: Wildcard origin paired with credentials: true
      const corsRe = /cors\s*\(\s*\{[\s\S]{0,300}?\}\s*\)/g;
      let match: RegExpExecArray | null;
      while ((match = corsRe.exec(content)) !== null) {
        const block = match[0];
        if (
          /origin\s*:\s*(?:['"`]\*['"`]|true)/.test(block) &&
          /credentials\s*:\s*true/.test(block)
        ) {
          const line = getLineNumber(content, match.index);
          findings.push(
            createFinding({
              ruleId: 'BE-CORS-001',
              title: 'Permissive CORS origin combined with credentials: true',
              severity: 'critical',
              category: 'security',
              message:
                'CORS is configured with wildcard/reflected origin and credentials: true, allowing any malicious origin to make authenticated cross-origin requests.',
              evidence: getLineText(content, line),
              file: file.relativePath,
              line,
              remediation:
                'Replace wildcard origin with an explicit allowlist of trusted origins loaded from environment variables.',
              confidence: 'high',
              documentationUrl: this.documentationUrl,
            }),
          );
        }
      }

      // BE-ERR-001: HTTP 200 returned for an error payload
      const okErrorRe =
        /res\.status\s*\(\s*200\s*\)\.(?:json|send)\s*\(\s*\{[^}]{0,160}\b(?:error|err)\s*:/g;
      while ((match = okErrorRe.exec(content)) !== null) {
        const line = getLineNumber(content, match.index);
        findings.push(
          createFinding({
            ruleId: 'BE-ERR-001',
            title: 'Error response returned with HTTP 200 status code',
            severity: 'medium',
            category: 'integration',
            message:
              'Backend returns an error object with HTTP 200 OK, breaking standard HTTP error handling, retries, and observability alerts.',
            evidence: getLineText(content, line),
            file: file.relativePath,
            line,
            remediation:
              'Return semantic 4xx/5xx HTTP status codes (e.g., 400, 401, 403, 404, 500) alongside structured error details.',
            confidence: 'high',
            documentationUrl: this.documentationUrl,
          }),
        );
      }
    }

    if (hasHttpServer && !hasHealthEndpoint && serverEntryFile) {
      findings.push(
        createFinding({
          ruleId: 'BE-HLTH-001',
          title: 'HTTP server missing /health readiness endpoint',
          severity: 'medium',
          category: 'operations',
          message:
            'Detected an HTTP server entry point without a /health, /healthz, or /readyz endpoint for container orchestrator liveness and readiness probes.',
          evidence: `HTTP server detected in ${serverEntryFile} without a healthcheck route`,
          file: serverEntryFile,
          remediation:
            'Add a lightweight GET /health endpoint returning HTTP 200 and dependency connectivity status.',
          confidence: 'medium',
          documentationUrl: this.documentationUrl,
        }),
      );
    }

    return {
      ruleId: this.id,
      name: this.name,
      description: this.description,
      findings,
    };
  }
}

export class FbdSecurityPackRule implements Rule {
  readonly id = 'FBD-SEC';
  readonly name = 'Diagnostic Pack: Full-Stack Integration Security';
  readonly description =
    'Detects Web Storage token persistence, raw SQL string interpolation, open redirects, stack trace leakage, and missing CSRF protection.';
  readonly category = 'security';
  readonly defaultSeverity = 'high';
  readonly documentationUrl = DOC_BASE;

  execute(context: RuleContext): RuleResult {
    const findings: Finding[] = [];
    let usesCookieAuth = false;
    let hasMutationRoute = false;
    let hasCsrfMiddleware = false;
    let mutationFile: string | null = null;

    for (const file of context.files) {
      if (!isSourceCodeFile(file.relativePath)) {
        continue;
      }
      const content = context.getFileContent(file.relativePath);
      if (!content) {
        continue;
      }

      if (/cookie-parser|req\.cookies|express-session|cookieSession/i.test(content)) {
        usesCookieAuth = true;
      }
      if (/\.(?:post|put|patch|delete)\s*\(\s*['"`]\//.test(content)) {
        hasMutationRoute = true;
        if (!mutationFile) {
          mutationFile = file.relativePath;
        }
      }
      if (
        /csurf|csrf|doubleCsrf|x-csrf-token|sameSite\s*:\s*['"`](?:strict|lax)['"`]/i.test(content)
      ) {
        hasCsrfMiddleware = true;
      }

      // SEC-STORE-001: Storing sensitive tokens in localStorage / sessionStorage
      const storageRe =
        /(?:localStorage|sessionStorage)\.setItem\s*\(\s*['"`]([^'"`]*(?:token|jwt|secret|password|auth|session)[^'"`]*)['"`]/gi;
      let match: RegExpExecArray | null;
      while ((match = storageRe.exec(content)) !== null) {
        const line = getLineNumber(content, match.index);
        findings.push(
          createFinding({
            ruleId: 'SEC-STORE-001',
            title: `Sensitive key "${match[1]}" stored in Web Storage`,
            severity: 'high',
            category: 'security',
            message:
              'Persisting authentication tokens or secrets in localStorage/sessionStorage exposes them to any XSS script running in the page.',
            evidence: getLineText(content, line),
            file: file.relativePath,
            line,
            remediation:
              'Store session tokens in HttpOnly, Secure, SameSite cookies managed by the backend instead of browser Web Storage.',
            confidence: 'high',
            documentationUrl: this.documentationUrl,
          }),
        );
      }

      // SEC-INJ-001: Template-literal SQL interpolation in query()/execute()
      const sqliRe =
        /\.(?:query|execute|raw)\s*\(\s*`[^`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{[^}]+\}[^`]*`/gi;
      while ((match = sqliRe.exec(content)) !== null) {
        const line = getLineNumber(content, match.index);
        findings.push(
          createFinding({
            ruleId: 'SEC-INJ-001',
            title: 'Potential SQL injection via template-literal interpolation',
            severity: 'critical',
            category: 'security',
            message:
              'A SQL statement interpolates dynamic values directly inside a template literal instead of using parameterized bindings.',
            evidence: getLineText(content, line),
            file: file.relativePath,
            line,
            remediation:
              'Use parameterized queries ($1, $2 or ? placeholders) or a query builder/ORM with bound parameters.',
            confidence: 'high',
            documentationUrl: this.documentationUrl,
          }),
        );
      }

      // SEC-REDIR-001: Open redirect from user-controlled query/body parameter
      const redirectRe =
        /res\.redirect\s*\(\s*(?:req\.(?:query|body|params)\.[a-zA-Z0-9_]+|String\s*\(\s*req\.(?:query|body|params)\.[a-zA-Z0-9_]+\s*\))/g;
      while ((match = redirectRe.exec(content)) !== null) {
        const line = getLineNumber(content, match.index);
        findings.push(
          createFinding({
            ruleId: 'SEC-REDIR-001',
            title: 'Unvalidated redirect target from request input',
            severity: 'high',
            category: 'security',
            message:
              'res.redirect() passes user-controlled request parameters directly without validating against an allowlist or relative-path check.',
            evidence: getLineText(content, line),
            file: file.relativePath,
            line,
            remediation:
              'Validate redirect targets against an allowlist of relative paths (starting with "/" and not "//") or trusted hostnames.',
            confidence: 'high',
            documentationUrl: this.documentationUrl,
          }),
        );
      }

      // SEC-LEAK-001: Returning error stack traces in HTTP responses
      const stackLeakRe =
        /res\.(?:status\s*\([^)]+\)\.)?(?:json|send)\s*\(\s*\{[^}]{0,200}\bstack\s*:\s*[a-zA-Z_$][\w$]*\.stack/g;
      while ((match = stackLeakRe.exec(content)) !== null) {
        const windowBefore = content.slice(Math.max(0, match.index - 180), match.index);
        if (!/NODE_ENV\s*[!=]==?\s*['"`]production['"`]/.test(windowBefore)) {
          const line = getLineNumber(content, match.index);
          findings.push(
            createFinding({
              ruleId: 'SEC-LEAK-001',
              title: 'Unconditional stack trace exposure in HTTP response',
              severity: 'high',
              category: 'security',
              message:
                'Error handler serializes error.stack directly into the HTTP response body without gating on non-production mode.',
              evidence: getLineText(content, line),
              file: file.relativePath,
              line,
              remediation:
                'Log stack traces server-side and return only sanitized error codes and request IDs to clients in production.',
              confidence: 'high',
              documentationUrl: this.documentationUrl,
            }),
          );
        }
      }
    }

    if (usesCookieAuth && hasMutationRoute && !hasCsrfMiddleware && mutationFile) {
      findings.push(
        createFinding({
          ruleId: 'SEC-CSRF-001',
          title: 'Cookie-authenticated mutation routes lack CSRF protection',
          severity: 'high',
          category: 'security',
          message:
            'Detected cookie-based authentication and state-changing routes without CSRF token middleware or explicit SameSite cookie enforcement.',
          evidence: `Cookie auth + mutation routes detected in ${mutationFile}`,
          file: mutationFile,
          remediation:
            'Add CSRF protection (double-submit token or synchronizer token) and set SameSite=Lax/Strict on session cookies.',
          confidence: 'medium',
          documentationUrl: this.documentationUrl,
        }),
      );
    }

    return {
      ruleId: this.id,
      name: this.name,
      description: this.description,
      findings,
    };
  }
}

export class FbdCachingPackRule implements Rule {
  readonly id = 'FBD-CACHE';
  readonly name = 'Diagnostic Pack: Mutation Cache-Control Safety';
  readonly description =
    'Detects public or cacheable Cache-Control headers on state-changing HTTP mutation handlers.';
  readonly category = 'reliability';
  readonly defaultSeverity = 'medium';
  readonly documentationUrl = DOC_BASE;

  execute(context: RuleContext): RuleResult {
    const findings: Finding[] = [];

    for (const file of context.files) {
      if (!isSourceCodeFile(file.relativePath)) {
        continue;
      }
      const content = context.getFileContent(file.relativePath);
      if (!content) {
        continue;
      }

      const mutationCacheRe =
        /\.(?:post|put|patch|delete)\s*\([^)]*,\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{[\s\S]{0,400}?Cache-Control['"`]\s*,\s*['"`][^'"`]*(?:public|max-age\s*=\s*[1-9])/gi;
      let match: RegExpExecArray | null;
      while ((match = mutationCacheRe.exec(content)) !== null) {
        const line = getLineNumber(content, match.index);
        findings.push(
          createFinding({
            ruleId: 'NET-CACHE-001',
            title: 'State-changing route sets cacheable Cache-Control header',
            severity: 'medium',
            category: 'reliability',
            message:
              'A POST/PUT/PATCH/DELETE handler emits a public or positive max-age Cache-Control header, which can cause CDNs or browsers to serve stale or cross-user responses.',
            evidence: getLineText(content, line),
            file: file.relativePath,
            line,
            remediation:
              'Set Cache-Control: no-store on mutation responses so sensitive state changes are never cached.',
            confidence: 'high',
            documentationUrl: this.documentationUrl,
          }),
        );
      }
    }

    return {
      ruleId: this.id,
      name: this.name,
      description: this.description,
      findings,
    };
  }
}

export class FbdEnvPackRule implements Rule {
  readonly id = 'FBD-ENV';
  readonly name = 'Diagnostic Pack: Client/Server Environment Boundaries';
  readonly description =
    'Detects server secrets exposed via NEXT_PUBLIC_/VITE_/REACT_APP_ client prefixes and frontend/backend local port mismatches.';
  readonly category = 'security';
  readonly defaultSeverity = 'critical';
  readonly documentationUrl = DOC_BASE;

  execute(context: RuleContext): RuleResult {
    const findings: Finding[] = [];
    const envFiles = context.files.filter((f) => /(?:^|\/)\.env(?:\.[^/]+)?$/.test(f.relativePath));

    let configuredApiPort: number | null = null;
    let configuredApiFile: string | null = null;
    let configuredApiLine: number | null = null;

    for (const file of envFiles) {
      const content = context.getFileContent(file.relativePath);
      if (!content) {
        continue;
      }
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i]?.trim() ?? '';
        if (!rawLine || rawLine.startsWith('#')) {
          continue;
        }
        const eqIdx = rawLine.indexOf('=');
        if (eqIdx === -1) {
          continue;
        }
        const key = rawLine.slice(0, eqIdx).trim();
        const val = rawLine.slice(eqIdx + 1).trim();

        // ENV-SEC-001: Client-exposed prefix containing sensitive secret keywords
        const prefixMatch = /^(NEXT_PUBLIC_|VITE_|REACT_APP_|NUXT_PUBLIC_)/.exec(key);
        if (
          prefixMatch &&
          /(?:SECRET|PRIVATE_KEY|SERVICE_ROLE|DATABASE_URL|DB_PASS|PASSWORD|JWT_SECRET|STRIPE_SECRET|OPENAI_API_KEY|ANTHROPIC_API_KEY)/i.test(
            key,
          )
        ) {
          findings.push(
            createFinding({
              ruleId: 'ENV-SEC-001',
              title: `Server secret exposed to browser via "${prefixMatch[1]}" prefix: ${key}`,
              severity: 'critical',
              category: 'security',
              message: `Environment variable "${key}" uses a public client-bundle prefix ("${prefixMatch[1]}"), which inlines the secret into browser JavaScript bundles.`,
              evidence: `${key}=<redacted>`,
              file: file.relativePath,
              line: i + 1,
              remediation:
                'Remove the public client prefix so the variable stays strictly server-side, and rotate any exposed credential.',
              confidence: 'high',
              documentationUrl: this.documentationUrl,
            }),
          );
        }

        // Capture frontend localhost API port for ENV-URL-001
        if (/(?:API_URL|BACKEND_URL|SERVER_URL)/i.test(key)) {
          const portMatch = /https?:\/\/(?:localhost|127\.0\.0\.1):(\d{2,5})/.exec(val);
          if (portMatch && portMatch[1]) {
            configuredApiPort = Number(portMatch[1]);
            configuredApiFile = file.relativePath;
            configuredApiLine = i + 1;
          }
        }
      }
    }

    // ENV-URL-001: Compare frontend configured port with hardcoded backend listen port
    if (configuredApiPort !== null && configuredApiFile) {
      let detectedBackendPort: number | null = null;
      let backendFile: string | null = null;
      for (const file of context.files) {
        if (!isSourceCodeFile(file.relativePath)) {
          continue;
        }
        const content = context.getFileContent(file.relativePath);
        if (!content) {
          continue;
        }
        const listenMatch = /\.listen\s*\(\s*(\d{2,5})\b/.exec(content);
        if (listenMatch && listenMatch[1]) {
          detectedBackendPort = Number(listenMatch[1]);
          backendFile = file.relativePath;
          break;
        }
      }
      if (detectedBackendPort !== null && detectedBackendPort !== configuredApiPort) {
        findings.push(
          createFinding({
            ruleId: 'ENV-URL-001',
            title: `Frontend API port (${configuredApiPort}) mismatches backend port (${detectedBackendPort})`,
            severity: 'high',
            category: 'integration',
            message: `Frontend environment targets localhost:${configuredApiPort} in ${configuredApiFile}, while backend server in ${backendFile} listens on port ${detectedBackendPort}.`,
            evidence: `${configuredApiFile}:${configuredApiLine} -> :${configuredApiPort} vs ${backendFile} -> :${detectedBackendPort}`,
            file: configuredApiFile,
            line: configuredApiLine,
            remediation:
              'Align the frontend API base URL port with the backend PORT environment variable.',
            confidence: 'high',
            documentationUrl: this.documentationUrl,
          }),
        );
      }
    }

    return {
      ruleId: this.id,
      name: this.name,
      description: this.description,
      findings,
    };
  }
}

export class FbdContractPackRule implements Rule {
  readonly id = 'FBD-CON';
  readonly name = 'Diagnostic Pack: API Response Contract Drift';
  readonly description =
    'Detects snake_case vs camelCase response key drift between backend JSON serializers and frontend property consumers.';
  readonly category = 'integration';
  readonly defaultSeverity = 'medium';
  readonly documentationUrl = DOC_BASE;

  execute(context: RuleContext): RuleResult {
    const findings: Finding[] = [];
    const backendSnakeKeys = new Map<string, { key: string; file: string; line: number }>();

    const toCamel = (snake: string): string =>
      snake.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());

    for (const file of context.files) {
      if (!isSourceCodeFile(file.relativePath)) {
        continue;
      }
      const content = context.getFileContent(file.relativePath);
      if (!content) {
        continue;
      }

      const jsonRespRe = /res\.(?:status\s*\([^)]+\)\.)?json\s*\(\s*\{([^}]{1,400})\}\s*\)/g;
      let match: RegExpExecArray | null;
      while ((match = jsonRespRe.exec(content)) !== null) {
        const body = match[1] ?? '';
        const keyRe = /\b([a-z][a-z0-9]*_[a-z][a-z0-9_]*)\s*:/g;
        let km: RegExpExecArray | null;
        while ((km = keyRe.exec(body)) !== null) {
          const snakeKey = km[1];
          if (snakeKey) {
            const camel = toCamel(snakeKey);
            if (!backendSnakeKeys.has(camel)) {
              backendSnakeKeys.set(camel, {
                key: snakeKey,
                file: file.relativePath,
                line: getLineNumber(content, match.index),
              });
            }
          }
        }
      }
    }

    if (backendSnakeKeys.size === 0) {
      return {
        ruleId: this.id,
        name: this.name,
        description: this.description,
        findings,
      };
    }

    for (const file of context.files) {
      if (!isSourceCodeFile(file.relativePath)) {
        continue;
      }
      const content = context.getFileContent(file.relativePath);
      if (!content || !/\bfetch\s*\(|axios\./.test(content)) {
        continue;
      }

      for (const [camelKey, backendRef] of backendSnakeKeys.entries()) {
        if (backendRef.file === file.relativePath) {
          continue;
        }
        const accessRe = new RegExp(`\\b(?:data|res|result|payload|response)\\.${camelKey}\\b`);
        const accessMatch = accessRe.exec(content);
        if (accessMatch && !content.includes(backendRef.key)) {
          const line = getLineNumber(content, accessMatch.index);
          findings.push(
            createFinding({
              ruleId: 'CON-RSP-001',
              title: `API contract drift: frontend reads ".${camelKey}" but backend sends "${backendRef.key}"`,
              severity: 'high',
              category: 'integration',
              message: `Frontend code accesses "${camelKey}" while backend handler in ${backendRef.file}:${backendRef.line} returns snake_case "${backendRef.key}" without a mapping layer.`,
              evidence: `${file.relativePath}:${line} reads .${camelKey}; ${backendRef.file}:${backendRef.line} returns ${backendRef.key}`,
              file: file.relativePath,
              line,
              remediation:
                'Share a single Zod/TypeScript contract schema or normalize response keys consistently across client and server.',
              confidence: 'medium',
              documentationUrl: this.documentationUrl,
            }),
          );
        }
      }
    }

    return {
      ruleId: this.id,
      name: this.name,
      description: this.description,
      findings,
    };
  }
}

export function createDiagnosticPackRules(packs?: readonly DiagnosticPackId[]): Rule[] {
  const selected = new Set<DiagnosticPackId>(packs ?? ALL_DIAGNOSTIC_PACK_IDS);
  const rules: Rule[] = [];

  if (selected.has('frontend')) rules.push(new FbdFrontendPackRule());
  if (selected.has('backend')) rules.push(new FbdBackendPackRule());
  if (selected.has('security')) rules.push(new FbdSecurityPackRule());
  if (selected.has('caching')) rules.push(new FbdCachingPackRule());
  if (selected.has('env')) rules.push(new FbdEnvPackRule());
  if (selected.has('contract')) rules.push(new FbdContractPackRule());

  return rules;
}
