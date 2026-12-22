import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

const SETTING = 'settings.screenSecurity';
const TAG = 'app-shell';
const UNAVAILABLE = 'Could not secure this screen. Please try again.';
const CHANGE_FAILED = 'Could not change screen protection. Please try again.';

export type ScreenSecuritySetting = {
  enabled: boolean;
  busy: boolean;
  onChange: (enabled: boolean) => Promise<void>;
};

const storage = () => require('expo-secure-store') as typeof import('expo-secure-store');

function save(enabled: boolean) {
  const store = storage();
  return store.setItemAsync(SETTING, String(enabled), { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

// Both native protections are app-wide. A new shell must wait for the old shell's cleanup.
let pending = Promise.resolve();
function serialize(work: () => Promise<void>) {
  const result = pending.then(work);
  pending = result.catch(() => {});
  return result;
}

type Status = { enabled: boolean | null; protected: boolean | null; busy: boolean; error: string | null };

function createGuard() {
  let status: Status = { enabled: null, protected: Platform.OS === 'android' ? null : false, busy: false, error: null };
  let current: { sensitive: boolean } | undefined;
  let notify: (() => void) | undefined;

  function update(patch: Partial<Status>) {
    status = { ...status, ...patch };
    if (current) notify?.();
  }

  async function apply(required: boolean) {
    if (status.protected === required) return;
    // Revoke readiness before native protection can drop, even during a rapid return to chat.
    if (!required) update({ protected: null });
    if (Platform.OS === 'android') {
      const { requireNativeModule } = require('expo') as typeof import('expo');
      const security = requireNativeModule<{ setProtectedAsync: (enabled: boolean) => Promise<void> }>('D5ScreenSecurity');
      await security.setProtectedAsync(required);
      update({ protected: required });
      return;
    }

    const capture = require('expo-screen-capture') as typeof import('expo-screen-capture');

    async function release() {
      try {
        await capture.disableAppSwitcherProtectionAsync();
      } finally {
        await capture.allowScreenCaptureAsync(TAG);
      }
      update({ protected: false });
    }

    if (status.protected === null) await release();
    if (!required) return;
    try {
      await capture.preventScreenCaptureAsync(TAG);
      await capture.enableAppSwitcherProtectionAsync(1);
      update({ protected: true });
    } catch (error) {
      // SDK 54 caches the tag before the native call settles. Clear it for a real retry.
      update({ protected: null });
      await release();
      throw error;
    }
  }

  function navigate(sensitive: boolean) {
    const request = { sensitive };
    current = request;
    if (status.error) update({ error: null });
    void serialize(async () => {
      if (current !== request) return;
      try {
        const enabled = status.enabled ?? (await storage().getItemAsync(SETTING)) !== 'false';
        if (current !== request) return;
        await apply(sensitive || enabled);
        if (current === request) update({ enabled, error: null });
      } catch {
        if (current === request) update({ error: UNAVAILABLE });
      }
    });
  }

  async function onChange(enabled: boolean) {
    const previous = status.enabled;
    if (!current || status.busy || status.error || previous === null) throw new Error(CHANGE_FAILED);
    if (previous === enabled) return;
    update({ busy: true });
    return serialize(async () => {
      let saved = false;
      try {
        if (!current) throw new Error(CHANGE_FAILED);
        // Protect before saving an opt-in; never release before an opt-out is durable.
        if (enabled) await apply(true);
        await save(enabled);
        saved = true;
        if (!enabled && current) await apply(current.sensitive);
        update({ enabled });
      } catch {
        try {
          if (saved) await save(previous);
          if (current) await apply(current.sensitive || previous);
        } catch {
          update({ enabled: null, error: UNAVAILABLE });
        }
        throw new Error(CHANGE_FAILED);
      } finally {
        update({ busy: false });
      }
    });
  }

  return {
    snapshot: () => status,
    subscribe(listener: () => void) {
      notify = listener;
      return () => { notify = undefined; };
    },
    navigate, onChange,
    retry() { if (current) navigate(current.sensitive); },
    dispose() {
      current = undefined;
      void serialize(() => apply(false));
    },
  };
}

export function useScreenSecurity(sensitive: boolean) {
  const native = Platform.OS === 'ios' || Platform.OS === 'android';
  const [guard] = useState(createGuard);
  const status = useSyncExternalStore(guard.subscribe, guard.snapshot, guard.snapshot);
  const [inactive, setInactive] = useState(() => native && AppState.currentState !== 'active');

  useLayoutEffect(() => {
    if (!native) return;
    const subscription = AppState.addEventListener('change', state => setInactive(state !== 'active'));
    setInactive(AppState.currentState !== 'active');
    return () => {
      subscription.remove();
      guard.dispose();
    };
  }, [guard, native]);

  useLayoutEffect(() => {
    if (native) guard.navigate(sensitive);
  }, [guard, native, sensitive]);

  const { enabled, busy, error } = status;
  const optional = !sensitive && (!enabled || busy);
  const setting: ScreenSecuritySetting | undefined = native && enabled !== null
    ? { enabled, busy, onChange: guard.onChange } : undefined;
  return {
    ready: !native || (enabled !== null && !error && (status.protected === true || optional)),
    covered: native && inactive && (sensitive || enabled !== false),
    error, retry: guard.retry, setting,
  };
}
