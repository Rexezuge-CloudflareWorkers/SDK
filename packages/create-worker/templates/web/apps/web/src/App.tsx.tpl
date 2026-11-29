import { Unauthorized, useCurrentUser } from '@rexezuge/web';
import type { UserProfile } from '{{scope}}/contracts';
import { apiClient } from './api';
import { t } from './i18n';

export function App() {
  const { user, loading, error, reload } = useCurrentUser<UserProfile>(apiClient);

  if (loading) return <p>{t('app.loading')}</p>;
  if (error !== null || user === null) {
    return (
      <Unauthorized
        title={t('unauthorized.title')}
        message={t('unauthorized.message')}
        actionLabel={t('unauthorized.action')}
        onAuthenticate={reload}
      />
    );
  }
  return (
    <main>
      <h1>{t('app.title')}</h1>
      <p>{t('app.signedInAs', { email: user.email })}</p>
    </main>
  );
}
