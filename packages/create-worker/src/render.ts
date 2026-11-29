/**
 * The template renderer: token replacement and feature blocks, nothing else.
 *
 * - `{{name}}`, `{{scope}}`, `{{Title}}`, `{{year}}`, `{{author}}` are replaced. Any other `{{token}}`
 *   is left exactly as written (the SPA's `{{email}}` i18next placeholder is not ours).
 * - `{{#feature}} ... {{/feature}}` keeps its body when the feature is on; `{{^feature}} ... {{/feature}}`
 *   when it is off. Tags alone on a line take the line with them; tags inline leave the surrounding text alone.
 */
export type FeatureName = 'd1' | 'web' | 'background' | 'backup';

export type FeatureFlags = Readonly<Record<FeatureName, boolean>>;

export interface TemplateVars {
  readonly name: string;
  readonly scope: string;
  readonly Title: string;
  readonly year: string;
  readonly author: string;
}

const LINE_BLOCK = /^[ \t]*\{\{([#^])(d1|web|background|backup)\}\}[ \t]*\n([\s\S]*?)^[ \t]*\{\{\/\2\}\}[ \t]*\n/gm;
const INLINE_BLOCK = /\{\{([#^])(d1|web|background|backup)\}\}([^\n]*?)\{\{\/\2\}\}/g;

export function render(template: string, vars: TemplateVars, flags: FeatureFlags): string {
  const resolve = (kind: string, feature: string, body: string): string => ((kind === '#') === flags[feature as FeatureName] ? body : '');
  let text = template;
  for (let previous = ''; previous !== text;) {
    previous = text;
    text = text
      .replaceAll(LINE_BLOCK, (_match, kind: string, feature: string, body: string) => resolve(kind, feature, body))
      .replaceAll(INLINE_BLOCK, (_match, kind: string, feature: string, body: string) => resolve(kind, feature, body));
  }
  return text.replaceAll(/\{\{(name|scope|Title|year|author)\}\}/g, (_match, key: keyof TemplateVars) => vars[key]);
}
