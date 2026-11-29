/**
 * Where backups land, and which listed objects the retention prune may delete.
 *
 * Provenance: the `s3-prune.ts` and `webdav-target.ts` that Mail-Meow, Edge-Sonic and AWS-AccessBridge each carry,
 * converged with the repo-specific prefix lifted into a parameter (the manifest's `name`). Pure, so the safety rules
 * are asserted without a bucket or a WebDAV host.
 */

/**
 * Every backup of one repo lives under `<name>/production`, so a prune can never touch an unrelated object.
 */
export function backupPrefix(name: string): string {
  return `${name}/production`;
}

export interface BackupListingEntry {
  /**
  `YYYY-MM-DD` as reported by `aws s3 ls`.
  */
  fileDate: string;
  fileName: string;
}

/**
 * True only for files this workflow produced. The prune is the one destructive operation in the backup, so it refuses
 * anything that is not a backup artifact. `.gz` is kept so objects written before the switch to xz still age out.
 */
export function isBackupArtifact(fileName: string): boolean {
  return (
    fileName.endsWith('.sql.xz') || fileName.endsWith('.sql.xz.enc') || fileName.endsWith('.sql.gz') || fileName.endsWith('.sql.gz.enc')
  );
}

/**
 * Parse one `aws s3 ls` row: `<date> <time> <size> <key>`.
 */
export function parseS3ListRow(line: string): BackupListingEntry | undefined {
  const fields = line.trim().split(/\s+/);
  return fields.length < 4 ? undefined : { fileDate: fields[0], fileName: fields.slice(3).join(' ') };
}

/**
 * Decide whether a listed object should be pruned. Dates are `YYYY-MM-DD`, so lexicographic and chronological order agree.
 */
export function shouldDeleteBackup(entry: BackupListingEntry, cutoffDate: string): boolean {
  return isBackupArtifact(entry.fileName) && entry.fileDate < cutoffDate;
}

/**
 * The rclone remote name the WebDAV upload configures from the environment.
 */
export const WEBDAV_REMOTE = 'webdav';

/**
 * Where backups land on the remote, e.g. `webdav:my-app/production`. An empty base path falls back to `name`.
 */
export function webdavTargetDir(basePath: string, name: string): string {
  return `${WEBDAV_REMOTE}:${basePath || name}/production`;
}
