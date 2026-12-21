import { Redirect } from 'expo-router';
import { FirebaseSetupScreen, LoadingState, Page } from '@/components/lecova-ui';
import { useAuth } from '@/providers/auth-provider';

export default function IndexRoute() {
  const { user, loading, configured, accountStatus } = useAuth();

  if (!configured) {
    return <FirebaseSetupScreen />;
  }

  if (loading || accountStatus === 'loading') {
    return (
      <Page contentStyle={{ flexGrow: 1, justifyContent: 'center' }}>
        <LoadingState label="Checking your account…" />
      </Page>
    );
  }

  if (!user) return <Redirect href="/(auth)" />;
  // Shared-backend mode: invite, email verification and business set-up are checked by the API.
  if (accountStatus !== 'legacy' && accountStatus !== 'ready') return <Redirect href="/account" />;
  return <Redirect href="/(tabs)" />;
}
