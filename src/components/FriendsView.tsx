import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AtSign,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  Link2,
  MoreHorizontal,
  RefreshCw,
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
  resetFriendInviteToken,
  sendFriendRequestByHandle,
} from '../storage/friends';
import { buildFriendInviteUrl } from '../storage/snaps';
import { formatDuration as formatElapsedTime } from './CompletionModal';
import type {
  FriendshipRecord,
  MysterySnapDoc,
  PendingFriendInvite,
  PublicUserProfile,
  SolvedSnapRecord,
} from '../types/social';
import type { AuthScreenMode } from './AuthScreen';

interface FriendsViewProps {
  user: User | null;
  profile: PublicUserProfile | null;
  friendships: FriendshipRecord[];
  receivedSnaps: MysterySnapDoc[];
  sentSnaps: MysterySnapDoc[];
  solvedSnaps: SolvedSnapRecord[];
  pendingInvite?: PendingFriendInvite | null;
  pendingInviteBusy?: boolean;
  selectedFriendUid: string | null;
  onSelectFriendUid: (uid: string | null) => void;
  onAcceptPendingInvite?: () => void;
  onDeclinePendingInvite?: () => void;
  onProfileUpdated: (next: PublicUserProfile) => void;
  onOpenSnap: (snap: MysterySnapDoc) => void;
  onComposeSnapToFriend: (friendUid: string) => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
}

type HistoryTimelineItem =
  | { kind: 'received_unopened'; timestamp: number; snap: MysterySnapDoc }
  | { kind: 'solved_snap'; timestamp: number; record: SolvedSnapRecord }
  | { kind: 'sent_snap'; timestamp: number; snap: MysterySnapDoc };

