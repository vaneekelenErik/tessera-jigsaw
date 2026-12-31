// Client-side AES-GCM-256 + PBKDF2-SHA256 encryption for Passcode-Protected Mystery Snaps.
// Ensures photo bytes and secret captions are cryptographically unreadable without the sender's passcode,
// even if a share URL or Firestore document is inspected directly.

const PBKDF2_ITERATIONS = 120_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function normalizePasscode(passcode: string): string {
  return passcode.trim();
}

async function deriveKeyAndVerifier(
  passcode: string,
  salt: Uint8Array
): Promise<{ aesKey: CryptoKey; passcodeProof: string; passcodeVerifier: string }> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(normalizePasscode(passcode)),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  // Derive 512 bits: first 256 bits = AES-GCM-256 key, second 256 bits = domain-separated preimage proof
  const derivedBuf = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    512
  );
  const derivedBytes = new Uint8Array(derivedBuf);
  const keyBytes = derivedBytes.slice(0, 32);
  const proofBytes = derivedBytes.slice(32, 64);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  // passcodeProof is the secret preimage submitted on attempts; passcodeVerifier = hex(SHA-256(utf8(passcodeProof)))
  // stored on snaps/{snapId} and checked in Firestore Rules via hashing.sha256(proof.toUtf8()).toHexString()
  const passcodeProof = toBase64(proofBytes);
  const verifierHash = await crypto.subtle.digest('SHA-256', enc.encode(passcodeProof));
  const passcodeVerifier = toHex(new Uint8Array(verifierHash));

  return { aesKey, passcodeProof, passcodeVerifier };
}

/**
 * Generates a 128-bit URL-safe capability ID (22 base64url chars) for shareable Snaps.
 */
export function generateSnapId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface EncryptedSnapPayload {
  encryptedPhotoBytes: Uint8Array;
  encryptedCaption: string; // base64 ciphertext (empty string if caption empty)
  cryptoSalt: string; // base64 16-byte salt
  cryptoIv: string; // base64 12-byte IV for photo
  captionIv: string; // base64 12-byte IV for caption (empty if no caption)
  passcodeVerifier: string; // non-reversible 64-char lowercase hex SHA-256 digest of passcodeProof
}

/**
 * Encrypts compressed photo bytes and optional secret caption under a sender-chosen passcode.
 */
export async function encryptSnapPayload(params: {
  passcode: string;
  photoBytes: Uint8Array;
  secretCaption: string;
}): Promise<EncryptedSnapPayload> {
  const salt = new Uint8Array(SALT_BYTES);
  const photoIv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(photoIv);

  const { aesKey, passcodeVerifier } = await deriveKeyAndVerifier(params.passcode, salt);
  const encryptedPhotoBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: photoIv as BufferSource },
    aesKey,
    params.photoBytes as BufferSource
  );

  let encryptedCaption = '';
  let captionIvB64 = '';
  const cleanCaption = params.secretCaption.trim();
  if (cleanCaption.length > 0) {
    const captionIv = new Uint8Array(IV_BYTES);
    crypto.getRandomValues(captionIv);
    const captionBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: captionIv as BufferSource },
      aesKey,
      new TextEncoder().encode(cleanCaption)
    );
    encryptedCaption = toBase64(new Uint8Array(captionBuf));
    captionIvB64 = toBase64(captionIv);
  }

  return {
    encryptedPhotoBytes: new Uint8Array(encryptedPhotoBuf),
    encryptedCaption,
    cryptoSalt: toBase64(salt),
    cryptoIv: toBase64(photoIv),
    captionIv: captionIvB64,
    passcodeVerifier,
  };
}

/**
 * Decrypts a passcode-protected Mystery Snap locally in the recipient's browser.
 * Returns the decrypted photo bytes, secret caption, and passcodeProof preimage for attempt verification.
 */
export async function decryptSnapPayload(params: {
  passcode: string;
  encryptedPhotoBytes: Uint8Array;
  encryptedCaption?: string;
  cryptoSalt: string;
  cryptoIv: string;
  captionIv?: string;
}): Promise<{ photoBytes: Uint8Array; secretCaption: string; passcodeProof: string }> {
  try {
    const salt = fromBase64(params.cryptoSalt);
    const photoIv = fromBase64(params.cryptoIv);
    const { aesKey, passcodeProof } = await deriveKeyAndVerifier(params.passcode, salt);

    const decryptedPhotoBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: photoIv as BufferSource },
      aesKey,
      params.encryptedPhotoBytes as BufferSource
    );

    let secretCaption = '';
    if (params.encryptedCaption && params.captionIv) {
      const capIv = fromBase64(params.captionIv);
      const capCipher = fromBase64(params.encryptedCaption);
      const decryptedCaptionBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: capIv as BufferSource },
        aesKey,
        capCipher as BufferSource
      );
      secretCaption = new TextDecoder().decode(decryptedCaptionBuf);
    }

    return {
      photoBytes: new Uint8Array(decryptedPhotoBuf),
      secretCaption,
      passcodeProof,
    };
  } catch {
    throw new Error('Incorrect passcode. Please double-check and try again.');
  }
}
