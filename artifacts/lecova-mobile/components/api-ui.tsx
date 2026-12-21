import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { api } from '@/lib/api';

export const money = (pounds: number | null | undefined) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pounds ?? 0);

export function useApiQuery<T>(path: string, enabled = true) {
  return useQuery({ queryKey: [path], queryFn: () => api<T>(path), enabled });
}

/** Mutation that refreshes every query when it succeeds. */
export function useApiMutation<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries() });
}

export function Chips<T extends string>({ options, value, onChange }: { options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => (
        <Pressable key={o.value} accessibilityRole="button" accessibilityState={{ selected: value === o.value }} onPress={() => onChange(o.value)} testID={`chip-${o.value}`}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, backgroundColor: value === o.value ? colors.primary : colors.secondary }}>
          <Text style={{ color: value === o.value ? colors.primaryForeground : colors.secondaryForeground, fontFamily: 'DMSans_600SemiBold', fontSize: 12 }}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Row({ label, value, sub, strong, onPress, right }: { label: string; value?: string; sub?: string; strong?: boolean; onPress?: () => void; right?: ReactNode }) {
  const colors = useColors();
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 8 }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: colors.foreground, fontFamily: strong ? 'DMSans_700Bold' : 'DMSans_600SemiBold', fontSize: 13 }}>{label}</Text>
        {sub ? <Text style={{ color: colors.mutedForeground, fontFamily: 'DMSans_400Regular', fontSize: 11 }}>{sub}</Text> : null}
      </View>
      {value ? <Text style={{ color: colors.foreground, fontFamily: strong ? 'Manrope_800ExtraBold' : 'Manrope_700Bold', fontSize: 13 }}>{value}</Text> : null}
      {right}
    </View>
  );
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress}>{body}</Pressable> : body;
}

export function Small({ children, tone }: { children: ReactNode; tone?: 'warn' | 'muted' }) {
  const colors = useColors();
  return <Text style={{ color: tone === 'warn' ? colors.destructive : colors.mutedForeground, fontFamily: 'DMSans_400Regular', fontSize: 11, lineHeight: 16 }}>{children}</Text>;
}

export function Tag({ children }: { children: ReactNode }) {
  const colors = useColors();
  return <Text style={{ alignSelf: 'flex-start', backgroundColor: colors.secondary, color: colors.secondaryForeground, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 3, fontSize: 10, fontFamily: 'DMSans_600SemiBold', overflow: 'hidden' }}>{children}</Text>;
}

export const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
export const isISODate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
