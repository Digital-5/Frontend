import { useState, useEffect, useRef } from 'react';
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
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { ChatHeader, IdentityChangedNotice } from '../components';
import type { ChatMessage } from '../service/Messenger';
import { formatMessageTime, messageAccessibilityLabel, sendStatus } from './messageMeta';

const HEADER_CONTENT_HEIGHT = 60;
const INPUT_BAR_CONTENT_HEIGHT = 68;
const SENT_BUBBLE_COLOR = '#0078fe';
const BUBBLE_TAIL_PATH = 'M0 0 H2 C2 9 5 14 10 16 C12 16.8 12 18 10 18 H0 Z';

type ChatViewProps = {
  chatPartnerName?: string;
  profilePicture?: ImageSourcePropType;
  onBack: () => void;
  username?: string;
  messages: ChatMessage[];
  loadingMessages: boolean;
  onSend: (_text: string) => void;
  onRename: (_name: string) => Promise<void>;
};

export default function ChatView({
  chatPartnerName = 'Chat',
  profilePicture,
  onBack,
  username,
  messages,
  loadingMessages,
  onSend,
  onRename,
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
  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const [activeModal, setActiveModal] = useState<'profile' | 'rename' | null>(null);
  const [alias, setAlias] = useState('');
  const [renameError, setRenameError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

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
      keyboardVerticalOffset={0}
    >
      {/* Messages area — padded so content isn't hidden under overlays */}
      <View
        style={[
          styles.messagesArea,
          {
            paddingTop: HEADER_HEIGHT,
            paddingBottom: keyboardVisible ? INPUT_BAR_CONTENT_HEIGHT + 8 : INPUT_BAR_HEIGHT,
          },
        ]} 
      >
        <FlatList
          style={{ flex: 1 }}
          data={messages}
          onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
          ref={flatListRef}
          renderItem={({ item }) => {
            if (item.kind === 'identity-changed') {
              return <IdentityChangedNotice name={chatPartnerName} fingerprint={item.fingerprint} timestamp={item.timestamp} />;
            }
            const { isSent } = item;
            const isPending = isSent && item.pending;
            const bubbleColor = isSent ? SENT_BUBBLE_COLOR : LucidColors.receivedBubble;
            const textColor = isSent ? LucidColors.onAction : LucidColors.onReceivedBubble;
            const status = sendStatus(item);
            return (
              <View
                accessible
                accessibilityLabel={messageAccessibilityLabel(item)}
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
                {/* Text and time share a line when they fit; otherwise the time wraps below. */}
                <View style={isSent ? styles.sentContent : styles.receivedContent}>
                  <Text style={[styles.messageText, { color: textColor }, !isSent && styles.receivedText]}>
                    {item.text}{isSent && item.failed ? ' (not sent)' : ''}
                  </Text>
                  <View style={[styles.meta, !isSent && styles.receivedMeta]}>
                    <Text style={[styles.time, { color: textColor }]}>{formatMessageTime(item.timestamp)}</Text>
                    {status === 'failed' ? (
                      <View style={styles.failedIcon}>
                        <Ionicons name="alert-circle" size={14} color={LucidColors.error} />
                      </View>
                    ) : status ? (
                      <Ionicons
                        name={status === 'sending' ? 'time-outline' : 'checkmark'}
                        size={14}
                        color={textColor}
                        style={styles.statusIcon}
                      />
                    ) : null}
                  </View>
                </View>
              </View>
            );
          }}
          keyExtractor={(item) => item.id}
        />
      

        {/* Placeholder empty-state */}
        {loadingMessages && <ActivityIndicator color={LucidColors.primary} />}
        {!loadingMessages && messages.length === 0 && (
          <View style={styles.emptyMessages}>
            <Text style={styles.emptyText}>No messages yet</Text>
            <Text style={styles.emptySubtext}>Send a message to start the conversation</Text>
          </View>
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
        style={[
          styles.inputBar,
          {
            height: keyboardVisible ? INPUT_BAR_CONTENT_HEIGHT + 8 : INPUT_BAR_HEIGHT,
            paddingBottom: keyboardVisible ? 8 : insets.bottom + 8,
            backgroundColor: LucidColors.glassSurface,
          },
        ]}
      >
        <View style={styles.inputBarInner}>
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
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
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
  sentContent: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'flex-end',
    columnGap: 6,
  },
  // Mirrored: text on the right with the time directly to its left.
  receivedContent: {
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
    columnGap: 6,
  },
  messageText: { fontSize: 16, flexShrink: 1 },
  receivedText: { textAlign: 'right' },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  // Bubbles size to their content, so this only moves the time to the bottom-left
  // when it wraps below a long received message; short ones stay packed.
  receivedMeta: { marginRight: 'auto' },
  time: { fontSize: 11, opacity: 0.7 },
  statusIcon: { opacity: 0.7 },
  failedIcon: { borderRadius: 7, backgroundColor: LucidColors.onAction },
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
  messagesArea: {
    flex: 1,
    paddingHorizontal: 16,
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
  input: {
    flex: 1,
    backgroundColor: LucidColors.surfaceContainerHighest,
    borderRadius: 9999,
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
