import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AtSign,
  Camera,
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { computeAspectGrid } from '../engine/grid';
import { ingestImageBlob, validateImageFile } from '../engine/imageIngestion';
import { createMysterySnap } from '../storage/snaps';
import { claimUserHandle, getFriendPeerInfo, isValidHandle } from '../storage/friends';
import type {
  FriendshipRecord,
  MysterySnapDoc,
  PublicUserProfile,
  SnapExpiryOption,
  SnapReplyTarget,
  SnapVisibility,
} from '../types/social';

interface SendSnapModalProps {
  isOpen: boolean;
  user?: User | null;
  senderProfile: PublicUserProfile | null;
  imageBlob: Blob | null;
  imageWidth: number;
  imageHeight: number;
  previewUrl: string | null;
  friendships: FriendshipRecord[];
  initialRecipientUid?: string | null;
  replyTarget?: SnapReplyTarget | null;
  isReplyFlow?: boolean;
  onProfileUpdated?: (next: PublicUserProfile) => void;
  onClose: () => void;
  onOpenFriendsTab: () => void;
  onSnapCreated?: (snap: MysterySnapDoc) => void;
}

const SNAP_PIECE_PRESETS = [
  { count: 6, label: '6', tag: 'Instant' },
  { count: 9, label: '9', tag: 'Quick' },
  { count: 12, label: '12', tag: 'Fun' },
  { count: 24, label: '24', tag: 'Postcard' },
  { count: 50, label: '50', tag: 'Challenge' },
] as const;

