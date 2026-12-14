import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { currencySymbol, type Currency } from '../domain/money';
import { useApp } from '../state/AppProvider';
import { floatingCompact } from './floatingAdd';
import { radius, space } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

type Variant = 'display' | 'hero' | 'title' | 'h2' | 'body' | 'bodyStrong' | 'caption' | 'label';

const VARIANTS: Record<Variant, TextStyle> = {
  display: { fontSize: 44, fontWeight: '300', letterSpacing: -1 },
  hero: { fontSize: 30, fontWeight: '400', letterSpacing: -0.5 },
  title: { fontSize: 24, fontWeight: '600', letterSpacing: -0.3 },
  h2: { fontSize: 17, fontWeight: '600' },
  body: { fontSize: 15 },
  bodyStrong: { fontSize: 15, fontWeight: '600' },
  caption: { fontSize: 13 },
  label: { fontSize: 12, fontWeight: '500', letterSpacing: 0.3 },
};

export function AppText({
  variant = 'body',
  color,
  muted,
  style,
  children,
  numberOfLines,
  adjustsFontSizeToFit,
  onPress,
}: {
  variant?: Variant;
  color?: string;
  muted?: boolean;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
  adjustsFontSizeToFit?: boolean;
  onPress?: () => void;
}) {
  const { theme } = useApp();
  return (
    <Text
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit={adjustsFontSizeToFit}
      onPress={onPress}
      suppressHighlighting
      style={[VARIANTS[variant], { color: color ?? (muted ? theme.textMuted : theme.text) }, style]}
    >
      {children}
    </Text>
  );
}

/** Scrollable screen with safe-area padding. `header` = show a back header. */
export function Screen({
  children,
  title,
  back,
  right,
  floating,
  scroll = true,
  padded = true,
}: {
  children: ReactNode;
  title?: string;
  back?: boolean;
  right?: ReactNode;
  /** Drawn over the content, outside the scroll (e.g. a FloatingButton). */
  floating?: ReactNode;
  scroll?: boolean;
  padded?: boolean;
}) {
  const { theme, t } = useApp();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const header =
    title || back ? (
      <View style={[styles.header, { paddingTop: insets.top + space.sm }]}>
        {back ? (
          <IconButton
            icon="chevron-back"
            label={t.common.back}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          />
        ) : null}
        <AppText variant="title" style={{ flex: 1 }} numberOfLines={1}>
          {title}
        </AppText>
        {right}
      </View>
    ) : (
      <View style={{ height: insets.top }} />
    );
  const content = padded ? { paddingHorizontal: space.lg, paddingBottom: 120 } : { paddingBottom: 120 };
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {header}
      {scroll ? (
        // Edge-to-edge Android no longer resizes the window for the keyboard (adjustResize is
        // ignored): the padding shrinks the list so the focused field scrolls above it.
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
          <ScrollView contentContainerStyle={content} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      ) : (
        <View style={[{ flex: 1 }, padded && { paddingHorizontal: space.lg }]}>{children}</View>
      )}
      {floating}
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const { theme } = useApp();
  const base = [styles.card, { backgroundColor: theme.surface, borderColor: theme.border }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.8 }]}>
      {children}
    </Pressable>
  );
}

