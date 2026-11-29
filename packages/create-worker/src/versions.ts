import { CLI_VERSION } from '@rexezuge/cli';

/**
 * The `catalog:` of a scaffolded repo. The `@rexezuge/*` entries follow this CLI (the packages release in lockstep);
 * the rest are the toolchain pins the family converged on.
 */
const KIT = CLI_VERSION; // exact, like `rexezuge sync`: the kit packages release in lockstep

export const CATALOG: Readonly<Record<string, string>> = {
  '@rexezuge/cli': KIT,
  '@rexezuge/contracts': KIT,
  '@rexezuge/d1': KIT,
  '@rexezuge/errors': KIT,
  '@rexezuge/http': KIT,
  '@rexezuge/identity': KIT,
  '@rexezuge/runtime': KIT,
  '@rexezuge/shared': KIT,
  '@rexezuge/testing': KIT,
  '@rexezuge/tooling': KIT,
  '@rexezuge/web': KIT,
  '@cloudflare/workers-types': '^5.20261129.1',
  '@tailwindcss/vite': '4.3.5',
  '@types/node': '26.6.4',
  '@types/react': '19.3.0',
  '@types/react-dom': '19.3.0',
  '@vitejs/plugin-react': '6.3.0',
  '@vitest/coverage-v8': '4.1.11',
  chanfana: '3.7.0',
  eslint: '10.11.0',
  'eslint-config-prettier': '10.1.8',
  'eslint-plugin-prettier': '5.5.6',
  'eslint-plugin-react-hooks': '7.1.1',
  'eslint-plugin-regexp': '3.3.1',
  'eslint-plugin-sonarjs': '4.2.2',
  'eslint-plugin-unicorn': '76.0.0',
  globals: '17.13.0',
  hono: '4.13.19',
  i18next: '^27.2.2',
  'jsonc-parser': '3.3.1',
  jsdom: '^31.0.1',
  'lucide-react': '1.77.0',
  prettier: '3.9.9',
  react: '19.3.1',
  'react-dom': '19.3.1',
  'react-i18next': '^17.1.13',
  tailwindcss: '4.3.5',
  typescript: '6.0.3',
  'typescript-eslint': '8.71.1',
  vite: '8.3.8',
  vitest: '4.1.11',
  wrangler: '4.161.0',
  zod: '^4.6.7',
};
