{
  "extends": "@rexezuge/tooling/tsconfig/base.json",
  "compilerOptions": { "lib": ["ES2022", "DOM"], "types": ["@cloudflare/workers-types"]{{#web}}, "jsx": "react-jsx"{{/web}} },
  "include": ["apps/api/src/env.d.ts", "test/**/*.ts"{{#web}}, "test/**/*.tsx"{{/web}}, "vitest.config.mts"]
}
