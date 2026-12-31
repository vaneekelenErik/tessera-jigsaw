import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  AtSign,
  Camera,
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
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
import { useI18n, type TranslationKey } from '../i18n/I18nContext';
import { computeAspectGrid } from '../engine/grid';
import { ingestImageBlob, validateImageFile } from '../engine/imageIngestion';
import { createMysterySnap, SNAP_PHOTO_ENCODE_OPTIONS } from '../storage/snaps';
import { encodeCloudPhotoBytes, type EncodedCloudPhoto } from '../storage/photoStorage';
import {
  claimUserHandle,
  getFriendPeerInfo,
  getOrCreateFriendInviteToken,
  isValidHandle,
} from '../storage/friends';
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
  variant?: 'modal' | 'inline';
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
  initialPieceCount?: number;
  initialRotationEnabled?: boolean;
  onProfileUpdated?: (next: PublicUserProfile) => void;
  onClose: () => void;
  onOpenFriendsTab: () => void;
  onOpenInboxTab?: () => void;
  onSnapCreated?: (snap: MysterySnapDoc) => void;
}

const SNAP_PIECE_PRESETS: ReadonlyArray<{ count: number; label: string; tagKey: TranslationKey }> = [
  { count: 6, label: '6', tagKey: 'sendSnap.sizePreset6' },
  { count: 9, label: '9', tagKey: 'sendSnap.sizePreset9' },
  { count: 12, label: '12', tagKey: 'sendSnap.sizePreset12' },
  { count: 24, label: '24', tagKey: 'sendSnap.sizePreset24' },
  { count: 50, label: '50', tagKey: 'sendSnap.sizePreset50' },
];

function pickClosestSnapPreset(count?: number): number {
  if (!count || count > 50) return 9;
  let best = 9;
  let minDiff = Infinity;
  for (const p of SNAP_PIECE_PRESETS) {
    const diff = Math.abs(p.count - count);
    if (diff < minDiff) {
      minDiff = diff;
      best = p.count;
    }
  }
  return best;
}

