import { useState } from 'react';
import { Redirect } from 'expo-router';
import { Text, View } from 'react-native';
import {
  ActionButton,
  BrandHeader,
  Card,
  Field,
  FormPage,
  Notice,
} from '@/components/lecova-ui';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/providers/auth-provider';
import { apiMode } from '@/lib/api';

type AuthMode = 'sign-in' | 'sign-up';

function authErrorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : '';
  // Supabase Auth
  if (code === 'invalid_credentials') return 'That email and password combination was not recognised.';
  if (code === 'email_not_confirmed') return 'Confirm your email address using the link we sent you, then sign in.';
  if (code === 'user_already_exists' || code === 'email_exists') return 'An account already uses this email. Sign in instead.';
  if (code === 'weak_password') return 'Choose a password with at least six characters.';
  if (code === 'email_address_invalid') return 'Enter a valid email address.';
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') return 'Too many attempts. Please wait a few minutes and try again.';
  if (error instanceof Error && /network request failed|fetch/i.test(error.message)) {
    return 'A network error interrupted sign-in. Check your connection and retry.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return 'That email and password combination was not recognised.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account already uses this email. Sign in instead.';
  }
  if (code === 'auth/weak-password') {
    return 'Choose a password with at least six characters.';
  }
  if (code === 'auth/invalid-email') {
    return 'Enter a valid email address.';
  }
  if (code === 'auth/network-request-failed') {
    return 'A network error interrupted sign-in. Check your connection and retry.';
  }
  return error instanceof Error
    ? error.message
    : 'Sign-in could not be completed. Try again.';
}

export default function AuthenticationScreen() {
  const colors = useColors();
  const { user, loading, configured, accountStatus, signIn, signUp, resendVerification, sendPasswordReset } = useAuth();
  const [info, setInfo] = useState('');
  const [unconfirmed, setUnconfirmed] = useState('');
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!configured) return <Redirect href="/" />;
  // Straight to the right place (going through "/" first redirects twice, which the web build does not follow).
  if (!loading && user && accountStatus !== 'loading') {
    return <Redirect href={accountStatus === 'ready' || accountStatus === 'legacy' ? '/(tabs)' : '/account'} />;
  }

  const isSignUp = mode === 'sign-up';

  const submit = async () => {
    setError('');
    setInfo('');
    setUnconfirmed('');
    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Your password must contain at least six characters.');
      return;
    }
    if (isSignUp && password !== confirmPassword) {
      setError('Your passwords do not match.');
      return;
    }
    if (isSignUp && businessName.trim().length < 2) {
      setError('Add your business or trading name.');
      return;
    }

    setBusy(true);
    try {
      if (isSignUp) {
        const result = await signUp(normalizedEmail, password, businessName);
        if (result === 'check_email') {
          setInfo(`We sent a link to ${normalizedEmail}. Open it to confirm your email, then sign in here.`);
          setMode('sign-in');
          setPassword('');
          setConfirmPassword('');
        }
      } else {
        await signIn(normalizedEmail, password);
      }
    } catch (submitError) {
      setError(authErrorMessage(submitError));
      if ((submitError as { code?: string })?.code === 'email_not_confirmed') setUnconfirmed(normalizedEmail);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormPage>
      <BrandHeader
        eyebrow="LECOVA beta"
        title={isSignUp ? 'Set up your account.' : 'Welcome back.'}
        description={
          isSignUp
            ? 'Create a private account for your business records.'
            : 'Sign in to see the records saved to your account.'
        }
      />
      <Card>
        {isSignUp ? (
          <Field
            label="Business or trading name"
            value={businessName}
            onChangeText={setBusinessName}
            placeholder="Your business name"
            autoCapitalize="words"
            returnKeyType="next"
            testID="input-business-name"
          />
        ) : null}
        <Field
          label="Email address"
          value={email}
          onChangeText={setEmail}
          placeholder="you@yourbusiness.co.uk"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          returnKeyType="next"
          testID="input-auth-email"
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          placeholder="At least six characters"
          autoCapitalize="none"
          autoComplete={isSignUp ? 'new-password' : 'current-password'}
          textContentType={isSignUp ? 'newPassword' : 'password'}
          secureTextEntry
          returnKeyType={isSignUp ? 'next' : 'done'}
          onSubmitEditing={isSignUp ? undefined : submit}
          testID="input-auth-password"
        />
        {isSignUp ? (
          <Field
            label="Confirm password"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="Enter your password again"
            autoCapitalize="none"
            secureTextEntry
            textContentType="newPassword"
            returnKeyType="done"
            onSubmitEditing={submit}
            testID="input-auth-confirm-password"
          />
        ) : null}
        {error ? (
          <Text
            accessibilityRole="alert"
            style={{
              color: colors.destructive,
              fontFamily: 'DMSans_500Medium',
              fontSize: 12,
              lineHeight: 18,
            }}
          >
            {error}
          </Text>
        ) : null}
        {info ? <Notice>{info}</Notice> : null}
        {unconfirmed ? (
          <ActionButton
            title="Send the confirmation link again"
            tone="secondary"
            onPress={async () => {
              try {
                await resendVerification(unconfirmed);
                setError('');
                setInfo('Another link is on its way.');
              } catch (e) {
                setError(authErrorMessage(e));
              }
            }}
            testID="button-resend-confirmation"
          />
        ) : null}
        <ActionButton
          title={busy ? 'Please wait…' : isSignUp ? 'Create account' : 'Sign in'}
          icon={isSignUp ? 'user-plus' : 'log-in'}
          onPress={submit}
          disabled={busy || loading}
          testID="button-auth-submit"
        />
        <View style={{ alignItems: 'center', paddingTop: 4 }}>
          <Text
            style={{
              color: colors.mutedForeground,
              fontFamily: 'DMSans_400Regular',
              fontSize: 12,
            }}
          >
            {isSignUp ? 'Already have an account?' : 'New to LECOVA?'}
          </Text>
          <Text
            accessibilityRole="button"
            onPress={() => {
              setError('');
              setMode(isSignUp ? 'sign-in' : 'sign-up');
            }}
            style={{
              color: colors.primary,
              fontFamily: 'DMSans_700Bold',
              fontSize: 13,
              paddingVertical: 10,
            }}
            testID="button-switch-auth-mode"
          >
            {isSignUp ? 'Sign in' : 'Create an account'}
          </Text>
          {!isSignUp && sendPasswordReset ? (
            <Text
              accessibilityRole="button"
              onPress={async () => {
                setError('');
                const normalizedEmail = email.trim();
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
                  setError('Enter your email address above first.');
                  return;
                }
                try {
                  await sendPasswordReset(normalizedEmail);
                  setInfo('If an account exists for that email, a reset link is on its way. It opens the LECOVA web app, where you choose a new password.');
                } catch (e) {
                  setError(authErrorMessage(e));
                }
              }}
              style={{ color: colors.primary, fontFamily: 'DMSans_600SemiBold', fontSize: 12, paddingVertical: 6 }}
              testID="button-forgot-password"
            >
              Forgot password?
            </Text>
          ) : null}
        </View>
      </Card>
      <Notice>
        {apiMode
          ? 'LECOVA is an invite-only beta: use the email address your invite was sent to. Each account sees only its own business records. LECOVA never asks for your online banking login.'
          : 'Each account can read and change only its own Firestore records. The existing PostgreSQL Rider example is separate and is not imported.'}
      </Notice>
    </FormPage>
  );
}
