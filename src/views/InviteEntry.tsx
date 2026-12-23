import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  AccessibilityInfo, Image, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet,
  Text, TextInput, TouchableOpacity, useWindowDimensions, View, type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ActionButton from '../components/ActionButton';
import Icon from '../components/Icon';
import { palettes } from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';
import { useReducedMotion } from '../theme/reducedMotion';
import { themedStyles, useTheme } from '../theme/useTheme';

type Action = 'paste' | 'submit' | 'refresh';

export function useInviteAction() {
  const [current, setCurrent] = useState<Action>();
  // Block a second tap even before the disabled controls re-render.
  const running = useRef(false);

  const navigate = (onNavigate: () => void) => {
    if (!running.current) onNavigate();
  };

  const run = async (action: Action, work: () => void | Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setCurrent(action);
    try {
      await work();
    } finally {
      running.current = false;
      setCurrent(undefined);
    }
  };

  return { current, isBusy: current !== undefined, running, run, navigate };
}

type InviteScreenProps = {
  title: string;
  eyebrow?: string;
  error?: string;
  action: ReturnType<typeof useInviteAction>;
  onOpenSettings?: () => void;
  settingsTestID?: string;
  children: ReactNode;
};

function ReducedMotionSync({ valueRef }: { valueRef: RefObject<boolean> }) {
  const reducedMotion = useReducedMotion();
  valueRef.current = reducedMotion;
  useEffect(() => {
    valueRef.current = reducedMotion;
  }, [reducedMotion, valueRef]);
  return null;
}

export function InviteScreen({
  title, eyebrow, error, action, onOpenSettings, settingsTestID, children,
}: InviteScreenProps) {
  const colors = palettes[useTheme()];
  const styles = useInviteStyles();
  const insets = useSafeAreaInsets();
  const { fontScale = 1 } = useWindowDimensions();
  const scrollRef = useRef<ScrollView>(null);
  const reducedMotionRef = useRef(false);
  const previousError = useRef<string | undefined>(undefined);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    if (error && error !== previousError.current) {
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotionRef.current });
    }
    previousError.current = error;
  }, [error]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      // Edge-to-edge Android leaves a stale offset after the keyboard hides.
      enabled={Platform.OS === 'ios' || keyboardVisible}
    >
      {!!AccessibilityInfo && <ReducedMotionSync valueRef={reducedMotionRef} />}
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 }]}
      >
        {onOpenSettings && (
          <TouchableOpacity
            testID={settingsTestID}
            accessible
            accessibilityRole="button"
            accessibilityLabel="Settings"
            accessibilityState={{ disabled: action.isBusy }}
            style={[styles.settingsButton, { top: insets.top + 8 }]}
            onPress={() => action.navigate(onOpenSettings)}
            disabled={action.isBusy}
            activeOpacity={0.7}
          >
            <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Icon name="settings" size={24} color={colors.onSurfaceVariant} />
            </View>
          </TouchableOpacity>
        )}
        <View style={styles.content}>
          <Image
            source={require('../../assets/D5_icon.png')}
            accessible
            accessibilityRole="image"
            accessibilityLabel="D5"
            style={styles.logo}
            resizeMode="cover"
          />
          <View>
            {eyebrow && <Text style={styles.eyebrow}>{eyebrow}</Text>}
            <Text
              accessibilityRole="header"
              maxFontSizeMultiplier={1.4}
              style={[styles.title, fontScale > 1.3 && styles.compactTitle]}
            >
              {title}
            </Text>
            <View accessibilityLiveRegion="polite">
              {!!error && (
                <Text accessibilityRole="alert" style={[styles.body, styles.errorText, styles.serverError]}>
                  {error}
                </Text>
              )}
            </View>
          </View>
          {children}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

type EntryFieldProps = Pick<
  TextInputProps,
  'value' | 'onChangeText' | 'editable' | 'onSubmitEditing' | 'returnKeyType' | 'submitBehavior'
> & {
  inputRef: RefObject<TextInput | null>;
  label: string;
  notice?: string;
  hint: string;
  isInvalid: boolean;
  onPaste?: () => void;
  isPasting?: boolean;
  hasPasted?: boolean;
};

