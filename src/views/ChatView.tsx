import { useState, useEffect, useRef } from 'react';
import {
  FlatList,
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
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
import LucidColors from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';
import { ChatHeader } from '../components';
import type { ChatMessage } from '../service/Messenger';

const HEADER_CONTENT_HEIGHT = 60;
const INPUT_BAR_CONTENT_HEIGHT = 68;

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
  const insets = useSafeAreaInsets();
  const HEADER_HEIGHT = insets.top + HEADER_CONTENT_HEIGHT;
  const INPUT_BAR_HEIGHT = insets.bottom + INPUT_BAR_CONTENT_HEIGHT;

  const [message, setMessage] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const [renaming, setRenaming] = useState(false);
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
      setRenaming(false);
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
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
            if (item.isSent) {
              return (
                <View
                  style={{
                    backgroundColor: '#0078fe',
                    padding: 10,
                    marginLeft: '20%',
                    borderRadius: 20,
                    marginTop: 5,
                    marginRight: '5%',
                    maxWidth: '75%',
                    alignSelf: 'flex-end',
                    opacity: item.pending ? 0.6 : 1,
                  }}
                >
                  <Text style={{ fontSize: 16, color: '#fff' }}>{item.text}{item.failed ? ' (not sent)' : ''}</Text>
                  <View style={styles.rightArrow} />
                  <View style={styles.rightArrowOverlap} />
                </View>
              );
            } else {
              return (
                <View
                  style={{
                    backgroundColor: '#dedede',
                    padding: 10,
                    borderRadius: 20,
                    marginTop: 5,
                    marginLeft: '5%',
                    maxWidth: '75%',
                    alignSelf: 'flex-start',
                  }}
                >
                  <Text style={{ fontSize: 16, color: '#000' }}>{item.text}</Text>
                  <View style={styles.leftArrow} />
                  <View style={styles.leftArrowOverlap} />
                </View>
              );
            }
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
        profilePicture={profilePicture ?? require('../../assets/profile.jpeg')}
        chatPartnerName={chatPartnerName}
        username={username}
        onBack={onBack}
        onRename={() => {
          setAlias(chatPartnerName);
          setRenameError('');
          setRenaming(true);
        }}
        topInset={insets.top}
      />
      <Modal visible={renaming} transparent animationType="fade" onRequestClose={() => !saving && setRenaming(false)}>
        <KeyboardAvoidingView style={styles.renameOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.renameCard}>
            <Text style={styles.emptyText}>Rename contact</Text>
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
            {!!renameError && <Text style={styles.renameError}>{renameError}</Text>}
            <View style={styles.renameActions}>
              <TouchableOpacity disabled={saving} onPress={() => setRenaming(false)}>
                <Text style={styles.emptySubtext}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity disabled={saving || !alias.trim()} onPress={() => void saveName()}>
                <Text style={[styles.renameSave, !alias.trim() && { opacity: 0.5 }]}>{saving ? 'Saving...' : 'Save'}</Text>
              </TouchableOpacity>
            </View>
          </View>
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
  renameOverlay: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  renameCard: { padding: 20, gap: 12, borderRadius: 16, backgroundColor: LucidColors.surfaceContainerLow },
  renameInput: { padding: 12, borderRadius: 8, backgroundColor: LucidColors.surfaceContainerHigh, color: LucidColors.onSurface },
  renameActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 24, paddingTop: 8 },
  renameSave: { color: LucidColors.primary, fontFamily: LucidFonts.interSemiBold },
  renameError: { color: '#ff8080' },

  rightArrow: {
  position: "absolute",
  backgroundColor: "#0078fe",
  //backgroundColor:"red",
  width: 20,
  height: 25,
  bottom: 0,
  borderBottomLeftRadius: 25,
  right: -10
},

rightArrowOverlap: {
  position: "absolute",
  backgroundColor: LucidColors.surface,
  //backgroundColor:"green",
  width: 20,
  height: 35,
  bottom: -6,
  borderBottomLeftRadius: 18,
  right: -20

},

/*Arrow head for recevied messages*/
leftArrow: {
    position: "absolute",
    backgroundColor: "#dedede",
    //backgroundColor:"red",
    width: 20,
    height: 25,
    bottom: 0,
    borderBottomRightRadius: 25,
    left: -10
},

leftArrowOverlap: {
    position: "absolute",
    backgroundColor: LucidColors.surface,
    //backgroundColor:"green",
    width: 20,
    height: 35,
    bottom: -6,
    borderBottomRightRadius: 18,
    left: -20

},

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