export function SendSnapModal({
  isOpen,
  user,
  senderProfile,
  imageBlob,
  imageWidth,
  imageHeight,
  previewUrl,
  friendships,
  initialRecipientUid,
  replyTarget,
  isReplyFlow = false,
  onProfileUpdated,
  onClose,
  onOpenFriendsTab,
  onSnapCreated,
}: SendSnapModalProps) {
  const acceptedFriends = useMemo(() => {
    if (!senderProfile) return [];
    return friendships
      .filter((f) => f.status === 'accepted')
      .map((f) => getFriendPeerInfo(f, senderProfile.uid));
  }, [friendships, senderProfile]);

  const targetUid = replyTarget?.uid ?? initialRecipientUid ?? null;
  const targetIsAcceptedFriend = Boolean(
    targetUid && acceptedFriends.some((f) => f.uid === targetUid)
  );

  const [visibility, setVisibility] = useState<SnapVisibility>(
    targetIsAcceptedFriend
      ? 'friends_only'
      : acceptedFriends.length > 0 && !replyTarget
        ? 'friends_only'
        : !replyTarget && senderProfile?.handle
          ? 'invite_link'
          : 'passcode_link'
  );
  const [selectedFriendUids, setSelectedFriendUids] = useState<string[]>(
    targetIsAcceptedFriend && targetUid ? [targetUid] : []
  );
  const [targetPieces, setTargetPieces] = useState<number>(9);
  const [rotationEnabled, setRotationEnabled] = useState(false);
  const [allowBlurHint, setAllowBlurHint] = useState(false);
  const [teaserHint, setTeaserHint] = useState('');
  const [secretCaption, setSecretCaption] = useState('');
  const [passcode, setPasscode] = useState('');
  const [passcodeHint, setPasscodeHint] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [expiry, setExpiry] = useState<SnapExpiryOption>('7d');

  // One-time @handle setup step on first Snap send when the user hasn't claimed a handle yet
  const [handleDraft, setHandleDraft] = useState('');
  const [handleClaimBusy, setHandleClaimBusy] = useState(false);
  const [handleClaimError, setHandleClaimError] = useState<string | null>(null);
  const [handleStepSkipped, setHandleStepSkipped] = useState(false);

  // Optional in-modal photo picker for direct Reply / Friend Snap flows (no need to bounce to Home Screen)
  const [localPhoto, setLocalPhoto] = useState<{
    blob: Blob;
    width: number;
    height: number;
    previewUrl: string;
  } | null>(null);
  const [pickingPhoto, setPickingPhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    snap: MysterySnapDoc;
    shareUrl: string;
    usedPasscode: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Reset one-time skip flag when modal opens freshly
  useEffect(() => {
    if (isOpen) {
      setHandleStepSkipped(false);
      setHandleClaimError(null);
    }
  }, [isOpen]);

  // Sync recipient & default privacy whenever target friend / modal open state changes
  useEffect(() => {
    if (!isOpen) return;
    if (targetIsAcceptedFriend && targetUid) {
      setVisibility('friends_only');
      setSelectedFriendUids([targetUid]);
    } else if (replyTarget) {
      setVisibility('passcode_link');
      setSelectedFriendUids([]);
    }
  }, [isOpen, targetUid, targetIsAcceptedFriend, replyTarget]);

  // Clean up local preview object URL when changed or unmounted
  useEffect(() => {
    const url = localPhoto?.previewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [localPhoto?.previewUrl]);

  const effectiveBlob = localPhoto?.blob ?? imageBlob;
  const effectiveWidth = localPhoto?.width ?? imageWidth;
  const effectiveHeight = localPhoto?.height ?? imageHeight;
  const effectivePreviewUrl = localPhoto?.previewUrl ?? previewUrl;

  const gridInfo = useMemo(
    () => computeAspectGrid(effectiveWidth || 1200, effectiveHeight || 900, targetPieces),
    [effectiveWidth, effectiveHeight, targetPieces]
  );

  if (!isOpen || !senderProfile) return null;

  const handleLocalFilePicked = async (file: File | undefined | null) => {
    if (!file) return;
    const validationErr = validateImageFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setError(null);
    setPickingPhoto(true);
    try {
      const processed = await ingestImageBlob(file, file.name);
      setLocalPhoto({
        blob: processed.blob,
        width: processed.width,
        height: processed.height,
        previewUrl: processed.previewUrl,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read that photo.');
    } finally {
      setPickingPhoto(false);
    }
  };

  const toggleFriend = (uid: string) => {
    setSelectedFriendUids((prev) => {
      if (prev.includes(uid)) return prev.filter((id) => id !== uid);
      if (prev.length >= 7) {
        setError('You can send a private Friends-Only Snap to up to 7 friends at once.');
        return prev;
      }
      setError(null);
      return [...prev, uid];
    });
  };

  const handleSend = async () => {
    setError(null);
    if (!effectiveBlob) {
      setError('Take or choose a photo first to send your Mystery Snap.');
      return;
    }
    if (visibility === 'friends_only' && selectedFriendUids.length === 0) {
      setError('Pick at least one friend, or switch to Snap Invite / Passcode Link / Public Link.');
      return;
    }
    if (visibility === 'invite_link' && !senderProfile.handle) {
      setError('Claim your @handle first so your Snap Invite can automatically connect you as friends.');
      return;
    }
    if (visibility === 'passcode_link' && passcode.trim().length < 4) {
      setError('Enter a secret passcode (at least 4 characters) to encrypt this Snap.');
      return;
    }

    setSending(true);
    try {
      const recipientNames = selectedFriendUids.map(
        (uid) => acceptedFriends.find((f) => f.uid === uid)?.displayName ?? 'Friend'
      );

      const res = await createMysterySnap({
        sender: senderProfile,
        imageBlob: effectiveBlob,
        visibility,
        recipientIds: visibility === 'friends_only' ? selectedFriendUids : [],
        recipientNames: visibility === 'friends_only' ? recipientNames : [],
        rows: gridInfo.rows,
        cols: gridInfo.cols,
        rotationEnabled,
        allowBlurHint,
        teaserHint,
        secretCaption,
        passcode: visibility === 'passcode_link' ? passcode.trim() : undefined,
        passcodeHint: visibility === 'passcode_link' ? passcodeHint.trim() : undefined,
        expiry,
      });

      setCreatedResult({
        snap: res.snap,
        shareUrl: res.shareUrl,
        usedPasscode: visibility === 'passcode_link' ? passcode.trim() : '',
      });
      onSnapCreated?.(res.snap);
    } catch (err) {
      setError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Could not send this Mystery Snap right now. Please try again.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleCopyLink = async () => {
    if (!createdResult) return;
    try {
      await navigator.clipboard.writeText(createdResult.shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleNativeShare = async () => {
    if (!createdResult || typeof navigator === 'undefined' || !navigator.share) {
      await handleCopyLink();
      return;
    }
    const text =
      createdResult.snap.visibility === 'invite_link'
        ? `${senderProfile.displayName} sent you a ${createdResult.snap.pieceCount}-piece Mystery Snap on Tessera! Create a free account to connect as friends and unwrap it.`
        : createdResult.snap.visibility === 'passcode_link'
          ? `I sent you a locked ${createdResult.snap.pieceCount}-piece Mystery Snap on Tessera! Ask me for the secret passcode to unlock and solve it.`
          : `I sent you a ${createdResult.snap.pieceCount}-piece Mystery Snap on Tessera! Piece it together to see what I sent.`;
    try {
      await navigator.share({
        title:
          createdResult.snap.visibility === 'invite_link'
            ? 'Tessera Mystery Snap Invite'
            : 'Tessera Mystery Snap',
        text,
        url: createdResult.shareUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const needsOneTimeHandle = Boolean(
    user && senderProfile && !senderProfile.handle && !handleStepSkipped
  );

  const handleClaimAndContinue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || handleClaimBusy) return;
    setHandleClaimError(null);
    if (!isValidHandle(handleDraft)) {
      setHandleClaimError('Use 3–24 characters (letters, numbers, _ or -).');
      return;
    }
    setHandleClaimBusy(true);
    try {
      const updated = await claimUserHandle(user, handleDraft);
      onProfileUpdated?.(updated);
      setHandleDraft(updated.handle);
    } catch (err) {
      setHandleClaimError(err instanceof Error ? err.message : 'Could not save handle.');
    } finally {
      setHandleClaimBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Send Mystery Snap"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending && !handleClaimBusy) onClose();
      }}
    >
      <div className="send-snap-modal">
        <input
          ref={fileInputRef}
          type="file"
          className="sr-only"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
          onChange={(e) => {
            void handleLocalFilePicked(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          className="sr-only"
          accept="image/*"
          capture="environment"
          onChange={(e) => {
            void handleLocalFilePicked(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        <div className="send-snap-header">
          <div className="send-snap-title-wrap">
            <span className="send-snap-badge">
              {needsOneTimeHandle ? (
                <>
                  <AtSign size={13} /> One-Time Setup
                </>
              ) : (
                <>
                  <Sparkles size={13} />{' '}
                  {replyTarget
                    ? isReplyFlow
                      ? `Replying to ${replyTarget.name}`
                      : `Snap to ${replyTarget.name}`
                    : 'Mystery Snap'}
                </>
              )}
            </span>
            <h2>
              {createdResult
                ? 'Snap Ready to Solve!'
                : needsOneTimeHandle
                  ? 'Pick your @handle'
                  : replyTarget && isReplyFlow
                    ? `Send One Back to ${replyTarget.name}`
                    : replyTarget
                      ? `Send a Snap to ${replyTarget.name}`
                      : 'Send as Mystery Puzzle'}
            </h2>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={sending || handleClaimBusy}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {createdResult ? (
          <div className="send-snap-success">
            <div className="send-snap-success-icon">
              <ShieldCheck size={28} />
            </div>

            {createdResult.snap.visibility === 'friends_only' ? (
              <p className="send-snap-success-copy">
                Sent privately to{' '}
                <strong>{createdResult.snap.recipientNames.join(', ')}</strong>. It’s waiting in
                their Tessera Inbox — nobody else can open it, even with the link.
              </p>
            ) : createdResult.snap.visibility === 'invite_link' ? (
              <p className="send-snap-success-copy">
                Share this <strong>Snap Invite</strong> link with anyone new! When they sign in
                with Google, you’ll automatically become friends and they’ll unwrap your{' '}
                <strong>{createdResult.snap.pieceCount}-piece</strong> Mystery Snap right away.
              </p>
            ) : createdResult.snap.visibility === 'passcode_link' ? (
              <>
                <p className="send-snap-success-copy">
                  Your photo is <strong>end-to-end encrypted</strong> with your passcode. Share the
                  link below, then tell your friend the secret code separately!
                </p>
                <div className="snap-passcode-summary">
                  <span>Secret passcode:</span>
                  <strong className="mono-num">{createdResult.usedPasscode}</strong>
                </div>
              </>
            ) : (
              <p className="send-snap-success-copy">
                Anyone with this spoiler-free link can piece your{' '}
                <strong>{createdResult.snap.pieceCount}-piece</strong> puzzle together to reveal
                your photo.
              </p>
            )}

            <div className="snap-share-url-box">
              <input
                type="text"
                readOnly
                value={createdResult.shareUrl}
                className="snap-share-url-input mono-num"
                aria-label="Shareable Mystery Snap link"
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                id="btn-copy-snap-url"
                className="btn-secondary-soft"
                onClick={() => void handleCopyLink()}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="send-snap-footer">
              <button type="button" className="btn-secondary-soft" onClick={onClose}>
                Done
              </button>
              <button
                type="button"
                id="btn-native-share-snap"
                className="btn-primary-warm"
                onClick={() => void handleNativeShare()}
              >
                <Share2 size={15} />
                <span>
                  {createdResult.snap.visibility === 'invite_link'
                    ? 'Share Snap Invite'
                    : 'Share Link'}
                </span>
              </button>
            </div>
          </div>
        ) : needsOneTimeHandle ? (
          <form
            id="form-snap-onetime-handle"
            className="send-snap-body"
            onSubmit={(e) => void handleClaimAndContinue(e)}
          >
            <div className="snap-handle-onboard-box">
              <p className="snap-handle-onboard-copy">
                Choose a unique handle before sending your first Mystery Snap. Friends will see your{' '}
                <strong>@handle</strong> instead of your email, and you can change it anytime under{' '}
                <strong>Profile</strong>.
              </p>

              <div className="snap-input-wrap">
                <AtSign size={15} className="snap-input-icon" />
                <input
                  type="text"
                  id="input-snap-claim-handle"
                  className="snap-text-input has-icon"
                  placeholder="e.g. puzzle_pal"
                  value={handleDraft}
                  onChange={(e) => setHandleDraft(e.target.value)}
                  maxLength={24}
                  autoFocus
                  autoComplete="off"
                />
              </div>

              <span className="snap-handle-hint">
                3–24 characters · letters, numbers, underscores or hyphens
              </span>

              {handleClaimError && (
                <div className="studio-alert is-error" role="alert">
                  <span>{handleClaimError}</span>
                </div>
              )}
            </div>

            <div className="send-snap-footer">
              <button
                type="button"
                id="btn-skip-onetime-handle"
                className="btn-secondary-soft"
                disabled={handleClaimBusy}
                onClick={() => setHandleStepSkipped(true)}
              >
                Skip for now
              </button>
              <button
                type="submit"
                id="btn-claim-onetime-handle"
                className="btn-primary-warm"
                disabled={handleClaimBusy || !handleDraft.trim()}
              >
                <Check size={15} />
                <span>{handleClaimBusy ? 'Claiming…' : 'Claim & Continue'}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="send-snap-body">
            {/* Photo Step: Either pick/take a photo right here (Reply/Direct Snap) or show preview */}
            {!effectiveBlob ? (
              <div id="reply-photo-picker" className="reply-photo-picker">
                <div className="reply-photo-picker-copy">
                  <strong>
                    {pickingPhoto
                      ? 'Preparing your photo…'
                      : replyTarget
                        ? `Choose or snap a photo for ${replyTarget.name}`
                        : 'Choose or snap a photo'}
                  </strong>
                  <span>
                    We’ll cut it into a blind {gridInfo.actualCount}-piece puzzle so they have to
                    solve it to see what you sent.
                  </span>
                </div>
                <div className="reply-photo-picker-actions">
                  <button
                    type="button"
                    id="btn-reply-take-photo"
                    className="btn-primary-warm"
                    disabled={pickingPhoto}
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera size={15} />
                    <span>Take Photo</span>
                  </button>
                  <button
                    type="button"
                    id="btn-reply-choose-photo"
                    className="btn-secondary-soft"
                    disabled={pickingPhoto}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={15} />
                    <span>Choose Photo</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="send-snap-preview-strip">
                {effectivePreviewUrl && (
                  <img
                    src={effectivePreviewUrl}
                    alt="Mystery Snap preview"
                    className="send-snap-mini-thumb"
                  />
                )}
                <div className="send-snap-mini-meta">
                  <strong>Blind Reveal Puzzle</strong>
                  <span>
                    {gridInfo.actualCount} pieces ({gridInfo.cols}×{gridInfo.rows}) · Reference
                    Peek hidden until solved
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  disabled={pickingPhoto || sending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Change
                </button>
              </div>
            )}

            {/* 1. Privacy & Access Control Selector */}
            <div className="snap-field-group">
              <span className="snap-field-label">Who can open this Snap?</span>
              <div className="snap-visibility-grid" role="radiogroup" aria-label="Snap privacy mode">
                <button
                  type="button"
                  id="btn-vis-friends"
                  role="radio"
                  aria-checked={visibility === 'friends_only'}
                  className={`snap-vis-card${visibility === 'friends_only' ? ' is-active' : ''}`}
                  onClick={() => setVisibility('friends_only')}
                >
                  <Users size={16} />
                  <strong>Friends Only</strong>
                  <span>Locked to chosen accounts</span>
                </button>
                <button
                  type="button"
                  id="btn-vis-invite"
                  role="radio"
                  aria-checked={visibility === 'invite_link'}
                  className={`snap-vis-card${visibility === 'invite_link' ? ' is-active' : ''}`}
                  onClick={() => setVisibility('invite_link')}
                >
                  <UserPlus size={16} />
                  <strong>Snap Invite</strong>
                  <span>Friend invite + Snap</span>
                </button>
                <button
                  type="button"
                  id="btn-vis-passcode"
                  role="radio"
                  aria-checked={visibility === 'passcode_link'}
                  className={`snap-vis-card${visibility === 'passcode_link' ? ' is-active' : ''}`}
                  onClick={() => setVisibility('passcode_link')}
                >
                  <KeyRound size={16} />
                  <strong>Passcode Link</strong>
                  <span>AES-256 encrypted link</span>
                </button>
                <button
                  type="button"
                  id="btn-vis-public"
                  role="radio"
                  aria-checked={visibility === 'public_link'}
                  className={`snap-vis-card${visibility === 'public_link' ? ' is-active' : ''}`}
                  onClick={() => setVisibility('public_link')}
                >
                  <Globe size={16} />
                  <strong>Public Link</strong>
                  <span>Anyone with link</span>
                </button>
              </div>
            </div>

            {/* Conditional Privacy Options */}
            {visibility === 'friends_only' && (
              <div className="snap-privacy-panel">
                {acceptedFriends.length === 0 ? (
                  <div className="snap-empty-friends">
                    <p>You haven’t added any friends yet. Try Snap Invite to send a puzzle & invite together!</p>
                    <button
                      type="button"
                      className="btn-secondary-soft"
                      onClick={() => {
                        onClose();
                        onOpenFriendsTab();
                      }}
                    >
                      <Users size={14} />
                      <span>Add Friends in Inbox</span>
                    </button>
                  </div>
                ) : (
                  <div className="snap-friend-picker">
                    {acceptedFriends.map((friend) => {
                      const picked = selectedFriendUids.includes(friend.uid);
                      return (
                        <button
                          key={friend.uid}
                          type="button"
                          className={`snap-friend-chip${picked ? ' is-selected' : ''}`}
                          onClick={() => toggleFriend(friend.uid)}
                          aria-pressed={picked}
                        >
                          <span className="snap-friend-check">
                            {picked ? <Check size={12} /> : null}
                          </span>
                          <span>{friend.displayName}</span>
                          {friend.handle && <small>@{friend.handle}</small>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {visibility === 'invite_link' && (
              <div className="snap-privacy-panel">
                {!senderProfile.handle ? (
                  <div className="snap-empty-friends">
                    <p>
                      Claim your <strong>@handle</strong> first so friends who open this Snap
                      Invite automatically connect with you.
                    </p>
                    <button
                      type="button"
                      id="btn-invite-claim-handle"
                      className="btn-secondary-soft"
                      onClick={() => setHandleStepSkipped(false)}
                    >
                      <AtSign size={14} />
                      <span>Claim @handle</span>
                    </button>
                  </div>
                ) : (
                  <div className="snap-invite-info">
                    <UserPlus size={16} />
                    <span>
                      Bundles this Mystery Snap with your <strong>@{senderProfile.handle}</strong>{' '}
                      friend invite. When they sign in with Google, you instantly become friends and
                      the puzzle opens right away.
                    </span>
                  </div>
                )}
              </div>
            )}

            {visibility === 'passcode_link' && (
              <div className="snap-privacy-panel">
                <div className="snap-passcode-row">
                  <div className="snap-input-wrap">
                    <Lock size={14} className="snap-input-icon" />
                    <input
                      type={showPasscode ? 'text' : 'password'}
                      id="input-snap-passcode"
                      className="snap-text-input has-icon"
                      placeholder="Secret passcode (4–32 chars)"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      maxLength={32}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="snap-input-eye"
                      onClick={() => setShowPasscode((v) => !v)}
                      aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                    >
                      {showPasscode ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  id="input-snap-passcode-hint"
                  className="snap-text-input"
                  placeholder="Optional passcode hint (e.g. Our dog's name)"
                  value={passcodeHint}
                  onChange={(e) => setPasscodeHint(e.target.value)}
                  maxLength={100}
                />
              </div>
            )}

            {/* 2. Piece Count (Quick Snap to Challenge) */}
            <div className="snap-field-group">
              <div className="snap-field-row">
                <span className="snap-field-label">Puzzle Size</span>
                <span className="grid-readout mono-num">
                  {gridInfo.actualCount} pcs · {gridInfo.cols}×{gridInfo.rows}
                </span>
              </div>
              <div className="snap-size-row">
                {SNAP_PIECE_PRESETS.map((preset) => (
                  <button
                    key={preset.count}
                    type="button"
                    id={`btn-snap-size-${preset.count}`}
                    className={`snap-size-chip${targetPieces === preset.count ? ' is-active' : ''}`}
                    onClick={() => setTargetPieces(preset.count)}
                  >
                    <strong className="mono-num">{preset.label}</strong>
                    <span>{preset.tag}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 3. Teaser & Secret Caption */}
            <div className="snap-field-group">
              <input
                type="text"
                id="input-snap-teaser"
                className="snap-text-input"
                placeholder="Teaser on envelope (optional, e.g. Guess where we landed ✈️)"
                value={teaserHint}
                onChange={(e) => setTeaserHint(e.target.value)}
                maxLength={120}
              />
              <input
                type="text"
                id="input-snap-secret-caption"
                className="snap-text-input"
                placeholder="Secret note revealed at 100% (optional)"
                value={secretCaption}
                onChange={(e) => setSecretCaption(e.target.value)}
                maxLength={280}
              />
            </div>

            {/* 4. Modifiers & Expiry */}
            <div className="snap-options-row">
              <label className="snap-checkbox-pill">
                <input
                  type="checkbox"
                  checked={rotationEnabled}
                  onChange={(e) => setRotationEnabled(e.target.checked)}
                />
                <span>90° Spin</span>
              </label>
              <label className="snap-checkbox-pill">
                <input
                  type="checkbox"
                  checked={allowBlurHint}
                  onChange={(e) => setAllowBlurHint(e.target.checked)}
                />
                <span>Allow 1 blurry hint</span>
              </label>
              <div className="snap-expiry-pills" role="group" aria-label="Auto-expire">
                {(
                  [
                    { id: '24h', label: '24h' },
                    { id: '7d', label: '7d' },
                    { id: 'never', label: 'Keep' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`snap-expiry-btn${expiry === opt.id ? ' is-active' : ''}`}
                    onClick={() => setExpiry(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="studio-alert is-error" role="alert">
                <span>{error}</span>
              </div>
            )}

            <div className="send-snap-footer">
              <button
                type="button"
                className="btn-secondary-soft"
                onClick={onClose}
                disabled={sending}
              >
                Cancel
              </button>
              <button
                type="button"
                id="btn-confirm-send-snap"
                className="btn-primary-warm"
                onClick={() => void handleSend()}
                disabled={
                  sending ||
                  pickingPhoto ||
                  !effectiveBlob ||
                  (visibility === 'invite_link' && !senderProfile.handle)
                }
              >
                <Send size={15} />
                <span>
                  {sending
                    ? visibility === 'passcode_link'
                      ? 'Encrypting & Sending…'
                      : 'Creating Snap…'
                    : visibility === 'invite_link'
                      ? 'Create Snap Invite'
                      : replyTarget && isReplyFlow
                        ? `Send Back to ${replyTarget.name}`
                        : replyTarget && visibility === 'friends_only'
                          ? `Send to ${replyTarget.name}`
                          : 'Create Mystery Snap'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
