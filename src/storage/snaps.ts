import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  decryptSnapPayload,
  encryptSnapPayload,
  generateSnapId,
} from '../engine/snapCrypto';
import { encodeCloudPhotoBytes, type EncodedCloudPhoto } from './photoStorage';
import { getOrCreateFriendInviteToken } from './friends';
import {
  NO_EXPIRY_SENTINEL,
  type MysterySnapDoc,
  type PublicUserProfile,
  type SnapAttemptRecord,
  type SnapExpiryOption,
  type SnapVisibility,
  type SolvedSnapRecord,
} from '../types/social';

// Snaps are 6-50 pieces: 1600px <= 380 KB keeps mobile uploads 2-3x faster with crisp detail
export const SNAP_PHOTO_ENCODE_OPTIONS = {
  maxEdge: 1600,
  maxBytes: 380_000,
} as const;

export interface CreateMysterySnapInput {
  sender: PublicUserProfile;
  imageBlob: Blob;
  preEncodedPhoto?: Promise<EncodedCloudPhoto> | EncodedCloudPhoto;
  preFetchedInviteToken?: Promise<string> | string;
  visibility: SnapVisibility;
  recipientIds?: string[];
  recipientNames?: string[];
  rows: number;
  cols: number;
  rotationEnabled: boolean;
  allowBlurHint: boolean;
  teaserHint: string;
  secretCaption: string;
  passcode?: string;
  passcodeHint?: string;
  expiry: SnapExpiryOption;
  locale?: 'en' | 'nl';
}

const EXPIRY_MS: Record<SnapExpiryOption, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  never: 0,
};

export function isSnapExpired(snap: MysterySnapDoc, now = Date.now()): boolean {
  return snap.expiresAt < NO_EXPIRY_SENTINEL && now > snap.expiresAt;
}

