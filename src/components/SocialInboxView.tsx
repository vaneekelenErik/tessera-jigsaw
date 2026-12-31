import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Copy,
  Globe,
  KeyRound,
  LogIn,
  Mail,
  Send,
  Share2,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import {
  acceptFriendRequest,
  claimUserHandle,
  getFriendPeerInfo,
  getOrCreateFriendInviteToken,
  isValidHandle,
  removeFriendship,
  sendFriendRequestByHandle,
} from '../storage/friends';
import {
  buildFriendInviteUrl,
  buildSnapShareUrl,
  deleteMysterySnap,
  isSnapExpired,
  subscribeSnapAttempts,
} from '../storage/snaps';
import type {
  FriendshipRecord,
  MysterySnapDoc,
  PendingFriendInvite,
  PublicUserProfile,
  SnapAttemptRecord,
  SnapReplyTarget,
} from '../types/social';
import type { AuthScreenMode } from './AuthScreen';
import { formatDuration } from './CompletionModal';

function SentSnapActivity({ snapId }: { snapId: string }) {
  const { t } = useI18n();
  const [attempts, setAttempts] = useState<SnapAttemptRecord[]>([]);

  useEffect(() => {
    const unsub = subscribeSnapAttempts(snapId, setAttempts, () => {});
    return () => unsub();
  }, [snapId]);

  if (attempts.length === 0) {
    return <span className="snap-sent-waiting">{t('inbox.waitingForSolve')}</span>;
  }

  return (
    <div className="snap-sent-attempts" aria-label={t('inbox.solvesReactionsAria')}>
      {attempts.map((att) => (
        <span key={att.solverId} className="snap-attempt-chip">
          {att.reactionEmoji && (
            <span
              className="snap-attempt-emoji"
              aria-label={t('inbox.reactedAria', { emoji: att.reactionEmoji })}
            >
              {att.reactionEmoji}
            </span>
          )}
          <span className="snap-attempt-name">{att.solverName}</span>
          <span className="snap-attempt-time mono-num">{formatDuration(att.elapsedSeconds)}</span>
        </span>
      ))}
    </div>
  );
}

interface SocialInboxViewProps {
  user: User | null;
  profile: PublicUserProfile | null;
  friendships: FriendshipRecord[];
  receivedSnaps: MysterySnapDoc[];
  sentSnaps: MysterySnapDoc[];
  pendingInvite?: PendingFriendInvite | null;
  pendingInviteBusy?: boolean;
  onAcceptPendingInvite?: () => void;
  onDeclinePendingInvite?: () => void;
  onProfileUpdated: (next: PublicUserProfile) => void;
  onOpenSnap: (snap: MysterySnapDoc) => void;
  onComposeSnapToFriend: (friend: SnapReplyTarget) => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
}

