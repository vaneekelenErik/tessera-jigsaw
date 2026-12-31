import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { en, type TranslationKey } from './en';
import { nl } from './nl';
import type { SupportedLocale, TranslationParams } from './types';

export type { SupportedLocale, TranslationKey, TranslationParams };

const LOCALE_STORAGE_KEY = 'tessera_locale_v1';

const DICTIONARIES: Record<SupportedLocale, Record<TranslationKey, string>> = {
  en,
  nl,
};

// Dutch names for OKLab auto-sorted color trays (from src/engine/oklab.ts)
const NL_COLOR_BASE_NAMES: Record<string, string> = {
  'Warm Ivory': 'Warm ivoor',
  'Cloud White': 'Wolkenwit',
  'Oatmeal Sand': 'Zandbeige',
  'Mist Silver': 'Nevelgrijs',
  'Warm Taupe': 'Warm taupe',
  'Cool Pewter': 'Koel tin',
  'Umber Stone': 'Steenbruin',
  'Slate Gray': 'Leigrijs',
  Espresso: 'Espresso',
  'Deep Slate': 'Diep leisteen',
  'Charcoal Ink': 'Houtskool',
  'Soft Rose': 'Zachtroze',
  'Pale Crimson': 'Licht karmozijn',
  'Warm Crimson': 'Warm karmozijn',
  'Rich Crimson': 'Dieprood',
  'Deep Crimson': 'Donker karmozijn',
  'Peach Apricot': 'Perzik',
  Terracotta: 'Terracotta',
  'Rust Umber': 'Roestbruin',
  'Sunlit Gold': 'Zonnegoud',
  'Golden Ochre': 'Goudoker',
  'Warm Bronze': 'Warm brons',
  'Soft Olive': 'Zacht olijf',
  'Moss Green': 'Mosgroen',
  'Sage Leaf': 'Saliegroen',
  'Forest Green': 'Bosgroen',
  'Deep Pine': 'Dennengroen',
  Seafoam: 'Zeegroen',
  'Lagoon Teal': 'Lagunegroen',
  'Deep Teal': 'Diep petrol',
  'Sky Blue': 'Hemelsblauw',
  Cerulean: 'Azuurblauw',
  'Navy Blue': 'Marineblauw',
  Periwinkle: 'Lavendelblauw',
  'Indigo Slate': 'Indigogrijs',
  'Midnight Blue': 'Nachtblauw',
  'Blush Mauve': 'Oudroze',
  'Plum Berry': 'Pruimpaars',
  // Stripped core names used when disambiguating multiple shades of the same family
  Ivory: 'ivoor',
  'Cloud White Core': 'wit',
  Sand: 'zand',
  Silver: 'zilver',
  Taupe: 'taupe',
  Pewter: 'tin',
  Stone: 'steen',
  Gray: 'grijs',
  Slate: 'leisteen',
  Rose: 'roze',
  Crimson: 'karmozijn',
  Apricot: 'perzik',
  Umber: 'roestbruin',
  Gold: 'goud',
  Ochre: 'oker',
  Bronze: 'brons',
  Olive: 'olijf',
  Green: 'groen',
  Leaf: 'salie',
  Pine: 'dennengroen',
  Teal: 'petrol',
  Blue: 'blauw',
  Mauve: 'oudroze',
  Berry: 'pruim',
};

const NL_TONE_PREFIXES: Record<string, string> = {
  Pale: 'Bleek',
  Light: 'Licht',
  Mid: 'Midden',
  Deep: 'Diep',
  Dark: 'Donker',
};

function isSupportedLocale(val: unknown): val is SupportedLocale {
  return val === 'en' || val === 'nl';
}

function readSavedLocale(): SupportedLocale | null {
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isSupportedLocale(saved) ? saved : null;
  } catch {
    return null;
  }
}

function readQueryLocale(): SupportedLocale | null {
  if (typeof window === 'undefined') return null;
  try {
    const param = new URLSearchParams(window.location.search).get('lang')?.trim().toLowerCase();
    return isSupportedLocale(param) ? param : null;
  } catch {
    return null;
  }
}

