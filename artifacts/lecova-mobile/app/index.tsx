import { Redirect } from 'expo-router';
import { LoadingState, Page, SetupScreen } from '@/components/lecova-ui';
import { useAuth } from '@/providers/auth-provider';

export default function IndexRoute() {
  const { user, loading, configured, accountStatus } = useAuth();

  if (!configured) {
    return <SetupScreen />;
  }

  if (loading || accountStatus === 'loading') {
    return (
      <Page contentStyle={{ flexGrow: 1, justifyContent: 'center' }}>
        <LoadingState label="Checking your account…" />
      </Page>
    );
  }

  if (!user) return <Redirect href="/(auth)" />;
  // Invite, email confirmation and business set-up are checked by the backend.
  if (accountStatus !== 'ready') return <Redirect href="/account" />;
  return <Redirect href="/(tabs)" />;
}