export function SendSnapModal({
  isOpen,
  variant = 'modal',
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
  initialPieceCount,
  initialRotationEnabled,
  onProfileUpdated,
  onClose,
  onOpenFriendsTab,
  onOpenInboxTab,
  onSnapCreated,
}: SendSnapModalProps) {
  const isInline = variant === 'inline';
  const { locale, t, localizeError } = useI18n();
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
        : 'passcode_link'
  );
  const [selectedFriendUids, setSelectedFriendUids] = useState<string[]>(
    targetIsAcceptedFriend && targetUid
      ? [targetUid]
      : acceptedFriends.length === 1 && !replyTarget
        ? [acceptedFriends[0].uid]
        : []
  );
  const [targetPieces, setTargetPieces] = useState<number>(() =>
    pickClosestSnapPreset(initialPieceCount)
  );
  const [rotationEnabled, setRotationEnabled] = useState<boolean>(Boolean(initialRotationEnabled));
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

  // Reset transient state and inherit studio piece/rotation defaults whenever modal opens freshly
  useEffect(() => {
    if (isOpen) {
      setCreatedResult(null);
      setError(null);
      setCopied(false);
      setLocalPhoto(null);
      setHandleStepSkipped(false);
      setHandleClaimError(null);
      if (initialPieceCount !== undefined) {
        setTargetPieces(pickClosestSnapPreset(initialPieceCount));
      }
      if (initialRotationEnabled !== undefined) {
        setRotationEnabled(initialRotationEnabled);
      }
    }
  }, [isOpen, initialPieceCount, initialRotationEnabled]);

  // Sync recipient & default privacy whenever target friend / modal open state changes
  useEffect(() => {
    if (!isOpen) return;
    if (targetIsAcceptedFriend && targetUid) {
      setVisibility('friends_only');
      setSelectedFriendUids([targetUid]);
    } else if (replyTarget) {
      setVisibility('passcode_link');
      setSelectedFriendUids([]);
    } else if (acceptedFriends.length > 0) {
      setVisibility('friends_only');
      setSelectedFriendUids((prev) => {
        const validPrev = prev.filter((id) => acceptedFriends.some((f) => f.uid === id));
        if (validPrev.length > 0) return validPrev;
        return acceptedFriends.length === 1 ? [acceptedFriends[0].uid] : [];
      });
    } else if (visibility === 'friends_only') {
      setVisibility('passcode_link');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, targetUid, targetIsAcceptedFriend, replyTarget, acceptedFriends.length]);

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

  // Pre-compress the photo in the background while the user picks friends / teaser / size
  const preEncodedRef = useRef<{ blob: Blob; promise: Promise<EncodedCloudPhoto> } | null>(null);
  const preFetchedTokenRef = useRef<{ uid: string; promise: Promise<string> } | null>(null);

  useEffect(() => {
    if (!isOpen || !effectiveBlob) {
      preEncodedRef.current = null;
      return;
    }
    if (preEncodedRef.current?.blob === effectiveBlob) return;
    const promise = encodeCloudPhotoBytes(effectiveBlob, SNAP_PHOTO_ENCODE_OPTIONS);
    // Attach silent catch so an unawaited background rejection never logs unhandledrejection
    promise.catch(() => {});
    preEncodedRef.current = { blob: effectiveBlob, promise };
  }, [isOpen, effectiveBlob]);

  useEffect(() => {
    if (!isOpen || !senderProfile?.handle) return;
    if (preFetchedTokenRef.current?.uid === senderProfile.uid) return;
    const promise = getOrCreateFriendInviteToken(senderProfile);
    promise.catch(() => {});
    preFetchedTokenRef.current = { uid: senderProfile.uid, promise };
  }, [isOpen, senderProfile]);

  const prevInlineBlobRef = useRef<Blob | null>(imageBlob);
  useEffect(() => {
    if (!isInline) return;
    if (prevInlineBlobRef.current !== imageBlob) {
      prevInlineBlobRef.current = imageBlob;
      setCreatedResult(null);
      setError(null);
      setCopied(false);
    }
  }, [isInline, imageBlob]);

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
      setError(localizeError(err, 'studio.readImageError'));
    } finally {
      setPickingPhoto(false);
    }
  };

  const toggleFriend = (uid: string) => {
    setSelectedFriendUids((prev) => {
      if (prev.includes(uid)) return prev.filter((id) => id !== uid);
      if (prev.length >= 7) {
        setError(t('sendSnap.maxFriendsErr'));
        return prev;
      }
      setError(null);
      return [...prev, uid];
    });
  };

  const handleSend = async () => {
    setError(null);
    if (!effectiveBlob) {
      setError(t('sendSnap.noPhotoErr'));
      return;
    }
    if (visibility === 'friends_only' && selectedFriendUids.length === 0) {
      setError(t('sendSnap.noFriendSelectedErr'));
      return;
    }
    if (visibility === 'invite_link' && !senderProfile.handle) {
      setError(t('sendSnap.noHandleErr'));
      return;
    }
    if (visibility === 'passcode_link' && passcode.trim().length < 4) {
      setError(t('sendSnap.passcodeShortErr'));
      return;
    }

    setSending(true);
    try {
      const recipientNames = selectedFriendUids.map(
        (uid) => acceptedFriends.find((f) => f.uid === uid)?.displayName ?? t('common.friend')
      );

      const preEncodedPhoto =
        preEncodedRef.current?.blob === effectiveBlob ? preEncodedRef.current.promise : undefined;
      const preFetchedInviteToken =
        visibility === 'invite_link' && preFetchedTokenRef.current?.uid === senderProfile.uid
          ? preFetchedTokenRef.current.promise
          : undefined;

      const res = await createMysterySnap({
        sender: senderProfile,
        imageBlob: effectiveBlob,
        preEncodedPhoto,
        preFetchedInviteToken,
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
        locale,
      });

      setCreatedResult({
        snap: res.snap,
        shareUrl: res.shareUrl,
        usedPasscode: visibility === 'passcode_link' ? passcode.trim() : '',
      });
      onSnapCreated?.(res.snap);
    } catch (err) {
      preEncodedRef.current = null;
      preFetchedTokenRef.current = null;
      setError(localizeError(err, 'sendSnap.sendFailedErr'));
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
        ? t('sendSnap.shareTextInvite', {
            handle: senderProfile.handle || senderProfile.displayName.trim().split(/\s+/)[0] || '',
            count: createdResult.snap.pieceCount,
          })
        : createdResult.snap.visibility === 'passcode_link'
          ? t('sendSnap.shareTextPasscode', { count: createdResult.snap.pieceCount })
          : t('sendSnap.shareTextPublic', { count: createdResult.snap.pieceCount });
    try {
      await navigator.share({
        title:
          createdResult.snap.visibility === 'invite_link'
            ? t('sendSnap.shareTitleInvite')
            : t('sendSnap.shareTitleDefault'),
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
      setHandleClaimError(t('sendSnap.handleInvalid'));
      return;
    }
    setHandleClaimBusy(true);
    try {
      const updated = await claimUserHandle(user, handleDraft);
      onProfileUpdated?.(updated);
      setHandleDraft(updated.handle);
    } catch (err) {
      setHandleClaimError(localizeError(err, 'profile.handleSaveError'));
    } finally {
      setHandleClaimBusy(false);
    }
  };

  const handleSendAnother = () => {
    setCreatedResult(null);
    setTeaserHint('');
    setSecretCaption('');
    setPasscode('');
    setPasscodeHint('');
    setError(null);
    setCopied(false);
  };

  const panelContent = (
    <>
      {!isInline && (
        <>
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
        </>
      )}

      {isInline ? (
        <div className="config-header">
          {needsOneTimeHandle ? <AtSign size={17} /> : <Send size={17} />}
          <h2>
            {createdResult
              ? createdResult.snap.visibility === 'friends_only'
                ? t('sendSnap.titleSentDirect')
                : t('sendSnap.titleReady')
              : needsOneTimeHandle
                ? t('sendSnap.titleHandle')
                : t('sendSnap.inlineHeaderTitle')}
          </h2>
        </div>
      ) : (
        <div className="send-snap-header">
          <div className="send-snap-title-wrap">
            <span className="send-snap-badge">
              {needsOneTimeHandle ? (
                <>
                  <AtSign size={13} /> {t('sendSnap.badgeOneTime')}
                </>
              ) : (
                <>
                  <Sparkles size={13} />{' '}
                  {replyTarget
                    ? isReplyFlow
                      ? t('sendSnap.badgeReplying', { name: replyTarget.name })
                      : t('sendSnap.badgeTo', { name: replyTarget.name })
                    : t('sendSnap.badgeDefault')}
                </>
              )}
            </span>
            <h2>
              {createdResult
                ? createdResult.snap.visibility === 'friends_only'
                  ? t('sendSnap.titleSentDirect')
                  : t('sendSnap.titleReady')
                : needsOneTimeHandle
                  ? t('sendSnap.titleHandle')
                  : replyTarget && isReplyFlow
                    ? t('sendSnap.titleReply', { name: replyTarget.name })
                    : replyTarget
                      ? t('sendSnap.titleToFriend', { name: replyTarget.name })
                      : t('sendSnap.titleDefault')}
            </h2>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={sending || handleClaimBusy}
            aria-label={t('common.close')}
          >
            <X size={18} />
          </button>
        </div>
      )}

      {createdResult ? (
        <div className="send-snap-success">
          <div className="send-snap-success-icon">
            {createdResult.snap.visibility === 'friends_only' ? (
              <Send size={24} />
            ) : (
              <ShieldCheck size={28} />
            )}
          </div>

          {createdResult.snap.visibility === 'friends_only' ? (
            <>
              <div
                className="snap-delivered-recipients"
                aria-label={t('sendSnap.deliveredToAria')}
              >
                {createdResult.snap.recipientNames.map((name, i) => (
                  <span key={`${name}-${i}`} className="snap-delivered-chip">
                    <Check size={12} />
                    <span>{name}</span>
                  </span>
                ))}
              </div>
              <p className="send-snap-success-copy">{t('sendSnap.successFriendsDirect')}</p>
            </>
          ) : createdResult.snap.visibility === 'invite_link' ? (
            <p className="send-snap-success-copy">
              {t('sendSnap.successInvite', { count: createdResult.snap.pieceCount })}
            </p>
          ) : createdResult.snap.visibility === 'passcode_link' ? (
            <>
              <p className="send-snap-success-copy">{t('sendSnap.successPasscode')}</p>
              <div className="snap-passcode-summary">
                <span>{t('sendSnap.secretPasscodeLabel')}</span>
                <strong className="mono-num">{createdResult.usedPasscode}</strong>
              </div>
            </>
          ) : (
            <p className="send-snap-success-copy">
              {t('sendSnap.successPublic', { count: createdResult.snap.pieceCount })}
            </p>
          )}

          {createdResult.snap.visibility !== 'friends_only' && (
            <div className="snap-share-url-box">
              <input
                type="text"
                readOnly
                value={createdResult.shareUrl}
                className="snap-share-url-input mono-num"
                aria-label={t('sendSnap.shareUrlAria')}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                id="btn-copy-snap-url"
                className="btn-secondary-soft"
                onClick={() => void handleCopyLink()}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                <span>{copied ? t('common.copied') : t('common.copy')}</span>
              </button>
            </div>
          )}

          <div className="send-snap-footer">
            {createdResult.snap.visibility === 'friends_only' ? (
              <>
                {onOpenInboxTab && (
                  <button
                    type="button"
                    id="btn-direct-snap-inbox"
                    className="btn-secondary-soft"
                    onClick={onOpenInboxTab}
                  >
                    {t('sendSnap.viewInboxBtn')}
                  </button>
                )}
                {isInline ? (
                  <button
                    type="button"
                    id="btn-inline-send-another"
                    className="btn-primary-warm"
                    onClick={handleSendAnother}
                  >
                    <Send size={15} />
                    <span>{t('sendSnap.sendAnotherBtn')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    id="btn-direct-snap-done"
                    className="btn-primary-warm"
                    onClick={onClose}
                  >
                    <Check size={15} />
                    <span>{t('common.done')}</span>
                  </button>
                )}
              </>
            ) : (
              <>
                {isInline ? (
                  <button
                    type="button"
                    id="btn-inline-send-another"
                    className="btn-secondary-soft"
                    onClick={handleSendAnother}
                  >
                    {t('sendSnap.sendAnotherBtn')}
                  </button>
                ) : (
                  <button type="button" className="btn-secondary-soft" onClick={onClose}>
                    {t('common.done')}
                  </button>
                )}
                <button
                  type="button"
                  id="btn-native-share-snap"
                  className="btn-primary-warm"
                  onClick={() => void handleNativeShare()}
                >
                  <Share2 size={15} />
                  <span>
                    {createdResult.snap.visibility === 'invite_link'
                      ? t('sendSnap.shareSnapInviteBtn')
                      : t('sendSnap.shareLinkBtn')}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : needsOneTimeHandle ? (
          <form
            id="form-snap-onetime-handle"
            className="send-snap-body"
            onSubmit={(e) => void handleClaimAndContinue(e)}
          >
            <div className="snap-handle-onboard-box">
              <p className="snap-handle-onboard-copy">{t('sendSnap.handleOnboardCopy')}</p>

              <div className="snap-input-wrap">
                <AtSign size={15} className="snap-input-icon" />
                <input
                  type="text"
                  id="input-snap-claim-handle"
                  className="snap-text-input has-icon"
                  placeholder={t('profile.handlePlaceholder')}
                  value={handleDraft}
                  onChange={(e) => setHandleDraft(e.target.value)}
                  maxLength={24}
                  autoFocus
                  autoComplete="off"
                />
              </div>

              <span className="snap-handle-hint">{t('sendSnap.handleHint')}</span>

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
                {t('sendSnap.skipForNow')}
              </button>
              <button
                type="submit"
                id="btn-claim-onetime-handle"
                className="btn-primary-warm"
                disabled={handleClaimBusy || !handleDraft.trim()}
              >
                <Check size={15} />
                <span>{handleClaimBusy ? t('sendSnap.claiming') : t('sendSnap.claimContinue')}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="send-snap-body">
            {/* Photo Step (modal only): inline mode uses the shared Studio photo dropzone/preview */}
            {!isInline && (!effectiveBlob ? (
              <div id="reply-photo-picker" className="reply-photo-picker">
                <div className="reply-photo-picker-copy">
                  <strong>
                    {pickingPhoto
                      ? t('sendSnap.preparingPhoto')
                      : replyTarget
                        ? t('sendSnap.chooseForFriend', { name: replyTarget.name })
                        : t('sendSnap.choosePhotoHeading')}
                  </strong>
                  <span>{t('sendSnap.blindCutDesc', { count: gridInfo.actualCount })}</span>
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
                    <span>{t('studio.takePhoto')}</span>
                  </button>
                  <button
                    type="button"
                    id="btn-reply-choose-photo"
                    className="btn-secondary-soft"
                    disabled={pickingPhoto}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={15} />
                    <span>{t('studio.choosePhoto')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="send-snap-preview-strip">
                {effectivePreviewUrl && (
                  <img
                    src={effectivePreviewUrl}
                    alt={t('sendSnap.previewAlt')}
                    className="send-snap-mini-thumb"
                  />
                )}
                <div className="send-snap-mini-meta">
                  <strong>{t('sendSnap.blindTitle')}</strong>
                  <span>
                    {t('sendSnap.blindSub', {
                      count: gridInfo.actualCount,
                      cols: gridInfo.cols,
                      rows: gridInfo.rows,
                    })}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  disabled={pickingPhoto || sending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t('common.change')}
                </button>
              </div>
            ))}

            {/* 1. Privacy & Access Control Selector — Private vs Shareable Links */}
            <div className="snap-field-group">
              <span className="snap-field-label">{t('sendSnap.whoCanOpen')}</span>
              <div className="snap-vis-groups" role="radiogroup" aria-label={t('sendSnap.privacyAria')}>
                <div className="snap-vis-group">
                  <span className="snap-vis-group-eyebrow">
                    <Lock size={11} />
                    <span>{t('sendSnap.groupPrivate')}</span>
                  </span>
                  <div className="snap-visibility-grid">
                    <button
                      type="button"
                      id="btn-vis-friends"
                      role="radio"
                      aria-checked={visibility === 'friends_only'}
                      className={`snap-vis-card${visibility === 'friends_only' ? ' is-active' : ''}${acceptedFriends.length === 0 ? ' is-muted' : ''}`}
                      onClick={() => setVisibility('friends_only')}
                    >
                      <Users size={16} />
                      <strong>{t('sendSnap.visFriendsTitle')}</strong>
                      <span>
                        {acceptedFriends.length === 0
                          ? t('sendSnap.visFriendsSubNoFriends')
                          : t('sendSnap.visFriendsSub')}
                      </span>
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
                      <strong>{t('sendSnap.visPasscodeTitle')}</strong>
                      <span>{t('sendSnap.visPasscodeSub')}</span>
                    </button>
                  </div>
                </div>

                <div className="snap-vis-group">
                  <span className="snap-vis-group-eyebrow">
                    <Link2 size={11} />
                    <span>{t('sendSnap.groupShareable')}</span>
                  </span>
                  <div className="snap-visibility-grid">
                    <button
                      type="button"
                      id="btn-vis-invite"
                      role="radio"
                      aria-checked={visibility === 'invite_link'}
                      className={`snap-vis-card${visibility === 'invite_link' ? ' is-active' : ''}`}
                      onClick={() => setVisibility('invite_link')}
                    >
                      <UserPlus size={16} />
                      <strong>{t('sendSnap.visInviteTitle')}</strong>
                      <span>{t('sendSnap.visInviteSub')}</span>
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
                      <strong>{t('sendSnap.visPublicTitle')}</strong>
                      <span>{t('sendSnap.visPublicSub')}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Conditional Privacy Options */}
            {visibility === 'friends_only' && (
              <div className="snap-privacy-panel">
                {acceptedFriends.length === 0 ? (
                  <div className="snap-empty-friends">
                    <p>{t('sendSnap.noFriendsYet')}</p>
                    <button
                      type="button"
                      className="btn-secondary-soft"
                      onClick={() => {
                        onClose();
                        onOpenFriendsTab();
                      }}
                    >
                      <Users size={14} />
                      <span>{t('sendSnap.addFriendsInInbox')}</span>
                    </button>
                  </div>
                ) : (
                  <div className="snap-friend-picker-wrap">
                    <div className="snap-friend-picker-head">
                      <span className="snap-friend-picker-hint">
                        {selectedFriendUids.length > 0
                          ? t('sendSnap.selectedFriendsCount', {
                              count: selectedFriendUids.length,
                            })
                          : t('sendSnap.pickFriendsHint')}
                      </span>
                      {acceptedFriends.length > 1 && (
                        <button
                          type="button"
                          id="btn-toggle-all-friends"
                          className="snap-friend-select-all"
                          onClick={() => {
                            const maxSelectable = acceptedFriends.slice(0, 7).map((f) => f.uid);
                            const allPicked = maxSelectable.every((id) =>
                              selectedFriendUids.includes(id)
                            );
                            setError(null);
                            setSelectedFriendUids(allPicked ? [] : maxSelectable);
                          }}
                        >
                          {acceptedFriends
                            .slice(0, 7)
                            .every((f) => selectedFriendUids.includes(f.uid))
                            ? t('sendSnap.clearSelection')
                            : t('sendSnap.selectAllFriends')}
                        </button>
                      )}
                    </div>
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
                  </div>
                )}
              </div>
            )}

            {visibility === 'invite_link' && (
              <div className="snap-privacy-panel snap-invite-stack">
                {!senderProfile.handle ? (
                  <div className="snap-empty-friends">
                    <p>{t('sendSnap.inviteNeedHandle')}</p>
                    <button
                      type="button"
                      id="btn-invite-claim-handle"
                      className="btn-secondary-soft"
                      onClick={() => setHandleStepSkipped(false)}
                    >
                      <AtSign size={14} />
                      <span>{t('sendSnap.claimHandleBtn')}</span>
                    </button>
                  </div>
                ) : (
                  <div className="snap-invite-info">
                    <UserPlus size={16} />
                    <span>{t('sendSnap.inviteInfo', { handle: senderProfile.handle })}</span>
                  </div>
                )}
                <div className="snap-invite-privacy-warn" role="note">
                  <AlertTriangle size={15} />
                  <span>{t('sendSnap.inviteNotPrivateWarning')}</span>
                </div>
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
                      placeholder={t('sendSnap.passcodePlaceholder')}
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      maxLength={32}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="snap-input-eye"
                      onClick={() => setShowPasscode((v) => !v)}
                      aria-label={
                        showPasscode ? t('sendSnap.hidePasscodeAria') : t('sendSnap.showPasscodeAria')
                      }
                    >
                      {showPasscode ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  id="input-snap-passcode-hint"
                  className="snap-text-input"
                  placeholder={t('sendSnap.passcodeHintPlaceholder')}
                  value={passcodeHint}
                  onChange={(e) => setPasscodeHint(e.target.value)}
                  maxLength={100}
                />
              </div>
            )}

            {/* 2. Piece Count (Quick Snap to Challenge) */}
            <div className="snap-field-group">
              <div className="snap-field-row">
                <span className="snap-field-label">{t('sendSnap.puzzleSize')}</span>
                <span className="grid-readout mono-num">
                  {gridInfo.actualCount} {t('common.pcsShort')} · {gridInfo.cols}×{gridInfo.rows}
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
                    <span>{t(preset.tagKey)}</span>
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
                placeholder={t('sendSnap.teaserPlaceholder')}
                value={teaserHint}
                onChange={(e) => setTeaserHint(e.target.value)}
                maxLength={120}
              />
              <input
                type="text"
                id="input-snap-secret-caption"
                className="snap-text-input"
                placeholder={t('sendSnap.captionPlaceholder')}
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
                <span>{t('common.spin90')}</span>
              </label>
              <label className="snap-checkbox-pill">
                <input
                  type="checkbox"
                  checked={allowBlurHint}
                  onChange={(e) => setAllowBlurHint(e.target.checked)}
                />
                <span>{t('sendSnap.allowBlurHint')}</span>
              </label>
              <div className="snap-expiry-pills" role="group" aria-label={t('sendSnap.expiryAria')}>
                {(
                  [
                    { id: '24h', label: t('sendSnap.expiry24h') },
                    { id: '7d', label: t('sendSnap.expiry7d') },
                    { id: 'never', label: t('sendSnap.expiryNever') },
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

            <div className={`send-snap-footer${isInline ? ' is-inline' : ''}`}>
              {!isInline && (
                <button
                  type="button"
                  className="btn-secondary-soft"
                  onClick={onClose}
                  disabled={sending}
                >
                  {t('common.cancel')}
                </button>
              )}
              <button
                type="button"
                id="btn-confirm-send-snap"
                className={isInline ? 'btn-start-puzzle' : 'btn-primary-warm'}
                onClick={() => void handleSend()}
                disabled={
                  sending ||
                  pickingPhoto ||
                  !effectiveBlob ||
                  (visibility === 'friends_only' && selectedFriendUids.length === 0) ||
                  (visibility === 'invite_link' && !senderProfile.handle)
                }
              >
                <Send size={isInline ? 17 : 15} />
                <span>
                  {(() => {
                    if (sending) {
                      if (visibility === 'passcode_link') return t('sendSnap.encryptingSending');
                      if (visibility === 'friends_only') return t('sendSnap.sendingDirect');
                      return t('sendSnap.creatingSnap');
                    }
                    if (!effectiveBlob && isInline) {
                      return t('sendSnap.choosePhotoToSendBtn');
                    }
                    if (visibility === 'friends_only') {
                      if (selectedFriendUids.length === 0) {
                        return t('sendSnap.selectFriendsBtn');
                      }
                      if (selectedFriendUids.length === 1) {
                        const singleName =
                          acceptedFriends.find((f) => f.uid === selectedFriendUids[0])
                            ?.displayName ||
                          replyTarget?.name ||
                          t('common.friend');
                        if (replyTarget && isReplyFlow && selectedFriendUids[0] === replyTarget.uid) {
                          return t('sendSnap.sendBackBtn', { name: singleName });
                        }
                        return t('sendSnap.sendToBtn', { name: singleName });
                      }
                      return t('sendSnap.sendToCountBtn', { count: selectedFriendUids.length });
                    }
                    if (visibility === 'invite_link') return t('sendSnap.createSnapInviteBtn');
                    if (replyTarget && isReplyFlow) {
                      return t('sendSnap.sendBackBtn', { name: replyTarget.name });
                    }
                    return t('sendSnap.createMysterySnapBtn');
                  })()}
                </span>
              </button>
            </div>
          </div>
        )}
    </>
  );

  if (isInline) {
    return <div className="config-panel send-snap-inline-panel">{panelContent}</div>;
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('sendSnap.dialogAria')}
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending && !handleClaimBusy) onClose();
      }}
    >
      <div className="send-snap-modal">{panelContent}</div>
    </div>
  );
}
