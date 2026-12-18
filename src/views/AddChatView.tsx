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
import LucidColors from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';

type AddChatViewProps = {
  onClose: () => void;
  onAdd: (userId: string, name: string) => void;
};

export default function AddChatView({ onClose, onAdd }: AddChatViewProps) {
  const insets = useSafeAreaInsets();
  const [userId, setUserId] = useState('');
  const [name, setName] = useState('');
  const valid = /^[0-9a-fA-F-]{36}$/.test(userId.trim());

  const handleCreateNewChat = () => {
    onAdd(userId.trim(), name.trim());
    onClose();
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 16 }]}>
      <View style={styles.header}>
        <Text style={styles.title}>New Chat</Text>
        <TouchableOpacity style={styles.closeButton} onPress={onClose} activeOpacity={0.7}>
          <Ionicons name="close" size={24} color={LucidColors.onSurfaceVariant} />
        </TouchableOpacity>
      </View>

      <View style={styles.searchContainer}>
        <TextInput
          testID="add-chat-user-id"
          style={styles.searchInput}
          placeholder="User ID (UUID of your contact)"
          value={userId}
          onChangeText={setUserId}
          autoCapitalize="none"
          autoCorrect={false}
          placeholderTextColor={LucidColors.onSurfaceVariant}
        />
      </View>
      <View style={styles.searchContainer}>
        <TextInput
          testID="add-chat-name"
          style={styles.searchInput}
          placeholder="Display name (optional)"
          value={name}
          onChangeText={setName}
          placeholderTextColor={LucidColors.onSurfaceVariant}
        />
      </View>
      <TouchableOpacity
        testID="add-chat-submit"
        style={[styles.userItem, { justifyContent: 'center', opacity: valid ? 1 : 0.4 }]}
        onPress={handleCreateNewChat}
        disabled={!valid}
        activeOpacity={0.7}
      >
        <Text style={styles.userName}>Start chat</Text>
      </TouchableOpacity>
    </View>
  );
}
const styles = StyleSheet.create({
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
});
