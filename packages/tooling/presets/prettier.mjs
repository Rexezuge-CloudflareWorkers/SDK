/**
 * The family's Prettier config: the identical `.prettierrc` every repo carried.
 * Use it from `package.json`: `"prettier": "@rexezuge/tooling/prettier"`.
 */

/**
@type {import('prettier').Config}
*/
const config = {
  printWidth: 140,
  singleQuote: true,
  semi: true,
  useTabs: false,
};

export default config;
