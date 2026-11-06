import { Redirect } from 'expo-router';
import { FirebaseSetupScreen, LoadingState, Page } from '@/components/lecova-ui';
import { useAuth } from '@/providers/auth-provider';

export default function IndexRoute() {
  const { user, loading, configured } = useAuth();

  if (!configured) {
    return <FirebaseSetupScreen />;
  }

  if (loading) {
    return (
      <Page contentStyle={{ flexGrow: 1, justifyContent: 'center' }}>
        <LoadingState label="Checking your account…" />
      </Page>
    );
  }

  return <Redirect href={user ? '/(tabs)' : '/(auth)'} />;
}
