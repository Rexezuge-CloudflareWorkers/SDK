import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from '../../apps/web/src/App';

describe('App', () => {
  it('renders the loading state until the account resolves', () => {
    expect(renderToString(<App />)).toContain('Loading');
  });
});
