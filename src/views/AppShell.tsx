import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, View } from 'react-native';
import ChatOverview from './ChatOverview';
import SignupView from './SignupView';
import ChatView from './ChatView';
import { pickChatPhoto } from './photoPicker';
import SettingsView from './SettingsView';
import LucidColors from '../theme/lucidColors';
import { loadApiUrl, POLL_INTERVAL_MS } from '../service/config';
import { pushAvailable, syncPushToken, watchPush } from '../service/Notifications';
import * as Messenger from '../service/Messenger';
import type { Account, ChatMessage, Contact } from '../service/Messenger';
import type { Chat } from './ChatOverview';

type ViewName = 'chats' | 'chat' | 'settings';

// How long the chat list marks a contact who moved to a new phone.
const MOVED_CHIP_MS = 3 * 24 * 60 * 60 * 1000;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function AppShell() {
  const [ready, setReady] = useState(false);
  const [currentView, setCurrentView] = useState<ViewName>('chats');
  const [selectedChat, setSelectedChat] = useState<Contact | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [error, setError] = useState('');
  const [signupError, setSignupError] = useState('');
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushError, setPushError] = useState('');
  const accountUserId = account?.userId;
  const chatSession = useRef(0);
  const selectedChatRef = useRef<Contact | null>(null);
  selectedChatRef.current = currentView === 'chat' ? selectedChat : null;

  // Open and subscription reads share one ordering, including a quick reopen
  // of the same peer. A slow snapshot must not undo a newer delivery receipt.
  const messageRead = useRef(0);
  const loadChatMessages = useCallback(async (peer: string) => {
    const request = ++messageRead.current;
    const isCurrent = () => request === messageRead.current && selectedChatRef.current?.userId === peer;
    try {
      const items = await Messenger.getMessages(peer);
      if (isCurrent()) setMessages(items);
    } catch (e) {
      if (isCurrent()) throw e;
    } finally {
      if (isCurrent()) setLoadingMessages(false);
    }
  }, []);

  const refresh = async () => {
    const [savedAccount, savedContacts] = await Promise.all([
      Messenger.getAccount(),
      Messenger.getContacts(),
    ]);
    setAccount(savedAccount);
    setContacts(savedContacts);
  };

  useEffect(() => {
    loadApiUrl()
      .then(refresh)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!accountUserId) return;
    Messenger.replenishPreKeys().catch((e: unknown) => setError(errorText(e)));
  }, [accountUserId]);

  useEffect(() => {
    if (currentView === 'chats') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setCurrentView('chats');
      return true;
    });
    return () => back.remove();
  }, [currentView]);

  useEffect(() => {
    if (!accountUserId) return;
    let active = true;
    let running = false;
    let failures = 0;
    let nextPollAt = 0;
    let stopPush: (() => void) | undefined;
    const showPushError = (e: unknown) => {
      if (active) setPushError(errorText(e));
    };
    const run = async (force = false) => {
      if (!active || running || (!force && Date.now() < nextPollAt)) return;
      running = true;
      try {
        const received = await Messenger.pollMessages();
        if (active && selectedChatRef.current) {
          await Messenger.markRead(selectedChatRef.current.userId);
        }
        if (active && received > 0) await Messenger.replenishPreKeys();
        if (active) setError('');
        failures = 0;
        nextPollAt = 0;
      } catch (e) {
        if (active) setError(errorText(e));
        failures++;
        nextPollAt = Date.now() + Math.min(POLL_INTERVAL_MS * 2 ** failures, 60000);
      } finally {
        running = false;
      }
    };
    void run();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void run();
    }, POLL_INTERVAL_MS);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void run(true);
    });
    if (pushAvailable) {
      void watchPush(() => void run(true), showPushError).then((stop) => {
        if (active) stopPush = stop;
        else stop();
      }).catch(showPushError);
      void syncPushToken().then((enabled) => {
        if (active) setPushEnabled(enabled);
      }).catch(showPushError);
    }
    const unsubscribe = Messenger.subscribe(() => {
      if (!active) return;
      void refresh().catch((e: unknown) => setError(errorText(e)));
      const peer = selectedChatRef.current?.userId;
      if (peer) void loadChatMessages(peer).catch((e: unknown) => { if (active) setError(errorText(e)); });
    });
    return () => {
      active = false;
      clearInterval(timer);
      appState.remove();
      stopPush?.();
      unsubscribe();
      selectedChatRef.current = null;
    };
  }, [accountUserId, loadChatMessages]);

  const openChat = async (contact: Contact) => {
    chatSession.current++;
    selectedChatRef.current = contact;
    setMessages([]);
    setLoadingMessages(true);
    setSelectedChat(contact);
    setCurrentView('chat');
    await loadChatMessages(contact.userId);
    if (selectedChatRef.current?.userId === contact.userId) await Messenger.markRead(contact.userId);
  };

  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: LucidColors.surface, justifyContent: 'center' }}>
        <ActivityIndicator color={LucidColors.primary} />
      </View>
    );
  }

  if (!account) {
    if (currentView === 'settings') {
      return (
        <SettingsView
          account={null}
          lastError={error}
          onClearError={() => setError('')}
          onBack={() => setCurrentView('chats')}
        />
      );
    }
    return (
      <SignupView
        error={signupError}
        onOpenSettings={() => setCurrentView('settings')}
        onSubmit={async ({ username }) => {
          setSignupError('');
          try {
            setAccount(await Messenger.register(username));
            setCurrentView('chats');
          } catch (e) {
            setSignupError(errorText(e));
          }
        }}
      />
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: LucidColors.surface }}>
      {currentView === 'settings' && (
        <SettingsView
          account={account}
          lastError={error}
          onClearError={() => setError('')}
          onBack={() => setCurrentView('chats')}
          notifications={pushAvailable ? {
            enabled: pushEnabled,
            error: pushError,
            onEnable: async () => {
              setPushError('');
              try {
                const enabled = await syncPushToken(true);
                setPushEnabled(enabled);
                if (!enabled) setPushError('Allow notifications for D5 in Android settings and try again.');
              } catch (e) {
                setPushError(errorText(e));
              }
            },
          } : undefined}
        />
      )}
      {currentView === 'chat' && selectedChat && (
        <ChatView
          key={selectedChat.userId}
          chatPartnerName={selectedChat.name}
          username={selectedChat.username}
          profilePicture={require('../../assets/profile.jpeg')}
          messages={messages}
          loadingMessages={loadingMessages}
          onBack={() => setCurrentView('chats')}
          peer={selectedChat.userId}
          onLoadPhoto={Messenger.getPhotoData}
          onRetryPhoto={Messenger.retryPhoto}
          onChoosePhoto={async () => {
            const session = chatSession.current;
            const jpeg = await pickChatPhoto();
            if (jpeg && chatSession.current === session && selectedChatRef.current?.userId === selectedChat.userId) {
              await Messenger.sendPhoto(selectedChat.userId, jpeg);
            }
          }}
          onSend={(text) => {
            void Messenger.sendText(selectedChat.userId, text).catch((e: unknown) => setError(errorText(e)));
          }}
          onRename={async (name) => {
            await Messenger.renameContact(selectedChat.userId, name);
            setSelectedChat((contact) =>
              contact?.userId === selectedChat.userId ? { ...contact, name: name.trim() } : contact);
          }}
        />
      )}
      {currentView === 'chats' && (
        <ChatOverview
          chats={contacts.map((contact) => ({
            uuid: contact.userId,
            username: contact.username ?? '',
            name: contact.name,
            lastMessage: contact.lastMessage,
            timestamp: contact.updatedAt
              ? new Date(contact.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : '',
            avatar: require('../../assets/profile.jpeg'),
            unreadCount: contact.unread,
            movedRecently: contact.identityChangedAt !== undefined
              && Date.now() - contact.identityChangedAt < MOVED_CHIP_MS,
          }))}
          onChatPress={(chat: Chat) => {
            const contact = contacts.find((item) => item.userId === chat.uuid);
            if (contact) void openChat(contact).catch((e: unknown) =>
              Alert.alert('Could not open chat', errorText(e)));
          }}
          onAddChat={async (username) => {
            await openChat(await Messenger.startChat(username));
          }}
          onOpenSettings={() => setCurrentView('settings')}
        />
      )}
    </View>
  );
}
