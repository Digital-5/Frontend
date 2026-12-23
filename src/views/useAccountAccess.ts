import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError, onAccountInactive, setRelayAccess, type AccountAccess } from '../service/api';
import * as Local from '../service/LocalStore';
import * as Messenger from '../service/Messenger';

type Decision = { userId: string; access: AccountAccess | null; local?: 'connecting' | 'offline' };
const RETRY_MS = 15000;
const restriction = (userId: string) => `account_restricted.${userId}`;
const unavailable = (error: unknown) => error instanceof ApiError &&
  (error.status === 0 || error.status === 408 || error.status >= 500);
const denied = (error: unknown) => error instanceof ApiError && (error.status === 401 || error.status === 403);

type InviteResponseError = { message: string; valueBound?: true };

function invitationError(error: unknown): InviteResponseError {
  if (error instanceof ApiError) {
    if (error.status === 429) return { message: 'Too many attempts. Wait a moment and try again.' };
    if (error.code === 'INVITE_INVALID') {
      return { message: 'This code is invalid or has expired. Ask for a new one.', valueBound: true };
    }
    if (error.code === 'REGISTRATION_CONFLICT' || error.code === 'REGISTRATION_ID_INVALID') {
      return { message: 'This signup could not be confirmed. Start a new attempt.' };
    }
    if (error.status === 409) return { message: 'That username is taken. Choose another one.', valueBound: true };
    if (error.status === 400) return { message: 'Check your username and invite code and try again.', valueBound: true };
  }
  if (error instanceof Messenger.SignupServerChanged) {
    return { message: 'Restore the original server in Settings to finish signup.' };
  }
  return { message: 'Could not confirm account access. Check your connection and try again.' };
}

export function useInviteResponseError() {
  const [error, setError] = useState<InviteResponseError>();
  const editRevision = useRef(0);
  const onEdit = useCallback(() => {
    ++editRevision.current;
    setError(current => current?.valueBound ? undefined : current);
  }, []);
  const begin = useCallback(() => {
    const revision = editRevision.current;
    setError(undefined);
    return (error: unknown) => {
      const response = invitationError(error);
      // An edit can arrive while the request is in flight. Only invalidate
      // feedback about the old inputs, not the request or its global errors.
      if (!response.valueBound || editRevision.current === revision) setError(response);
    };
  }, []);
  return { message: error?.message, begin, onEdit };
}

export function useAccountAccess(userId: string | undefined, onError: (operation: string, error: unknown) => void) {
  const [decision, setDecision] = useState<Decision>();
  const { message: claimError, begin: beginClaimFeedback, onEdit: onClaimEdit } = useInviteResponseError();
  const latest = useRef<symbol | null>(null);
  const pollNow = useRef<(() => void) | null>(null);
  const checking = useRef(false);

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

  const pause = useCallback((offline: boolean) => {
    if (!userId) return;
    setRelayAccess(false);
    setDecision(previous => {
      if (offline && previous?.userId === userId) {
        if (!previous.local && !previous.access?.canUseApp) return previous;
        return { userId, access: null, local: 'offline' };
      }
      return { userId, access: null };
    });
  }, [userId]);

  const check = useCallback(async (reset: boolean, code?: string) => {
    if (!userId) return;
    const request = Symbol();
    latest.current = request;
    checking.current = true;
    if (reset) {
      setRelayAccess(false);
      setDecision(previous => previous?.userId === userId && (previous.local || previous.access?.canUseApp)
        ? { userId, access: null, local: 'connecting' } : previous);
    }
    const reportClaimError = beginClaimFeedback();
    try {
      const access = code === undefined ? await Messenger.refreshAccess() : await Messenger.claimInvite(code);
      if (latest.current !== request) return;
      setRelayAccess(access.canUseApp);
      setDecision({ userId, access });
      rememberRestriction(userId, !access.canUseApp);
      return access;
    } catch (error) {
      if (latest.current !== request) return;
      if (denied(error)) {
        rememberRestriction(userId, true);
        pause(false);
      } else if (code !== undefined) {
        reportClaimError(error);
      } else {
        pause(unavailable(error));
      }
    } finally {
      if (latest.current === request) checking.current = false;
    }
  }, [beginClaimFeedback, pause, rememberRestriction, userId]);

  const onRelayError = useCallback((error: unknown) => {
    if (!userId) return;
    if (error instanceof ApiError && error.status === 401) {
      latest.current = null;
      checking.current = false;
      rememberRestriction(userId, true);
      pause(false);
    } else if (!checking.current && unavailable(error)) {
      pause(true);
    }
  }, [pause, rememberRestriction, userId]);

  useEffect(() => {
    if (!userId) {
      setDecision(undefined);
      return;
    }
    void check(true);
    const stop = onAccountInactive(() => {
      rememberRestriction(userId, true);
      pause(false);
      void check(true);
    });
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active' && !checking.current) {
        void check(false).then(access => { if (access?.canUseApp) pollNow.current?.(); });
      }
    });
    return () => {
      latest.current = null;
      setRelayAccess(false);
      stop();
      appState.remove();
    };
  }, [check, pause, rememberRestriction, userId]);

  const current = decision?.userId === userId ? decision : undefined;
  useEffect(() => {
    if (current?.local !== 'offline') return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active' && !checking.current) void check(false);
    }, RETRY_MS);
    return () => clearInterval(timer);
  }, [check, current?.local]);

  return {
    access: current?.access,
    local: current?.local,
    checking, pollNow, claimError, onClaimEdit, restore, onRelayError,
    refresh: async () => { await check(true); },
    claim: async (code: string) => { await check(false, code); },
  };
}
