import { useEffect } from 'react';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Grid3x3,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export type AuthScreenMode = 'signup' | 'login';

export interface AuthAlertState {
  message: string;
  needsStandaloneBrowser: boolean;
  standaloneUrl: string;
  tone?: 'error' | 'success';
}

interface AuthScreenProps {
  isOpen: boolean;
  mode: AuthScreenMode;
  authBusy: boolean;
  authAlert: AuthAlertState | null;
  hasUnsavedPuzzle: boolean;
  inviteFromHandle?: string | null;
  inviteSnapSender?: { name: string; handle?: string } | null;
  onChangeMode: (mode: AuthScreenMode) => void;
  onContinueWithGoogle: () => void;
  onClose: () => void;
  onDismissAlert: () => void;
}

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

export function AuthScreen({
  isOpen,
  mode,
  authBusy,
  authAlert,
  hasUnsavedPuzzle,
  inviteFromHandle,
  inviteSnapSender,
  onChangeMode,
  onContinueWithGoogle,
  onClose,
  onDismissAlert,
}: AuthScreenProps) {
  const { t } = useI18n();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isSignUp = mode === 'signup';
  const hasSnapInvite = Boolean(inviteSnapSender);
  const hasInvite = Boolean(inviteFromHandle);
  const hasAnyInvite = hasSnapInvite || hasInvite;

  return (
    <div
      id="auth-screen-modal"
      className="auth-screen-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-screen-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="auth-screen-card">
        <button
          type="button"
          id="btn-close-auth-screen"
          className="auth-screen-close"
          onClick={onClose}
          aria-label={t('auth.closeAria')}
        >
          <X size={18} />
        </button>

        {/* Brand mark */}
        <div className="auth-screen-brand">
          <div className="studio-logo-mark" aria-hidden="true">
            <Grid3x3 size={19} />
          </div>
          <span className="auth-screen-wordmark">Tessera</span>
        </div>

        {/* Prominent top Friend Invite / Snap Invite banner */}
        {hasSnapInvite && inviteSnapSender ? (
          <div id="auth-invite-banner" className="auth-invite-pill" role="status">
            <UserPlus size={14} />
            <span>
              {t('auth.snapInviteBanner')}{' '}
              <strong>
                {inviteSnapSender.handle ? `@${inviteSnapSender.handle}` : inviteSnapSender.name}
              </strong>
            </span>
          </div>
        ) : hasInvite ? (
          <div id="auth-invite-banner" className="auth-invite-pill" role="status">
            <UserPlus size={14} />
            <span>
              {t('auth.friendInviteBanner')} <strong>@{inviteFromHandle}</strong>
            </span>
          </div>
        ) : null}

        {/* Dedicated Sign Up / Log In Switcher */}
        <div className="auth-mode-switcher" role="tablist" aria-label={t('auth.accountModeAria')}>
          <button
            type="button"
            id="tab-auth-signup"
            role="tab"
            aria-selected={isSignUp}
            className={`auth-mode-tab${isSignUp ? ' is-active' : ''}`}
            onClick={() => onChangeMode('signup')}
          >
            {t('auth.signUpTab')}
          </button>
          <button
            type="button"
            id="tab-auth-login"
            role="tab"
            aria-selected={!isSignUp}
            className={`auth-mode-tab${!isSignUp ? ' is-active' : ''}`}
            onClick={() => onChangeMode('login')}
          >
            {t('auth.logInTab')}
          </button>
        </div>

        {/* Contextual Copy */}
        <div className="auth-screen-copy">
          <h2 id="auth-screen-title" className="auth-screen-title">
            {hasSnapInvite && inviteSnapSender
              ? t('auth.titleSnapInvite', {
                  name: inviteSnapSender.handle
                    ? `@${inviteSnapSender.handle}`
                    : inviteSnapSender.name,
                })
              : hasInvite && inviteFromHandle
                ? t('auth.titleFriendInvite', { handle: inviteFromHandle })
                : isSignUp
                  ? hasUnsavedPuzzle
                    ? t('auth.titleSaveProgress')
                    : t('auth.titleCreateAccount')
                  : t('auth.titleWelcomeBack')}
          </h2>
          <p className="auth-screen-subtitle">
            {hasSnapInvite && inviteSnapSender
              ? isSignUp
                ? t('auth.subSnapInviteSignUp', {
                    name: inviteSnapSender.handle
                      ? `@${inviteSnapSender.handle}`
                      : inviteSnapSender.name,
                  })
                : t('auth.subSnapInviteLogIn', {
                    name: inviteSnapSender.handle
                      ? `@${inviteSnapSender.handle}`
                      : inviteSnapSender.name,
                  })
              : hasInvite && inviteFromHandle
                ? isSignUp
                  ? t('auth.subFriendInviteSignUp')
                  : t('auth.subFriendInviteLogIn', { handle: inviteFromHandle })
                : isSignUp
                  ? hasUnsavedPuzzle
                    ? t('auth.subSignUpUnsaved')
                    : t('auth.subSignUpDefault')
                  : hasUnsavedPuzzle
                    ? t('auth.subLogInUnsaved')
                    : t('auth.subLogInDefault')}
          </p>
        </div>

        {isSignUp && !hasAnyInvite && (
          <ul className="auth-benefits-list" aria-label={t('auth.benefitsAria')}>
            <li>
              <Sparkles size={15} />
              <span>{t('auth.benefit1')}</span>
            </li>
            <li>
              <Smartphone size={15} />
              <span>{t('auth.benefit2')}</span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>{t('auth.benefit3')}</span>
            </li>
          </ul>
        )}

        {authAlert && (
          <div className="auth-screen-alert" role="alert">
            <div className="auth-screen-alert-row">
              <AlertTriangle size={15} />
              <span>{authAlert.message}</span>
              <button
                type="button"
                className="auth-banner-close"
                onClick={onDismissAlert}
                aria-label={t('auth.dismissErrorAria')}
              >
                <X size={13} />
              </button>
            </div>
            {authAlert.needsStandaloneBrowser && (
              <a
                href={authAlert.standaloneUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="auth-browser-link"
              >
                <ExternalLink size={13} />
                <span>{t('studio.openInBrowser')}</span>
              </a>
            )}
          </div>
        )}

        <button
          type="button"
          id="btn-auth-google-submit"
          className="btn-auth-google-primary"
          onClick={onContinueWithGoogle}
          disabled={authBusy}
        >
          <GoogleMark />
          <span>
            {authBusy
              ? isSignUp
                ? t('auth.creatingAccount')
                : t('auth.signingIn')
              : hasSnapInvite
                ? isSignUp
                  ? t('auth.ctaSnapInviteSignUp')
                  : t('auth.ctaSnapInviteLogIn')
                : hasInvite
                  ? isSignUp
                    ? t('auth.ctaFriendInviteSignUp')
                    : t('auth.ctaFriendInviteLogIn')
                  : isSignUp
                    ? t('auth.ctaGoogleSignUp')
                    : t('auth.ctaGoogleSignIn')}
          </span>
        </button>

        {!isSignUp && (
          <div className="auth-login-note">
            <Check size={14} />
            <span>{t('auth.oneTapNote')}</span>
          </div>
        )}

        <div className="auth-screen-footer">
          {isSignUp ? (
            <>
              <span>{t('auth.haveAccount')}</span>
              <button
                type="button"
                className="auth-inline-switch"
                onClick={() => onChangeMode('login')}
              >
                {t('auth.logInAction')}
              </button>
            </>
          ) : (
            <>
              <span>{t('auth.newToTessera')}</span>
              <button
                type="button"
                className="auth-inline-switch"
                onClick={() => onChangeMode('signup')}
              >
                {t('auth.signUpAction')}
              </button>
            </>
          )}
        </div>

        {hasUnsavedPuzzle && (
          <button
            type="button"
            id="btn-auth-continue-guest"
            className="auth-continue-later"
            onClick={onClose}
          >
            {t('auth.continueGuest')}
          </button>
        )}
      </div>
    </div>
  );
}
