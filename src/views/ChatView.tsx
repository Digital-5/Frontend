import { useState, useEffect, useMemo, useRef } from 'react';
import {
  FlatList,
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Keyboard,
  ImageSourcePropType,
  Platform,
  Pressable,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { ChatHeader, Icon, IdentityChangedNotice, SafetyNumber } from '../components';
import { PhotoAction } from '../components/PhotoAction';
import { PhotoBubble } from '../components/PhotoBubble';
import { PhotoViewerModal } from '../components/PhotoViewerModal';
import { PhotoAccessError } from './photoPicker';
import type { ChatMessage } from '../service/Messenger';
import { failureHint, formatMessageTime, messageAccessibilityLabel, sendStatus } from './messageMeta';
import { MessageMeta } from '../components/MessageMeta';

const HEADER_CONTENT_HEIGHT = 60;
const INPUT_BAR_CONTENT_HEIGHT = 68;
const BUBBLE_TAIL_PATH = 'M0 0 H2 C2 9 5 14 10 16 C12 16.8 12 18 10 18 H0 Z';

// Android treats `color: 'transparent'` on a nested span as unset and draws it in the parent's color,
// so the spacer must not contain glyphs: figure spaces are as wide as the tabular digits of the time.
const metaSpacer = (time: string) =>
  ` \u00a0${time.replace(/\d/g, '\u2007').replace(/:/g, '\u00a0')}${'\u00a0'.repeat(7)}`;

type ChatViewProps = {
  chatPartnerName?: string;
  profilePicture?: ImageSourcePropType;
  onBack: () => void;
  username?: string;
  messages: ChatMessage[];
  loadingMessages: boolean;
  onSend: (_text: string) => void;
  peer: string;
  onChoosePhoto: () => Promise<void>;
  onLoadPhoto: (_peer: string, _id: string) => Promise<string | null>;
  /** Retries a failed sent message (text or photo). */
  onRetry: (_peer: string, _id: string) => Promise<unknown>;
  onRename: (_name: string) => Promise<void>;
  /** The contact's safety number as last seen in this chat. */
  safetyNumber?: string;
};

export default function ChatView({
  chatPartnerName = 'Chat',
  profilePicture,
  onBack,
  username,
  messages,
  loadingMessages,
  onSend,
  peer,
  onChoosePhoto,
  onLoadPhoto,
  onRetry,
  onRename,
  safetyNumber,
}: ChatViewProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const HEADER_HEIGHT = insets.top + HEADER_CONTENT_HEIGHT;
  const INPUT_BAR_HEIGHT = insets.bottom + INPUT_BAR_CONTENT_HEIGHT;
  const avatar = profilePicture ?? require('../../assets/profile.jpeg');

  const [message, setMessage] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [measuredBarHeight, setMeasuredBarHeight] = useState(0);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const scrolledUpRef = useRef(false);
  const prevCount = useRef(messages.length);
  const reversedMessages = useMemo(() => [...messages].reverse(), [messages]);
  const minBarHeight = keyboardVisible ? INPUT_BAR_CONTENT_HEIGHT : INPUT_BAR_HEIGHT;
  const topClearance = HEADER_HEIGHT + 12;
  const bottomClearance = (measuredBarHeight > 0 ? measuredBarHeight : minBarHeight) + 12;
  const [activeModal, setActiveModal] = useState<'profile' | 'rename' | null>(null);
  const [alias, setAlias] = useState('');
  const [renameError, setRenameError] = useState('');
  const [saving, setSaving] = useState(false);
  const [viewerPhoto, setViewerPhoto] = useState<{ base64: string; label: string; timestamp: number } | null>(null);
  // Locks a retry before the bubble re-renders as pending, so double taps send once.
  const retrying = useRef(new Set<string>());

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (messages.length > prevCount.current) {
      flatListRef.current?.scrollToOffset?.({ offset: 0, animated: true });
    }
    prevCount.current = messages.length;
  }, [messages.length]);

  const saveName = async () => {
    if (!alias.trim() || saving) return;
    setSaving(true);
    setRenameError('');
    try {
      await onRename(alias);
      setActiveModal('profile');
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const closeProfile = () => {
    if (!saving) setActiveModal(activeModal === 'rename' ? 'profile' : null);
  };

  const handleSend = () => {
    const text = message.trim();
    if (!text) return;
    setMessage('');
    onSend(text);
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      // Edge-to-edge Android leaves a stale offset after the keyboard hides, so only avoid while it is shown.
      enabled={Platform.OS === 'ios' || keyboardVisible}
      keyboardVerticalOffset={0}
    >
      <View style={styles.chatBody}>
      {/* Messages area — full height so bubbles glide smoothly under the glass overlays */}
      <View testID="chat-messages-area" style={styles.messagesArea}>
        <FlatList
          style={{ flex: 1 }}
          data={reversedMessages}
          inverted
          ref={flatListRef}
          alwaysBounceVertical
          bounces
          overScrollMode="always"
          decelerationRate="normal"
          contentInsetAdjustmentBehavior="never"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          scrollEventThrottle={16}
          onScroll={(e) => {
            const isScrolledUp = e.nativeEvent.contentOffset.y > 180;
            if (isScrolledUp !== scrolledUpRef.current) {
              scrolledUpRef.current = isScrolledUp;
              setShowScrollToBottom(isScrolledUp);
            }
          }}
          contentContainerStyle={{
            paddingTop: bottomClearance,
            paddingBottom: topClearance,
            flexGrow: 1,
          }}
          renderItem={({ item }) => {
            if (item.kind === 'identity-changed') {
              return <IdentityChangedNotice name={chatPartnerName} fingerprint={item.fingerprint} timestamp={item.timestamp} />;
            }
            if (item.photo) {
              return <PhotoBubble message={item} peer={peer} onLoad={onLoadPhoto} onRetry={onRetry} onOpen={setViewerPhoto} />;
            }
            const { isSent } = item;
            const isPending = isSent && item.pending;
            const status = sendStatus(item);
            const isFailed = status === 'failed';
            const bubbleColor = isFailed ? LucidColors.outline : isSent ? LucidColors.sentBubble : LucidColors.receivedBubble;
            const textColor = isSent ? LucidColors.onAction : LucidColors.onReceivedBubble;
            const time = formatMessageTime(item.timestamp);
            const meta = (
              <MessageMeta timestamp={item.timestamp} status={status} color={textColor}
                style={isSent ? styles.sentMeta : styles.receivedMeta} />
            );
            const retry = () => {
              if (retrying.current.has(item.id)) return;
              retrying.current.add(item.id);
              // A failed retry shows up as a failed bubble again.
              onRetry(peer, item.id).catch(() => undefined).finally(() => retrying.current.delete(item.id));
            };
            return (
              <Pressable
                disabled={!isFailed}
                onPress={retry}
                accessible
                accessibilityRole={isFailed ? 'button' : undefined}
                accessibilityLabel={messageAccessibilityLabel(item)}
                accessibilityHint={isFailed ? 'Double tap to retry sending' : undefined}
                needsOffscreenAlphaCompositing={isPending}
                style={[
                  styles.bubble,
                  isSent ? styles.sentBubble : styles.receivedBubble,
                  { backgroundColor: bubbleColor },
                  isPending && styles.pendingBubble,
                ]}
              >
                <Svg
                  aria-hidden
                  width={12}
                  height={18}
                  viewBox="0 0 12 18"
                  pointerEvents="none"
                  style={[styles.bubbleTail, isSent ? styles.sentTail : styles.receivedTail]}
                >
                  <Path
                    d={BUBBLE_TAIL_PATH}
                    fill={bubbleColor}
                    transform={isSent ? undefined : 'translate(12 0) scale(-1 1)'}
                  />
                </Svg>
                {isSent ? (
                  <>
                    {/* Glyph-free spacer that reserves room on the last line for the time pinned to the corner. */}
                    <Text style={[styles.messageText, { color: textColor }]}>
                      {item.text}{isFailed ? ` ${failureHint(item)}` : ''}
                      <Text style={styles.metaSpacer} accessible={false} importantForAccessibility="no">
                        {metaSpacer(time)}
                      </Text>
                    </Text>
                    {meta}
                  </>
                ) : (
                  // The time sits in its own column left of the text.
                  <View style={styles.receivedContent}>
                    {meta}
                    <Text style={[styles.messageText, { color: textColor }]}>{item.text}</Text>
                  </View>
                )}
              </Pressable>
            );
          }}
          keyExtractor={(item) => item.id}
        />
      

        {/* Loading / empty-state overlay */}
        {(loadingMessages || messages.length === 0) && (
          <View
            pointerEvents="none"
            style={[
              styles.overlayState,
              { top: topClearance, bottom: bottomClearance },
            ]}
          >
            {loadingMessages ? (
              <ActivityIndicator color={LucidColors.primary} />
            ) : (
              <View style={styles.emptyMessages}>
                <Text style={styles.emptyText}>No messages yet</Text>
                <Text style={styles.emptySubtext}>Send a message to start the conversation</Text>
              </View>
            )}
          </View>
        )}

        {showScrollToBottom && (
          <TouchableOpacity
            testID="chat-scroll-to-bottom"
            accessibilityLabel="Scroll to latest messages"
            accessibilityRole="button"
            activeOpacity={0.85}
            onPress={() => flatListRef.current?.scrollToOffset?.({ offset: 0, animated: true })}
            style={[styles.scrollToBottomButton, { bottom: bottomClearance }]}
          >
            <Ionicons name="chevron-down" size={22} color={LucidColors.onSurface} />
          </TouchableOpacity>
        )}
      </View>

      {/* ── Glass Chat Header ──────────────────────────────────────────────── */}
      <ChatHeader
        profilePicture={avatar}
        chatPartnerName={chatPartnerName}
        username={username}
        onBack={onBack}
        onOpenProfile={() => setActiveModal('profile')}
        topInset={insets.top}
      />
      <Modal visible={activeModal !== null} transparent animationType="fade" onRequestClose={closeProfile}>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
            <View style={styles.profileCard} accessibilityViewIsModal>
              <Image source={avatar} style={styles.profileAvatar} accessible={false} />
              {activeModal === 'rename' ? (
                <>
                  <Text style={styles.emptySubtext}>Only you will see this name.</Text>
                  <TextInput
                    keyboardAppearance={mode}
                    accessibilityLabel="Contact name"
                    autoFocus
                    editable={!saving}
                    maxLength={60}
                    value={alias}
                    onChangeText={setAlias}
                    onSubmitEditing={() => void saveName()}
                    style={styles.renameInput}
                  />
                  {!!renameError && <Text accessibilityRole="alert" style={styles.renameError}>{renameError}</Text>}
                </>
              ) : (
                <View style={styles.profileNameRow}>
                  <Text accessibilityRole="header" style={[styles.emptyText, styles.profileName]}>{chatPartnerName}</Text>
                  <TouchableOpacity
                    accessibilityLabel="Edit display name"
                    accessibilityRole="button"
                    onPress={() => {
                      setAlias(chatPartnerName);
                      setRenameError('');
                      setActiveModal('rename');
                    }}
                    style={styles.editName}
                  >
                    <Ionicons name="pencil-outline" size={22} color={LucidColors.onSurfaceVariant} />
                  </TouchableOpacity>
                </View>
              )}
              {!!username && <Text style={styles.emptySubtext}>@{username}</Text>}
              {activeModal === 'profile' && (
                <View style={styles.safetyBlock}>
                  <Text style={styles.safetyLabel}>Safety number</Text>
                  <SafetyNumber value={safetyNumber} />
                  <Text style={styles.safetyHint}>
                    Should match the number in {chatPartnerName}'s own profile.
                  </Text>
                </View>
              )}
              {activeModal === 'rename' ? (
                <View style={styles.renameActions}>
                  <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={closeProfile} style={styles.profileAction}>
                    <Text style={styles.emptySubtext}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" disabled={saving || !alias.trim()} onPress={() => void saveName()} style={styles.profileAction}>
                    <Text style={[styles.modalAction, !alias.trim() && { opacity: 0.5 }]}>{saving ? 'Saving...' : 'Save'}</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity accessibilityRole="button" onPress={closeProfile} style={styles.profileAction}>
                  <Text style={styles.modalAction}>Close</Text>
                </TouchableOpacity>
              )}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Glass Input Bar ───────────────────────────────────────────────── */}
      <BlurView
        intensity={50}
        tint={mode}
        onLayout={(e) => {
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > 0) setMeasuredBarHeight(h);
        }}
        style={[
          styles.inputBar,
          {
            minHeight: minBarHeight,
            paddingBottom: keyboardVisible ? 8 : insets.bottom + 8,
            backgroundColor: LucidColors.glassSurface,
          },
        ]}
      >
        <View style={styles.inputBarInner}>
          <View style={styles.attachButton}>
            <PhotoAction label="Choose a photo" busyColor={LucidColors.primary} onPress={onChoosePhoto} onError={(error) => error instanceof PhotoAccessError
              ? 'Access to the selected photo was denied. Choose a photo you can open.'
              : 'Could not send this photo. Try again or choose another still image.'}>
              <Icon name="image" size={24} color={LucidColors.primary} />
            </PhotoAction>
          </View>
          <TextInput
            keyboardAppearance={mode}
            style={styles.input}
            placeholder="Type a message..."
            placeholderTextColor={LucidColors.onSurfaceVariant}
            value={message}
            onChangeText={setMessage}
            multiline
            maxLength={2000}
          />
          <TouchableOpacity accessibilityLabel="Send message" onPress={handleSend} activeOpacity={0.85} disabled={!message.trim()}>
            <LinearGradient
              colors={
                message.trim()
                  ? [LucidColors.actionGradientStart, LucidColors.primaryDim]
                  : [LucidColors.surfaceContainerHigh, LucidColors.surfaceContainerHigh]
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.sendButton}
            >
              <Ionicons name="send" size={18} color={!message.trim() && mode === 'light' ? LucidColors.onSurfaceVariant : LucidColors.onAction} />
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </BlurView>
      </View>
      <PhotoViewerModal
        visible={viewerPhoto !== null}
        base64={viewerPhoto?.base64 ?? null}
        label={viewerPhoto?.label ?? 'Photo'}
        timestamp={viewerPhoto?.timestamp}
        onClose={() => setViewerPhoto(null)}
      />
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  safetyBlock: { alignSelf: 'stretch', gap: 8, marginTop: 8 },
  safetyLabel: { fontSize: 12, fontFamily: LucidFonts.interSemiBold, color: LucidColors.onSurfaceVariant, textTransform: 'uppercase', letterSpacing: 1.1 },
  safetyHint: { fontSize: 12, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant, textAlign: 'center' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  modalContent: { flexGrow: 1, justifyContent: 'center', padding: 16 },
  modalAction: { color: LucidColors.primary, fontFamily: LucidFonts.interSemiBold },
  profileCard: { width: '100%', maxWidth: 440, alignSelf: 'center', alignItems: 'center', padding: 28, gap: 16, borderRadius: 24, backgroundColor: LucidColors.surfaceContainerLow },
  profileAvatar: { width: 96, height: 96, borderRadius: 48 },
  profileNameRow: { flexDirection: 'row', alignItems: 'center' },
  profileName: { flexShrink: 1, textAlign: 'center', fontSize: 22 },
  editName: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  profileAction: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
  renameInput: { width: '100%', padding: 12, borderRadius: 8, backgroundColor: LucidColors.surfaceContainerHigh, color: LucidColors.onSurface },
  renameActions: { flexDirection: 'row', gap: 8 },
  renameError: { color: LucidColors.errorText },

  bubble: {
    padding: 10,
    borderRadius: 20,
    marginTop: 5,
    maxWidth: '75%',
  },
  receivedContent: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  messageText: { fontSize: 16, lineHeight: 21, flexShrink: 1 },
  // Margins instead of gap: Yoga leaves gaps out of a content-sized bubble's width,
  // which squeezed the text and wrapped it early.
  receivedMeta: { marginRight: 6 },
  // Pinned to the bubble's bottom padding so it lines up with the last text line.
  sentMeta: { position: 'absolute', right: 10, bottom: 10 },
  metaSpacer: { fontSize: 11 },
  sentBubble: {
    alignSelf: 'flex-end',
    marginLeft: '20%',
    marginRight: '5%',
    borderBottomRightRadius: 0,
  },
  receivedBubble: {
    alignSelf: 'flex-start',
    marginLeft: '5%',
    borderBottomLeftRadius: 0,
  },
  pendingBubble: {
    opacity: 0.6,
  },
  bubbleTail: {
    position: 'absolute',
    bottom: 0,
  },
  // Leave two units of overlap so the tail joins the bubble without a seam.
  sentTail: { right: -10 },
  receivedTail: { left: -10 },

  container: {
    flex: 1,
    backgroundColor: LucidColors.surface,
  },
  chatBody: {
    flex: 1,
  },
  messagesArea: {
    flex: 1,
    paddingHorizontal: 16,
  },
  overlayState: {
    position: 'absolute',
    left: 0,
    right: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollToBottomButton: {
    position: 'absolute',
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: LucidColors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(72, 69, 92, 0.2)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 4,
  },
  emptyMessages: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: LucidFonts.manropeBold,
    color: LucidColors.onSurface,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurfaceVariant,
    textAlign: 'center',
  },
  errorText: {
    color: LucidColors.errorText,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  inputBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    justifyContent: 'flex-end',
  },
  inputBarInner: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 10,
  },
  attachButton: {
    minHeight: 44,
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    backgroundColor: LucidColors.surfaceContainerHighest,
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
    maxHeight: 120,
    minHeight: 44,
    borderWidth: 1,
    borderColor: 'rgba(72, 69, 92, 0.15)',
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    shadowColor: LucidColors.primaryDim,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 8,
  },
}));
