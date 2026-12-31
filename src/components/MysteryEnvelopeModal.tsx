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
import { useI18n } from '../i18n/I18nContext';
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
  const { t } = useI18n();
  const [passcode, setPasscode] = useState('');

  const expired = snap ? isSnapExpired(snap) : false;
  const needsPasscode = Boolean(snap && (snap.isEncrypted || snap.visibility === 'passcode_link'));
  const isInviteSnap = Boolean(snap && (snap.visibility === 'invite_link' || hasFriendInvite));
  const isSenderOwn = Boolean(user && snap && user.uid === snap.senderId);
  const needsAccountToUnwrap = Boolean(snap && snap.visibility === 'invite_link' && !user);
  const willConnectAsFriends = Boolean(
    user && snap && isInviteSnap && hasFriendInvite && !alreadyFriendsWithSender && !isSenderOwn
  );
  const senderLabel = snap
    ? snap.visibility !== 'friends_only' && snap.senderHandle
      ? `@${snap.senderHandle}`
      : snap.senderName
    : '';

  const visibilityBadge = snap
    ? snap.visibility === 'friends_only'
      ? { icon: <Users size={13} />, label: t('envelope.badgeFriends') }
      : snap.visibility === 'invite_link'
        ? { icon: <UserPlus size={13} />, label: t('envelope.badgeInvite') }
        : snap.visibility === 'passcode_link'
          ? { icon: <KeyRound size={13} />, label: t('envelope.badgePasscode') }
          : { icon: <Globe size={13} />, label: t('envelope.badgePublic') }
    : null;

  const triggerSignInToUnwrap = (mode: AuthScreenMode) => {
    if (onSignInToUnwrap) onSignInToUnwrap(mode);
    else onOpenAuth(mode);
  };

  return (
    <div className="modal-backdrop is-envelope" role="dialog" aria-modal="true" aria-label={t('envelope.dialogAria')}>
      <div className="mystery-envelope-card">
        <button
          type="button"
          className="modal-close-btn is-floating"
          onClick={onClose}
          disabled={unlocking}
          aria-label={t('envelope.closeAria')}
        >
          <X size={18} />
        </button>

        {loading ? (
          <div className="envelope-state-block">
            <div className="envelope-seal">
              <Sparkles size={28} />
            </div>
            <h2>{t('envelope.openingHeading')}</h2>
            <p>{t('envelope.openingSub')}</p>
          </div>
        ) : requiresSignIn && !user ? (
          <div className="envelope-state-block">
            <div className="envelope-seal is-locked">
              <Lock size={28} />
            </div>
            <h2>{t('envelope.privateHeading')}</h2>
            <p>{t('envelope.privateSub')}</p>
            <button
              type="button"
              id="btn-envelope-signin"
              className="btn-primary-warm"
              onClick={() => triggerSignInToUnwrap('login')}
            >
              <LogIn size={16} />
              <span>{t('envelope.signInGoogle')}</span>
            </button>
          </div>
        ) : loadError || !snap || expired ? (
          <div className="envelope-state-block">
            <div className="envelope-seal is-error">
              <AlertTriangle size={26} />
            </div>
            <h2>{expired ? t('envelope.expiredHeading') : t('envelope.unavailableHeading')}</h2>
            <p>
              {expired
                ? t('envelope.expiredSub')
                : loadError || t('envelope.unavailableSub')}
            </p>
            <button type="button" className="btn-secondary-soft" onClick={onClose}>
              {t('envelope.backToStudio')}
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
              {t('envelope.sentByHeading', { name: senderLabel })}
            </h2>

            {snap.teaserHint ? (
              <p className="envelope-teaser">“{snap.teaserHint}”</p>
            ) : (
              <p className="envelope-teaser">{t('envelope.defaultTeaser')}</p>
            )}

            <div className="envelope-meta-pills">
              {snap.senderHandle && senderLabel !== `@${snap.senderHandle}` && (
                <span className="envelope-pill">
                  <span>@{snap.senderHandle}</span>
                </span>
              )}
              <span className="envelope-pill">
                <Grid3x3 size={13} />
                <span>
                  {snap.pieceCount} {t('common.piecePlural')} ({snap.cols}×{snap.rows})
                </span>
              </span>
              <span className="envelope-pill">
                <RotateCw size={13} />
                <span>{snap.rotationEnabled ? t('common.spin90') : t('common.upright')}</span>
              </span>
            </div>

            {needsPasscode && (
              <div className="envelope-passcode-box">
                <label htmlFor="input-unlock-passcode" className="envelope-passcode-label">
                  {t('envelope.passcodeLabel')}
                </label>
                {snap.passcodeHint && (
                  <span className="envelope-passcode-hint">
                    {t('envelope.passcodeHint', { hint: snap.passcodeHint })}
                  </span>
                )}
                <input
                  id="input-unlock-passcode"
                  type="password"
                  className="snap-text-input"
                  placeholder={t('envelope.passcodePlaceholder')}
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
                  <p>{t('envelope.guestInviteCallout', { name: senderLabel })}</p>
                </div>
                <button
                  type="button"
                  id="btn-envelope-signup-unwrap"
                  className="btn-primary-warm envelope-unwrap-btn"
                  onClick={() => triggerSignInToUnwrap('signup')}
                >
                  <UserPlus size={16} />
                  <span>{t('envelope.signUpUnwrapBtn')}</span>
                </button>
                <div className="envelope-auth-switch">
                  <span>{t('auth.haveAccount')}</span>
                  <button
                    type="button"
                    id="btn-envelope-login-unwrap"
                    className="auth-inline-switch"
                    onClick={() => triggerSignInToUnwrap('login')}
                  >
                    {t('envelope.logInUnwrapBtn')}
                  </button>
                </div>
              </>
            ) : (
              <>
                {willConnectAsFriends && (
                  <div className="envelope-invite-callout">
                    <p>{t('envelope.signedInConnectCallout', { name: senderLabel })}</p>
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
                        ? t('envelope.decryptingSlicing')
                        : willConnectAsFriends
                          ? t('envelope.connectingUnwrapping')
                          : t('envelope.unwrappingSlicing')
                      : willConnectAsFriends
                        ? t('envelope.connectUnwrapBtn', { name: senderLabel })
                        : t('envelope.unwrapSolveBtn')}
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
