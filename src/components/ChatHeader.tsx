import { View, Text, TouchableOpacity, StyleSheet, ImageSourcePropType, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';

export type IdentityStatus = 'verified' | 'unverified' | 'required';

type ChatHeaderProps = {
  profilePicture: ImageSourcePropType;
  chatPartnerName: string;
  username?: string;
  onBack: () => void;
  onOpenProfile: () => void;
  topInset?: number;
  identityStatus?: IdentityStatus;
  onPressIdentity?: () => void;
  onHeightChange?: (height: number) => void;
};

const HEADER_CONTENT_HEIGHT = 60;

const DECORATIVE_ICON_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
  'aria-hidden': true,
} as const;

type ShieldConfig = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
};

const IDENTITY_SHIELD: Record<IdentityStatus, ShieldConfig> = {
  verified: {
    icon: 'shield-checkmark',
    label: 'Identity verified — compare security codes',
  },
  unverified: {
    icon: 'shield-outline',
    label: 'Identity unverified — compare security codes',
  },
  required: {
    icon: 'shield',
    label: 'Security code verification required — compare security codes',
  },
};

export default function ChatHeader({
  profilePicture,
  chatPartnerName,
  username,
  onBack,
  onOpenProfile,
  topInset = 0,
  identityStatus,
  onPressIdentity,
  onHeightChange,
}: ChatHeaderProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const leftInset = insets.left ?? 0;
  const rightInset = insets.right ?? 0;
  const shield = identityStatus ? IDENTITY_SHIELD[identityStatus] : null;
  const shieldColor = identityStatus === 'verified'
    ? LucidColors.tertiaryText
    : identityStatus === 'required'
      ? LucidColors.errorText
      : LucidColors.onSurfaceVariant;
  return (
    <BlurView
      intensity={50}
      tint={mode}
      onLayout={onHeightChange ? (e) => {
        const next = Math.ceil(e.nativeEvent.layout.height);
        if (next > 0) onHeightChange(next);
      } : undefined}
      style={[
        styles.container,
        {
          minHeight: topInset + HEADER_CONTENT_HEIGHT,
          paddingTop: topInset,
          paddingLeft: leftInset,
          paddingRight: rightInset,
          backgroundColor: LucidColors.glassSurface,
        },
      ]}
    >
      <View style={styles.inner}>
        {/* Back button */}
        <TouchableOpacity
          accessible
          accessibilityRole="button"
          accessibilityLabel="Back to chats"
          onPress={onBack}
          style={styles.backButton}
          activeOpacity={0.7}
        >
          <Ionicons name="chevron-back" size={26} color={LucidColors.onSurface} {...DECORATIVE_ICON_PROPS} />
        </TouchableOpacity>

        <TouchableOpacity
          accessible
          accessibilityRole="button"
          accessibilityLabel={`View profile for ${chatPartnerName}`}
          onPress={onOpenProfile}
          style={styles.profileArea}
          activeOpacity={0.7}
        >
          <Image source={profilePicture} style={styles.avatar} accessible={false} />
          <View style={styles.chatInfo}>
            <Text style={styles.name} numberOfLines={1} ellipsizeMode="tail">{chatPartnerName}</Text>
            {username && username !== chatPartnerName && (
              <Text style={styles.username} numberOfLines={1} ellipsizeMode="tail">@{username}</Text>
            )}
          </View>
        </TouchableOpacity>

        {shield && onPressIdentity && (
          <TouchableOpacity
            accessible
            accessibilityRole="button"
            accessibilityLabel={shield.label}
            onPress={onPressIdentity}
            style={[styles.identityButton, identityStatus === 'required' && styles.identityButtonRequired]}
            activeOpacity={0.7}
          >
            <View style={styles.identityIconWrap} {...DECORATIVE_ICON_PROPS}>
              <Ionicons name={shield.icon} size={22} color={shieldColor} {...DECORATIVE_ICON_PROPS} />
              {identityStatus === 'required' && (
                <View style={styles.requiredBadge} {...DECORATIVE_ICON_PROPS}>
                  <Ionicons name="alert-circle" size={13} color={LucidColors.errorText} {...DECORATIVE_ICON_PROPS} />
                </View>
              )}
            </View>
          </TouchableOpacity>
        )}
      </View>
    </BlurView>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  inner: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  backButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  profileArea: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 4,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    flexShrink: 0,
  },
  chatInfo: {
    flex: 1,
    gap: 2,
  },
  name: {
    fontSize: 18,
    fontFamily: LucidFonts.manropeSemiBold,
    color: LucidColors.onSurface,
    letterSpacing: -0.2,
  },
  username: {
    fontSize: 12,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurfaceVariant,
  },
  identityButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  identityButtonRequired: {
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: LucidColors.errorText,
  },
  identityIconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  requiredBadge: {
    position: 'absolute',
    right: -4,
    bottom: -3,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: LucidColors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