export function SocialInboxView({
  user,
  profile,
  friendships,
  receivedSnaps,
  sentSnaps,
  pendingInvite,
  pendingInviteBusy = false,
  onAcceptPendingInvite,
  onDeclinePendingInvite,
  onProfileUpdated,
  onOpenSnap,
  onComposeSnapToFriend,
  onOpenAuth,
}: SocialInboxViewProps) {
  const { t, formatRelativeTime, localizeError } = useI18n();
  const [handleDraft, setHandleDraft] = useState(profile?.handle ?? '');
  const [handleBusy, setHandleBusy] = useState(false);
  const [handleMsg, setHandleMsg] = useState<string | null>(null);
  const [inviteShareBusy, setInviteShareBusy] = useState(false);

  const [friendHandleInput, setFriendHandleInput] = useState('');
  const [friendBusy, setFriendBusy] = useState(false);
  const [friendFeedback, setFriendFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sync handle draft whenever profile loads asynchronously after sign-in
  useEffect(() => {
    if (profile?.handle) {
      setHandleDraft((prev) => (prev.trim().length === 0 ? profile.handle : prev));
    }
  }, [profile?.handle]);

  const { incomingRequests, outgoingRequests, acceptedFriends } = useMemo(() => {
    if (!user) {
      return { incomingRequests: [], outgoingRequests: [], acceptedFriends: [] };
    }
    const incoming: Array<{ record: FriendshipRecord; peer: ReturnType<typeof getFriendPeerInfo> }> =
      [];
    const outgoing: Array<{ record: FriendshipRecord; peer: ReturnType<typeof getFriendPeerInfo> }> =
      [];
    const accepted: Array<{ record: FriendshipRecord; peer: ReturnType<typeof getFriendPeerInfo> }> =
      [];

    for (const r of friendships) {
      const peer = getFriendPeerInfo(r, user.uid);
      if (r.status === 'accepted') accepted.push({ record: r, peer });
      else if (peer.isIncomingRequest) incoming.push({ record: r, peer });
      else outgoing.push({ record: r, peer });
    }
    return { incomingRequests: incoming, outgoingRequests: outgoing, acceptedFriends: accepted };
  }, [friendships, user]);

  if (!user) {
    return (
      <section className="social-inbox-guest">
        <div className="library-empty-icon">
          <Mail size={32} />
        </div>
        <h2>{t('inbox.guestHeading')}</h2>
        <p>{t('inbox.guestCopy')}</p>
        <div className="library-guest-actions">
          <button
            type="button"
            className="btn-primary-warm"
            onClick={() => onOpenAuth('signup')}
          >
            <LogIn size={15} />
            <span>{t('inbox.signInGoogle')}</span>
          </button>
        </div>
      </section>
    );
  }

  const handleSaveHandle = async (e: React.FormEvent) => {
    e.preventDefault();
    setHandleMsg(null);
    if (!isValidHandle(handleDraft)) {
      setHandleMsg(t('sendSnap.handleInvalid'));
      return;
    }
    setHandleBusy(true);
    try {
      const updated = await claimUserHandle(user, handleDraft);
      onProfileUpdated(updated);
      setHandleDraft(updated.handle);
      setHandleMsg(t('profile.handleClaimed', { handle: updated.handle }));
    } catch (err) {
      setHandleMsg(localizeError(err, 'profile.handleSaveError'));
    } finally {
      setHandleBusy(false);
    }
  };

  const handleAddFriend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setFriendFeedback(null);
    if (!friendHandleInput.trim()) return;
    setFriendBusy(true);
    try {
      const res = await sendFriendRequestByHandle(profile, friendHandleInput);
      setFriendHandleInput('');
      if (res.status === 'already_friends') {
        setFriendFeedback({
          kind: 'ok',
          text: t('inbox.alreadyFriendsMsg', { name: res.target.displayName }),
        });
      } else if (res.status === 'already_pending') {
        setFriendFeedback({
          kind: 'ok',
          text: t('inbox.alreadyPendingMsg', { handle: res.target.handle }),
        });
      } else {
        setFriendFeedback({
          kind: 'ok',
          text: t('inbox.requestSentMsg', { name: res.target.displayName }),
        });
      }
    } catch (err) {
      setFriendFeedback({
        kind: 'err',
        text: localizeError(err, 'inbox.requestError'),
      });
    } finally {
      setFriendBusy(false);
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const shareInvite = async () => {
    if (!profile?.handle || inviteShareBusy) return;
    setInviteShareBusy(true);
    try {
      const token = await getOrCreateFriendInviteToken(profile);
      const url = buildFriendInviteUrl(profile.handle, token);
      if (typeof navigator !== 'undefined' && navigator.share) {
        try {
          await navigator.share({
            title: t('inbox.shareInviteTitle'),
            text: t('inbox.shareInviteText', { handle: profile.handle }),
            url,
          });
          return;
        } catch {
          // fallback to copy
        }
      }
      await copyText('invite', url);
    } catch (err) {
      setHandleMsg(localizeError(err, 'inbox.prepareInviteError'));
    } finally {
      setInviteShareBusy(false);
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
      let url = buildSnapShareUrl(snap.id);
      if (snap.visibility === 'invite_link' && profile?.handle) {
        const token = await getOrCreateFriendInviteToken(profile);
        url = buildSnapShareUrl(snap.id, token);
      }
      await copyText(snap.id, url);
    } catch {
      await copyText(snap.id, buildSnapShareUrl(snap.id));
    }
  };

  return (
    <section className="social-inbox-layout" aria-label={t('inbox.aria')}>
      {/* Left Column: Incoming Friend Invite (when arriving via link) + Mystery Inbox + Sent History */}
      <div className="social-col-main">
        {pendingInvite && (
          <div id="pending-link-invite-card" className="social-card social-invite-banner-card">
            <div className="social-invite-banner-body">
              <div className="snap-inbox-seal">
                <UserPlus size={18} />
              </div>
              <div className="snap-inbox-meta">
                <div className="snap-inbox-top">
                  <strong>
                    {pendingInvite.inviterName
                      ? `${pendingInvite.inviterName} (@${pendingInvite.handle})`
                      : `@${pendingInvite.handle}`}
                  </strong>
                </div>
                <span className="snap-inbox-sub">
                  {pendingInvite.inviteToken
                    ? t('inbox.inviteBannerTokenSub')
                    : t('inbox.inviteBannerLegacySub')}
                </span>
              </div>
            </div>
            <div className="social-invite-banner-actions">
              <button
                type="button"
                id="btn-accept-link-invite"
                className="btn-primary-warm"
                disabled={pendingInviteBusy}
                onClick={onAcceptPendingInvite}
              >
                <Check size={14} />
                <span>
                  {pendingInviteBusy
                    ? t('inbox.connecting')
                    : pendingInvite.inviteToken
                      ? t('inbox.acceptInvite')
                      : t('inbox.sendFriendRequest')}
                </span>
              </button>
              <button
                type="button"
                id="btn-decline-link-invite"
                className="btn-secondary-soft"
                disabled={pendingInviteBusy}
                onClick={onDeclinePendingInvite}
              >
                <X size={14} />
                <span>{pendingInvite.inviteToken ? t('common.decline') : t('common.dismiss')}</span>
              </button>
            </div>
          </div>
        )}

        <div className="social-card">
          <div className="social-card-header">
            <div className="social-card-title">
              <Sparkles size={16} />
              <h2>{t('inbox.mysteryInboxTitle')}</h2>
              {receivedSnaps.length > 0 && (
                <span className="nav-count-badge">{receivedSnaps.length}</span>
              )}
            </div>
          </div>

          {receivedSnaps.length === 0 ? (
            <div className="social-empty-box">
              <p>{t('inbox.mysteryInboxEmpty')}</p>
            </div>
          ) : (
            <div className="snap-envelope-list">
              {receivedSnaps.map((snap) => (
                <div key={snap.id} className="snap-inbox-item">
                  <div className="snap-inbox-seal">
                    <Sparkles size={18} />
                  </div>
                  <div className="snap-inbox-meta">
                    <div className="snap-inbox-top">
                      <strong>{snap.senderName}</strong>
                      <span className="snap-meta-time">{formatRelativeTime(snap.createdAt)}</span>
                    </div>
                    <span className="snap-inbox-sub">
                      {snap.pieceCount} {t('common.piecePlural')} ({snap.cols}×{snap.rows})
                      {snap.rotationEnabled ? ` · ${t('common.spin90')}` : ` · ${t('common.upright')}`}
                      {snap.teaserHint ? ` · “${snap.teaserHint}”` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-primary-warm snap-open-btn"
                    onClick={() => onOpenSnap(snap)}
                  >
                    {t('inbox.unwrapBtn')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sent Snaps History with Unsend / Copy Link */}
        <div className="social-card">
          <div className="social-card-header">
            <div className="social-card-title">
              <Send size={15} />
              <h2>{t('inbox.sentSnapsTitle')}</h2>
            </div>
          </div>

          {sentSnaps.length === 0 ? (
            <div className="social-empty-box">
              <p>{t('inbox.sentSnapsEmpty')}</p>
            </div>
          ) : (
            <div className="snap-sent-list">
              {sentSnaps.map((snap, idx) => {
                const expired = isSnapExpired(snap);
                return (
                  <div key={snap.id} className={`snap-sent-item${expired ? ' is-expired' : ''}`}>
                    <div className="snap-sent-info">
                      <div className="snap-sent-badges">
                        <span className={`snap-vis-pill is-${snap.visibility}`}>
                          {visibilityIcon(snap.visibility)}
                          <span>{visibilityLabel(snap.visibility)}</span>
                        </span>
                        <span className="snap-meta-time">
                          {snap.pieceCount} {t('common.pcsShort')} · {formatRelativeTime(snap.createdAt)}
                          {expired ? ` · ${t('inbox.expiredTag')}` : ''}
                        </span>
                      </div>
                      <span className="snap-sent-dest">
                        {snap.visibility === 'friends_only'
                          ? t('inbox.sentTo', {
                              names: snap.recipientNames.join(', ') || t('common.friend'),
                            })
                          : snap.visibility === 'invite_link'
                            ? snap.teaserHint || t('inbox.sentInviteFallback')
                            : snap.teaserHint || t('inbox.sentLinkFallback')}
                      </span>
                      {idx < 15 && <SentSnapActivity snapId={snap.id} />}
                    </div>

                    <div className="snap-sent-actions">
                      {!expired && (
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => void handleCopySentSnapLink(snap)}
                          title={
                            snap.visibility === 'invite_link'
                              ? t('inbox.copySnapInviteTitle')
                              : t('inbox.copySnapLinkTitle')
                          }
                        >
                          {copiedId === snap.id ? <Check size={14} /> : <Copy size={14} />}
                          <span>{copiedId === snap.id ? t('common.copied') : t('common.link')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-ghost-sm is-danger"
                        onClick={() => void deleteMysterySnap(snap.id)}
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
        </div>
      </div>

      {/* Right Column: Your @Handle + Friends List */}
      <div className="social-col-side">
        <div className="social-card">
          <div className="social-card-header">
            <div className="social-card-title">
              <UserCheck size={16} />
              <h2>{t('inbox.yourHandleTitle')}</h2>
            </div>
          </div>
          <p className="social-card-sub">{t('inbox.yourHandleSub')}</p>
          <form className="social-inline-form" onSubmit={(e) => void handleSaveHandle(e)}>
            <input
              type="text"
              id="input-my-handle"
              className="snap-text-input"
              placeholder={t('profile.handlePlaceholder')}
              value={handleDraft}
              onChange={(e) => setHandleDraft(e.target.value)}
              maxLength={24}
            />
            <button
              type="submit"
              id="btn-save-handle"
              className="btn-primary-warm"
              disabled={handleBusy}
            >
              {profile?.handle ? t('common.update') : t('common.claim')}
            </button>
          </form>
          {handleMsg && <span className="social-helper-msg">{handleMsg}</span>}

          {profile?.handle && (
            <button
              type="button"
              id="btn-share-friend-invite"
              className="btn-secondary-soft social-invite-btn"
              disabled={inviteShareBusy}
              onClick={() => void shareInvite()}
            >
              {copiedId === 'invite' ? <Check size={14} /> : <Share2 size={14} />}
              <span>
                {inviteShareBusy
                  ? t('inbox.preparingInvite')
                  : copiedId === 'invite'
                    ? t('inbox.inviteLinkCopied')
                    : t('inbox.shareInviteLink', { handle: profile.handle })}
              </span>
            </button>
          )}
        </div>

        <div className="social-card">
          <div className="social-card-header">
            <div className="social-card-title">
              <Users size={16} />
              <h2>{t('inbox.friendsTitle', { count: acceptedFriends.length })}</h2>
            </div>
          </div>

          <form className="social-inline-form" onSubmit={(e) => void handleAddFriend(e)}>
            <input
              type="text"
              id="input-add-friend-handle"
              className="snap-text-input"
              placeholder={t('inbox.addByHandlePlaceholder')}
              value={friendHandleInput}
              onChange={(e) => setFriendHandleInput(e.target.value)}
              maxLength={25}
            />
            <button
              type="submit"
              id="btn-send-friend-request"
              className="btn-secondary-soft"
              disabled={friendBusy || !friendHandleInput.trim()}
            >
              <UserPlus size={14} />
              <span>{t('common.add')}</span>
            </button>
          </form>

          {friendFeedback && (
            <span className={`social-helper-msg is-${friendFeedback.kind}`}>
              {friendFeedback.text}
            </span>
          )}

          {/* Incoming Friend Requests */}
          {incomingRequests.length > 0 && (
            <div className="friend-section">
              <span className="section-eyebrow">{t('inbox.friendRequests')}</span>
              {incomingRequests.map(({ record, peer }) => (
                <div key={record.id} className="friend-row">
                  <div className="friend-row-info">
                    <strong>{peer.displayName}</strong>
                    {peer.handle && <span>@{peer.handle}</span>}
                  </div>
                  <div className="friend-row-actions">
                    <button
                      type="button"
                      className="btn-primary-xs"
                      onClick={() =>
                        profile && void acceptFriendRequest(record.id, profile, record.createdAt)
                      }
                    >
                      {t('common.accept')}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      onClick={() => void removeFriendship(record.id)}
                      aria-label={t('inbox.declineRequestAria')}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Accepted Friends */}
          {acceptedFriends.length > 0 ? (
            <div className="friend-section">
              {acceptedFriends.map(({ record, peer }) => (
                <div key={record.id} className="friend-row">
                  <div className="friend-row-info">
                    <strong>{peer.displayName}</strong>
                    {peer.handle && <span>@{peer.handle}</span>}
                  </div>
                  <div className="friend-row-actions">
                    <button
                      type="button"
                      className="btn-secondary-soft"
                      onClick={() =>
                        onComposeSnapToFriend({
                          uid: peer.uid,
                          name: peer.displayName,
                          handle: peer.handle,
                        })
                      }
                    >
                      <Send size={13} />
                      <span>{t('inbox.snapBtn')}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-ghost-sm is-danger"
                      onClick={() => void removeFriendship(record.id)}
                      title={t('inbox.removeFriendTitle')}
                      aria-label={t('inbox.removeFriendAria', { name: peer.displayName })}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="social-card-sub">{t('inbox.noFriendsHint')}</p>
          )}

          {/* Pending Outgoing Requests */}
          {outgoingRequests.length > 0 && (
            <div className="friend-section">
              <span className="section-eyebrow">{t('inbox.pendingSent')}</span>
              {outgoingRequests.map(({ record, peer }) => (
                <div key={record.id} className="friend-row is-muted">
                  <div className="friend-row-info">
                    <strong>{peer.displayName}</strong>
                    {peer.handle && <span>@{peer.handle}</span>}
                  </div>
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onClick={() => void removeFriendship(record.id)}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
