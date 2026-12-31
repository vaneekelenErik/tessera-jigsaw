export type SupportedLocale = 'en' | 'nl';

export type TranslationParams = Record<string, string | number>;

declare global {
  interface Window {
    __TESSERA_INITIAL_LOCALE__?: SupportedLocale;
    __TESSERA_IP_COUNTRY__?: string | null;
  }
}
