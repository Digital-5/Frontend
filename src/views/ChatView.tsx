import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from 'react';
import {
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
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
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { palettes } from '../theme/lucidColors';
import { useReducedMotion } from '../theme/reducedMotion';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { ChatHeader, Icon, IdentityChangedNotice } from '../components';
import ActionButton, { ActionRow } from '../components/ActionButton';
import { IdentityReview, type IdentityReviewProps } from '../components/IdentityReview';
import { type BlockedContact, unsupportedDeliveryControls } from '../service/api';
import { DELIVERY_DENIED_HINT, DeliveryDeniedError } from '../service/DeliveryDenied';
import { DeliveryGrantControl, type DeliveryGrantProps } from '../components/DeliveryGrantControl';
import { PhotoAction } from '../components/PhotoAction';
import { PhotoBubble } from '../components/PhotoBubble';
import { PhotoPreviewModal } from '../components/PhotoPreviewModal';
import { PhotoViewerModal } from '../components/PhotoViewerModal';
import { PrivacyModal } from '../components/ScreenPrivacy';
import { SwipeToReplyRow } from '../components/SwipeToReplyRow';
import { PhotoAccessError } from './photoPicker';
import { PROFILE_LIMITS } from '../service/profileLimits';
import type { ChatMessage, ReplyOwner, ReplyRef } from '../service/Messenger';
import { formatReplyFallbackAuthor, resolveReplyAuthor } from '../service/ReplyProtocol';
import { canRetry, failureHint, formatMessageTime, messageAccessibilityLabel, sendStatus, visibleTextStatusLabel } from './messageMeta';
import { getInputLimitState, INPUT_WARNING_COLORS } from './profileInputLimit';
import { MessageMeta } from '../components/MessageMeta';
import LoadingView from '../components/LoadingView';

const HEADER_CONTENT_HEIGHT = 60;
const INPUT_BAR_CONTENT_HEIGHT = 68;
const REPLY_PREVIEW_HEIGHT = 52;
const NEAR_LATEST_OFFSET = 48;
const REVIEW_OVERLAY_MIN_HEIGHT = 240;
const REVIEW_OVERLAY_HEIGHT_RATIO = 0.7;
const KEEP_VISIBLE_POSITION = { minIndexForVisible: 0 };
const BUBBLE_TAIL_PATH = 'M0 0 H2 C2 9 5 14 10 16 C12 16.8 12 18 10 18 H0 Z';
export const JUMP_HIGHLIGHT_DURATION_MS = 1600;
export const SCROLL_RETRY_DELAY_MS = 150;
export const FALLBACK_ITEM_HEIGHT = 72;
export const COPY_FEEDBACK_DURATION_MS = 2500;
const MAX_SCROLL_RETRIES = 3;
const TOUCH_TARGET_HIT_SLOP = { top: 4, bottom: 4, left: 4, right: 4 };
const DECORATIVE_ICON_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
  'aria-hidden': true,
};
const HIDDEN_COUNTER_A11Y_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no' as const,
  'aria-hidden': true,
};

const matchesMessageTarget = (message: ChatMessage, targetId: string) =>
  message.id === targetId || (message.wireId !== undefined && message.wireId === targetId);

const showAlert = (title: string, text: string) => {
  if (Platform.OS === 'web') window.alert(text);
  else Alert.alert(title, text);
};

export function deleteActionLabel(message: ChatMessage, isRetrying = false): string {
  if (!message.isSent) return 'Delete locally';
  if (message.photo) {
    const state = isRetrying ? 'uploading' : message.photo.state;
    if (state === 'uploading' || state === 'queued' || state === 'queuedOffline') return 'Cancel sending';
    if (state === 'failed' || state === 'cancelled' || state === 'permissionRequired') return 'Delete unsent message';
    return 'Delete locally';
  }
  if (isRetrying) return 'Cancel sending';
  if (message.held || message.cancelled || message.failed || message.failureReason || message.textOutcome === 'not sent') {
    return 'Delete unsent message';
  }
  if (message.textOutcome === 'delivery uncertain') return 'Delete locally';
  if (message.pending || message.queued) return 'Cancel sending';
  return 'Delete locally';
}

// Android treats `color: 'transparent'` on a nested span as unset and draws it in the parent's color,
// so the spacer must not contain glyphs: figure spaces are as wide as the tabular digits of the time.
const metaSpacer = (time: string) =>
  ` \u00a0${time.replace(/\d/g, '\u2007').replace(/:/g, '\u00a0')}${'\u00a0'.repeat(7)}`;

type ChatViewProps = DeliveryGrantProps & {
  chatPartnerName?: string;
  connectionNotice?: ReactNode;
  profilePicture?: ImageSourcePropType;
  onBack: () => void;
  username?: string;
  ownUsername?: string;
  trust: IdentityReviewProps;
  messages: ChatMessage[];
  loadingMessages: boolean;
  loadError?: string;
  onRetryLoad?: () => void;
  onSend: (_text: string, _replyTo?: ReplyRef) => void;
  onChoosePhoto?: () => Promise<void>;
  onPickPhoto?: () => Promise<string | null>;
  onSendPhoto?: (_jpeg: string, _caption?: string) => Promise<void>;
  onLoadPhoto: (_peer: string, _id: string) => Promise<string | null>;
  /** Retries a failed sent message (text or photo). */
  onRetry: (_peer: string, _id: string) => Promise<unknown>;
  onDeleteMessage?: (_peer: string, _id: string) => Promise<void>;
  onRename: (_name: string) => Promise<void>;
  onReadBlocked?: () => Promise<BlockedContact[]>;
  onBlockContact?: (_senderId: string) => Promise<void>;
  onUnblockContact?: (_senderId: string) => Promise<void>;
  /** Optional chat-level danger-zone actions rendered in the Contact Info sheet when provided. */
  onClearChat?: () => void;
  onDeleteChat?: () => void;
  /** Developer diagnostics flag to show verbose delivery captions in bubbles. */
  verboseDeliveryLabels?: boolean;
};

type BlockState = 'idle' | 'loading' | 'blocked' | 'notBlocked' | 'unsupported' | 'unknown';

