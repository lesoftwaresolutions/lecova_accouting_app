import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import {
  ActionButton,
  BrandHeader,
  Card,
  ErrorState,
  Field,
  LoadingState,
  Notice,
  Page,
} from '@/components/lecova-ui';
import {
  getBusinessProfile,
  updateBusinessName,
} from '@/lib/finance';
import { useAuth } from '@/providers/auth-provider';
import { apiMode } from '@/lib/api';
import { useColors } from '@/hooks/useColors';

export default function SettingsScreen() {
  const colors = useColors();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, signOutUser } = useAuth();
  const uid = user?.uid ?? '';
  const [draftName, setDraftName] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const profile = useQuery({
    queryKey: ['profile', uid],
    queryFn: () => getBusinessProfile(uid),
    enabled: Boolean(uid),
  });
  const save = useMutation({
    mutationFn: () => {
      if (!user) throw new Error('Sign in to update your business details.');
      const name = (draftName ?? profile.data?.businessName ?? '').trim();
      if (name.length < 2) throw new Error('Enter a business or trading name.');
      return updateBusinessName(user.uid, name);
    },
    onSuccess: async () => {
      setMessage('Business name saved.');
      await queryClient.invalidateQueries({ queryKey: ['profile', uid] });
    },
    onError: (error) => {
      setMessage(
        error instanceof Error
          ? error.message
          : 'The business name could not be saved.',
      );
    },
  });

  return (
    <Page>
      <BrandHeader
        eyebrow="Account"
        title="Settings"
        description="Manage the details linked to your private account."
      />
      {profile.isLoading ? (
        <LoadingState label="Loading account details…" />
      ) : profile.isError ? (
        <ErrorState onRetry={() => void profile.refetch()} />
      ) : (
        <>
          <Card>
            <Text
              style={{
                color: colors.mutedForeground,
                fontFamily: 'DMSans_700Bold',
                fontSize: 10,
                letterSpacing: 0.8,
                textTransform: 'uppercase',
              }}
            >
              Signed in as
            </Text>
            <Text
              style={{
                color: colors.foreground,
                fontFamily: 'DMSans_600SemiBold',
                fontSize: 14,
              }}
            >
              {profile.data?.email || user?.email || 'Account email'}
            </Text>
            <Field
              label="Business or trading name"
              value={draftName ?? profile.data?.businessName ?? ''}
              onChangeText={(value) => {
                setDraftName(value);
                setMessage('');
              }}
              placeholder="Your business name"
              autoCapitalize="words"
              testID="input-settings-business-name"
            />
            {message ? (
              <Text
                accessibilityRole={save.isError ? 'alert' : undefined}
                style={{
                  color: save.isError ? colors.destructive : colors.accentForeground,
                  fontFamily: 'DMSans_500Medium',
                  fontSize: 12,
                }}
              >
                {message}
              </Text>
            ) : null}
            <ActionButton
              title={save.isPending ? 'Saving…' : 'Save business details'}
              icon="check"
              onPress={() => save.mutate()}
              disabled={save.isPending}
              testID="button-save-business"
            />
          </Card>
          <Notice>
            {apiMode
              ? 'Your records are stored in the shared LECOVA service, so the web app and this phone show the same books. Sign in to the web app with the same email to use exports, PDFs and settings for recurring items.'
              : 'Your records on this phone are kept in your private Firebase account. They are not yet shared with the web app; that move needs a planned, approved migration.'}
          </Notice>
        </>
      )}
      <ActionButton
        title="Sign out"
        icon="log-out"
        tone="secondary"
        onPress={async () => {
          await signOutUser();
          router.replace('/');
        }}
        testID="button-sign-out"
      />
    </Page>
  );
}
