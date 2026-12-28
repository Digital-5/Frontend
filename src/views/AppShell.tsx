import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, AppState, BackHandler, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { setBackgroundColorAsync } from 'expo-system-ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ChatOverview, { formatChatListTime, type Chat } from './ChatOverview';
import SignupView from './SignupView';
import ActivationView from './ActivationView';
import { useAccountAccess, useInviteResponseError } from './useAccountAccess';
import { useScreenSecurity } from './useScreenSecurity';
import ChatView from './ChatView';
import { pickChatPhoto } from './photoPicker';
import SettingsView from './SettingsView';
import ProfileView from './ProfileView';
import ActionButton from '../components/ActionButton';
import type { InboxActions } from '../components/InboxProtection';
import LoadingView from '../components/LoadingView';
import { PrivacyCover, ScreenPrivacy } from '../components/ScreenPrivacy';
import TransferSendView from './TransferSendView';
import TransferReceiveView from './TransferReceiveView';
import { palettes, type ThemePreference } from '../theme/lucidColors';
import { LucidTypeScale } from '../theme/lucidFonts';
import { ThemeContext, useTheme, useThemeMode } from '../theme/useTheme';
import {
  loadApiUrl, loadThemePreference, loadVerboseDeliveryLabels, POLL_INTERVAL_MS,
  saveThemePreference, saveVerboseDeliveryLabels,
} from '../service/config';
import { ApiError, requireRelayAccess, unsupportedDeliveryControls, type DeliveryRequest } from '../service/api';
import { errorDetails, errorText } from '../service/errorDetails';
import {
  pushAvailable, readNotificationPermission, syncPushStatus, watchPush, type NotificationPermissionState,
} from '../service/Notifications';
import * as Messenger from '../service/Messenger';
import type { Account, ChatMessage, Contact, Profile } from '../service/Messenger';

type ViewName = 'chats' | 'newChat' | 'chat' | 'settings' | 'profile' | 'transferSend' | 'transferReceive';

const invitationActions = {
  onLoad: Messenger.loadInvitation,
  onCreate: Messenger.createInvitation,
  onCancel: Messenger.cancelInvitation,
};

const blockedActions = {
  onReadBlocked: Messenger.getBlockedContacts,
  onUnblock: Messenger.unblockContact,
};

// How long the chat list highlights a changed identity.
const MOVED_CHIP_MS = 3 * 24 * 60 * 60 * 1000;
const REQUESTS_INITIAL_DELAY_MS = 150;
const REQUESTS_RESUME_COOLDOWN_MS = 30_000;
const REQUESTS_POLL_INTERVAL_MS = 60_000;
const REQUESTS_MAX_BACKOFF_MS = 300_000;
const REQUESTS_CACHE_TTL_MS = 5_000;

const persistThemePreference = (preference: ThemePreference) => saveThemePreference(preference);
const persistVerboseDeliveryLabels = (enabled: boolean) => saveVerboseDeliveryLabels(enabled);

function useOptimisticSetting<T>(initial: T, persist: (value: T) => Promise<void>) {
  const [value, setValue] = useState<T>(initial);
  const confirmedRef = useRef<T>(initial);
  const pendingRef = useRef<{ hasPending: boolean; value: T }>({ hasPending: false, value: initial });
  const drainingRef = useRef(false);
  const seqRef = useRef(0);
  const waitersRef = useRef<Array<{ seq: number; resolve: () => void; reject: (error: unknown) => void }>>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const hydrate = useCallback((loaded: T) => {
    if (seqRef.current > 0) return;
    confirmedRef.current = loaded;
    setValue(loaded);
  }, []);

  const update = useCallback((next: T): Promise<void> => {
    if (!drainingRef.current && confirmedRef.current === next) {
      setValue(next);
      return Promise.resolve();
    }
    const seq = ++seqRef.current;
    pendingRef.current = { hasPending: true, value: next };
    setValue(next);

    const promise = new Promise<void>((resolve, reject) => {
      waitersRef.current.push({ seq, resolve, reject });
    });

    if (!drainingRef.current) {
      drainingRef.current = true;
      void (async () => {
        try {
          while (pendingRef.current.hasPending) {
            const target = pendingRef.current.value;
            const batchSeq = seqRef.current;
            pendingRef.current.hasPending = false;

            if (confirmedRef.current !== target) {
              try {
                await persist(target);
                confirmedRef.current = target;
              } catch (e) {
                const settled = waitersRef.current.filter(w => w.seq <= batchSeq);
                waitersRef.current = waitersRef.current.filter(w => w.seq > batchSeq);
                if (!pendingRef.current.hasPending) {
                  drainingRef.current = false;
                  if (mountedRef.current) setValue(confirmedRef.current);
                  for (const w of settled) w.reject(e);
                  return;
                }
                for (const w of settled) w.resolve();
                continue;
              }
            }

            const settled = waitersRef.current.filter(w => w.seq <= batchSeq);
            waitersRef.current = waitersRef.current.filter(w => w.seq > batchSeq);
            if (!pendingRef.current.hasPending) {
              drainingRef.current = false;
              for (const w of settled) w.resolve();
              return;
            }
            for (const w of settled) w.resolve();
          }
        } finally {
          drainingRef.current = false;
        }
      })();
    }

    return promise;
  }, [persist]);

  return { value, hydrate, update };
}

