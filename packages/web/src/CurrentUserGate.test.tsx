// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { createInstance } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { ServiceError } from '@rexezuge/errors';
import { CurrentUserGate } from './CurrentUserGate.tsx';
import type { CurrentUserGateLabels, CurrentUserGateState } from './CurrentUserGate.tsx';
import { CURRENT_USER_GATE_STRINGS, currentUserGateLabels, LocalizedCurrentUserGate } from './i18n.ts';

afterEach(cleanup);

interface Me {
  email: string;
}

const labels: CurrentUserGateLabels = {
  loading: 'Loading label',
  unauthorizedTitle: 'Access Required',
  unauthorizedMessage: 'Authenticate please.',
  unauthorizedAction: 'Sign In Now',
  errorTitle: 'Unable To Load',
  errorMessage: 'Try again.',
  retry: 'Retry Now',
};

function state(overrides: Partial<CurrentUserGateState<Me>> = {}): CurrentUserGateState<Me> {
  return { user: null, loading: false, error: null, reload: vi.fn(), ...overrides };
}

class TestError extends ServiceError {}

function failure(status: number): ServiceError {
  return new TestError(status, 'Err', 'boom');
}

describe('CurrentUserGate', () => {
  it('shows the loading state while the request is in flight', () => {
    render(
      <CurrentUserGate state={state({ loading: true })} labels={labels}>
        <p>app</p>
      </CurrentUserGate>,
    );
    expect(screen.getByRole('status', { name: 'Loading label' })).toBeInTheDocument();
    expect(screen.queryByText('app')).not.toBeInTheDocument();
  });

  it.each([401, 403])('shows the sign-in screen for a %i', (status) => {
    render(
      <CurrentUserGate state={state({ error: failure(status) })} labels={labels}>
        <p>app</p>
      </CurrentUserGate>,
    );
    expect(screen.getByRole('heading', { name: 'Access Required' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign In Now' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry Now' })).not.toBeInTheDocument();
  });

  it.each([500, 503, 429, 404])('shows a retry, never the sign-in screen, for a %i', (status) => {
    render(
      <CurrentUserGate state={state({ error: failure(status) })} labels={labels}>
        <p>app</p>
      </CurrentUserGate>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Unable To Load');
    expect(screen.queryByRole('button', { name: 'Sign In Now' })).not.toBeInTheDocument();
    expect(screen.queryByText('app')).not.toBeInTheDocument();
  });

  it('retry calls reload', () => {
    const reload = vi.fn();
    render(
      <CurrentUserGate state={state({ error: failure(503), reload })} labels={labels}>
        <p>app</p>
      </CurrentUserGate>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry Now' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('renders the children once there is a user, as nodes or as a function of the user', () => {
    const signedIn = state({ user: { email: 'a@example.test' } });
    const { rerender } = render(
      <CurrentUserGate state={signedIn} labels={labels}>
        <p>app</p>
      </CurrentUserGate>,
    );
    expect(screen.getByText('app')).toBeInTheDocument();
    rerender(
      <CurrentUserGate state={signedIn} labels={labels}>
        {(user: Me) => <p>hello {user.email}</p>}
      </CurrentUserGate>,
    );
    expect(screen.getByText('hello a@example.test')).toBeInTheDocument();
  });

  it('keeps the loading state while a reload is in flight after an error', () => {
    render(
      <CurrentUserGate state={state({ loading: true, error: failure(503) })} labels={labels}>
        <p>app</p>
      </CurrentUserGate>,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('lets the app replace each state, and the sign-in action', () => {
    const onAuthenticate = vi.fn();
    const { rerender } = render(
      <CurrentUserGate state={state({ loading: true })} labels={labels} renderLoading={() => <i>custom loading</i>}>
        <p>app</p>
      </CurrentUserGate>,
    );
    expect(screen.getByText('custom loading')).toBeInTheDocument();
    rerender(
      <CurrentUserGate state={state({ error: failure(401) })} labels={labels} renderUnauthorized={(e) => <i>custom {e.status}</i>}>
        <p>app</p>
      </CurrentUserGate>,
    );
    expect(screen.getByText('custom 401')).toBeInTheDocument();
    const reload = vi.fn();
    rerender(
      <CurrentUserGate
        state={state({ error: failure(500), reload })}
        labels={labels}
        renderError={({ error, retry }) => <button onClick={retry}>again {error.status}</button>}
      >
        <p>app</p>
      </CurrentUserGate>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'again 500' }));
    expect(reload).toHaveBeenCalledTimes(1);
    rerender(
      <CurrentUserGate state={state({ error: failure(401) })} labels={labels} onAuthenticate={onAuthenticate}>
        <p>app</p>
      </CurrentUserGate>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sign In Now' }));
    expect(onAuthenticate).toHaveBeenCalledTimes(1);
  });
});

describe('kit-owned gate strings', () => {
  const LOCALES = ['de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'zh-CN', 'zh-TW'];

  it('cover every locale the kit supports, with every label filled', () => {
    expect(Object.keys(CURRENT_USER_GATE_STRINGS).sort()).toEqual([...LOCALES].sort());
    const keys = Object.keys(CURRENT_USER_GATE_STRINGS.en).sort();
    for (const locale of LOCALES) {
      const entry = CURRENT_USER_GATE_STRINGS[locale as keyof typeof CURRENT_USER_GATE_STRINGS];
      expect(Object.keys(entry).sort()).toEqual(keys);
      for (const value of Object.values(entry)) expect(value.trim()).not.toBe('');
    }
  });

  it('resolves a tag onto a shipped locale, falling back to English', () => {
    expect(currentUserGateLabels('de-AT')).toBe(CURRENT_USER_GATE_STRINGS.de);
    expect(currentUserGateLabels('zh-Hant-HK')).toBe(CURRENT_USER_GATE_STRINGS['zh-TW']);
    expect(currentUserGateLabels('sv')).toBe(CURRENT_USER_GATE_STRINGS.en);
    expect(currentUserGateLabels(null)).toBe(CURRENT_USER_GATE_STRINGS.en);
  });

  it('LocalizedCurrentUserGate follows the i18next language with no app keys, and lets labels be overridden', async () => {
    const instance = createInstance();
    await instance.use(initReactI18next).init({ lng: 'fr', resources: {}, fallbackLng: 'en' });
    const { rerender } = render(
      <I18nextProvider i18n={instance}>
        <LocalizedCurrentUserGate state={state({ error: failure(503) })}>
          <p>app</p>
        </LocalizedCurrentUserGate>
      </I18nextProvider>,
    );
    expect(screen.getByRole('button', { name: CURRENT_USER_GATE_STRINGS.fr.retry })).toBeInTheDocument();
    rerender(
      <I18nextProvider i18n={instance}>
        <LocalizedCurrentUserGate state={state({ error: failure(503) })} labels={{ retry: 'Réessayer Maintenant' }}>
          <p>app</p>
        </LocalizedCurrentUserGate>
      </I18nextProvider>,
    );
    expect(screen.getByRole('button', { name: 'Réessayer Maintenant' })).toBeInTheDocument();
  });
});