function buildShareQuery(inviteToken?: string, locale?: 'en' | 'nl'): string {
  const params = new URLSearchParams();
  if (inviteToken) params.set('invite', inviteToken);
  if (locale) params.set('l', locale);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

const CANONICAL_SHARE_ORIGIN = 'https://playtessera.cloud.run';

export function getShareOrigin(): string {
  if (typeof window === 'undefined') return CANONICAL_SHARE_ORIGIN;
  const { hostname, origin } = window.location;
  if (hostname.endsWith('.run.app') || hostname.endsWith('.cloud.run')) {
    return CANONICAL_SHARE_ORIGIN;
  }
  return origin;
}

export function buildSnapShareUrl(
  snapId: string,
  inviteToken?: string,
  locale?: 'en' | 'nl'
): string {
  const suffix = buildShareQuery(inviteToken, locale);
  if (typeof window === 'undefined') return `/s/${snapId}${suffix}`;
  return `${getShareOrigin()}/s/${snapId}${suffix}`;
}

export function buildFriendInviteUrl(
  handle: string,
  inviteToken?: string,
  locale?: 'en' | 'nl'
): string {
  const suffix = buildShareQuery(inviteToken, locale);
  if (typeof window === 'undefined') return `/add/${handle}${suffix}`;
  return `${getShareOrigin()}/add/${handle}${suffix}`;
}

/**
 * Compresses the photo (reusing AVIF/WebP pipeline), optionally encrypts photo + secret caption
 * under AES-GCM-256 when `visibility === 'passcode_link'`, and writes `snapPhotos/{id}` + `snaps/{id}`.
 * Plaintext `secretCaption` for non-encrypted snaps is stored ONLY on `snapPhotos/{id}` (never on listable `snaps/{id}`).
 */
export async function createMysterySnap(
  input: CreateMysterySnapInput
): Promise<{ snap: MysterySnapDoc; shareUrl: string }> {
  const {
    sender,
    imageBlob,
    visibility,
    rows,
    cols,
    rotationEnabled,
    allowBlurHint,
    expiry,
  } = input;

  const isFriendsOnly = visibility === 'friends_only';
  // Cap at 7 friends so rules check (1 snapPhoto + 1 handle + up to 7 friendships = 9 lookups <= 10 limit)
  const rawRecipientIds = isFriendsOnly
    ? Array.from(
        new Set(
          (input.recipientIds ?? []).filter((id) => Boolean(id) && id !== sender.uid)
        )
      ).slice(0, 7)
    : [];
  const recipientIds = rawRecipientIds;
  const recipientNames = isFriendsOnly
    ? rawRecipientIds.map((_, idx) => {
        const cleaned = (input.recipientNames?.[idx] ?? 'Friend').trim().slice(0, 60);
        return cleaned.length > 0 ? cleaned : 'Friend';
      })
    : [];

  if (isFriendsOnly && recipientIds.length === 0) {
    throw new Error('Select at least one friend for a Private (Friends Only) Snap.');
  }

  if (visibility === 'invite_link' && !sender.handle) {
    throw new Error('Claim your @handle first so your Snap Invite can automatically connect you as friends.');
  }

  const passcode = (input.passcode ?? '').trim();
  if (visibility === 'passcode_link' && (passcode.length < 4 || passcode.length > 32)) {
    throw new Error('Passcode must be 4–32 characters.');
  }

  const [encoded, inviteToken] = await Promise.all([
    input.preEncodedPhoto
      ? Promise.resolve(input.preEncodedPhoto)
      : encodeCloudPhotoBytes(imageBlob, SNAP_PHOTO_ENCODE_OPTIONS),
    visibility === 'invite_link'
      ? input.preFetchedInviteToken
        ? Promise.resolve(input.preFetchedInviteToken)
        : getOrCreateFriendInviteToken(sender)
      : Promise.resolve(undefined),
  ]);
  const snapId = generateSnapId();
  const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  const now = Date.now();
  const expiresAt = EXPIRY_MS[expiry] > 0 ? now + EXPIRY_MS[expiry] : NO_EXPIRY_SENTINEL;

  const teaserHint = input.teaserHint.trim().slice(0, 120);
  const rawSecretCaption = input.secretCaption.trim().slice(0, 280);
  const passcodeHint =
    visibility === 'passcode_link' ? (input.passcodeHint ?? '').trim().slice(0, 100) : '';

  let storedBytes: Uint8Array = encoded.bytes;
  let isEncrypted = false;
  let photoDocSecretCaption = rawSecretCaption;
  let passcodeVerifier = '';
  let encryptedCaption = '';
  let cryptoSalt = '';
  let cryptoIv = '';
  let captionIv = '';

  if (visibility === 'passcode_link') {
    const encrypted = await encryptSnapPayload({
      passcode,
      photoBytes: encoded.bytes,
      secretCaption: rawSecretCaption,
    });
    storedBytes = encrypted.encryptedPhotoBytes;
    isEncrypted = true;
    photoDocSecretCaption = ''; // Never store plaintext secret caption for passcode-protected snaps
    passcodeVerifier = encrypted.passcodeVerifier;
    encryptedCaption = encrypted.encryptedCaption;
    cryptoSalt = encrypted.cryptoSalt;
    cryptoIv = encrypted.cryptoIv;
    captionIv = encrypted.captionIv;
  }

  if (storedBytes.byteLength > 920_000) {
    throw new Error('Photo is still slightly too large after compression. Try cropping or another photo.');
  }

  const firstNameOnly = sender.displayName.trim().split(/\s+/)[0] || 'Player';
  const publicSenderLabel = sender.handle ? `@${sender.handle}` : firstNameOnly;
  const effectiveSenderName = (
    isFriendsOnly ? sender.displayName.trim() || publicSenderLabel : publicSenderLabel
  ).slice(0, 60);

  const snapDoc: Omit<MysterySnapDoc, 'id'> = {
    senderId: sender.uid,
    senderName: effectiveSenderName,
    senderHandle: sender.handle.slice(0, 24),
    visibility,
    recipientIds,
    recipientNames,
    pieceCount: rows * cols,
    rows,
    cols,
    rotationEnabled,
    allowBlurHint,
    seed,
    imageWidth: encoded.width,
    imageHeight: encoded.height,
    teaserHint,
    isEncrypted,
    passcodeHint,
    passcodeVerifier,
    encryptedCaption,
    cryptoSalt,
    cryptoIv,
    captionIv,
    expiresAt,
    createdAt: now,
  };

  try {
    // Write photo asset (with plaintext secretCaption for non-encrypted modes) first
    await setDoc(doc(db, 'snapPhotos', snapId), {
      snapId,
      senderId: sender.uid,
      visibility,
      recipientIds,
      isEncrypted,
      secretCaption: photoDocSecretCaption,
      mimeType: encoded.mimeType,
      imageBytes: Bytes.fromUint8Array(storedBytes),
      width: encoded.width,
      height: encoded.height,
      createdAt: now,
    });

    await setDoc(doc(db, 'snaps', snapId), snapDoc);
  } catch (err) {
    try {
      await deleteDoc(doc(db, 'snapPhotos', snapId));
    } catch {
      // ignore cleanup error
    }
    handleFirestoreError(err, OperationType.CREATE, `snaps/${snapId}`);
  }

  return {
    snap: { id: snapId, ...snapDoc },
    shareUrl: buildSnapShareUrl(snapId, inviteToken, input.locale),
  };
}

/**
 * Fetches metadata for a Mystery Snap by ID (used when opening a `/s/:id` link or Inbox envelope).
 */
export async function fetchMysterySnapMeta(snapId: string): Promise<MysterySnapDoc | null> {
  const snapRef = doc(db, 'snaps', snapId);
  const docSnap = await getDoc(snapRef);
  if (!docSnap.exists()) return null;
  const data = docSnap.data() as Omit<MysterySnapDoc, 'id'>;
  return { id: docSnap.id, ...data };
}

/**
 * Downloads (and if passcode-protected, decrypts locally via AES-GCM-256) the photo bytes + secret caption.
 */
export async function unlockMysterySnapMedia(
  snap: MysterySnapDoc,
  passcode?: string
): Promise<{ imageBlob: Blob; secretCaption: string; passcodeProof: string }> {
  if (isSnapExpired(snap)) {
    throw new Error('This Mystery Snap has expired and is no longer available.');
  }

  const photoDoc = await getDoc(doc(db, 'snapPhotos', snap.id));
  if (!photoDoc.exists()) {
    throw new Error('This Mystery Snap photo is no longer available.');
  }

  const photoData = photoDoc.data() as {
    mimeType?: string;
    imageBytes?: Bytes;
    isEncrypted?: boolean;
    secretCaption?: string;
  };
  const rawBytes = photoData.imageBytes?.toUint8Array();
  if (!rawBytes || rawBytes.byteLength < 16) {
    throw new Error('Mystery Snap photo data could not be read.');
  }

  const mimeType = photoData.mimeType || 'image/jpeg';

  if (snap.isEncrypted || photoData.isEncrypted) {
    if (!passcode || !passcode.trim()) {
      throw new Error('Please enter the passcode to unlock this Mystery Snap.');
    }
    const decrypted = await decryptSnapPayload({
      passcode,
      encryptedPhotoBytes: rawBytes,
      encryptedCaption: snap.encryptedCaption,
      cryptoSalt: snap.cryptoSalt,
      cryptoIv: snap.cryptoIv,
      captionIv: snap.captionIv,
    });
    const copy = new Uint8Array(decrypted.photoBytes.byteLength);
    copy.set(decrypted.photoBytes);
    return {
      imageBlob: new Blob([copy.buffer], { type: mimeType }),
      secretCaption: decrypted.secretCaption,
      passcodeProof: decrypted.passcodeProof,
    };
  }

  const copy = new Uint8Array(rawBytes.byteLength);
  copy.set(rawBytes);
  return {
    imageBlob: new Blob([copy.buffer], { type: mimeType }),
    secretCaption: photoData.secretCaption || '',
    passcodeProof: '',
  };
}

/**
 * Atomically unsends / deletes a Mystery Snap and its photo asset in a single writeBatch (sender only).
 */
export async function deleteMysterySnap(snapId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'snaps', snapId));
  batch.delete(doc(db, 'snapPhotos', snapId));
  await batch.commit();
}

