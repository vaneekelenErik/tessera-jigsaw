import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { FriendshipRecord, PublicUserProfile } from '../types/social';

export const HANDLE_REGEX = /^[a-z0-9][a-z0-9_-]{2,23}$/;

export function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function isValidHandle(raw: string): boolean {
  return HANDLE_REGEX.test(normalizeHandle(raw));
}

export function makePairId(uidA: string, uidB: string): {
  pairId: string;
  participants: [string, string];
} {
  const sorted: [string, string] = uidA < uidB ? [uidA, uidB] : [uidB, uidA];
  return {
    pairId: `${sorted[0]}_${sorted[1]}`,
    participants: sorted,
  };
}

function sanitizeDisplayName(name: string | null | undefined): string {
  const cleaned = (name || '').trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : 'Player';
}

function sanitizePhotoUrl(url: string | null | undefined): string {
  const cleaned = (url || '').trim();
  if (!cleaned || cleaned.length > 1024 || !cleaned.startsWith('https://')) return '';
  return cleaned;
}

/**
 * Ensures the signed-in user has a PII-free public profile doc (`users_public/{uid}`)
 * so friends can see their display name, @handle, and avatar without ever exposing email.
 */
export async function ensurePublicUserProfile(user: User): Promise<PublicUserProfile> {
  const ref = doc(db, 'users_public', user.uid);
  const now = Date.now();
  const displayName = sanitizeDisplayName(user.displayName || user.email?.split('@')[0]);
  const photoURL = sanitizePhotoUrl(user.photoURL);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const data = existing.data() as PublicUserProfile;
      if (data.displayName !== displayName || data.photoURL !== photoURL) {
        const next: PublicUserProfile = {
          ...data,
          displayName,
          photoURL,
          updatedAt: now,
        };
        await updateDoc(ref, {
          displayName,
          photoURL,
          updatedAt: now,
        });
        return next;
      }
      return data;
    }

    const created: PublicUserProfile = {
      uid: user.uid,
      displayName,
      handle: '',
      photoURL,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(ref, created);
    return created;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users_public/${user.uid}`);
  }
}

/**
 * Claims or switches a user's unique `@handle` via `handles/{handleLower}`.
 */
export async function claimUserHandle(
  user: User,
  rawHandle: string
): Promise<PublicUserProfile> {
  const handle = normalizeHandle(rawHandle);
  if (!HANDLE_REGEX.test(handle)) {
    throw new Error('Handle must be 3–24 characters using letters, numbers, _ or -.');
  }

  const profile = await ensurePublicUserProfile(user);
  if (profile.handle === handle) return profile;

  const handleRef = doc(db, 'handles', handle);
  const existingHandle = await getDoc(handleRef);
  if (existingHandle.exists()) {
    const data = existingHandle.data() as { uid?: string };
    if (data.uid !== user.uid) {
      throw new Error(`@${handle} is already taken. Try another handle.`);
    }
  } else {
    await setDoc(handleRef, {
      uid: user.uid,
      handle,
      createdAt: Date.now(),
    });
  }

  // Release old handle if user had one previously
  if (profile.handle && profile.handle !== handle) {
    try {
      await deleteDoc(doc(db, 'handles', profile.handle));
    } catch {
      // Non-fatal: old handle cleanup
    }
  }

  const updatedAt = Date.now();
  await updateDoc(doc(db, 'users_public', user.uid), {
    handle,
    updatedAt,
  });

  return {
    ...profile,
    handle,
    updatedAt,
  };
}

/**
 * Exact-match lookup of a user profile by `@handle` (never lists users).
 */
export async function findUserByHandle(rawHandle: string): Promise<PublicUserProfile | null> {
  const handle = normalizeHandle(rawHandle);
  if (!HANDLE_REGEX.test(handle)) return null;

  const handleSnap = await getDoc(doc(db, 'handles', handle));
  if (!handleSnap.exists()) return null;
  const { uid } = handleSnap.data() as { uid?: string };
  if (!uid) return null;

  const userSnap = await getDoc(doc(db, 'users_public', uid));
  if (!userSnap.exists()) return null;
  return userSnap.data() as PublicUserProfile;
}

/**
 * Sends a mutual friend request to another user by exact `@handle`.
 */
export async function sendFriendRequestByHandle(
  currentProfile: PublicUserProfile,
  targetHandleRaw: string
): Promise<{ status: 'requested' | 'already_friends' | 'already_pending'; target: PublicUserProfile }> {
  const target = await findUserByHandle(targetHandleRaw);
  if (!target) {
    throw new Error(`No Tessera player found with handle @${normalizeHandle(targetHandleRaw)}.`);
  }
  if (target.uid === currentProfile.uid) {
    throw new Error('You cannot add yourself as a friend.');
  }

  const { pairId, participants } = makePairId(currentProfile.uid, target.uid);
  const pairRef = doc(db, 'friendships', pairId);
  const existing = await getDoc(pairRef);

  if (existing.exists()) {
    const data = existing.data() as FriendshipRecord;
    if (data.status === 'accepted') {
      return { status: 'already_friends', target };
    }
    // If the other person already sent US a request, auto-accept it!
    if (data.requestedBy !== currentProfile.uid) {
      await updateDoc(pairRef, {
        status: 'accepted',
        receiverName: currentProfile.displayName,
        receiverHandle: currentProfile.handle,
        updatedAt: Math.max(Date.now(), data.createdAt || 0),
      });
      return { status: 'already_friends', target };
    }
    return { status: 'already_pending', target };
  }

  const now = Date.now();
  const record: Omit<FriendshipRecord, 'id'> = {
    participants,
    requestedBy: currentProfile.uid,
    status: 'pending',
    senderName: currentProfile.displayName,
    senderHandle: currentProfile.handle,
    receiverName: target.displayName,
    receiverHandle: target.handle,
    createdAt: now,
    updatedAt: now,
  };

  await setDoc(pairRef, record);
  return { status: 'requested', target };
}

export async function acceptFriendRequest(
  pairId: string,
  currentProfile: PublicUserProfile,
  createdAt = 0
): Promise<void> {
  await updateDoc(doc(db, 'friendships', pairId), {
    status: 'accepted',
    receiverName: currentProfile.displayName,
    receiverHandle: currentProfile.handle,
    updatedAt: Math.max(Date.now(), createdAt),
  });
}

export async function removeFriendship(pairId: string): Promise<void> {
  await deleteDoc(doc(db, 'friendships', pairId));
}

export function subscribeFriendships(
  uid: string,
  onUpdate: (records: FriendshipRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'friendships'),
    where('participants', 'array-contains', uid)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: FriendshipRecord[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Omit<FriendshipRecord, 'id'>;
        if (data && Array.isArray(data.participants) && data.participants.length === 2) {
          list.push({ id: docSnap.id, ...data });
        }
      });
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      onUpdate(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'friendships');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) onError(wrapped);
      }
    }
  );
}

/**
 * Helper to extract the friend's identity from a FriendshipRecord relative to current uid.
 */
export function getFriendPeerInfo(
  record: FriendshipRecord,
  myUid: string
): { uid: string; displayName: string; handle: string; isIncomingRequest: boolean } {
  const peerUid = record.participants[0] === myUid ? record.participants[1] : record.participants[0];
  const iSentRequest = record.requestedBy === myUid;
  return {
    uid: peerUid,
    displayName: iSentRequest ? record.receiverName : record.senderName,
    handle: iSentRequest ? record.receiverHandle : record.senderHandle,
    isIncomingRequest: record.status === 'pending' && !iSentRequest,
  };
}
