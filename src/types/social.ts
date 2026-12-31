// Social & Mystery Snap Multiplayer data contracts

export type SnapVisibility = 'friends_only' | 'invite_link' | 'passcode_link' | 'public_link';
export type SnapExpiryOption = '24h' | '7d' | 'never';

// Far-future epoch ms sentinel (2100-01-01T00:00:00Z) so Firestore expiry queries work uniformly
export const NO_EXPIRY_SENTINEL = 4102444800000;

export interface PublicUserProfile {
  uid: string;
  displayName: string;
  handle: string; // lowercase alphanumeric + _ - (3..24 chars), empty string if not claimed yet
  photoURL: string;
  createdAt: number;
  updatedAt: number;
}

export type FriendshipStatus = 'pending' | 'accepted';

export interface FriendshipRecord {
  id: string; // `${uidA}_${uidB}` sorted lexicographically
  participants: [string, string];
  requestedBy: string;
  status: FriendshipStatus;
  senderName: string;
  senderHandle: string;
  receiverName: string;
  receiverHandle: string;
  inviteToken?: string;
  createdAt: number;
  updatedAt: number;
}

export interface FriendInviteDoc {
  token: string;
  ownerId: string;
  ownerName: string;
  ownerHandle: string;
  createdAt: number;
  updatedAt: number;
}

export interface PendingFriendInvite {
  handle: string;
  inviteToken: string | null;
  inviterName?: string;
  inviterUid?: string;
}

export interface MysterySnapDoc {
  id: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  visibility: SnapVisibility;
  recipientIds: string[]; // 1..7 accepted friend UIDs for friends_only; empty [] for link shares
  recipientNames: string[]; // Same length as recipientIds
  pieceCount: number;
  rows: number;
  cols: number;
  rotationEnabled: boolean;
  allowBlurHint: boolean;
  seed: number;
  imageWidth: number;
  imageHeight: number;
  teaserHint: string; // Shown on the mystery envelope before solving
  isEncrypted: boolean; // True for passcode_link
  passcodeHint: string; // Shown on passcode unlock prompt
  passcodeVerifier: string; // Non-reversible verifier for passcode_link attempt authorization (empty otherwise)
  encryptedCaption: string; // Base64 AES-GCM ciphertext when isEncrypted
  cryptoSalt: string; // Base64 PBKDF2 salt when isEncrypted
  cryptoIv: string; // Base64 AES-GCM photo IV when isEncrypted
  captionIv: string; // Base64 AES-GCM caption IV when encryptedCaption is non-empty
  expiresAt: number; // Epoch ms (NO_EXPIRY_SENTINEL for never-expiring snaps)
  createdAt: number;
}

export interface SnapAttemptRecord {
  snapId: string;
  solverId: string;
  solverName: string;
  passcodeProof: string; // Preimage whose SHA-256 matches snap.passcodeVerifier for passcode_link, '' otherwise
  elapsedSeconds: number;
  reactionEmoji: string;
  completedAt: number;
  createdAt: number;
}

export interface ActiveMysterySnapContext {
  snap: MysterySnapDoc;
  unlockedCaption: string;
  unlockedPasscodeProof: string;
  attempts: SnapAttemptRecord[];
  isSenderPreview: boolean;
}

export interface SnapReplyTarget {
  uid: string;
  name: string;
  handle: string;
}

export interface SolvedSnapRecord {
  snapId: string;
  solverId: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  visibility: SnapVisibility;
  pieceCount: number;
  elapsedSeconds: number;
  reactionEmoji: string;
  teaserHint: string;
  secretCaption: string;
  thumbnailDataUrl: string;
  solvedAt: number;
  createdAt: number;
}

export const SNAP_REACTION_EMOJIS = ['😂', '❤️', '🔥', '😮', '👏', '🥰'] as const;