function detectInitialClientLocale(): { locale: SupportedLocale; isManualOverride: boolean } {
  if (typeof window === 'undefined') {
    return { locale: 'en', isManualOverride: false };
  }

  // 1. Explicit URL query override (?lang=nl or ?lang=en)
  const queryLoc = readQueryLocale();
  if (queryLoc) {
    return { locale: queryLoc, isManualOverride: false };
  }

  // 2. Explicit user choice persisted in Profile / Settings
  const savedLoc = readSavedLocale();
  if (savedLoc) {
    return { locale: savedLoc, isManualOverride: true };
  }

  // 3. Server IP-based initial locale injected into index.html
  if (isSupportedLocale(window.__TESSERA_INITIAL_LOCALE__)) {
    return { locale: window.__TESSERA_INITIAL_LOCALE__, isManualOverride: false };
  }

  // 4. Browser language fallback (e.g. local Vite dev server before /api/locale resolves)
  const navLang = (navigator.language || '').toLowerCase();
  if (navLang === 'nl' || navLang.startsWith('nl-')) {
    return { locale: 'nl', isManualOverride: false };
  }

  return { locale: 'en', isManualOverride: false };
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const val = params[key];
    return val === undefined ? `{${key}}` : String(val);
  });
}

function translateDutchColorLabel(label: string): string {
  const direct = NL_COLOR_BASE_NAMES[label];
  if (direct) return direct;

  // Handle disambiguated shades like "Light Sky Blue", "Deep Forest Green", "Tone 2 Crimson"
  const toneMatch = /^(Tone\s+(\d+)|Pale|Light|Mid|Deep|Dark)\s+(.+)$/.exec(label);
  if (toneMatch) {
    const [, rawPrefix, toneNum, rest] = toneMatch;
    const translatedRest =
      NL_COLOR_BASE_NAMES[rest] ??
      NL_COLOR_BASE_NAMES[rest.split(' ').slice(-1)[0]] ??
      null;
    if (translatedRest) {
      const prefix = toneNum ? `Tint ${toneNum}` : NL_TONE_PREFIXES[rawPrefix] ?? rawPrefix;
      return `${prefix} ${translatedRest.toLowerCase()}`;
    }
  }
  return label;
}

interface I18nContextValue {
  locale: SupportedLocale;
  isManualLocale: boolean;
  setLocale: (next: SupportedLocale) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  localizeTrayLabel: (label: string, trayType?: string) => string;
  localizeWorkerMessage: (message: string) => string;
  localizeError: (err: unknown, fallbackKey: TranslationKey) => string;
  formatRelativeTime: (epochMs: number) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(() => detectInitialClientLocale(), []);
  const [locale, setLocaleState] = useState<SupportedLocale>(initial.locale);
  const [isManualLocale, setIsManualLocale] = useState<boolean>(initial.isManualOverride);