export default function AppShell() {
  const {
    value: preference,
    hydrate: hydrateTheme,
    update: updateTheme,
  } = useOptimisticSetting<ThemePreference>('system', persistThemePreference);
  const {
    value: verboseDeliveryLabels,
    hydrate: hydrateVerbose,
    update: updateVerbose,
  } = useOptimisticSetting<boolean>(false, persistVerboseDeliveryLabels);
  const mode = useThemeMode(preference);
  const [themeReady, setThemeReady] = useState(false);
  const [themeError, setThemeError] = useState('');

  useEffect(() => {
    let active = true;
    const recordStartupError = (operation: string, e: unknown) => {
      if (!active) return;
      const next = `${operation}\n${errorDetails(e)}`;
      setThemeError((prev) => (prev ? `${prev}\n${next}` : next));
    };
    const loadVerbose = typeof loadVerboseDeliveryLabels === 'function'
      ? loadVerboseDeliveryLabels().then((value) => { if (active) hydrateVerbose(value); })
        .catch((e: unknown) => recordStartupError('Load diagnostics setting', e))
      : Promise.resolve();
    void Promise.all([
      loadThemePreference().then((value) => { if (active) hydrateTheme(value); })
        .catch((e: unknown) => recordStartupError('Load appearance', e)),
      loadVerbose,
    ]).finally(() => { if (active) setThemeReady(true); });
    return () => { active = false; };
  }, [hydrateTheme, hydrateVerbose]);

  // Keeps the native root view behind the app in the applied palette, e.g. during keyboard transitions.
  useEffect(() => {
    void setBackgroundColorAsync(palettes[mode].surface)?.catch?.(() => undefined);
  }, [mode]);

  return (
    <ThemeContext.Provider value={mode}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      {themeReady ? (
        <AppContent
          initialError={themeError}
          themePreference={preference}
          onChangeTheme={updateTheme}
          verboseDeliveryLabels={verboseDeliveryLabels}
          onChangeVerboseDeliveryLabels={updateVerbose}
        />
      ) : <LoadingView />}
    </ThemeContext.Provider>
  );
}

