import { Command } from 'commander';

export interface CliOptions {
  targetDir: string;
  format: 'text' | 'markdown' | 'json' | 'sarif';
  output?: string;
  force?: boolean;
  severity?: 'critical' | 'high' | 'medium' | 'low' | 'info' | 'none';
  config?: string;
  packs?: string;
  verbose?: boolean;
  color: boolean;
  fix?: boolean;
  mcp?: boolean;
}

export function createCliCommand(): Command {
  const program = new Command();

  program
    .name('ai-app-production-auditor')
    .description(
      'Static production-readiness auditor for web applications built with AI coding assistants.',
    )
    .version('0.3.0', '-V, --version', 'Output the version number')
    .argument('[target-dir]', 'Path to the project directory to audit', '.')
    .option(
      '-f, --format <format>',
      'Output format: "text", "markdown", "json", or "sarif"',
      'text',
    )
    .option('-o, --output <file>', 'Path to write report output')
    .option('-w, --force', 'Overwrite output file if it already exists', false)
    .option(
      '-s, --severity <level>',
      'Minimum finding severity to cause a failure exit code (critical, high, medium, low, info, none)',
    )
    .option('-c, --config <file>', 'Path to custom auditor configuration file')
    .option(
      '-p, --packs <packs>',
      'Comma-separated rule packs to run: all, core, diagnostic, frontend, backend, security, caching, env, contract',
    )
    .option(
      '--fix',
      'Automatically remediate safe, mechanical findings (.env.example, .gitignore, package.json)',
      false,
    )
    .option('--mcp', 'Run as a stdio Model Context Protocol (MCP) server', false)
    .option('-v, --verbose', 'Output detailed diagnostic and check information', false)
    .option('--no-color', 'Disable colored terminal output');

  return program;
}
