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
import { IdentityReview, type IdentityReviewProps } from '../components/IdentityReview';
import { DELIVERY_DENIED_HINT } from '../service/DeliveryDenied';
import { DeliveryGrantControl, type DeliveryGrantProps } from '../components/DeliveryGrantControl';
import { PhotoAction } from '../components/PhotoAction';
import { PhotoBubble } from '../components/PhotoBubble';
import { PhotoAccessError } from './photoPicker';
import type { ChatMessage } from '../service/Messenger';
import { formatMessageTime, messageAccessibilityLabel, sendStatus, textStatusLabel } from './messageMeta';

const HEADER_CONTENT_HEIGHT = 60;
const INPUT_BAR_CONTENT_HEIGHT = 68;
const BUBBLE_TAIL_PATH = 'M0 0 H2 C2 9 5 14 10 16 C12 16.8 12 18 10 18 H0 Z';

// Android treats `color: 'transparent'` on a nested span as unset and draws it in the parent's color,
// so the spacer must not contain glyphs: figure spaces are as wide as the tabular digits of the time.
const metaSpacer = (time: string) =>
  ` \u00a0${time.replace(/\d/g, '\u2007').replace(/:/g, '\u00a0')}${'\u00a0'.repeat(7)}`;

type ChatViewProps = DeliveryGrantProps & {
  chatPartnerName?: string;
  profilePicture?: ImageSourcePropType;
  onBack: () => void;
  username?: string;
  trust: IdentityReviewProps;
  messages: ChatMessage[];
  loadingMessages: boolean;
  onSend: (_text: string) => void;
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
  trust,
  messages,
  loadingMessages,
  onSend,
  peer,
  onReadProtection,
  onRequestDelivery,
  onReadGrant,
  onSetGrant,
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
  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const [activeModal, setActiveModal] = useState<'profile' | 'rename' | null>(null);
  const [alias, setAlias] = useState('');
  const [renameError, setRenameError] = useState('');
  const [saving, setSaving] = useState(false);
  // Locks a retry before the bubble re-renders as pending, so double taps send once.
  const retrying = useRef(new Set<string>());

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

  // The durable chat row, not transient input state, owns a held draft. Keep it visible
  // in the composer after a restart without overwriting anything typed in the meantime.
  const heldDraft = messages.find(m => m.held);
  const canSend = !!message.trim() && !heldDraft && !loadingMessages;
  const handleSend = () => {
    if (!canSend) return;
    const text = message.trim();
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
        <IdentityReview {...trust} />
        <FlatList
          style={{ flex: 1 }}
          data={messages}
          onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
          ref={flatListRef}
          renderItem={({ item }) => {
            if (item.kind === 'identity-changed') {
              return <IdentityChangedNotice name={chatPartnerName} fingerprint={item.fingerprint} timestamp={item.timestamp} />;
            }
            if (item.photo) {
              return <PhotoBubble id={item.id} peer={peer} state={item.photo.state} isSent={item.isSent}
                onLoad={onLoadPhoto} onRetry={onRetry} />;
            }
            const { isSent } = item;
            const isPending = isSent && item.pending;
            const status = sendStatus(item);
            const isFailed = status === 'failed';
            const canRetry = isFailed || !!item.retryExact;
            const bubbleColor = isFailed ? LucidColors.outline : isSent ? LucidColors.sentBubble : LucidColors.receivedBubble;
            const textColor = isSent ? LucidColors.onAction : LucidColors.onReceivedBubble;
            const time = formatMessageTime(item.timestamp);
            const meta = (
              <View style={[styles.meta, isSent ? styles.sentMeta : styles.receivedMeta]}>
                <Text style={[styles.time, { color: textColor }]}>{time}</Text>
                {isFailed || item.textOutcome ? (
                  <View style={styles.failedIcon}>
                    <Ionicons name="alert-circle" size={14} color={LucidColors.error} />
                  </View>
                ) : status === 'sending' ? (
                  <Ionicons
                    name="time-outline"
                    size={14}
                    color={textColor}
                    style={styles.statusIcon}
                  />
                ) : null}
              </View>
            );
            const retry = () => {
              if (retrying.current.has(item.id)) return;
              retrying.current.add(item.id);
              // A failed retry shows up as a failed bubble again.
              onRetry(peer, item.id).catch(() => undefined).finally(() => retrying.current.delete(item.id));
            };
            return (
              <Pressable
                disabled={!canRetry}
                onPress={retry}
                accessible
                accessibilityRole={canRetry ? 'button' : undefined}
                accessibilityLabel={messageAccessibilityLabel(item)}
                accessibilityHint={canRetry ? item.failureReason === 'deliveryDenied' ? DELIVERY_DENIED_HINT : 'Double tap to retry sending' : undefined}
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
                      {item.text}{isFailed ? ' (not sent – tap to retry)' : ''}
                      {status && status !== 'failed' && status !== 'sending' && (
                        <Text style={styles.statusCaption}>{`\n${textStatusLabel(item)}${item.retryExact ? ' — tap to retry' : ''}`}</Text>
                      )}
                      {isFailed && item.failureReason === 'deliveryDenied' ? `\n${DELIVERY_DENIED_HINT}` : ''}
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
      

        {/* Placeholder empty-state */}
        {loadingMessages && <ActivityIndicator color={LucidColors.primary} />}
        {!loadingMessages && messages.length === 0 && (
          <View style={styles.emptyMessages}>
            <Text style={styles.emptyText}>No messages yet</Text>
            <Text style={styles.emptySubtext}>Tap the contact’s name to manage who can send to you.</Text>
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
              {activeModal === 'profile' && (
                <DeliveryGrantControl key={peer} peer={peer} onReadGrant={onReadGrant} onSetGrant={onSetGrant}
                  onReadProtection={onReadProtection} onRequestDelivery={onRequestDelivery} />
              )}
              {!!username && <Text style={styles.emptySubtext}>@{username}</Text>}
              {activeModal === 'profile' && (
                <View style={styles.safetyBlock}>
                  <Text style={styles.safetyLabel}>Safety number</Text>
                  {trust.isRequired && !safetyNumber ? (
                    <Text style={styles.safetyHint}>The current safety number is unavailable. Use Compare security codes to check again.</Text>
                  ) : <SafetyNumber value={safetyNumber} />}
                  {!!safetyNumber && <Text style={styles.safetyHint}>
                    Should match the number in {chatPartnerName}'s own profile.
                  </Text>}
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
          <PhotoAction label="Choose a photo" busyColor={LucidColors.primary} onPress={onChoosePhoto} onError={(error) => error instanceof PhotoAccessError
            ? 'Access to the selected photo was denied. Choose a photo you can open.'
            : 'Could not send this photo. Try again or choose another still image.'}>
            <Icon name="image" size={24} color={LucidColors.primary} />
          </PhotoAction>
          <TextInput
            keyboardAppearance={mode}
            style={styles.input}
            placeholder="Type a message..."
            placeholderTextColor={LucidColors.onSurfaceVariant}
            value={heldDraft?.text ?? message}
            editable={!heldDraft}
            onChangeText={setMessage}
            multiline
            maxLength={2000}
          />
          <TouchableOpacity accessibilityLabel="Send message" onPress={handleSend} activeOpacity={0.85} disabled={!canSend}>
            <LinearGradient
              colors={
                canSend
                  ? [LucidColors.actionGradientStart, LucidColors.primaryDim]
                  : [LucidColors.surfaceContainerHigh, LucidColors.surfaceContainerHigh]
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.sendButton}
            >
              <Ionicons name="send" size={18} color={!canSend && mode === 'light' ? LucidColors.onSurfaceVariant : LucidColors.onAction} />
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </BlurView>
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
  meta: {
    height: 21,
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  receivedMeta: { marginRight: 6 },
  // Pinned to the bubble's bottom padding so it lines up with the last text line.
  sentMeta: { position: 'absolute', right: 10, bottom: 10 },
  statusCaption: { fontSize: 11 },
  metaSpacer: { fontSize: 11 },
  time: { fontSize: 11, opacity: 0.7, fontVariant: ['tabular-nums'] },
  statusIcon: { marginLeft: 3, opacity: 0.7 },
  failedIcon: { marginLeft: 3, borderRadius: 7, backgroundColor: LucidColors.onAction },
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