/**
 * Subscribes to unexpired Snaps sent TO the signed-in user (Inbox).
 * Uses a rolling 5-minute buffer refreshed every 2.5 minutes so long-lived listeners never go stale
 * against Firestore's server `request.time.toMillis()`, and retries with a wider skew buffer on permission-denied.
 */
export function subscribeReceivedSnaps(
  uid: string,
  onUpdate: (snaps: MysterySnapDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const BASE_BUFFER_MS = 5 * 60_000;
  const REFRESH_INTERVAL_MS = 150_000;

  let activeUnsub: Unsubscribe | null = null;
  let refreshTimer: number | null = null;
  let disposed = false;
  let skewBufferMs = BASE_BUFFER_MS;
  let retryCount = 0;

  const attach = () => {
    if (disposed) return;
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }

    const q = query(
      collection(db, 'snaps'),
      where('recipientIds', 'array-contains', uid),
      where('expiresAt', '>', Date.now() + skewBufferMs)
    );

    activeUnsub = onSnapshot(
      q,
      (snapshot) => {
        retryCount = 0;
        const list: MysterySnapDoc[] = [];
        const now = Date.now();
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Omit<MysterySnapDoc, 'id'>;
          if (data) {
            const item: MysterySnapDoc = { id: docSnap.id, ...data };
            if (!isSnapExpired(item, now)) {
              list.push(item);
            }
          }
        });
        list.sort((a, b) => b.createdAt - a.createdAt);
        onUpdate(list);
      },
      (err) => {
        if (disposed) return;
        const code = (err as { code?: string })?.code ?? '';
        // If client clock is behind server time, widen the rolling offset and re-subscribe
        if (code === 'permission-denied' && retryCount < 3) {
          retryCount++;
          skewBufferMs *= 3;
          attach();
          return;
        }
        try {
          handleFirestoreError(err, OperationType.LIST, 'snaps');
        } catch (wrapped) {
          if (onError && wrapped instanceof Error) onError(wrapped);
        }
      }
    );
  };

  attach();
  if (typeof window !== 'undefined') {
    refreshTimer = window.setInterval(() => {
      skewBufferMs = BASE_BUFFER_MS;
      attach();
    }, REFRESH_INTERVAL_MS);
  }

  return () => {
    disposed = true;
    if (refreshTimer !== null) window.clearInterval(refreshTimer);
    if (activeUnsub) activeUnsub();
  };
}

