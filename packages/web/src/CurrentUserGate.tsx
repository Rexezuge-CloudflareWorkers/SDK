import type { ReactNode } from 'react';
import type { ServiceError } from '@rexezuge/errors';
import { Button } from './Button.tsx';
import { LoadingSpinner } from './PageState.tsx';
import { Unauthorized } from './Unauthorized.tsx';
import type { UseCurrentUserResult } from './useCurrentUser.ts';

/**
 * The shell's session gate over `useCurrentUser`.
 *
 * ## Provenance
 *
 * Mail-Otter's `SessionGate` and the hand-rolled variants in Mail-Meow and four other SPAs. The bug it ends: a shell
 * that rendered the sign-in screen for **any** `/user/me` failure, so a 503 or a dropped connection sent a signed-in
 * operator to Cloudflare Access for nothing. One decision table, owned here:
 *
 * | state                  | renders                                           |
 * | ---------------------- | ------------------------------------------------- |
 * | loading                | the loading state                                 |
 * | error 401 or 403       | the sign-in screen (`Unauthorized`), and only then |
 * | any other error        | a retry screen whose button calls `reload`        |
 * | a user                 | `children`                                        |
 *
 * Closed: that table. No prop makes a non-401/403 error render the sign-in screen, and 401/403 is never a retry.
 * Open: the labels (required; `@rexezuge/web/i18n` ships the kit's own in every supported locale, so an app adds no
 * locale keys) and the three render slots.
 */

/**
Every string the gate shows. Required, because components take labels as props (glyph in, string out).
*/
interface CurrentUserGateLabels {
  /**
  Announced by the loading spinner.
  */
  loading: string;
  unauthorizedTitle: string;
  unauthorizedMessage: string;
  unauthorizedAction: string;
  errorTitle: string;
  errorMessage: string;
  retry: string;
}

/**
The state slice the gate reads: `useCurrentUser`'s result.
*/
type CurrentUserGateState<TUser> = Pick<UseCurrentUserResult<TUser>, 'user' | 'loading' | 'error' | 'reload'>;

interface CurrentUserGateProps<TUser> {
  /**
  `useCurrentUser(client)`'s result, as returned.
  */
  state: CurrentUserGateState<TUser>;
  labels: CurrentUserGateLabels;
  /**
  What to render once signed in. A function receives the user.
  */
  children: ReactNode | ((user: TUser) => ReactNode);
  /**
  Replace the loading state.
  */
  renderLoading?: () => ReactNode;
  /**
  Replace the sign-in screen. Rendered for 401/403 only.
  */
  renderUnauthorized?: (error: ServiceError) => ReactNode;
  /**
  Replace the retry screen. `retry` calls `reload`. Rendered for every other error.
  */
  renderError?: (context: { error: ServiceError; retry: () => void }) => ReactNode;
  /**
  What the default sign-in button does. Defaults to `Unauthorized`'s (the Zero Trust path).
  */
  onAuthenticate?: () => void;
}

/**
Whether a failure of `/user/me` means "not signed in": 401 and 403, nothing else.
*/
function isUnauthorizedError(error: ServiceError | null): boolean {
  return error !== null && (error.status === 401 || error.status === 403);
}

function CurrentUserGate<TUser>({
  state,
  labels,
  children,
  renderLoading,
  renderUnauthorized,
  renderError,
  onAuthenticate,
}: Readonly<CurrentUserGateProps<TUser>>) {
  const { user, loading, error, reload } = state;

  if (loading || (error === null && user === null)) {
    return <>{renderLoading ? renderLoading() : <LoadingSpinner label={labels.loading} />}</>;
  }

  if (error !== null) {
    if (isUnauthorizedError(error)) {
      return (
        <>
          {renderUnauthorized ? (
            renderUnauthorized(error)
          ) : (
            <Unauthorized
              title={labels.unauthorizedTitle}
              message={labels.unauthorizedMessage}
              actionLabel={labels.unauthorizedAction}
              {...(onAuthenticate !== undefined && { onAuthenticate })}
            />
          )}
        </>
      );
    }
    return (
      <>
        {renderError ? (
          renderError({ error, retry: reload })
        ) : (
          <div role="alert" className="flex flex-col items-center justify-center gap-4 p-6 py-16 text-center">
            <h1 className="text-lg font-medium text-[var(--color-text-primary)]">{labels.errorTitle}</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">{labels.errorMessage}</p>
            <Button onClick={reload}>{labels.retry}</Button>
          </div>
        )}
      </>
    );
  }

  return <>{typeof children === 'function' ? children(user as TUser) : children}</>;
}

export { CurrentUserGate, isUnauthorizedError };
export type { CurrentUserGateLabels, CurrentUserGateProps, CurrentUserGateState };
