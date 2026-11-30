// The kit's own lint gate, wired like AWS-AccessBridge's `eslint.config.mjs`
// but through the converged factory this repo ships: the plugin stack and
// the rule reasons live in `@rexezuge/tooling`, so this file is only the
// scope and the boundaries that are specific to the kit's own layout.
//
// Canonical `projectDirs` do not apply here — the worker repos' layers
// (`backend-data`, `provider-clients`, …) do not exist in this tree — so
// only `packages/shared` is inherited from the canonical table and every
// other kit boundary is an `extraLayers` entry below. Each entry flows to
// both the static `no-restricted-imports` rule and the dynamic-`import()`
// `no-restricted-syntax` guard, same as in consumers.
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineRepoLintConfig } from '@rexezuge/tooling/eslint';

const SCOPE = '@rexezuge';
const at = (name) => `${SCOPE}/${name}`;
const ANY = `${SCOPE}/*`;

const HTTP_KIT_BANS = [at('d1'), at('identity'), at('http'), at('web'), at('tooling'), at('runtime'), at('i18n'), at('testing')];
const HTTP_KIT_MESSAGE = 'http may only import errors, shared and contracts';

const WEB_KIT_BANS = [at('d1'), at('identity'), at('http'), at('web'), at('tooling'), at('runtime'), at('i18n'), at('testing')];
const WEB_KIT_MESSAGE = 'web may only import errors, shared and contracts';

// The i18n runtime is reachable only through `@rexezuge/web/i18n` (src/i18n.ts):
// components take labels as props, so nothing else in the package may import it.
const I18N_RUNTIME = ['react-i18next', 'i18next'];