/**
 * Subscribes to Snaps sent BY the signed-in user (Sent History + Unsend).
 */
export function subscribeSentSnaps(
  uid: string,
  onUpdate: (snaps: MysterySnapDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'snaps'), where('senderId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: MysterySnapDoc[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Omit<MysterySnapDoc, 'id'>;
        if (data) {
          list.push({ id: docSnap.id, ...data });
        }
      });
      list.sort((a, b) => b.createdAt - a.createdAt);
      onUpdate(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'snaps');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

/**
 * Records a signed-in solver's completion time and optional reaction emoji on `snaps/{snapId}/attempts/{uid}`.
 */
export async function recordSnapAttempt(params: {
  snapId: string;
  solverId: string;
  solverName: string;
  passcodeProof?: string;
  elapsedSeconds: number;
  reactionEmoji?: string;
}): Promise<SnapAttemptRecord> {
  const ref = doc(db, 'snaps', params.snapId, 'attempts', params.solverId);
  const now = Date.now();
  const cleanName = params.solverName.trim().slice(0, 60) || 'Player';
  const emoji = (params.reactionEmoji ?? '').trim().slice(0, 12);
  const elapsed = Math.max(0, Math.min(315_360_000, Math.round(params.elapsedSeconds)));
  const proof = (params.passcodeProof ?? '').trim().slice(0, 64);

  const existing = await getDoc(ref);
  if (existing.exists()) {
    const prev = existing.data() as SnapAttemptRecord;
    const next: SnapAttemptRecord = {
      ...prev,
      solverName: cleanName,
      elapsedSeconds: Math.min(prev.elapsedSeconds, elapsed),
      reactionEmoji: emoji || prev.reactionEmoji,
      completedAt: Math.max(now, prev.createdAt || now),
    };
    await updateDoc(ref, {
      solverName: next.solverName,
      elapsedSeconds: next.elapsedSeconds,
      reactionEmoji: next.reactionEmoji,
      completedAt: next.completedAt,
    });
    return next;
  }

  const created: SnapAttemptRecord = {
    snapId: params.snapId,
    solverId: params.solverId,
    solverName: cleanName,
    passcodeProof: proof,
    elapsedSeconds: elapsed,
    reactionEmoji: emoji,
    completedAt: now,
    createdAt: now,
  };
  await setDoc(ref, created);
  return created;
}

