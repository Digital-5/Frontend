import { AntDesign, Ionicons, Entypo, MaterialIcons, MaterialCommunityIcons, Feather } from '@expo/vector-icons';
import { getIcon, type IconName } from '../theme/icons';

type IconProps = {
  name: IconName;
  size?: number;
  color?: string;
  accessibilityLabel?: string;
};

export default function Icon({ name, size = 24, color = '#000', accessibilityLabel }: IconProps) {
  const iconConfig = getIcon(name);
  const { library, name: iconName } = iconConfig;
  const a11yProps = accessibilityLabel
    ? { accessible: true, accessibilityLabel }
    : {
        accessible: false,
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants' as const,
        'aria-hidden': true,
      };
  const props = { size, color, name: iconName as any, ...a11yProps };

  switch (library) {
    case 'Ionicons':
      return <Ionicons {...props} />;
    case 'Entypo':
      return <Entypo {...props} />;
    case 'MaterialIcons':
      return <MaterialIcons {...props} />;
    case 'AntDesign':
      return <AntDesign {...props} />;
    case 'Feather':
      return <Feather {...props} />;
    case 'MaterialCommunityIcons':
      return <MaterialCommunityIcons {...props} />;
    
  }
  // Fallback if library not matched
  return null;
}
