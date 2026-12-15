import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { qrMatrix, qrPath } from './qr';
import { radius } from './theme';

/** QR code, dark on white in both themes (scanners expect it), with its quiet zone. */
export function QrCode({ value, size = 240 }: { value: string; size?: number }) {
  const { n, d } = useMemo(() => {
    const m = qrMatrix(value);
    return { n: m.length, d: qrPath(m) };
  }, [value]);
  const quiet = 4;
  return (
    <View style={{ alignSelf: 'center', borderRadius: radius.md, overflow: 'hidden' }} accessibilityRole="image">
      <Svg width={size} height={size} viewBox={`${-quiet} ${-quiet} ${n + 2 * quiet} ${n + 2 * quiet}`}>
        <Rect x={-quiet} y={-quiet} width={n + 2 * quiet} height={n + 2 * quiet} fill="#FFFFFF" />
        <Path d={d} fill="#000000" />
      </Svg>
    </View>
  );
}
