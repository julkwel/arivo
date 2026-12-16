import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, View } from 'react-native';
import { insertScannedExpenses } from '../db/repository';
import { findCategory } from '../domain/categories';
import { formatNumber, parseAmount, amountToInput, currencySymbol, minorFactor, DEFAULT_CURRENCY, type Currency } from '../domain/money';
import {
  linesTotal,
  parseInvoice,
  rowsFromOcr,
  scanExpenses,
  spreadGap,
  totalGap,
  type ReviewLine,
  type ScanMode,
} from '../domain/invoice';
import { validateTransaction } from '../domain/validation';
import { invoiceImage } from '../services/invoiceImage';
import { ocrAvailable, pdfPages, prepareOcr, recognizeInvoice, type ScanPage } from '../services/ocr';
import { useApp } from '../state/AppProvider';
import { alert } from '../ui/alert';
import {
  AppText,
  Button,
  Card,
  Chip,
  Empty,
  ErrorText,
  Field,
  IconButton,
  Input,
  Screen,
  Segmented,
  SwitchRow,
  type IconName,
} from '../ui/components';
import { AccountPicker, CategoryPicker, DateField } from '../ui/pickers';
import { ProjectPicker } from '../ui/projects';
import { space } from '../ui/theme';

/** A line as typed: numbers stay text (in units of the account's currency) until saved. */
interface Line {
  key: number;
  label: string;
  quantity: string;
  unitPrice: string;
  amount: string;
  category: string;
}

const DEFAULT_CATEGORY = 'shopping';

let nextKey = 1;

/**
 * Scanning an invoice: a photo, an image or a PDF is read on the device (ML Kit on Android,
 * Tesseract in the web app), its lines are guessed, then checked and corrected here before
 * becoming one expense per line or a single expense of the total.
 */