  // If no saved override and no server-injected locale (e.g. cached SW shell or Vite dev),
  // query /api/locale once to resolve IP-based initial language gracefully.
  useEffect(() => {
    if (isManualLocale || readQueryLocale() || isSupportedLocale(window.__TESSERA_INITIAL_LOCALE__)) {
      return;
    }
    let cancelled = false;
    void fetch('/api/locale', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { locale?: unknown } | null) => {
        if (cancelled || !data) return;
        if (isSupportedLocale(data.locale)) {
          setLocaleState(data.locale);
        }
      })
      .catch(() => {
        // Ignore offline / dev server missing endpoint
      });
    return () => {
      cancelled = true;
    };
  }, [isManualLocale]);

  const setLocale = useCallback((next: SupportedLocale) => {
    setLocaleState(next);
    setIsManualLocale(true);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota / private browsing errors
    }
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams): string => {
      const dict = DICTIONARIES[locale] ?? en;
      const template = dict[key] ?? en[key] ?? key;
      return interpolate(template, params);
    },
    [locale]
  );

  const localizeTrayLabel = useCallback(
    (label: string, trayType?: string): string => {
      if (trayType === 'corners' || label === 'Corners') return t('tray.system.corners');
      if (trayType === 'edges' || label === 'Edges') return t('tray.system.edges');
      if (trayType === 'unsorted' || label === 'Unsorted') return t('tray.system.unsorted');
      if (label === 'Mixed / Detail') return t('tray.system.mixedDetail');
      if (locale === 'nl' && (!trayType || trayType === 'color')) {
        return translateDutchColorLabel(label);
      }
      return label;
    },
    [locale, t]
  );

  const localizeWorkerMessage = useCallback(
    (message: string): string => {
      if (locale === 'en') return message;

      const genMatch = /^Generating\s+(\d+)\s+unique jigsaw edges/.exec(message);
      if (genMatch) return t('worker.generatingEdges', { total: genMatch[1] });

      const cutMatch = /^Cutting piece\s+(\d+)\s+of\s+(\d+)/.exec(message);
      if (cutMatch) {
        return t('worker.cuttingPiece', { current: cutMatch[1], total: cutMatch[2] });
      }

      if (message.startsWith('Preparing high-resolution board')) return t('worker.preparingBoard');
      if (message.startsWith('Sorting pieces by color')) return t('worker.sortingColor');
      if (message === 'Ready to play!') return t('worker.ready');

      return message;
    },
    [locale, t]
  );

  const localizeError = useCallback(
    (err: unknown, fallbackKey: TranslationKey): string => {
      const raw =
        typeof err === 'string'
          ? err.trim()
          : err instanceof Error
            ? err.message.trim()
            : '';

      if (!raw || raw.startsWith('{')) {
        return t(fallbackKey);
      }

      if (raw.startsWith('Incorrect passcode')) return t('err.incorrectPasscode');
      if (raw.startsWith('Unsupported format.')) return t('err.unsupportedFormat');
      if (raw.startsWith('This image is over 60 MB.')) return t('err.imageTooLarge60mb');
      if (raw.startsWith('Could not decode this image')) return t('err.imageDecode');
      if (raw.startsWith('Failed to encode')) return t('err.imageEncode');
      if (raw.startsWith('Sign-in could not be completed')) return t('err.authFailed');
      if (raw.startsWith('Google Sign-In cannot complete inside an embedded preview')) {
        return t('err.authEmbedded');
      }
      if (raw.startsWith('Sign-in popup was closed')) return t('err.authPopupClosed');
      if (raw.startsWith('Your browser blocked the Google Sign-In popup')) {
        return t('err.authPopupBlocked');
      }
      if (raw.startsWith('This domain is still activating for Google Sign-In')) {
        return t('err.authUnauthorizedDomain');
      }
      if (raw.startsWith('Handle must be 3')) return t('sendSnap.handleInvalid');

      const takenMatch = /^@([a-z0-9_-]+)\s+is already taken/i.exec(raw);
      if (takenMatch) return t('err.handleTaken', { handle: takenMatch[1] });

      if (raw.startsWith('Claim your @handle first before sharing')) {
        return t('err.handleRequiredForInvite');
      }
      if (raw.startsWith('Claim your @handle first so your Snap Invite')) {
        return t('sendSnap.noHandleErr');
      }
      if (raw.startsWith('This friend invite link is no longer valid')) {
        return t('app.inviteInvalid');
      }
      if (raw.startsWith('That is your own friend invite link')) {
        return t('err.ownInviteLink');
      }
      const notFoundMatch = /^No Tessera player found with handle @([a-z0-9_-]+)/i.exec(raw);
      if (notFoundMatch) return t('app.handleNotFound', { handle: notFoundMatch[1] });

      if (raw.startsWith('You cannot add yourself as a friend')) {
        return t('err.cannotAddSelf');
      }
      if (raw.startsWith('Select at least one friend')) {
        return t('sendSnap.noFriendSelectedErr');
      }
      if (raw.startsWith('Passcode must be 4')) return t('sendSnap.passcodeShortErr');
      if (raw.startsWith('Photo is still slightly too large')) return t('err.snapTooLarge');
      if (raw.startsWith('This Mystery Snap has expired')) return t('err.snapExpired');
      if (raw.startsWith('This Mystery Snap photo is no longer available')) {
        return t('err.snapUnavailable');
      }
      if (raw.startsWith('Mystery Snap photo data could not be read')) {
        return t('err.snapCorrupt');
      }
      if (raw.startsWith('Please enter the passcode')) return t('err.snapPasscodeRequired');
      if (raw.startsWith('Could not load the sample puzzle photo')) {
        return t('err.sampleLoadFailed');
      }
      if (raw.startsWith('Saved puzzle photo could not be found')) {
        return t('err.storagePhotoMissing');
      }
      if (raw.startsWith('Saved puzzle photo data is incomplete')) {
        return t('err.storagePhotoIncomplete');
      }

      return locale === 'en' ? raw : t(fallbackKey);
    },
    [locale, t]
  );

  const formatRelativeTime = useCallback(
    (epochMs: number): string => {
      const diffMin = Math.max(0, Math.floor((Date.now() - epochMs) / 60_000));
      if (diffMin < 1) return t('inbox.justNow');
      if (diffMin < 60) return t('inbox.minutesAgo', { n: diffMin });
      const hrs = Math.floor(diffMin / 60);
      if (hrs < 24) return t('inbox.hoursAgo', { n: hrs });
      const days = Math.floor(hrs / 24);
      return t('inbox.daysAgo', { n: days });
    },
    [t]
  );

  // Sync <html lang="..."> and document.title whenever locale changes
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = locale;
    document.title = t('meta.pageTitle');
  }, [locale, t]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      isManualLocale,
      setLocale,
      t,
      localizeTrayLabel,
      localizeWorkerMessage,
      localizeError,
      formatRelativeTime,
    }),
    [
      locale,
      isManualLocale,
      setLocale,
      t,
      localizeTrayLabel,
      localizeWorkerMessage,
      localizeError,
      formatRelativeTime,
    ]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