export default [
  ...defineRepoLintConfig({
    scope: SCOPE,
    // `hono`/`chanfana`, `jose` and hand-built error envelopes are the strict
    // side's: only the http package (and apps/api, none here) may hold them.
    httpDirs: ['packages/http'],
    projectDirs: ['packages/shared'],
    extraIgnores: ['packages/*/dist/**'],
    extraLayers: [
      {
        dir: 'packages/errors',
        ban: [ANY],
        message: 'errors must not import from other @rexezuge packages — it is a zero-dependency base layer',
      },
      {
        dir: 'packages/runtime',
        ban: [at('errors'), at('d1'), at('identity'), at('http'), at('web'), at('tooling'), at('contracts'), at('i18n'), at('testing')],
        message: 'runtime may only import shared (the log redaction core) — it is otherwise a zero-dependency base layer',
      },
      {
        dir: 'packages/i18n',
        ban: [ANY],
        message: 'i18n must not import from other @rexezuge packages — it is a zero-dependency base layer',
      },
      {
        dir: 'codemods',
        ban: [ANY],
        message: 'codemods must not import from @rexezuge packages — it ships mapping data, not kit code',
      },
      {
        dir: 'packages/d1',
        ban: [at('d1'), at('identity'), at('http'), at('web'), at('tooling'), at('runtime'), at('i18n'), at('testing')],
        message: 'd1 may only import errors and shared',
      },
      {
        dir: 'packages/identity',
        ban: [at('identity'), at('http'), at('web'), at('tooling'), at('runtime'), at('i18n'), at('testing')],
        message: 'identity may only import d1, errors and shared',
      },
      {
        dir: 'packages/http',
        ban: HTTP_KIT_BANS,
        message: HTTP_KIT_MESSAGE,
      },
      {
        dir: 'packages/contracts',
        ban: [
          at('contracts'),
          at('d1'),
          at('identity'),
          at('http'),
          at('web'),
          at('tooling'),
          at('runtime'),
          at('i18n'),
          at('testing'),
          'react',
          'react-dom',
        ],
        message: 'contracts is framework-free and may only import errors and shared (zod as types)',
      },
      {
        dir: 'packages/web',
        ban: WEB_KIT_BANS,
        message: WEB_KIT_MESSAGE,
      },
      {
        dir: 'packages/testing',
        ban: [at('d1'), at('identity'), at('web'), at('tooling'), at('i18n'), at('contracts'), at('testing')],
        message: 'testing may only import shared, runtime, http and errors, and is a dev-only leaf: nothing imports it but tooling',
      },
      {
        dir: 'packages/tooling',
        ban: [
          at('errors'),
          at('shared'),
          at('runtime'),
          at('i18n'),
          at('identity'),
          at('http'),
          at('web'),
          at('tooling'),
          at('cli'),
          at('create-worker'),
        ],
        message: 'tooling must stay dependency-free except d1 (backup encryption) and testing (the cloudflare:workers mock it re-exports)',
      },
      {
        dir: 'packages/cli',
        ban: [
          at('errors'),
          at('shared'),
          at('runtime'),
          at('i18n'),
          at('contracts'),
          at('d1'),
          at('http'),
          at('web'),
          at('testing'),
          at('create-worker'),
        ],
        message: 'cli is dev-only and may import only tooling (scripts, manifest) and identity (its migrations as data)',
      },
      {
        dir: 'packages/create-worker',
        ban: [
          at('errors'),
          at('shared'),
          at('runtime'),
          at('i18n'),
          at('contracts'),
          at('d1'),
          at('identity'),
          at('http'),
          at('web'),
          at('testing'),
        ],
        message: 'create-worker is dev-only and may import only cli and tooling',
      },
      {
        dir: 'packages/web',
        ban: I18N_RUNTIME,
        message:
          'web components take labels as props, never useTranslation — the i18n runtime lives only in src/i18n.ts (@rexezuge/web/i18n)',
      },
    ],
  }),

  // The kit implements the logger the strict `console` ban points consumers at
  // (`createLogger`), and `http`'s request context and Access verifier emit
  // through it before one is injectable. Waived for the two packages that sit
  // on the platform's console; every other kit package stays under the ban.
  {
    files: ['packages/runtime/src/**', 'packages/http/src/**'],
    rules: { 'no-restricted-globals': 'off' },
  },

  // `ServiceError.toJSON` is where the envelope the strict rule protects is
  // defined, and the codemod CLI is a command-line tool that prints its report:
  // it has no logger to inject and no worker to run in.
  {
    files: ['packages/errors/src/ServiceError.ts'],
    rules: { 'rexezuge/no-hand-built-envelope': 'off' },
  },
  {
    files: ['codemods/src/**'],
    rules: { 'no-restricted-globals': 'off' },
  },

  // Inside `http`, only the `/hono` subpath (`src/hono/**`) may import the
  // framework: the root barrel is structural-types-only, so a bare-`Request`
  // dispatcher can take it without `hono`/`chanfana` installed. A later
  // `no-restricted-imports` entry replaces an earlier one for the same file,
  // so the kit-layer bans are restated here rather than lost.
  {
    files: ['packages/http/src/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...HTTP_KIT_BANS.map((group) => ({ group: [group, `${group}/*`], message: HTTP_KIT_MESSAGE })),
            ...['hono', 'chanfana'].map((group) => ({
              group: [group, `${group}/*`],
              message: 'the @rexezuge/http root barrel is framework-free; hono and chanfana imports belong in src/hono (the /hono subpath)',
            })),
          ],
        },
      ],
    },
  },

  // `@rexezuge/web/i18n` is the one module allowed to import the i18n runtime
  // (an optional peer). Restating the web bans without it, for the same
  // replace-not-merge reason as the http block above.
  {
    files: ['packages/web/src/i18n.ts', 'packages/web/src/i18n.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...WEB_KIT_BANS.map((group) => ({ group: [group, `${group}/*`], message: WEB_KIT_MESSAGE })),
            ...['hono', 'chanfana'].map((group) => ({
              group: [group, `${group}/*`],
              message: 'hono and chanfana live in @rexezuge/http and nowhere else',
            })),
          ],
        },
      ],
    },
  },

  // The UI kit runs under jsdom (see its vitest setup) and in browsers, so
  // `window` and `document` are environment, not undefined globals.
  {
    files: ['packages/web/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },

  // Rules of hooks for the UI kit — appended here rather than in the factory
  // because the kit stays zero-dependency and the plugin belongs to the app
  // that has JSX, the same split AWS-AccessBridge uses for its SPA.
  {
    files: ['packages/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs['recommended-latest'].rules,
  },
];
