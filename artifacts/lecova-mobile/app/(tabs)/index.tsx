import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import {
  ActionButton,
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
  listMileage,
  listTransactions,
} from '@/lib/finance';
import { useAuth } from '@/providers/auth-provider';
import { apiMode } from '@/lib/api';

const TOOLS = [
  { title: 'Scan a receipt', icon: 'camera', href: '/scan' },
  { title: 'Import bank statement', icon: 'upload', href: '/import' },
  { title: 'Invoices', icon: 'file-text', href: '/invoices' },
  { title: 'Delivery platforms', icon: 'truck', href: '/platforms' },
  { title: 'Vehicles', icon: 'navigation', href: '/vehicles' },
  { title: 'Reports', icon: 'bar-chart-2', href: '/reports' },
  { title: 'Ask about your books', icon: 'message-circle', href: '/assistant' },
] as const;
import { useColors } from '@/hooks/useColors';

export default function HomeScreen() {
  const colors = useColors();
  const router = useRouter();
  const { user } = useAuth();
  const uid = user?.uid ?? '';
  const taxYear = currentTaxYear();
  const transactions = useQuery({
    queryKey: ['transactions', uid],
    queryFn: () => listTransactions(uid),
    enabled: Boolean(uid),
  });
  const mileage = useQuery({
    queryKey: ['mileage', uid],
    queryFn: () => listMileage(uid),
    enabled: Boolean(uid),
  });

  const yearTransactions = (transactions.data ?? []).filter((item) =>
    isInTaxYear(item.date, taxYear),
  );
  const yearMileage = (mileage.data ?? []).filter((item) =>
    isInTaxYear(item.date, taxYear),
  );
  const incomePence = yearTransactions
    .filter((item) => item.kind === 'income')
    .reduce((sum, item) => sum + item.amountPence, 0);
  const expensesPence = yearTransactions
    .filter((item) => item.kind === 'expense')
    .reduce((sum, item) => sum + item.amountPence, 0);
  const mileageTotal = yearMileage.reduce((sum, item) => sum + item.miles, 0);

  return (
    <Page
      refreshing={transactions.isRefetching || mileage.isRefetching}
      onRefresh={() => {
        void transactions.refetch();
        void mileage.refetch();
      }}
    >
      <BrandHeader
        eyebrow={`${formatTaxYear(taxYear)} tax year`}
        title="Your books, clearly."
        description="A live view of the records you add to this account."
        right={
          <IconButton
            icon="settings"
            accessibilityLabel="Open account settings"
            onPress={() => router.push('/settings')}
            testID="button-open-settings"
          />
        }
      />
      <Card
        style={{
          backgroundColor: colors.primary,
          borderColor: colors.primary,
          paddingVertical: 21,
        }}
      >
        <Text
          style={{
            color: colors.primaryForeground,
            fontFamily: 'DMSans_700Bold',
            fontSize: 10,
            letterSpacing: 1.2,
            textTransform: 'uppercase',
          }}
        >
          The essentials, in view
        </Text>
        <Text
          style={{
            color: colors.primaryForeground,
            fontFamily: 'Manrope_700Bold',
            fontSize: 23,
            lineHeight: 30,
          }}
        >
          Every figure comes from your records.
        </Text>
        <Text
          style={{
            color: colors.primaryForeground,
            fontFamily: 'DMSans_400Regular',
            fontSize: 13,
            lineHeight: 19,
            opacity: 0.82,
          }}
        >
          Add income, costs and business journeys as you work.
        </Text>
      </Card>
      {transactions.isLoading || mileage.isLoading ? (
        <LoadingState />
      ) : transactions.isError || mileage.isError ? (
        <ErrorState
          onRetry={() => {
            void transactions.refetch();
            void mileage.refetch();
          }}
        />
      ) : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <MetricCard
              label="Income"
              value={formatPence(incomePence)}
              note="Recorded this tax year"
              icon="trending-up"
            />
            <MetricCard
              label="Expenses"
              value={formatPence(expensesPence)}
              note="Recorded this tax year"
              icon="trending-down"
            />
            <MetricCard
              label="Business miles"
              value={mileageTotal.toLocaleString('en-GB')}
              note="Logged this tax year"
              icon="map"
            />
            <MetricCard
              label="Profit before reliefs"
              value={formatPence(incomePence - expensesPence)}
              note="Income less recorded expenses"
              icon="bar-chart-2"
            />
          </View>
          <SectionTitle
            title="Add a record"
            trailing={
              <Text
                style={{
                  color: colors.mutedForeground,
                  fontFamily: 'DMSans_400Regular',
                  fontSize: 11,
                }}
              >
                Your data stays private
              </Text>
            }
          />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <ActionButton
                title="Income or expense"
                icon="plus"
                onPress={() => router.push('/add-record?type=transaction')}
                testID="button-add-transaction"
              />
            </View>
            <View style={{ flex: 1 }}>
              <ActionButton
                title="Mileage"
                icon="navigation"
                tone="secondary"
                onPress={() => router.push('/add-record?type=mileage')}
                testID="button-add-mileage"
              />
            </View>
          </View>
          {apiMode ? (
            <>
              <SectionTitle title="More tools" />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {TOOLS.map((t) => (
                  <View key={t.href} style={{ width: '48%' }}>
                    <ActionButton title={t.title} icon={t.icon} tone="secondary" onPress={() => router.push(t.href)} testID={`button-tool-${t.href.slice(1)}`} />
                  </View>
                ))}
              </View>
            </>
          ) : null}
          <SectionTitle title="Recent transactions" />
          {yearTransactions.length === 0 ? (
            <Card>
              <Text
                style={{
                  color: colors.foreground,
                  fontFamily: 'Manrope_700Bold',
                  fontSize: 15,
                }}
              >
                A clear start
              </Text>
              <Text
                style={{
                  color: colors.mutedForeground,
                  fontFamily: 'DMSans_400Regular',
                  fontSize: 13,
                  lineHeight: 19,
                }}
              >
                Your dashboard will fill in from the income and expenses you
                record.
              </Text>
            </Card>
          ) : (
            yearTransactions.slice(0, 3).map((item) => (
              <Card
                key={item.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <Text
                    style={{
                      color: colors.foreground,
                      fontFamily: 'DMSans_600SemiBold',
                      fontSize: 13,
                    }}
                  >
                    {item.description}
                  </Text>
                  <Text
                    style={{
                      color: colors.mutedForeground,
                      fontFamily: 'DMSans_400Regular',
                      fontSize: 11,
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
                    fontSize: 13,
                  }}
                >
                  {item.kind === 'expense' ? '−' : '+'}
                  {formatPence(item.amountPence)}
                </Text>
              </Card>
            ))
          )}
          <Notice>
            This summary is based only on records you add. It is not tax advice
            and does not submit a tax return.
          </Notice>
        </>
      )}
    </Page>
  );
}
