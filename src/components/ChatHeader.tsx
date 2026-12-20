import { View, Text, TouchableOpacity, StyleSheet, ImageSourcePropType, Image } from 'react-native';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import LucidColors from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';

type ChatHeaderProps = {
  profilePicture: ImageSourcePropType;
  chatPartnerName: string;
  username?: string;
  onBack: () => void;
  onOpenProfile: () => void;
  onRename: () => void;
  topInset?: number;
};

const HEADER_CONTENT_HEIGHT = 60;

export default function ChatHeader({
  profilePicture,
  chatPartnerName,
  username,
  onBack,
  onOpenProfile,
  onRename,
  topInset = 0,
}: ChatHeaderProps) {
  return (
    <BlurView
      intensity={50}
      tint="dark"
      style={[
        styles.container,
        {
          height: topInset + HEADER_CONTENT_HEIGHT,
          paddingTop: topInset,
          backgroundColor: 'rgba(37, 34, 63, 0.65)',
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

        <TouchableOpacity accessibilityLabel="Rename contact" onPress={onRename} style={styles.moreButton} activeOpacity={0.7}>
          <Ionicons name="pencil-outline" size={22} color={LucidColors.onSurfaceVariant} />
        </TouchableOpacity>
      </View>
    </BlurView>
  );
}

const styles = StyleSheet.create({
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
  moreButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
