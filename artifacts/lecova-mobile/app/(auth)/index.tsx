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

type AuthMode = 'sign-in' | 'sign-up';

function authErrorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : '';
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
  const { user, loading, configured, signIn, signUp } = useAuth();
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!configured) return <Redirect href="/" />;
  if (!loading && user) return <Redirect href="/(tabs)" />;

  const isSignUp = mode === 'sign-up';

  const submit = async () => {
    setError('');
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
        await signUp(normalizedEmail, password, businessName);
      } else {
        await signIn(normalizedEmail, password);
      }
    } catch (submitError) {
      setError(authErrorMessage(submitError));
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
        </View>
      </Card>
      <Notice>
        Each account can read and change only its own Firestore records. The
        existing PostgreSQL Rider example is separate and is not imported.
      </Notice>
    </FormPage>
  );
}
