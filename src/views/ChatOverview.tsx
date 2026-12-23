import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  View,
  Text,
  FlatList,
  Platform,
  Pressable,
  TouchableOpacity,
  Image,
  TextInput,
  StyleSheet,
  useWindowDimensions,
  ScrollView,
  ImageSourcePropType,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { Icon } from '../components';
import ActionButton, { ActionRow } from '../components/ActionButton';
import { PrivacyModal } from '../components/ScreenPrivacy';
import AddChatView from './AddChatView';

export interface Chat {
  uuid: string;
  username: string;
  name: string;
  lastMessage: string;
  timestamp: string;
  avatar: ImageSourcePropType;
  unreadCount: number;
  /** The contact’s security code changed in the last few days. */
  movedRecently?: boolean;
}

// TODO: Status-Funktion — kann später reaktiviert werden
// interface Story {
//   id: string;
//   name: string;
//   avatar: ImageSourcePropType;
//   isActive: boolean;
// }

// TODO: Status-Funktion — Beispieldaten für spätere Verwendung
// const MOCK_STORIES: Story[] = [
//   { id: '1', name: 'LIRI', avatar: require('../../assets/profile.jpeg'), isActive: true },
//   { id: '2', name: 'JONAS', avatar: require('../../assets/D5_icon.png'), isActive: true },
// ];

const HEADER_CONTENT_HEIGHT = 64;
const MIN_SEARCH_TARGET = 48;
const DAY_MS = 86_400_000;
const DECORATIVE_ICON_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
  'aria-hidden': true,
};

