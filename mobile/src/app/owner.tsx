import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, SecondaryButton, SectionTitle } from '../components/ui';
import * as api from '../lib/api';
import { type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

const day = (t: number) => new Date(t).toLocaleDateString();
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Owner-only: how SwiftScan is doing, what went wrong, accounts, and a few controls. The server checks who is asking. */
export default function OwnerScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [span, setSpan] = useState(7);
  const [d, setD] = useState<api.OwnerOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [email, setEmail] = useState('');
  const [found, setFound] = useState<api.OwnerUser | null>(null);
  const [amount, setAmount] = useState('30');
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const show = useCallback((next: api.OwnerOverview | null) => {
    setFailed(!next);
    if (!next) return;
    setD(next);
    setLimit(next.switches.dailyLimitUsd ? String(next.switches.dailyLimitUsd) : '');
  }, []);
  useEffect(() => {
    let live = true;
    api.fetchOwnerOverview(span).then((next) => {
      if (live) show(next);
    });
    return () => {
      live = false;
    };
  }, [span, show]);
  const refresh = async () => {
    setPulling(true);
    show(await api.fetchOwnerOverview(span));
    setPulling(false);
  };

  const user = async (work: Promise<{ user?: api.OwnerUser; error?: string }>, done: string) => {
    setBusy(true);
    setNote(null);
    const r = await work;
    setBusy(false);
    if (r.user) setFound(r.user);
    setNote(r.error || done || null);
  };
  const look = (e: string) => {
    setEmail(e);
    void user(api.findOwnerUser(e), '');
  };
  const save = async (patch: Partial<api.OwnerSwitches>) => {
    setBusy(true);
    const r = await api.saveOwnerSwitches(patch);
    setBusy(false);
    setNote(r.error || 'Saved.');
    if (r.switches) setD((cur) => (cur ? { ...cur, switches: r.switches! } : cur));
  };

  const counts = (title: string, rows: { label: string; value: number }[]) => {
    const total = rows.reduce((n, r) => n + r.value, 0);
    return (
      <Card style={{ gap: 8 }}>
        <SectionTitle>{title}</SectionTitle>
        {rows.map((r) => (
          <View key={r.label} style={styles.between}>
            <Text style={styles.body}>{r.label}</Text>
            <Text style={styles.strong}>{`${r.value}${total ? `  (${Math.round((r.value / total) * 100)}%)` : ''}`}</Text>
          </View>
        ))}
      </Card>
    );
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.ink950 }}
      contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40, gap: 14 }}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={refresh} tintColor={colors.textMuted} />}
    >
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[7, 30, 90].map((n) => (
          <Pressable key={n} onPress={() => setSpan(n)} style={[styles.chip, span === n && { backgroundColor: colors.pink600 }]} accessibilityRole="button" accessibilityState={{ selected: span === n }}>
            <Text style={[styles.strong, span === n && { color: '#fff' }]}>{`${n} days`}</Text>
          </Pressable>
        ))}
      </View>
      {failed ? <Text style={{ color: colors.rose }}>{"Couldn't load the dashboard. Pull down to try again, and make sure you're signed in as the owner."}</Text> : null}
      {!d && !failed ? <ActivityIndicator color={colors.textMuted} style={{ marginTop: 30 }} /> : null}
      {note ? <Text style={[styles.strong, { color: colors.pink400 }]}>{note}</Text> : null}
      {d ? (
        <>
          {d.overLimit ? <Text style={{ color: colors.amber, fontWeight: '700' }}>{"Today's AI spending limit was reached, so real price search is paused until tomorrow."}</Text> : null}
          <View style={styles.grid}>
            {d.tiles.map((t) => (
              <View key={t.label} style={styles.tile}>
                <Text style={styles.muted}>{t.label}</Text>
                <Text style={styles.big}>{t.value}</Text>
                {t.note ? <Text style={styles.muted}>{t.note}</Text> : null}
              </View>
            ))}
          </View>

          <Card style={{ gap: 10 }}>
            <SectionTitle>Is everything working?</SectionTitle>
            {d.health.map((h) => (
              <View key={h.name} style={{ flexDirection: 'row', gap: 10 }}>
                <Ionicons name={h.ok ? 'checkmark-circle' : 'alert-circle'} size={18} color={h.ok ? colors.emerald : colors.amber} accessibilityLabel={h.ok ? 'OK' : 'Check this'} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.strong}>{h.name}</Text>
                  <Text style={styles.muted}>{h.detail}</Text>
                </View>
              </View>
            ))}
          </Card>

          <Card style={{ gap: 14 }}>
            <SectionTitle>Controls</SectionTitle>
            {api.OWNER_SWITCHES.map((s) => (
              <View key={s.key} style={styles.between}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.strong}>{s.label}</Text>
                  <Text style={styles.muted}>{s.hint}</Text>
                </View>
                <Switch value={d.switches[s.key]} disabled={busy} onValueChange={(v) => void save({ [s.key]: v })} trackColor={{ true: colors.pink600 }} accessibilityLabel={s.label} />
              </View>
            ))}
            <View style={{ gap: 6 }}>
              <Text style={styles.strong}>Daily AI spending limit ($)</Text>
              <Text style={styles.muted}>Past this, real price search pauses until tomorrow. Empty means no limit.</Text>
              <TextInput value={limit} onChangeText={setLimit} keyboardType="decimal-pad" placeholder="No limit" placeholderTextColor={colors.textFaint} style={styles.input} />
              <SecondaryButton title="Save limit" disabled={busy} onPress={() => void save({ dailyLimitUsd: Number(limit || 0) })} />
            </View>
          </Card>

          {counts('How people check prices', d.split)}
          {counts('What price searches find', d.prices)}

          <Card style={{ gap: 10 }}>
            <SectionTitle>Accounts</SectionTitle>
            <TextInput value={email} onChangeText={setEmail} placeholder="Find by email" placeholderTextColor={colors.textFaint} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => look(email.trim())} style={styles.input} />
            {found ? (
              <View style={styles.found}>
                <Text style={styles.strong}>{found.email}</Text>
                <Text style={styles.muted}>
                  {`${api.PLAN_NAMES[found.plan]}${found.until ? ` until ${day(found.until)}` : ''}. Joined ${day(found.joined)}. ${found.savedScans ?? 0} saved scans, ${found.alerts ?? 0} price alerts, ${found.bonusScans ?? 0} bonus scans.`}
                </Text>
                <Text style={styles.muted}>Days or scans to give</Text>
                <TextInput value={amount} onChangeText={(t) => setAmount(t.replace(/\D/g, ''))} keyboardType="number-pad" style={styles.input} />
                <SecondaryButton title={`Give ${amount || 0} days of Pro`} disabled={busy} onPress={() => void user(api.changeOwnerUser(found.email, 'grantPro', Number(amount)), 'Done.')} />
                <SecondaryButton title={`Give ${amount || 0} scans`} disabled={busy} onPress={() => void user(api.changeOwnerUser(found.email, 'addScans', Number(amount)), 'Done.')} />
                <SecondaryButton title="Remove free Pro" disabled={busy} onPress={() => void user(api.changeOwnerUser(found.email, 'removeGrant'), 'Done.')} />
              </View>
            ) : null}
            {d.users.map((u) => (
              <Pressable key={u.email} onPress={() => look(u.email)} style={styles.row} accessibilityRole="button">
                <Text style={styles.body}>{u.email}</Text>
                <Text style={styles.muted}>{`${api.PLAN_NAMES[u.plan]}, joined ${day(u.joined)}`}</Text>
              </Pressable>
            ))}
          </Card>

          <Card>
            <SectionTitle>Day by day</SectionTitle>
            {d.days.map((r) => (
              <View key={r.day} style={styles.row}>
                <Text style={styles.strong}>{r.day}</Text>
                <Text style={styles.muted}>{`${r.iphone} iPhone, ${r.web} web, ${r.scans} scans, ${r.failed} failed, ${r.signups} new, ${r.sales} sales, $${r.cost.toFixed(2)} AI`}</Text>
              </View>
            ))}
          </Card>

          <Card>
            <SectionTitle>Recent checks</SectionTitle>
            <Text style={styles.muted}>{d.recent.length ? 'What was checked, never who.' : 'Nothing yet. This starts filling with the next scan.'}</Text>
            {d.recent.map((r, i) => (
              <View key={i} style={styles.row}>
                <Text style={styles.body}>{r.name}</Text>
                <Text style={[styles.muted, { color: r.result === 'priced' ? colors.emerald : colors.amber }]}>{r.result}</Text>
                <Text style={styles.muted}>{`${when(r.t)}, ${r.how} on ${r.from === 'ios' ? 'iPhone' : 'web'}, ${(r.ms / 1000).toFixed(1)}s${r.error ? `. ${r.error}` : ''}`}</Text>
              </View>
            ))}
          </Card>

          {d.log.length ? (
            <Card style={{ gap: 6 }}>
              <SectionTitle>Your changes</SectionTitle>
              {d.log.map((l, i) => (
                <Text key={i} style={styles.muted}>{`${when(l.t)}: ${l.what}`}</Text>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    chip: { backgroundColor: colors.ink800, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    tile: { width: '48.5%', backgroundColor: colors.ink800, borderRadius: 14, padding: 12, gap: 2 },
    big: { color: colors.text, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
    body: { color: colors.text, fontSize: 15 },
    strong: { color: colors.text, fontSize: 14, fontWeight: '700' },
    muted: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
    between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
    row: { paddingVertical: 9, gap: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    input: { color: colors.text, fontSize: 16, backgroundColor: colors.ink800, borderRadius: 10, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 11 },
    found: { gap: 8, backgroundColor: colors.ink800, borderRadius: 12, padding: 12 },
  });
}
