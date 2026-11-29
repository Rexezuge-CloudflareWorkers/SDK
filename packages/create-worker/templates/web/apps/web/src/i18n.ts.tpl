import { createSpaI18n } from '@rexezuge/web/i18n';
import en from './locales/en/translation.json';

export const spaI18n = createSpaI18n({
  supported: ['en'],
  fallback: 'en',
  resources: { en },
  storageKey: '{{name}}-lng',
});
export const { t } = spaI18n;