export default function ScanInvoice() {
  const { t, theme, lang, today, accounts, projects, money, mutate } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ projectId?: string }>();
  const usable = accounts.filter((a) => !a.archived);

  const [phase, setPhase] = useState<'pick' | 'reading' | 'review'>('pick');
  const [progress, setProgress] = useState<number | null>(null);
  const [photo, setPhoto] = useState<ScanPage | null>(null);
  const [showPhoto, setShowPhoto] = useState(false);
  const [readMessage, setReadMessage] = useState('');
  const [foundCurrency, setFoundCurrency] = useState<Currency | null>(null);

  const [lines, setLines] = useState<Line[]>([]);
  const [total, setTotal] = useState('');
  const [accountId, setAccountId] = useState<number | null>(usable[0]?.id ?? null);
  const [date, setDate] = useState(today);
  const [category, setCategory] = useState(DEFAULT_CATEGORY);
  const [vendor, setVendor] = useState('');
  const [mode, setMode] = useState<ScanMode>('lines');
  const [keep, setKeep] = useState(false);
  // Every expense of the invoice goes to this project (hardware store bill for the house).
  const [projectId, setProjectId] = useState<number | null>(
    params.projectId && projects.some((p) => p.id === Number(params.projectId)) ? Number(params.projectId) : null,
  );
  const [openCategory, setOpenCategory] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    prepareOcr();
    return () => {
      alive.current = false;
    };
  }, []);

  const currency: Currency = accounts.find((a) => a.id === accountId)?.currency ?? DEFAULT_CURRENCY;
  const keyboard = minorFactor(currency) > 1 ? 'decimal-pad' : 'number-pad';
  const toInput = (minor: number, c: Currency) => amountToInput(minor, c, lang);
  const quantityText = (q: number) =>
    formatNumber(q, lang, Number.isInteger(q) ? 0 : 2)
      .replace(/([.,]\d*?)0+$/, '$1')
      .replace(/[.,]$/, '');
  const parseQuantity = (s: string) => {
    const q = Number(s.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(q) && q > 0 ? q : null;
  };
  const amountOf = (l: Line) => (l.amount.trim() ? parseAmount(l.amount, currency, lang) : null);

  const emptyLine = (): Line => ({ key: nextKey++, label: '', quantity: '1', unitPrice: '', amount: '', category });

  const startManual = (message = '') => {
    setLines([emptyLine()]);
    setReadMessage(message);
    setPhase('review');
  };

  /** Reads the pages one after the other: a PDF's rows follow each other like one long page. */
  const read = async (loading: Promise<ScanPage[]>) => {
    setPhoto(null);
    setPhase('reading');
    setProgress(null);
    try {
      const pages = await loading;
      if (!alive.current) return;
      if (!pages.length) throw new Error('no page');
      // The first page is the one shown and kept.
      setPhoto(pages[0]);
      const rows: string[] = [];
      for (const [i, page] of pages.entries()) {
        const texts = await recognizeInvoice(page.uri, (v) => alive.current && setProgress((i + v) / pages.length));
        if (!alive.current) return;
        rows.push(...rowsFromOcr(texts));
      }
      const inv = parseInvoice(rows, currency, today);
      // Amounts are read in the invoice's currency when it shows one: pick an account in it.
      const c = inv.currency ?? currency;
      if (inv.currency && inv.currency !== currency) {
        const other = usable.find((a) => a.currency === inv.currency);
        if (other) setAccountId(other.id);
        setFoundCurrency(inv.currency);
      }
      setLines(
        inv.lines.length
          ? inv.lines.map((l) => ({
              key: nextKey++,
              label: l.label,
              quantity: quantityText(l.quantity),
              unitPrice: toInput(l.unitPrice, c),
              amount: toInput(l.amount, c),
              category,
            }))
          : [emptyLine()],
      );
      setTotal(inv.total != null ? toInput(inv.total, c) : '');
      if (inv.date) setDate(inv.date);
      if (inv.vendor) setVendor(inv.vendor);
      setReadMessage(t.scan.found(inv.lines.length));
      setPhase('review');
    } catch (e) {
      console.warn('[arivo] invoice not read', e);
      if (alive.current) startManual(t.scan.failed);
    }
  };

  const pick = async (source: 'camera' | 'library') => {
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
    if (source === 'camera' && Platform.OS !== 'web') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) return;
    }
    const res = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    void read(Promise.resolve([{ uri: a.uri, width: a.width, height: a.height }]));
  };

  /** A PDF, or an image kept in files rather than in the photos (iPhone Files, Downloads…). */
  const pickFile = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true });
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    const pdf = a.mimeType === 'application/pdf' || /\.pdf$/i.test(a.name);
    void read(
      pdf
        ? pdfPages(a.uri)
        : new Promise<ScanPage[]>((resolve, reject) =>
            Image.getSize(a.uri, (width, height) => resolve([{ uri: a.uri, width, height }]), reject),
          ),
    );
  };

  const update = (key: number, patch: Partial<Line>) => {
    setError(null);
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key) return l;
        const next = { ...l, ...patch };
        // Quantity or price changed: the amount follows them.
        if (patch.quantity !== undefined || patch.unitPrice !== undefined) {
          const q = parseQuantity(next.quantity);
          const p = parseAmount(next.unitPrice, currency, lang);
          if (q != null && p != null) next.amount = toInput(Math.round(q * p), currency);
        }
        return next;
      }),
    );
  };

  const changeDefaultCategory = (c: string) => {
    // Lines still on the previous default follow the new one.
    setLines((ls) => ls.map((l) => (l.category === category ? { ...l, category: c } : l)));
    setCategory(c);
  };

  const amounts = lines.map(amountOf);
  const sum = linesTotal(amounts.map((a) => ({ amount: a ?? 0 })));
  const printed = total.trim() ? parseAmount(total, currency, lang) : null;
  const gap = totalGap(
    printed,
    amounts.map((a) => ({ amount: a ?? 0 })),
  );
  const filled = lines.filter((l, i) => amounts[i] != null || l.label.trim());
  const count = mode === 'single' ? 1 : lines.filter((_, i) => (amounts[i] ?? 0) > 0).length;

  const spread = () => {
    if (!gap) return;
    const spread = spreadGap(
      lines.map((l, i) => ({ ...l, amount: amounts[i] ?? 0 })),
      gap,
    );
    setLines(spread.map((l) => ({ ...l, amount: toInput(l.amount, currency) })));
  };

  const save = async () => {
    const bad = lines.findIndex((l, i) => (l.amount.trim() || l.label.trim()) && (amounts[i] == null || amounts[i]! <= 0));
    if (bad >= 0) return setError(t.scan.errors.invalidLine(bad + 1));
    const kept = lines.filter((_, i) => (amounts[i] ?? 0) > 0);
    if (!kept.length) return setError(t.scan.errors.noLine);
    if (total.trim() && printed == null) return setError(t.scan.errors.gap);
    if (gap) return setError(t.scan.errors.gap);
    const review: ReviewLine[] = kept.map((l) => ({
      label: l.label,
      quantity: parseQuantity(l.quantity) ?? 1,
      unitPrice: parseAmount(l.unitPrice, currency, lang) ?? 0,
      amount: amountOf(l)!,
      category: l.category,
    }));
    const drafts = scanExpenses({
      projectId,
      mode,
      lines: review,
      total: printed ?? linesTotal(review),
      accountId: accountId ?? 0,
      date,
      category,
      vendor,
      quantity: quantityText,
    });
    const problem = drafts.map(validateTransaction).find(Boolean);
    if (problem) return setError(t.transaction.errors[problem]);
    setSaving(true);
    try {
      const image = keep && photo ? await invoiceImage(photo.uri, photo.width, photo.height) : null;
      await mutate((db) => insertScannedExpenses(db, drafts, image));
      router.back();
    } catch (e) {
      setSaving(false);
      console.warn('[arivo] scanned expenses not saved', e);
      alert(t.common.error, t.common.unexpected);
    }
  };

  if (!usable.length) {
    return (
      <Screen title={t.scan.title} back>
        <Empty
          icon="wallet-outline"
          text={t.transaction.needAccount}
          action={t.dashboard.createAccount}
          onAction={() => router.replace('/account')}
        />
      </Screen>
    );
  }

  if (phase === 'pick') {
    return (
      <Screen title={t.scan.title} back>
        <Card style={{ gap: space.md, alignItems: 'center', paddingVertical: space.xl }}>
          <AppText style={{ textAlign: 'center' }} muted>
            {ocrAvailable ? t.scan.intro : t.scan.unavailable}
          </AppText>
        </Card>
        <View style={{ gap: space.md, marginTop: space.lg }}>
          {ocrAvailable ? (
            <>
              <Button label={t.scan.camera} icon="camera-outline" onPress={() => void pick('camera')} />
              <Button label={t.scan.library} icon="image-outline" kind="secondary" onPress={() => void pick('library')} />
              <Button label={t.scan.file} icon="document-outline" kind="secondary" onPress={() => void pickFile()} />
            </>
          ) : null}
          <Button label={t.scan.manual} icon="create-outline" kind="ghost" onPress={() => startManual()} />
        </View>
      </Screen>
    );
  }

  if (phase === 'reading') {
    return (
      <Screen title={t.scan.title} back>
        <View style={{ alignItems: 'center', gap: space.lg, paddingVertical: space.xxl }}>
          {photo ? (
            <Image source={{ uri: photo.uri }} style={{ width: 160, height: 220, borderRadius: 12, opacity: 0.6 }} resizeMode="cover" />
          ) : null}
          <ActivityIndicator color={theme.accent} size="large" />
          <AppText muted>
            {progress != null ? t.scan.readingProgress(t.common.percent(String(Math.round(progress * 100)))) : t.scan.reading}
          </AppText>
        </View>
      </Screen>
    );
  }

  const gapColor = gap ? theme.warning : theme.income;

  return (
    <Screen
      title={t.scan.title}
      back
      right={
        ocrAvailable ? <IconButton icon="camera-reverse-outline" label={t.scan.retake} onPress={() => setPhase('pick')} /> : undefined
      }
    >
      {readMessage ? (
        <AppText variant="caption" muted style={{ marginBottom: space.md }}>
          {readMessage}
          {foundCurrency ? ` ${t.scan.currencyFound(foundCurrency)}` : ''}
        </AppText>
      ) : null}
      {photo ? (
        <View style={{ marginBottom: space.lg, gap: space.sm }}>
          <Button
            label={showPhoto ? t.scan.hidePhoto : t.scan.photo}
            icon="image-outline"
            kind="secondary"
            onPress={() => setShowPhoto((s) => !s)}
          />
          {showPhoto ? (
            <Image
              source={{ uri: photo.uri }}
              style={{ width: '100%', aspectRatio: photo.width && photo.height ? photo.width / photo.height : 0.75, borderRadius: 12 }}
              resizeMode="contain"
            />
          ) : null}
        </View>
      ) : null}

      <Field label={t.scan.lines}>
        {lines.map((l, i) => {
          const cat = findCategory(l.category);
          return (
            <Card key={l.key} style={{ gap: space.sm, marginBottom: space.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <View style={{ flex: 1 }}>
                  <Input value={l.label} onChangeText={(v) => update(l.key, { label: v })} placeholder={t.scan.item} />
                </View>
                <IconButton
                  icon="trash-outline"
                  color={theme.expense}
                  label={t.scan.removeLine}
                  onPress={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [emptyLine()]))}
                />
              </View>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <View style={{ flex: 0.7, gap: 2 }}>
                  <AppText variant="caption" muted>
                    {t.scan.quantity}
                  </AppText>
                  <Input value={l.quantity} onChangeText={(v) => update(l.key, { quantity: v })} keyboardType="decimal-pad" />
                </View>
                <View style={{ flex: 1.2, gap: 2 }}>
                  <AppText variant="caption" muted>
                    {t.scan.unitPrice}
                  </AppText>
                  <Input
                    value={l.unitPrice}
                    onChangeText={(v) => update(l.key, { unitPrice: v })}
                    keyboardType={keyboard}
                    placeholder="0"
                  />
                </View>
                <View style={{ flex: 1.3, gap: 2 }}>
                  <AppText variant="caption" muted>
                    {t.scan.amount}
                  </AppText>
                  <Input
                    value={l.amount}
                    onChangeText={(v) => update(l.key, { amount: v })}
                    keyboardType={keyboard}
                    placeholder="0"
                    style={amounts[i] == null && l.amount.trim() ? { color: theme.expense } : undefined}
                  />
                </View>
              </View>
              {mode === 'lines' ? (
                <View style={{ alignItems: 'flex-start', gap: space.sm }}>
                  <Chip
                    icon={cat.icon as IconName}
                    color={cat.color}
                    label={`${t.scan.category} : ${t.categories[cat.key]}`}
                    selected
                    onPress={() => setOpenCategory((k) => (k === l.key ? null : l.key))}
                  />
                  {openCategory === l.key ? (
                    <CategoryPicker
                      type="expense"
                      value={l.category}
                      onChange={(c) => {
                        update(l.key, { category: c });
                        setOpenCategory(null);
                      }}
                    />
                  ) : null}
                </View>
              ) : null}
            </Card>
          );
        })}
        <Button label={t.scan.addLine} icon="add" kind="secondary" onPress={() => setLines((ls) => [...ls, emptyLine()])} />
      </Field>

      <Card style={{ gap: space.md, marginBottom: space.lg }}>
        <Field label={t.scan.invoiceTotal} hint={t.scan.invoiceTotalHint}>
          <Input
            large
            value={total}
            onChangeText={(v) => {
              setTotal(v);
              setError(null);
            }}
            keyboardType={keyboard}
            placeholder="0"
            suffix={currencySymbol(currency)}
          />
        </Field>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <AppText muted>{t.scan.linesTotal}</AppText>
          <AppText variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
            {money.format(sum, currency)}
          </AppText>
        </View>
        {printed == null ? (
          <AppText variant="caption" color={theme.warning}>
            {t.scan.noTotal}
          </AppText>
        ) : (
          <AppText variant="caption" color={gapColor}>
            {!gap ? t.scan.match : gap > 0 ? t.scan.gapMore(money.format(gap, currency)) : t.scan.gapLess(money.format(-gap, currency))}
          </AppText>
        )}
        {gap ? (
          <View style={{ gap: space.sm }}>
            <Button label={t.scan.spreadGap} kind="secondary" icon="git-compare-outline" onPress={spread} />
            {gap > 0 ? (
              <Button
                label={t.scan.addGapLine}
                kind="secondary"
                icon="add"
                onPress={() =>
                  setLines((ls) => [
                    ...ls.filter((l) => l.amount.trim() || l.label.trim()),
                    { ...emptyLine(), label: t.scan.gapLine, unitPrice: toInput(gap, currency), amount: toInput(gap, currency) },
                  ])
                }
              />
            ) : null}
            <Button label={t.scan.useLinesTotal} kind="ghost" icon="checkmark" onPress={() => setTotal(toInput(sum, currency))} />
          </View>
        ) : null}
      </Card>

      <Field label={t.scan.saveMode} hint={mode === 'single' ? t.scan.singleHint : t.scan.linesHint}>
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'lines', label: t.scan.modes.lines },
            { value: 'single', label: t.scan.modes.single },
          ]}
        />
      </Field>
      <Field label={t.transaction.account}>
        <AccountPicker accounts={usable} value={accountId} onChange={setAccountId} />
      </Field>
      {projects.some((p) => !p.archived) ? (
        <Field label={`${t.projects.field} (${t.common.optional})`}>
          <ProjectPicker projects={projects} value={projectId} onChange={setProjectId} />
        </Field>
      ) : null}
      <Field label={t.transaction.date}>
        <DateField value={date} onChange={(d) => d && setDate(d)} />
      </Field>
      <Field label={mode === 'single' ? t.transaction.category : t.scan.defaultCategory}>
        <CategoryPicker type="expense" value={category} onChange={changeDefaultCategory} />
      </Field>
      <Field label={t.scan.vendor}>
        <Input value={vendor} onChangeText={setVendor} placeholder={t.scan.vendorPlaceholder} maxLength={40} />
      </Field>
      {photo ? <SwitchRow label={t.scan.keep} hint={t.scan.keepHint} value={keep} onChange={setKeep} /> : null}

      <View style={{ height: space.lg }} />
      <ErrorText>{error}</ErrorText>
      <Button label={t.scan.save(count)} onPress={save} loading={saving} disabled={!filled.length || !!gap} />
      {gap ? (
        <AppText variant="caption" muted style={{ marginTop: space.sm, textAlign: 'center' }}>
          {t.scan.errors.gap}
        </AppText>
      ) : null}
    </Screen>
  );
}
