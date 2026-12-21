import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { supabaseMode } from '@/lib/supabase';

type FeatherName = ComponentProps<typeof Feather>['name'];

export function Page({
  children,
  contentStyle,
  refreshing,
  onRefresh,
}: {
  children: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const isWeb = Platform.OS === 'web';

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={Boolean(refreshing)}
              onRefresh={onRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          ) : undefined
        }
        contentContainerStyle={[
          {
            paddingHorizontal: 20,
            paddingTop: isWeb ? 67 : insets.top + 12,
            paddingBottom: isWeb ? 34 : insets.bottom + 104,
            gap: 16,
          },
          contentStyle,
        ]}
      >
        {children}
      </ScrollView>
    </View>
  );
}

export function FormPage({ children }: { children: ReactNode }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const isWeb = Platform.OS === 'web';

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAwareScrollViewCompat
        bottomOffset={56}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: isWeb ? 67 : insets.top + 12,
          paddingBottom: isWeb ? 34 : insets.bottom + 28,
          gap: 16,
        }}
      >
        {children}
      </KeyboardAwareScrollViewCompat>
    </View>
  );
}

export function BrandHeader({
  eyebrow,
  title,
  description,
  right,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  right?: ReactNode;
}) {
  const colors = useColors();

  return (
    <View style={{ gap: 9, marginBottom: 2 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          marginBottom: 10,
        }}
      >
        <Image
          source={require('@/assets/images/icon.png')}
          style={{ width: 38, height: 38, borderRadius: 11, marginRight: 10 }}
          accessibilityLabel="LECOVA"
        />
        <View style={{ flex: 1 }}>
          <Text
            style={{
              color: colors.foreground,
              fontFamily: 'Manrope_800ExtraBold',
              fontSize: 17,
              letterSpacing: 2,
            }}
          >
            LECOVA
          </Text>
          <Text
            style={{
              color: colors.mutedForeground,
              fontFamily: 'DMSans_400Regular',
              fontSize: 10,
            }}
          >
            by LE Software Solutions
          </Text>
        </View>
        {right}
      </View>
      {eyebrow ? (
        <Text
          style={{
            color: colors.accentForeground,
            fontFamily: 'DMSans_700Bold',
            fontSize: 10,
            letterSpacing: 1.4,
            textTransform: 'uppercase',
          }}
        >
          {eyebrow}
        </Text>
      ) : null}
      <Text
        style={{
          color: colors.foreground,
          fontFamily: 'Manrope_700Bold',
          fontSize: 30,
          letterSpacing: -0.9,
          lineHeight: 36,
        }}
      >
        {title}
      </Text>
      {description ? (
        <Text
          style={{
            color: colors.mutedForeground,
            fontFamily: 'DMSans_400Regular',
            fontSize: 14,
            lineHeight: 21,
          }}
        >
          {description}
        </Text>
      ) : null}
    </View>
  );
}

