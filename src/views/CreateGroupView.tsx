import { useEffect, useState } from 'react';
import {
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import LucidColors from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';
import type { Contact } from '../service/Messenger';
import { getKnownPeerProfileKeys } from '../service/GroupService';

type CreateGroupViewProps = {
  contacts: Contact[];
  onClose: () => void;
  onCreate: (_name: string, _memberIds: string[]) => Promise<void>;
};

export default function CreateGroupView({ contacts, onClose, onCreate }: CreateGroupViewProps) {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [knownKeys, setKnownKeys] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getKnownPeerProfileKeys().then(setKnownKeys).catch(() => undefined);
  }, []);

  const toggle = (uid: string) => {
    setSelected((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  };

  const valid = name.trim().length > 0 && name.trim().length <= 60;

  const submit = async () => {
    if (!valid || busy) return;
    setError('');
    setBusy(true);
    try {
      await onCreate(name.trim(), selected);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 16 }]}>
      <View style={styles.header}>
        <Text style={styles.title}>New Private Group</Text>
        <TouchableOpacity accessibilityLabel="Close" style={styles.closeButton} onPress={onClose} disabled={busy}>
          <Ionicons name="close" size={24} color={LucidColors.onSurfaceVariant} />
        </TouchableOpacity>
      </View>

      <View style={styles.inputBox}>
        <TextInput
          style={styles.input}
          placeholder="Group name (stored locally)"
          placeholderTextColor={LucidColors.onSurfaceVariant}
          value={name}
          maxLength={60}
          onChangeText={(v) => {
            setName(v);
            setError('');
          }}
          editable={!busy}
        />
      </View>

      <Text style={styles.sectionLabel}>Select Members (optional)</Text>
      <FlatList
        data={contacts}
        keyExtractor={(item) => item.userId}
        style={styles.list}
        ListEmptyComponent={<Text style={styles.empty}>No contacts yet. You can invite members later.</Text>}
        renderItem={({ item }) => {
          const isPicked = selected.includes(item.userId);
          const direct = Boolean(knownKeys[item.userId]);
          return (
            <TouchableOpacity
              style={[styles.contactRow, isPicked && styles.contactRowSelected]}
              onPress={() => toggle(item.userId)}
              disabled={busy}
            >
              <View style={styles.contactInfo}>
                <Text style={styles.contactName}>{item.name}</Text>
                {!!item.username && <Text style={styles.contactSub}>@{item.username}</Text>}
              </View>
              <View style={styles.rowRight}>
                <Text style={styles.modeBadge}>{direct ? 'Direct add' : 'Invite'}</Text>
                <Ionicons
                  name={isPicked ? 'checkbox' : 'square-outline'}
                  size={22}
                  color={isPicked ? LucidColors.primary : LucidColors.onSurfaceVariant}
                />
              </View>
            </TouchableOpacity>
          );
        }}
      />

      {!!error && <Text style={styles.error}>{error}</Text>}

      <TouchableOpacity
        style={[styles.createBtn, { opacity: valid && !busy ? 1 : 0.4, marginBottom: insets.bottom + 16 }]}
        onPress={() => void submit()}
        disabled={!valid || busy}
      >
        <Text style={styles.createBtnText}>{busy ? 'Creating group...' : 'Create private group'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: LucidColors.surfaceContainerLow },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 24, paddingBottom: 16,
  },
  title: { fontSize: 24, fontFamily: LucidFonts.manropeBold, color: LucidColors.onSurface },
  closeButton: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: LucidColors.surfaceContainerHigh,
    alignItems: 'center', justifyContent: 'center',
  },
  inputBox: {
    backgroundColor: LucidColors.surfaceContainerLowest, borderRadius: 9999,
    borderWidth: 1, borderColor: 'rgba(72, 69, 92, 0.15)',
    paddingHorizontal: 16, paddingVertical: 12, marginHorizontal: 20, marginBottom: 16,
  },
  input: { fontSize: 15, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface },
  sectionLabel: {
    paddingHorizontal: 24, marginBottom: 8, fontSize: 13,
    fontFamily: LucidFonts.interMedium, color: LucidColors.onSurfaceVariant,
  },
  list: { flex: 1, paddingHorizontal: 20 },
  empty: { padding: 16, textAlign: 'center', color: LucidColors.onSurfaceVariant, fontFamily: LucidFonts.interRegular },
  contactRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 14, borderRadius: 14, marginBottom: 8, backgroundColor: LucidColors.surfaceContainer,
  },
  contactRowSelected: { borderWidth: 1, borderColor: LucidColors.primary },
  contactInfo: { flex: 1, marginRight: 12 },
  contactName: { fontSize: 15, fontFamily: LucidFonts.interMedium, color: LucidColors.onSurface },
  contactSub: { fontSize: 12, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  modeBadge: {
    fontSize: 11, fontFamily: LucidFonts.interMedium, color: LucidColors.primary,
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: 'rgba(138, 118, 255, 0.14)',
  },
  error: { color: '#ff6b6b', paddingHorizontal: 24, marginBottom: 10, fontFamily: LucidFonts.interRegular },
  createBtn: {
    marginHorizontal: 20, paddingVertical: 14, borderRadius: 14,
    backgroundColor: LucidColors.primary, alignItems: 'center',
  },
  createBtnText: { color: '#fff', fontSize: 16, fontFamily: LucidFonts.interMedium },
});