function AppContent({
  initialError,
  themePreference,
  onChangeTheme,
  verboseDeliveryLabels,
  onChangeVerboseDeliveryLabels,
}: {
  initialError: string;
  themePreference: ThemePreference;
  onChangeTheme: (preference: ThemePreference) => Promise<void>;
  verboseDeliveryLabels: boolean;
  onChangeVerboseDeliveryLabels: (enabled: boolean) => Promise<void>;
}) {
  const LucidColors = palettes[useTheme()];
  const insets = useSafeAreaInsets();
  const fallbackContainerStyle = {
    flexGrow: 1,
    justifyContent: 'center' as const,
    paddingLeft: (insets.left ?? 0) + 24,
    paddingRight: (insets.right ?? 0) + 24,
    paddingTop: insets.top + 24,
    paddingBottom: insets.bottom + 24,
    gap: 16,
  };
  // The web preview has neither a native account nor a SecureStore cleanup marker.
  const [startup, setStartup] = useState<'loading' | 'ready' | 'cleanupFailed' | 'loadFailed'>(
    Platform.OS === 'web' ? 'ready' : 'loading',
  );
  const [currentView, setCurrentView] = useState<ViewName>('chats');
  const [selectedChat, setSelectedChat] = useState<Contact | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [profile, setProfile] = useState<Profile>({ displayName: '', status: '' });
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState('');
  const [error, setError] = useState(initialError);
  const signupFeedback = useInviteResponseError();
  const clearSignupFeedback = signupFeedback.clear;
  const [pendingUsername, setPendingUsername] = useState<string>();
  const [pendingMove, setPendingMove] = useState<Messenger.TransferApproval>();
  const [showActivation, setShowActivation] = useState(true);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushPermission, setPushPermission] = useState<NotificationPermissionState>('undetermined');
  const [pushError, setPushError] = useState('');
  const [serverVersion, setServerVersion] = useState(0);
  const [deliveryRequestCount, setDeliveryRequestCount] = useState(0);
  const [hasQueued, setHasQueued] = useState(false);
  const [queueVersion, setQueueVersion] = useState(0);
  const pushSyncSeq = useRef(0);
  const nextPushSync = useCallback(() => ++pushSyncSeq.current, []);
  const enablingPushRef = useRef(false);
  const recordError = useCallback((operation: string, e: unknown) => {
    setError(`${operation}\n${errorDetails(e)}`);
  }, []);
  const {
    access, local, accessFailure, isChecking, checking, pollNow, refresh: checkAccess,
    claim, claimError, onClaimEdit, onClaimFormUnmount, restore, onRelayError,
  } = useAccountAccess(account?.userId, recordError, { hasQueued, queueVersion });
  const localRef = useRef(local);
  localRef.current = local;
  const accountUserId = !local && access?.canUseApp ? account?.userId : undefined;
  const localUserId = local ? account?.userId : accountUserId;
  const needsActivation = access?.canClaimInvite && (!access.canUseApp || (showActivation && currentView === 'chats'));
  // 'chats' also hosts signup and activation. Only known non-sensitive destinations may opt out.
  const isChatList = currentView === 'chats' && !!localUserId && !needsActivation;
  const isGeneralSettings = currentView === 'settings' && !account;
  const security = useScreenSecurity(!isChatList && !isGeneralSettings);
  const currentViewRef = useRef<ViewName>(currentView);
  currentViewRef.current = currentView;
  const requestScope = accountUserId ? `${serverVersion}:${accountUserId}` : undefined;
  const requestScopeRef = useRef<string | undefined>(requestScope);
  requestScopeRef.current = requestScope;
  const requestsOpRef = useRef<symbol | null>(null);
  const requestsInFlightRef = useRef<{
    scope: string;
    op: symbol;
    promise: Promise<DeliveryRequest[]>;
    consumed: boolean;
  } | null>(null);
  const requestsCacheRef = useRef<{
    scope: string;
    rows?: DeliveryRequest[];
    unsupportedError?: unknown;
    fetchedAt: number;
    consumed: boolean;
  } | null>(null);
  const requestsUnsupportedRef = useRef(false);
  const requestsLastFetchAtRef = useRef(0);
  const requestsFailuresRef = useRef(0);
  const requestsNextAllowedAtRef = useRef(0);

  const refreshDeliveryRequests = useCallback(async (trigger: 'initial' | 'resume' | 'push' | 'interval') => {
    const scope = requestScopeRef.current;
    if (!scope || typeof Messenger.getDeliveryRequests !== 'function') return;
    if (requestsUnsupportedRef.current || checking.current) return;
    if (trigger === 'initial' && (currentViewRef.current === 'settings' || requestsLastFetchAtRef.current > 0)) return;
    if (trigger === 'interval' && currentViewRef.current === 'settings') return;
    const now = Date.now();
    if (trigger === 'resume' && now - requestsLastFetchAtRef.current < REQUESTS_RESUME_COOLDOWN_MS) return;
    if (trigger === 'interval' && now < requestsNextAllowedAtRef.current) return;
    if (requestsInFlightRef.current?.scope === scope) return;

    const op = Symbol();
    requestsOpRef.current = op;
    const promise = Messenger.getDeliveryRequests();
    const entry = { scope, op, promise, consumed: false };
    requestsInFlightRef.current = entry;
    try {
      const rows = await promise;
      if (requestsOpRef.current === op && requestScopeRef.current === scope) {
        const fetchedAt = Date.now();
        requestsFailuresRef.current = 0;
        requestsNextAllowedAtRef.current = 0;
        requestsLastFetchAtRef.current = fetchedAt;
        requestsCacheRef.current = { scope, rows, fetchedAt, consumed: entry.consumed };
        setDeliveryRequestCount(rows.length);
      }
    } catch (e) {
      if (requestsOpRef.current === op && requestScopeRef.current === scope) {
        if (unsupportedDeliveryControls(e)) {
          requestsUnsupportedRef.current = true;
          requestsCacheRef.current = { scope, unsupportedError: e, fetchedAt: Date.now(), consumed: entry.consumed };
          setDeliveryRequestCount(0);
        } else {
          if (e instanceof ApiError && e.status === 401) onRelayError(e);
          requestsFailuresRef.current += 1;
          requestsNextAllowedAtRef.current = Date.now() + Math.min(
            REQUESTS_POLL_INTERVAL_MS * 2 ** requestsFailuresRef.current,
            REQUESTS_MAX_BACKOFF_MS,
          );
        }
      }
    } finally {
      if (requestsInFlightRef.current?.op === op) requestsInFlightRef.current = null;
    }
  }, [checking, onRelayError]);

  const readInboxRequests = useCallback(async (): Promise<DeliveryRequest[]> => {
    const scope = requestScopeRef.current;
    const cache = requestsCacheRef.current;
    if (scope && cache && cache.scope === scope && !cache.consumed && Date.now() - cache.fetchedAt < REQUESTS_CACHE_TTL_MS) {
      cache.consumed = true;
      if (cache.unsupportedError !== undefined) throw cache.unsupportedError;
      if (cache.rows !== undefined) {
        setDeliveryRequestCount(cache.rows.length);
        return cache.rows;
      }
    }
    if (scope && requestsInFlightRef.current?.scope === scope) {
      requestsInFlightRef.current.consumed = true;
      return requestsInFlightRef.current.promise;
    }
    const op = Symbol();
    requestsOpRef.current = op;
    const promise = Messenger.getDeliveryRequests();
    if (scope) {
      requestsInFlightRef.current = { scope, op, promise, consumed: true };
    }
    try {
      const rows = await promise;
      if (requestsOpRef.current === op && requestScopeRef.current === scope) {
        const fetchedAt = Date.now();
        requestsUnsupportedRef.current = false;
        requestsFailuresRef.current = 0;
        requestsNextAllowedAtRef.current = 0;
        requestsLastFetchAtRef.current = fetchedAt;
        requestsCacheRef.current = scope ? { scope, rows, fetchedAt, consumed: true } : null;
        setDeliveryRequestCount(rows.length);
      }
      return rows;
    } catch (e) {
      if (requestsOpRef.current === op && requestScopeRef.current === scope && unsupportedDeliveryControls(e)) {
        requestsUnsupportedRef.current = true;
        setDeliveryRequestCount(0);
      }
      throw e;
    } finally {
      if (requestsInFlightRef.current?.op === op) requestsInFlightRef.current = null;
    }
  }, []);

  const inboxActions = useMemo<InboxActions>(() => {
    const invalidateRequests = () => {
      requestsOpRef.current = null;
      requestsInFlightRef.current = null;
      requestsCacheRef.current = null;
    };
    const resolveDecision = async (run: () => Promise<void>) => {
      const scope = requestScopeRef.current;
      invalidateRequests();
      await run();
      invalidateRequests();
      if (requestScopeRef.current === scope) {
        setDeliveryRequestCount((count) => Math.max(0, count - 1));
      }
    };
    return {
      onReadProtection: Messenger.getInboxProtection,
      onEnableProtection: Messenger.enableInboxProtection,
      onReadRequests: readInboxRequests,
      onAccept: (senderId, requestId) => resolveDecision(() => Messenger.acceptDeliveryRequest(senderId, requestId)),
      onDecline: (senderId) => resolveDecision(() => Messenger.declineDeliveryRequest(senderId)),
      onBlock: (senderId) => resolveDecision(() => Messenger.blockDeliveryRequest(senderId)),
    };
  }, [readInboxRequests]);
  const blockContact = useCallback(async (senderId: string) => {
    requestsOpRef.current = null;
    requestsInFlightRef.current = null;
    requestsCacheRef.current = null;
    await Messenger.blockDeliveryRequest(senderId);
    requestsOpRef.current = null;
    requestsInFlightRef.current = null;
    requestsCacheRef.current = null;
  }, []);
  const chatSession = useRef(0);
  const addChatSession = useRef(0);
  const isAddingChatRef = useRef(false);
  isAddingChatRef.current = currentView === 'newChat';
  const selectedChatRef = useRef<Contact | null>(null);
  selectedChatRef.current = currentView === 'chat' && localUserId && !needsActivation ? selectedChat : null;

  // Open and subscription reads share one ordering, including a quick reopen
  // of the same peer. A slow snapshot must not undo a newer delivery receipt.
  const messageRead = useRef(0);
  const loadChatMessages = useCallback(async (peer: string): Promise<boolean> => {
    const request = ++messageRead.current;
    const isCurrent = () => request === messageRead.current && selectedChatRef.current?.userId === peer;
    try {
      const items = await Messenger.getMessages(peer);
      if (isCurrent()) {
        setMessages(items);
        setMessagesError('');
        return true;
      }
      return false;
    } catch (e) {
      if (isCurrent()) {
        setMessagesError('Could not load chat history.');
        throw e;
      }
      return false;
    } finally {
      if (isCurrent()) setLoadingMessages(false);
    }
  }, []);

  const refresh = useCallback(async (isCurrent: () => boolean = () => true, restoring = false) => {
    const savedAccount = await Messenger.getAccount();
    if (!savedAccount || !isCurrent()) return;
    const [savedContacts, savedProfile] = await Promise.all([
      Messenger.getContacts(), Messenger.getProfile(), restoring && restore(savedAccount.userId),
    ]);
    if (!isCurrent()) return;
    setAccount(savedAccount);
    setContacts(savedContacts);
    setProfile(savedProfile);
  }, [restore]);

  useEffect(() => {
    if (startup !== 'loading') return;
    let active = true;
    const load = async () => {
      await Messenger.resumeAccountErasure();
      if (!active) return;
      try {
        await loadApiUrl();
        const pending = await Messenger.getPendingUsername();
        const move = await Messenger.pendingPhoneMove();
        if (!active) return;
        if (move) {
          setPendingMove(move === 'receiving' ? undefined : move);
          setCurrentView(move === 'receiving' ? 'transferReceive' : 'transferSend');
        }
        setPendingUsername(pending);
        await refresh(() => active, true);
        if (active) setStartup('ready');
      } catch {
        if (!active) return;
        // A vault decoding error may contain part of a saved invitation.
        setError('Could not load local account data.');
        setStartup('loadFailed');
      }
    };
    void load().catch((e: unknown) => {
      if (!active) return;
      recordError('Check local account cleanup', e);
      setStartup('cleanupFailed');
    });
    return () => { active = false; };
  }, [startup, refresh, recordError]);

  useEffect(() => {
    if (!localUserId) {
      setHasQueued(false);
      return;
    }
    let active = true;
    const syncQueue = () => {
      if (typeof Messenger.hasPendingQueue !== 'function') return;
      void Promise.resolve(Messenger.hasPendingQueue())
        .then((pending) => {
          if (active) setHasQueued(Boolean(pending));
        })
        .catch(() => undefined);
    };
    syncQueue();
    const stopQueue = typeof Messenger.onQueueChange === 'function'
      ? Messenger.onQueueChange(() => {
          if (!active) return;
          setQueueVersion((v) => v + 1);
          syncQueue();
        })
      : undefined;
    return () => {
      active = false;
      if (typeof stopQueue === 'function') stopQueue();
    };
  }, [localUserId]);

  useEffect(() => {
    if (!localUserId) return;
    let active = true;
    const unsubscribe = Messenger.subscribe(() => {
      if (!active) return;
      void refresh(() => active).catch((e: unknown) => { if (active) recordError('Refresh app data', e); });
      const peer = selectedChatRef.current?.userId;
      if (peer) void loadChatMessages(peer).catch((e: unknown) => { if (active) recordError('Load messages', e); });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [localUserId, loadChatMessages, recordError, refresh]);

  useEffect(() => {
    if (!accountUserId) return;
    let active = true;
    Messenger.replenishPreKeys().catch((e: unknown) => {
      if (!active) return;
      onRelayError(e);
      recordError('Replenish prekeys', e);
    });
    return () => { active = false; };
  }, [accountUserId, onRelayError, recordError]);

  useEffect(() => {
    if (Platform.OS === 'web' || currentView === 'chats' || currentView === 'transferReceive') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setCurrentView(currentView === 'transferSend' ? 'profile' : 'chats');
      return true;
    });
    return () => back.remove();
  }, [currentView]);

  useEffect(() => {
    const accountSeq = nextPushSync();
    enablingPushRef.current = false;
    setPushEnabled(false);
    setPushPermission('undetermined');
    setPushError('');
    if (!accountUserId) return;
    let active = true;
    let running = false;
    let failures = 0;
    let nextPollAt = 0;
    let stopPush: (() => void) | undefined;
    const pushErrorMessage = (e: unknown) => errorText(e).trim() || 'Could not register notifications.';
    const showPushError = (e: unknown, seq?: number) => {
      if (!active || (seq !== undefined && seq !== pushSyncSeq.current)) return;
      onRelayError(e);
      setPushEnabled(false);
      setPushError(pushErrorMessage(e));
      recordError('Notifications', e);
    };
    const run = async (force = false) => {
      if (!active || checking.current || running || (!force && Date.now() < nextPollAt)) return;
      running = true;
      try {
        const received = await Messenger.pollMessages();
        if (active && selectedChatRef.current) {
          await Messenger.markRead(selectedChatRef.current.userId);
        }
        if (active && received > 0) await Messenger.replenishPreKeys();
        failures = 0;
        nextPollAt = 0;
      } catch (e) {
        if (active) {
          onRelayError(e);
          recordError('Poll messages', e);
        }
        failures++;
        nextPollAt = Date.now() + Math.min(POLL_INTERVAL_MS * 2 ** failures, 60000);
      } finally {
        running = false;
      }
    };
    if (typeof Messenger.resetRetryBackoff === 'function') {
      Messenger.resetRetryBackoff();
    }
    void run();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void run();
    }, POLL_INTERVAL_MS);
    pollNow.current = () => {
      if (typeof Messenger.resetRetryBackoff === 'function') {
        Messenger.resetRetryBackoff();
      }
      void run(true);
      void refreshDeliveryRequests('resume');
    };
    let stopAppState: (() => void) | undefined;
    const applyPushStatus = (
      status: { permission: NotificationPermissionState; registered: boolean; error?: string; cause?: unknown },
      seq: number,
    ) => {
      if (!active || seq !== pushSyncSeq.current) return;
      setPushPermission(status.permission);
      setPushEnabled(status.permission === 'enabled' && status.registered);
      setPushError(status.error ?? '');
      if (status.error) {
        const failure = status.cause ?? new Error(status.error);
        onRelayError(failure);
        recordError('Register notifications', failure);
      }
    };
    if (pushAvailable) {
      const showWatchError = (e: unknown) => {
        if (!enablingPushRef.current) showPushError(e);
      };
      void watchPush(() => {
        void run(true);
        void refreshDeliveryRequests('push');
      }, showWatchError).then((stop) => {
        if (active) stopPush = stop;
        else stop();
      }).catch(showWatchError);
      void syncPushStatus(false)
        .then((status) => applyPushStatus(status, accountSeq))
        .catch((e: unknown) => showPushError(e, accountSeq));
      const sub = AppState.addEventListener('change', (state) => {
        if (!active || state !== 'active' || enablingPushRef.current) return;
        const seq = nextPushSync();
        void readNotificationPermission().then((permission) => {
          if (!active || seq !== pushSyncSeq.current) return;
          if (permission === 'enabled') {
            void syncPushStatus(false)
              .then((status) => applyPushStatus(status, seq))
              .catch((e: unknown) => showPushError(e, seq));
          } else {
            setPushPermission(permission);
            setPushEnabled(false);
            setPushError('');
          }
        }).catch(() => undefined);
      });
      stopAppState = () => sub.remove();
    }
    return () => {
      active = false;
      nextPushSync();
      enablingPushRef.current = false;
      clearInterval(timer);
      pollNow.current = null;
      stopPush?.();
      stopAppState?.();
    };
  }, [accountUserId, checking, nextPushSync, onRelayError, pollNow, recordError, refreshDeliveryRequests]);

  useEffect(() => {
    requestsOpRef.current = null;
    requestsInFlightRef.current = null;
    requestsCacheRef.current = null;
    requestsUnsupportedRef.current = false;
    requestsLastFetchAtRef.current = 0;
    requestsFailuresRef.current = 0;
    requestsNextAllowedAtRef.current = 0;
    setDeliveryRequestCount(0);
    if (!requestScope || typeof Messenger.getDeliveryRequests !== 'function') return;
    let active = true;
    const initialTimer = setTimeout(() => {
      if (active && AppState.currentState === 'active') {
        void refreshDeliveryRequests('initial');
      }
    }, REQUESTS_INITIAL_DELAY_MS);
    const intervalTimer = setInterval(() => {
      if (active && AppState.currentState === 'active') {
        void refreshDeliveryRequests('interval');
      }
    }, REQUESTS_POLL_INTERVAL_MS);
    return () => {
      active = false;
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
      requestsOpRef.current = null;
      requestsInFlightRef.current = null;
      requestsCacheRef.current = null;
    };
  }, [refreshDeliveryRequests, requestScope]);

  const openChat = async (contact: Contact) => {
    chatSession.current++;
    selectedChatRef.current = contact;
    setMessages([]);
    setMessagesError('');
    setLoadingMessages(true);
    setSelectedChat(contact);
    setCurrentView('chat');
    const loaded = await loadChatMessages(contact.userId);
    if (loaded && selectedChatRef.current?.userId === contact.userId) {
      await Messenger.markRead(contact.userId);
    }
  };

  const onMoved = useCallback(() => {
    clearSignupFeedback();
    setDeliveryRequestCount(0);
    setPendingMove(undefined);
    setAccount(null);
    setShowActivation(true);
    setContacts([]);
    setMessages([]);
    setSelectedChat(null);
    setProfile({ displayName: '', status: '' });
    setCurrentView('chats');
    Alert.alert('Account moved', 'Your account now lives on your new phone. This phone has been signed out.');
  }, [clearSignupFeedback]);

  // Covering an inactive window must not restart the transfer completion effect.
  const onReceived = useCallback((moved: Account) => {
    clearSignupFeedback();
    setDeliveryRequestCount(0);
    setAccount(moved);
    setCurrentView('chats');
    void refresh().catch((e: unknown) => recordError('Load app data', e));
  }, [clearSignupFeedback, recordError, refresh]);

  if (security.error) {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: LucidColors.surface }}
        contentContainerStyle={fallbackContainerStyle}
      >
        <Text accessibilityRole="alert" style={[LucidTypeScale.bodyMd, { color: LucidColors.errorText }]}>
          {security.error}
        </Text>
        <ActionButton icon="refresh" label="Retry screen security" onPress={security.retry} />
      </ScrollView>
    );
  }
  if (!security.ready) return <PrivacyCover />;
  if (startup === 'loading') return <LoadingView />;
  const present = (content: ReactNode) => <ScreenPrivacy covered={security.covered}>{content}</ScreenPrivacy>;
  if (startup !== 'ready') {
    const cleanup = startup === 'cleanupFailed';
    return present(
      <ScrollView
        style={{ flex: 1, backgroundColor: LucidColors.surface }}
        contentContainerStyle={fallbackContainerStyle}
      >
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[LucidTypeScale.bodyMd, { color: LucidColors.errorText }]}>
          {cleanup ? 'Could not check or finish account cleanup. Local data stays locked until this succeeds.'
            : 'Could not load local account data. Try opening it again.'}
        </Text>
        <ActionButton icon="refresh" label={cleanup ? 'Retry cleanup' : 'Retry loading'} onPress={() => setStartup('loading')} />
      </ScrollView>
    );
  }

  if (currentView === 'settings') {
    return present(
      <SettingsView
        screenSecurity={security.setting}
        inboxActions={inboxActions}
        blockedActions={blockedActions}
        account={account}
        isRestricted={!accountUserId}
        invitationActions={access?.canInvite ? invitationActions : undefined}
        onActivateAccount={access?.canClaimInvite ? () => {
          setShowActivation(true);
          setCurrentView('chats');
        } : undefined}
        onServerChange={account ? () => {
          setServerVersion((version) => version + 1);
          void checkAccess();
        } : undefined}
        lastError={error}
        onClearError={() => setError('')}
        onError={recordError}
        themePreference={themePreference}
        onChangeTheme={onChangeTheme}
        verboseDeliveryLabels={verboseDeliveryLabels}
        onChangeVerboseDeliveryLabels={onChangeVerboseDeliveryLabels}
        onBack={() => setCurrentView('chats')}
        notifications={accountUserId && pushAvailable ? {
          enabled: pushEnabled,
          permission: pushPermission,
          error: pushError,
          onEnable: async () => {
            const seq = nextPushSync();
            enablingPushRef.current = true;
            setPushEnabled(false);
            setPushError('');
            try {
              const status = await syncPushStatus(true);
              if (seq !== pushSyncSeq.current) return;
              setPushPermission(status.permission);
              setPushEnabled(status.permission === 'enabled' && status.registered);
              if (status.error) {
                const failure = status.cause ?? new Error(status.error);
                onRelayError(failure);
                setPushError(status.error);
                recordError('Register notifications', failure);
              } else if (status.permission === 'denied') {
                setPushError('Allow notifications for D5 in Android settings and try again.');
              }
            } catch (e) {
              if (seq !== pushSyncSeq.current) return;
              onRelayError(e);
              setPushEnabled(false);
              setPushError(errorText(e).trim() || 'Could not register notifications.');
              recordError('Enable notifications', e);
            } finally {
              if (seq === pushSyncSeq.current) enablingPushRef.current = false;
            }
          },
        } : undefined}
      />
    );
  }

  if (!account && currentView === 'transferReceive') {
    return present(
      <TransferReceiveView onBack={() => setCurrentView('chats')} onDone={onReceived} />
    );
  }

  if (!account) {
    const signup = async (input?: { username: string; inviteCode: string }) => {
      const reportSignupError = signupFeedback.begin();
      try {
        const saved = input
          ? await Messenger.register(input.username, input.inviteCode)
          : await Messenger.retryRegistration();
        setPendingUsername(undefined);
        setAccount(saved);
        setCurrentView('chats');
      } catch (e) {
        reportSignupError(e);
        try {
          setPendingUsername(await Messenger.getPendingUsername());
          setAccount(await Messenger.getAccount());
        } catch {
          setError('Could not load local account data.');
          setStartup('loadFailed');
        }
      }
    };
    return present(
      <SignupView
        pendingUsername={pendingUsername}
        onRetry={() => signup()}
        onMoveFromOldPhone={pendingUsername ? undefined : () => setCurrentView('transferReceive')}
        error={signupFeedback.message}
        onRequestEdit={signupFeedback.onEdit}
        onUnmount={signupFeedback.clearValueBound}
        onOpenSettings={() => setCurrentView('settings')}
        onSubmit={signup}
      />
    );
  }

  if (access === undefined) return <LoadingView />;
  if (needsActivation) {
    return present(
      <ActivationView
        username={account.username}
        onSubmit={claim}
        error={claimError}
        onRequestEdit={onClaimEdit}
        onUnmount={onClaimFormUnmount}
        onRefresh={checkAccess}
        onContinue={access.canUseApp ? () => setShowActivation(false) : undefined}
        onOpenSettings={() => setCurrentView('settings')}
      />
    );
  }

  // A replacement may invalidate this phone while it is waiting to finish cleanup.
  if (!localUserId && !(currentView === 'transferSend' && access === null)) {
    const isDenied = access === null && accessFailure === 'denied';
    return present(
      <ScrollView
        style={{ flex: 1, backgroundColor: LucidColors.surface }}
        contentContainerStyle={fallbackContainerStyle}
      >
        <Text accessibilityRole="header" style={[LucidTypeScale.headlineSm, { color: LucidColors.onSurface }]}>
          {isDenied ? 'Access denied' : access === null ? 'Could not check access' : access.status === 3 ? 'Account suspended'
            : access.status === 2 ? 'Account deleted' : 'Account inactive'}
        </Text>
        <Text accessibilityLiveRegion="polite" style={[LucidTypeScale.bodyMd, { color: LucidColors.onSurfaceVariant }]}>
          {isDenied ? 'This phone’s access was rejected or replaced. Check your account or move from your active phone.'
            : access === null ? 'Check your connection and server settings. Your account is still on this phone.'
            : 'Messaging is unavailable. Your local chats and identity have not been erased.'}
        </Text>
        <ActionButton icon="refresh" label="Check again" busy={isChecking} disabled={isChecking} onPress={() => void checkAccess()} />
        <ActionButton variant="secondary" icon="settings" label="Settings" onPress={() => setCurrentView('settings')} />
      </ScrollView>
    );
  }

  if (currentView === 'transferSend') {
    return present(
      <TransferSendView
        account={account}
        pendingMove={pendingMove}
        onBack={() => { setPendingMove(undefined); setCurrentView('profile'); }}
        onMoved={onMoved}
      />
    );
  }

  if (currentView === 'profile') {
    return present(
      <ProfileView
        account={account}
        profile={profile}
        avatar={require('../../assets/profile.jpeg')}
        onBack={() => setCurrentView('chats')}
        onMoveToNewPhone={() => { setPendingMove(undefined); setCurrentView('transferSend'); }}
        onSave={async (changes) => {
          try {
            setProfile(await Messenger.updateProfile(changes));
          } catch (e) {
            recordError('Save profile', e);
            throw e;
          }
        }}
      />
    );
  }

  const contact = contacts.find(c => c.userId === selectedChat?.userId) ?? selectedChat;
  const connectionNotice = local && (
    <Pressable accessibilityRole="button" disabled={local === 'connecting'} onPress={() => void checkAccess()}
      style={{ minHeight: 44, flexShrink: 1, justifyContent: 'center', paddingHorizontal: 8 }}>
      <Text accessibilityLiveRegion={local === 'offline' ? 'polite' : 'none'}
        style={[LucidTypeScale.bodyMdMedium, { color: LucidColors.primary }]}>
        {local === 'connecting' ? 'Connecting…' : 'Offline · Retry'}
      </Text>
    </Pressable>
  );
  return present(
    <View style={{ flex: 1, backgroundColor: LucidColors.surface }}>
      {currentView === 'chat' && selectedChat && (
        <ChatView
          key={selectedChat.userId}
          connectionNotice={connectionNotice}
          chatPartnerName={selectedChat.name}
          username={contact?.username ?? selectedChat.username}
          ownUsername={account.username}
          profilePicture={require('../../assets/profile.jpeg')}
          trust={{
            isRequired: !!contact?.trustRequired,
            isVerified: !!contact?.verifiedFingerprint && contact.verifiedFingerprint === contact.fingerprint,
            hasHeld: messages.some(m => m.held),
            onCompare: () => Messenger.compareIdentity(selectedChat.userId),
            onMatch: async review => {
              if (review.heldIds.length) requireRelayAccess();
              await Messenger.confirmIdentity(review);
            },
            onMismatch: Messenger.cancelIdentity,
            onClearVerification: Messenger.clearIdentityVerification,
            onVerifyQr: (scannedQr, review) => Messenger.verifySafetyNumberQr(selectedChat.userId, scannedQr, review),
            onCancelHeld: () => Messenger.cancelHeldTexts(selectedChat.userId, messages.filter(m => m.held).map(m => m.id)),
          }}
          messages={messages}
          loadingMessages={loadingMessages}
          loadError={messagesError}
          onRetryLoad={() => {
            if (!selectedChat) return;
            void openChat(selectedChat).catch((e: unknown) => recordError('Open chat', e));
          }}
          verboseDeliveryLabels={verboseDeliveryLabels}
          onBack={() => setCurrentView('chats')}
          peer={selectedChat.userId}
          onReadProtection={Messenger.getInboxProtection}
          onRequestDelivery={Messenger.requestDelivery}
          onReadGrant={Messenger.getDeliveryGrant}
          onSetGrant={Messenger.setDeliveryGrant}
          onReadBlocked={Messenger.getBlockedContacts}
          onBlockContact={blockContact}
          onUnblockContact={Messenger.unblockContact}
          onLoadPhoto={Messenger.getPhotoData}
          onRetry={async (peer, id) => {
            requireRelayAccess();
            await Messenger.retryMessage(peer, id);
          }}
          onPickPhoto={async () => {
            const session = chatSession.current;
            const jpeg = await pickChatPhoto();
            if (jpeg && chatSession.current === session && selectedChatRef.current?.userId === selectedChat.userId) {
              return jpeg;
            }
            return null;
          }}
          onSendPhoto={async (jpeg, caption) => {
            if (selectedChatRef.current?.userId !== selectedChat.userId) return;
            const trimmed = caption?.trim() || undefined;
            if (localRef.current) {
              if (trimmed) {
                await Messenger.sendPhoto(selectedChat.userId, jpeg, trimmed, { queueOffline: true });
              } else {
                await Messenger.sendPhoto(selectedChat.userId, jpeg, { queueOffline: true });
              }
            } else {
              requireRelayAccess();
              try {
                if (trimmed) {
                  await Messenger.sendPhoto(selectedChat.userId, jpeg, trimmed);
                } else {
                  await Messenger.sendPhoto(selectedChat.userId, jpeg);
                }
              } catch (e) {
                if (e instanceof ApiError && (e.status === 0 || e.status === 408 || e.status >= 500)) {
                  onRelayError(e);
                }
                throw e;
              }
            }
          }}
          onSend={(text, replyTo) => {
            if (localRef.current) {
              void Messenger.sendText(selectedChat.userId, text, replyTo, { queueOffline: true })
                .catch((e: unknown) => recordError('Send message', e));
            } else {
              void Messenger.sendText(selectedChat.userId, text, replyTo)
                .catch((e: unknown) => {
                  onRelayError(e);
                  recordError('Send message', e);
                });
            }
          }}
          onDeleteMessage={async (peer, id) => {
            try {
              await Messenger.deleteMessage(peer, id);
            } catch (e) {
              recordError('Delete message', e);
              throw e;
            }
          }}
          onRename={async (name) => {
            try {
              await Messenger.renameContact(selectedChat.userId, name);
            } catch (e) {
              recordError('Rename contact', e);
              throw e;
            }
            setSelectedChat((contact) =>
              contact?.userId === selectedChat.userId ? { ...contact, name: name.trim() } : contact);
          }}
        />
      )}
      {(currentView === 'chats' || currentView === 'newChat') && (
        <ChatOverview
          connectionNotice={connectionNotice}
          isAddingChat={currentView === 'newChat'}
          onAddingChatChange={open => {
            addChatSession.current++;
            setCurrentView(open ? 'newChat' : 'chats');
          }}
          chats={contacts.map((contact) => {
            const isVerified = !contact.trustRequired
              && !!contact.verifiedFingerprint
              && contact.verifiedFingerprint === contact.fingerprint;
            const identityRecentlyChanged = !isVerified
              && contact.identityChangedAt !== undefined
              && Date.now() - contact.identityChangedAt < MOVED_CHIP_MS;
            return {
              uuid: contact.userId,
              username: contact.username ?? '',
              name: contact.name,
              lastMessage: contact.lastMessage,
              timestamp: formatChatListTime(contact.updatedAt),
              avatar: require('../../assets/profile.jpeg'),
              unreadCount: contact.unread,
              movedRecently: !!contact.trustRequired || identityRecentlyChanged,
            };
          })}
          onChatPress={(chat: Chat) => {
            const contact = contacts.find((item) => item.userId === chat.uuid);
            if (contact) void openChat(contact).catch((e: unknown) => recordError('Open chat', e));
          }}
          onAddChat={async (username) => {
            if (local) throw new Error('Connect to the server to start a new chat.');
            const session = addChatSession.current;
            try {
              const created = await Messenger.startChat(username);
              if (addChatSession.current === session && isAddingChatRef.current) {
                await openChat(created);
              }
            } catch (e) {
              onRelayError(e);
              recordError('Start chat', e);
              throw e;
            }
          }}
          onOpenSettings={() => setCurrentView('settings')}
          onOpenProfile={() => setCurrentView('profile')}
          ownUsername={account?.username}
          deliveryRequestCount={deliveryRequestCount}
          onClearChat={async (chat) => {
            try {
              await Messenger.clearChat(chat.uuid);
            } catch (e) {
              recordError('Clear chat', e);
              const msg = 'Could not clear chat history on this device. Please try again.';
              if (Platform.OS === 'web') window.alert(msg);
              else Alert.alert('Could not clear chat', msg);
            }
          }}
          onDeleteChat={async (chat) => {
            try {
              await Messenger.deleteChat(chat.uuid);
              if (selectedChatRef.current?.userId === chat.uuid || selectedChat?.userId === chat.uuid) {
                setSelectedChat(null);
                setMessages([]);
                setCurrentView('chats');
              }
            } catch (e) {
              recordError('Delete chat', e);
              const msg = 'Could not delete this chat on this device. Please try again.';
              if (Platform.OS === 'web') window.alert(msg);
              else Alert.alert('Could not delete chat', msg);
            }
          }}
        />
      )}
    </View>
  );
}