function EntryField({
  inputRef, label, notice, hint, isInvalid, onPaste, isPasting, hasPasted, ...input
}: EntryFieldProps) {
  const id = useId();
  const mode = useTheme();
  const styles = useInviteStyles();
  const { width, fontScale = 1 } = useWindowDimensions();
  const isCompact = !!onPaste && width < 224 * fontScale;
  const [isFocused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text nativeID={`${id}-label`} style={styles.label}>{label}</Text>
      {notice && <Text nativeID={`${id}-notice`} style={[styles.body, styles.notice]}>{notice}</Text>}
      <View style={[styles.controls, isFocused && styles.focused, isInvalid && styles.invalid]}>
        <TextInput
          {...input}
          ref={inputRef}
          accessibilityLabel={label}
          accessibilityHint={notice ? `${notice} ${hint}` : hint}
          aria-labelledby={`${id}-label`}
          aria-describedby={notice ? `${id}-notice ${id}-hint` : `${id}-hint`}
          aria-invalid={isInvalid}
          keyboardAppearance={mode}
          returnKeyType={input.returnKeyType ?? 'done'}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          importantForAutofill="no"
          placeholder={label}
          placeholderTextColor={palettes[mode].onSurfaceVariant}
          style={[styles.input, isCompact && styles.compactInput]}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        {onPaste && (
          <>
            <View aria-hidden style={styles.divider} />
            <ActionButton
              label="Paste"
              icon={isCompact ? undefined : 'paste'}
              variant="inline"
              accessibilityHint="Paste the invite code from your clipboard"
              busy={isPasting}
              disabled={!input.editable}
              onPress={onPaste}
            />
          </>
        )}
      </View>
      <Text nativeID={`${id}-hint`} accessibilityLiveRegion="polite"
        style={[styles.body, isInvalid && styles.errorText, hasPasted && styles.successText]}>
        {hint}
      </Text>
    </View>
  );
}

export type SignupCredentials = { username: string; inviteCode: string };

type InviteFormProps = { action: ReturnType<typeof useInviteAction>; onRequestEdit?: () => void; onUnmount?: () => void } & (
  | { isSignup: true; onSubmit?: (_credentials: SignupCredentials) => void | Promise<void> }
  | { isSignup: false; onSubmit: (_inviteCode: string) => Promise<void> }
);

const codeHints = {
  idle: 'Enter the code you received.',
  pasted: 'Code pasted.',
  failed: 'Could not paste. Type the code or paste it directly into the field.',
  invalid: 'This invite code is invalid or expired.',
};

