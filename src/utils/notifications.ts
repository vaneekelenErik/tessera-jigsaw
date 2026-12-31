import type { MysterySnapDoc } from '../types/social';

export type NotificationPermissionState = 'unsupported' | 'default' | 'granted' | 'denied';

const NOTIF_PREF_KEY = 'tessera_snap_alerts_enabled';
const NOTIF_PROMPT_DISMISSED_KEY = 'tessera_snap_alerts_dismissed';

export function getBrowserNotificationPermission(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isSnapAlertsEnabled(): boolean {
  if (getBrowserNotificationPermission() !== 'granted') return false;
  try {
    return window.localStorage.getItem(NOTIF_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setSnapAlertsPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(NOTIF_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function isSnapAlertsPromptDismissed(): boolean {
  try {
    return window.localStorage.getItem(NOTIF_PROMPT_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function dismissSnapAlertsPrompt(): void {
  try {
    window.localStorage.setItem(NOTIF_PROMPT_DISMISSED_KEY, 'true');
  } catch {
    // ignore
  }
}

export async function requestSnapAlertsPermission(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      setSnapAlertsPreference(true);
    }
    return result;
  } catch {
    return Notification.permission;
  }
}

export async function showIncomingSnapSystemNotification(params: {
  snap: MysterySnapDoc;
  title: string;
  body: string;
  onSelect: (snap: MysterySnapDoc) => void;
}): Promise<void> {
  if (!isSnapAlertsEnabled()) return;
  const { snap, title, body, onSelect } = params;
  const targetUrl = `/s/${snap.id}`;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag: `tessera-snap-${snap.id}`,
          data: { snapId: snap.id, url: targetUrl },
        });
        return;
      }
    }
  } catch {
    // Fall back to Window Notification API below
  }

  try {
    const notif = new Notification(title, {
      body,
      icon: '/icon.svg',
      tag: `tessera-snap-${snap.id}`,
    });
    notif.onclick = () => {
      window.focus();
      notif.close();
      onSelect(snap);
    };
  } catch {
    // Some mobile browsers require ServiceWorkerRegistration.showNotification
  }
}

const BASE_DOC_TITLE_ATTR = 'data-base-title';

export function syncUnreadBadges(unreadCount: number): void {
  if (typeof document !== 'undefined') {
    const rootEl = document.documentElement;
    if (!rootEl.getAttribute(BASE_DOC_TITLE_ATTR)) {
      rootEl.setAttribute(BASE_DOC_TITLE_ATTR, document.title || 'Tessera');
    }
    const baseTitle = rootEl.getAttribute(BASE_DOC_TITLE_ATTR) || 'Tessera';
    document.title = unreadCount > 0 ? `(${unreadCount}) ${baseTitle}` : baseTitle;
  }

  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    try {
      if (unreadCount > 0 && typeof nav.setAppBadge === 'function') {
        void nav.setAppBadge(unreadCount);
      } else if (unreadCount === 0 && typeof nav.clearAppBadge === 'function') {
        void nav.clearAppBadge();
      }
    } catch {
      // Badge API not supported in this context
    }
  }
}
