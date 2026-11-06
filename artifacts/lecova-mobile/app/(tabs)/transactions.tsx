import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import {
  ActionButton,
  BrandHeader,
  Card,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingState,
  Page,
} from '@/components/lecova-ui';
import {
  currentTaxYear,
  formatPence,
  formatTaxYear,
  isInTaxYear,
  listTransactions,
} from '@/lib/finance';
import { useAuth } from '@/providers/auth-provider';
import { useColors } from '@/hooks/useColors';

export default function TransactionsScreen() {
  const colors = useColors();
  const router = useRouter();
  const { user } = useAuth();
  const uid = user?.uid ?? '';
  const taxYear = currentTaxYear();
  const query = useQuery({
    queryKey: ['transactions', uid],
    queryFn: () => listTransactions(uid),
    enabled: Boolean(uid),
  });
  const records = (query.data ?? []).filter((item) =>
    isInTaxYear(item.date, taxYear),
  );

  return (
    <Page
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
    >
      <BrandHeader
        eyebrow={`Your books · ${formatTaxYear(taxYear)}`}
        title="Transactions"
        description="Keep money in and out together, with each entry tied to your account."
        right={
          <IconButton
            icon="settings"
            accessibilityLabel="Open account settings"
            onPress={() => router.push('/settings')}
          />
        }
      />
      <ActionButton
        title="Add an income or expense"
        icon="plus"
        onPress={() => router.push('/add-record?type=transaction')}
        testID="button-new-transaction"
      />
      {query.isLoading ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState onRetry={() => void query.refetch()} />
      ) : records.length === 0 ? (
        <EmptyState
          icon="file-text"
          title="No transactions yet"
          description="Add your first income or expense. This list will show only records saved to your account."
          action={
            <ActionButton
              title="Add first transaction"
              icon="plus"
              onPress={() => router.push('/add-record?type=transaction')}
              testID="button-empty-add-transaction"
            />
          }
        />
      ) : (
        records.map((item) => (
          <Card key={item.id}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: 12,
              }}
            >
              <View style={{ flex: 1, gap: 4 }}>
                <Text
                  style={{
                    color: colors.foreground,
                    fontFamily: 'DMSans_600SemiBold',
                    fontSize: 14,
                  }}
                >
                  {item.description}
                </Text>
                <Text
                  style={{
                    color: colors.mutedForeground,
                    fontFamily: 'DMSans_400Regular',
                    fontSize: 12,
                  }}
                >
                  {item.category} · {item.date}
                </Text>
              </View>
              <Text
                style={{
                  color:
                    item.kind === 'income'
                      ? colors.accentForeground
                      : colors.foreground,
                  fontFamily: 'Manrope_700Bold',
                  fontSize: 14,
                }}
              >
                {item.kind === 'expense' ? '−' : '+'}
                {formatPence(item.amountPence)}
              </Text>
            </View>
            <Text
              style={{
                color: colors.mutedForeground,
                fontFamily: 'DMSans_500Medium',
                fontSize: 10,
                letterSpacing: 0.7,
                textTransform: 'uppercase',
              }}
            >
              {item.kind}
              {item.kind === 'expense'
                ? item.allowable
                  ? ' · allowable'
                  : ' · not marked allowable'
                : ''}
            </Text>
          </Card>
        ))
      )}
    </Page>
  );
}