export function Card({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  return (
    <View
      style={[
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: colors.radius,
          padding: 17,
          gap: 10,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function MetricCard({
  label,
  value,
  note,
  icon,
}: {
  label: string;
  value: string;
  note?: string;
  icon: FeatherName;
}) {
  const colors = useColors();
  return (
    <Card style={{ flex: 1, minWidth: 145, padding: 15, gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text
          style={{
            color: colors.mutedForeground,
            fontFamily: 'DMSans_700Bold',
            fontSize: 10,
            letterSpacing: 0.8,
            textTransform: 'uppercase',
          }}
        >
          {label}
        </Text>
        <Feather name={icon} size={16} color={colors.accentForeground} />
      </View>
      <Text
        style={{
          color: colors.foreground,
          fontFamily: 'Manrope_700Bold',
          fontSize: 21,
        }}
      >
        {value}
      </Text>
      {note ? (
        <Text
          style={{
            color: colors.mutedForeground,
            fontFamily: 'DMSans_400Regular',
            fontSize: 11,
            lineHeight: 16,
          }}
        >
          {note}
        </Text>
      ) : null}
    </Card>
  );
}

export function ActionButton({
  title,
  onPress,
  icon,
  tone = 'primary',
  disabled = false,
  testID,
}: {
  title: string;
  onPress: () => void;
  icon?: FeatherName;
  tone?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  const backgroundColor =
    tone === 'primary'
      ? colors.primary
      : tone === 'danger'
        ? colors.destructive
        : colors.secondary;
  const foregroundColor =
    tone === 'primary' || tone === 'danger'
      ? colors.primaryForeground
      : colors.secondaryForeground;

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingHorizontal: 16,
        borderRadius: colors.radius,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: 9,
        backgroundColor,
        opacity: disabled ? 0.55 : pressed ? 0.86 : 1,
        transform: [{ scale: pressed && !disabled ? 0.99 : 1 }],
      })}
    >
      {icon ? <Feather name={icon} size={17} color={foregroundColor} /> : null}
      <Text
        style={{
          color: foregroundColor,
          fontFamily: 'DMSans_700Bold',
          fontSize: 14,
        }}
      >
        {title}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  testID,
}: {
  icon: FeatherName;
  onPress: () => void;
  accessibilityLabel: string;
  testID?: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      testID={testID}
      hitSlop={10}
      style={({ pressed }) => ({
        width: 42,
        height: 42,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <Feather name={icon} size={20} color={colors.primary} />
    </Pressable>
  );
}

export function Field({
  label,
  error,
  style,
  ...inputProps
}: TextInputProps & {
  label: string;
  error?: string;
}) {
  const colors = useColors();
  return (
    <View style={{ gap: 7 }}>
      <Text
        style={{
          color: colors.foreground,
          fontFamily: 'DMSans_600SemiBold',
          fontSize: 12,
        }}
      >
        {label}
      </Text>
      <TextInput
        {...inputProps}
        style={[
          {
            minHeight: inputProps.multiline ? 96 : 48,
            borderWidth: 1,
            borderColor: error ? colors.destructive : colors.input,
            borderRadius: 10,
            backgroundColor: colors.card,
            color: colors.foreground,
            paddingHorizontal: 13,
            paddingVertical: inputProps.multiline ? 12 : 0,
            fontFamily: 'DMSans_400Regular',
            fontSize: 14,
            textAlignVertical: inputProps.multiline ? 'top' : 'center',
          },
          style,
        ]}
        placeholderTextColor={colors.mutedForeground}
      />
      {error ? (
        <Text
          style={{
            color: colors.destructive,
            fontFamily: 'DMSans_500Medium',
            fontSize: 11,
          }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function SectionTitle({
  title,
  trailing,
}: {
  title: string;
  trailing?: ReactNode;
}) {
  const colors = useColors();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <Text
        style={{
          color: colors.foreground,
          fontFamily: 'Manrope_700Bold',
          fontSize: 18,
        }}
      >
        {title}
      </Text>
      {trailing}
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: FeatherName;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  const colors = useColors();
  return (
    <Card style={{ alignItems: 'flex-start', paddingVertical: 22 }}>
      <Feather name={icon} size={22} color={colors.accentForeground} />
      <Text
        style={{
          color: colors.foreground,
          fontFamily: 'Manrope_700Bold',
          fontSize: 17,
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          color: colors.mutedForeground,
          fontFamily: 'DMSans_400Regular',
          fontSize: 13,
          lineHeight: 19,
        }}
      >
        {description}
      </Text>
      {action}
    </Card>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  const colors = useColors();
  return (
    <View
      style={{
        backgroundColor: colors.secondary,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: 10,
        padding: 13,
        flexDirection: 'row',
        gap: 9,
      }}
    >
      <Feather
        name="info"
        size={16}
        color={colors.secondaryForeground}
        style={{ marginTop: 1 }}
      />
      <Text
        style={{
          flex: 1,
          color: colors.secondaryForeground,
          fontFamily: 'DMSans_400Regular',
          fontSize: 12,
          lineHeight: 18,
        }}
      >
        {children}
      </Text>
    </View>
  );
}

export function LoadingState({ label = 'Loading your records…' }: { label?: string }) {
  const colors = useColors();
  return (
    <View
      accessibilityRole="progressbar"
      style={{
        minHeight: 100,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 11,
      }}
    >
      <ActivityIndicator color={colors.primary} />
      <Text
        style={{
          color: colors.mutedForeground,
          fontFamily: 'DMSans_500Medium',
          fontSize: 13,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

export function ErrorState({
  onRetry,
  message = 'Your records could not be loaded. Check your connection and try again.',
}: {
  onRetry: () => void;
  message?: string;
}) {
  const colors = useColors();
  return (
    <Card style={{ borderColor: colors.destructive }}>
      <Text
        style={{
          color: colors.destructive,
          fontFamily: 'DMSans_600SemiBold',
          fontSize: 13,
          lineHeight: 19,
        }}
      >
        {message}
      </Text>
      <ActionButton
        title="Try again"
        icon="refresh-cw"
        tone="secondary"
        onPress={onRetry}
        testID="button-retry"
      />
    </Card>
  );
}

export function FirebaseSetupScreen() {
  const colors = useColors();
  if (supabaseMode) {
    return (
      <Page contentStyle={{ flexGrow: 1, justifyContent: 'center' }}>
        <BrandHeader
          eyebrow="Private beta setup"
          title="Connect LECOVA's Supabase project."
          description="This build is set to use Supabase but has no connection settings. Add them and restart the app."
        />
        <Card>
          <Text style={{ color: colors.foreground, fontFamily: 'Manrope_700Bold', fontSize: 17 }}>Required app configuration</Text>
          {['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY'].map((key) => (
            <Text key={key} style={{ color: colors.secondaryForeground, fontFamily: 'DMSans_500Medium', fontSize: 11 }}>{key}</Text>
          ))}
        </Card>
        <Notice>Use the project's public anon key. Never put the service-role key in the app.</Notice>
      </Page>
    );
  }
  return (
    <Page contentStyle={{ flexGrow: 1, justifyContent: 'center' }}>
      <BrandHeader
        eyebrow="Private beta setup"
        title="Connect your Firebase project."
        description="The mobile app is ready for its private data connection. Add the Firebase web app configuration to this Replit project to enable sign-in and Firestore."
      />
      <Card>
        <Text
          style={{
            color: colors.foreground,
            fontFamily: 'Manrope_700Bold',
            fontSize: 17,
          }}
        >
          Required app configuration
        </Text>
        {[
          'EXPO_PUBLIC_FIREBASE_API_KEY',
          'EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN',
          'EXPO_PUBLIC_FIREBASE_PROJECT_ID',
          'EXPO_PUBLIC_FIREBASE_APP_ID',
          'EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID',
        ].map((key) => (
          <Text
            key={key}
            style={{
              color: colors.secondaryForeground,
              fontFamily: 'DMSans_500Medium',
              fontSize: 11,
            }}
          >
            {key}
          </Text>
        ))}
      </Card>
      <Notice>
        Enable Email/Password sign-in and create a Firestore database on the
        Firebase Spark plan. Apply the included Firestore rules before use. Do
        not add a service-account private key to the mobile app.
      </Notice>
    </Page>
  );
}
