import { backupCommand, defaultBackupDeps } from './commands/backup.ts';
import type { BackupDeps } from './commands/backup.ts';
import { doctorCommand } from './commands/doctor.ts';
import { godFilesCommand } from './commands/godFiles.ts';
import { localesCommand } from './commands/locales.ts';
import { manifestCommand } from './commands/manifest.ts';
import { migrationsCommand } from './commands/migrations.ts';
import { defaultLoaders, initSecretsCommand, prepareWranglerCommand } from './commands/scripts.ts';
import type { ScriptLoaders } from './commands/scripts.ts';
import { spaShellCommand } from './commands/spaShell.ts';
import { syncCommand } from './commands/sync.ts';
import { UsageError } from './io.ts';
import type { Io } from './io.ts';
import { CLI_VERSION } from './version.ts';

const HELP = `rexezuge ${CLI_VERSION}: the family command line

Usage: rexezuge <command> [options]

Commands:
  doctor [--json] [--strict]               conformance report and score
  manifest [--json]                        the validated manifest and the CI/CD plan derived from it
  sync [--write] [--json]                  apply doctor's auto-fixes (dry run by default)
  prepare-wrangler [--check]               materialize wrangler.jsonc, check template coverage, provision resources
  init-secrets                             create declared Secrets Store entries
  migrations verify|lock [--dir <d>]       check or record the migrations lock
  migrations add-identity [--dry-run]      write the next @rexezuge/identity migration
  spa-shell ensure|verify                  write the stub, or verify the built shell
  god-files [--allowlist <f>] [--fail-on-hard] [--ratchet]
  backup d1 check|resolve-target|encrypt   steps of the reusable backup-d1 workflow
  backup d1 upload s3|webdav               store the encrypted dump and prune by retention
  locales validate [--dir <d>] [--base <tag>] [--shape <s>] [--call-sites <d>] [--tags <f>]

Common options: --cwd <dir> (the repo; default .), --json (a machine-readable report), --help
Exit codes: 0 success, 1 failure or misuse.
`;

/**
 * Test seams. Everything defaults to the real thing.
 */
export interface CliDeps {
  readonly loaders?: ScriptLoaders;
  readonly backup?: BackupDeps;
}

/**
 * Run `rexezuge <argv>` and return the exit code. Nothing here calls `process.exit`, so it is callable from a test.
 */
export async function run(argv: readonly string[], io: Io, deps: CliDeps = {}): Promise<number> {
  const [command, ...rest] = argv;
  const loaders = deps.loaders ?? defaultLoaders;
  try {
    if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
      io.out(HELP);
      return command === undefined ? 1 : 0;
    }
    if (command === '--version' || command === '-v') {
      io.out(CLI_VERSION);
      return 0;
    }
    if (rest.includes('--help') || rest.includes('-h')) {
      io.out(HELP);
      return 0;
    }
    switch (command) {
      case 'doctor': {
        return await doctorCommand(rest, io);
      }
      case 'manifest': {
        return manifestCommand(rest, io);
      }
      case 'backup': {
        return await backupCommand(rest, io, deps.backup ?? defaultBackupDeps);
      }
      case 'sync': {
        return await syncCommand(rest, io);
      }
      case 'prepare-wrangler': {
        return await prepareWranglerCommand(rest, io, loaders);
      }
      case 'init-secrets': {
        return await initSecretsCommand(rest, io, loaders);
      }
      case 'migrations': {
        return migrationsCommand(rest, io);
      }
      case 'spa-shell': {
        return spaShellCommand(rest, io);
      }
      case 'god-files': {
        return godFilesCommand(rest, io);
      }
      case 'locales': {
        return localesCommand(rest, io);
      }
      default: {
        throw new UsageError(`unknown command: ${command}`);
      }
    }
  } catch (error: unknown) {
    if (error instanceof UsageError) {
      io.err(`rexezuge: ${error.message}`);
      io.err("Run 'rexezuge --help' for usage.");
    } else {
      io.err(`rexezuge ${command ?? ''} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return 1;
  }
}
