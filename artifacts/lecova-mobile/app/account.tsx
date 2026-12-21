import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { ActionButton, BrandHeader, Card, Field, FormPage, Notice } from '@/components/lecova-ui';
import { useColors } from '@/hooks/useColors';
import { api } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';

const TYPES = [
  { value: 'sole_trader', label: 'Sole trader' },
  { value: 'limited_company', label: 'Limited company' },
  { value: 'partnership', label: 'Partnership' },
  { value: 'other', label: 'Other' },
] as const;

/** Invite, verification and business set-up for the shared backend. */
export default function AccountGate() {
  const colors = useColors();
  const router = useRouter();
  const { user, accountStatus, accountError, refreshAccount, resendVerification, signOutUser, pendingBusinessName } = useAuth();
  const [name, setName] = useState(pendingBusinessName);
  const [type, setType] = useState<(typeof TYPES)[number]['value']>('sole_trader');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  if (!user) return <Redirect href="/" />;
  if (accountStatus === 'ready' || accountStatus === 'legacy') return <Redirect href="/(tabs)" />;

  const signOutButton = <ActionButton title="Sign out" tone="secondary" onPress={() => void signOutUser().then(() => router.replace('/(auth)'))} testID="button-gate-sign-out" />;

  if (accountStatus === 'not_invited') {
    return (
      <FormPage>
        <BrandHeader eyebrow="Invite-only beta" title="You're not on the list yet." description={`LECOVA is in a private beta. ${user.email ?? 'This email'} has not been invited, so nothing has been stored for it. Ask the person who invited you to check the address.`} />
        {signOutButton}
      </FormPage>
    );
  }
  if (accountStatus === 'unverified') {
    return (
      <FormPage>
        <BrandHeader eyebrow="One more step" title="Verify your email." description={`We sent a link to ${user.email}. Open it, then come back here.`} />
        {message ? <Notice>{message}</Notice> : null}
        <ActionButton title="I've verified" icon="check" onPress={() => void refreshAccount()} testID="button-verified" />
        <ActionButton title="Send the link again" tone="secondary" onPress={async () => { await resendVerification(); setMessage('Another link is on its way.'); }} />
        {signOutButton}
      </FormPage>
    );
  }
  if (accountStatus === 'error') {
    return (
      <FormPage>
        <BrandHeader eyebrow="Connection" title="LECOVA could not connect." description={accountError ?? 'Please try again.'} />
        <ActionButton title="Try again" icon="refresh-cw" onPress={() => void refreshAccount()} />
        {signOutButton}
      </FormPage>
    );
  }
  return (
    <FormPage>
      <BrandHeader eyebrow="Welcome" title="Set up your business." description="This decides which tax rules LECOVA uses for estimates. You can change it later on the web." />
      <Card>
        <Field label="Business or trading name" value={name} onChangeText={setName} testID="input-onboarding-name" />
        <Text style={{ color: colors.foreground, fontFamily: 'DMSans_600SemiBold', fontSize: 12 }}>Business type</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {TYPES.map((t) => (
            <Pressable key={t.value} accessibilityRole="button" accessibilityState={{ selected: type === t.value }} onPress={() => setType(t.value)} style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 9, backgroundColor: type === t.value ? colors.primary : colors.secondary }}>
              <Text style={{ color: type === t.value ? colors.primaryForeground : colors.secondaryForeground, fontFamily: 'DMSans_600SemiBold', fontSize: 12 }}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
        {message ? <Notice>{message}</Notice> : null}
        <ActionButton
          title={busy ? 'Creating…' : 'Create my books'}
          icon="check"
          disabled={busy || name.trim().length < 1}
          testID="button-onboarding-create"
          onPress={async () => {
            setBusy(true);
            setMessage('');
            try {
              await api('/businesses', { body: { name: name.trim(), type } });
              await refreshAccount();
            } catch (e) {
              setMessage(e instanceof Error ? e.message : 'Could not create the business.');
            } finally {
              setBusy(false);
            }
          }}
        />
      </Card>
      {signOutButton}
    </FormPage>
  );
}
