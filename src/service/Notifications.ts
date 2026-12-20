import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import { registerPushToken } from './Messenger';

export const pushAvailable = Platform.OS === 'android'
  && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient
  && Constants.expoConfig?.extra?.pushConfigured === true;

const CHANNEL = 'messages';

export async function syncPushToken(requestPermission = false): Promise<boolean> {
  if (!pushAvailable) return false;
  const notifications = await import('expo-notifications');
  await notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Messages',
    importance: notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: notifications.AndroidNotificationVisibility.PRIVATE,
  });
  const permission = await notifications.getPermissionsAsync();
  if (!permission.granted) {
    if (!requestPermission || !(await notifications.requestPermissionsAsync()).granted) return false;
  }
  const token = await notifications.getDevicePushTokenAsync();
  if (token.type !== 'android' || typeof token.data !== 'string' || !token.data) {
    throw new Error('Could not get a Firebase device token.');
  }
  await registerPushToken(token.data);
  return true;
}

export async function watchPush(onMessage: () => void, onError: (error: unknown) => void) {
  const notifications = await import('expo-notifications');
  const refresh = notifications.addPushTokenListener((token) => {
    if (token.type === 'android' && typeof token.data === 'string') {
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
