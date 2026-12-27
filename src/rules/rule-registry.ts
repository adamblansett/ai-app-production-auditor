import type { Rule } from '../models/rule.js';
import { ProjectDetectionRule } from './project-detection.rule.js';
import { LocalhostUrlRule } from './localhost-url.rule.js';
import { EnvConsistencyRule } from './env-consistency.rule.js';
import { TestConfigurationRule } from './test-configuration.rule.js';
import { PackageScriptsRule } from './package-scripts.rule.js';
import { SecretDetectionRule } from './secret-detection.rule.js';
import { ProductionConfigRule } from './production-config.rule.js';
import { AiSafetyRule } from './ai-safety.rule.js';
import {
  ALL_DIAGNOSTIC_PACK_IDS,
  createDiagnosticPackRules,
  type DiagnosticPackId,
} from './diagnostic-packs.rule.js';

export type RulePackSelection = 'all' | 'core' | 'diagnostic' | DiagnosticPackId;

export function createCoreRules(): Rule[] {
  return [
    new ProjectDetectionRule(),
    new LocalhostUrlRule(),
    new EnvConsistencyRule(),
    new TestConfigurationRule(),
    new PackageScriptsRule(),
    new SecretDetectionRule(),
    new ProductionConfigRule(),
    new AiSafetyRule(),
  ];
}

export function createDefaultRules(packs?: readonly RulePackSelection[]): Rule[] {
  if (!packs || packs.length === 0 || packs.includes('all')) {
    return [...createCoreRules(), ...createDiagnosticPackRules(ALL_DIAGNOSTIC_PACK_IDS)];
  }

  const rules: Rule[] = [];
  if (packs.includes('core')) {
    rules.push(...createCoreRules());
  }

  if (packs.includes('diagnostic')) {
    rules.push(...createDiagnosticPackRules(ALL_DIAGNOSTIC_PACK_IDS));
  } else {
    const diagnosticPacks = packs.filter((p): p is DiagnosticPackId =>
      (ALL_DIAGNOSTIC_PACK_IDS as readonly string[]).includes(p),
    );
    if (diagnosticPacks.length > 0) {
      rules.push(...createDiagnosticPackRules(diagnosticPacks));
    }
  }

  return rules;
}