export default function ChatView({
  chatPartnerName = 'Chat',
  connectionNotice,
  profilePicture,
  onBack,
  username,
  ownUsername,
  trust,
  messages,
  loadingMessages,
  loadError,
  onRetryLoad,
  onSend,
  peer,
  showRequestPermission,
  onReadProtection,
  onRequestDelivery,
  onReadGrant,
  onSetGrant,
  onChoosePhoto,
  onPickPhoto,
  onSendPhoto,
  onLoadPhoto,
  onRetry,
  onDeleteMessage,
  onRename,
  onReadBlocked,
  onBlockContact,
  onUnblockContact,
  onClearChat,
  onDeleteChat,
  verboseDeliveryLabels = false,
}: ChatViewProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { height: rawWindowHeight } = useWindowDimensions();
  const windowHeight = Number.isFinite(rawWindowHeight) && rawWindowHeight > 0 ? rawWindowHeight : 800;
  const HEADER_HEIGHT = insets.top + HEADER_CONTENT_HEIGHT;
  const INPUT_BAR_HEIGHT = insets.bottom + INPUT_BAR_CONTENT_HEIGHT;
  const avatar = profilePicture ?? require('../../assets/profile.jpeg');
  const reducedMotion = useReducedMotion();

  const [message, setMessage] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [measuredChatBodyHeight, setMeasuredChatBodyHeight] = useState(0);
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const [measuredBarHeight, setMeasuredBarHeight] = useState(0);
  const [reviewHeight, setReviewHeight] = useState(0);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const inputRef = useRef<TextInput>(null);
  const scrolledUpRef = useRef(false);
  const draggingRef = useRef(false);
  const momentumRef = useRef(false);
  const reversedMessages = useMemo(() => [...messages].reverse(), [messages]);
  const previousMessages = useRef(messages);
  const followAfterLayout = useRef(false);
  const resolvedHeaderHeight = Math.max(HEADER_HEIGHT, measuredHeaderHeight);
  const minBarHeight = keyboardVisible ? INPUT_BAR_CONTENT_HEIGHT : INPUT_BAR_HEIGHT;
  const topClearance = resolvedHeaderHeight + reviewHeight + 12;
  const bottomClearance = (measuredBarHeight > 0 ? measuredBarHeight : minBarHeight) + 12;
  const viewportHeight = measuredChatBodyHeight > 0 ? measuredChatBodyHeight : windowHeight;
  const usableChatHeight = Math.max(0, viewportHeight - resolvedHeaderHeight - bottomClearance);
  const reviewOverlayMaxHeight = usableChatHeight > 0
    ? Math.min(
        usableChatHeight,
        Math.max(REVIEW_OVERLAY_MIN_HEIGHT, Math.round(usableChatHeight * REVIEW_OVERLAY_HEIGHT_RATIO)),
      )
    : REVIEW_OVERLAY_MIN_HEIGHT;
  const [activeModal, setActiveModal] = useState<'profile' | 'rename' | 'confirmBlock' | 'confirmUnblock' | null>(null);
  const [renameKeyboardHeight, setRenameKeyboardHeight] = useState(0);
  const [renameFocused, setRenameFocused] = useState(false);
  const confirmOriginRef = useRef<'profile' | 'banner'>('profile');
  const hasBlockControls = Boolean(onReadBlocked && onBlockContact && onUnblockContact);
  const isOffline = Boolean(connectionNotice);
  const [blockState, setBlockState] = useState<BlockState>('idle');
  const blockStateRef = useRef<BlockState>(blockState);
  blockStateRef.current = blockState;
  const [blockMutating, setBlockMutating] = useState(false);
  const blockMutatingRef = useRef(false);
  const [blockError, setBlockError] = useState('');
  const [grantRefreshKey, setGrantRefreshKey] = useState(0);
  const blockOpRef = useRef<symbol | null>(null);
  const peerRef = useRef(peer);
  peerRef.current = peer;
  const onSetGrantRef = useRef(onSetGrant);
  onSetGrantRef.current = onSetGrant;
  const onReadBlockedRef = useRef(onReadBlocked);
  const onBlockContactRef = useRef(onBlockContact);
  const onUnblockContactRef = useRef(onUnblockContact);
  onReadBlockedRef.current = onReadBlocked;
  onBlockContactRef.current = onBlockContact;
  onUnblockContactRef.current = onUnblockContact;
  const [identityModalOpen, setIdentityModalOpen] = useState(false);
  const pendingIdentityOpenRef = useRef(false);
  const [actionMessage, setActionMessage] = useState<ChatMessage | null>(null);
  const [replyingTo, setReplyingTo] = useState<ReplyRef | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [alias, setAlias] = useState('');
  const [renameError, setRenameError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const renameLimit = getInputLimitState({
    value: alias,
    limit: PROFILE_LIMITS.displayName,
    focused: renameFocused,
    showAtPercent: 75,
  });
  const renameSaveDisabled = saving || !alias.trim() || renameLimit.isOverLimit;
  const [viewerPhoto, setViewerPhoto] = useState<{ base64: string; label: string; timestamp: number; caption?: string } | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState(false);
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [jumpNotice, setJumpNotice] = useState<string | null>(null);
  const jumpNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Locks a retry before the bubble re-renders as pending, so double taps send once.
  const retrying = useRef(new Set<string>());
  const [retryingIds, setRetryingIds] = useState<Set<string>>(() => new Set());
  const mountedRef = useRef(true);
  const reversedMessagesRef = useRef(reversedMessages);
  reversedMessagesRef.current = reversedMessages;
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRetryCountRef = useRef(0);
  const pendingScrollTargetIdRef = useRef<string | null>(null);
  const actionOpen = actionMessage !== null;
  const listExtraData = useMemo(
    () => ({ highlightedMessageId, retryingIds, actionOpen }),
    [highlightedMessageId, retryingIds, actionOpen],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const clearCopyFeedbackTimer = useCallback(() => {
    if (copyFeedbackTimerRef.current !== null) {
      clearTimeout(copyFeedbackTimerRef.current);
      copyFeedbackTimerRef.current = null;
    }
  }, []);

  const clearJumpNoticeTimer = useCallback(() => {
    if (jumpNoticeTimerRef.current !== null) {
      clearTimeout(jumpNoticeTimerRef.current);
      jumpNoticeTimerRef.current = null;
    }
  }, []);

  const showCopyConfirmation = useCallback(() => {
    clearCopyFeedbackTimer();
    clearJumpNoticeTimer();
    setJumpNotice(null);
    setCopyFeedback(true);
    copyFeedbackTimerRef.current = setTimeout(() => {
      copyFeedbackTimerRef.current = null;
      setCopyFeedback(false);
    }, COPY_FEEDBACK_DURATION_MS);
  }, [clearCopyFeedbackTimer, clearJumpNoticeTimer]);

  const showJumpNotice = useCallback((text: string) => {
    clearJumpNoticeTimer();
    clearCopyFeedbackTimer();
    setCopyFeedback(false);
    setJumpNotice(text);
    jumpNoticeTimerRef.current = setTimeout(() => {
      jumpNoticeTimerRef.current = null;
      setJumpNotice(null);
    }, COPY_FEEDBACK_DURATION_MS);
  }, [clearJumpNoticeTimer, clearCopyFeedbackTimer]);

  useEffect(() => clearCopyFeedbackTimer, [clearCopyFeedbackTimer]);
  useEffect(() => clearJumpNoticeTimer, [clearJumpNoticeTimer]);

  const clearJumpTimers = useCallback(() => {
    if (highlightTimerRef.current !== null) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (scrollRetryTimerRef.current !== null) {
      clearTimeout(scrollRetryTimerRef.current);
      scrollRetryTimerRef.current = null;
    }
    scrollRetryCountRef.current = 0;
    pendingScrollTargetIdRef.current = null;
  }, []);

  useEffect(() => {
    clearJumpTimers();
    clearJumpNoticeTimer();
    draggingRef.current = false;
    momentumRef.current = false;
    pendingIdentityOpenRef.current = false;
    setHighlightedMessageId(null);
    setIdentityModalOpen(false);
    setReplyingTo(null);
    setActionMessage(null);
    setViewerPhoto(null);
    setPreviewPhoto(null);
    setJumpNotice(null);
    return () => {
      clearJumpTimers();
      clearJumpNoticeTimer();
    };
  }, [peer, clearJumpTimers, clearJumpNoticeTimer]);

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
    if (activeModal !== 'rename') {
      setRenameKeyboardHeight(0);
      setRenameFocused(false);
      return;
    }
    const currentMetrics = typeof Keyboard.metrics === 'function' ? Keyboard.metrics() : null;
    if (currentMetrics && Number.isFinite(currentMetrics.height) && currentMetrics.height > 0) {
      setRenameKeyboardHeight(Math.ceil(currentMetrics.height));
    }
    const handleShow = (event?: { endCoordinates?: { height?: number } }) => {
      const raw = event?.endCoordinates?.height;
      const nextHeight = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.ceil(raw)) : 0;
      setRenameKeyboardHeight(nextHeight);
    };
    const handleHide = () => setRenameKeyboardHeight(0);
    const subscriptions = [
      Keyboard.addListener('keyboardDidShow', handleShow),
      Keyboard.addListener('keyboardDidHide', handleHide),
    ];
    if (Platform.OS === 'ios') {
      subscriptions.push(
        Keyboard.addListener('keyboardWillShow', handleShow),
        Keyboard.addListener('keyboardWillHide', handleHide),
      );
    }
    return () => {
      subscriptions.forEach((sub) => sub.remove());
    };
  }, [activeModal]);

  const scrollToLatest = useCallback(() => {
    flatListRef.current?.scrollToOffset?.({ offset: 0, animated: false });
  }, []);

  const followLatest = useCallback(() => {
    if (
      !scrolledUpRef.current &&
      !draggingRef.current &&
      !momentumRef.current &&
      pendingScrollTargetIdRef.current === null
    ) {
      scrollToLatest();
    }
  }, [scrollToLatest]);

  const followOnContentResize = useCallback(() => {
    if (!followAfterLayout.current) return;
    followAfterLayout.current = false;
    followLatest();
  }, [followLatest]);

  const jumpToLatest = useCallback(() => {
    clearJumpTimers();
    setHighlightedMessageId((current) => (current === null ? current : null));
    momentumRef.current = false;
    followAfterLayout.current = false;
    scrolledUpRef.current = false;
    setShowScrollToBottom(false);
    scrollToLatest();
  }, [clearJumpTimers, scrollToLatest]);

  useEffect(() => {
    const previous = previousMessages.current;
    previousMessages.current = messages;
    if (messages === previous) return;

    if ((scrolledUpRef.current || momentumRef.current || pendingScrollTargetIdRef.current !== null) && !loadingMessages) {
      // Follow the published outgoing bubble, not the tap, picker result or
      // delivery status. An incoming row may be newer in the same snapshot.
      const previousIds = new Set(previous.map(m => m.id));
      if (messages.some(m => m.isSent && !previousIds.has(m.id))) {
        jumpToLatest();
        followAfterLayout.current = true;
        return;
      }
    }
    // Follow now for unchanged-size updates, and once more if the new row changes layout.
    const latest = messages.at(-1);
    if (
      !scrolledUpRef.current &&
      !draggingRef.current &&
      !momentumRef.current &&
      pendingScrollTargetIdRef.current === null &&
      latest &&
      latest.id !== previous.at(-1)?.id
    ) {
      followAfterLayout.current = true;
      followLatest();
    }
  }, [messages, loadingMessages, followLatest, jumpToLatest]);

  const saveName = async () => {
    if (!alias.trim() || renameLimit.isOverLimit || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setRenameError('');
    try {
      await onRename(alias);
      if (mountedRef.current) setActiveModal('profile');
    } catch (e) {
      if (mountedRef.current) {
        setRenameError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const loadBlockState = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    const readBlocked = onReadBlockedRef.current;
    if (!readBlocked || isOffline || blockOpRef.current !== null || blockMutatingRef.current) return;
    const op = Symbol();
    blockOpRef.current = op;
    if (!silent) setBlockState('loading');
    try {
      const blocked = await readBlocked();
      if (blockOpRef.current !== op || !mountedRef.current) return;
      setBlockState(Array.isArray(blocked) && blocked.some((entry) => entry.senderId === peer) ? 'blocked' : 'notBlocked');
    } catch (e) {
      if (blockOpRef.current !== op || !mountedRef.current) return;
      setBlockState(unsupportedDeliveryControls(e) ? 'unsupported' : 'unknown');
    } finally {
      if (blockOpRef.current === op) blockOpRef.current = null;
    }
  }, [peer, isOffline]);

  const handleSetGrant = useCallback(async (senderId: string, allowed: boolean) => {
    await onSetGrantRef.current(senderId, allowed);
    if (!mountedRef.current || senderId !== peerRef.current || blockMutatingRef.current) return;
    if (hasBlockControls && !isOffline && blockStateRef.current !== 'unsupported') {
      // Re-sync authoritative block status after a grant change so Contact Info never shows contradictory state.
      blockOpRef.current = null;
      await loadBlockState({ silent: true });
    } else if (allowed && blockStateRef.current === 'blocked') {
      setBlockState('notBlocked');
    }
  }, [hasBlockControls, isOffline, loadBlockState]);

  useEffect(() => {
    blockOpRef.current = null;
    blockMutatingRef.current = false;
    setBlockMutating(false);
    setBlockError('');
    setBlockState('idle');
    setActiveModal((current) => (current === 'confirmBlock' || current === 'confirmUnblock' ? null : current));
    if (hasBlockControls && !isOffline) {
      void loadBlockState();
    }
    return () => {
      blockOpRef.current = null;
    };
  }, [peer, hasBlockControls, isOffline, loadBlockState]);

  const openBlockConfirm = (modal: 'confirmBlock' | 'confirmUnblock', origin: 'profile' | 'banner') => {
    if (savingRef.current || blockMutatingRef.current) return;
    confirmOriginRef.current = origin;
    setBlockError('');
    setActiveModal(modal);
  };

  const runBlockMutation = async (action: 'block' | 'unblock') => {
    if (blockMutatingRef.current) return;
    const mutate = action === 'block' ? onBlockContactRef.current : onUnblockContactRef.current;
    if (!mutate) return;
    // Cancel any in-flight read so a late read cannot overwrite this mutation's result.
    blockOpRef.current = null;
    blockMutatingRef.current = true;
    setBlockMutating(true);
    setBlockError('');
    const opPeer = peer;
    try {
      await mutate(opPeer);
      if (!mountedRef.current || opPeer !== peerRef.current) return;
      setBlockState(action === 'block' ? 'blocked' : 'notBlocked');
      setGrantRefreshKey((k) => k + 1);
      setActiveModal(confirmOriginRef.current === 'profile' ? 'profile' : null);
    } catch (e) {
      if (!mountedRef.current || opPeer !== peerRef.current) return;
      if (unsupportedDeliveryControls(e)) {
        setBlockState('unsupported');
        setActiveModal(confirmOriginRef.current === 'profile' ? 'profile' : null);
      } else if (confirmOriginRef.current === 'banner') {
        setBlockState('unknown');
        setBlockError(`Could not confirm unblocking ${chatPartnerName}. Try again or check Settings → Blocked contacts.`);
      } else {
        setBlockState('unknown');
        setActiveModal('profile');
      }
    } finally {
      blockMutatingRef.current = false;
      if (mountedRef.current) setBlockMutating(false);
    }
  };

  const closeProfile = () => {
    if (savingRef.current || blockMutatingRef.current) return;
    if (activeModal === 'rename') {
      setActiveModal('profile');
      return;
    }
    if (activeModal === 'confirmBlock' || activeModal === 'confirmUnblock') {
      setBlockError('');
      setActiveModal(confirmOriginRef.current === 'profile' ? 'profile' : null);
      return;
    }
    pendingIdentityOpenRef.current = false;
    setActiveModal(null);
  };

  // The durable chat row, not transient input state, owns a held draft. Keep it visible
  // in the composer after a restart without overwriting anything typed in the meantime.
  const heldDraft = messages.find(m => m.held);
  const hasDeliveryDenied = useMemo(
    () => messages.some((m) => m.isSent && (m.failureReason === 'deliveryDenied' || m.photo?.state === 'permissionRequired')),
    [messages],
  );
  const effectiveShowRequestPermission = showRequestPermission ?? hasDeliveryDenied;
  const currentActionMessage = actionMessage
    ? (messages.find((m) => m.id === actionMessage.id) ?? actionMessage)
    : null;
  const deleteLabel = currentActionMessage
    ? deleteActionLabel(currentActionMessage, retryingIds.has(currentActionMessage.id))
    : 'Delete locally';
  const showBlockDanger = !connectionNotice && hasBlockControls;
  const hasDangerActions = Boolean(showBlockDanger || onClearChat || onDeleteChat);
  const canSend = !!message.trim() && !heldDraft && !loadingMessages && !loadError;
  const photoDisabled = !!loadError || loadingMessages || !!heldDraft || !!trust?.isRequired;
  const safetyNeedsReview = !!trust.isRequired || !!trust.hasHeld;
  const safetyVerified = !!trust.isVerified && !safetyNeedsReview;
  const safetyStatusText = safetyNeedsReview
    ? 'Safety number changed · Review'
    : safetyVerified
      ? 'Verified'
      : 'Not verified yet';
  const safetyShieldIcon = safetyNeedsReview
    ? 'shield'
    : safetyVerified
      ? 'shield-checkmark'
      : 'shield-outline';
  const safetyShieldColor = safetyNeedsReview
    ? LucidColors.errorText
    : safetyVerified
      ? LucidColors.tertiaryText
      : LucidColors.primary;
  const safetyStatusColor = safetyNeedsReview
    ? LucidColors.errorText
    : safetyVerified
      ? LucidColors.tertiaryText
      : LucidColors.onSurfaceVariant;

  useEffect(() => {
    if (heldDraft) setReplyingTo(null);
  }, [heldDraft]);

  const handleChoosePhoto = async () => {
    if (onPickPhoto) {
      const jpeg = await onPickPhoto();
      if (jpeg && mountedRef.current) {
        setPreviewPhoto(jpeg);
      }
      return;
    }
    if (!onChoosePhoto) return;
    setReplyingTo(null);
    await onChoosePhoto();
    if (mountedRef.current) setReplyingTo(null);
  };
  const handleSendPhoto = async (caption?: string) => {
    if (!previewPhoto || !onSendPhoto) return;
    const jpeg = previewPhoto;
    setReplyingTo(null);
    const trimmed = caption?.trim() || undefined;
    if (trimmed) {
      await onSendPhoto(jpeg, trimmed);
    } else {
      await onSendPhoto(jpeg);
    }
    if (mountedRef.current) setReplyingTo(null);
  };
  const handleSend = () => {
    if (!canSend) return;
    const text = message.trim();
    const reply = replyingTo;
    setMessage('');
    setReplyingTo(null);
    if (reply) {
      const resolvedId = reply.id
        ? (messages.find((m) => m.id === reply.id)?.wireId ?? reply.id)
        : undefined;
      onSend(text, resolvedId && resolvedId !== reply.id ? { ...reply, id: resolvedId } : reply);
    } else onSend(text);
  };

  const handleCopy = async (item: ChatMessage) => {
    setActionMessage(null);
    const text = item.text;
    try {
      let copied = true;
      if (Platform.OS === 'web') {
        const writeText = globalThis.navigator?.clipboard?.writeText;
        if (typeof writeText === 'function') {
          await writeText.call(globalThis.navigator.clipboard, text);
        } else {
          const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
          copied = (await Clipboard.setStringAsync(text)) !== false;
        }
      } else {
        const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
        copied = (await Clipboard.setStringAsync(text)) !== false;
      }
      if (!mountedRef.current) return;
      if (!copied) {
        showAlert('Message', 'Could not copy this message.');
        return;
      }
      showCopyConfirmation();
    } catch {
      if (mountedRef.current) {
        showAlert('Message', 'Could not copy this message.');
      }
    }
  };

  const handleReply = (item: ChatMessage) => {
    if (heldDraft) return;
    setActionMessage(null);
    const owner: ReplyOwner = item.isSent ? 'self' : 'peer';
    const captionSnippet = item.caption?.trim();
    setReplyingTo({
      id: item.wireId ?? item.id,
      owner,
      author: formatReplyFallbackAuthor(item.isSent ? ownUsername : username),
      snippet: item.photo
        ? (captionSnippet ? `Photo: ${captionSnippet.replace(/\s+/g, ' ')}`.slice(0, 140) : 'Photo')
        : item.text.replace(/\s+/g, ' ').trim().slice(0, 140),
    });
    inputRef.current?.focus?.();
  };

  const handleDelete = async (item: ChatMessage) => {
    setActionMessage(null);
    if (replyingTo?.id && matchesMessageTarget(item, replyingTo.id)) setReplyingTo(null);
    try {
      await onDeleteMessage?.(peer, item.id);
    } catch {
      if (mountedRef.current) {
        showAlert('Message', 'Could not delete this message.');
      }
    }
  };

  const jumpToMessage = (targetId?: string) => {
    if (!targetId) {
      showJumpNotice('Original message is no longer in this chat');
      return;
    }
    const index = reversedMessages.findIndex((m) => matchesMessageTarget(m, targetId));
    if (index === -1) {
      showJumpNotice('Original message is no longer in this chat');
      return;
    }
    const targetRowId = reversedMessages[index].id;

    clearJumpNoticeTimer();
    setJumpNotice(null);
    followAfterLayout.current = false;
    clearJumpTimers();
    pendingScrollTargetIdRef.current = targetRowId;
    flatListRef.current?.scrollToIndex?.({ index, animated: !reducedMotion, viewPosition: 0.5 });

    setHighlightedMessageId(targetRowId);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedMessageId((current) => (current === targetRowId ? null : current));
      if (scrollRetryTimerRef.current === null && pendingScrollTargetIdRef.current === targetRowId) {
        pendingScrollTargetIdRef.current = null;
      }
    }, JUMP_HIGHLIGHT_DURATION_MS);
  };

  const handleScrollToIndexFailed = (info: {
    index: number;
    highestMeasuredFrameIndex: number;
    averageItemLength: number;
  }) => {
    const pendingId = pendingScrollTargetIdRef.current;
    if (pendingId === null) {
      if (scrollRetryTimerRef.current !== null) {
        clearTimeout(scrollRetryTimerRef.current);
        scrollRetryTimerRef.current = null;
      }
      scrollRetryCountRef.current = 0;
      return;
    }

    const targetIndex = reversedMessagesRef.current.findIndex((m) => matchesMessageTarget(m, pendingId));
    if (targetIndex === -1) {
      if (scrollRetryTimerRef.current !== null) {
        clearTimeout(scrollRetryTimerRef.current);
        scrollRetryTimerRef.current = null;
      }
      scrollRetryCountRef.current = 0;
      pendingScrollTargetIdRef.current = null;
      return;
    }

    if (scrollRetryCountRef.current >= MAX_SCROLL_RETRIES) {
      pendingScrollTargetIdRef.current = null;
      return;
    }
    scrollRetryCountRef.current += 1;

    const avgLength =
      Number.isFinite(info.averageItemLength) && info.averageItemLength > 0
        ? info.averageItemLength
        : FALLBACK_ITEM_HEIGHT;
    const offset = Math.max(0, avgLength * targetIndex);
    flatListRef.current?.scrollToOffset?.({ offset, animated: !reducedMotion });

    if (scrollRetryTimerRef.current !== null) {
      clearTimeout(scrollRetryTimerRef.current);
    }
    scrollRetryTimerRef.current = setTimeout(() => {
      scrollRetryTimerRef.current = null;
      const currentPendingId = pendingScrollTargetIdRef.current;
      if (currentPendingId === null) return;
      const retryIndex = reversedMessagesRef.current.findIndex((m) => matchesMessageTarget(m, currentPendingId));
      if (retryIndex === -1) {
        pendingScrollTargetIdRef.current = null;
        return;
      }
      flatListRef.current?.scrollToIndex?.({
        index: retryIndex,
        animated: !reducedMotion,
        viewPosition: 0.5,
      });
    }, SCROLL_RETRY_DELAY_MS);
  };

  const retryMessage = async (peer: string, id: string) => {
    if (connectionNotice) {
      showAlert('Not connected', 'Reconnect before retrying this message.');
      return;
    }
    await onRetry(peer, id);
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      // Edge-to-edge Android leaves a stale offset after the keyboard hides, so only avoid while it is shown.
      enabled={Platform.OS === 'ios' || keyboardVisible}
      keyboardVerticalOffset={0}
    >
      <View
        style={styles.chatBody}
        onLayout={(e) => {
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > 0) setMeasuredChatBodyHeight(h);
        }}
      >
      {/* Messages area — full height so bubbles glide smoothly under the glass overlays */}
      <View testID="chat-messages-area" style={styles.messagesArea}>
        <FlatList
          style={{ flex: 1 }}
          data={reversedMessages}
          extraData={listExtraData}
          inverted
          ref={flatListRef}
          onScrollToIndexFailed={handleScrollToIndexFailed}
          alwaysBounceVertical
          bounces
          overScrollMode="always"
          decelerationRate="normal"
          contentInsetAdjustmentBehavior="never"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          // The inverted list's latest edge is offset zero. Anchor old rows only
          // while reading history; otherwise native anchoring can undo our scroll.
          maintainVisibleContentPosition={showScrollToBottom ? KEEP_VISIBLE_POSITION : undefined}
          onContentSizeChange={followOnContentResize}
          onScrollBeginDrag={() => {
            draggingRef.current = true;
            momentumRef.current = false;
            followAfterLayout.current = false;
            clearJumpTimers();
            setHighlightedMessageId((current) => (current === null ? current : null));
          }}
          onScrollEndDrag={() => { draggingRef.current = false; }}
          onMomentumScrollBegin={() => {
            momentumRef.current = true;
            followAfterLayout.current = false;
          }}
          onMomentumScrollEnd={() => {
            draggingRef.current = false;
            momentumRef.current = false;
            if (scrollRetryTimerRef.current === null) {
              pendingScrollTargetIdRef.current = null;
            }
          }}
          scrollEventThrottle={16}
          onScroll={(e) => {
            const isScrolledUp = e.nativeEvent.contentOffset.y > NEAR_LATEST_OFFSET;
            if (isScrolledUp !== scrolledUpRef.current) {
              scrolledUpRef.current = isScrolledUp;
              setShowScrollToBottom(isScrolledUp);
            }
            if (
              isScrolledUp &&
              pendingScrollTargetIdRef.current !== null &&
              scrollRetryTimerRef.current === null &&
              !momentumRef.current
            ) {
              pendingScrollTargetIdRef.current = null;
            }
          }}
          contentContainerStyle={{
            paddingTop: bottomClearance,
            paddingBottom: topClearance,
            flexGrow: 1,
          }}
          renderItem={({ item }) => {
            if (item.kind === 'identity-changed') {
              return (
                <IdentityChangedNotice
                  name={chatPartnerName}
                  fingerprint={item.safetyNumber ?? item.fingerprint}
                  timestamp={item.timestamp}
                />
              );
            }
            const optionsButton = Platform.OS === 'web' ? (
              <TouchableOpacity
                testID={`message-options-${item.id}`}
                accessible
                accessibilityRole="button"
                accessibilityLabel="Message options"
                onPress={() => setActionMessage(item)}
                style={styles.messageOptionsButton}
              >
                <Ionicons name="ellipsis-vertical" size={16} color={LucidColors.onSurfaceVariant} {...DECORATIVE_ICON_PROPS} />
              </TouchableOpacity>
            ) : null;
            const rowGutter = (
              <Pressable
                testID={`message-gutter-${item.id}`}
                {...DECORATIVE_ICON_PROPS}
                focusable={false}
                tabIndex={-1}
                onLongPress={() => setActionMessage(item)}
                style={styles.messageRowGutter}
              />
            );
            if (item.photo) {
              return (
                <SwipeToReplyRow
                  testID={`message-row-${item.id}`}
                  enabled={!heldDraft && actionMessage === null}
                  highlighted={highlightedMessageId === item.id}
                  onReply={() => handleReply(item)}
                >
                  <View style={[styles.messageRow, item.isSent ? styles.sentRow : styles.receivedRow]}>
                    {item.isSent && rowGutter}
                    {item.isSent && optionsButton}
                    <PhotoBubble
                      message={item}
                      peer={peer}
                      onLoad={onLoadPhoto}
                      onRetry={retryMessage}
                      onOpen={setViewerPhoto}
                      onLongPress={() => setActionMessage(item)}
                      verboseStatus={verboseDeliveryLabels}
                    />
                    {!item.isSent && optionsButton}
                    {!item.isSent && rowGutter}
                  </View>
                </SwipeToReplyRow>
              );
            }
            const { isSent } = item;
            const isRetrying = retryingIds.has(item.id);
            const effectiveItem = isRetrying
              ? { ...item, pending: true, failed: false, failureReason: undefined, textOutcome: undefined, retryExact: undefined }
              : item;
            const status = sendStatus(effectiveItem);
            const isPending = status === 'sending';
            const isFailed = status === 'failed';
            const itemCanRetry = canRetry(item);
            const retryable = !isRetrying && itemCanRetry;
            const bubbleColor = isFailed ? LucidColors.outline
              : isPending ? LucidColors.pendingSentBubble
                : isSent ? LucidColors.sentBubble : LucidColors.receivedBubble;
            const textColor = isSent ? LucidColors.onAction : LucidColors.onReceivedBubble;
            const replyAuthor = item.replyTo ? resolveReplyAuthor(item.replyTo, isSent, chatPartnerName) : '';
            const time = formatMessageTime(item.timestamp);
            const meta = (
              <MessageMeta timestamp={item.timestamp} status={status} color={textColor}
                style={isSent ? (item.replyTo ? styles.replySentMeta : styles.sentMeta) : styles.receivedMeta} />
            );
            const retry = () => {
              if (retrying.current.has(item.id)) return;
              if (connectionNotice) {
                showAlert('Not connected', 'Reconnect before retrying this message.');
                return;
              }
              retrying.current.add(item.id);
              setRetryingIds((prev) => {
                const next = new Set(prev);
                next.add(item.id);
                return next;
              });
              retryMessage(peer, item.id)
                .catch((error) => {
                  if (mountedRef.current) {
                    const text = error instanceof DeliveryDeniedError
                      ? DELIVERY_DENIED_HINT
                      : 'Could not retry sending this message. Try again later.';
                    showAlert('Message', text);
                  }
                })
                .finally(() => {
                  retrying.current.delete(item.id);
                  if (mountedRef.current) {
                    setRetryingIds((prev) => {
                      if (!prev.has(item.id)) return prev;
                      const next = new Set(prev);
                      next.delete(item.id);
                      return next;
                    });
                  }
                });
            };
            const bubbleStyle = [
              styles.bubble,
              isSent ? styles.sentBubble : styles.receivedBubble,
              { backgroundColor: bubbleColor },
            ];
            const tail = (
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
            );
            const bodyContent = isSent ? (
              <>
                {/* Glyph-free spacer that reserves room on the last line for the time pinned to the corner. */}
                {(() => {
                  const hint = failureHint(effectiveItem);
                  const statusCaption = !hint ? visibleTextStatusLabel(effectiveItem, verboseDeliveryLabels) : undefined;
                  return (
                    <Text style={[styles.messageText, { color: textColor }]}>
                      {item.text}{hint ? ` ${hint}` : ''}
                      {statusCaption && (
                        <Text style={styles.statusCaption}>{`\n${statusCaption}${effectiveItem.retryExact ? ' — tap to retry' : ''}`}</Text>
                      )}
                      {isFailed && item.failureReason === 'deliveryDenied' ? `\n${DELIVERY_DENIED_HINT}` : ''}
                      <Text style={styles.metaSpacer} accessible={false} importantForAccessibility="no">
                        {metaSpacer(time)}
                      </Text>
                    </Text>
                  );
                })()}
                {meta}
              </>
            ) : (
              // The time sits in its own column left of the text.
              <View style={styles.receivedContent}>
                {meta}
                <Text style={[styles.messageText, { color: textColor }]}>{item.text}</Text>
              </View>
            );
            const bodyPressableProps = {
              disabled: isRetrying,
              onPress: retryable ? retry : undefined,
              onLongPress: () => setActionMessage(item),
              accessible: true,
              accessibilityRole: itemCanRetry || isRetrying ? ('button' as const) : undefined,
              accessibilityState: isRetrying ? { busy: true, disabled: true } : undefined,
              'aria-busy': isRetrying,
              accessibilityLabel: messageAccessibilityLabel(effectiveItem, replyAuthor),
              accessibilityHint: retryable
                ? item.failureReason === 'deliveryDenied' ? DELIVERY_DENIED_HINT : 'Double tap to retry sending'
                : undefined,
              accessibilityActions: heldDraft
                ? [{ name: 'options', label: 'Message options' }]
                : [
                    { name: 'options', label: 'Message options' },
                    { name: 'reply', label: 'Reply' },
                  ],
              onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
                if (event.nativeEvent.actionName === 'options') setActionMessage(item);
                else if (event.nativeEvent.actionName === 'reply' && !heldDraft) handleReply(item);
              },
            };
            return (
              <SwipeToReplyRow
                testID={`message-row-${item.id}`}
                enabled={!heldDraft && actionMessage === null}
                highlighted={highlightedMessageId === item.id}
                onReply={() => handleReply(item)}
              >
                <View style={[styles.messageRow, isSent ? styles.sentRow : styles.receivedRow]}>
                  {isSent && rowGutter}
                  {isSent && optionsButton}
                  {item.replyTo ? (
                    <View style={bubbleStyle}>
                      {tail}
                      <Pressable
                        testID={`reply-quote-${item.id}`}
                        onPress={(event) => {
                          event?.stopPropagation?.();
                          jumpToMessage(item.replyTo?.id);
                        }}
                        onLongPress={(event) => {
                          event?.stopPropagation?.();
                          setActionMessage(item);
                        }}
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={
                          replyAuthor
                            ? `Reply to ${replyAuthor}: ${item.replyTo.snippet}. Jump to original message`
                            : `Reply: ${item.replyTo.snippet}. Jump to original message`
                        }
                        style={[styles.replyQuote, isSent ? styles.sentReplyQuote : styles.receivedReplyQuote,
                          isPending && styles.pendingReplyQuote, isFailed && styles.failedReplyQuote]}
                      >
                        {!!replyAuthor && (
                          <Text
                            numberOfLines={1}
                            style={[styles.replyQuoteAuthor, isSent ? styles.sentReplyAuthor : styles.receivedReplyAuthor]}
                          >
                            {replyAuthor}
                          </Text>
                        )}
                        <Text
                          numberOfLines={1}
                          style={[styles.replyQuoteSnippet, { color: textColor }]}
                        >
                          {item.replyTo.snippet}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID={`message-body-${item.id}`}
                        {...bodyPressableProps}
                      >
                        {bodyContent}
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable
                      testID={`message-body-${item.id}`}
                      {...bodyPressableProps}
                      style={bubbleStyle}
                    >
                      {tail}
                      {bodyContent}
                    </Pressable>
                  )}
                  {!isSent && optionsButton}
                  {!isSent && rowGutter}
                </View>
              </SwipeToReplyRow>
            );
          }}
          keyExtractor={(item) => item.id}
        />

        {/* Loading / error / empty-state overlay */}
        {(loadingMessages || !!loadError || messages.length === 0) && (
          <View
            pointerEvents={loadError && !loadingMessages ? 'auto' : 'none'}
            style={[
              styles.overlayState,
              !!loadError && !loadingMessages && styles.errorOverlay,
              { top: topClearance, bottom: bottomClearance },
            ]}
          >
            {loadingMessages ? (
              <View style={styles.loadingState}><LoadingView /></View>
            ) : loadError ? (
              <View style={styles.emptyMessages}>
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.emptySubtext, styles.loadErrorText]}>
                  {loadError}
                </Text>
                {onRetryLoad && (
                  <TouchableOpacity
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel="Retry"
                    onPress={onRetryLoad}
                    style={styles.retryLoadButton}
                  >
                    <Text style={styles.retryLoadLabel}>Retry</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              <View style={styles.emptyMessages}>
                <Text style={styles.emptyText}>No messages yet</Text>
                <Text style={styles.emptySubtext}>Tap the contact’s name to manage who can send to you.</Text>
              </View>
            )}
          </View>
        )}

        {showScrollToBottom && (
          <TouchableOpacity
            testID="chat-scroll-to-bottom"
            accessible
            accessibilityLabel="Scroll to latest messages"
            accessibilityRole="button"
            activeOpacity={0.85}
            hitSlop={TOUCH_TARGET_HIT_SLOP}
            onPress={jumpToLatest}
            style={[styles.scrollToBottomButton, { bottom: bottomClearance }]}
          >
            <Ionicons name="chevron-down" size={22} color={LucidColors.onSurface} {...DECORATIVE_ICON_PROPS} />
          </TouchableOpacity>
        )}

        {(copyFeedback || jumpNotice) && (
          <View pointerEvents="none" style={[styles.copyToast, { bottom: bottomClearance + 8 }]}>
            <Text accessibilityLiveRegion="polite" style={styles.copyToastText}>
              {jumpNotice ?? 'Message copied.'}
            </Text>
          </View>
        )}
      </View>

      {/* ── Glass Chat Header ──────────────────────────────────────────────── */}
      <View
        testID="chat-review-overlay"
        style={[styles.reviewOverlay, { top: resolvedHeaderHeight, maxHeight: reviewOverlayMaxHeight }]}
        onLayout={e => setReviewHeight(Math.ceil(e.nativeEvent.layout.height))}
      >
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={true}
          keyboardShouldPersistTaps="handled"
          style={styles.reviewScroll}
        >
          {connectionNotice && <View style={{ backgroundColor: LucidColors.surfaceContainerLow }}>{connectionNotice}</View>}
          <IdentityReview
            key={peer}
            {...trust}
            contactName={chatPartnerName}
            open={identityModalOpen}
            onOpenChange={setIdentityModalOpen}
          />
          {blockState === 'blocked' && (
            <View
              testID="chat-blocked-banner"
              accessibilityElementsHidden={activeModal !== null}
              importantForAccessibility={activeModal !== null ? 'no-hide-descendants' : 'auto'}
              aria-hidden={activeModal !== null}
              style={styles.blockedBanner}
            >
              <View style={styles.blockedBannerTextRow}>
                <Ionicons name="ban-outline" size={16} color={LucidColors.onSurfaceVariant} {...DECORATIVE_ICON_PROPS} />
                <Text accessibilityLiveRegion="polite" style={styles.blockedBannerText}>
                  You blocked {chatPartnerName}. They can’t message you.
                </Text>
              </View>
              {!isOffline && onUnblockContact && (
                <TouchableOpacity
                  testID="chat-blocked-banner-unblock"
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={`Unblock ${chatPartnerName}`}
                  activeOpacity={0.85}
                  onPress={() => openBlockConfirm('confirmUnblock', 'banner')}
                  style={styles.blockedBannerButton}
                >
                  <Text style={styles.blockedBannerAction}>Unblock</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </ScrollView>
      </View>
      <ChatHeader
        profilePicture={avatar}
        chatPartnerName={chatPartnerName}
        username={username}
        onBack={onBack}
        onOpenProfile={() => {
          pendingIdentityOpenRef.current = false;
          setBlockError('');
          setActiveModal('profile');
          if (hasBlockControls && !isOffline && (blockState === 'idle' || blockState === 'unknown')) {
            void loadBlockState();
          }
        }}
        identityStatus={trust.isRequired || trust.hasHeld ? 'required' : trust.isVerified ? 'verified' : 'unverified'}
        onPressIdentity={() => setIdentityModalOpen(true)}
        topInset={insets.top}
        onHeightChange={setMeasuredHeaderHeight}
      />
      <PrivacyModal
        visible={activeModal !== null}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={closeProfile}
        onDismiss={() => {
          if (pendingIdentityOpenRef.current && mountedRef.current) {
            pendingIdentityOpenRef.current = false;
            setIdentityModalOpen(true);
          }
        }}
      >
        <View testID="contact-modal-backdrop" style={styles.modalOverlay}>
          <KeyboardAvoidingView
            testID="contact-modal-keyboard-avoiding"
            style={styles.modalKeyboardContainer}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            enabled={Platform.OS === 'ios'}
          >
            <ScrollView
              testID="contact-modal-scroll"
              contentContainerStyle={[
                styles.modalContent,
                activeModal === 'rename' && renameKeyboardHeight > 0 && styles.renameModalContent,
                {
                  paddingTop:
                    activeModal === 'rename' && renameKeyboardHeight > 0
                      ? Math.max(24, (insets.top ?? 0) + 24)
                      : Math.max(16, (insets.top ?? 0) + 16),
                  paddingBottom:
                    Math.max(16, (insets.bottom ?? 0) + 16)
                    + (activeModal === 'rename' ? renameKeyboardHeight : 0),
                },
              ]}
              keyboardShouldPersistTaps="handled"
            >
              {activeModal === 'confirmBlock' || activeModal === 'confirmUnblock' ? (
                <View style={styles.confirmCard} accessibilityViewIsModal onAccessibilityEscape={closeProfile}>
                  <Text accessibilityRole="header" style={styles.confirmTitle}>
                    {activeModal === 'confirmBlock' ? `Block ${chatPartnerName}?` : `Unblock ${chatPartnerName}?`}
                  </Text>
                  <Text style={styles.confirmBody}>
                    {activeModal === 'confirmBlock'
                      ? `${chatPartnerName} won’t be able to send you messages or future contact requests. Your existing chat stays on this device. They won’t be notified, and you can unblock them anytime in Settings → Blocked contacts.`
                      : `Messages sent while blocked won’t be delivered. ${chatPartnerName} will be able to send a new delivery request, and still needs your permission to message a protected inbox.`}
                  </Text>
                  {!!blockError && (
                    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.confirmError}>
                      {blockError}
                    </Text>
                  )}
                  <ActionRow>
                    <ActionButton
                      variant="secondary"
                      label="Cancel"
                      disabled={blockMutating}
                      onPress={closeProfile}
                    />
                    <ActionButton
                      variant={activeModal === 'confirmBlock' ? 'danger' : 'primary'}
                      label={activeModal === 'confirmBlock' ? 'Block' : 'Unblock'}
                      disabled={isOffline}
                      busy={blockMutating}
                      onPress={() => void runBlockMutation(activeModal === 'confirmBlock' ? 'block' : 'unblock')}
                    />
                  </ActionRow>
                </View>
              ) : (
                <View style={styles.profileCard} accessibilityViewIsModal onAccessibilityEscape={closeProfile}>
                  {activeModal === 'rename' ? (
                    <>
                      <View testID="contact-identity-hero" style={styles.identityHero}>
                        <Image source={avatar} style={[styles.profileAvatar, styles.renameAvatar]} accessible={false} />
                        <Text accessibilityRole="header" style={[styles.emptyText, styles.profileName]}>Edit display name</Text>
                        {!!username && (
                          <Text
                            selectable
                            accessibilityLabel={`Username @${username}`}
                            style={styles.profileUsername}
                          >
                            @{username}
                          </Text>
                        )}
                        <Text style={styles.emptySubtext}>Only you will see this name.</Text>
                      </View>
                      <View style={styles.renameField}>
                        <TextInput
                          keyboardAppearance={mode}
                          accessibilityLabel="Contact name"
                          accessibilityHint={`Maximum ${PROFILE_LIMITS.displayName} characters`}
                          aria-invalid={renameLimit.isOverLimit}
                          autoFocus
                          placeholder={username ? `@${username}` : 'Contact name'}
                          placeholderTextColor={LucidColors.onSurfaceVariant}
                          value={alias}
                          onChangeText={(next) => {
                            if (savingRef.current) return;
                            setAlias(next);
                            if (renameError) setRenameError('');
                          }}
                          onFocus={() => setRenameFocused(true)}
                          onBlur={() => setRenameFocused(false)}
                          returnKeyType="done"
                          onSubmitEditing={() => void saveName()}
                          style={[
                            styles.renameInput,
                            renameFocused && styles.renameInputFocused,
                            renameLimit.isOverLimit && styles.renameInputError,
                          ]}
                        />
                        <View testID="contact-name-supporting-row" style={styles.renameSupportingRow}>
                          <View style={styles.renameSupportingLead}>
                            {renameLimit.isOverLimit && (
                              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.renameFieldError}>
                                {`Display name must be ${PROFILE_LIMITS.displayName} characters or less.`}
                              </Text>
                            )}
                          </View>
                          <Text
                            testID="contact-name-counter"
                            {...(renameLimit.tone === 'hidden'
                              ? HIDDEN_COUNTER_A11Y_PROPS
                              : { accessibilityLabel: renameLimit.counterAccessibilityLabel })}
                            style={[
                              styles.renameCounter,
                              renameLimit.tone === 'warning' && styles.renameCounterWarning,
                              renameLimit.tone === 'error' && styles.renameCounterError,
                            ]}
                          >
                            {renameLimit.counterText}
                          </Text>
                        </View>
                      </View>
                      {!!renameError && (
                        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.renameError}>
                          {renameError}
                        </Text>
                      )}
                    </>
                  ) : (
                    <>
                      <View testID="contact-identity-hero" style={styles.identityHero}>
                        <Image source={avatar} style={styles.profileAvatar} accessible={false} />
                        <View style={styles.profileNameRow}>
                          <Text accessibilityRole="header" style={[styles.emptyText, styles.profileName]}>{chatPartnerName}</Text>
                          <TouchableOpacity
                            accessibilityLabel="Edit display name"
                            accessibilityRole="button"
                            onPress={() => {
                              setAlias(chatPartnerName);
                              setRenameError('');
                              setRenameFocused(false);
                              setActiveModal('rename');
                            }}
                            style={styles.editName}
                          >
                            <Ionicons name="pencil-outline" size={22} color={LucidColors.onSurfaceVariant} {...DECORATIVE_ICON_PROPS} />
                          </TouchableOpacity>
                        </View>
                        {!!username && (
                          <Text
                            selectable
                            accessibilityLabel={`Username @${username}`}
                            style={styles.profileUsername}
                          >
                            @{username}
                          </Text>
                        )}
                      </View>

                      <View testID="contact-messaging-section" style={styles.profileSection}>
                        <Text accessibilityRole="header" style={styles.sectionHeader}>Messaging</Text>
                        <View style={styles.sectionCard}>
                          {connectionNotice ?? (
                            blockState === 'blocked' ? (
                              <Text
                                testID="contact-blocked-grant-status"
                                accessibilityLiveRegion="polite"
                                style={styles.blockedGrantStatus}
                              >
                                Blocked — unblock to manage messaging permissions.
                              </Text>
                            ) : (
                              <DeliveryGrantControl
                                key={`${peer}:${grantRefreshKey}`}
                                peer={peer}
                                contactName={chatPartnerName}
                                showRequestPermission={effectiveShowRequestPermission}
                                onReadGrant={onReadGrant}
                                onSetGrant={handleSetGrant}
                                onReadProtection={onReadProtection}
                                onRequestDelivery={onRequestDelivery}
                              />
                            )
                          )}
                        </View>
                      </View>

                      <View testID="contact-security-section" style={styles.profileSection}>
                        <Text accessibilityRole="header" style={styles.sectionHeader}>Privacy and security</Text>
                        <TouchableOpacity
                          testID="profile-verify-safety-number"
                          accessible
                          accessibilityRole="button"
                          accessibilityLabel="Verify safety number"
                          accessibilityHint={safetyStatusText}
                          activeOpacity={0.8}
                          onPress={() => {
                            if (Platform.OS === 'ios') {
                              pendingIdentityOpenRef.current = true;
                              setActiveModal(null);
                            } else {
                              setActiveModal(null);
                              setIdentityModalOpen(true);
                            }
                          }}
                          style={styles.safetyRow}
                        >
                          <View style={styles.safetyIconBadge} {...DECORATIVE_ICON_PROPS}>
                            <Ionicons
                              name={safetyShieldIcon}
                              size={18}
                              color={safetyShieldColor}
                              {...DECORATIVE_ICON_PROPS}
                            />
                          </View>
                          <View style={styles.safetyRowCopy}>
                            <Text style={styles.safetyRowTitle}>Verify safety number</Text>
                            <Text style={[styles.safetyRowSubtitle, { color: safetyStatusColor }]}>
                              {safetyStatusText}
                            </Text>
                          </View>
                          <Ionicons
                            name="chevron-forward"
                            size={18}
                            color={LucidColors.onSurfaceVariant}
                            {...DECORATIVE_ICON_PROPS}
                          />
                        </TouchableOpacity>
                      </View>

                      {hasDangerActions && (
                        <View testID="contact-danger-section" style={[styles.profileSection, styles.dangerSection]}>
                          <Text accessibilityRole="header" style={styles.sectionHeader}>Danger zone</Text>
                          {showBlockDanger && (
                            <View testID="contact-danger-zone" style={styles.dangerZone}>
                              {blockState === 'idle' || blockState === 'loading' ? (
                                <Text accessibilityLiveRegion="polite" style={styles.dangerStatus}>
                                  Checking block status…
                                </Text>
                              ) : blockState === 'unsupported' ? (
                                <Text accessibilityLiveRegion="polite" style={styles.dangerStatus}>
                                  Blocking is not available on this relay.
                                </Text>
                              ) : blockState === 'unknown' ? (
                                <>
                                  <Text
                                    accessibilityRole="alert"
                                    accessibilityLiveRegion="polite"
                                    style={[styles.dangerStatus, styles.dangerError]}
                                  >
                                    Could not confirm block status.
                                  </Text>
                                  <ActionButton
                                    variant="secondary"
                                    label="Check block status again"
                                    onPress={() => void loadBlockState()}
                                  />
                                </>
                              ) : blockState === 'blocked' ? (
                                <ActionButton
                                  variant="secondary"
                                  label={`Unblock ${chatPartnerName}`}
                                  onPress={() => openBlockConfirm('confirmUnblock', 'profile')}
                                />
                              ) : (
                                <ActionButton
                                  variant="danger"
                                  icon="block"
                                  label={`Block ${chatPartnerName}`}
                                  onPress={() => openBlockConfirm('confirmBlock', 'profile')}
                                />
                              )}
                            </View>
                          )}
                          {(onClearChat || onDeleteChat) && (
                            <View style={styles.dangerCard}>
                              {onClearChat && (
                                <TouchableOpacity
                                  accessible
                                  accessibilityRole="button"
                                  accessibilityLabel="Clear chat history"
                                  onPress={() => {
                                    setActiveModal(null);
                                    onClearChat();
                                  }}
                                  style={styles.dangerItem}
                                >
                                  <Text style={styles.dangerText}>Clear chat history</Text>
                                </TouchableOpacity>
                              )}
                              {onClearChat && onDeleteChat && <View style={styles.dangerDivider} />}
                              {onDeleteChat && (
                                <TouchableOpacity
                                  accessible
                                  accessibilityRole="button"
                                  accessibilityLabel="Delete chat"
                                  onPress={() => {
                                    setActiveModal(null);
                                    onDeleteChat();
                                  }}
                                  style={styles.dangerItem}
                                >
                                  <Text style={styles.dangerText}>Delete chat</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          )}
                        </View>
                      )}
                    </>
                  )}
                  {activeModal === 'rename' ? (
                    <View style={styles.renameActions}>
                      <TouchableOpacity
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel="Cancel"
                        accessibilityState={{ disabled: saving, busy: saving }}
                        aria-busy={saving}
                        disabled={saving}
                        onPress={closeProfile}
                        style={styles.profileAction}
                      >
                        <Text style={styles.emptySubtext}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel="Save"
                        accessibilityState={{ disabled: renameSaveDisabled, busy: saving }}
                        aria-busy={saving}
                        disabled={renameSaveDisabled}
                        onPress={() => void saveName()}
                        style={styles.profileAction}
                      >
                        <Text style={[styles.modalAction, (!alias.trim() || renameLimit.isOverLimit) && { opacity: 0.5 }]}>Save</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity accessibilityRole="button" onPress={closeProfile} style={styles.profileAction}>
                      <Text style={styles.modalAction}>Close</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </PrivacyModal>

      {/* ── Message Actions Modal ─────────────────────────────────────────── */}
      <PrivacyModal
        visible={currentActionMessage !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setActionMessage(null)}
      >
        <View
          style={[styles.actionOverlay, { paddingBottom: Math.max(16, insets.bottom + 8) }]}
          accessibilityViewIsModal
          onAccessibilityEscape={() => setActionMessage(null)}
        >
          {Platform.OS === 'web' ? (
            <View
              aria-hidden
              style={styles.actionBackdrop}
              onStartShouldSetResponder={() => true}
              onResponderRelease={() => setActionMessage(null)}
            />
          ) : (
            <Pressable
              accessible
              accessibilityRole="button"
              focusable={false}
              tabIndex={-1}
              style={styles.actionBackdrop}
              accessibilityLabel="Close actions"
              onPress={() => setActionMessage(null)}
            />
          )}
          {currentActionMessage && (
            <View style={styles.actionSheet}>
              <ScrollView bounces={false}>
                {!currentActionMessage.photo && (
                  <>
                    <TouchableOpacity
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel="Copy text"
                      style={styles.actionItem}
                      onPress={() => void handleCopy(currentActionMessage)}
                    >
                      <Ionicons name="copy-outline" size={20} color={LucidColors.onSurface} {...DECORATIVE_ICON_PROPS} />
                      <Text style={styles.actionText}>Copy text</Text>
                    </TouchableOpacity>
                    <View style={styles.actionDivider} />
                  </>
                )}
                {!heldDraft && (
                  <>
                    <TouchableOpacity
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel="Reply"
                      style={styles.actionItem}
                      onPress={() => handleReply(currentActionMessage)}
                    >
                      <Ionicons name="arrow-undo-outline" size={20} color={LucidColors.onSurface} {...DECORATIVE_ICON_PROPS} />
                      <Text style={styles.actionText}>Reply</Text>
                    </TouchableOpacity>
                    <View style={styles.actionDivider} />
                  </>
                )}
                {onDeleteMessage && (
                  <>
                    <TouchableOpacity
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={deleteLabel}
                      style={styles.actionItem}
                      onPress={() => void handleDelete(currentActionMessage)}
                    >
                      <Ionicons name="trash-outline" size={20} color={LucidColors.errorText} {...DECORATIVE_ICON_PROPS} />
                      <Text style={[styles.actionText, styles.actionDestructive]}>{deleteLabel}</Text>
                    </TouchableOpacity>
                    <View style={styles.actionDivider} />
                  </>
                )}
                <TouchableOpacity
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Cancel"
                  style={styles.actionCancelItem}
                  onPress={() => setActionMessage(null)}
                >
                  <Text style={styles.actionCancelText}>Cancel</Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
          )}
        </View>
      </PrivacyModal>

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
        {replyingTo && (
          <View style={styles.replyPreviewBar}>
            <View style={styles.replyPreviewContent}>
              <Text numberOfLines={1} accessibilityLiveRegion="polite" style={styles.replyPreviewAuthor}>
                Replying to {resolveReplyAuthor(replyingTo, true, chatPartnerName)}
              </Text>
              <Text numberOfLines={1} style={styles.replyPreviewSnippet}>
                {replyingTo.snippet}
              </Text>
            </View>
            <TouchableOpacity
              accessible
              accessibilityLabel="Cancel reply"
              accessibilityRole="button"
              hitSlop={TOUCH_TARGET_HIT_SLOP}
              onPress={() => setReplyingTo(null)}
              style={styles.replyPreviewClose}
            >
              <Ionicons name="close" size={20} color={LucidColors.onSurfaceVariant} {...DECORATIVE_ICON_PROPS} />
            </TouchableOpacity>
          </View>
        )}
        <View style={styles.inputBarInner}>
          <View style={styles.attachButton}>
            <PhotoAction
              label="Choose a photo"
              busyColor={LucidColors.primary}
              disabled={photoDisabled || previewPhoto !== null}
              onPress={handleChoosePhoto}
              onError={(error) => error instanceof PhotoAccessError
                ? 'Access to the selected photo was denied. Choose a photo you can open.'
                : 'Could not send this photo. Try again or choose another still image.'}
            >
              <View {...DECORATIVE_ICON_PROPS}>
                <Icon
                  name="image"
                  size={24}
                  color={photoDisabled || previewPhoto !== null ? LucidColors.outline : LucidColors.primary}
                />
              </View>
            </PhotoAction>
          </View>
          <TextInput
            ref={inputRef}
            keyboardAppearance={mode}
            accessibilityLabel="Message"
            style={styles.input}
            placeholder="Type a message..."
            placeholderTextColor={LucidColors.onSurfaceVariant}
            value={heldDraft?.text ?? message}
            editable={!heldDraft}
            onChangeText={setMessage}
            multiline
            maxLength={2000}
          />
          <TouchableOpacity
            accessible
            accessibilityLabel="Send message"
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSend }}
            onPress={handleSend}
            activeOpacity={0.85}
            disabled={!canSend}
          >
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
              <Ionicons name="send" size={18} color={!canSend ? LucidColors.onSurfaceVariant : LucidColors.onAction} {...DECORATIVE_ICON_PROPS} />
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
        caption={viewerPhoto?.caption}
        onClose={() => setViewerPhoto(null)}
      />
      <PhotoPreviewModal
        visible={previewPhoto !== null}
        base64={previewPhoto}
        disabled={photoDisabled}
        onClose={() => setPreviewPhoto(null)}
        onSend={handleSendPhoto}
      />
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles((LucidColors) => {
  const warningColor = LucidColors === palettes.light ? INPUT_WARNING_COLORS.light : INPUT_WARNING_COLORS.dark;
  return StyleSheet.create({
  safetyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    minHeight: 56,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 16,
    gap: 10,
    backgroundColor: LucidColors.surfaceContainerHigh,
  },
  safetyIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    backgroundColor: LucidColors.surfaceContainerHighest,
  },
  safetyRowCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  safetyRowTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.onSurface,
  },
  safetyRowSubtitle: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: LucidFonts.interMedium,
  },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  modalKeyboardContainer: { flex: 1 },
  modalContent: { flexGrow: 1, justifyContent: 'center', padding: 16 },
  renameModalContent: { justifyContent: 'flex-start' },
  modalAction: { color: LucidColors.primary, fontFamily: LucidFonts.interSemiBold },
  profileCard: { width: '100%', maxWidth: 440, alignSelf: 'center', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 24, gap: 16, borderRadius: 24, backgroundColor: LucidColors.surfaceContainerLow },
  identityHero: { alignSelf: 'stretch', alignItems: 'center', gap: 4 },
  profileAvatar: { width: 88, height: 88, borderRadius: 44, marginBottom: 4 },
  renameAvatar: { width: 60, height: 60, borderRadius: 30 },
  profileNameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  profileName: { flexShrink: 1, textAlign: 'center', fontSize: 22 },
  profileUsername: {
    fontSize: 15,
    lineHeight: 20,
    fontFamily: LucidFonts.interMedium,
    color: LucidColors.onSurfaceVariant,
    textAlign: 'center',
  },
  profileSection: { alignSelf: 'stretch', gap: 8 },
  sectionHeader: {
    fontSize: 12,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 1.1,
    paddingHorizontal: 4,
  },
  sectionCard: {
    alignSelf: 'stretch',
    padding: 16,
    gap: 10,
    borderRadius: 16,
    backgroundColor: LucidColors.surfaceContainer,
    borderWidth: 1,
    borderColor: LucidColors.outlineVariant,
  },
  dangerSection: { marginTop: 4 },
  dangerCard: {
    alignSelf: 'stretch',
    borderRadius: 16,
    backgroundColor: LucidColors.surfaceContainer,
    borderWidth: 1,
    borderColor: LucidColors.outlineVariant,
    overflow: 'hidden',
  },
  dangerItem: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: 'center',
  },
  dangerText: {
    fontSize: 15,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.errorText,
    textAlign: 'center',
  },
  dangerDivider: {
    height: StyleSheet.hairlineWidth ?? 1,
    backgroundColor: LucidColors.outlineVariant,
  },
  editName: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  profileAction: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
  renameField: {
    alignSelf: 'stretch',
    gap: 4,
  },
  renameInput: {
    width: '100%',
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: LucidColors.outline,
    backgroundColor: LucidColors.surface,
    fontSize: 16,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
  },
  renameInputFocused: {
    borderColor: LucidColors.primary,
  },
  renameInputError: {
    borderColor: LucidColors.errorText,
  },
  renameSupportingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 20,
  },
  renameSupportingLead: {
    flex: 1,
    flexShrink: 1,
  },
  renameFieldError: {
    ...LucidTypeScale.bodyMdMedium,
    color: LucidColors.errorText,
  },
  renameCounter: {
    ...LucidTypeScale.bodyMd,
    color: LucidColors.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 0,
  },
  renameCounterWarning: {
    fontFamily: LucidFonts.interMedium,
    color: warningColor,
  },
  renameCounterError: {
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.errorText,
  },
  renameActions: { flexDirection: 'row', gap: 8 },
  renameError: { ...LucidTypeScale.bodyMdMedium, color: LucidColors.errorText },

  blockedBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: LucidColors.surfaceContainerLow,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: LucidColors.outlineVariant,
  },
  blockedBannerTextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    flexGrow: 1,
    minWidth: 0,
  },
  blockedBannerText: {
    flexShrink: 1,
    ...LucidTypeScale.bodyMd,
    color: LucidColors.onSurfaceVariant,
  },
  blockedBannerButton: {
    minHeight: 44,
    paddingHorizontal: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  blockedBannerAction: {
    color: LucidColors.primary,
    fontFamily: LucidFonts.interSemiBold,
    fontSize: 14,
  },
  blockedGrantStatus: {
    ...LucidTypeScale.bodyMd,
    color: LucidColors.onSurfaceVariant,
    textAlign: 'center',
  },
  dangerZone: {
    alignSelf: 'stretch',
    alignItems: 'stretch',
    marginTop: 8,
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: LucidColors.outlineVariant,
    gap: 8,
  },
  dangerStatus: {
    ...LucidTypeScale.bodyMd,
    color: LucidColors.onSurfaceVariant,
    textAlign: 'center',
  },
  dangerError: {
    color: LucidColors.errorText,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    padding: 24,
    gap: 16,
    borderRadius: 20,
    backgroundColor: LucidColors.surfaceContainerLow,
  },
  confirmTitle: {
    fontSize: 20,
    lineHeight: 26,
    fontFamily: LucidFonts.manropeBold,
    color: LucidColors.onSurface,
  },
  confirmBody: {
    ...LucidTypeScale.bodyMd,
    color: LucidColors.onSurfaceVariant,
  },
  confirmError: {
    ...LucidTypeScale.bodyMd,
    color: LucidColors.errorText,
  },

  actionOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
    padding: 16,
  },
  actionBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  actionSheet: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '85%',
    alignSelf: 'center',
    borderRadius: 20,
    backgroundColor: LucidColors.surfaceContainerLow,
    overflow: 'hidden',
  },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  actionText: {
    flexShrink: 1,
    fontSize: 16,
    fontFamily: LucidFonts.interMedium,
    color: LucidColors.onSurface,
  },
  actionDestructive: {
    color: LucidColors.errorText,
  },
  actionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: LucidColors.outlineVariant,
  },
  actionCancelItem: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  actionCancelText: {
    fontSize: 16,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.onSurfaceVariant,
  },

  replyQuote: {
    borderLeftWidth: 3,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginBottom: 6,
  },
  sentReplyQuote: {
    borderLeftColor: LucidColors.onAction,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  pendingReplyQuote: { backgroundColor: 'rgba(255, 255, 255, 0.08)' },
  failedReplyQuote: { backgroundColor: 'rgba(0, 0, 0, 0.20)' },
  receivedReplyQuote: {
    borderLeftColor: LucidColors.primaryDim,
    backgroundColor: 'rgba(0, 0, 0, 0.06)',
  },
  replyQuoteAuthor: {
    fontSize: 12,
    fontFamily: LucidFonts.interSemiBold,
  },
  sentReplyAuthor: {
    color: LucidColors.onAction,
  },
  receivedReplyAuthor: {
    color: LucidColors.onReceivedReplyQuote,
  },
  replyQuoteSnippet: {
    fontSize: 13,
    fontFamily: LucidFonts.interRegular,
    opacity: 0.85,
  },

  replyPreviewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 8,
    paddingLeft: 10,
    paddingVertical: 6,
    borderLeftWidth: 3,
    borderLeftColor: LucidColors.primary,
    borderRadius: 8,
    backgroundColor: LucidColors.surfaceContainerHigh,
    minHeight: REPLY_PREVIEW_HEIGHT - 8,
  },
  replyPreviewContent: {
    flex: 1,
    minWidth: 0,
    marginEnd: 8,
    justifyContent: 'center',
  },
  replyPreviewAuthor: {
    fontSize: 12,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.primary,
  },
  replyPreviewSnippet: {
    fontSize: 13,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurfaceVariant,
  },
  replyPreviewClose: {
    width: 44,
    height: 44,
    minWidth: 44,
    minHeight: 44,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },

  messageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  sentRow: {
    justifyContent: 'flex-end',
  },
  receivedRow: {
    justifyContent: 'flex-start',
  },
  messageOptionsButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    opacity: 0.7,
  },
  messageRowGutter: {
    flex: 1,
    minWidth: 0,
    alignSelf: 'stretch',
  },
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
  // Inside a reply bubble the sibling body Pressable already sits within the bubble's padding.
  replySentMeta: { position: 'absolute', right: 0, bottom: 0 },
  statusCaption: { fontSize: 11 },
  metaSpacer: { fontSize: 11 },
  sentBubble: {
    marginRight: '5%',
    borderBottomRightRadius: 0,
  },
  receivedBubble: {
    marginLeft: '5%',
    borderBottomLeftRadius: 0,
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
  reviewOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  reviewScroll: {
    flexGrow: 0,
    flexShrink: 1,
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
  errorOverlay: {
    backgroundColor: LucidColors.surface,
  },
  loadErrorText: {
    color: LucidColors.errorText,
    paddingHorizontal: 24,
  },
  retryLoadButton: {
    marginTop: 8,
    minHeight: 44,
    minWidth: 88,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: LucidColors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryLoadLabel: {
    fontSize: 15,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.primary,
  },
  loadingState: {
    flex: 1,
    alignSelf: 'stretch',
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
  copyToast: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: LucidColors.outlineVariant,
  },
  copyToastText: {
    fontSize: 13,
    fontFamily: LucidFonts.interMedium,
    color: LucidColors.onSurface,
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
    borderColor: LucidColors === palettes.dark ? LucidColors.onSurfaceVariant : LucidColors.outline,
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
});