export async function updateSnapReaction(params: {
  snapId: string;
  solverId: string;
  reactionEmoji: string;
  createdAt?: number;
}): Promise<void> {
  const ref = doc(db, 'snaps', params.snapId, 'attempts', params.solverId);
  const cleanEmoji = params.reactionEmoji.trim().slice(0, 12);
  let baseCreatedAt = params.createdAt ?? 0;
  if (!baseCreatedAt) {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error('attempt_not_found');
    }
    baseCreatedAt = (snap.data() as SnapAttemptRecord).createdAt || 0;
  }
  await updateDoc(ref, {
    reactionEmoji: cleanEmoji,
    completedAt: Math.max(Date.now(), baseCreatedAt),
  });
}

export async function listSnapAttempts(
  snapId: string,
  visibility: SnapVisibility,
  currentUid?: string,
  senderId?: string
): Promise<SnapAttemptRecord[]> {
  // For passcode_link snaps, non-sender solvers read only their own attempt doc so link holders can't enumerate solvers
  if (visibility === 'passcode_link' && currentUid && currentUid !== senderId) {
    const mine = await getDoc(doc(db, 'snaps', snapId, 'attempts', currentUid));
    return mine.exists() ? [mine.data() as SnapAttemptRecord] : [];
  }
  const snap = await getDocs(collection(db, 'snaps', snapId, 'attempts'));
  const list: SnapAttemptRecord[] = [];
  snap.forEach((d) => {
    const data = d.data() as SnapAttemptRecord;
    if (data) list.push(data);
  });
  list.sort((a, b) => a.elapsedSeconds - b.elapsedSeconds);
  return list;
}

/**
 * Live real-time subscription to attempts (solve times & reaction emojis) for a Snap's sender.
 */
