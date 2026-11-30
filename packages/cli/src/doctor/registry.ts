import { actionChecks } from './checks/actions.ts';
import { callerSecretsChecks } from './checks/caller-secrets.ts';
import { catalogChecks } from './checks/catalog.ts';
import { fileChecks } from './checks/files.ts';
import { manifestChecks } from './checks/manifest.ts';
import { presetChecks } from './checks/presets.ts';
import { vendoredChecks } from './checks/vendored.ts';
import type { Check } from './types.ts';

/**
 * Every check the CLI ships, in report order. A repo adds its own through `extensions.doctor.checks`
 * (see `extensions.ts`); it never edits this list.
 */
export const BUILTIN_CHECKS: readonly Check[] = [
  ...manifestChecks,
  ...catalogChecks,
  ...vendoredChecks,
  ...presetChecks,
  ...fileChecks,
  ...actionChecks,
  ...callerSecretsChecks,
];
