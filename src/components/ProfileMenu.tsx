import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from 'firebase/auth';
import {
  FolderOpen,
  LogIn,
  LogOut,
  Sparkles,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';
import type { AuthScreenMode } from './AuthScreen';

interface ProfileMenuProps {
  user: User | null;
  authBusy: boolean;
  savedCount: number;
  variant: 'studio' | 'workspace';
  hasUnsavedPuzzle?: boolean;
  showSaveNudge?: boolean;
  onDismissSaveNudge?: () => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
  onSignOut: () => void;
  onOpenLibrary?: () => void;
}

export function ProfileMenu({
  user,
  authBusy,
  savedCount,
  variant,
  hasUnsavedPuzzle = false,
  showSaveNudge = false,
  onDismissSaveNudge,
  onOpenAuth,
  onSignOut,
  onOpenLibrary,
}: ProfileMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const nudgeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen && !showSaveNudge) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      const insideAnchor = Boolean(anchorRef.current?.contains(target));
      const insideNudge = Boolean(nudgeRef.current?.contains(target));
      if (!insideAnchor && !insideNudge) {
        if (menuOpen) setMenuOpen(false);
        if (showSaveNudge) onDismissSaveNudge?.();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (menuOpen) setMenuOpen(false);
        if (showSaveNudge) onDismissSaveNudge?.();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen, showSaveNudge, onDismissSaveNudge]);

  const displayName =
    user?.displayName || user?.email?.split('@')[0] || 'Player';
  const initial = displayName.slice(0, 1).toUpperCase();

  const handleOpenAuthMode = (mode: AuthScreenMode) => {
    setMenuOpen(false);
    onDismissSaveNudge?.();
    onOpenAuth(mode);
  };

  return (
    <div ref={anchorRef} className={`profile-menu-anchor is-${variant}`}>
      <button
        type="button"
        id={variant === 'studio' ? 'btn-profile-menu' : 'btn-workspace-profile'}
        className={`profile-trigger-btn is-${variant}${user ? ' is-signed-in' : ''}${menuOpen ? ' is-open' : ''}`}
        onClick={() => {
          onDismissSaveNudge?.();
          setMenuOpen((v) => !v);
        }}
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        aria-label={user ? `Profile menu (${displayName})` : 'Profile options'}
        title={user ? displayName : 'Profile'}
      >
        {user ? (
          user.photoURL ? (
            <img
              src={user.photoURL}
              alt={displayName}
              className="profile-trigger-avatar"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span className="profile-trigger-initial" aria-hidden="true">
              {initial}
            </span>
          )
        ) : (
          <UserIcon size={variant === 'workspace' ? 16 : 18} />
        )}
        {!user && hasUnsavedPuzzle && (
          <span className="profile-unsaved-dot" aria-hidden="true" />
        )}
      </button>

      {/* Post-start gentle save callout portaled to body so tray backdrop-filter/transform never traps fixed positioning */}
      {!user &&
        showSaveNudge &&
        !menuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={nudgeRef}
            id="profile-save-nudge"
            className="profile-save-nudge"
            role="status"
            aria-live="polite"
          >
            <div className="profile-save-nudge-top">
              <span className="profile-save-nudge-title">
                <Sparkles size={13} /> Save your progress?
              </span>
              <button
                type="button"
                className="profile-nudge-dismiss"
                onClick={onDismissSaveNudge}
                aria-label="Dismiss save reminder"
              >
                <X size={13} />
              </button>
            </div>
            <p className="profile-save-nudge-copy">
              Sign up or log in to keep this puzzle synced across your devices.
            </p>
            <div className="profile-save-nudge-actions">
              <button
                type="button"
                id="btn-nudge-signup"
                className="btn-primary-xs"
                onClick={() => handleOpenAuthMode('signup')}
              >
                Sign Up
              </button>
              <button
                type="button"
                id="btn-nudge-login"
                className="profile-nudge-secondary"
                onClick={() => handleOpenAuthMode('login')}
              >
                Log In
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Profile Option Panel */}
      {menuOpen && (
        <div
          id="profile-option-panel"
          className={`profile-option-panel is-${variant}`}
          role="dialog"
          aria-label="Profile options"
        >
          {user ? (
            <>
              <div className="profile-panel-header">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={displayName}
                    className="profile-panel-avatar"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="profile-panel-initial" aria-hidden="true">
                    {initial}
                  </span>
                )}
                <div className="profile-panel-identity">
                  <strong>{displayName}</strong>
                  {user.email && <span>{user.email}</span>}
                </div>
              </div>

              <div className="profile-panel-meta">
                <FolderOpen size={14} />
                <span>
                  {savedCount} {savedCount === 1 ? 'saved puzzle' : 'saved puzzles'} synced
                </span>
              </div>

              <div className="profile-panel-actions">
                {onOpenLibrary && (
                  <button
                    type="button"
                    className="profile-panel-btn"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenLibrary();
                    }}
                  >
                    <FolderOpen size={15} />
                    <span>My Puzzles</span>
                  </button>
                )}
                <button
                  type="button"
                  id="btn-profile-signout"
                  className="profile-panel-btn is-subtle"
                  disabled={authBusy}
                  onClick={() => {
                    setMenuOpen(false);
                    onSignOut();
                  }}
                >
                  <LogOut size={15} />
                  <span>Sign out</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="profile-panel-guest">
                <span className="profile-guest-badge">Profile</span>
                <strong>{hasUnsavedPuzzle ? 'Progress not saved yet' : 'Not signed in'}</strong>
                <p>
                  {hasUnsavedPuzzle
                    ? 'Create an account or log in to save this puzzle and resume on any device.'
                    : 'Sign up or log in to save your puzzles, sorting trays, and progress across devices.'}
                </p>
              </div>

              <div className="profile-panel-actions">
                <button
                  type="button"
                  id="btn-profile-open-signup"
                  className="profile-panel-btn is-primary"
                  onClick={() => handleOpenAuthMode('signup')}
                >
                  <UserPlus size={15} />
                  <span>Sign Up</span>
                </button>
                <button
                  type="button"
                  id="btn-profile-open-login"
                  className="profile-panel-btn"
                  onClick={() => handleOpenAuthMode('login')}
                >
                  <LogIn size={15} />
                  <span>Log In</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
