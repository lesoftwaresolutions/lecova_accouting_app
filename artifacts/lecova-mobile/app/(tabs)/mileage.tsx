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
  Notice,
  Page,
} from '@/components/lecova-ui';
import {
  currentTaxYear,
  formatPence,
  formatTaxYear,
  higherMileageRatePence,
  isInTaxYear,
  listMileage,
} from '@/lib/finance';
import { useAuth } from '@/providers/auth-provider';
import { useColors } from '@/hooks/useColors';
import type { MileageSummaryDto } from '@workspace/contracts';
import { api, apiMode } from '@/lib/api';

export default function MileageScreen() {
  const colors = useColors();
  const router = useRouter();
  const { user } = useAuth();
  const uid = user?.uid ?? '';
  const taxYear = currentTaxYear();
  const query = useQuery({
    queryKey: ['mileage', uid],
    queryFn: () => listMileage(uid),
    enabled: Boolean(uid),
  });
  const records = (query.data ?? []).filter((item) =>
    isInTaxYear(item.date, taxYear),
  );
  const totalMiles = records.reduce((sum, item) => sum + item.miles, 0);
  const summary = useQuery({
    queryKey: ['api', `/mileage/summary?taxYear=${taxYear}`],
    queryFn: () => api<MileageSummaryDto>(`/mileage/summary?taxYear=${taxYear}`),
    enabled: apiMode && Boolean(uid),
  });
  // In API mode the claim is worked out per vehicle on the server, so it is
  // read from the summary rather than added up journey by journey.
  const totalClaimPence = apiMode
    ? Math.round((summary.data?.estimatedClaim ?? 0) * 100)
    : records.reduce((sum, item) => sum + item.amountPence, 0);

  return (
    <Page
      refreshing={query.isRefetching}
      onRefresh={() => {
        void query.refetch();
        if (apiMode) void summary.refetch();
      }}
    >
      <BrandHeader
        eyebrow={`Your books · ${formatTaxYear(taxYear)}`}
        title="Mileage log"
        description="Keep business journeys with your other records."
        right={
          <IconButton
            icon="settings"
            accessibilityLabel="Open account settings"
            onPress={() => router.push('/settings')}
          />
        }
      />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Card style={{ flex: 1 }}>
          <Text
            style={{
              color: colors.mutedForeground,
              fontFamily: 'DMSans_700Bold',
              fontSize: 10,
              letterSpacing: 0.7,
              textTransform: 'uppercase',
            }}
          >
            Business miles
          </Text>
          <Text
            style={{
              color: colors.foreground,
              fontFamily: 'Manrope_700Bold',
              fontSize: 21,
            }}
          >
            {totalMiles.toLocaleString('en-GB')}
          </Text>
        </Card>
        <Card style={{ flex: 1 }}>
          <Text
            style={{
              color: colors.mutedForeground,
              fontFamily: 'DMSans_700Bold',
              fontSize: 10,
              letterSpacing: 0.7,
              textTransform: 'uppercase',
            }}
          >
            Mileage claim
          </Text>
          <Text
            style={{
              color: colors.foreground,
              fontFamily: 'Manrope_700Bold',
              fontSize: 21,
            }}
          >
            {formatPence(totalClaimPence)}
          </Text>
        </Card>
      </View>
      <ActionButton
        title="Log a business journey"
        icon="plus"
        onPress={() => router.push('/add-record?type=mileage')}
        testID="button-new-mileage"
      />
      {query.isLoading ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState onRetry={() => void query.refetch()} />
      ) : records.length === 0 ? (
        <EmptyState
          icon="navigation"
          title="No journeys logged yet"
          description="Add a business trip to start building this tax year's mileage record."
          action={
            <ActionButton
              title="Log first journey"
              icon="plus"
              onPress={() => router.push('/add-record?type=mileage')}
              testID="button-empty-add-mileage"
            />
          }
        />
      ) : (
        records.map((item) => (
          <Card
            key={item.id}
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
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
                {item.purpose}
              </Text>
              <Text
                style={{
                  color: colors.mutedForeground,
                  fontFamily: 'DMSans_400Regular',
                  fontSize: 11,
                }}
              >
                {item.date} · {item.miles.toLocaleString('en-GB')} miles
              </Text>
            </View>
            <Text
              style={{
                color: colors.accentForeground,
                fontFamily: 'Manrope_700Bold',
                fontSize: 13,
              }}
            >
              {apiMode ? '' : formatPence(item.amountPence)}
            </Text>
          </Card>
        ))
      )}
      <Notice>
        {apiMode
          ? 'Claims follow the HMRC simplified rate for each vehicle type: cars and vans share one 10,000-mile band, motorcycles are 24p a mile, and bicycles get no simplified mileage deduction for the self-employed. Manage vehicles from Home.'
          : `Claim estimates use the HMRC simplified car and van rates for ${formatTaxYear(taxYear)}: ${higherMileageRatePence(taxYear)}p for the first 10,000 business miles and 25p after that. Check current HMRC guidance for your circumstances.`}
      </Notice>
    </Page>
  );
}
