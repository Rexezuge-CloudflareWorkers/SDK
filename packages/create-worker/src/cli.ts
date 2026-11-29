import { parseArgs } from 'node:util';
import path from 'node:path';
import { parseFeatures } from './features.ts';
import { doctorOf, scaffold } from './scaffold.ts';

interface Io {
  out(line: string): void;
  err(line: string): void;
}

const USAGE = `Usage: pnpm create @rexezuge/worker <dir> [options]
       create-worker <dir> [options]

Options:
  --features <list>   comma-separated: d1, web, background, backup-d1   (default: none)
  --name <name>       package name (default: the directory's name)
  --scope <@scope>    npm scope (default: @<name>)
  --author <text>     copyright holder for the LICENSE
  --no-doctor         skip the conformance check after scaffolding
  -h, --help
`;

/**
 * `create-worker <dir> --features d1,web,background,backup-d1`: flags only, no prompts. Exit 0 when the repo was
 * written and `rexezuge doctor` scored it 100%; 1 otherwise.
 */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        features: { type: 'string' },
        name: { type: 'string' },
        scope: { type: 'string' },
        author: { type: 'string' },
        'no-doctor': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
    if (values.help === true) {
      io.out(USAGE);
      return 0;
    }
    const [dir, ...extra] = positionals;
    if (dir === undefined || extra.length > 0) {
      io.err(USAGE);
      return 1;
    }
    const result = scaffold({
      dir,
      name: values.name ?? path.basename(path.resolve(dir)),
      features: parseFeatures(values.features),
      scope: values.scope,
      author: values.author,
    });
    io.out(`Created ${result.dir} (${result.files.length} files)`);
    if (values['no-doctor'] !== true) {
      const report = await doctorOf(result.dir);
      io.out(`rexezuge doctor: ${report.score}/100`);
      if (report.score < 100) {
        const failed = report.findings.filter((entry) => entry.status === 'fail');
        for (const finding of failed) io.err(`  ${finding.id}: ${finding.details.join('; ')}`);
        return 1;
      }
    }
    io.out(`Next: cd ${dir} && pnpm install && pnpm run checks`);
    return 0;
  } catch (error: unknown) {
    io.err(`create-worker: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}
