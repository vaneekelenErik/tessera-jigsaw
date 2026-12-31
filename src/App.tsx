import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Sparkles, X } from 'lucide-react';
import type {
  ActiveWasgijContext,
  AiPuzzleMeta,
  BakedPuzzleAtlasResult,
  PuzzleLibraryEntry,
  PuzzleSettings,
  PuzzleState,
  WasgijPuzzleMeta,
} from './types/puzzle';
import type {
  ActiveMysterySnapContext,
  FriendshipRecord,
  MysterySnapDoc,
  PendingFriendInvite,
  PublicUserProfile,
  SnapReplyTarget,
  SolvedSnapRecord,
} from './types/social';
import { slicePuzzleInWorker } from './engine/workerClient';
import { createInitialPuzzleState } from './engine/puzzleFactory';
import {
  auth,
  getStandaloneBrowserUrl,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import {
  createCloudPuzzle,
  deleteCloudPuzzle,
  loadCloudPuzzle,
  saveCloudPuzzleStateImmediate,
  subscribeUserPuzzles,
} from './storage/cloudPuzzles';
import {
  getPuzzleAsset,
  savePuzzleAsset,
  savePuzzleStateImmediate,
  updateWasgijMetaProgress,
} from './storage/db';
import {
  acceptFriendInviteByToken,
  ensurePublicUserProfile,
  fetchFriendInviteByToken,
  findUserByHandle,
  normalizeHandle,
  sendFriendRequestByHandle,
  subscribeFriendships,
} from './storage/friends';
import {
  createSolvedSnapThumbnail,
  deleteSolvedSnapRecord,
  fetchMysterySnapMeta,
  listSnapAttempts,
  recordSnapAttempt,
  saveSolvedSnapRecord,
  subscribeReceivedSnaps,
  subscribeSentSnaps,
  subscribeSolvedSnaps,
  unlockMysterySnapMedia,
  updateSnapReaction,
  updateSolvedSnapReaction,
} from './storage/snaps';
import {
  showIncomingSnapSystemNotification,
  syncUnreadBadges,
} from './utils/notifications';
import {
  AuthScreen,
  type AuthAlertState,
  type AuthScreenMode,
} from './components/AuthScreen';
import {
  StudioView,
  type NewPuzzleLaunchConfig,
  type StudioTab,
} from './components/StudioView';
import { PuzzleWorkspace } from './components/PuzzleWorkspace';
import { MysteryEnvelopeModal } from './components/MysteryEnvelopeModal';
import { useI18n } from './i18n/I18nContext';

interface UnsavedPuzzleMeta {
  imageBlob: Blob;
  thumbnailBlob: Blob;
  sampleUrl?: string;
  width: number;
  height: number;
}

interface ActiveSession {
  id: string;
  title: string;
  imageUrl: string;
  baked: BakedPuzzleAtlasResult;
  initialState: PuzzleState;
  isSavedToCloud: boolean;
  unsavedMeta?: UnsavedPuzzleMeta;
  mysteryContext?: ActiveMysterySnapContext;
  mysteryBlob?: Blob;
  wasgijContext?: ActiveWasgijContext;
  wasgijMeta?: WasgijPuzzleMeta;
  aiMeta?: AiPuzzleMeta;
}

function parseTabFromPathname(pathname: string): StudioTab {
  if (/^\/inbox\/?$/i.test(pathname)) return 'inbox';
  if (/^\/puzzles\/?$/i.test(pathname)) return 'puzzles';
  if (/^\/friends\/?$/i.test(pathname)) return 'friends';
  return 'create';
}

function tabToPathname(tab: StudioTab): string {
  switch (tab) {
    case 'inbox':
      return '/inbox';
    case 'puzzles':
      return '/puzzles';
    case 'friends':
      return '/friends';
    default:
      return '/';
  }
}

function parseRouteFromLocation(): {
  snapId: string | null;
  addHandle: string | null;
  inviteToken: string | null;
} {
  if (typeof window === 'undefined') return { snapId: null, addHandle: null, inviteToken: null };
  const pathname = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const rawToken = params.get('invite')?.trim() || null;
  const validToken = rawToken && /^[A-Za-z0-9_-]{16,64}$/.test(rawToken) ? rawToken : null;

  const snapMatch = pathname.match(/^\/s\/([A-Za-z0-9_-]{8,64})\/?$/);
  if (snapMatch) return { snapId: snapMatch[1], addHandle: null, inviteToken: validToken };
  const addMatch = pathname.match(/^\/add\/([A-Za-z0-9_-]{3,24})\/?$/);
  if (addMatch) {
    return { snapId: null, addHandle: normalizeHandle(addMatch[1]), inviteToken: validToken };
  }
  return { snapId: null, addHandle: null, inviteToken: null };
}

function clearRouteUrl(targetTab?: StudioTab) {
  if (typeof window === 'undefined') return;
  const nextPath = targetTab ? tabToPathname(targetTab) : '/';
  if (window.location.pathname !== nextPath || window.location.search !== '') {
    window.history.replaceState({}, '', nextPath);
  }
}

export function App() {
  const { t, localizeWorkerMessage, localizeError } = useI18n();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authAlert, setAuthAlert] = useState<AuthAlertState | null>(null);

  // Dedicated Sign Up / Log In screen state
  const [authScreenOpen, setAuthScreenOpen] = useState(false);
  const [authScreenMode, setAuthScreenMode] = useState<AuthScreenMode>('signup');

  const [session, setSession] = useState<ActiveSession | null>(null);
  const [library, setLibrary] = useState<PuzzleLibraryEntry[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ percent: number; message: string } | null>(
    null
  );

  // Social & Mystery Snap state
  const [profile, setProfile] = useState<PublicUserProfile | null>(null);
  const [friendships, setFriendships] = useState<FriendshipRecord[]>([]);
  const [receivedSnaps, setReceivedSnaps] = useState<MysterySnapDoc[]>([]);
  const [sentSnaps, setSentSnaps] = useState<MysterySnapDoc[]>([]);
  const [solvedSnaps, setSolvedSnaps] = useState<SolvedSnapRecord[]>([]);
  const [activeStudioTab, setActiveStudioTab] = useState<StudioTab>(() =>
    typeof window !== 'undefined' ? parseTabFromPathname(window.location.pathname) : 'create'
  );
  const [myMysteryReaction, setMyMysteryReaction] = useState<string>('');
  const [myMysteryReactionStatus, setMyMysteryReactionStatus] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');
  const [pendingReplyTarget, setPendingReplyTarget] = useState<SnapReplyTarget | null>(null);

  // Mystery Envelope & Friend Invite link state
  const initialRoute = parseRouteFromLocation();
  const [pendingSnapId, setPendingSnapId] = useState<string | null>(initialRoute.snapId);
  const [pendingSnapInviteToken, setPendingSnapInviteToken] = useState<string | null>(
    initialRoute.snapId ? initialRoute.inviteToken : null
  );
  const [pendingInvite, setPendingInvite] = useState<PendingFriendInvite | null>(
    initialRoute.addHandle
      ? { handle: initialRoute.addHandle, inviteToken: initialRoute.inviteToken }
      : null
  );
  const [pendingInviteBusy, setPendingInviteBusy] = useState(false);
  const [envelopeSnap, setEnvelopeSnap] = useState<MysterySnapDoc | null>(null);
  const [envelopeLoading, setEnvelopeLoading] = useState(Boolean(initialRoute.snapId));
  const [envelopeError, setEnvelopeError] = useState<string | null>(null);
  const [envelopeRequiresAuth, setEnvelopeRequiresAuth] = useState(false);
  const [unlockingSnap, setUnlockingSnap] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [incomingSnapToast, setIncomingSnapToast] = useState<MysterySnapDoc | null>(null);

  const latestStateRef = useRef<PuzzleState | null>(null);
  const syncingUnsavedIdRef = useRef<string | null>(null);
  const failedCloudSaveIdsRef = useRef<Set<string>>(new Set());
  const cameFromSignedOutInviteRef = useRef(false);
  const autoAcceptingInviteRef = useRef(false);
  const autoUnwrapSnapAfterAuthRef = useRef(false);
  const autoUnwrapTriggeredForRef = useRef<string | null>(null);
  const loadedEnvelopeSnapIdRef = useRef<string | null>(null);
  const seenReceivedSnapIdsRef = useRef<Set<string>>(new Set());
  const receivedSnapsSeededForUidRef = useRef<string | null>(null);
  const solvedSnapIdsRef = useRef<Set<string>>(new Set());
  const incomingToastTimerRef = useRef<number | null>(null);
  const myMysteryReactionRef = useRef<string>('');
  const attemptWriteChainRef = useRef<Promise<void>>(Promise.resolve());

  // Sync browser tab title & PWA app badge with unopened received Snaps
  useEffect(() => {
    const solvedIds = new Set(solvedSnaps.map((s) => s.snapId));
    solvedSnapIdsRef.current = solvedIds;
    const unopenedCount = user
      ? receivedSnaps.filter((s) => !solvedIds.has(s.id)).length
      : 0;
    syncUnreadBadges(unopenedCount);
  }, [user, receivedSnaps, solvedSnaps]);

  // Open a Mystery Snap directly when user taps a browser/PWA notification
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; snapId?: string } | null;
      if (data?.type === 'OPEN_SNAP' && typeof data.snapId === 'string' && data.snapId) {
        loadedEnvelopeSnapIdRef.current = null;
        setIncomingSnapToast(null);
        setPendingSnapId(data.snapId);
        setPendingSnapInviteToken(null);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  const handleTabChange = useCallback((nextTab: StudioTab) => {
    setActiveStudioTab(nextTab);
    if (typeof window !== 'undefined') {
      const current = window.location.pathname;
      if (!current.startsWith('/s/') && !current.startsWith('/add/')) {
        const targetPath = tabToPathname(nextTab);
        if (current !== targetPath || window.location.search !== '') {
          window.history.pushState({ tab: nextTab }, '', targetPath);
        }
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const pathname = window.location.pathname;
      if (!pathname.startsWith('/s/') && !pathname.startsWith('/add/')) {
        setActiveStudioTab(parseTabFromPathname(pathname));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const disposeSessionResources = useCallback((oldSession: ActiveSession | null) => {
    if (!oldSession) return;
    URL.revokeObjectURL(oldSession.imageUrl);
    if (oldSession.wasgijContext?.clueImageUrl) {
      URL.revokeObjectURL(oldSession.wasgijContext.clueImageUrl);
    }
    for (const bmp of [...oldSession.baked.atlases, ...oldSession.baked.maskAtlases]) {
      try {
        bmp.close();
      } catch {
        // already closed or transferred
      }
    }
  }, []);

  // Gate all Firestore queries strictly inside onAuthStateChanged
  useEffect(() => {
    let unsubPuzzles: (() => void) | null = null;
    let unsubFriends: (() => void) | null = null;
    let unsubReceived: (() => void) | null = null;
    let unsubSent: (() => void) | null = null;
    let unsubSolved: (() => void) | null = null;

    const cleanupSubs = () => {
      if (unsubPuzzles) {
        unsubPuzzles();
        unsubPuzzles = null;
      }
      if (unsubFriends) {
        unsubFriends();
        unsubFriends = null;
      }
      if (unsubReceived) {
        unsubReceived();
        unsubReceived = null;
      }
      if (unsubSent) {
        unsubSent();
        unsubSent = null;
      }
      if (unsubSolved) {
        unsubSolved();
        unsubSolved = null;
      }
    };

    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      cleanupSubs();
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setLibrary([]);
        setProfile(null);
        setFriendships([]);
        setReceivedSnaps([]);
        setSentSnaps([]);
        setSolvedSnaps([]);
        setIncomingSnapToast(null);
        receivedSnapsSeededForUidRef.current = null;
        seenReceivedSnapIdsRef.current.clear();
        return;
      }

      setAuthAlert(null);
      setAuthScreenOpen(false);

      void ensurePublicUserProfile(nextUser)
        .then((prof) => setProfile(prof))
        .catch(() => {
          // Non-fatal if rules aren't deployed yet
        });

      unsubPuzzles = subscribeUserPuzzles(
        nextUser.uid,
        (entries) => setLibrary(entries),
        () => {
          setAuthAlert({
            message: t('app.syncLibraryError'),
            needsStandaloneBrowser: false,
            standaloneUrl: getStandaloneBrowserUrl(),
          });
        }
      );

      unsubFriends = subscribeFriendships(nextUser.uid, setFriendships, () => {});
      unsubReceived = subscribeReceivedSnaps(
        nextUser.uid,
        (list) => {
          setReceivedSnaps(list);
          if (receivedSnapsSeededForUidRef.current !== nextUser.uid) {
            receivedSnapsSeededForUidRef.current = nextUser.uid;
            seenReceivedSnapIdsRef.current = new Set(list.map((s) => s.id));
            return;
          }
          const fresh = list.find(
            (s) =>
              !seenReceivedSnapIdsRef.current.has(s.id) &&
              !solvedSnapIdsRef.current.has(s.id)
          );
          for (const s of list) {
            seenReceivedSnapIdsRef.current.add(s.id);
          }
          if (fresh) {
            setIncomingSnapToast(fresh);
            if (incomingToastTimerRef.current !== null) {
              window.clearTimeout(incomingToastTimerRef.current);
            }
            incomingToastTimerRef.current = window.setTimeout(() => {
              setIncomingSnapToast((cur) => (cur?.id === fresh.id ? null : cur));
            }, 10000);
            void showIncomingSnapSystemNotification({
              snap: fresh,
              title: t('notif.newSnapTitle', { name: fresh.senderName }),
              body: fresh.teaserHint
                ? `“${fresh.teaserHint}” · ${fresh.pieceCount} ${t('common.piecePlural')}`
                : t('notif.newSnapBody', { count: fresh.pieceCount }),
              onSelect: (selected) => {
                setIncomingSnapToast(null);
                loadedEnvelopeSnapIdRef.current = selected.id;
                setPendingSnapId(selected.id);
                setEnvelopeSnap(selected);
                setEnvelopeLoading(false);
                setEnvelopeError(null);
                setEnvelopeRequiresAuth(false);
                setUnlockError(null);
              },
            });
          }
        },
        () => {}
      );
      unsubSent = subscribeSentSnaps(nextUser.uid, setSentSnaps, () => {});
      unsubSolved = subscribeSolvedSnaps(nextUser.uid, setSolvedSnaps, () => {});
    });

    return () => {
      cleanupSubs();
      unsubAuth();
      if (incomingToastTimerRef.current !== null) {
        window.clearTimeout(incomingToastTimerRef.current);
      }
    };
  }, [t]);

  // Load Mystery Snap envelope metadata when opening `/s/:snapId`
  useEffect(() => {
    if (!pendingSnapId || !authReady) return;
    // Skip redundant re-fetch when signing in after metadata is already loaded
    // (avoids resetting envelopeLoading and racing with auto-unwrap on Snap Invites).
    if (loadedEnvelopeSnapIdRef.current === pendingSnapId) return;

    let cancelled = false;
    setEnvelopeLoading(true);
    setEnvelopeError(null);
    setEnvelopeRequiresAuth(false);
    setUnlockError(null);

    void fetchMysterySnapMeta(pendingSnapId)
      .then((docData) => {
        if (cancelled) return;
        if (!docData) {
          loadedEnvelopeSnapIdRef.current = null;
          setEnvelopeSnap(null);
          setEnvelopeError(t('app.snapNotFound'));
        } else {
          loadedEnvelopeSnapIdRef.current = docData.id;
          setEnvelopeSnap(docData);
        }
      })
      .catch(() => {
        if (cancelled) return;
        loadedEnvelopeSnapIdRef.current = null;
        if (!auth.currentUser) {
          // Friends-Only snaps deny unauthenticated reads -> invite 1-tap Google Sign-In
          setEnvelopeRequiresAuth(true);
          setEnvelopeSnap(null);
        } else {
          setEnvelopeSnap(null);
          setEnvelopeError(t('app.snapPrivateError'));
        }
      })
      .finally(() => {
        if (!cancelled) setEnvelopeLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [pendingSnapId, authReady, user, t]);

  // Handle `/add/:handle?invite=<token>` Friend Invite links
  useEffect(() => {
    if (!pendingInvite || !authReady) return;
    if (!user) {
      cameFromSignedOutInviteRef.current = true;
      setAuthScreenMode('signup');
      setAuthScreenOpen(true);
      return;
    }
    if (!profile) return;

    // 1. User just signed up / logged in from the top invite prompt with a verified invite token -> instant accept!
    if (pendingInvite.inviteToken && cameFromSignedOutInviteRef.current) {
      if (autoAcceptingInviteRef.current) return;
      autoAcceptingInviteRef.current = true;
      const tokenToAccept = pendingInvite.inviteToken;
      setPendingInviteBusy(true);

      void acceptFriendInviteByToken(profile, tokenToAccept)
        .then((res) => {
          setPendingInvite(null);
          clearRouteUrl('friends');
          setActiveStudioTab('friends');
          setAuthAlert({
            message:
              res.status === 'already_friends'
                ? t('app.inviteAlreadyFriends', {
                    name: res.inviter.displayName,
                    handle: res.inviter.handle,
                  })
                : t('app.inviteNowFriends', {
                    name: res.inviter.displayName,
                    handle: res.inviter.handle,
                  }),
            needsStandaloneBrowser: false,
            standaloneUrl: getStandaloneBrowserUrl(),
            tone: 'success',
          });
        })
        .catch((err) => {
          setPendingInvite(null);
          clearRouteUrl('friends');
          setAuthAlert({
            message: localizeError(err, 'app.inviteAcceptError'),
            needsStandaloneBrowser: false,
            standaloneUrl: getStandaloneBrowserUrl(),
          });
        })
        .finally(() => {
          cameFromSignedOutInviteRef.current = false;
          autoAcceptingInviteRef.current = false;
          setPendingInviteBusy(false);
        });
      return;
    }

    // 2. User was already signed in (or opened a legacy `/add/:handle` link without token) -> show crisp Accept/Decline card at top of Friends!
    if (pendingInvite.inviterName) return;
    let cancelled = false;
    setActiveStudioTab('friends');

    const resolveInviter = async () => {
      try {
        if (pendingInvite.inviteToken) {
          const docData = await fetchFriendInviteByToken(pendingInvite.inviteToken);
          if (cancelled) return;
          if (!docData) {
            setPendingInvite(null);
            clearRouteUrl('friends');
            setAuthAlert({
              message: t('app.inviteInvalid'),
              needsStandaloneBrowser: false,
              standaloneUrl: getStandaloneBrowserUrl(),
            });
            return;
          }
          if (docData.ownerId === profile.uid) {
            setPendingInvite(null);
            clearRouteUrl('friends');
            return;
          }
          setPendingInvite((prev) =>
            prev
              ? {
                  ...prev,
                  handle: docData.ownerHandle,
                  inviterName: docData.ownerName,
                  inviterUid: docData.ownerId,
                }
              : null
          );
        } else {
          const found = await findUserByHandle(pendingInvite.handle);
          if (cancelled) return;
          if (!found || found.uid === profile.uid) {
            setPendingInvite(null);
            clearRouteUrl('friends');
            if (!found) {
              setAuthAlert({
                message: t('app.handleNotFound', { handle: pendingInvite.handle }),
                needsStandaloneBrowser: false,
                standaloneUrl: getStandaloneBrowserUrl(),
              });
            }
            return;
          }
          setPendingInvite((prev) =>
            prev
              ? {
                  ...prev,
                  handle: found.handle || prev.handle,
                  inviterName: found.displayName,
                  inviterUid: found.uid,
                }
              : null
          );
        }
      } catch {
        // Keep handle-only card if lookup fails transiently
      }
    };

    void resolveInviter();
    return () => {
      cancelled = true;
    };
  }, [pendingInvite, authReady, user, profile, t, localizeError]);

  const handleAcceptPendingInvite = async () => {
    if (!pendingInvite || !profile || pendingInviteBusy) return;
    setPendingInviteBusy(true);
    try {
      if (pendingInvite.inviteToken) {
        const res = await acceptFriendInviteByToken(profile, pendingInvite.inviteToken);
        setPendingInvite(null);
        clearRouteUrl('friends');
        setActiveStudioTab('friends');
        setAuthAlert({
          message:
            res.status === 'already_friends'
              ? t('app.inviteAlreadyFriends', {
                  name: res.inviter.displayName,
                  handle: res.inviter.handle,
                })
              : t('app.inviteNowFriends', {
                  name: res.inviter.displayName,
                  handle: res.inviter.handle,
                }),
          needsStandaloneBrowser: false,
          standaloneUrl: getStandaloneBrowserUrl(),
          tone: 'success',
        });
      } else {
        const res = await sendFriendRequestByHandle(profile, pendingInvite.handle);
        setPendingInvite(null);
        clearRouteUrl('friends');
        setActiveStudioTab('friends');
        setAuthAlert({
          message:
            res.status === 'already_friends'
              ? t('app.inviteNowFriends', {
                  name: res.target.displayName,
                  handle: res.target.handle,
                })
              : t('app.inviteRequestSent', {
                  name: res.target.displayName,
                  handle: res.target.handle,
                }),
          needsStandaloneBrowser: false,
          standaloneUrl: getStandaloneBrowserUrl(),
          tone: 'success',
        });
      }
    } catch (err) {
      setAuthAlert({
        message: localizeError(err, 'app.inviteAcceptError'),
        needsStandaloneBrowser: false,
        standaloneUrl: getStandaloneBrowserUrl(),
      });
    } finally {
      setPendingInviteBusy(false);
    }
  };

  const handleDeclinePendingInvite = () => {
    cameFromSignedOutInviteRef.current = false;
    setPendingInvite(null);
    clearRouteUrl('friends');
  };

  // Save unsaved solo puzzles immediately upon sign-in
  useEffect(() => {
    if (
      !user ||
      !session ||
      session.isSavedToCloud ||
      !session.unsavedMeta ||
      session.mysteryContext ||
      failedCloudSaveIdsRef.current.has(session.id)
    ) {
      return;
    }
    if (syncingUnsavedIdRef.current === session.id) return;

    syncingUnsavedIdRef.current = session.id;
    const meta = session.unsavedMeta;
    const currentState =
      latestStateRef.current?.id === session.id
        ? latestStateRef.current
        : session.initialState;

    void createCloudPuzzle({
      uid: user.uid,
      id: session.id,
      title: session.title,
      imageBlob: meta.imageBlob,
      thumbnailBlob: meta.thumbnailBlob,
      sampleUrl: meta.sampleUrl,
      width: meta.width,
      height: meta.height,
      initialState: currentState,
    })
      .then(() => {
        setSession((prev) => {
          if (!prev || prev.id !== session.id) return prev;
          return {
            ...prev,
            isSavedToCloud: true,
            unsavedMeta: undefined,
          };
        });
      })
      .catch((err) => {
        console.error('[Tessera] Deferred cloud puzzle save failed:', err);
        failedCloudSaveIdsRef.current.add(session.id);
        setAuthAlert({
          message: t('app.saveActiveError'),
          needsStandaloneBrowser: false,
          standaloneUrl: getStandaloneBrowserUrl(),
        });
      })
      .finally(() => {
        if (syncingUnsavedIdRef.current === session.id) {
          syncingUnsavedIdRef.current = null;
        }
      });
  }, [user, session, t]);

  const handleOpenAuthScreen = useCallback((mode: AuthScreenMode) => {
    setAuthAlert(null);
    setAuthScreenMode(mode);
    setAuthScreenOpen(true);
  }, []);

  const handleContinueWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthAlert(null);
    try {
      const outcome = await signInWithGoogle();
      if (outcome.user) {
        setAuthScreenOpen(false);
      } else if (outcome.errorMessage) {
        setAuthAlert({
          message: localizeError(outcome.errorMessage, 'err.authFailed'),
          needsStandaloneBrowser: outcome.needsStandaloneBrowser,
          standaloneUrl: outcome.standaloneUrl,
        });
      }
    } finally {
      setAuthBusy(false);
    }
  }, [localizeError]);

  const handleSignOut = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signOutUser();
      setSession((prev) => {
        disposeSessionResources(prev);
        return null;
      });
      latestStateRef.current = null;
    } finally {
      setAuthBusy(false);
    }
  }, [disposeSessionResources]);

  const handleStartNewPuzzle = async (config: NewPuzzleLaunchConfig) => {
    setIsBusy(true);
    setAuthAlert(null);
    setProgressInfo({ percent: 4, message: t('app.preparingPuzzle') });

    try {
      const id = `puz-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;

      // Small quick-snap solo puzzles (<= 16 pieces) default to direct scatter around the board
      const isQuickSolo = config.rows * config.cols <= 16;
      const settings: PuzzleSettings = {
        targetPieceCount: config.targetPieceCount,
        rows: config.rows,
        cols: config.cols,
        rotationEnabled: config.rotationEnabled,
        sortingMode: isQuickSolo ? 'manual' : config.sortingMode,
        edgeDetection: config.edgeDetection,
        initialPlacement: isQuickSolo ? 'board_perimeter' : config.initialPlacement,
        seed,
        matTheme: config.matTheme,
      };

      const baked = await slicePuzzleInWorker({
        imageBlob: config.imageBlob,
        rows: settings.rows,
        cols: settings.cols,
        seed: settings.seed,
        runAutoSort: settings.sortingMode === 'auto',
        edgeDetection: settings.edgeDetection,
        onProgress: ({ percent, message }) =>
          setProgressInfo({ percent, message: localizeWorkerMessage(message) }),
      });

      const initialState = createInitialPuzzleState({ id, settings, baked });

      // Write-once IndexedDB persistence (guarantees offline/guest Wasgij & AI Studio preservation)
      try {
        await savePuzzleAsset({
          id,
          title: config.title,
          imageBlob: config.imageBlob,
          thumbnailBlob: config.thumbnailBlob,
          imageWidth: config.width,
          imageHeight: config.height,
          createdAt: Date.now(),
          mode: config.mode ?? 'classic',
          source: config.source ?? 'local_upload',
          templateMeta: config.templateMeta,
          wasgijMeta: config.wasgijMeta,
          aiMeta: config.aiMeta,
        });
        await savePuzzleStateImmediate(initialState);
      } catch {
        // Non-fatal if IndexedDB is restricted in private browsing
      }

      const activeUser = auth.currentUser;
      let savedToCloud = false;
      const cloudSafeSampleUrl = config.sampleUrl?.startsWith('/samples/')
        ? config.sampleUrl
        : undefined;

      if (activeUser) {
        setProgressInfo({ percent: 94, message: t('app.savingLibrary') });
        const saveParams = {
          uid: activeUser.uid,
          id,
          title: config.title,
          imageBlob: config.imageBlob,
          thumbnailBlob:
            config.mode === 'wasgij' && config.wasgijMeta?.clueImageBlob
              ? config.wasgijMeta.clueImageBlob
              : config.thumbnailBlob,
          sampleUrl: cloudSafeSampleUrl,
          width: config.width,
          height: config.height,
          initialState,
        };
        try {
          await createCloudPuzzle(saveParams);
          savedToCloud = true;
        } catch (firstErr) {
          // One quick retry for transient mobile network / token hiccups
          try {
            await new Promise((r) => window.setTimeout(r, 400));
            await createCloudPuzzle(saveParams);
            savedToCloud = true;
          } catch (retryErr) {
            console.error('[Tessera] Cloud puzzle save failed at 94%:', firstErr, retryErr);
            failedCloudSaveIdsRef.current.add(id);
            setAuthAlert({
              message: t('app.saveActiveError'),
              needsStandaloneBrowser: false,
              standaloneUrl: getStandaloneBrowserUrl(),
            });
          }
        }
      }

      const imageUrl = URL.createObjectURL(config.imageBlob);
      const wasgijContext: ActiveWasgijContext | undefined =
        config.mode === 'wasgij' && config.wasgijMeta
          ? {
              twistType: config.wasgijMeta.twistType,
              clueImageUrl: URL.createObjectURL(config.wasgijMeta.clueImageBlob),
              boxTagline: config.wasgijMeta.boxTagline,
              hintsLeaflet: config.wasgijMeta.hintsLeaflet,
              unlockedHintCount: config.wasgijMeta.unlockedHintCount,
              solutionRevealed: config.wasgijMeta.solutionRevealed,
            }
          : undefined;

      latestStateRef.current = initialState;

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id,
          title: config.title,
          imageUrl,
          baked,
          initialState,
          isSavedToCloud: savedToCloud,
          unsavedMeta: savedToCloud
            ? undefined
            : {
                imageBlob: config.imageBlob,
                thumbnailBlob: config.thumbnailBlob,
                sampleUrl: cloudSafeSampleUrl,
                width: config.width,
                height: config.height,
              },
          wasgijContext,
          wasgijMeta: config.wasgijMeta,
          aiMeta: config.aiMeta,
        };
      });
    } catch (err) {
      setAuthAlert({
        message: localizeError(err, 'app.startPuzzleError'),
        needsStandaloneBrowser: false,
        standaloneUrl: getStandaloneBrowserUrl(),
      });
    } finally {
      setIsBusy(false);
      setProgressInfo(null);
    }
  };

  // Opens an Inbox snap in the Mystery Envelope
  const handleOpenInboxSnap = (snap: MysterySnapDoc) => {
    loadedEnvelopeSnapIdRef.current = snap.id;
    setPendingSnapId(snap.id);
    setEnvelopeSnap(snap);
    setEnvelopeLoading(false);
    setEnvelopeError(null);
    setEnvelopeRequiresAuth(false);
    setUnlockError(null);
  };

  // Unlocks (and decrypts if passcode-protected) a Mystery Snap and launches blind solve mode
  const handleUnlockEnvelopeSnap = async (passcode?: string) => {
    if (!envelopeSnap) return;
    setUnlockingSnap(true);
    setUnlockError(null);

    try {
      // If this Snap came bundled with a friend invite token (?invite=...), connect as friends automatically
      if (pendingSnapInviteToken && profile && envelopeSnap.senderId !== profile.uid) {
        try {
          await acceptFriendInviteByToken(profile, pendingSnapInviteToken);
        } catch {
          // Non-fatal if already friends or token was rotated; still unwrap the Snap
        }
        setPendingSnapInviteToken(null);
      }

      const { imageBlob, secretCaption, passcodeProof } = await unlockMysterySnapMedia(
        envelopeSnap,
        passcode
      );

      const isQuickSnap = envelopeSnap.pieceCount <= 16;
      const settings: PuzzleSettings = {
        targetPieceCount: envelopeSnap.pieceCount,
        rows: envelopeSnap.rows,
        cols: envelopeSnap.cols,
        rotationEnabled: envelopeSnap.rotationEnabled,
        sortingMode: isQuickSnap ? 'manual' : 'auto',
        edgeDetection: isQuickSnap ? 'off' : 'corners_and_edges',
        initialPlacement: isQuickSnap ? 'board_perimeter' : 'tray',
        seed: envelopeSnap.seed,
        matTheme: 'dark',
      };

      const baked = await slicePuzzleInWorker({
        imageBlob,
        rows: settings.rows,
        cols: settings.cols,
        seed: settings.seed,
        runAutoSort: settings.sortingMode === 'auto',
        edgeDetection: settings.edgeDetection,
      });

      const baseState = createInitialPuzzleState({
        id: `snap-${envelopeSnap.id}`,
        settings,
        baked,
      });
      // CRITICAL: Never flash the full photo intro on Mystery Snaps!
      const mysteryState: PuzzleState = {
        ...baseState,
        hasPlayedIntro: true,
      };

      let attempts: ActiveMysterySnapContext['attempts'] = [];
      if (auth.currentUser) {
        try {
          attempts = await listSnapAttempts(
            envelopeSnap.id,
            envelopeSnap.visibility,
            auth.currentUser.uid,
            envelopeSnap.senderId
          );
        } catch {
          attempts = [];
        }
      }

      const existingMine = auth.currentUser
        ? attempts.find((a) => a.solverId === auth.currentUser?.uid)
        : undefined;
      const initialReaction = existingMine?.reactionEmoji ?? '';
      myMysteryReactionRef.current = initialReaction;
      setMyMysteryReaction(initialReaction);
      setMyMysteryReactionStatus(initialReaction ? 'saved' : 'idle');

      const imageUrl = URL.createObjectURL(imageBlob);
      latestStateRef.current = mysteryState;

      const mysteryContext: ActiveMysterySnapContext = {
        snap: envelopeSnap,
        unlockedCaption: secretCaption,
        unlockedPasscodeProof: passcodeProof,
        attempts,
        isSenderPreview: auth.currentUser?.uid === envelopeSnap.senderId,
      };

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: mysteryState.id,
          title: t('app.mysteryTitle', { name: envelopeSnap.senderName }),
          imageUrl,
          baked,
          initialState: mysteryState,
          isSavedToCloud: false,
          mysteryContext,
          mysteryBlob: imageBlob,
        };
      });

      loadedEnvelopeSnapIdRef.current = null;
      setPendingSnapId(null);
      setPendingSnapInviteToken(null);
      setEnvelopeSnap(null);
      autoUnwrapSnapAfterAuthRef.current = false;
      autoUnwrapTriggeredForRef.current = null;
      clearRouteUrl(activeStudioTab);
    } catch (err) {
      setUnlockError(localizeError(err, 'app.unlockSnapError'));
    } finally {
      setUnlockingSnap(false);
    }
  };

  const handleSignInToUnwrapSnap = (mode: AuthScreenMode) => {
    autoUnwrapSnapAfterAuthRef.current = true;
    handleOpenAuthScreen(mode);
  };

  // Auto-connect & unwrap immediately after signing in from a Snap Invite / Private Snap envelope
  useEffect(() => {
    if (
      !autoUnwrapSnapAfterAuthRef.current ||
      !user ||
      !profile ||
      !envelopeSnap ||
      envelopeLoading ||
      unlockingSnap ||
      envelopeSnap.visibility === 'passcode_link'
    ) {
      return;
    }
    if (autoUnwrapTriggeredForRef.current === envelopeSnap.id) return;
    autoUnwrapTriggeredForRef.current = envelopeSnap.id;
    autoUnwrapSnapAfterAuthRef.current = false;
    void handleUnlockEnvelopeSnap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, profile, envelopeSnap, envelopeLoading, unlockingSnap]);

  const handleMysteryComplete = (elapsedSeconds: number) => {
    const mysteryCtx = session?.mysteryContext;
    const activeSnap = mysteryCtx?.snap;
    const mysteryBlob = session?.mysteryBlob;
    const currentUser = auth.currentUser;
    if (!activeSnap || !mysteryCtx || !currentUser) return;

    const solverName =
      profile?.displayName ||
      currentUser.displayName ||
      currentUser.email?.split('@')[0] ||
      t('common.player');

    attemptWriteChainRef.current = attemptWriteChainRef.current.then(async () => {
      try {
        await recordSnapAttempt({
          snapId: activeSnap.id,
          solverId: currentUser.uid,
          solverName,
          passcodeProof: mysteryCtx.unlockedPasscodeProof,
          elapsedSeconds,
          reactionEmoji: myMysteryReactionRef.current,
        });
        const updatedAttempts = await listSnapAttempts(
          activeSnap.id,
          activeSnap.visibility,
          currentUser.uid,
          activeSnap.senderId
        );
        setSession((prev) => {
          if (!prev?.mysteryContext || prev.mysteryContext.snap.id !== activeSnap.id) return prev;
          return {
            ...prev,
            mysteryContext: {
              ...prev.mysteryContext,
              attempts: updatedAttempts,
            },
          };
        });
      } catch {
        // Non-fatal if leaderboard write fails
      }

      // Archive the revealed Mystery Snap into the user's personal Puzzles -> Snaps gallery
      try {
        const thumbnailDataUrl = mysteryBlob
          ? await createSolvedSnapThumbnail(mysteryBlob)
          : '';
        await saveSolvedSnapRecord({
          solverId: currentUser.uid,
          snap: activeSnap,
          unlockedCaption: mysteryCtx.unlockedCaption || '',
          elapsedSeconds,
          reactionEmoji: myMysteryReactionRef.current,
          thumbnailDataUrl,
        });
      } catch {
        // Non-fatal if solved archive write fails
      }
    });
  };

  const handleMysteryReact = (emoji: string) => {
    myMysteryReactionRef.current = emoji;
    setMyMysteryReaction(emoji);
    const mysteryCtx = session?.mysteryContext;
    const activeSnap = mysteryCtx?.snap;
    const currentUser = auth.currentUser;
    if (!activeSnap || !mysteryCtx || !currentUser) return;

    setMyMysteryReactionStatus('saving');
    const elapsed = latestStateRef.current?.elapsedSeconds ?? 0;
    const solverName =
      profile?.displayName ||
      currentUser.displayName ||
      currentUser.email?.split('@')[0] ||
      t('common.player');

    attemptWriteChainRef.current = attemptWriteChainRef.current.then(async () => {
      try {
        try {
          await updateSnapReaction({
            snapId: activeSnap.id,
            solverId: currentUser.uid,
            reactionEmoji: emoji,
          });
        } catch {
          await recordSnapAttempt({
            snapId: activeSnap.id,
            solverId: currentUser.uid,
            solverName,
            passcodeProof: mysteryCtx.unlockedPasscodeProof,
            elapsedSeconds: elapsed,
            reactionEmoji: emoji,
          });
        }

        await updateSolvedSnapReaction(currentUser.uid, activeSnap.id, emoji).catch(() => {});

        const updatedAttempts = await listSnapAttempts(
          activeSnap.id,
          activeSnap.visibility,
          currentUser.uid,
          activeSnap.senderId
        );
        setSession((prev) => {
          if (!prev?.mysteryContext || prev.mysteryContext.snap.id !== activeSnap.id) return prev;
          return {
            ...prev,
            mysteryContext: {
              ...prev.mysteryContext,
              attempts: updatedAttempts,
            },
          };
        });
        setMyMysteryReactionStatus('saved');
      } catch {
        setMyMysteryReactionStatus('error');
      }
    });
  };

  const handleResumePuzzle = async (puzzleId: string) => {
    if (!auth.currentUser) {
      handleOpenAuthScreen('login');
      return;
    }

    setIsBusy(true);
    setAuthAlert(null);
    setProgressInfo({ percent: 8, message: t('app.loadingSaved') });

    try {
      const loaded = await loadCloudPuzzle(puzzleId);
      if (!loaded) {
        setAuthAlert({
          message: t('app.resumeError'),
          needsStandaloneBrowser: false,
          standaloneUrl: getStandaloneBrowserUrl(),
        });
        return;
      }

      const baked = await slicePuzzleInWorker({
        imageBlob: loaded.imageBlob,
        rows: loaded.state.settings.rows,
        cols: loaded.state.settings.cols,
        seed: loaded.state.settings.seed,
        runAutoSort: false,
        edgeDetection: loaded.state.settings.edgeDetection,
        onProgress: ({ percent, message }) =>
          setProgressInfo({ percent, message: localizeWorkerMessage(message) }),
      });

      const imageUrl = URL.createObjectURL(loaded.imageBlob);
      const localAsset = await getPuzzleAsset(loaded.state.id).catch(() => undefined);
      const resumedWasgijContext: ActiveWasgijContext | undefined =
        localAsset?.mode === 'wasgij' && localAsset.wasgijMeta
          ? {
              twistType: localAsset.wasgijMeta.twistType,
              clueImageUrl: URL.createObjectURL(localAsset.wasgijMeta.clueImageBlob),
              boxTagline: localAsset.wasgijMeta.boxTagline,
              hintsLeaflet: localAsset.wasgijMeta.hintsLeaflet,
              unlockedHintCount: localAsset.wasgijMeta.unlockedHintCount,
              solutionRevealed: localAsset.wasgijMeta.solutionRevealed,
            }
          : undefined;

      const resumedState: PuzzleState = {
        ...loaded.state,
        hasPlayedIntro: true,
      };
      latestStateRef.current = resumedState;

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: loaded.state.id,
          title: loaded.title || t('library.title'),
          imageUrl,
          baked,
          initialState: resumedState,
          isSavedToCloud: true,
          wasgijContext: resumedWasgijContext,
          wasgijMeta: localAsset?.wasgijMeta,
          aiMeta: localAsset?.aiMeta,
        };
      });
    } catch (err) {
      setAuthAlert({
        message: localizeError(err, 'app.resumeError'),
        needsStandaloneBrowser: false,
        standaloneUrl: getStandaloneBrowserUrl(),
      });
    } finally {
      setIsBusy(false);
      setProgressInfo(null);
    }
  };

  const handleReplayPuzzle = async () => {
    if (!session) return;

    setIsBusy(true);
    setProgressInfo({ percent: 10, message: t('app.reshuffling') });
    try {
      let imageBlob: Blob;
      let baseSettings = session.initialState.settings;
      let title = session.title;

      if (session.mysteryBlob) {
        imageBlob = session.mysteryBlob;
      } else if (session.isSavedToCloud && auth.currentUser) {
        const loaded = await loadCloudPuzzle(session.id);
        if (!loaded) return;
        imageBlob = loaded.imageBlob;
        baseSettings = loaded.state.settings;
        title = loaded.title;
      } else if (session.unsavedMeta) {
        imageBlob = session.unsavedMeta.imageBlob;
      } else {
        return;
      }

      const freshSeed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      const nextSettings: PuzzleSettings = { ...baseSettings, seed: freshSeed };

      const baked = await slicePuzzleInWorker({
        imageBlob,
        rows: nextSettings.rows,
        cols: nextSettings.cols,
        seed: freshSeed,
        runAutoSort: nextSettings.sortingMode === 'auto',
        edgeDetection: nextSettings.edgeDetection,
        onProgress: ({ percent, message }) =>
          setProgressInfo({ percent, message: localizeWorkerMessage(message) }),
      });

      const freshState = createInitialPuzzleState({
        id: session.id,
        settings: nextSettings,
        baked,
      });
      if (session.mysteryContext || session.wasgijContext) {
        freshState.hasPlayedIntro = true;
      }

      if (session.isSavedToCloud && auth.currentUser) {
        await saveCloudPuzzleStateImmediate(freshState);
      }

      const imageUrl = URL.createObjectURL(imageBlob);
      const nextWasgijContext: ActiveWasgijContext | undefined = session.wasgijMeta
        ? {
            twistType: session.wasgijMeta.twistType,
            clueImageUrl: URL.createObjectURL(session.wasgijMeta.clueImageBlob),
            boxTagline: session.wasgijMeta.boxTagline,
            hintsLeaflet: session.wasgijMeta.hintsLeaflet,
            unlockedHintCount: 0,
            solutionRevealed: false,
          }
        : undefined;

      latestStateRef.current = freshState;

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: session.id,
          title,
          imageUrl,
          baked,
          initialState: freshState,
          isSavedToCloud: session.isSavedToCloud,
          unsavedMeta: session.unsavedMeta,
          mysteryContext: session.mysteryContext,
          mysteryBlob: session.mysteryBlob,
          wasgijContext: nextWasgijContext,
          wasgijMeta: session.wasgijMeta,
          aiMeta: session.aiMeta,
        };
      });
    } finally {
      setIsBusy(false);
      setProgressInfo(null);
    }
  };

  const handleExitToLibrary = () => {
    setSession((prev) => {
      disposeSessionResources(prev);
      return null;
    });
    latestStateRef.current = null;
  };

  const handleSendSnapBack = () => {
    const snap = session?.mysteryContext?.snap;
    if (snap) {
      setPendingReplyTarget({
        uid: snap.senderId,
        name: snap.senderName,
        handle: snap.senderHandle,
      });
    }
    handleTabChange('inbox');
    handleExitToLibrary();
  };

  const handleDeletePuzzle = async (puzzleId: string) => {
    if (!auth.currentUser) return;
    try {
      await deleteCloudPuzzle(puzzleId);
    } catch {
      setAuthAlert({
        message: t('app.deletePuzzleError'),
        needsStandaloneBrowser: false,
        standaloneUrl: getStandaloneBrowserUrl(),
      });
    }
  };

  const handleDeleteSolvedSnap = async (snapId: string) => {
    if (!auth.currentUser) return;
    try {
      await deleteSolvedSnapRecord(auth.currentUser.uid, snapId);
    } catch {
      setAuthAlert({
        message: t('app.deletePuzzleError'),
        needsStandaloneBrowser: false,
        standaloneUrl: getStandaloneBrowserUrl(),
      });
    }
  };

  const hasUnsavedPuzzle = Boolean(session && !session.isSavedToCloud && !session.mysteryContext);
  const showEnvelopeModal = Boolean(pendingSnapId || envelopeSnap);
  const envelopeAlreadyFriends = Boolean(
    envelopeSnap &&
      user &&
      friendships.some(
        (f) => f.status === 'accepted' && f.participants.includes(envelopeSnap.senderId)
      )
  );
  const authInviteSnapSender =
    envelopeSnap && (envelopeSnap.visibility === 'invite_link' || Boolean(pendingSnapInviteToken))
      ? {
          name: envelopeSnap.senderName,
          handle: envelopeSnap.senderHandle || undefined,
        }
      : null;

  return (
    <>
      {session ? (
        <PuzzleWorkspace
          key={`${session.id}-${session.initialState.settings.seed}`}
          title={session.title}
          imageUrl={session.imageUrl}
          baked={session.baked}
          initialState={session.initialState}
          user={user}
          profile={profile}
          onProfileUpdated={setProfile}
          authBusy={authBusy}
          savedCount={library.length}
          isSavedToCloud={session.isSavedToCloud}
          mysteryContext={session.mysteryContext}
          wasgijContext={session.wasgijContext}
          aiMeta={session.aiMeta}
          onWasgijHintUnlock={(count) => {
            void updateWasgijMetaProgress(session.id, { unlockedHintCount: count });
            setSession((prev) =>
              prev && prev.wasgijContext
                ? {
                    ...prev,
                    wasgijContext: { ...prev.wasgijContext, unlockedHintCount: count },
                    wasgijMeta: prev.wasgijMeta
                      ? { ...prev.wasgijMeta, unlockedHintCount: count }
                      : undefined,
                  }
                : prev
            );
          }}
          onWasgijComplete={() => {
            void updateWasgijMetaProgress(session.id, { solutionRevealed: true });
          }}
          myMysteryReaction={myMysteryReaction}
          myMysteryReactionStatus={myMysteryReactionStatus}
          onMysteryComplete={(elapsed) => handleMysteryComplete(elapsed)}
          onMysteryReact={(emoji) => handleMysteryReact(emoji)}
          onSendSnapBack={handleSendSnapBack}
          onStateChange={(next) => {
            latestStateRef.current = next;
          }}
          onOpenAuth={handleOpenAuthScreen}
          onSignOut={() => void handleSignOut()}
          onExitToLibrary={handleExitToLibrary}
          onOpenPuzzles={() => {
            handleTabChange('puzzles');
            handleExitToLibrary();
          }}
          onReplayPuzzle={() => void handleReplayPuzzle()}
        />
      ) : (
        <StudioView
          user={user}
          authReady={authReady}
          authBusy={authBusy}
          authAlert={!authScreenOpen ? authAlert : null}
          library={library}
          profile={profile}
          friendships={friendships}
          receivedSnaps={receivedSnaps}
          sentSnaps={sentSnaps}
          solvedSnaps={solvedSnaps}
          pendingInvite={pendingInvite}
          pendingInviteBusy={pendingInviteBusy}
          onAcceptPendingInvite={() => void handleAcceptPendingInvite()}
          onDeclinePendingInvite={handleDeclinePendingInvite}
          replyTarget={pendingReplyTarget}
          onClearReplyTarget={() => setPendingReplyTarget(null)}
          activeTab={activeStudioTab}
          onTabChange={handleTabChange}
          isBusy={isBusy}
          progressInfo={progressInfo}
          onProfileUpdated={setProfile}
          onOpenSnap={handleOpenInboxSnap}
          onOpenAuth={handleOpenAuthScreen}
          onSignOut={() => void handleSignOut()}
          onDismissAuthAlert={() => setAuthAlert(null)}
          onStartNewPuzzle={(cfg) => void handleStartNewPuzzle(cfg)}
          onResumePuzzle={(id) => void handleResumePuzzle(id)}
          onDeletePuzzle={(id) => void handleDeletePuzzle(id)}
          onDeleteSolvedSnap={(id) => void handleDeleteSolvedSnap(id)}
        />
      )}

      {incomingSnapToast && !showEnvelopeModal && (
        <div
          id="incoming-snap-toast"
          className="incoming-snap-toast"
          role="status"
          aria-live="polite"
        >
          <div className="incoming-snap-toast-icon" aria-hidden="true">
            <Sparkles size={18} />
          </div>
          <div className="incoming-snap-toast-body">
            <strong>{t('notif.newSnapTitle', { name: incomingSnapToast.senderName })}</strong>
            <span>
              {incomingSnapToast.teaserHint
                ? `“${incomingSnapToast.teaserHint}” · ${incomingSnapToast.pieceCount} ${t('common.piecePlural')}`
                : t('notif.newSnapBody', { count: incomingSnapToast.pieceCount })}
            </span>
          </div>
          <button
            type="button"
            id="btn-toast-unwrap-snap"
            className="btn-primary-xs"
            onClick={() => {
              const target = incomingSnapToast;
              setIncomingSnapToast(null);
              handleOpenInboxSnap(target);
            }}
          >
            {t('inbox.unwrapBtn')}
          </button>
          <button
            type="button"
            className="incoming-snap-toast-close"
            aria-label={t('common.close')}
            onClick={() => setIncomingSnapToast(null)}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {showEnvelopeModal && (
        <MysteryEnvelopeModal
          snap={envelopeSnap}
          loading={envelopeLoading}
          loadError={envelopeError}
          requiresSignIn={envelopeRequiresAuth}
          hasFriendInvite={Boolean(pendingSnapInviteToken)}
          alreadyFriendsWithSender={envelopeAlreadyFriends}
          user={user}
          unlocking={unlockingSnap}
          unlockError={unlockError}
          onUnlock={(passcode) => void handleUnlockEnvelopeSnap(passcode)}
          onOpenAuth={handleOpenAuthScreen}
          onSignInToUnwrap={handleSignInToUnwrapSnap}
          onClose={() => {
            loadedEnvelopeSnapIdRef.current = null;
            setPendingSnapId(null);
            setPendingSnapInviteToken(null);
            setEnvelopeSnap(null);
            setEnvelopeError(null);
            setUnlockError(null);
            autoUnwrapSnapAfterAuthRef.current = false;
            autoUnwrapTriggeredForRef.current = null;
            clearRouteUrl(activeStudioTab);
          }}
        />
      )}

      <AuthScreen
        isOpen={authScreenOpen}
        mode={authScreenMode}
        authBusy={authBusy}
        authAlert={authAlert}
        hasUnsavedPuzzle={hasUnsavedPuzzle}
        inviteFromHandle={pendingInvite?.handle ?? null}
        inviteSnapSender={authInviteSnapSender}
        onChangeMode={(nextMode) => {
          setAuthAlert(null);
          setAuthScreenMode(nextMode);
        }}
        onContinueWithGoogle={() => void handleContinueWithGoogle()}
        onClose={() => setAuthScreenOpen(false)}
        onDismissAlert={() => setAuthAlert(null)}
      />
    </>
  );
}

export default App;