export function SectionTitle({ children, action, onAction }: { children: ReactNode; action?: string; onAction?: () => void }) {
  const { theme } = useApp();
  return (
    <View style={styles.sectionTitle}>
      <AppText variant="h2">{children}</AppText>
      {action ? (
        <Pressable onPress={onAction} hitSlop={8}>
          <AppText variant="caption" color={theme.accentText}>
            {action}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  disabled,
  loading,
  style,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useApp();
  const bg = {
    primary: theme.accent,
    secondary: theme.surfaceAlt,
    ghost: 'transparent',
    danger: 'transparent',
  }[kind];
  const fg = {
    primary: theme.onAccent,
    secondary: theme.text,
    ghost: theme.text,
    danger: theme.expense,
  }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 },
        kind === 'danger' && { borderWidth: 1, borderColor: theme.expense },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
      <AppText variant="bodyStrong" color={fg}>
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Filled button floating at the bottom right of a screen (pass it to `Screen floating`).
 * Narrow screens get a round icon only; the label stays for screen readers.
 * The 120 px bottom padding of `Screen` keeps the last row above it.
 */
export function FloatingButton({ label, icon = 'add', onPress }: { label: string; icon?: IconName; onPress: () => void }) {
  const { theme } = useApp();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compact = floatingCompact(width);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.floating,
        compact && styles.floatingCompact,
        { bottom: insets.bottom + space.lg, backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <Ionicons name={icon} size={compact ? 28 : 20} color={theme.onAccent} />
      {compact ? null : (
        <AppText variant="bodyStrong" color={theme.onAccent} numberOfLines={1}>
          {label}
        </AppText>
      )}
    </Pressable>
  );
}

export function IconButton({
  icon,
  onPress,
  color,
  size = 22,
  label,
}: {
  icon: IconName;
  onPress: () => void;
  color?: string;
  size?: number;
  label?: string;
}) {
  const { theme } = useApp();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? icon}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: theme.surface, opacity: pressed ? 0.7 : 1 }]}
    >
      <Ionicons name={icon} size={size} color={color ?? theme.text} />
    </Pressable>
  );
}

/** Amount in minor units of `currency` (main currency by default). */
export function Amount({
  value,
  currency,
  variant = 'bodyStrong',
  color,
  signed,
  style,
}: {
  value: number;
  currency?: Currency;
  variant?: Variant;
  color?: string;
  signed?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const { money } = useApp();
  return (
    <AppText variant={variant} color={color} style={[{ fontVariant: ['tabular-nums'] }, style]} numberOfLines={1}>
      {money.format(value, currency, { signed })}
    </AppText>
  );
}

/** Big balance display: number large, symbol small, like the reference (symbol first in English). */
export function BigAmount({ value, currency, color }: { value: number; currency?: Currency; color?: string }) {
  const { theme, money, lang, prefs } = useApp();
  const symbol = (
    <AppText variant="hero" color={theme.textMuted}>
      {currencySymbol(currency ?? prefs.currency)}
    </AppText>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
      {lang === 'en' ? symbol : null}
      <AppText
        variant="display"
        color={color}
        style={{ fontVariant: ['tabular-nums'], flexShrink: 1 }}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {money.format(value, currency, { bare: true })}
      </AppText>
      {lang === 'en' ? null : symbol}
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  colors,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  colors?: Partial<Record<T, string>>;
}) {
  const { theme } = useApp();
  return (
    <View style={[styles.segmented, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {options.map((o) => {
        const active = o.value === value;
        const activeBg = colors?.[o.value] ?? theme.accent;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, active && { backgroundColor: activeBg }]}
          >
            <AppText variant="bodyStrong" color={active ? (colors?.[o.value] ? '#fff' : theme.onAccent) : theme.textMuted}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  icon,
  color,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  icon?: IconName;
  color?: string;
}) {
  const { theme } = useApp();
  const tint = color ?? theme.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? tint + '26' : theme.surface,
          borderColor: selected ? tint : theme.border,
        },
      ]}
    >
      {icon ? <Ionicons name={icon} size={15} color={selected ? tint : theme.textMuted} /> : null}
      <AppText variant="caption" color={selected ? theme.text : theme.textMuted}>
        {label}
      </AppText>
    </Pressable>
  );
}

export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingVertical: 2 }}>
      {children}
    </ScrollView>
  );
}

