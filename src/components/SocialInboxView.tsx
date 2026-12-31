import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bell,
  Check,
  Clock,
  Copy,
  Globe,
  KeyRound,
  Mail,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { formatDuration as formatElapsedTime } from './CompletionModal';
import { getOrCreateFriendInviteToken } from '../storage/friends';
import {
  buildSnapShareUrl,
  deleteMysterySnap,
  subscribeSnapAttempts,
} from '../storage/snaps';
import {
  dismissSnapAlertsPrompt,
  getBrowserNotificationPermission,
  isSnapAlertsPromptDismissed,
  requestSnapAlertsPermission,
  type NotificationPermissionState,
} from '../utils/notifications';
import type {
  MysterySnapDoc,
  PublicUserProfile,
  SnapAttemptRecord,
} from '../types/social';
import type { AuthScreenMode } from './AuthScreen';

interface SocialInboxViewProps {
  user: User | null;
  profile: PublicUserProfile | null;
  receivedSnaps: MysterySnapDoc[];
  sentSnaps: MysterySnapDoc[];
  solvedSnapsCount: number;
  onOpenSnap: (snap: MysterySnapDoc) => void;
  onGoToCreate: () => void;
  onGoToSolvedSnaps: () => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
}

/**
 * Live solver activity strip (solve time + reaction emoji) for each Sent Snap card.
 */
function SentSnapActivity({ snapId }: { snapId: string }) {
  const { t } = useI18n();
  const [attempts, setAttempts] = useState<SnapAttemptRecord[]>([]);

  useEffect(() => {
    const unsub = subscribeSnapAttempts(snapId, setAttempts, () => {});
    return () => unsub();
  }, [snapId]);

  if (attempts.length === 0) {
    return (
      <div className="sent-snap-activity is-waiting">
        <span>{t('inbox.waitingForSolve')}</span>
      </div>
    );
  }

  return (
    <div className="sent-snap-activity" aria-label={t('inbox.solvesReactionsAria')}>
      {attempts.slice(0, 4).map((att) => (
        <span key={att.solverId} className="sent-snap-attempt-chip">
          {att.reactionEmoji && (
            <span
              className="sent-snap-attempt-emoji"
              aria-label={t('inbox.reactedAria', { emoji: att.reactionEmoji })}
            >
              {att.reactionEmoji}
            </span>
          )}
          <strong>{att.solverName}</strong>
          <span className="mono-num">{formatElapsedTime(att.elapsedSeconds)}</span>
        </span>
      ))}
      {attempts.length > 4 && (
        <span className="sent-snap-attempt-more">+{attempts.length - 4}</span>
      )}
    </div>
  );
}

