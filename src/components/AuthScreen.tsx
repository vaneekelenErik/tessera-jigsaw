import { useEffect } from 'react';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Grid3x3,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';

export type AuthScreenMode = 'signup' | 'login';

export interface AuthAlertState {
  message: string;
  needsStandaloneBrowser: boolean;
  standaloneUrl: string;
}

interface AuthScreenProps {
  isOpen: boolean;
  mode: AuthScreenMode;
  authBusy: boolean;
  authAlert: AuthAlertState | null;
  hasUnsavedPuzzle: boolean;
  onChangeMode: (mode: AuthScreenMode) => void;
  onContinueWithGoogle: () => void;
  onClose: () => void;
  onDismissAlert: () => void;
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.14-4.06 1.14-3.12 0-5.77-2.11-6.72-4.95H1.28v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28V6.63H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.37l4-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.63l4 3.09C6.23 6.88 8.88 4.77 12 4.77Z"
      />
    </svg>
  );
}

export function AuthScreen({
  isOpen,
  mode,
  authBusy,
  authAlert,
  hasUnsavedPuzzle,
  onChangeMode,
  onContinueWithGoogle,
  onClose,
  onDismissAlert,
}: AuthScreenProps) {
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
          aria-label="Close sign in screen"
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

        {/* Dedicated Sign Up / Log In Switcher */}
        <div className="auth-mode-switcher" role="tablist" aria-label="Account mode">
          <button
            type="button"
            id="tab-auth-signup"
            role="tab"
            aria-selected={isSignUp}
            className={`auth-mode-tab${isSignUp ? ' is-active' : ''}`}
            onClick={() => onChangeMode('signup')}
          >
            Sign Up
          </button>
          <button
            type="button"
            id="tab-auth-login"
            role="tab"
            aria-selected={!isSignUp}
            className={`auth-mode-tab${!isSignUp ? ' is-active' : ''}`}
            onClick={() => onChangeMode('login')}
          >
            Log In
          </button>
        </div>

        {/* Contextual Copy */}
        <div className="auth-screen-copy">
          <h2 id="auth-screen-title" className="auth-screen-title">
            {isSignUp
              ? hasUnsavedPuzzle
                ? 'Save your puzzle progress'
                : 'Create your Tessera account'
              : 'Welcome back'}
          </h2>
          <p className="auth-screen-subtitle">
            {isSignUp
              ? hasUnsavedPuzzle
                ? 'Sign up in one tap to save your current board, sorting trays, and photo so you never lose your progress.'
                : 'Save your photo puzzles, custom trays, and progress automatically across all your devices.'
              : hasUnsavedPuzzle
                ? 'Log in to save your current puzzle and access your saved puzzle library.'
                : 'Log in to resume your saved puzzles and sorting trays right where you left off.'}
          </p>
        </div>

        {isSignUp && (
          <ul className="auth-benefits-list" aria-label="Account benefits">
            <li>
              <Sparkles size={15} />
              <span>Automatic progress and custom tray saving</span>
            </li>
            <li>
              <Smartphone size={15} />
              <span>Pick up any puzzle on phone, tablet, or desktop</span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>Your uploaded photos stay private to your account</span>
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
                aria-label="Dismiss error"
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
                <span>Open in Browser to Sign In</span>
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
                ? 'Creating account…'
                : 'Logging in…'
              : isSignUp
                ? 'Sign up with Google'
                : 'Log in with Google'}
          </span>
        </button>

        {!isSignUp && (
          <div className="auth-login-note">
            <Check size={14} />
            <span>One-tap sign in with your Google account — no extra password needed.</span>
          </div>
        )}

        <div className="auth-screen-footer">
          {isSignUp ? (
            <>
              <span>Already have an account?</span>
              <button
                type="button"
                className="auth-inline-switch"
                onClick={() => onChangeMode('login')}
              >
                Log in
              </button>
            </>
          ) : (
            <>
              <span>New to Tessera?</span>
              <button
                type="button"
                className="auth-inline-switch"
                onClick={() => onChangeMode('signup')}
              >
                Sign up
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
            Continue playing without saving for now
          </button>
        )}
      </div>
    </div>
  );
}
