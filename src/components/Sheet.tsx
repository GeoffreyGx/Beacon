// Minimal cross-platform modal: centred card on wide screens, bottom sheet on phones.
import { useEffect, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { makeStyles } from '../lib/theme';
import { t } from '../lib/i18n';

/** `avoidKeyboard`: lift the sheet above the keyboard (sheets with a text field). */
type Props = { visible: boolean; onClose: () => void; children: ReactNode; avoidKeyboard?: boolean };

/** Height of the on-screen keyboard while `enabled` (0 when hidden). */
function useKeyboardHeight(enabled: boolean) {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [enabled]);
  return enabled ? height : 0;
}

/**
 * Open / close animation, 0 (hidden) → 1 (shown). The modal stays mounted until the closing
 * animation ends. Animated here rather than by the Modal (`animationType="slide"` also slides
 * the backdrop): the dim fades in place while the card slides up.
 */
function usePresence(visible: boolean) {
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!mounted) return;
    const anim = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: visible ? 300 : 220,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
    return () => anim.stop();
  }, [visible, mounted, progress]);
  return { mounted, progress };
}

export function Sheet({ visible, onClose, children, avoidKeyboard }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = width >= 768;
  const styles = useStyles();
  const keyboard = useKeyboardHeight(!!avoidKeyboard && visible);
  // iOS: KeyboardAvoidingView lifts the sheet. Android: the modal window isn't resized
  // for the keyboard (the sheet would stay behind it), so pad it by the keyboard height.
  const androidKeyboard = Platform.OS === 'android' ? keyboard : 0;
  // Keep the whole sheet on screen above the keyboard (its list shrinks).
  const maxHeight = height - keyboard - insets.top - 16;
  const { mounted, progress } = usePresence(visible);
  // Phones: the sheet slides up from below the screen. Wide screens: the card fades and grows a little.
  const cardMotion = wide
    ? { opacity: progress, transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] }) }] }
    : { transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }] };

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, { opacity: progress }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.close')} />
      </Animated.View>
      <KeyboardAvoidingView
        pointerEvents="box-none"
        style={[
          styles.container,
          wide ? styles.center : styles.bottom,
          androidKeyboard > 0 && { paddingBottom: androidKeyboard },
        ]}
        behavior={avoidKeyboard && Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={!!avoidKeyboard && Platform.OS === 'ios'}
      >
        <Animated.View
          style={[
            styles.card,
            cardMotion,
            avoidKeyboard && { maxHeight },
            wide ? styles.cardWide : [styles.cardSheet, { paddingBottom: keyboard > 0 ? 12 : insets.bottom + 12 }],
          ]}
        >
          {children}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { backgroundColor: c.backdrop },
  container: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: 16 },
  bottom: { justifyContent: 'flex-end' },
  card: { backgroundColor: c.bg, padding: 12 },
  cardWide: { width: 360, maxWidth: '100%', borderRadius: 12 },
  cardSheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16 },
}));