export function formatChatListTime(timestamp: number, now: number = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp);
  const ref = new Date(now);
  const dayDiff = Math.round(
    (Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate()) -
      Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) /
      DAY_MS,
  );
  if (dayDiff === 0) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (dayDiff === 1) {
    return 'Yesterday';
  }
  if (dayDiff > 1 && dayDiff < 7) {
    return date.toLocaleDateString([], { weekday: 'short' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

type ChatOverviewProps = {
  chats: Chat[];
  connectionNotice?: ReactNode;
  onChatPress?: (_chat: Chat) => void;
  isAddingChat: boolean;
  onAddingChatChange: (_open: boolean) => void;
  onAddChat: (_username: string) => Promise<void>;
  onOpenSettings: () => void;
  onOpenProfile: () => void;
  ownUsername?: string;
  deliveryRequestCount?: number;
  onClearChat?: (_chat: Chat) => Promise<void>;
  onDeleteChat?: (_chat: Chat) => Promise<void>;
};

export default function ChatOverview({
  chats,
  connectionNotice,
  onChatPress,
  isAddingChat,
  onAddingChatChange,
  onAddChat,
  onOpenSettings,
  onOpenProfile,
  ownUsername,
  deliveryRequestCount = 0,
  onClearChat,
  onDeleteChat,
}: ChatOverviewProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const HEADER_MIN_HEIGHT = insets.top + HEADER_CONTENT_HEIGHT;
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const resolvedHeaderHeight = Math.max(HEADER_MIN_HEIGHT, measuredHeaderHeight);

  const { width, fontScale = 1 } = useWindowDimensions();
  // Give the single-line input priority over its decorative icon.
  const showSearchIcon = width >= 180 * Math.max(1, fontScale);
  const searchInputRef = useRef<TextInput>(null);
  const [searchText, setSearchText] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [addingBusy, setAddingBusy] = useState(false);
  const addingBusyRef = useRef(false);
  const addChatDismissRef = useRef<(() => void) | null>(null);
  const setAddBusy = (busy: boolean) => {
    addingBusyRef.current = busy;
    setAddingBusy(busy);
  };
  const [noticeHeight, setNoticeHeight] = useState(0);
  const [action, setAction] = useState<{ chat: Chat; confirm?: 'clear' | 'delete' } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const actionBusyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const closeActions = () => {
    if (actionBusyRef.current) return;
    setAction(null);
  };

  const runConfirmedAction = async (chat: Chat, choice: 'clear' | 'delete') => {
    if (actionBusyRef.current) return;
    const onConfirm = choice === 'clear' ? onClearChat : onDeleteChat;
    if (!onConfirm) {
      setAction(null);
      return;
    }
    actionBusyRef.current = true;
    setActionBusy(true);
    try {
      await onConfirm(chat);
    } catch {
      // Caller reports persistence errors; always unlock and close cleanly once settled.
    } finally {
      actionBusyRef.current = false;
      if (mountedRef.current) {
        setActionBusy(false);
        setAction(null);
      }
    }
  };

  const closeAddChat = () => {
    if (!addingBusyRef.current && !addingBusy) onAddingChatChange(false);
  };
  const requestCloseAddChat = () => {
    if (addingBusyRef.current || addingBusy) return;
    if (addChatDismissRef.current) {
      addChatDismissRef.current();
      return;
    }
    closeAddChat();
  };

  useEffect(() => {
    if (!isAddingChat) setAddBusy(false);
  }, [isAddingChat]);

  useEffect(() => {
    if (!connectionNotice) setNoticeHeight(0);
  }, [connectionNotice]);

  const topClearance = resolvedHeaderHeight + (connectionNotice ? noticeHeight : 0) + 12;

  const totalUnread = chats.filter((chat) => chat.unreadCount > 0).length;
  const pendingRequests = Number.isFinite(deliveryRequestCount) && deliveryRequestCount > 0
    ? Math.floor(deliveryRequestCount)
    : 0;
  const settingsBadgeText = pendingRequests > 99 ? '99+' : String(pendingRequests);
  const settingsAccessibilityLabel = pendingRequests <= 0
    ? 'Settings'
    : pendingRequests === 1
      ? 'Settings, 1 pending contact request'
      : `Settings, ${pendingRequests} pending contact requests`;

  const query = searchText.trim().toLowerCase();
  const filteredChats = chats.filter((chat) =>
    chat.name.toLowerCase().includes(query) || chat.username.toLowerCase().includes(query)
  );

  const sortedChats = [...filteredChats].sort((a, b) => {
    if (a.unreadCount > 0 && b.unreadCount === 0) return -1;
    if (a.unreadCount === 0 && b.unreadCount > 0) return 1;
    return 0;
  });

  const handleChatPress = (chat: Chat) => {
    onChatPress?.(chat);
  };

  // A platform Alert uses a separate window that can expose the contact name.
  const renderConfirmation = (chat: Chat, choice: 'clear' | 'delete') => {
    const clear = choice === 'clear';
    return (
      <ScrollView
        key={`confirm-${choice}`}
        style={styles.actionSheet}
        contentContainerStyle={styles.confirmation}
        bounces={false}
      >
        <Text accessibilityRole="alert" style={styles.actionText}>
          {clear ? `Remove all messages in your chat with ${chat.name} on this device?`
            : `Delete your chat with ${chat.name} and its local history from this device?`}
        </Text>
        <ActionRow>
          <ActionButton variant="secondary" label="Cancel" disabled={actionBusy} onPress={closeActions} />
          <ActionButton
            variant="danger"
            label={clear ? 'Clear' : 'Delete'}
            busy={actionBusy}
            onPress={() => { void runConfirmedAction(chat, choice); }}
          />
        </ActionRow>
      </ScrollView>
    );
  };

  const renderListHeader = () => (
    <View style={styles.listHeader}>
      {/* Search bar */}
      <View style={[styles.searchContainer, searchFocused && styles.searchFocused]}>
        {showSearchIcon && (
          <Ionicons name="search" size={16} color={LucidColors.outline} style={styles.searchIcon} allowFontScaling={false} {...DECORATIVE_ICON_PROPS} />
        )}
        <TextInput
          ref={searchInputRef}
          accessibilityLabel="Search chats"
          allowFontScaling
          keyboardAppearance={mode}
          returnKeyType="search"
          underlineColorAndroid="transparent"
          style={styles.searchInput}
          placeholder="Search chats"
          value={searchText}
          onChangeText={setSearchText}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholderTextColor={LucidColors.onSurfaceVariant}
        />
        {searchText.length > 0 && (
          <TouchableOpacity
            accessible
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            style={styles.clearSearch}
            onPress={() => {
              setSearchText('');
              searchInputRef.current?.focus();
            }}
          >
            <Ionicons name="close-circle-outline" size={18} color={LucidColors.onSurfaceVariant} allowFontScaling={false} {...DECORATIVE_ICON_PROPS} />
          </TouchableOpacity>
        )}
      </View>

      {/* TODO: Status-Funktion — kann später reaktiviert werden
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.storiesContent}
        style={styles.storiesRow}
      >
        <View style={styles.storyItem}>
          <View style={styles.myStatusCircle}>
            <Ionicons name="add" size={26} color={LucidColors.primary} />
          </View>
          <Text style={styles.storyLabel}>MY STATUS</Text>
        </View>

        {MOCK_STORIES.map((story) => (
          <TouchableOpacity key={story.id} style={styles.storyItem} activeOpacity={0.8}>
            <LinearGradient
              colors={[LucidColors.primary, LucidColors.tertiary]}
              start={{ x: 0, y: 1 }}
              end={{ x: 1, y: 0 }}
              style={styles.storyRing}
            >
              <View style={styles.storyAvatarBorder}>
                <Image source={story.avatar} style={styles.storyAvatar} />
              </View>
            </LinearGradient>
            <Text style={styles.storyLabel}>{story.name}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      */}
    </View>
  );

  const chatRowAccessibilityLabel = (item: Chat): string =>
    [
      item.name,
      item.unreadCount > 0 ? `${item.unreadCount} unread` : '',
      item.timestamp,
      item.lastMessage,
      item.movedRecently ? 'Security code changed' : '',
    ]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(', ');

  const renderChatItem = ({ item }: { item: Chat }) => (
    <View style={[styles.chatItem, item.unreadCount > 0 && styles.chatItemUnread]}>
      <Pressable
        style={({ pressed }) => [styles.chatOpen, pressed && styles.chatOpenPressed]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={chatRowAccessibilityLabel(item)}
        onPress={() => handleChatPress(item)}
        onLongPress={() => { if (!actionBusyRef.current) setAction({ chat: item }); }}
      >
        <View style={styles.avatarContainer}>
          <Image source={item.avatar} style={styles.avatarNoHalo} />
        </View>

        {/* Chat info */}
        <View style={styles.chatContent}>
          <View style={styles.chatMeta}>
            <Text style={[styles.chatName, item.movedRecently && styles.chatNameWithChip]} numberOfLines={1}>{item.name}</Text>
            {item.movedRecently && (
              <LinearGradient
                colors={[LucidColors.accentChipStart, LucidColors.accentChipEnd]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.movedChip}
                accessibilityLabel="Security code changed"
              >
                <Ionicons name="phone-portrait-outline" size={10} color={LucidColors.tertiaryText} {...DECORATIVE_ICON_PROPS} />
                <Text style={styles.movedChipText}>Code changed</Text>
              </LinearGradient>
            )}
            <Text
              style={[
                styles.timestamp,
                item.unreadCount > 0 && styles.timestampUnread,
              ]}
            >
              {item.timestamp}
            </Text>
          </View>
          <View style={styles.chatPreview}>
            <Text style={styles.lastMessage} numberOfLines={1}>
              {item.lastMessage}
            </Text>
            {item.unreadCount > 0 && (
              <LinearGradient
                colors={[LucidColors.actionGradientStart, LucidColors.primaryDim]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.unreadBadge}
                aria-hidden
                importantForAccessibility="no-hide-descendants"
              >
                <Text style={styles.unreadText}>
                  {item.unreadCount > 99 ? '99+' : item.unreadCount}
                </Text>
              </LinearGradient>
            )}
          </View>
        </View>
      </Pressable>
      <TouchableOpacity
        accessible
        accessibilityRole="button"
        accessibilityLabel={`Chat options for ${item.name}`}
        style={styles.chatOptions}
        onPress={() => { if (!actionBusyRef.current) setAction({ chat: item }); }}
      >
        <Ionicons name="ellipsis-vertical" size={20} color={LucidColors.onSurfaceVariant} allowFontScaling={false} {...DECORATIVE_ICON_PROPS} />
      </TouchableOpacity>
    </View>
  );

  const renderEmptyList = () => (
    <View style={styles.emptyContainer}>
      <Text accessibilityLiveRegion="polite" style={styles.emptyText}>
        {query ? 'No matching chats' : 'No chats yet'}
      </Text>
      <Text style={styles.emptySubtext}>
        {query ? 'Try a different search term' : 'Start a new conversation'}
      </Text>
    </View>
  );

  return (
    <View style={styles.container}>
      {/* Chat list — full screen, padded to sit between header and bottom nav */}
      <FlatList
        data={sortedChats}
        renderItem={renderChatItem}
        keyExtractor={(item) => item.uuid}
        ListHeaderComponent={renderListHeader()}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        alwaysBounceVertical
        bounces
        overScrollMode="always"
        decelerationRate="normal"
        contentInsetAdjustmentBehavior="never"
        scrollEventThrottle={16}
        ListEmptyComponent={renderEmptyList}
        contentContainerStyle={{
          paddingTop: topClearance,
          paddingBottom: insets.bottom + 92,
          flexGrow: 1,
        }}
        showsVerticalScrollIndicator={false}
      />

      {/* ── Connection Notice Strip ──────────────────────────────────────── */}
      {connectionNotice && (
        <View
          testID="chat-overview-connection-notice"
          style={[styles.noticeStrip, { top: resolvedHeaderHeight, backgroundColor: LucidColors.surfaceContainerLow }]}
          onLayout={(e) => setNoticeHeight(Math.ceil(e.nativeEvent.layout.height))}
        >
          {connectionNotice}
        </View>
      )}

      {/* ── Glassmorphism Header ──────────────────────────────────────────── */}
      <BlurView
        intensity={50}
        tint={mode}
        onLayout={(e) => setMeasuredHeaderHeight(Math.ceil(e.nativeEvent.layout.height))}
        style={[
          styles.header,
          {
            minHeight: HEADER_MIN_HEIGHT,
            paddingTop: insets.top,
            backgroundColor: LucidColors.glassSurface,
          },
        ]}
      >
        <View style={styles.headerInner}>
          <View style={styles.headerLeft}>
            <TouchableOpacity
              accessible
              accessibilityLabel="My profile"
              accessibilityRole="button"
              style={styles.headerAvatarWrapper}
              activeOpacity={0.7}
              onPress={onOpenProfile}
            >
              <Image
                source={require('../../assets/profile.jpeg')}
                style={styles.headerAvatar}
              />
            </TouchableOpacity>
            <Text
              style={styles.headerTitle}
              accessibilityRole="header"
              accessibilityLabel={totalUnread > 0 ? `Chats, ${totalUnread} unread` : undefined}
            >
              Chats
            </Text>
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity
              accessible
              accessibilityRole="button"
              accessibilityLabel={settingsAccessibilityLabel}
              style={styles.headerIconBtn}
              activeOpacity={0.7}
              onPress={onOpenSettings}
            >
              <Ionicons name="settings-outline" size={22} color={LucidColors.onSurfaceVariant} {...DECORATIVE_ICON_PROPS} />
              {pendingRequests > 0 && (
                <View
                  testID="settings-request-badge"
                  pointerEvents="none"
                  {...DECORATIVE_ICON_PROPS}
                  style={[
                    styles.settingsBadge,
                    { backgroundColor: mode === 'dark' ? LucidColors.errorDim : LucidColors.error },
                  ]}
                >
                  <Text style={styles.settingsBadgeText} maxFontSizeMultiplier={1.35}>
                    {settingsBadgeText}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </BlurView>

      {/* ── FAB ──────────────────────────────────────────────────────────── */}
      <TouchableOpacity
        accessible
        accessibilityRole="button"
        accessibilityLabel="New chat"
        style={[styles.fabWrapper, { bottom: insets.bottom + 16 }]}
        onPress={() => onAddingChatChange(true)}
        activeOpacity={0.85}
      >
        <LinearGradient
          colors={[LucidColors.actionGradientStart, LucidColors.primaryDim]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.fab}
        >
          <View {...DECORATIVE_ICON_PROPS}>
            <Icon name="chat-plus-outline" size={26} color={LucidColors.onAction} />
          </View>
        </LinearGradient>
      </TouchableOpacity>

      {/* ── Add Chat Modal ────────────────────────────────────────────────── */}
      <PrivacyModal
        visible={isAddingChat}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={requestCloseAddChat}
      >
        <AddChatView
          onClose={closeAddChat}
          onAdd={onAddChat}
          ownUsername={ownUsername}
          onBusyChange={setAddBusy}
          dismissRef={addChatDismissRef}
        />
      </PrivacyModal>

      {/* ── Chat Management Modal ─────────────────────────────────────────── */}
      <PrivacyModal
        visible={action !== null}
        transparent
        animationType="fade"
        onRequestClose={closeActions}
      >
        <View style={styles.actionModalHost}>
          <View
            style={[styles.actionOverlay, { paddingBottom: Math.max(16, insets.bottom + 8) }]}
            accessibilityViewIsModal
            onAccessibilityEscape={closeActions}
          >
            {Platform.OS === 'web' ? (
              <View
                aria-hidden
                style={styles.actionBackdrop}
                onStartShouldSetResponder={() => true}
                onResponderRelease={closeActions}
              />
            ) : (
              <Pressable
                accessible
                accessibilityRole="button"
                focusable={false}
                tabIndex={-1}
                style={styles.actionBackdrop}
                accessibilityLabel="Close chat actions"
                onPress={closeActions}
              />
            )}
            {action?.confirm ? renderConfirmation(action.chat, action.confirm) : action && (
              <ScrollView
                key="options"
                style={styles.actionSheet}
                bounces={false}
              >
                <Text style={styles.actionTitle}>{action.chat.name}</Text>
                <View style={styles.actionDivider} />
                <TouchableOpacity
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Clear chat history"
                  style={styles.actionItem}
                  onPress={() => setAction({ chat: action.chat, confirm: 'clear' })}
                >
                  <Ionicons name="trash-bin-outline" size={20} color={LucidColors.onSurface} {...DECORATIVE_ICON_PROPS} />
                  <Text style={styles.actionText}>Clear chat history</Text>
                </TouchableOpacity>
                <View style={styles.actionDivider} />
                <TouchableOpacity
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Delete chat"
                  style={styles.actionItem}
                  onPress={() => setAction({ chat: action.chat, confirm: 'delete' })}
                >
                  <Ionicons name="trash-outline" size={20} color={LucidColors.errorText} {...DECORATIVE_ICON_PROPS} />
                  <Text style={[styles.actionText, styles.actionDestructive]}>Delete chat</Text>
                </TouchableOpacity>
                <View style={styles.actionDivider} />
                <TouchableOpacity
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Cancel"
                  style={styles.actionCancelItem}
                  onPress={closeActions}
                >
                  <Text style={styles.actionCancelText}>Cancel</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </View>
      </PrivacyModal>
    </View>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: LucidColors.surface,
  },

  // ── List header (search + stories) ───────────────────────────────────────
  listHeader: {
    paddingHorizontal: 20,
    paddingBottom: 8,
  },

  // ── Search bar ────────────────────────────────────────────────────────────
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: LucidColors.surfaceContainerLowest,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: LucidColors.outline,
  },
  searchFocused: {
    borderColor: LucidColors.primary,
  },
  searchIcon: {
    marginStart: 12,
    flexShrink: 0,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_SEARCH_TARGET,
    paddingHorizontal: 12,
    paddingVertical: 6,
    ...LucidTypeScale.bodyMd,
    color: LucidColors.onSurface,
  },
  clearSearch: {
    width: MIN_SEARCH_TARGET,
    minHeight: MIN_SEARCH_TARGET,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // TODO: Status-Funktion — Styles können später reaktiviert werden
  // storiesRow: {
  //   marginBottom: 12,
  // },
  // storiesContent: {
  //   gap: 16,
  //   paddingRight: 8,
  // },
  // storyItem: {
  //   alignItems: 'center',
  //   gap: 6,
  //   width: 64,
  // },
  // myStatusCircle: {
  //   width: 64,
  //   height: 64,
  //   borderRadius: 32,
  //   borderWidth: 2,
  //   borderStyle: 'dashed',
  //   borderColor: LucidColors.outlineVariant,
  //   alignItems: 'center',
  //   justifyContent: 'center',
  // },
  // storyRing: {
  //   padding: 2,
  //   borderRadius: 9999,
  // },
  // storyAvatarBorder: {
  //   padding: 2,
  //   borderRadius: 9999,
  //   backgroundColor: LucidColors.surfaceDim,
  // },
  // storyAvatar: {
  //   width: 56,
  //   height: 56,
  //   borderRadius: 28,
  // },
  // storyLabel: {
  //   fontSize: 10,
  //   fontFamily: LucidFonts.interSemiBold,
  //   color: LucidColors.onSurface,
  //   textTransform: 'uppercase',
  //   letterSpacing: 0.5,
  //   textAlign: 'center',
  // },

  // ── Chat items ────────────────────────────────────────────────────────────
  chatItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingEnd: 8,
  },
  chatOpen: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingStart: 20,
    paddingVertical: 14,
    gap: 14,
  },
  chatOpenPressed: {
    opacity: 0.7,
  },
  chatOptions: {
    width: 48,
    minHeight: 48,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatItemUnread: {
    backgroundColor: LucidColors.surfaceContainerLow,
  },
  avatarContainer: {
    flexShrink: 0,
  },
  avatarNoHalo: {
    width: 56,
    height: 56,
    borderRadius: 28,
  },
  chatContent: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  chatMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 6,
    rowGap: 4,
    minWidth: 0,
  },
  chatName: {
    fontSize: 16,
    fontFamily: LucidFonts.manropeBold,
    color: LucidColors.onSurface,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 'auto',
    minWidth: 0,
  },
  chatNameWithChip: {
    flexGrow: 0,
    flexShrink: 1,
    flexBasis: 'auto',
    minWidth: 0,
  },
  movedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    marginRight: 'auto',
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: LucidColors.accentChipBorder,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  movedChipText: {
    fontSize: 10,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.tertiaryText,
    flexShrink: 1,
    minWidth: 0,
  },
  timestamp: {
    fontSize: 11,
    fontFamily: LucidFonts.interMedium,
    color: LucidColors.onSurfaceVariant,
    flexShrink: 1,
    maxWidth: '100%',
  },
  timestampUnread: {
    color: LucidColors.primaryFixedDim,
  },
  chatPreview: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  lastMessage: {
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurfaceVariant,
    flex: 1,
    marginRight: 8,
  },
  unreadBadge: {
    minWidth: 22,
    minHeight: 22,
    borderRadius: 9999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0,
  },
  unreadText: {
    fontSize: 11,
    fontFamily: LucidFonts.interBold,
    color: LucidColors.onAction,
  },

  // ── Empty state ───────────────────────────────────────────────────────────
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 60,
    paddingHorizontal: 40,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: LucidFonts.manropeBold,
    color: LucidColors.onSurface,
    marginBottom: 8,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurfaceVariant,
    textAlign: 'center',
  },

  // ── Header ────────────────────────────────────────────────────────────────
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  noticeStrip: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 9,
    paddingHorizontal: 12,
  },
  headerInner: {
    flex: 1,
    minHeight: HEADER_CONTENT_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flexShrink: 1,
  },
  headerAvatarWrapper: {
    position: 'relative',
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: LucidColors.primary,
  },
  headerTitle: {
    fontSize: 24,
    fontFamily: LucidFonts.manropeSemiBold,
    color: LucidColors.onSurface,
    letterSpacing: -0.3,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerIconBtn: {
    position: 'relative',
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsBadge: {
    position: 'absolute',
    top: 4,
    end: 2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsBadgeText: {
    fontSize: 11,
    lineHeight: 13,
    fontFamily: LucidFonts.interBold,
    color: LucidColors.onAction,
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
    writingDirection: 'ltr',
  },

  // ── FAB ───────────────────────────────────────────────────────────────────
  fabWrapper: {
    position: 'absolute',
    right: 20,
    zIndex: 20,
  },
  fab: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: LucidColors.primaryDim,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 12,
    elevation: 10,
  },

  // ── Chat Management Action Sheet ──────────────────────────────────────────
  actionModalHost: {
    flex: 1,
  },
  actionOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
    padding: 16,
  },
  actionBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  actionSheet: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '85%',
    flexGrow: 0,
    alignSelf: 'center',
    borderRadius: 20,
    backgroundColor: LucidColors.surfaceContainerLow,
  },
  confirmation: {
    padding: 16,
    gap: 16,
  },
  actionTitle: {
    fontSize: 14,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.onSurfaceVariant,
    paddingHorizontal: 20,
    paddingVertical: 14,
    textAlign: 'center',
  },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  actionText: {
    flexShrink: 1,
    fontSize: 16,
    fontFamily: LucidFonts.interMedium,
    color: LucidColors.onSurface,
  },
  actionDestructive: {
    color: LucidColors.errorText,
  },
  actionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: LucidColors.outlineVariant,
  },
  actionCancelItem: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  actionCancelText: {
    fontSize: 16,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.onSurfaceVariant,
  },
}));
