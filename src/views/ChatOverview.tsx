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
  onClearChat,
  onDeleteChat,
}: ChatOverviewProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const HEADER_HEIGHT = insets.top + HEADER_CONTENT_HEIGHT;

  const { width, fontScale = 1 } = useWindowDimensions();
  // Give the single-line input priority over its decorative icon.
  const showSearchIcon = width >= 180 * Math.max(1, fontScale);
  const searchInputRef = useRef<TextInput>(null);
  const [searchText, setSearchText] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [addingBusy, setAddingBusy] = useState(false);
  const addingBusyRef = useRef(false);
  const setAddBusy = (busy: boolean) => {
    addingBusyRef.current = busy;
    setAddingBusy(busy);
  };
  const [noticeHeight, setNoticeHeight] = useState(0);
  const [action, setAction] = useState<{ chat: Chat; confirm?: 'clear' | 'delete' } | null>(null);
  const closeActions = () => setAction(null);
  const closeAddChat = () => {
    if (!addingBusyRef.current && !addingBusy) onAddingChatChange(false);
  };

  useEffect(() => {
    if (!isAddingChat) setAddBusy(false);
  }, [isAddingChat]);

  useEffect(() => {
    if (!connectionNotice) setNoticeHeight(0);
  }, [connectionNotice]);

  const topClearance = HEADER_HEIGHT + (connectionNotice ? noticeHeight : 0) + 12;

  const totalUnread = chats.filter((chat) => chat.unreadCount > 0).length;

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
    const onConfirm = clear ? onClearChat : onDeleteChat;
    return (
      <ScrollView
        key={`confirm-${choice}`}
        style={styles.actionSheet}
        contentContainerStyle={styles.confirmation}
        bounces={false}
        accessibilityViewIsModal
        onAccessibilityEscape={closeActions}
      >
        <Text accessibilityRole="alert" style={styles.actionText}>
          {clear ? `Remove all messages in your chat with ${chat.name} on this device?`
            : `Delete your chat with ${chat.name} and its local history from this device?`}
        </Text>
        <ActionRow>
          <ActionButton variant="secondary" label="Cancel" onPress={closeActions} />
          <ActionButton variant="danger" label={clear ? 'Clear' : 'Delete'} onPress={() => {
            closeActions();
            void onConfirm?.(chat);
          }} />
        </ActionRow>
      </ScrollView>
    );
  };

  const renderListHeader = () => (
    <View style={styles.listHeader}>
      {/* Search bar */}
      <View style={[styles.searchContainer, searchFocused && styles.searchFocused]}>
        {showSearchIcon && (
          <Ionicons name="search" size={16} color={LucidColors.outline} style={styles.searchIcon} accessible={false} allowFontScaling={false} />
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
            <Ionicons name="close-circle-outline" size={18} color={LucidColors.onSurfaceVariant} accessible={false} allowFontScaling={false} />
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
        onLongPress={() => setAction({ chat: item })}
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
                <Ionicons name="phone-portrait-outline" size={10} color={LucidColors.tertiaryText} />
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
        onPress={() => setAction({ chat: item })}
      >
        <Ionicons name="ellipsis-vertical" size={20} color={LucidColors.onSurfaceVariant} accessible={false} allowFontScaling={false} />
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
          style={[styles.noticeStrip, { top: HEADER_HEIGHT, backgroundColor: LucidColors.surfaceContainerLow }]}
          onLayout={(e) => setNoticeHeight(Math.ceil(e.nativeEvent.layout.height))}
        >
          {connectionNotice}
        </View>
      )}

      {/* ── Glassmorphism Header ──────────────────────────────────────────── */}
      <BlurView
        intensity={50}
        tint={mode}
        style={[
          styles.header,
          {
            height: HEADER_HEIGHT,
            paddingTop: insets.top,
            backgroundColor: LucidColors.glassSurface,
          },
        ]}
      >
        <View style={styles.headerInner}>
          <View style={styles.headerLeft}>
            <TouchableOpacity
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
            <TouchableOpacity accessibilityLabel="Settings" style={styles.headerIconBtn} activeOpacity={0.7} onPress={onOpenSettings}>
              <Ionicons name="settings-outline" size={22} color={LucidColors.onSurfaceVariant} />
            </TouchableOpacity>
          </View>
        </View>
      </BlurView>

      {/* ── FAB ──────────────────────────────────────────────────────────── */}
      <TouchableOpacity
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
          <Icon name="chat-plus-outline" size={26} color={LucidColors.onAction} />
        </LinearGradient>
      </TouchableOpacity>

      {/* ── Add Chat Modal ────────────────────────────────────────────────── */}
      <PrivacyModal
        visible={isAddingChat}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeAddChat}
      >
        <AddChatView
          onClose={closeAddChat}
          onAdd={onAddChat}
          ownUsername={ownUsername}
          onBusyChange={setAddBusy}
        />
      </PrivacyModal>

      {/* ── Chat Management Modal ─────────────────────────────────────────── */}
      <PrivacyModal
        visible={action !== null}
        transparent
        animationType="fade"
        onRequestClose={closeActions}
      >
        <View style={[styles.actionOverlay, { paddingBottom: Math.max(16, insets.bottom + 8) }]}>
          <Pressable
            style={styles.actionBackdrop}
            accessibilityLabel="Close chat actions"
            onPress={closeActions}
          />
          {action?.confirm ? renderConfirmation(action.chat, action.confirm) : action && (
            <ScrollView
              key="options"
              style={styles.actionSheet}
              bounces={false}
              accessibilityViewIsModal
              onAccessibilityEscape={closeActions}
            >
              <Text style={styles.actionTitle}>{action.chat.name}</Text>
              <View style={styles.actionDivider} />
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.actionItem}
                onPress={() => setAction({ chat: action.chat, confirm: 'clear' })}
              >
                <Ionicons name="trash-bin-outline" size={20} color={LucidColors.onSurface} />
                <Text style={styles.actionText}>Clear chat history</Text>
              </TouchableOpacity>
              <View style={styles.actionDivider} />
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.actionItem}
                onPress={() => setAction({ chat: action.chat, confirm: 'delete' })}
              >
                <Ionicons name="trash-outline" size={20} color={LucidColors.errorText} />
                <Text style={[styles.actionText, styles.actionDestructive]}>Delete chat</Text>
              </TouchableOpacity>
              <View style={styles.actionDivider} />
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.actionCancelItem}
                onPress={closeActions}
              >
                <Text style={styles.actionCancelText}>Cancel</Text>
              </TouchableOpacity>
            </ScrollView>
          )}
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
    borderColor: LucidColors.outlineVariant,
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
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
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
