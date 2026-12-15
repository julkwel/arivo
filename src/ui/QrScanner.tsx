import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef } from 'react';
import { Platform, View } from 'react-native';
import { useApp } from '../state/AppProvider';
import { AppText, Button } from './components';
import { radius, space } from './theme';

/** The web scans through BarcodeDetector: Chrome on Android has it, Safari on iPhone does not. */
const canScan = Platform.OS !== 'web' || (typeof window === 'object' && 'BarcodeDetector' in window);

/** Camera scanning QR codes; `onScan` gets each new text (a wrong code can be scanned again). */
export function QrScanner({ onScan }: { onScan: (text: string) => void }) {
  const { t, theme } = useApp();
  const [permission, request] = useCameraPermissions();
  const last = useRef<string | null>(null);

  useEffect(() => {
    if (canScan && permission && !permission.granted && permission.canAskAgain) void request();
  }, [permission, request]);

  if (!canScan) return <AppText muted>{t.family.noScanner}</AppText>;
  if (!permission) return null;
  if (!permission.granted) {
    return (
      <View style={{ gap: space.sm }}>
        <AppText muted>{t.family.cameraDenied}</AppText>
        {permission.canAskAgain ? <Button kind="secondary" label={t.family.scan} icon="camera-outline" onPress={() => void request()} /> : null}
      </View>
    );
  }
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ aspectRatio: 1, borderRadius: radius.md, overflow: 'hidden', backgroundColor: theme.surfaceAlt }}>
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            if (data === last.current) return;
            last.current = data;
            onScan(data);
          }}
        />
      </View>
      <AppText variant="caption" muted>
        {t.family.scanHint}
      </AppText>
    </View>
  );
}