export function InviteForm(props: InviteFormProps) {
  const { action, isSignup, onRequestEdit, onUnmount } = props;
  const onUnmountRef = useRef(onUnmount);
  onUnmountRef.current = onUnmount;
  useEffect(() => () => onUnmountRef.current?.(), []);
  const isWebPreview = Platform.OS === 'web';
  const usernameInput = useRef<TextInput>(null);
  const codeInput = useRef<TextInput>(null);
  // Native edits and a submit can arrive before React renders the new values.
  const draft = useRef({ username: '', code: '' });
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [isUsernameInvalid, setUsernameInvalid] = useState(false);
  const [codeStatus, setCodeStatus] = useState<keyof typeof codeHints>('idle');

  const updateCode = (value: string, status: 'idle' | 'pasted') => {
    const changed = value.trim() !== draft.current.code.trim();
    draft.current.code = value;
    if (changed) onRequestEdit?.();
    setCode(value);
    setCodeStatus(status);
  };

  const paste = () => action.run('paste', async () => {
    try {
      const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
      const pasted = (await Clipboard.getStringAsync()).trim();
      if (!pasted) {
        setCodeStatus('failed');
        return;
      }
      updateCode(pasted, 'pasted');
    } catch {
      setCodeStatus('failed');
    }
  });

  const submit = () => {
    if (isWebPreview || action.isBusy || action.running.current || !props.onSubmit) return;
    const { username, code } = draft.current;
    if (isSignup && !/^[a-z0-9]{4,30}$/.test(username)) {
      setUsernameInvalid(true);
      usernameInput.current?.focus();
      return;
    }
    const inviteCode = code.trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(inviteCode)) {
      setCodeStatus('invalid');
      codeInput.current?.focus();
      return;
    }
    setCodeStatus('idle');
    void action.run('submit', () => props.isSignup
      ? props.onSubmit?.({ username, inviteCode })
      : props.onSubmit(inviteCode));
  };

  return (
    <>
      {isSignup && (
        <EntryField
          label="Username"
          notice="You can’t change your username after signup."
          inputRef={usernameInput}
          value={username}
          editable={!isWebPreview && !action.isBusy}
          onChangeText={(value) => {
            const changed = value !== draft.current.username;
            draft.current.username = value;
            if (changed) onRequestEdit?.();
            setUsername(value);
            setUsernameInvalid(false);
          }}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => codeInput.current?.focus()}
          isInvalid={isUsernameInvalid}
          hint={isWebPreview ? 'Use the mobile app to create or move an account.'
            : isUsernameInvalid ? 'Invalid username. Use 4-30 lowercase letters or numbers.' : 'Use 4-30 lowercase letters or numbers.'}
        />
      )}
      <EntryField
        label="Invite code"
        inputRef={codeInput}
        value={code}
        editable={!action.isBusy}
        onChangeText={(value) => updateCode(value, 'idle')}
        returnKeyType="done"
        onSubmitEditing={submit}
        onPaste={paste}
        isPasting={action.current === 'paste'}
        hasPasted={codeStatus === 'pasted'}
        isInvalid={codeStatus === 'invalid'}
        hint={codeHints[codeStatus]}
      />
      <ActionButton
        label={isSignup ? 'Create account' : 'Activate account'}
        onPress={submit}
        busy={action.current === 'submit'}
        disabled={isWebPreview || action.isBusy || !props.onSubmit}
      />
    </>
  );
}

export const useInviteStyles = themedStyles((colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  scroll: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 },
  content: { width: '100%', maxWidth: 448, gap: 16 },
  settingsButton: {
    position: 'absolute', right: 16, zIndex: 1, width: 48, height: 48,
    alignItems: 'center', justifyContent: 'center',
  },
  logo: { width: 96, height: 96, borderRadius: 24, overflow: 'hidden', alignSelf: 'center' },
  eyebrow: {
    fontSize: 14, fontFamily: LucidFonts.interMedium, color: colors.onSurfaceVariant,
    letterSpacing: 1.2, textTransform: 'uppercase',
  },
  title: { fontSize: 40, fontFamily: LucidFonts.manropeExtraBold, color: colors.onSurface, letterSpacing: -1 },
  compactTitle: { fontSize: 28, letterSpacing: -0.5 },
  panel: { padding: 16, gap: 8, borderRadius: 16, backgroundColor: colors.surfaceContainerLow },
  field: { gap: 8 },
  label: { color: colors.onSurface, fontSize: 15, fontFamily: LucidFonts.interSemiBold },
  controls: {
    flexDirection: 'row', minHeight: 52, backgroundColor: colors.surfaceContainerHigh,
    borderRadius: 14, borderWidth: 1, borderColor: colors.outline,
  },
  input: {
    flex: 1, minWidth: 48, paddingHorizontal: 16, paddingVertical: 14, outlineWidth: 0,
    color: colors.onSurface, fontSize: 16, fontFamily: LucidFonts.interRegular,
  },
  compactInput: { paddingHorizontal: 6 },
  divider: { alignSelf: 'center', width: 1, height: 20, backgroundColor: colors.outline },
  focused: { borderColor: colors.primary, borderWidth: 2 },
  invalid: { borderColor: colors.errorText },
  body: { color: colors.onSurfaceVariant, fontFamily: LucidFonts.interRegular, fontSize: 14, lineHeight: 20 },
  notice: { color: colors.onSurface, fontFamily: LucidFonts.interMedium },
  successText: { color: colors.tertiaryText },
  errorText: { color: colors.errorText },
  serverError: { marginTop: 8 },
}));
