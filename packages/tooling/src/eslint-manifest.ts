import type { FamilyManifest, ManifestLayer } from './manifest.ts';
import type { LayerBan } from './eslint-boundaries.ts';

/**
 * Turn a manifest's `layers` into the {@link LayerBan} rows the boundary rules
 * consume, so the manifest replaces the kit's canonical (consumer-shaped) table
 * rather than adding a second mechanism.
 *
 * A layer's package is `<scope>/<basename of dir>` unless `package` says
 * otherwise. Every layer it does not list in `mayImport` or `typeOnly` is banned;
 * `mayImport: []` bans the whole scope, so an isolated layer (the SPA) also
 * refuses packages the manifest never declared. `typeOnly` layers become a second
 * row with `allowTypeImports`, because the two carry different messages.
 */
export function manifestLayerBans(manifest: FamilyManifest): LayerBan[] {
  const layers = manifest.layers ?? [];
  const scope = manifest.scope;
  const pkg = (layer: ManifestLayer): string => `${scope}/${layer.package ?? layer.dir.split('/').at(-1) ?? layer.dir}`;
  const byName = new Map(layers.map((layer) => [layer.name, layer]));
  const bans: LayerBan[] = [];
  for (const layer of layers) {
    const allowed = new Set([layer.name, ...layer.mayImport, ...(layer.typeOnly ?? [])]);
    if (layer.mayImport.length === 0 && (layer.typeOnly ?? []).length === 0) {
      bans.push({
        dir: layer.dir,
        ban: [`${scope}/*`],
        message: `${layer.name} may not import any ${scope} package (.rexezuge.jsonc layers: mayImport is empty)`,
      });
    } else {
      const banned = layers.filter((other) => !allowed.has(other.name)).map(pkg);
      if (banned.length > 0) {
        bans.push({
          dir: layer.dir,
          ban: banned,
          message: `${layer.name} may only import ${layer.mayImport.join(', ') || 'nothing'} (.rexezuge.jsonc layers)`,
        });
      }
    }
    const typeOnly = (layer.typeOnly ?? []).flatMap((name) => byName.get(name) ?? []).map(pkg);
    if (typeOnly.length > 0) {
      bans.push({
        dir: layer.dir,
        ban: typeOnly,
        allowTypeImports: true,
        message: `${layer.name} may import ${(layer.typeOnly ?? []).join(', ')} as types only (.rexezuge.jsonc layers)`,
      });
    }
    if (layer.forbid && layer.forbid.length > 0) {
      bans.push({ dir: layer.dir, ban: layer.forbid, message: layer.forbidMessage ?? `${layer.name} may not import this package` });
    }
  }
  return bans;
}

/**
Directories declared `http: true`, plus `apps/api` which is the http layer by definition.
*/
export function manifestHttpDirs(manifest: FamilyManifest | null): string[] {
  return (manifest?.layers ?? []).filter((layer) => layer.http === true).map((layer) => layer.dir);
}

/**
 * Browser directories: layers declared `browser: true`, or `apps/web` when the
 * manifest declares the web feature. Without a manifest, `apps/web` (the
 * long-standing default).
 */
export function manifestBrowserDirs(manifest: FamilyManifest | null): string[] {
  if (manifest === null) return ['apps/web'];
  const declared = (manifest.layers ?? []).filter((layer) => layer.browser === true).map((layer) => layer.dir);
  return manifest.features?.web ? [...new Set(['apps/web', ...declared])] : declared;
}
