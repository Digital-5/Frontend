export function randomBytes(length: number): Uint8Array {
  // react-native-get-random-values 1.11 falls back to Math.random in legacy remote debugging.
  const rn = globalThis as typeof globalThis & { __DEV__?: boolean; RN$Bridgeless?: boolean; nativeCallSyncHook?: unknown };
  if (rn.__DEV__ && rn.navigator?.product === 'ReactNative' && rn.RN$Bridgeless !== true && rn.nativeCallSyncHook === undefined) {
    throw new Error('Secure randomness unavailable in remote debugger');
  }
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}