export function subscribeSnapAttempts(
  snapId: string,
  onUpdate: (attempts: SnapAttemptRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'snaps', snapId, 'attempts'),
    (snapshot) => {
      const list: SnapAttemptRecord[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as SnapAttemptRecord;
        if (data) list.push(data);
      });
      list.sort((a, b) => b.completedAt - a.completedAt);
      onUpdate(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, `snaps/${snapId}/attempts`);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

/**
 * Generates a small (< 60 KB) revealed JPEG/WebP thumbnail data URL for the user's personal
 * `users_private/{uid}/solvedSnaps/{snapId}` archive after solving a Mystery Snap.
 */
export async function createSolvedSnapThumbnail(imageBlob: Blob): Promise<string> {
  if (typeof document === 'undefined') return '';
  try {
    const bitmap = await createImageBitmap(imageBlob);
    try {
      const maxDim = 360;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(32, Math.round(bitmap.width * scale));
      const h = Math.max(32, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(bitmap, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      canvas.width = 0;
      canvas.height = 0;
      return dataUrl.length <= 145_000 ? dataUrl : '';
    } finally {
      bitmap.close();
    }
  } catch {
    return '';
  }
}

/**
 * Records or updates a solved Mystery Snap in the user's private solved archive so it moves
 * out of Inbox -> Received and appears in Puzzles -> Snaps.
 */
export async function saveSolvedSnapRecord(params: {
  solverId: string;
  snap: MysterySnapDoc;
  unlockedCaption: string;
  elapsedSeconds: number;
  reactionEmoji?: string;
  thumbnailDataUrl?: string;
}): Promise<SolvedSnapRecord> {
  const ref = doc(db, 'users_private', params.solverId, 'solvedSnaps', params.snap.id);
  const now = Date.now();
  const cleanName = params.snap.senderName.trim().slice(0, 60) || 'Friend';
  const cleanHandle = (params.snap.senderHandle || '').trim().toLowerCase().slice(0, 24);
  const cleanEmoji = (params.reactionEmoji ?? '').trim().slice(0, 12);
  const cleanTeaser = (params.snap.teaserHint || '').trim().slice(0, 160);
  const cleanCaption = (params.unlockedCaption || '').trim().slice(0, 240);
  const cleanThumb =
    params.thumbnailDataUrl && params.thumbnailDataUrl.length <= 145_000
      ? params.thumbnailDataUrl
      : '';
  const elapsed = Math.max(0, Math.min(315_360_000, Math.round(params.elapsedSeconds)));

  const existing = await getDoc(ref);
  if (existing.exists()) {
    const prev = existing.data() as SolvedSnapRecord;
    const next: SolvedSnapRecord = {
      ...prev,
      senderName: cleanName,
      senderHandle: cleanHandle,
      pieceCount: params.snap.pieceCount,
      elapsedSeconds: Math.min(prev.elapsedSeconds, elapsed),
      reactionEmoji: cleanEmoji || prev.reactionEmoji,
      teaserHint: cleanTeaser || prev.teaserHint,
      secretCaption: cleanCaption || prev.secretCaption,
      thumbnailDataUrl: cleanThumb || prev.thumbnailDataUrl,
      solvedAt: Math.max(now, prev.createdAt || now),
    };
    await updateDoc(ref, {
      senderName: next.senderName,
      senderHandle: next.senderHandle,
      pieceCount: next.pieceCount,
      elapsedSeconds: next.elapsedSeconds,
      reactionEmoji: next.reactionEmoji,
      teaserHint: next.teaserHint,
      secretCaption: next.secretCaption,
      thumbnailDataUrl: next.thumbnailDataUrl,
      solvedAt: next.solvedAt,
    });
    return next;
  }

  const created: SolvedSnapRecord = {
    snapId: params.snap.id,
    solverId: params.solverId,
    senderId: params.snap.senderId,
    senderName: cleanName,
    senderHandle: cleanHandle,
    visibility: params.snap.visibility,
    pieceCount: params.snap.pieceCount,
    elapsedSeconds: elapsed,
    reactionEmoji: cleanEmoji,
    teaserHint: cleanTeaser,
    secretCaption: cleanCaption,
    thumbnailDataUrl: cleanThumb,
    solvedAt: now,
    createdAt: now,
  };
  await setDoc(ref, created);
  return created;
}

export async function updateSolvedSnapReaction(
  solverId: string,
  snapId: string,
  reactionEmoji: string
): Promise<void> {
  const ref = doc(db, 'users_private', solverId, 'solvedSnaps', snapId);
  const existing = await getDoc(ref);
  if (!existing.exists()) return;
  const prev = existing.data() as SolvedSnapRecord;
  await updateDoc(ref, {
    reactionEmoji: reactionEmoji.trim().slice(0, 12),
    solvedAt: Math.max(Date.now(), prev.createdAt || 0),
  });
}

export async function deleteSolvedSnapRecord(solverId: string, snapId: string): Promise<void> {
  await deleteDoc(doc(db, 'users_private', solverId, 'solvedSnaps', snapId));
}

export function subscribeSolvedSnaps(
  uid: string,
  onUpdate: (records: SolvedSnapRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'users_private', uid, 'solvedSnaps'),
    (snapshot) => {
      const list: SolvedSnapRecord[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as SolvedSnapRecord;
        if (data) list.push(data);
      });
      list.sort((a, b) => b.solvedAt - a.solvedAt);
      onUpdate(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, `users_private/${uid}/solvedSnaps`);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}
