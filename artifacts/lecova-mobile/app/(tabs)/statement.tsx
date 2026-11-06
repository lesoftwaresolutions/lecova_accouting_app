import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import {
  BrandHeader,
  Card,
  ErrorState,
  IconButton,
  LoadingState,
  MetricCard,
  Notice,
  Page,
  SectionTitle,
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

export default function StatementScreen() {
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
  const records = (query.data ?? []).filter(
    (item) => isInTaxYear(item.date, taxYear) && item.kind === 'expense',
  );
  const income = (query.data ?? [])
    .filter(
      (item) =>
        isInTaxYear(item.date, taxYear) && item.kind === 'income',
    )
    .reduce((sum, item) => sum + item.amountPence, 0);
  const allowableExpenses = records
    .filter((item) => item.allowable)
    .reduce((sum, item) => sum + item.amountPence, 0);
  const profit = income - allowableExpenses;
  const byCategory = records
    .filter((item) => item.allowable)
    .reduce<Record<string, number>>((totals, item) => {
      totals[item.category] = (totals[item.category] ?? 0) + item.amountPence;
      return totals;
    }, {});

  return (
    <Page
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
    >
      <BrandHeader
        eyebrow={`Preparation view · ${formatTaxYear(taxYear)}`}
        title="Self Assessment"
        description="Review the figures from your own records before year-end."
        right={
          <IconButton
            icon="settings"
            accessibilityLabel="Open account settings"
            onPress={() => router.push('/settings')}
          />
        }
      />
      {query.isLoading ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState onRetry={() => void query.refetch()} />
      ) : (
        <>
          <Card
            style={{
              backgroundColor: colors.primary,
              borderColor: colors.primary,
              paddingVertical: 20,
            }}
          >
            <Text
              style={{
                color: colors.primaryForeground,
                fontFamily: 'DMSans_700Bold',
                fontSize: 10,
                letterSpacing: 1,
                textTransform: 'uppercase',
              }}
            >
              Profit before other reliefs
            </Text>
            <Text
              style={{
                color: colors.primaryForeground,
                fontFamily: 'Manrope_700Bold',
                fontSize: 32,
              }}
            >
              {formatPence(profit)}
            </Text>
            <Text
              style={{
                color: colors.primaryForeground,
                fontFamily: 'DMSans_400Regular',
                fontSize: 12,
                opacity: 0.84,
              }}
            >
              Recorded income less allowable recorded expenses
            </Text>
          </Card>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <MetricCard
              label="Income"
              value={formatPence(income)}
              icon="trending-up"
            />
            <MetricCard
              label="Allowable costs"
              value={formatPence(allowableExpenses)}
              icon="trending-down"
            />
          </View>
          <SectionTitle title="Allowable costs by category" />
          {Object.keys(byCategory).length === 0 ? (
            <Card>
              <Text
                style={{
                  color: colors.mutedForeground,
                  fontFamily: 'DMSans_400Regular',
                  fontSize: 13,
                  lineHeight: 19,
                }}
              >
                No allowable expenses are recorded for this tax year yet.
              </Text>
            </Card>
          ) : (
            Object.entries(byCategory).map(([category, amount]) => (
              <Card
                key={category}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    color: colors.foreground,
                    fontFamily: 'DMSans_500Medium',
                    fontSize: 13,
                  }}
                >
                  {category}
                </Text>
                <Text
                  style={{
                    color: colors.foreground,
                    fontFamily: 'Manrope_700Bold',
                    fontSize: 13,
                  }}
                >
                  {formatPence(amount)}
                </Text>
              </Card>
            ))
          )}
          <Notice>
            This is a summary of records entered in LECOVA. It is not tax advice
            and does not submit a tax return. Review figures and filing
            requirements with HMRC or a qualified adviser.
          </Notice>
        </>
      )}
    </Page>
  );
}
