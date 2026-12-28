import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { ApiError, onAccountInactive, setRelayAccess, type AccountAccess } from '../service/api';
import * as Local from '../service/LocalStore';
import * as Messenger from '../service/Messenger';

export type AccessFailure = 'denied' | 'unreachable';
type Decision = {
  userId: string;
  access: AccountAccess | null;
  local?: 'connecting' | 'offline';
  failure?: AccessFailure;
};
const RETRY_MS = 15000;
const QUEUED_RETRY_STEPS_MS = [4000, 6000, 10000, RETRY_MS] as const;
const restriction = (userId: string) => `account_restricted.${userId}`;
const unavailable = (error: unknown) => error instanceof ApiError &&
  (error.status === 0 || error.status === 408 || error.status >= 500);
const denied = (error: unknown) => error instanceof ApiError && (error.status === 401 || error.status === 403);

type InviteResponseError = { message: string; valueBound?: true };
type InviteErrorMode = 'signup' | 'claim';

function invitationError(error: unknown, mode: InviteErrorMode = 'signup'): InviteResponseError {
  if (error instanceof ApiError) {
    if (error.status === 429) return { message: 'Too many attempts. Wait a moment and try again.' };
    if (error.code === 'INVITE_INVALID') {
      return { message: 'This code is invalid or has expired. Ask for a new one.', valueBound: true };
    }
    if (error.code === 'REGISTRATION_CONFLICT' || error.code === 'REGISTRATION_ID_INVALID') {
      return { message: 'This signup could not be confirmed. Start a new attempt.' };
    }
    if (error.status === 409) return { message: 'That username is taken. Choose another one.', valueBound: true };
    if (error.status === 400) {
      return {
        message: mode === 'claim'
          ? 'Check your invite code and try again.'
          : 'Check your username and invite code and try again.',
        valueBound: true,
      };
    }
  }
  if (error instanceof Messenger.SignupServerChanged) {
    return { message: 'Restore the original server in Settings to finish signup.' };
  }
  return { message: 'Could not confirm account access. Check your connection and try again.' };
}

function accessCheckError(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) {
    return 'Too many attempts. Wait a moment and try again.';
  }
  return 'Could not confirm account access. Check your connection and try again.';
}

export function useInviteResponseError(mode: InviteErrorMode = 'signup') {
  const [error, setError] = useState<InviteResponseError>();
  const editRevision = useRef(0);
  const clearValueBound = useCallback(() => {
    ++editRevision.current;
    setError(current => current?.valueBound ? undefined : current);
  }, []);
  const clear = useCallback(() => {
    ++editRevision.current;
    setError(undefined);
  }, []);
  const begin = useCallback(() => {
    const revision = editRevision.current;
    setError(undefined);
    return (error: unknown) => {
      const response = invitationError(error, mode);
      // An edit can arrive while the request is in flight. Only invalidate
      // feedback about the old inputs, not the request or its global errors.
      if (!response.valueBound || editRevision.current === revision) setError(response);
    };
  }, [mode]);
  return { message: error?.message, begin, onEdit: clearValueBound, clearValueBound, clear };
}

export type AccountAccessOptions = {
  hasQueued?: boolean;
  queueVersion?: number;
};