export function SocialInboxView({
  user,
  profile,
  receivedSnaps,
  sentSnaps,
  solvedSnapsCount,
  onOpenSnap,
  onGoToCreate,
  onGoToSolvedSnaps,
  onOpenAuth,
}: SocialInboxViewProps) {
  const { locale, t, formatRelativeTime } = useI18n();
  const [subTab, setSubTab] = useState<'received' | 'sent'>('received');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingSnapId, setDeletingSnapId] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>(() =>
    getBrowserNotificationPermission()
  );
  const [notifPromptDismissed, setNotifPromptDismissed] = useState<boolean>(() =>
    isSnapAlertsPromptDismissed()
  );
  const [notifBusy, setNotifBusy] = useState(false);

  const handleEnableAlerts = async () => {
    setNotifBusy(true);
    try {
      const next = await requestSnapAlertsPermission();
      setNotifPermission(next);
    } finally {
      setNotifBusy(false);
    }
  };

  if (!user) {
    return (
      <section className="social-guest-card" aria-label={t('inbox.aria')}>
        <div className="social-guest-icon">
          <Mail size={26} />
        </div>
        <h2>{t('inbox.guestHeading')}</h2>
        <p>{t('inbox.guestCopy')}</p>
        <button
          type="button"
          className="btn-primary-warm"
          onClick={() => onOpenAuth('signup')}
        >
          {t('inbox.signInGoogle')}
        </button>
      </section>
    );
  }

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const visibilityIcon = (v: MysterySnapDoc['visibility']) =>
    v === 'friends_only' ? (
      <Users size={12} />
    ) : v === 'invite_link' ? (
      <UserPlus size={12} />
    ) : v === 'passcode_link' ? (
      <KeyRound size={12} />
    ) : (
      <Globe size={12} />
    );

  const visibilityLabel = (v: MysterySnapDoc['visibility']) =>
    v === 'friends_only'
      ? t('inbox.visFriends')
      : v === 'invite_link'
        ? t('inbox.visInvite')
        : v === 'passcode_link'
          ? t('inbox.visPasscode')
          : t('inbox.visPublic');

  const handleCopySentSnapLink = async (snap: MysterySnapDoc) => {
    try {
      if (snap.visibility === 'invite_link' && profile?.handle) {
        const token = await getOrCreateFriendInviteToken(profile);
        await copyText(snap.id, buildSnapShareUrl(snap.id, token, locale));
        return;
      }
      await copyText(snap.id, buildSnapShareUrl(snap.id, undefined, locale));
    } catch {
      await copyText(snap.id, buildSnapShareUrl(snap.id, undefined, locale));
    }
  };

  const handleDeleteSnap = async (snapId: string) => {
    setDeletingSnapId(snapId);
    try {
      await deleteMysterySnap(snapId);
    } finally {
      setDeletingSnapId(null);
    }
  };

  return (
    <section className="inbox-feed-shell" aria-label={t('inbox.aria')}>
      {/* 2-Segment Switch: Received | Sent */}
      <div className="section-segmented-switch" role="tablist" aria-label={t('inbox.aria')}>
        <button
          type="button"
          id="subtab-inbox-received"
          role="tab"
          aria-selected={subTab === 'received'}
          className={`section-seg-btn${subTab === 'received' ? ' is-active' : ''}`}
          onClick={() => setSubTab('received')}
        >
          <span>{t('inbox.tabReceived')}</span>
          {receivedSnaps.length > 0 && (
            <span className="section-seg-count mono-num">{receivedSnaps.length}</span>
          )}
        </button>
        <button
          type="button"
          id="subtab-inbox-sent"
          role="tab"
          aria-selected={subTab === 'sent'}
          className={`section-seg-btn${subTab === 'sent' ? ' is-active' : ''}`}
          onClick={() => setSubTab('sent')}
        >
          <span>{t('inbox.tabSent')}</span>
          {sentSnaps.length > 0 && (
            <span className="section-seg-count is-muted mono-num">{sentSnaps.length}</span>
          )}
        </button>
      </div>

      {/* Subtle Snap Alerts opt-in strip when browser notifications are available & not yet enabled */}
      {subTab === 'received' &&
        notifPermission === 'default' &&
        !notifPromptDismissed && (
          <div className="inbox-alerts-strip" id="inbox-alerts-optin" role="region">
            <div className="inbox-alerts-copy">
              <Bell size={15} />
              <span>{t('inbox.alertsPromptCopy')}</span>
            </div>
            <div className="inbox-alerts-actions">
              <button
                type="button"
                id="btn-inbox-enable-alerts"
                className="btn-primary-xs"
                disabled={notifBusy}
                onClick={() => void handleEnableAlerts()}
              >
                {t('inbox.alertsEnableBtn')}
              </button>
              <button
                type="button"
                className="inbox-alerts-dismiss"
                aria-label={t('common.close')}
                onClick={() => {
                  dismissSnapAlertsPrompt();
                  setNotifPromptDismissed(true);
                }}
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

      {/* Received Sub-Tab (Actionable Unopened Mystery Snaps Only) */}
      {subTab === 'received' ? (
        receivedSnaps.length === 0 ? (
          <div className="social-empty-box is-spacious">
            <div className="social-empty-circle">
              <Sparkles size={22} />
            </div>
            <h3>{t('inbox.receivedEmptyTitle')}</h3>
            <p>{t('inbox.receivedEmptyCopy')}</p>
            <div className="social-empty-actions">
              <button type="button" className="btn-primary-warm" onClick={onGoToCreate}>
                <Send size={14} />
                <span>{t('inbox.goToCreate')}</span>
              </button>
              {solvedSnapsCount > 0 && (
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={onGoToSolvedSnaps}
                >
                  {t('inbox.solvedSnapsMovedHint')}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="snap-list">
            {receivedSnaps.map((snap) => (
              <div key={snap.id} className="snap-inbox-item">
                <div className="snap-inbox-seal" aria-hidden="true">
                  <Sparkles size={16} />
                </div>
                <div className="snap-inbox-body">
                  <div className="snap-inbox-top">
                    <strong>{snap.senderName}</strong>
                    <span className="snap-item-time">{formatRelativeTime(snap.createdAt)}</span>
                  </div>
                  <div className="snap-inbox-meta">
                    <span>
                      {snap.pieceCount} {t('common.piecePlural')}
                    </span>
                    {snap.teaserHint && <span>· “{snap.teaserHint}”</span>}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-primary-xs"
                  onClick={() => onOpenSnap(snap)}
                >
                  {t('inbox.unwrapBtn')}
                </button>
              </div>
            ))}
          </div>
        )
      ) : sentSnaps.length === 0 ? (
        <div className="social-empty-box is-spacious">
          <div className="social-empty-circle">
            <Send size={22} />
          </div>
          <p>{t('inbox.sentSnapsEmpty')}</p>
          <button type="button" className="btn-primary-warm" onClick={onGoToCreate}>
            <Send size={14} />
            <span>{t('inbox.goToCreate')}</span>
          </button>
        </div>
      ) : (
        <div className="snap-list">
          {sentSnaps.map((snap) => {
            const isExpired = snap.expiresAt < Date.now();
            return (
              <div key={snap.id} className="snap-sent-item">
                <div className="snap-sent-body">
                  <div className="snap-sent-top">
                    <span className={`snap-vis-pill is-${snap.visibility}`}>
                      {visibilityIcon(snap.visibility)}
                      <span>{visibilityLabel(snap.visibility)}</span>
                    </span>
                    <span className="snap-item-time">
                      <Clock size={11} />
                      {formatRelativeTime(snap.createdAt)}
                    </span>
                    {isExpired && <span className="snap-expired-tag">{t('inbox.expiredTag')}</span>}
                  </div>
                  <div className="snap-inbox-meta">
                    <span>
                      {snap.pieceCount} {t('common.pcsShort')}
                    </span>
                    <span>
                      ·{' '}
                      {snap.recipientNames.length > 0
                        ? t('inbox.sentTo', { names: snap.recipientNames.join(', ') })
                        : snap.teaserHint
                          ? `“${snap.teaserHint}”`
                          : snap.visibility === 'invite_link'
                            ? t('inbox.sentInviteFallback')
                            : t('inbox.sentLinkFallback')}
                    </span>
                  </div>
                  <SentSnapActivity snapId={snap.id} />
                </div>
                <div className="snap-sent-actions">
                  {!isExpired && snap.visibility !== 'friends_only' && (
                    <button
                      type="button"
                      className="btn-ghost-xs"
                      onClick={() => void handleCopySentSnapLink(snap)}
                      title={
                        snap.visibility === 'invite_link'
                          ? t('inbox.copySnapInviteTitle')
                          : t('inbox.copySnapLinkTitle')
                      }
                    >
                      {copiedId === snap.id ? <Check size={13} /> : <Copy size={13} />}
                      <span>
                        {copiedId === snap.id ? t('common.copied') : t('common.link')}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-danger-icon-sm"
                    disabled={deletingSnapId === snap.id}
                    onClick={() => void handleDeleteSnap(snap.id)}
                    title={t('inbox.unsendTitle')}
                    aria-label={t('inbox.unsendAria')}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
