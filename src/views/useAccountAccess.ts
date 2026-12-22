import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError, onAccountInactive, setRelayAccess, type AccountAccess } from '../service/api';
import * as Messenger from '../service/Messenger';

type Decision = { userId: string; access: AccountAccess | null };

export function invitationError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return 'Too many attempts. Wait a moment and try again.';
    if (error.code === 'INVITE_INVALID') return 'This code is invalid or has expired. Ask for a new one.';
    if (error.code === 'REGISTRATION_CONFLICT' || error.code === 'REGISTRATION_ID_INVALID') {
      return 'This signup could not be confirmed. Start a new attempt.';
    }
    if (error.status === 409) return 'That username is taken. Choose another one.';
    if (error.status === 400) return 'Check your username and invite code and try again.';
  }
  if (error instanceof Messenger.SignupServerChanged) return 'Restore the original server in Settings to finish signup.';
  return 'Could not confirm account access. Check your connection and try again.';
}

export function useAccountAccess(userId?: string) {
  const [decision, setDecision] = useState<Decision>();
  const [claimError, setClaimError] = useState('');
  const latest = useRef<symbol | null>(null);
  const pollNow = useRef<(() => void) | null>(null);
  const checking = useRef(false);

  const check = useCallback(async (reset: boolean, code?: string) => {
    if (!userId) return;
    const request = Symbol();
    latest.current = request;
    checking.current = true;
    if (reset) {
      setRelayAccess(false);
      setDecision(undefined);
    }
    setClaimError('');
    try {
      const access = code === undefined ? await Messenger.refreshAccess() : await Messenger.claimInvite(code);
      if (latest.current !== request) return;
      setRelayAccess(access.canUseApp);
      setDecision({ userId, access });
      return access;
    } catch (error) {
      if (latest.current !== request) return;
      if (code !== undefined) {
        setClaimError(invitationError(error));
      } else {
        setRelayAccess(false);
        setDecision({ userId, access: null });
      }
    } finally {
      if (latest.current === request) checking.current = false;
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    void check(true);
    const stop = onAccountInactive(() => { void check(true); });
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') {
        void check(false).then(access => { if (access?.canUseApp) pollNow.current?.(); });
      }
    });
    return () => {
      latest.current = null;
      stop();
      appState.remove();
    };
  }, [check, userId]);

  return {
    access: decision && decision.userId === userId ? decision.access : undefined,
    checking, pollNow, claimError,
    refresh: async () => { await check(true); },
    claim: async (code: string) => { await check(false, code); },
  };
}
