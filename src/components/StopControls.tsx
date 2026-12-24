// Controls shared by the bus widget and the itinerary screen, so both pick stops the same way: a stop button (pin,
// name, chevron → StopPicker) followed by square tool buttons (place, locate, itinerary…), all one height.
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { makeStyles, useAppTheme } from '../lib/theme';
import { Icon, type IconName } from './Icon';

/** Height of a stop row: the stop button and the tool buttons next to it. */
export const TOOL_SIZE = 38;

/** A row: stop button first, tool buttons after it. */
export function StopRow({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.row}>{children}</View>;
}

export function StopButton({
  label,
  a11y,
  icon = 'map-pin-2-line',
  onPress,
}: {
  label: string;
  a11y: string;
  icon?: IconName;
  onPress: () => void;
}) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({ pressed }) => [styles.stopButton, pressed && styles.pressed]}
    >
      <Icon name={icon} size={16} color={colors.textSecondary} />
      <Text style={styles.stopText} numberOfLines={1}>
        {label}
      </Text>
      <Icon name="arrow-down-s-line" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

export function ToolButton({
  icon,
  label,
  busy = false,
  disabled = false,
  selected = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  busy?: boolean;
  disabled?: boolean;
  /** Highlighted (the itinerary's start is this place). */
  selected?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const { colors } = useAppTheme();
  const color = selected ? colors.inverseText : colors.primary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled, selected }}
      style={({ pressed }) => [
        styles.toolButton,
        selected && styles.toolSelected,
        (pressed || (disabled && !busy)) && styles.pressed,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : <Icon name={icon} size={20} color={color} />}
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stopButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: TOOL_SIZE,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
  },
  stopText: { flex: 1, fontSize: 14, fontWeight: '600', color: c.text },
  toolButton: {
    width: TOOL_SIZE,
    height: TOOL_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
  },
  toolSelected: { backgroundColor: c.inverseBg },
  pressed: { opacity: 0.6 },
}));
