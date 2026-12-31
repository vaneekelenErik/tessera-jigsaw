import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from 'firebase/auth';
import {
  AtSign,
  Check,
  FolderOpen,
  LogIn,
  LogOut,
  Pencil,
  Share2,
  Sparkles,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';
import {
  claimUserHandle,
  getOrCreateFriendInviteToken,
  isValidHandle,
} from '../storage/friends';
import { buildFriendInviteUrl } from '../storage/snaps';
import type { PublicUserProfile } from '../types/social';
import type { AuthScreenMode } from './AuthScreen';

interface ProfileMenuProps {
  user: User | null;
  profile?: PublicUserProfile | null;
  onProfileUpdated?: (next: PublicUserProfile) => void;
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
  profile,
  onProfileUpdated,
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
  const [editingHandle, setEditingHandle] = useState(false);
  const [handleDraft, setHandleDraft] = useState(profile?.handle ?? '');
  const [handleBusy, setHandleBusy] = useState(false);
  const [handleMsg, setHandleMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const nudgeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (profile?.handle) {
      setHandleDraft(profile.handle);
    }
  }, [profile?.handle]);

  useEffect(() => {
    if (!menuOpen) {
      setEditingHandle(false);
      setHandleMsg(null);
    }
  }, [menuOpen]);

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

  const handleSaveProfileHandle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || handleBusy) return;
    setHandleMsg(null);
    if (!isValidHandle(handleDraft)) {
      setHandleMsg({ kind: 'err', text: 'Use 3–24 chars (letters, numbers, _ or -).' });
      return;
    }
    setHandleBusy(true);
    try {
      const updated = await claimUserHandle(user, handleDraft);
      onProfileUpdated?.(updated);
      setHandleDraft(updated.handle);
      setEditingHandle(false);
      setHandleMsg({ kind: 'ok', text: `Claimed @${updated.handle}` });
    } catch (err) {
      setHandleMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not save handle.',
      });
    } finally {
      setHandleBusy(false);
    }
  };

  const handleCopyInviteFromProfile = async () => {
    if (!profile?.handle || inviteBusy) return;
    setInviteBusy(true);
    try {
      const token = await getOrCreateFriendInviteToken(profile);
      const url = buildFriendInviteUrl(profile.handle, token);
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      setHandleMsg({ kind: 'err', text: 'Could not copy invite link.' });
    } finally {
      setInviteBusy(false);
    }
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

              {/* Friend @handle section — always findable & creatable/editable from Profile */}
              <div className="profile-handle-section">
                <div className="profile-handle-label-row">
                  <span className="profile-handle-label">
                    <AtSign size={12} /> Friend Handle
                  </span>
                  {profile?.handle && !editingHandle && (
                    <button
                      type="button"
                      id="btn-profile-edit-handle"
                      className="profile-handle-edit-btn"
                      onClick={() => {
                        setHandleDraft(profile.handle);
                        setHandleMsg(null);
                        setEditingHandle(true);
                      }}
                    >
                      <Pencil size={11} />
                      <span>Edit</span>
                    </button>
                  )}
                </div>

                {profile?.handle && !editingHandle ? (
                  <div className="profile-handle-display-row">
                    <strong className="profile-handle-value">@{profile.handle}</strong>
                    <button
                      type="button"
                      id="btn-profile-copy-invite"
                      className="profile-handle-invite-btn"
                      disabled={inviteBusy}
                      onClick={() => void handleCopyInviteFromProfile()}
                      title="Copy your friend invite link"
                    >
                      {copiedInvite ? <Check size={12} /> : <Share2 size={12} />}
                      <span>{copiedInvite ? 'Copied' : 'Invite'}</span>
                    </button>
                  </div>
                ) : (
                  <form
                    className="profile-handle-form"
                    onSubmit={(e) => void handleSaveProfileHandle(e)}
                  >
                    <input
                      type="text"
                      id="input-profile-handle"
                      className="profile-handle-input"
                      placeholder="e.g. puzzle_pal"
                      value={handleDraft}
                      onChange={(e) => setHandleDraft(e.target.value)}
                      maxLength={24}
                      autoComplete="off"
                    />
                    <button
                      type="submit"
                      id="btn-profile-save-handle"
                      className="btn-primary-xs"
                      disabled={handleBusy || !handleDraft.trim()}
                    >
                      {handleBusy ? '…' : profile?.handle ? 'Save' : 'Claim'}
                    </button>
                    {editingHandle && (
                      <button
                        type="button"
                        className="profile-handle-cancel-btn"
                        onClick={() => {
                          setEditingHandle(false);
                          setHandleDraft(profile?.handle ?? '');
                          setHandleMsg(null);
                        }}
                        aria-label="Cancel handle edit"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </form>
                )}

                {handleMsg && (
                  <span className={`profile-handle-msg is-${handleMsg.kind}`}>
                    {handleMsg.text}
                  </span>
                )}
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
