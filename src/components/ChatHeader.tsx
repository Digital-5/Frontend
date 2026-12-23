import { View, Text, TouchableOpacity, StyleSheet, ImageSourcePropType, Image } from 'react-native';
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
};

const HEADER_CONTENT_HEIGHT = 60;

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
}: ChatHeaderProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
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
      style={[
        styles.container,
        {
          height: topInset + HEADER_CONTENT_HEIGHT,
          paddingTop: topInset,
          backgroundColor: LucidColors.glassSurface,
        },
      ]}
    >
      <View style={styles.inner}>
        {/* Back button */}
        <TouchableOpacity accessibilityLabel="Back to chats" onPress={onBack} style={styles.backButton} activeOpacity={0.7}>
          <Ionicons name="chevron-back" size={26} color={LucidColors.onSurface} />
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`View profile for ${chatPartnerName}`}
          onPress={onOpenProfile}
          style={styles.profileArea}
          activeOpacity={0.7}
        >
          <Image source={profilePicture} style={styles.avatar} />
          <View style={styles.chatInfo}>
            <Text style={styles.name} numberOfLines={1}>{chatPartnerName}</Text>
            {username && username !== chatPartnerName && <Text style={styles.username}>@{username}</Text>}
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
            <Ionicons name={shield.icon} size={22} color={shieldColor} />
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
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 4,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  profileArea: {
    flex: 1,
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
}));
