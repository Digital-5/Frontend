import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import { errorText } from './errorDetails';
import { registerPushToken } from './Messenger';

export type NotificationPermissionState = 'enabled' | 'undetermined' | 'denied' | 'blocked';

export const pushAvailable = Platform.OS === 'android'
  && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient
  && Constants.expoConfig?.extra?.pushConfigured === true;

const CHANNEL = 'messages';

type ExpoNotificationsModule = typeof import('expo-notifications');
const loadNotifications = (): ExpoNotificationsModule =>
  require('expo-notifications') as ExpoNotificationsModule;

function classifyPermission(permission: {
  granted?: boolean;
  status?: string;
  canAskAgain?: boolean;
}): NotificationPermissionState {
  if (permission.granted) return 'enabled';
  if (permission.canAskAgain === false && permission.status === 'denied') return 'blocked';
  if (permission.status === 'denied') return 'denied';
  return 'undetermined';
}

export async function readNotificationPermission(): Promise<NotificationPermissionState> {
  if (!pushAvailable) return 'undetermined';
  const notifications = loadNotifications();
  return classifyPermission(await notifications.getPermissionsAsync());
}

async function ensureChannel(notifications: ExpoNotificationsModule) {
  await notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Messages',
    importance: notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

async function ensurePermission(
  notifications: ExpoNotificationsModule,
  prompt: boolean,
): Promise<{ permission: NotificationPermissionState; channelReady: boolean }> {
  let current = await notifications.getPermissionsAsync();
  let permission = classifyPermission(current);
  if (permission === 'enabled') return { permission, channelReady: false };
  if (!prompt || permission === 'blocked' || current.canAskAgain === false) {
    return { permission, channelReady: false };
  }
  await ensureChannel(notifications);
  current = await notifications.requestPermissionsAsync();
  return { permission: classifyPermission(current), channelReady: true };
}

async function registerDeviceToken(notifications: ExpoNotificationsModule) {
  const token = await notifications.getDevicePushTokenAsync();
  if (token.type !== 'android' || typeof token.data !== 'string' || !token.data) {
    throw new Error('Could not get a Firebase device token.');
  }
  await registerPushToken(token.data);
}

export async function syncPushStatus(
  prompt: boolean,
): Promise<{ permission: NotificationPermissionState; registered: boolean; error?: string; cause?: unknown }> {
  if (!pushAvailable) return { permission: 'undetermined', registered: false };
  const notifications = loadNotifications();
  const { permission, channelReady } = await ensurePermission(notifications, prompt);
  if (permission !== 'enabled') return { permission, registered: false };
  try {
    if (!channelReady) await ensureChannel(notifications);
    await registerDeviceToken(notifications);
    return { permission: 'enabled', registered: true };
  } catch (e) {
    const message = errorText(e);
    return {
      permission: 'enabled',
      registered: false,
      error: message.trim() ? message : 'Could not register notifications.',
      cause: e,
    };
  }
}

export async function syncPushToken(requestPermission = false): Promise<boolean> {
  if (!pushAvailable) return false;
  const notifications = loadNotifications();
  const { permission, channelReady } = await ensurePermission(notifications, requestPermission);
  if (permission !== 'enabled') return false;
  if (!channelReady) await ensureChannel(notifications);
  await registerDeviceToken(notifications);
  return true;
}

export async function watchPush(onMessage: () => void, onError: (error: unknown) => void) {
  if (!pushAvailable) return () => {};
  const notifications = loadNotifications();
  const refresh = notifications.addPushTokenListener((token) => {
    if (token.type === 'android' && typeof token.data === 'string' && token.data.trim()) {
      const deviceToken = token.data;
      void notifications.getPermissionsAsync().then(async (permission) => {
        if (permission.granted) await registerPushToken(deviceToken);
      }).catch(onError);
    }
  });
  const received = notifications.addNotificationReceivedListener(onMessage);
  const opened = notifications.addNotificationResponseReceivedListener(onMessage);
  return () => {
    refresh.remove();
    received.remove();
    opened.remove();
  };
}