export function Wrap({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{children}</View>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <View style={{ gap: space.sm, marginBottom: space.lg }}>
      <AppText variant="label" muted>
        {label.toUpperCase()}
      </AppText>
      {children}
      {hint ? (
        <AppText variant="caption" muted>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

/** PWA: once the keyboard has opened, bring the focused field back into view. */
function revealOnWeb(el: HTMLElement) {
  setTimeout(() => el.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 300);
}

export function Input(props: TextInputProps & { large?: boolean; suffix?: string }) {
  const { theme } = useApp();
  const { large, suffix, style, ...rest } = props;
  return (
    <View style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <TextInput
        placeholderTextColor={theme.textFaint}
        selectionColor={theme.accent}
        style={[
          {
            flex: 1,
            // Web: an <input> keeps its default width otherwise and pushes the suffix out.
            minWidth: 0,
            color: theme.text,
            fontSize: large ? 34 : 16,
            fontWeight: large ? '300' : '400',
            paddingVertical: large ? 8 : 12,
          },
          style,
        ]}
        {...rest}
        onFocus={(e) => {
          rest.onFocus?.(e);
          if (Platform.OS === 'web') revealOnWeb(e.target as unknown as HTMLElement);
        }}
      />
      {suffix ? (
        <AppText variant={large ? 'hero' : 'body'} muted>
          {suffix}
        </AppText>
      ) : null}
    </View>
  );
}

export function SwitchRow({
  label,
  hint,
  value,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const { theme } = useApp();
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText>{label}</AppText>
        {hint ? (
          <AppText variant="caption" muted>
            {hint}
          </AppText>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: theme.accent, false: theme.surfaceAlt }}
        thumbColor="#fff"
      />
    </View>
  );
}

export function ListRow({
  icon,
  label,
  value,
  onPress,
  color,
}: {
  icon: IconName;
  label: string;
  value?: string;
  onPress: () => void;
  color?: string;
}) {
  const { theme } = useApp();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <Ionicons name={icon} size={20} color={color ?? theme.textMuted} />
      <AppText style={{ flex: 1 }} color={color}>
        {label}
      </AppText>
      {value ? (
        <AppText variant="caption" muted>
          {value}
        </AppText>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
    </Pressable>
  );
}

export function Divider() {
  const { theme } = useApp();
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.border,
        marginVertical: space.xs,
      }}
    />
  );
}

export function IconBadge({ icon, color, size = 40 }: { icon: IconName; color: string; size?: number }) {
  return (
    <View style={[styles.iconBadge, { width: size, height: size, backgroundColor: color + '22' }]}>
      <Ionicons name={icon} size={size * 0.48} color={color} />
    </View>
  );
}

export function Empty({
  icon,
  text,
  action,
  onAction,
  actionKind = 'secondary',
}: {
  icon: IconName;
  text: string;
  action?: string;
  onAction?: () => void;
  /** 'primary' when the action is the screen's main way in (nothing else to add with). */
  actionKind?: 'primary' | 'secondary';
}) {
  const { theme } = useApp();
  return (
    <View style={styles.empty}>
      <Ionicons name={icon} size={32} color={theme.textFaint} />
      <AppText muted style={{ textAlign: 'center' }}>
        {text}
      </AppText>
      {action && onAction ? <Button label={action} onPress={onAction} kind={actionKind} icon="add" /> : null}
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  const { theme } = useApp();
  if (!children) return null;
  return (
    <AppText variant="caption" color={theme.expense} style={{ marginBottom: space.md }}>
      {children}
    </AppText>
  );
}

/** Horizontal bar split in coloured segments (like "spent in March" in the reference). */
export function StackBar({ parts, height = 10 }: { parts: { value: number; color: string }[]; height?: number }) {
  const { theme } = useApp();
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  return (
    <View
      style={{
        flexDirection: 'row',
        height,
        borderRadius: height,
        overflow: 'hidden',
        backgroundColor: theme.surfaceAlt,
        gap: 2,
      }}
    >
      {total > 0
        ? parts.filter((p) => p.value > 0).map((p, i) => <View key={i} style={{ flex: p.value / total, backgroundColor: p.color }} />)
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  card: {
    borderRadius: radius.lg,
    padding: space.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sectionTitle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: space.xl,
    marginBottom: space.md,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 52,
    paddingHorizontal: space.xl,
    borderRadius: radius.md,
  },
  floating: {
    position: 'absolute',
    right: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 52,
    maxWidth: 280,
    paddingHorizontal: space.xl,
    borderRadius: 26,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  floatingCompact: { width: 56, height: 56, borderRadius: 28, paddingHorizontal: 0, justifyContent: 'center' },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmented: {
    flexDirection: 'row',
    borderRadius: radius.md,
    padding: 4,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: radius.sm,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  input: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    minHeight: 48,
  },
  iconBadge: {
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: { alignItems: 'center', gap: space.md, paddingVertical: space.xxl },
});
