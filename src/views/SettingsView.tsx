import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import LucidColors from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';
import { DEFAULT_API_URL, getApiUrl, setApiUrl } from '../service/config';
import type { Account } from '../service/Messenger';

type Props = {
  account: Account | null;
  lastError: string;
  onClearError: () => void;
  onBack: () => void;
  notifications?: { enabled: boolean; error: string; onEnable: () => Promise<void> };
};

export default function SettingsView({ account, lastError, onClearError, onBack, notifications }: Props) {
  const insets = useSafeAreaInsets();
  const [url, setUrl] = useState(getApiUrl());
  const [saved, setSaved] = useState(false);
  const [enabling, setEnabling] = useState(false);

  const save = async (value: string) => {
    try {
      const applied = await setApiUrl(value);
      setUrl(applied);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      Alert.alert('Invalid URL', e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn} activeOpacity={0.7}>
          <Ionicons name="arrow-back" size={24} color={LucidColors.onSurface} />
        </TouchableOpacity>
        <Text style={styles.title}>Settings</Text>
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        {account && (
          <>
            <Text style={styles.sectionLabel}>Account</Text>
            <View style={styles.card}>
              <Text style={styles.rowLabel}>Username</Text>
              <Text selectable style={styles.rowValue}>{account.username}</Text>
            </View>
          </>
        )}

        {notifications && (
          <>
            <Text style={styles.sectionLabel}>Notifications</Text>
            <View style={styles.card}>
              <Text style={styles.rowValueSmall}>Alerts never show the sender or message text.</Text>
              {notifications.enabled && !notifications.error ? (
                <Text style={[styles.rowLabel, styles.rowGap]}>Enabled on this device</Text>
              ) : (
                <TouchableOpacity
                  style={[styles.secondaryBtn, styles.rowGap]}
                  disabled={enabling}
                  onPress={async () => {
                    setEnabling(true);
                    try {
                      await notifications.onEnable();
                    } finally {
                      setEnabling(false);
                    }
                  }}
                >
                  <Text style={styles.secondaryText}>{enabling ? 'Enabling...' : 'Enable notifications'}</Text>
                </TouchableOpacity>
              )}
              {!!notifications.error && <Text style={[styles.rowValueSmall, styles.error]}>{notifications.error}</Text>}
            </View>
          </>
        )}

        <Text style={styles.sectionLabel}>Server</Text>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Backend base URL</Text>
          <TextInput
            style={styles.input}
            value={url}
            onChangeText={setUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder={DEFAULT_API_URL}
            placeholderTextColor={LucidColors.onSurfaceVariant}
          />
          <View style={styles.buttonRow}>
            <TouchableOpacity style={styles.primaryBtn} onPress={() => void save(url)} activeOpacity={0.85}>
              <Text style={styles.primaryText}>{saved ? 'Saved ✓' : 'Save'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => void save('')} activeOpacity={0.85}>
              <Text style={styles.secondaryText}>Reset</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.hint}>Default: {DEFAULT_API_URL}</Text>
        </View>

        <Text style={styles.sectionLabel}>Diagnostics</Text>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Last error</Text>
          <Text style={[styles.rowValueSmall, !!lastError && styles.error]}>{lastError || 'None'}</Text>
          {!!lastError && (
            <TouchableOpacity onPress={onClearError} style={styles.rowGap}>
              <Text style={styles.link}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: LucidColors.surface },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 24, fontFamily: LucidFonts.manropeSemiBold, color: LucidColors.onSurface },
  content: { paddingHorizontal: 20, gap: 8 },
  sectionLabel: {
    fontSize: 12,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 1.1,
    marginTop: 16,
    marginBottom: 4,
    paddingHorizontal: 4,
  },
  card: { backgroundColor: LucidColors.surfaceContainerLow, borderRadius: 16, padding: 16 },
  rowLabel: { fontSize: 12, fontFamily: LucidFonts.interMedium, color: LucidColors.onSurfaceVariant },
  rowGap: { marginTop: 12 },
  rowValue: { fontSize: 16, fontFamily: LucidFonts.interSemiBold, color: LucidColors.onSurface, marginTop: 2 },
  rowValueSmall: { fontSize: 13, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface, marginTop: 2 },
  error: { color: '#ff8080' },
  input: {
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 8,
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
  },
  buttonRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  primaryBtn: {
    flex: 1,
    backgroundColor: LucidColors.primaryDim,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryText: { color: '#fff', fontFamily: LucidFonts.interSemiBold, fontSize: 14 },
  secondaryBtn: {
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
    backgroundColor: LucidColors.surfaceContainerHigh,
  },
  secondaryText: { color: LucidColors.onSurface, fontFamily: LucidFonts.interSemiBold, fontSize: 14 },
  hint: { fontSize: 11, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant, marginTop: 10 },
  link: { color: LucidColors.primary, fontFamily: LucidFonts.interMedium, fontSize: 13 },
});
