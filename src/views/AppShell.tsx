import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, View } from 'react-native';
import ChatOverview from './ChatOverview';
import SignupView from './SignupView';
import ChatView from './ChatView';
import SettingsView from './SettingsView';
import LucidColors from '../theme/lucidColors';
import { loadApiUrl } from '../service/config';
import * as Messenger from '../service/Messenger';
import type { Account, ChatMessage, Contact } from '../service/Messenger';
import type { Chat } from './ChatOverview';

type ViewName = 'chats' | 'chat' | 'settings';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function AppShell() {
  const [ready, setReady] = useState(false);
  const [currentView, setCurrentView] = useState<ViewName>('chats');
  const [selectedChat, setSelectedChat] = useState<Contact | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState('');
  const [signupError, setSignupError] = useState('');
  const accountUserId = account?.userId;
  const selectedChatRef = useRef<Contact | null>(null);
  selectedChatRef.current = selectedChat;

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
    if (!accountUserId) return;
    let active = true;
    const run = async () => {
      try {
        await Messenger.pollMessages();
        if (active) await refresh();
      } catch (e) {
        if (active) setError(errorText(e));
      }
    };
    void run();
    const timer = setInterval(() => void run(), 4000);
    const unsubscribe = Messenger.subscribe(() => {
      if (!active) return;
      void refresh().catch((e: unknown) => setError(errorText(e)));
      const peer = selectedChatRef.current?.userId;
      if (peer) void Messenger.getMessages(peer).then(setMessages).catch((e: unknown) => setError(errorText(e)));
    });
    return () => {
      active = false;
      clearInterval(timer);
      unsubscribe();
    };
  }, [accountUserId]);

  const openChat = async (contact: Contact) => {
    try {
      await Messenger.markRead(contact.userId);
      setMessages(await Messenger.getMessages(contact.userId));
      setSelectedChat(contact);
      setCurrentView('chat');
    } catch (e) {
      Alert.alert('Could not open chat', errorText(e));
    }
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
        />
      )}
      {currentView === 'chat' && (
        <ChatView
          chatPartnerName={selectedChat?.name ?? 'Chat'}
          profilePicture={require('../../assets/profile.jpeg')}
          peerUserId={selectedChat?.userId ?? ''}
          messages={messages}
          onBack={() => setCurrentView('chats')}
          onSend={async (text) => {
            if (!selectedChat) return;
            try {
              await Messenger.sendText(selectedChat.userId, text);
              setMessages(await Messenger.getMessages(selectedChat.userId));
            } catch (e) {
              setError(errorText(e));
              Alert.alert('Message not sent', errorText(e));
              throw e;
            }
          }}
          onPoll={async () => {
            if (!selectedChat) return;
            await Messenger.pollMessages();
            setMessages(await Messenger.getMessages(selectedChat.userId));
          }}
        />
      )}
      {currentView === 'chats' && (
        <ChatOverview
          chats={contacts.map((contact) => ({
            uuid: contact.userId,
            username: contact.name,
            name: contact.name,
            lastMessage: contact.lastMessage,
            timestamp: contact.updatedAt
              ? new Date(contact.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : '',
            avatar: require('../../assets/profile.jpeg'),
            unreadCount: contact.unread,
            isOnline: false,
          }))}
          onChatPress={(chat: Chat) => {
            const contact = contacts.find((item) => item.userId === chat.uuid);
            if (contact) void openChat(contact);
          }}
          onAddChat={(userId, name) => {
            void Messenger.addContact(userId, name).then(refresh).catch((e: unknown) =>
              Alert.alert('Could not add contact', errorText(e)));
          }}
          onOpenSettings={() => setCurrentView('settings')}
        />
      )}
    </View>
  );
}
