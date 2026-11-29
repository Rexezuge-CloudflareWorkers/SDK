{{#web}}
import react from '@vitejs/plugin-react';
{{/web}}
import { defineRepoVitestConfig } from '@rexezuge/tooling/vitest-repo';

export default defineRepoVitestConfig({
  scope: '{{scope}}',
  root: new URL('.', import.meta.url).href,
  packages: ['contracts', 'domain'{{#background}}, 'background'{{/background}}],
{{#web}}
  web: { plugins: [react()] },
  coverageExclude: ['apps/web/src/main.tsx'],
{{/web}}
});
