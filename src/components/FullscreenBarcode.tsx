// Full-screen barcode for scanners: white background, screen at max brightness
// while it is shown (restored on close and whenever the app leaves the foreground).
import { useEffect, useState } from 'react';
import { AppState, Image, Modal, Platform, Pressable, StatusBar, Text, useWindowDimensions, View } from 'react-native';
import * as Brightness from 'expo-brightness';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './Icon';
import { t } from '../lib/i18n';

/** Screen at full brightness while `active` (restored on close and when the app leaves the foreground). */
export function useMaxBrightness(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let previous: number | null = null;
    const raise = async () => {
      try {
        previous ??= await Brightness.getBrightnessAsync();
        await Brightness.setBrightnessAsync(1);
      } catch {}
    };
    const restore = async () => {
      try {
        // Android: drop the per-screen override. iOS: the change is global until lock, so put the old value back.
        if (Platform.OS === 'android') await Brightness.restoreSystemBrightnessAsync();
        else if (previous !== null) await Brightness.setBrightnessAsync(previous);
        previous = null;
      } catch {}
    };
    raise();
    const sub = AppState.addEventListener('change', (s) => (s === 'active' ? raise() : restore()));
    return () => {
      sub.remove();
      restore();
    };
  }, [active]);
}

/** The barcode image given by the university (`uri`), as large as fits, on white. */
export function FullscreenBarcode({ uri, visible, onClose }: { uri: string; visible: boolean; onClose: () => void }) {
  useMaxBrightness(visible);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Width / height of the image, known once it has loaded.
  const [ratio, setRatio] = useState(2.5);
  // Keep a white quiet zone around the bars.
  const maxW = Math.min(width - 64, 640);
  const maxH = height - insets.top - insets.bottom - 160;
  const imgW = Math.min(maxW, maxH * ratio);

  return (
    <Modal
      visible={visible}
      animationType="fade"
      presentationStyle="fullScreen"
      // iOS modals are portrait-only unless told otherwise: follow the app (landscape included).
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={onClose}
    >
      <StatusBar hidden />
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={t('card.closeBarcode')}
        style={{ flex: 1, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}
      >
        <View style={{ position: 'absolute', top: insets.top + 12, right: insets.right + 16 }}>
          <Icon name="close-line" size={28} color="#6b7280" />
        </View>
        <Image
          source={{ uri }}
          style={{ width: imgW, height: imgW / ratio }}
          resizeMode="contain"
          onLoad={(e) => {
            const { width: w, height: h } = e.nativeEvent.source;
            if (w > 0 && h > 0) setRatio(w / h);
          }}
        />
        <Text style={{ fontSize: 13, color: '#6b7280', position: 'absolute', bottom: insets.bottom + 24 }}>
          {t('card.tapToClose')}
        </Text>
      </Pressable>
    </Modal>
  );
}
