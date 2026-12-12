import { useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { useApp } from '../state/AppProvider';
import { AppText } from './components';

const HEIGHT = 180;
const PAD = { top: 12, bottom: 22, left: 40, right: 8 };

function useWidth(): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(0);
  return [w, (e) => setW(Math.round(e.nativeEvent.layout.width))];
}

/** Rounded "nice" maximum for an axis. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function Frame({ children, onLayout }: { children: ReactNode; onLayout: (e: LayoutChangeEvent) => void }) {
  return (
    <View onLayout={onLayout} style={{ height: HEIGHT, width: '100%' }}>
      {children}
    </View>
  );
}

function Grid({ width, min, max, format }: { width: number; min: number; max: number; format?: (v: number) => string }) {
  const { theme, money } = useApp();
  const label = format ?? ((v: number) => money.compact(v));
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const ticks = [0, 0.5, 1].map((f) => min + (max - min) * f);
  return (
    <G>
      {ticks.map((v, i) => {
        const y = PAD.top + plotH - ((v - min) / (max - min)) * plotH;
        return (
          <G key={i}>
            <Line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y}
              y2={y}
              stroke={theme.border}
              strokeWidth={1}
              strokeDasharray={v === 0 ? undefined : '3,4'}
            />
            <SvgText x={PAD.left - 6} y={y + 4} fontSize={10} fill={theme.textFaint} textAnchor="end">
              {label(v)}
            </SvgText>
          </G>
        );
      })}
    </G>
  );
}

export interface Series {
  values: number[];
  color: string;
}

/** Vertical bars: several series side by side, or stacked. Values must be >= 0. */
export function BarChart({ labels, series, stacked }: { labels: string[]; series: Series[]; stacked?: boolean }) {
  const { theme } = useApp();
  const [width, onLayout] = useWidth();
  const n = labels.length;
  const totals = labels.map((_, i) =>
    stacked ? series.reduce((s, se) => s + se.values[i], 0) : Math.max(...series.map((se) => se.values[i])),
  );
  const max = niceMax(Math.max(...totals, 0));
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(n, 1);
  const groupW = Math.min(slot * 0.7, stacked ? 22 : 14 * series.length + 4);
  const barW = stacked ? groupW : groupW / series.length - 2;
  const labelEvery = Math.ceil(n / 8);
  return (
    <Frame onLayout={onLayout}>
      {width > 0 ? (
        <Svg width={width} height={HEIGHT}>
          <Grid width={width} min={0} max={max} />
          {labels.map((label, i) => {
            const x0 = PAD.left + slot * i + (slot - groupW) / 2;
            let acc = 0;
            return (
              <G key={i}>
                {series.map((se, k) => {
                  const h = (se.values[i] / max) * plotH;
                  const x = stacked ? x0 : x0 + k * (barW + 2);
                  const y = PAD.top + plotH - h - (stacked ? acc : 0);
                  if (stacked) acc += h;
                  return h > 0 ? <Rect key={k} x={x} y={y} width={barW} height={h} rx={stacked ? 2 : 3} fill={se.color} /> : null;
                })}
                {i % labelEvery === 0 ? (
                  <SvgText x={PAD.left + slot * i + slot / 2} y={HEIGHT - 6} fontSize={10} fill={theme.textMuted} textAnchor="middle">
                    {label}
                  </SvgText>
                ) : null}
              </G>
            );
          })}
        </Svg>
      ) : null}
    </Frame>
  );
}

/**
 * Line with dots; supports negative values. Values are amounts in the main currency
 * unless `format` (last point label) and `axisFormat` (grid labels) say otherwise.
 */
export function LineChart({
  labels,
  values,
  color,
  format,
  axisFormat,
}: {
  labels: string[];
  values: number[];
  color: string;
  format?: (v: number) => string;
  axisFormat?: (v: number) => string;
}) {
  const { theme, money } = useApp();
  const pointLabel = format ?? ((v: number) => money.compact(v));
  const [width, onLayout] = useWidth();
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const max = niceMax(hi);
  const min = lo < 0 ? -niceMax(-lo) : 0;
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (values.length > 1 ? (plotW * i) / (values.length - 1) : plotW / 2);
  const y = (v: number) => PAD.top + plotH - ((v - min) / (max - min)) * plotH;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
  const area = `${d} L${x(values.length - 1)},${y(Math.max(min, 0))} L${x(0)},${y(Math.max(min, 0))} Z`;
  return (
    <Frame onLayout={onLayout}>
      {width > 0 && values.length ? (
        <Svg width={width} height={HEIGHT}>
          <Grid width={width} min={min} max={max} format={axisFormat} />
          <Path d={area} fill={color} opacity={0.12} />
          <Path d={d} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" />
          {values.map((v, i) => (
            <Circle key={i} cx={x(i)} cy={y(v)} r={3.5} fill={theme.surface} stroke={color} strokeWidth={2} />
          ))}
          {labels.map((l, i) => (
            <SvgText key={i} x={x(i)} y={HEIGHT - 6} fontSize={10} fill={theme.textMuted} textAnchor="middle">
              {l}
            </SvgText>
          ))}
          <SvgText
            x={x(values.length - 1)}
            y={y(values[values.length - 1]) - 10}
            fontSize={11}
            fill={theme.text}
            textAnchor="end"
            fontWeight="600"
          >
            {pointLabel(values[values.length - 1])}
          </SvgText>
        </Svg>
      ) : null}
    </Frame>
  );
}

/** Donut with a legend underneath. */
export function DonutChart({
  slices,
  centerTop,
  centerBottom,
}: {
  slices: { label: string; value: number; color: string }[];
  centerTop: string;
  centerBottom: string;
}) {
  const { theme, t, money } = useApp();
  const size = 170;
  const r = 66;
  const stroke = 22;
  const total = slices.reduce((s, x) => s + x.value, 0);
  const circ = 2 * Math.PI * r;
  let offset = 0;
  return (
    <View style={{ alignItems: 'center', gap: 16 }}>
      <View
        style={{
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Svg width={size} height={size} style={{ position: 'absolute' }}>
          <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
            <Circle cx={size / 2} cy={size / 2} r={r} stroke={theme.surfaceAlt} strokeWidth={stroke} fill="none" />
            {total > 0
              ? slices.map((s, i) => {
                  const len = (s.value / total) * circ;
                  const el = (
                    <Circle
                      key={i}
                      cx={size / 2}
                      cy={size / 2}
                      r={r}
                      stroke={s.color}
                      strokeWidth={stroke}
                      fill="none"
                      strokeDasharray={`${Math.max(0, len - 2)} ${circ}`}
                      strokeDashoffset={-offset}
                    />
                  );
                  offset += len;
                  return el;
                })
              : null}
          </G>
        </Svg>
        <AppText variant="h2">{centerTop}</AppText>
        <AppText variant="caption" muted>
          {centerBottom}
        </AppText>
      </View>
      <View style={{ alignSelf: 'stretch', gap: 8 }}>
        {slices.map((s, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: s.color,
              }}
            />
            <AppText variant="caption" style={{ flex: 1 }} numberOfLines={1}>
              {s.label}
            </AppText>
            <AppText variant="caption" muted>
              {t.common.percent(money.number(total > 0 ? (s.value / total) * 100 : 0))} · {money.compact(s.value)}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 16, marginTop: 8, flexWrap: 'wrap' }}>
      {items.map((it) => (
        <View key={it.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              width: 10,
              height: 10,
              borderRadius: 3,
              backgroundColor: it.color,
            }}
          />
          <AppText variant="caption" muted>
            {it.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}
