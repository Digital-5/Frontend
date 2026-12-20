import { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';

type AddChatViewProps = {
  onClose: () => void;
  onAdd: (_username: string) => Promise<void>;
};

export default function AddChatView({ onClose, onAdd }: AddChatViewProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const normalized = username.trim().toLowerCase();
  const valid = /^[a-z0-9]{4,30}$/.test(normalized);

  const handleCreateNewChat = async () => {
    if (!valid || busy) return;
    setError('');
    setBusy(true);
    try {
      await onAdd(normalized);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 16 }]}>
      <View style={styles.header}>
        <Text style={styles.title}>New Chat</Text>
        <TouchableOpacity accessibilityLabel="Close" style={styles.closeButton} onPress={onClose} activeOpacity={0.7} disabled={busy}>
          <Ionicons name="close" size={24} color={LucidColors.onSurfaceVariant} />
        </TouchableOpacity>
      </View>

      <View style={styles.searchContainer}>
        <TextInput
          keyboardAppearance={mode}
          testID="add-chat-username"
          style={styles.searchInput}
          placeholder="Username"
          value={username}
          onChangeText={(value) => {
            setUsername(value);
            setError('');
          }}
          editable={!busy}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => void handleCreateNewChat()}
          placeholderTextColor={LucidColors.onSurfaceVariant}
        />
      </View>
      {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
      <TouchableOpacity
        testID="add-chat-submit"
        style={[styles.userItem, { justifyContent: 'center', opacity: valid && !busy ? 1 : 0.4 }]}
        onPress={() => void handleCreateNewChat()}
        disabled={!valid || busy}
        activeOpacity={0.7}
      >
        <Text style={styles.userName}>{busy ? 'Finding username...' : 'Start chat'}</Text>
      </TouchableOpacity>
    </View>
  );
}
const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: LucidColors.surfaceContainerLow,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingBottom: 20,
  },
  title: {
    fontSize: 28,
    fontFamily: LucidFonts.manropeBold,
    color: LucidColors.onSurface,
    letterSpacing: -0.5,
  },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: LucidColors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: LucidColors.surfaceContainerLowest,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: 'rgba(72, 69, 92, 0.15)',
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginHorizontal: 20,
    marginBottom: 16,
  },
  searchIcon: {
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  userItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 12,
    gap: 14,
    borderRadius: 16,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  userName: {
    fontSize: 16,
    fontFamily: LucidFonts.manropeSemiBold,
    color: LucidColors.onSurface,
  },
  error: { marginHorizontal: 24, marginBottom: 12, color: LucidColors.errorText },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 40,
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
}));
