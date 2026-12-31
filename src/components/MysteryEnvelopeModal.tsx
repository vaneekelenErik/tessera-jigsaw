import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Globe,
  Grid3x3,
  KeyRound,
  Lock,
  LogIn,
  RotateCw,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { isSnapExpired } from '../storage/snaps';
import type { MysterySnapDoc } from '../types/social';
import type { AuthScreenMode } from './AuthScreen';

interface MysteryEnvelopeModalProps {
  snap: MysterySnapDoc | null;
  loading: boolean;
  loadError: string | null;
  requiresSignIn: boolean;
  hasFriendInvite?: boolean;
  alreadyFriendsWithSender?: boolean;
  user: User | null;
  unlocking: boolean;
  unlockError: string | null;
  onUnlock: (passcode?: string) => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
  onSignInToUnwrap?: (mode: AuthScreenMode) => void;
  onClose: () => void;
}

export function MysteryEnvelopeModal({
  snap,
  loading,
  loadError,
  requiresSignIn,
  hasFriendInvite = false,
  alreadyFriendsWithSender = false,
  user,
  unlocking,
  unlockError,
  onUnlock,
  onOpenAuth,
  onSignInToUnwrap,
  onClose,
}: MysteryEnvelopeModalProps) {
  const [passcode, setPasscode] = useState('');

  const expired = snap ? isSnapExpired(snap) : false;
  const needsPasscode = Boolean(snap && (snap.isEncrypted || snap.visibility === 'passcode_link'));
  const isInviteSnap = Boolean(snap && (snap.visibility === 'invite_link' || hasFriendInvite));
  const isSenderOwn = Boolean(user && snap && user.uid === snap.senderId);
  const needsAccountToUnwrap = Boolean(snap && snap.visibility === 'invite_link' && !user);
  const willConnectAsFriends = Boolean(
    user && snap && isInviteSnap && hasFriendInvite && !alreadyFriendsWithSender && !isSenderOwn
  );

  const visibilityBadge = snap
    ? snap.visibility === 'friends_only'
      ? { icon: <Users size={13} />, label: 'Private · Friends Only' }
      : snap.visibility === 'invite_link'
        ? { icon: <UserPlus size={13} />, label: 'Mystery Snap + Friend Invite' }
        : snap.visibility === 'passcode_link'
          ? { icon: <KeyRound size={13} />, label: 'Passcode Protected · E2E Encrypted' }
          : { icon: <Globe size={13} />, label: 'Shared Mystery Link' }
    : null;

  const triggerSignInToUnwrap = (mode: AuthScreenMode) => {
    if (onSignInToUnwrap) onSignInToUnwrap(mode);
    else onOpenAuth(mode);
  };

  return (
    <div className="modal-backdrop is-envelope" role="dialog" aria-modal="true" aria-label="Mystery Snap Envelope">
      <div className="mystery-envelope-card">
        <button
          type="button"
          className="modal-close-btn is-floating"
          onClick={onClose}
          disabled={unlocking}
          aria-label="Close envelope"
        >
          <X size={18} />
        </button>

        {loading ? (
          <div className="envelope-state-block">
            <div className="envelope-seal">
              <Sparkles size={28} />
            </div>
            <h2>Opening Mystery Snap…</h2>
            <p>Checking access & fetching puzzle metadata.</p>
          </div>
        ) : requiresSignIn && !user ? (
          <div className="envelope-state-block">
            <div className="envelope-seal is-locked">
              <Lock size={28} />
            </div>
            <h2>Private Mystery Snap</h2>
            <p>
              This Snap is restricted to invited friends. Sign in with Google to verify your
              account and unwrap it.
            </p>
            <button
              type="button"
              id="btn-envelope-signin"
              className="btn-primary-warm"
              onClick={() => triggerSignInToUnwrap('login')}
            >
              <LogIn size={16} />
              <span>Sign In with Google</span>
            </button>
          </div>
        ) : loadError || !snap || expired ? (
          <div className="envelope-state-block">
            <div className="envelope-seal is-error">
              <AlertTriangle size={26} />
            </div>
            <h2>{expired ? 'This Snap Has Expired' : 'Snap Unavailable'}</h2>
            <p>
              {expired
                ? 'The sender set this Mystery Snap to expire automatically.'
                : loadError || 'This Mystery Snap may have been unsent or is private to other friends.'}
            </p>
            <button type="button" className="btn-secondary-soft" onClick={onClose}>
              Back to Tessera Studio
            </button>
          </div>
        ) : (
          <form
            className="envelope-ready"
            onSubmit={(e) => {
              e.preventDefault();
              if (needsAccountToUnwrap) {
                triggerSignInToUnwrap('signup');
                return;
              }
              onUnlock(needsPasscode ? passcode : undefined);
            }}
          >
            <div className="envelope-seal">
              {needsPasscode ? (
                <KeyRound size={26} />
              ) : isInviteSnap ? (
                <UserPlus size={26} />
              ) : (
                <Sparkles size={26} />
              )}
            </div>

            {visibilityBadge && (
              <span className={`envelope-vis-badge${snap.visibility === 'invite_link' ? ' is-invite' : ''}`}>
                {visibilityBadge.icon}
                <span>{visibilityBadge.label}</span>
              </span>
            )}

            <h2 className="envelope-heading">
              {snap.senderName} sent you a Mystery Snap
            </h2>

            {snap.teaserHint ? (
              <p className="envelope-teaser">“{snap.teaserHint}”</p>
            ) : (
              <p className="envelope-teaser">
                Piece the puzzle together blind to reveal what they sent!
              </p>
            )}

            <div className="envelope-meta-pills">
              {snap.senderHandle && (
                <span className="envelope-pill">
                  <span>@{snap.senderHandle}</span>
                </span>
              )}
              <span className="envelope-pill">
                <Grid3x3 size={13} />
                <span>
                  {snap.pieceCount} pieces ({snap.cols}×{snap.rows})
                </span>
              </span>
              <span className="envelope-pill">
                <RotateCw size={13} />
                <span>{snap.rotationEnabled ? '90° Spin' : 'Upright'}</span>
              </span>
            </div>

            {needsPasscode && (
              <div className="envelope-passcode-box">
                <label htmlFor="input-unlock-passcode" className="envelope-passcode-label">
                  Enter secret passcode to decrypt
                </label>
                {snap.passcodeHint && (
                  <span className="envelope-passcode-hint">Hint: {snap.passcodeHint}</span>
                )}
                <input
                  id="input-unlock-passcode"
                  type="password"
                  className="snap-text-input"
                  placeholder="Enter passcode…"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  autoFocus
                  autoComplete="off"
                />
              </div>
            )}

            {needsAccountToUnwrap ? (
              <>
                <div className="envelope-invite-callout">
                  <p>
                    Create a free Tessera account with Google to connect with{' '}
                    <strong>{snap.senderName}</strong> as friends and unwrap this mystery photo
                    right away.
                  </p>
                </div>
                <button
                  type="button"
                  id="btn-envelope-signup-unwrap"
                  className="btn-primary-warm envelope-unwrap-btn"
                  onClick={() => triggerSignInToUnwrap('signup')}
                >
                  <UserPlus size={16} />
                  <span>Sign up with Google & Unwrap</span>
                </button>
                <div className="envelope-auth-switch">
                  <span>Already have an account?</span>
                  <button
                    type="button"
                    id="btn-envelope-login-unwrap"
                    className="auth-inline-switch"
                    onClick={() => triggerSignInToUnwrap('login')}
                  >
                    Log in & unwrap
                  </button>
                </div>
              </>
            ) : (
              <>
                {willConnectAsFriends && (
                  <div className="envelope-invite-callout">
                    <p>
                      Unwrapping will also add <strong>{snap.senderName}</strong> to your friends
                      list so you can send Snaps back & forth!
                    </p>
                  </div>
                )}

                {unlockError && (
                  <div className="studio-alert is-error" role="alert">
                    <span>{unlockError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  id="btn-unwrap-mystery-snap"
                  className="btn-primary-warm envelope-unwrap-btn"
                  disabled={unlocking || (needsPasscode && passcode.trim().length < 1)}
                >
                  {willConnectAsFriends ? <UserPlus size={16} /> : <Sparkles size={16} />}
                  <span>
                    {unlocking
                      ? needsPasscode
                        ? 'Decrypting & Slicing…'
                        : willConnectAsFriends
                          ? 'Connecting & Unwrapping…'
                          : 'Unwrapping & Slicing…'
                      : willConnectAsFriends
                        ? `Connect with ${snap.senderName} & Unwrap`
                        : 'Unwrap & Solve Blind'}
                  </span>
                </button>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