export function FriendsView({
  user,
  profile,
  friendships,
  receivedSnaps,
  sentSnaps,
  solvedSnaps,
  pendingInvite,
  pendingInviteBusy = false,
  selectedFriendUid,
  onSelectFriendUid,
  onAcceptPendingInvite,
  onDeclinePendingInvite,
  onProfileUpdated,
  onOpenSnap,
  onComposeSnapToFriend,
  onOpenAuth,
}: FriendsViewProps) {
  const { locale, t, formatRelativeTime, localizeError } = useI18n();
  const [subTab, setSubTab] = useState<'friends' | 'requests'>('friends');
  const [editingHandle, setEditingHandle] = useState(false);
  const [handleDraft, setHandleDraft] = useState(profile?.handle ?? '');
  const [handleBusy, setHandleBusy] = useState(false);
  const [handleMsg, setHandleMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteMenuOpen, setInviteMenuOpen] = useState(false);
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);

  const [friendHandleInput, setFriendHandleInput] = useState('');
  const [friendBusy, setFriendBusy] = useState(false);
  const [friendFeedback, setFriendFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  const inviteMenuRef = useRef<HTMLDivElement | null>(null);
  const detailMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (profile?.handle) {
      setHandleDraft(profile.handle);
    }
  }, [profile?.handle]);

  useEffect(() => {
    if (!inviteMenuOpen && !detailMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (inviteMenuOpen && !inviteMenuRef.current?.contains(target)) {
        setInviteMenuOpen(false);
      }
      if (detailMenuOpen && !detailMenuRef.current?.contains(target)) {
        setDetailMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInviteMenuOpen(false);
        setDetailMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [inviteMenuOpen, detailMenuOpen]);

  const { acceptedFriends, incomingRequests, outgoingRequests } = useMemo(() => {
    if (!user) return { acceptedFriends: [], incomingRequests: [], outgoingRequests: [] };
    const accepted: Array<{ record: FriendshipRecord; peer: ReturnType<typeof getFriendPeerInfo> }> =
      [];
    const incoming: Array<{ record: FriendshipRecord; peer: ReturnType<typeof getFriendPeerInfo> }> =
      [];
    const outgoing: Array<{ record: FriendshipRecord; peer: ReturnType<typeof getFriendPeerInfo> }> =
      [];

    for (const f of friendships) {
      const peer = getFriendPeerInfo(f, user.uid);
      if (f.status === 'accepted') {
        accepted.push({ record: f, peer });
      } else if (f.requestedBy !== user.uid) {
        incoming.push({ record: f, peer });
      } else {
        outgoing.push({ record: f, peer });
      }
    }
    return { acceptedFriends: accepted, incomingRequests: incoming, outgoingRequests: outgoing };
  }, [friendships, user]);

  // Clear detail selection if that friend was removed
  const selectedFriendEntry = useMemo(
    () => acceptedFriends.find((entry) => entry.peer.uid === selectedFriendUid) ?? null,
    [acceptedFriends, selectedFriendUid]
  );

  useEffect(() => {
    if (selectedFriendUid && !selectedFriendEntry) {
      onSelectFriendUid(null);
    }
  }, [selectedFriendUid, selectedFriendEntry, onSelectFriendUid]);

  const solvedSnapIds = useMemo(() => new Set(solvedSnaps.map((s) => s.snapId)), [solvedSnaps]);

  const sharedHistory = useMemo<HistoryTimelineItem[]>(() => {
    if (!selectedFriendEntry) return [];
    const peerUid = selectedFriendEntry.peer.uid;
    const items: HistoryTimelineItem[] = [];

    for (const snap of receivedSnaps) {
      if (snap.senderId === peerUid && !solvedSnapIds.has(snap.id)) {
        items.push({ kind: 'received_unopened', timestamp: snap.createdAt, snap });
      }
    }
    for (const rec of solvedSnaps) {
      if (rec.senderId === peerUid) {
        items.push({ kind: 'solved_snap', timestamp: rec.solvedAt, record: rec });
      }
    }
    for (const snap of sentSnaps) {
      if (snap.recipientIds.includes(peerUid)) {
        items.push({ kind: 'sent_snap', timestamp: snap.createdAt, snap });
      }
    }

    items.sort((a, b) => b.timestamp - a.timestamp);
    return items;
  }, [selectedFriendEntry, receivedSnaps, solvedSnaps, sentSnaps, solvedSnapIds]);

  const handleSaveHandle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || handleBusy) return;
    setHandleMsg(null);
    if (!isValidHandle(handleDraft)) {
      setHandleMsg({ kind: 'err', text: t('sendSnap.handleInvalid') });
      return;
    }
    setHandleBusy(true);
    try {
      const updated = await claimUserHandle(user, handleDraft);
      onProfileUpdated(updated);
      setHandleDraft(updated.handle);
      setEditingHandle(false);
      setHandleMsg({ kind: 'ok', text: t('profile.handleClaimed', { handle: updated.handle }) });
    } catch (err) {
      setHandleMsg({ kind: 'err', text: localizeError(err, 'profile.handleSaveError') });
    } finally {
      setHandleBusy(false);
    }
  };

  const copyInviteUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 1800);
    } catch {
      setHandleMsg({ kind: 'err', text: t('profile.inviteCopyError') });
    }
  };

  const handleShareInvite = async () => {
    if (!profile?.handle || inviteBusy) return;
    setInviteBusy(true);
    setHandleMsg(null);
    try {
      const token = await getOrCreateFriendInviteToken(profile);
      const url = buildFriendInviteUrl(profile.handle, token, locale);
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
      await copyInviteUrl(url);
    } catch (err) {
      setHandleMsg({ kind: 'err', text: localizeError(err, 'inbox.prepareInviteError') });
    } finally {
      setInviteBusy(false);
    }
  };

  const handleCopyInviteOnly = async () => {
    if (!profile?.handle || inviteBusy) return;
    setInviteMenuOpen(false);
    setInviteBusy(true);
    setHandleMsg(null);
    try {
      const token = await getOrCreateFriendInviteToken(profile);
      const url = buildFriendInviteUrl(profile.handle, token, locale);
      await copyInviteUrl(url);
    } catch (err) {
      setHandleMsg({ kind: 'err', text: localizeError(err, 'inbox.prepareInviteError') });
    } finally {
      setInviteBusy(false);
    }
  };

  const handleResetInvite = async () => {
    if (!profile?.handle || inviteBusy) return;
    setInviteMenuOpen(false);
    setInviteBusy(true);
    setHandleMsg(null);
    try {
      const nextToken = await resetFriendInviteToken(profile);
      const url = buildFriendInviteUrl(profile.handle, nextToken, locale);
      await copyInviteUrl(url);
      setHandleMsg({ kind: 'ok', text: t('friends.inviteResetSuccess') });
    } catch (err) {
      setHandleMsg({ kind: 'err', text: localizeError(err, 'friends.inviteResetError') });
    } finally {
      setInviteBusy(false);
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

  const handleRemoveSelectedFriend = async (friendshipId: string) => {
    setDetailMenuOpen(false);
    onSelectFriendUid(null);
    await removeFriendship(friendshipId);
  };

  if (!user) {
    return (
      <section className="social-guest-card" aria-label={t('friends.aria')}>
        <div className="social-guest-icon">
          <Users size={26} />
        </div>
        <h2>{t('friends.guestHeading')}</h2>
        <p>{t('friends.guestCopy')}</p>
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

  const totalRequestsCount = incomingRequests.length + outgoingRequests.length;
  const solvedWithSelectedCount = sharedHistory.filter((i) => i.kind === 'solved_snap').length;

  return (
    <section
      className={`friends-layout${selectedFriendEntry ? ' has-detail-open' : ''}`}
      aria-label={t('friends.aria')}
    >
      {/* Left Column (List & Identity Strip) — hidden on mobile when Friend Detail is open */}
      <div className="friends-list-pane">
        {/* Pending Friend Invite Link Banner */}
        {pendingInvite && (
          <div className="pending-invite-banner" id="pending-link-invite-card" role="region">
            <div className="pending-invite-banner-left">
              <div className="pending-invite-icon">
                <UserPlus size={18} />
              </div>
              <div className="pending-invite-text">
                <strong>
                  {pendingInvite.inviterName
                    ? `${pendingInvite.inviterName} (@${pendingInvite.handle})`
                    : `@${pendingInvite.handle}`}
                </strong>
                <span>
                  {pendingInvite.inviteToken
                    ? t('inbox.inviteBannerTokenSub')
                    : t('inbox.inviteBannerLegacySub')}
                </span>
              </div>
            </div>
            <div className="pending-invite-actions">
              <button
                type="button"
                id="btn-accept-link-invite"
                className="btn-primary-xs"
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
                className="btn-ghost-xs"
                disabled={pendingInviteBusy}
                onClick={onDeclinePendingInvite}
              >
                {t('common.decline')}
              </button>
            </div>
          </div>
        )}

        {/* Slim Identity & Invite Card */}
        <div className="friends-identity-strip">
          {profile?.handle && !editingHandle ? (
            <div className="friends-identity-row">
              <div className="friends-handle-display">
                <span className="friends-handle-value">
                  <span className="friends-handle-at">@</span>
                  {profile.handle}
                </span>
                <button
                  type="button"
                  id="btn-friends-edit-handle"
                  className="icon-btn-ghost-sm"
                  onClick={() => {
                    setHandleDraft(profile.handle);
                    setEditingHandle(true);
                    setHandleMsg(null);
                  }}
                  title={t('common.edit')}
                  aria-label={t('common.edit')}
                >
                  <Edit3 size={14} />
                </button>
              </div>
              <div className="friends-identity-actions">
                <button
                  type="button"
                  id="btn-share-invite-link"
                  className="btn-compact-invite"
                  disabled={inviteBusy}
                  onClick={() => void handleShareInvite()}
                >
                  {inviteCopied ? <Check size={14} /> : <Share2 size={14} />}
                  <span>
                    {inviteCopied ? t('common.copied') : t('friends.shareInviteShort')}
                  </span>
                </button>
                <div className="friends-more-wrap" ref={inviteMenuRef}>
                  <button
                    type="button"
                    id="btn-friends-invite-more"
                    className="icon-btn-sm"
                    aria-label={t('friends.moreInviteAria')}
                    aria-expanded={inviteMenuOpen}
                    onClick={() => setInviteMenuOpen((v) => !v)}
                  >
                    <MoreHorizontal size={16} />
                  </button>
                  {inviteMenuOpen && (
                    <div className="friends-overflow-menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="friends-overflow-item"
                        onClick={() => void handleCopyInviteOnly()}
                      >
                        <Copy size={14} />
                        <span>{t('friends.copyInviteItem')}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="friends-overflow-item is-warn"
                        onClick={() => void handleResetInvite()}
                      >
                        <RefreshCw size={14} />
                        <span>{t('friends.resetInviteItem')}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : !editingHandle ? (
            <div className="friends-identity-row">
              <span className="friends-claim-prompt">
                <AtSign size={15} className="friends-handle-at" />
                <span>{t('friends.claimStripPrompt')}</span>
              </span>
              <button
                type="button"
                id="btn-friends-start-claim"
                className="btn-primary-xs"
                onClick={() => {
                  setEditingHandle(true);
                  setHandleMsg(null);
                }}
              >
                {t('common.claim')}
              </button>
            </div>
          ) : (
            <form className="social-inline-form" onSubmit={(e) => void handleSaveHandle(e)}>
              <div className="social-at-input">
                <span className="social-at-prefix">@</span>
                <input
                  type="text"
                  id="input-my-handle"
                  value={handleDraft}
                  onChange={(e) => setHandleDraft(e.target.value)}
                  placeholder={t('profile.handlePlaceholder')}
                  maxLength={24}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoFocus
                />
              </div>
              <button
                type="submit"
                id="btn-claim-handle"
                className="btn-primary-xs btn-inline-submit"
                disabled={handleBusy}
              >
                {profile?.handle ? t('common.save') : t('common.claim')}
              </button>
              <button
                type="button"
                className="icon-btn-sm btn-inline-cancel"
                aria-label={t('profile.cancelHandleEditAria')}
                onClick={() => {
                  setEditingHandle(false);
                  setHandleDraft(profile?.handle ?? '');
                }}
              >
                <X size={15} />
              </button>
            </form>
          )}
          {handleMsg && (
            <div className={`social-feedback-msg is-${handleMsg.kind}`}>{handleMsg.text}</div>
          )}
        </div>

        {/* Inline Add-by-@handle Bar */}
        <form className="social-inline-form friends-add-bar" onSubmit={(e) => void handleAddFriend(e)}>
          <div className="social-at-input">
            <UserPlus size={15} className="social-at-icon" aria-hidden="true" />
            <input
              type="text"
              id="input-add-friend-handle"
              value={friendHandleInput}
              onChange={(e) => setFriendHandleInput(e.target.value)}
              placeholder={t('inbox.addByHandlePlaceholder')}
              maxLength={26}
              autoCapitalize="none"
              autoCorrect="off"
            />
          </div>
          <button
            type="submit"
            id="btn-send-friend-request"
            className="btn-add-friend"
            disabled={friendBusy || !friendHandleInput.trim()}
          >
            {t('common.add')}
          </button>
        </form>
        {friendFeedback && (
          <div className={`social-feedback-msg is-${friendFeedback.kind}`}>
            {friendFeedback.text}
          </div>
        )}

        {/* Secondary Segmented Switch: Friends (N) | Requests (M) */}
        <div className="section-segmented-switch" role="tablist" aria-label={t('friends.aria')}>
          <button
            type="button"
            id="subtab-friends-list"
            role="tab"
            aria-selected={subTab === 'friends'}
            className={`section-seg-btn${subTab === 'friends' ? ' is-active' : ''}`}
            onClick={() => setSubTab('friends')}
          >
            <span>
              {t('friends.tabFriends')} ({acceptedFriends.length})
            </span>
          </button>
          <button
            type="button"
            id="subtab-friends-requests"
            role="tab"
            aria-selected={subTab === 'requests'}
            className={`section-seg-btn${subTab === 'requests' ? ' is-active' : ''}`}
            onClick={() => setSubTab('requests')}
          >
            <span>
              {t('friends.tabRequests')} ({totalRequestsCount})
            </span>
            {incomingRequests.length > 0 && <span className="section-seg-dot" aria-hidden="true" />}
          </button>
        </div>

        {/* Sub-tab Content */}
        {subTab === 'friends' ? (
          acceptedFriends.length === 0 ? (
            <div className="social-empty-box is-spacious">
              <div className="social-empty-icon">
                <Users size={22} />
              </div>
              <p>{t('inbox.noFriendsHint')}</p>
            </div>
          ) : (
            <div className="friends-rows-card">
              {acceptedFriends.map(({ record, peer }) => {
                const isSelected = selectedFriendUid === peer.uid;
                return (
                  <div
                    key={record.id}
                    role="button"
                    tabIndex={0}
                    className={`friend-list-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => onSelectFriendUid(peer.uid)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectFriendUid(peer.uid);
                      }
                    }}
                  >
                    <div className="friend-row-avatar" aria-hidden="true">
                      {peer.displayName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="friend-row-info">
                      <strong>{peer.displayName}</strong>
                      {peer.handle && <span>@{peer.handle}</span>}
                    </div>
                    <div className="friend-row-actions">
                      <button
                        type="button"
                        className="btn-snap-mini"
                        onClick={(e) => {
                          e.stopPropagation();
                          onComposeSnapToFriend(peer.uid);
                        }}
                      >
                        <Send size={12} />
                        <span>{t('inbox.snapBtn')}</span>
                      </button>
                      <ChevronRight size={16} className="friend-row-chevron" aria-hidden="true" />
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : totalRequestsCount === 0 ? (
          <div className="social-empty-box is-spacious">
            <div className="social-empty-icon">
              <UserCheck size={22} />
            </div>
            <h3>{t('friends.requestsEmptyHeading')}</h3>
            <p>{t('friends.requestsEmptySub')}</p>
          </div>
        ) : (
          <div className="friends-requests-stack">
            {incomingRequests.length > 0 && (
              <div className="social-card">
                <div className="social-sub-label">{t('inbox.friendRequests')}</div>
                {incomingRequests.map(({ record, peer }) => (
                  <div key={record.id} className="social-friend-row is-request">
                    <div className="friend-row-info">
                      <strong>{peer.displayName}</strong>
                      {peer.handle && <span>@{peer.handle}</span>}
                    </div>
                    <div className="social-row-btns">
                      <button
                        type="button"
                        className="btn-primary-xs"
                        onClick={() => profile && void acceptFriendRequest(record.id, profile)}
                      >
                        <UserCheck size={13} />
                        <span>{t('common.accept')}</span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn-sm"
                        aria-label={t('inbox.declineRequestAria')}
                        onClick={() => void removeFriendship(record.id)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {outgoingRequests.length > 0 && (
              <div className="social-card">
                <div className="social-sub-label">{t('inbox.pendingSent')}</div>
                {outgoingRequests.map(({ record, peer }) => (
                  <div key={record.id} className="social-friend-row is-pending">
                    <div className="friend-row-info">
                      <strong>{peer.displayName}</strong>
                      {peer.handle && <span>@{peer.handle}</span>}
                    </div>
                    <button
                      type="button"
                      className="btn-ghost-xs"
                      onClick={() => void removeFriendship(record.id)}
                    >
                      {t('friends.cancelRequest')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Column (Desktop Master-Detail) / Mobile Full Drill-Down */}
      <div className="friends-detail-pane">
        {!selectedFriendEntry ? (
          <div className="friends-detail-empty">
            <div className="friends-detail-empty-icon">
              <Users size={24} />
            </div>
            <p>{t('friends.detailSelectPrompt')}</p>
          </div>
        ) : (
          <div className="friends-detail-card">
            <div className="friends-detail-hero">
              <div className="friends-detail-hero-top">
                <div className="friends-detail-identity">
                  <div className="friend-detail-avatar" aria-hidden="true">
                    {selectedFriendEntry.peer.displayName.slice(0, 1).toUpperCase()}
                  </div>
                  <div>
                    <h2>{selectedFriendEntry.peer.displayName}</h2>
                    {selectedFriendEntry.peer.handle && (
                      <span className="friend-detail-handle">
                        @{selectedFriendEntry.peer.handle}
                      </span>
                    )}
                  </div>
                </div>

                {/* Overflow menu holding destructive Remove Friend safely away from list rows */}
                <div className="friends-more-wrap" ref={detailMenuRef}>
                  <button
                    type="button"
                    id="btn-friend-detail-more"
                    className="icon-btn-sm"
                    aria-label={t('friends.detailMoreAria')}
                    aria-expanded={detailMenuOpen}
                    onClick={() => setDetailMenuOpen((v) => !v)}
                  >
                    <MoreHorizontal size={16} />
                  </button>
                  {detailMenuOpen && (
                    <div className="friends-overflow-menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="friends-overflow-item is-danger"
                        onClick={() => void handleRemoveSelectedFriend(selectedFriendEntry.record.id)}
                      >
                        <Trash2 size={14} />
                        <span>{t('inbox.removeFriendTitle')}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="friends-detail-stats">
                <div className="friend-stat-pill">
                  <strong className="mono-num">{sharedHistory.length}</strong>{' '}
                  <span>{t('friends.detailStatExchanged')}</span>
                </div>
                <div className="friend-stat-pill">
                  <strong className="mono-num">{solvedWithSelectedCount}</strong>{' '}
                  <span>{t('friends.detailStatSolved')}</span>
                </div>
              </div>

              <button
                type="button"
                id="btn-friend-detail-snap"
                className="btn-primary-warm friends-detail-cta"
                onClick={() => onComposeSnapToFriend(selectedFriendEntry.peer.uid)}
              >
                <Send size={15} />
                <span>{t('friends.detailSendSnap')}</span>
              </button>
            </div>

            <div className="friends-detail-history">
              <div className="friends-history-heading">
                <Sparkles size={14} />
                <span>{t('friends.detailSharedHistory')}</span>
              </div>

              {sharedHistory.length === 0 ? (
                <div className="social-empty-box is-compact">
                  <p>
                    {t('friends.detailHistoryEmpty', {
                      name: selectedFriendEntry.peer.displayName,
                    })}
                  </p>
                </div>
              ) : (
                <div className="friends-history-list">
                  {sharedHistory.map((item) => {
                    if (item.kind === 'received_unopened') {
                      return (
                        <div key={`rec-${item.snap.id}`} className="friend-history-row is-action">
                          <div className="friend-history-icon is-received">
                            <Sparkles size={14} />
                          </div>
                          <div className="friend-history-body">
                            <div className="friend-history-top">
                              <strong>
                                {t('friends.detailSentByThem', {
                                  name: selectedFriendEntry.peer.displayName,
                                })}
                              </strong>
                              <span className="snap-item-time">
                                {formatRelativeTime(item.snap.createdAt)}
                              </span>
                            </div>
                            <span className="friend-history-meta">
                              {item.snap.pieceCount} {t('common.piecePlural')}
                              {item.snap.teaserHint ? ` · “${item.snap.teaserHint}”` : ''}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn-primary-xs"
                            onClick={() => onOpenSnap(item.snap)}
                          >
                            {t('inbox.unwrapBtn')}
                          </button>
                        </div>
                      );
                    }

                    if (item.kind === 'solved_snap') {
                      return (
                        <div key={`sol-${item.record.snapId}`} className="friend-history-row">
                          {item.record.thumbnailDataUrl ? (
                            <img
                              src={item.record.thumbnailDataUrl}
                              alt=""
                              className="friend-history-thumb"
                            />
                          ) : (
                            <div className="friend-history-icon is-solved">
                              <Check size={14} />
                            </div>
                          )}
                          <div className="friend-history-body">
                            <div className="friend-history-top">
                              <strong>{t('friends.detailSolvedByYou')}</strong>
                              <span className="snap-item-time">
                                {formatRelativeTime(item.record.solvedAt)}
                              </span>
                            </div>
                            <span className="friend-history-meta">
                              {item.record.pieceCount} {t('common.piecePlural')} ·{' '}
                              <Clock size={11} /> {formatElapsedTime(item.record.elapsedSeconds)}
                              {item.record.reactionEmoji ? ` · ${item.record.reactionEmoji}` : ''}
                            </span>
                            {item.record.secretCaption && (
                              <span className="friend-history-caption">
                                “{item.record.secretCaption}”
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={`sent-${item.snap.id}`} className="friend-history-row">
                        <div className="friend-history-icon is-sent">
                          <Link2 size={14} />
                        </div>
                        <div className="friend-history-body">
                          <div className="friend-history-top">
                            <strong>{t('friends.detailSentByYou')}</strong>
                            <span className="snap-item-time">
                              {formatRelativeTime(item.snap.createdAt)}
                            </span>
                          </div>
                          <span className="friend-history-meta">
                            {item.snap.pieceCount} {t('common.piecePlural')}
                            {item.snap.teaserHint ? ` · “${item.snap.teaserHint}”` : ''}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
