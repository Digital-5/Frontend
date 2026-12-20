import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, View } from 'react-native';
import ChatOverview from './ChatOverview';
import SignupView from './SignupView';
import ChatView from './ChatView';
import SettingsView from './SettingsView';
import LucidColors from '../theme/lucidColors';
import { loadApiUrl, POLL_INTERVAL_MS } from '../service/config';
import { pushAvailable, syncPushToken, watchPush } from '../service/Notifications';
import * as Messenger from '../service/Messenger';
import type { Account, ChatMessage, Contact } from '../service/Messenger';
import * as GroupService from '../service/GroupService';
import type { GroupChat } from '../service/GroupService';
import type { Chat } from './ChatOverview';

type ViewName = 'chats' | 'chat' | 'settings';
type SelectedTarget = { kind: 'dm'; contact: Contact } | { kind: 'group'; group: GroupChat };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function AppShell() {
  const [ready, setReady] = useState(false);
  const [currentView, setCurrentView] = useState<ViewName>('chats');
  const [selectedTarget, setSelectedTarget] = useState<SelectedTarget | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [groups, setGroups] = useState<GroupChat[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [error, setError] = useState('');
  const [signupError, setSignupError] = useState('');
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushError, setPushError] = useState('');
  const accountUserId = account?.userId;
  const selectedRef = useRef<SelectedTarget | null>(null);
  selectedRef.current = currentView === 'chat' ? selectedTarget : null;

  const refresh = async () => {
    const [savedAccount, savedContacts, savedGroups] = await Promise.all([
      Messenger.getAccount(),
      Messenger.getContacts(),
      GroupService.getGroups(),
    ]);
    setAccount(savedAccount);
    setContacts(savedContacts);
    setGroups(savedGroups);
    const cur = selectedRef.current;
    if (cur?.kind === 'group') {
      const updated = savedGroups.find((g) => g.groupId === cur.group.groupId);
      if (updated) setSelectedTarget({ kind: 'group', group: updated });
    }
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
    GroupService.ensureGroupCredentials().catch((e: unknown) => setError(errorText(e)));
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
        if (active && selectedRef.current) {
          if (selectedRef.current.kind === 'dm') {
            await Messenger.markRead(selectedRef.current.contact.userId);
          } else {
            await GroupService.markGroupRead(selectedRef.current.group.groupId);
          }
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
      const sel = selectedRef.current;
      if (sel?.kind === 'dm') {
        const peer = sel.contact.userId;
        void Messenger.getMessages(peer).then((items) => {
          if (active && selectedRef.current?.kind === 'dm' && selectedRef.current.contact.userId === peer) {
            setMessages(items);
          }
        }).catch((e: unknown) => setError(errorText(e)));
      } else if (sel?.kind === 'group') {
        const gid = sel.group.groupId;
        void GroupService.getGroupMessages(gid).then((items) => {
          if (active && selectedRef.current?.kind === 'group' && selectedRef.current.group.groupId === gid) {
            setMessages(items);
          }
        }).catch((e: unknown) => setError(errorText(e)));
      }
    });
    return () => {
      active = false;
      clearInterval(timer);
      appState.remove();
      stopPush?.();
      unsubscribe();
    };
  }, [accountUserId]);

  const openChat = async (contact: Contact) => {
    const target: SelectedTarget = { kind: 'dm', contact };
    selectedRef.current = target;
    setMessages([]);
    setLoadingMessages(true);
    setSelectedTarget(target);
    setCurrentView('chat');
    try {
      const items = await Messenger.getMessages(contact.userId);
      if (selectedRef.current?.kind === 'dm' && selectedRef.current.contact.userId === contact.userId) {
        setMessages(items);
      }
      await Messenger.markRead(contact.userId);
    } finally {
      if (selectedRef.current?.kind === 'dm' && selectedRef.current.contact.userId === contact.userId) {
        setLoadingMessages(false);
      }
    }
  };

  const openGroup = async (group: GroupChat) => {
    const target: SelectedTarget = { kind: 'group', group };
    selectedRef.current = target;
    setMessages([]);
    setLoadingMessages(true);
    setSelectedTarget(target);
    setCurrentView('chat');
    try {
      const [items] = await Promise.all([
        GroupService.getGroupMessages(group.groupId),
        GroupService.refreshGroupRoster(group.groupId).catch(() => null),
      ]);
      if (selectedRef.current?.kind === 'group' && selectedRef.current.group.groupId === group.groupId) {
        setMessages(items);
      }
      await GroupService.markGroupRead(group.groupId);
    } finally {
      if (selectedRef.current?.kind === 'group' && selectedRef.current.group.groupId === group.groupId) {
        setLoadingMessages(false);
      }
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
      {currentView === 'chat' && selectedTarget?.kind === 'dm' && (
        <ChatView
          key={selectedTarget.contact.userId}
          chatPartnerName={selectedTarget.contact.name}
          username={selectedTarget.contact.username}
          profilePicture={require('../../assets/profile.jpeg')}
          messages={messages}
          loadingMessages={loadingMessages}
          onBack={() => setCurrentView('chats')}
          onSend={(text) => {
            const peer = selectedTarget.contact.userId;
            void Messenger.sendText(peer, text)
              .then(() => GroupService.shareProfileKeyIfNeeded(peer).catch(() => undefined))
              .catch((e: unknown) => setError(errorText(e)));
          }}
          onRename={async (name) => {
            const peer = selectedTarget.contact.userId;
            await Messenger.renameContact(peer, name);
            setSelectedTarget((t) => (
              t?.kind === 'dm' && t.contact.userId === peer
                ? { kind: 'dm', contact: { ...t.contact, name: name.trim() } }
                : t
            ));
          }}
        />
      )}
      {currentView === 'chat' && selectedTarget?.kind === 'group' && (
        <ChatView
          key={`grp_${selectedTarget.group.groupId}`}
          chatPartnerName={selectedTarget.group.name}
          username={`Private Group · ${selectedTarget.group.members.length} members`}
          profilePicture={require('../../assets/profile.jpeg')}
          messages={messages}
          loadingMessages={loadingMessages}
          onBack={() => setCurrentView('chats')}
          onSend={(text) => {
            void GroupService.sendGroupMessage(selectedTarget.group.groupId, text)
              .catch((e: unknown) => setError(errorText(e)));
          }}
          onRename={async (name) => {
            const gid = selectedTarget.group.groupId;
            await GroupService.renameGroup(gid, name);
            setSelectedTarget((t) => (
              t?.kind === 'group' && t.group.groupId === gid
                ? { kind: 'group', group: { ...t.group, name: name.trim() } }
                : t
            ));
          }}
          groupInfo={{
            group: selectedTarget.group,
            selfUserId: account.userId,
            onAcceptInvite: async () => {
              await GroupService.acceptGroupInvite(selectedTarget.group.groupId);
            },
            onDeclineOrLeave: async () => {
              await GroupService.removeOrLeaveGroup(selectedTarget.group.groupId, account.userId);
              setCurrentView('chats');
              setSelectedTarget(null);
            },
            onAddOrInvite: async (username) => {
              await GroupService.addOrInviteByUsername(selectedTarget.group.groupId, username);
            },
            onRemoveMember: async (uid) => {
              await GroupService.removeOrLeaveGroup(selectedTarget.group.groupId, uid);
            },
          }}
        />
      )}
      {currentView === 'chats' && (
        <ChatOverview
          contacts={contacts}
          chats={[
            ...groups.map((group) => ({
              uuid: `grp:${group.groupId}`,
              username: 'private group',
              name: group.name,
              lastMessage: group.lastMessage,
              timestamp: group.updatedAt
                ? new Date(group.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : '',
              avatar: require('../../assets/profile.jpeg'),
              unreadCount: group.unread,
              isGroup: true,
              invited: group.selfInvited,
              _updatedAt: group.updatedAt,
            })),
            ...contacts.map((contact) => ({
              uuid: contact.userId,
              username: contact.username ?? '',
              name: contact.name,
              lastMessage: contact.lastMessage,
              timestamp: contact.updatedAt
                ? new Date(contact.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : '',
              avatar: require('../../assets/profile.jpeg'),
              unreadCount: contact.unread,
              _updatedAt: contact.updatedAt,
            })),
          ].sort((a, b) => b._updatedAt - a._updatedAt)}
          onChatPress={(chat: Chat) => {
            if (chat.isGroup) {
              const gid = chat.uuid.replace(/^grp:/, '');
              const group = groups.find((g) => g.groupId === gid);
              if (group) void openGroup(group).catch((e: unknown) =>
                Alert.alert('Could not open group', errorText(e)));
              return;
            }
            const contact = contacts.find((item) => item.userId === chat.uuid);
            if (contact) void openChat(contact).catch((e: unknown) =>
              Alert.alert('Could not open chat', errorText(e)));
          }}
          onAddChat={async (username) => {
            await openChat(await Messenger.startChat(username));
          }}
          onCreateGroup={async (name, memberIds) => {
            await openGroup(await GroupService.createPrivateGroup(name, memberIds));
          }}
          onOpenSettings={() => setCurrentView('settings')}
        />
      )}
    </View>
  );
}
