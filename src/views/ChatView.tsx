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
import LucidColors from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';
import { ChatHeader } from '../components';
import type { ChatMessage } from '../service/Messenger';
import type { GroupChat } from '../service/GroupService';

const HEADER_CONTENT_HEIGHT = 60;
const INPUT_BAR_CONTENT_HEIGHT = 68;
const SENT_BUBBLE_COLOR = '#0078fe';
const RECEIVED_BUBBLE_COLOR = '#dedede';
const BUBBLE_TAIL_PATH = 'M0 0 H2 C2 9 5 14 10 16 C12 16.8 12 18 10 18 H0 Z';

type GroupInfoProps = {
  group: GroupChat;
  selfUserId: string;
  onAcceptInvite: () => Promise<void>;
  onDeclineOrLeave: () => Promise<void>;
  onAddOrInvite: (_username: string) => Promise<void>;
  onRemoveMember: (_uid: string) => Promise<void>;
};

type ChatViewProps = {
  chatPartnerName?: string;
  profilePicture?: ImageSourcePropType;
  onBack: () => void;
  username?: string;
  messages: ChatMessage[];
  loadingMessages: boolean;
  onSend: (_text: string) => void;
  onRename: (_name: string) => Promise<void>;
  groupInfo?: GroupInfoProps;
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
  groupInfo,
}: ChatViewProps) {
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
  const [inviteUsername, setInviteUsername] = useState('');
  const [groupError, setGroupError] = useState('');
  const [groupBusy, setGroupBusy] = useState(false);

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
            const { isSent } = item;
            const isPending = isSent && item.pending;
            const bubbleColor = isSent ? SENT_BUBBLE_COLOR : RECEIVED_BUBBLE_COLOR;
            return (
              <View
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
                {!isSent && !!item.senderName && (
                  <Text style={{ fontSize: 12, fontWeight: '600', color: '#333', marginBottom: 2 }}>
                    {item.senderName}
                  </Text>
                )}
                <Text style={{ fontSize: 16, color: isSent ? '#fff' : '#000' }}>
                  {item.text}{isSent && item.failed ? ' (not sent)' : ''}
                </Text>
              </View>
            );
          }}
          keyExtractor={(item) => item.id}
        />
      

        {/* Placeholder empty-state */}
        {groupInfo?.group.selfInvited && (
          <View style={{ margin: 16, padding: 14, borderRadius: 14, backgroundColor: LucidColors.surfaceContainerHigh }}>
            <Text style={[styles.emptyText, { fontSize: 15 }]}>You were invited to this private group</Text>
            <Text style={[styles.emptySubtext, { marginTop: 4, marginBottom: 10 }]}>
              Accept to publish your encrypted profile key and receive messages.
            </Text>
            {!!groupError && <Text style={styles.renameError}>{groupError}</Text>}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                disabled={groupBusy}
                onPress={async () => {
                  setGroupBusy(true);
                  setGroupError('');
                  try { await groupInfo.onAcceptInvite(); } catch (e) { setGroupError(e instanceof Error ? e.message : String(e)); } finally { setGroupBusy(false); }
                }}
                style={{ flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: LucidColors.primary, alignItems: 'center' }}
              >
                <Text style={{ color: '#fff', fontFamily: LucidFonts.interMedium }}>Accept</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={groupBusy}
                onPress={async () => {
                  setGroupBusy(true);
                  setGroupError('');
                  try { await groupInfo.onDeclineOrLeave(); } catch (e) { setGroupError(e instanceof Error ? e.message : String(e)); } finally { setGroupBusy(false); }
                }}
                style={{ flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: LucidColors.surfaceContainer, alignItems: 'center' }}
              >
                <Text style={{ color: '#ff6b6b', fontFamily: LucidFonts.interMedium }}>Decline</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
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
              {groupInfo && activeModal === 'profile' && (
                <View style={{ width: '100%', marginTop: 12 }}>
                  <Text style={[styles.emptySubtext, { marginBottom: 6 }]}>
                    Members ({groupInfo.group.members.length})
                  </Text>
                  {groupInfo.group.members.map((m) => (
                    <View key={m.uid} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 }}>
                      <Text style={{ color: LucidColors.onSurface, fontFamily: LucidFonts.interRegular, flex: 1 }}>
                        {m.name ?? m.uid.slice(0, 8)} · {m.role}{m.invited ? ' (Invited)' : ''}
                      </Text>
                      {!groupInfo.group.selfInvited && groupInfo.group.selfRole === 'ADMIN' && m.uid !== groupInfo.selfUserId && (
                        <TouchableOpacity
                          disabled={groupBusy}
                          onPress={async () => {
                            setGroupBusy(true);
                            setGroupError('');
                            try { await groupInfo.onRemoveMember(m.uid); } catch (e) { setGroupError(e instanceof Error ? e.message : String(e)); } finally { setGroupBusy(false); }
                          }}
                        >
                          <Text style={{ color: '#ff6b6b', fontSize: 13 }}>Remove</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ))}
                  {!groupInfo.group.selfInvited && groupInfo.group.selfRole === 'ADMIN' && (
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                      <TextInput
                        placeholder="Add/invite username"
                        placeholderTextColor={LucidColors.onSurfaceVariant}
                        autoCapitalize="none"
                        autoCorrect={false}
                        value={inviteUsername}
                        onChangeText={setInviteUsername}
                        style={[styles.renameInput, { flex: 1, marginTop: 0 }]}
                      />
                      <TouchableOpacity
                        disabled={groupBusy || !inviteUsername.trim()}
                        onPress={async () => {
                          setGroupBusy(true);
                          setGroupError('');
                          try {
                            await groupInfo.onAddOrInvite(inviteUsername);
                            setInviteUsername('');
                          } catch (e) {
                            setGroupError(e instanceof Error ? e.message : String(e));
                          } finally {
                            setGroupBusy(false);
                          }
                        }}
                        style={{ paddingHorizontal: 14, justifyContent: 'center', borderRadius: 10, backgroundColor: LucidColors.primary }}
                      >
                        <Text style={{ color: '#fff', fontFamily: LucidFonts.interMedium }}>Add</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  {!!groupError && <Text style={[styles.renameError, { marginTop: 6 }]}>{groupError}</Text>}
                  <TouchableOpacity
                    disabled={groupBusy}
                    onPress={async () => {
                      setGroupBusy(true);
                      setGroupError('');
                      try {
                        setActiveModal(null);
                        await groupInfo.onDeclineOrLeave();
                      } catch (e) {
                        setGroupError(e instanceof Error ? e.message : String(e));
                      } finally {
                        setGroupBusy(false);
                      }
                    }}
                    style={{ marginTop: 12, paddingVertical: 8, alignItems: 'center' }}
                  >
                    <Text style={{ color: '#ff6b6b', fontFamily: LucidFonts.interMedium }}>Leave group</Text>
                  </TouchableOpacity>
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
        tint="dark"
        style={[
          styles.inputBar,
          {
            height: keyboardVisible ? INPUT_BAR_CONTENT_HEIGHT + 8 : INPUT_BAR_HEIGHT,
            paddingBottom: keyboardVisible ? 8 : insets.bottom + 8,
            backgroundColor: 'rgba(37, 34, 63, 0.65)',
          },
        ]}
      >
        <View style={styles.inputBarInner}>
          <TextInput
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
                  ? [LucidColors.primary, LucidColors.primaryDim]
                  : [LucidColors.surfaceContainerHigh, LucidColors.surfaceContainerHigh]
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.sendButton}
            >
              <Ionicons name="send" size={18} color="#fff" />
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </BlurView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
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
  renameError: { color: '#ff8080' },

  bubble: {
    padding: 10,
    borderRadius: 20,
    marginTop: 5,
    maxWidth: '75%',
  },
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
    color: '#ff8080',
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
});