export function useAccountAccess(
  userId: string | undefined,
  onError: (operation: string, error: unknown) => void,
  options?: AccountAccessOptions,
) {
  const hasQueued = Boolean(options?.hasQueued);
  const queueVersion = options?.queueVersion ?? 0;
  const [decision, setDecision] = useState<Decision>();
  const decisionRef = useRef<Decision | undefined>(undefined);
  decisionRef.current = decision;
  const [isChecking, setIsChecking] = useState(false);
  const [checkError, setCheckError] = useState<string>();
  const {
    message: claimFeedbackError,
    begin: beginClaimFeedback,
    onEdit: onClaimEdit,
    clearValueBound: onClaimFormUnmount,
    clear: clearClaimFeedback,
  } = useInviteResponseError('claim');
  const latest = useRef<symbol | null>(null);
  const pollNow = useRef<(() => void) | null>(null);
  const resetAdaptivePollRef = useRef<(() => void) | null>(null);
  const checking = useRef(false);
  const claimingRef = useRef(false);

  const setCheckingState = useCallback((active: boolean) => {
    checking.current = active;
    setIsChecking(active);
  }, []);

  // Only a restored account can start locally. Persist denials in the same
  // encrypted vault as chats; never use a cached decision to enable the relay.
  const restore = useCallback(async (id: string) => {
    if (await Local.read(restriction(id), false) === false) {
      setDecision({ userId: id, access: null, local: 'connecting' });
    }
  }, []);

  const rememberRestriction = useCallback((id: string, restricted: boolean) => {
    const key = restriction(id);
    if ((Local.peek<boolean>(key) ?? false) !== restricted) {
      void Local.write(key, restricted).catch((error: unknown) => onError('Save access restriction', error));
    }
  }, [onError]);

  const pause = useCallback((offline: boolean, failure?: AccessFailure) => {
    if (!userId) return;
    setRelayAccess(false);
    setDecision(previous => {
      if (previous?.userId === userId && previous.access?.canClaimInvite && failure !== 'denied') {
        if (!offline && !failure && previous.access.canUseApp) {
          return {
            userId,
            access: { ...previous.access, canUseApp: false, canInvite: false, mode: 'ENFORCED' },
          };
        }
        if (previous.access.canUseApp && failure === 'unreachable') {
          return { userId, access: previous.access, local: 'offline', failure };
        }
        return previous;
      }
      if (offline && previous?.userId === userId) {
        if (!previous.local && !previous.access?.canUseApp) {
          if (previous.access || previous.failure || !failure) return previous;
          return { userId, access: null, failure };
        }
        return { userId, access: null, local: 'offline', failure };
      }
      return { userId, access: null, failure };
    });
  }, [userId]);

  const check = useCallback(async (reset: boolean, code?: string) => {
    if (!userId) return;
    const isClaim = code !== undefined;
    const request = Symbol();
    latest.current = request;
    claimingRef.current = isClaim;
    setCheckingState(true);
    if (reset || isClaim) setCheckError(undefined);
    if (reset) {
      setRelayAccess(false);
      setDecision(previous => {
        if (previous?.userId !== userId) return previous;
        if (previous.access?.canClaimInvite) {
          return previous.access.canUseApp || previous.local
            ? { userId, access: previous.access, local: 'connecting' }
            : previous;
        }
        return previous.local || previous.access?.canUseApp
          ? { userId, access: null, local: 'connecting' }
          : previous;
      });
    }
    const reportClaimError = isClaim ? beginClaimFeedback() : undefined;
    try {
      const access = !isClaim ? await Messenger.refreshAccess() : await Messenger.claimInvite(code);
      if (latest.current !== request) return;
      setCheckError(undefined);
      if (!isClaim && !access.canClaimInvite) clearClaimFeedback();
      setRelayAccess(access.canUseApp);
      setDecision({ userId, access });
      rememberRestriction(userId, !access.canUseApp);
      return access;
    } catch (error) {
      if (latest.current !== request) return;
      if (denied(error)) {
        setCheckError(undefined);
        rememberRestriction(userId, true);
        pause(false, 'denied');
      } else if (isClaim) {
        reportClaimError?.(error);
        setDecision(previous => previous?.userId === userId && previous.local === 'connecting'
          ? { userId, access: previous.access, local: 'offline', failure: 'unreachable' }
          : previous);
      } else {
        pause(unavailable(error), 'unreachable');
        if (reset && decisionRef.current?.userId === userId && decisionRef.current.access?.canClaimInvite) {
          setCheckError(accessCheckError(error));
        }
      }
    } finally {
      if (latest.current === request) {
        claimingRef.current = false;
        setCheckingState(false);
      }
    }
  }, [beginClaimFeedback, clearClaimFeedback, pause, rememberRestriction, setCheckingState, userId]);

  useEffect(() => {
    setCheckError(undefined);
    clearClaimFeedback();
  }, [clearClaimFeedback, userId]);

  const onRelayError = useCallback((error: unknown) => {
    if (!userId) return;
    if (error instanceof ApiError && error.status === 401) {
      latest.current = null;
      claimingRef.current = false;
      setCheckError(undefined);
      setCheckingState(false);
      rememberRestriction(userId, true);
      pause(false, 'denied');
    } else if (!checking.current && unavailable(error)) {
      pause(true, 'unreachable');
    }
  }, [pause, rememberRestriction, setCheckingState, userId]);

  useEffect(() => {
    if (!userId) {
      setDecision(undefined);
      setCheckingState(false);
      return;
    }
    void check(true);
    const stop = onAccountInactive(() => {
      rememberRestriction(userId, true);
      pause(false);
      if (!claimingRef.current) void check(true);
    });
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') {
        resetAdaptivePollRef.current?.();
        if (!checking.current) {
          void check(false).then(access => { if (access?.canUseApp) pollNow.current?.(); });
        }
      }
    });
    let stopOnline: (() => void) | undefined;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const handleOnline = () => {
        const latestDecision = decisionRef.current?.userId === userId ? decisionRef.current : undefined;
        if (latestDecision?.local === 'offline') {
          resetAdaptivePollRef.current?.();
          if (!checking.current) void check(false);
        } else if (!latestDecision?.local && latestDecision?.access?.canUseApp && !checking.current) {
          pollNow.current?.();
        }
      };
      window.addEventListener('online', handleOnline);
      stopOnline = () => window.removeEventListener?.('online', handleOnline);
    }
    return () => {
      latest.current = null;
      claimingRef.current = false;
      checking.current = false;
      setRelayAccess(false);
      stop();
      appState.remove();
      stopOnline?.();
    };
  }, [check, pause, rememberRestriction, setCheckingState, userId]);

  const current = decision?.userId === userId ? decision : undefined;
  useEffect(() => {
    if (current?.local !== 'offline') {
      resetAdaptivePollRef.current = null;
      return;
    }
    let active = true;
    let step = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleNext = () => {
      if (!active) return;
      const delay = hasQueued ? QUEUED_RETRY_STEPS_MS[step] : RETRY_MS;
      timer = setTimeout(() => {
        if (!active) return;
        if (AppState.currentState === 'active' && !checking.current) {
          void check(false);
          if (hasQueued && step < QUEUED_RETRY_STEPS_MS.length - 1) {
            step += 1;
          }
        }
        scheduleNext();
      }, delay);
    };
    resetAdaptivePollRef.current = () => {
      if (!active || !hasQueued) return;
      step = 0;
      if (timer !== undefined) clearTimeout(timer);
      scheduleNext();
    };
    scheduleNext();
    return () => {
      active = false;
      resetAdaptivePollRef.current = null;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [check, current?.local, hasQueued, queueVersion]);

  return {
    access: current?.access,
    local: current?.local,
    accessFailure: current?.failure,
    isChecking,
    checking, pollNow, claimError: checkError ?? claimFeedbackError, onClaimEdit, onClaimFormUnmount, restore, onRelayError,
    refresh: async () => { await check(true); },
    claim: async (code: string) => { await check(false, code); },
  };
}
