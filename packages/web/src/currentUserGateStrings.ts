import type { CurrentUserGateLabels } from './CurrentUserGate.tsx';
import { resolveLanguageTag } from './language.ts';

/**
 * The kit's own strings for `CurrentUserGate`, in every locale the kit supports (the twelve of `@rexezuge/i18n`), so
 * an app adds no locale keys for the session gate. Exported from `@rexezuge/web/i18n`. Titles and actions are Title
 * Case, messages are sentences (family UI-copy rule).
 */
type GateLocale = 'de' | 'en' | 'es' | 'fr' | 'it' | 'ja' | 'ko' | 'nl' | 'pl' | 'pt' | 'zh-CN' | 'zh-TW';

const CURRENT_USER_GATE_STRINGS: Readonly<Record<GateLocale, Readonly<CurrentUserGateLabels>>> = {
  en: {
    loading: 'Loading…',
    unauthorizedTitle: 'Access Required',
    unauthorizedMessage: 'You must authenticate to access this application.',
    unauthorizedAction: 'Authenticate With Cloudflare Zero Trust',
    errorTitle: 'Unable To Load Your Account',
    errorMessage: 'We could not check your session. Please try again.',
    retry: 'Retry',
  },
  de: {
    loading: 'Wird geladen…',
    unauthorizedTitle: 'Zugriff Erforderlich',
    unauthorizedMessage: 'Sie müssen sich authentifizieren, um auf diese Anwendung zuzugreifen.',
    unauthorizedAction: 'Mit Cloudflare Zero Trust Authentifizieren',
    errorTitle: 'Konto Konnte Nicht Geladen Werden',
    errorMessage: 'Wir konnten Ihre Sitzung nicht prüfen. Bitte versuchen Sie es erneut.',
    retry: 'Erneut Versuchen',
  },
  es: {
    loading: 'Cargando…',
    unauthorizedTitle: 'Acceso Requerido',
    unauthorizedMessage: 'Debe autenticarse para acceder a esta aplicación.',
    unauthorizedAction: 'Autenticarse Con Cloudflare Zero Trust',
    errorTitle: 'No Se Pudo Cargar Su Cuenta',
    errorMessage: 'No pudimos comprobar su sesión. Inténtelo de nuevo.',
    retry: 'Reintentar',
  },
  fr: {
    loading: 'Chargement…',
    unauthorizedTitle: 'Accès Requis',
    unauthorizedMessage: 'Vous devez vous authentifier pour accéder à cette application.',
    unauthorizedAction: "S'authentifier Avec Cloudflare Zero Trust",
    errorTitle: 'Impossible De Charger Votre Compte',
    errorMessage: "Nous n'avons pas pu vérifier votre session. Veuillez réessayer.",
    retry: 'Réessayer',
  },
  it: {
    loading: 'Caricamento…',
    unauthorizedTitle: 'Accesso Richiesto',
    unauthorizedMessage: 'Devi autenticarti per accedere a questa applicazione.',
    unauthorizedAction: 'Autenticati Con Cloudflare Zero Trust',
    errorTitle: 'Impossibile Caricare Il Tuo Account',
    errorMessage: 'Non è stato possibile verificare la sessione. Riprova.',
    retry: 'Riprova',
  },
  ja: {
    loading: '読み込み中…',
    unauthorizedTitle: 'アクセス認証が必要です',
    unauthorizedMessage: 'このアプリケーションにアクセスするには認証が必要です。',
    unauthorizedAction: 'Cloudflare Zero Trust で認証',
    errorTitle: 'アカウントを読み込めません',
    errorMessage: 'セッションを確認できませんでした。もう一度お試しください。',
    retry: '再試行',
  },
  ko: {
    loading: '불러오는 중…',
    unauthorizedTitle: '접근 권한 필요',
    unauthorizedMessage: '이 애플리케이션에 접근하려면 인증해야 합니다.',
    unauthorizedAction: 'Cloudflare Zero Trust로 인증',
    errorTitle: '계정을 불러올 수 없습니다',
    errorMessage: '세션을 확인할 수 없습니다. 다시 시도해 주세요.',
    retry: '다시 시도',
  },
  nl: {
    loading: 'Laden…',
    unauthorizedTitle: 'Toegang Vereist',
    unauthorizedMessage: 'U moet zich authenticeren om toegang te krijgen tot deze applicatie.',
    unauthorizedAction: 'Authenticeren Met Cloudflare Zero Trust',
    errorTitle: 'Account Kan Niet Worden Geladen',
    errorMessage: 'We konden uw sessie niet controleren. Probeer het opnieuw.',
    retry: 'Opnieuw Proberen',
  },
  pl: {
    loading: 'Ładowanie…',
    unauthorizedTitle: 'Wymagany Dostęp',
    unauthorizedMessage: 'Aby uzyskać dostęp do tej aplikacji, musisz się uwierzytelnić.',
    unauthorizedAction: 'Uwierzytelnij Przez Cloudflare Zero Trust',
    errorTitle: 'Nie Można Załadować Konta',
    errorMessage: 'Nie udało się sprawdzić sesji. Spróbuj ponownie.',
    retry: 'Spróbuj Ponownie',
  },
  pt: {
    loading: 'A carregar…',
    unauthorizedTitle: 'Acesso Necessário',
    unauthorizedMessage: 'Tem de se autenticar para aceder a esta aplicação.',
    unauthorizedAction: 'Autenticar Com Cloudflare Zero Trust',
    errorTitle: 'Não Foi Possível Carregar A Sua Conta',
    errorMessage: 'Não foi possível verificar a sua sessão. Tente novamente.',
    retry: 'Tentar Novamente',
  },
  'zh-CN': {
    loading: '加载中…',
    unauthorizedTitle: '需要访问权限',
    unauthorizedMessage: '您必须先通过身份验证才能访问此应用程序。',
    unauthorizedAction: '使用 Cloudflare Zero Trust 验证身份',
    errorTitle: '无法加载您的账户',
    errorMessage: '我们无法检查您的会话，请重试。',
    retry: '重试',
  },
  'zh-TW': {
    loading: '載入中…',
    unauthorizedTitle: '需要存取權限',
    unauthorizedMessage: '您必須先通過身分驗證才能存取此應用程式。',
    unauthorizedAction: '使用 Cloudflare Zero Trust 驗證身分',
    errorTitle: '無法載入您的帳戶',
    errorMessage: '我們無法檢查您的工作階段，請重試。',
    retry: '重試',
  },
};

const GATE_LOCALES = Object.keys(CURRENT_USER_GATE_STRINGS) as GateLocale[];

/**
 * The gate's labels for a language tag: `de-AT` resolves to `de`, `zh-Hant-HK` to `zh-TW`, anything the kit does not
 * ship (or nothing) to English. The same resolver `createSpaI18n` and `useSpaLanguage` use.
 */
function currentUserGateLabels(tag?: string | null): Readonly<CurrentUserGateLabels> {
  return CURRENT_USER_GATE_STRINGS[resolveLanguageTag(tag, GATE_LOCALES, 'en') as GateLocale];
}

export { CURRENT_USER_GATE_STRINGS, currentUserGateLabels };
export type { GateLocale };
