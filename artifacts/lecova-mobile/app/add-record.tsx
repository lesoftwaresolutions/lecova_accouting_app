import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import {
  ActionButton,
  BrandHeader,
  Card,
  Field,
  FormPage,
  Notice,
} from '@/components/lecova-ui';
import {
  addMileage,
  addTransaction,
  calculateMileageClaimPence,
  currentTaxYear,
  formatPence,
  listMileage,
  taxYearForDate,
  todayISODate,
  type TransactionKind,
} from '@/lib/finance';
import { useAuth } from '@/providers/auth-provider';
import type { VehicleDto } from '@workspace/contracts';
import { ApiError, api, apiMode, newClientRef } from '@/lib/api';
import { Chips } from '@/components/api-ui';
import { useColors } from '@/hooks/useColors';

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'The record could not be saved. Check your connection and try again.';
}

export default function AddRecordScreen() {
  const colors = useColors();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ type?: string; kind?: string }>();
  const recordType = params.type === 'mileage' ? 'mileage' : 'transaction';
  const requestedKind = params.kind === 'income' ? 'income' : 'expense';
  const { user } = useAuth();
  const uid = user?.uid ?? '';
  const [transactionKind, setTransactionKind] =
    useState<TransactionKind>(requestedKind);
  const [date, setDate] = useState(todayISODate());
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Travel');
  const [amount, setAmount] = useState('');
  const [allowable, setAllowable] = useState(true);
  const [purpose, setPurpose] = useState('');
  const [miles, setMiles] = useState('');
  const [formError, setFormError] = useState('');
  // One reference per screen, so a retried save never creates a second record.
  const [clientRef] = useState(newClientRef);
  const [duplicateWarning, setDuplicateWarning] = useState(false);
  const [vehicleId, setVehicleId] = useState<string>('');
  const vehiclesQuery = useQuery({
    queryKey: ['api', '/vehicles'],
    queryFn: () => api<VehicleDto[]>('/vehicles'),
    enabled: apiMode && recordType === 'mileage',
  });
  const activeVehicles = (vehiclesQuery.data ?? []).filter((v) => v.active);

  const mileageQuery = useQuery({
    queryKey: ['mileage', uid],
    queryFn: () => listMileage(uid),
    enabled: Boolean(uid) && recordType === 'mileage',
  });

  const transactionMutation = useMutation({
    mutationFn: (confirmDuplicate: boolean) => {
      if (!user) throw new Error('Sign in to save a transaction.');
      const amountNumber = Number(amount);
      if (!Number.isFinite(amountNumber) || amountNumber <= 0) {
        throw new Error('Enter an amount greater than zero.');
      }
      if (!description.trim()) throw new Error('Add a description.');
      if (!category.trim()) throw new Error('Add a category.');
      return addTransaction(user.uid, {
        date,
        kind: transactionKind,
        description: description.trim(),
        category: category.trim(),
        amountPence: Math.round(amountNumber * 100),
        allowable: transactionKind === 'expense' ? allowable : false,
        source: '',
        taxYear: taxYearForDate(date),
      }, { clientRef, confirmDuplicate });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['transactions', uid] });
      router.back();
    },
  });

  const mileageMutation = useMutation({
    mutationFn: () => {
      if (!user) throw new Error('Sign in to save a journey.');
      const milesNumber = Number(miles);
      if (!purpose.trim()) throw new Error('Add the business purpose.');
      if (!Number.isFinite(milesNumber) || milesNumber <= 0) {
        throw new Error('Enter a distance greater than zero.');
      }
      const taxYear = taxYearForDate(date);
      const priorYearMiles = (mileageQuery.data ?? [])
        .filter((item) => item.taxYear === taxYear)
        .reduce((sum, item) => sum + item.miles, 0);
      return addMileage(user.uid, {
        date,
        purpose: purpose.trim(),
        miles: milesNumber,
        amountPence: calculateMileageClaimPence(milesNumber, priorYearMiles, taxYear),
        taxYear,
      }, { clientRef, vehicleId: vehicleId || null });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['mileage', uid] });
      await queryClient.invalidateQueries({ queryKey: ['transactions', uid] });
      router.back();
    },
  });

  const isSaving = transactionMutation.isPending || mileageMutation.isPending;
  const mutationError = transactionMutation.error ?? mileageMutation.error;
  const submit = async (confirmDuplicate = false) => {
    setFormError('');
    setDuplicateWarning(false);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setFormError('Enter the date in YYYY-MM-DD format.');
      return;
    }
    try {
      if (recordType === 'mileage') {
        await mileageMutation.mutateAsync();
      } else {
        await transactionMutation.mutateAsync(confirmDuplicate);
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === 'possible_duplicate') {
        setDuplicateWarning(true);
        return;
      }
      setFormError(errorMessage(error));
    }
  };

  const parsedMiles = Number(miles);
  const previewClaim =
    Number.isFinite(parsedMiles) && parsedMiles > 0
      ? calculateMileageClaimPence(parsedMiles, 0, /^\d{4}-\d{2}-\d{2}$/.test(date) ? taxYearForDate(date) : currentTaxYear())
      : 0;

  return (
    <FormPage>
      <BrandHeader
        eyebrow="Your books"
        title={recordType === 'mileage' ? 'Log a journey.' : 'Add a transaction.'}
        description={
          recordType === 'mileage'
            ? 'Record business travel only. Keep personal journeys separate.'
            : 'Add a clear record of business income or costs.'
        }
      />
      <Card>
        {recordType === 'transaction' ? (
          <>
            <View style={{ flexDirection: 'row', gap: 9 }}>
              {(['income', 'expense'] as const).map((kind) => (
                <Pressable
                  key={kind}
                  accessibilityRole="button"
                  accessibilityState={{ selected: transactionKind === kind }}
                  onPress={() => setTransactionKind(kind)}
                  testID={`button-transaction-kind-${kind}`}
                  style={{
                    flex: 1,
                    minHeight: 44,
                    borderRadius: 10,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor:
                      transactionKind === kind
                        ? colors.primary
                        : colors.secondary,
                  }}
                >
                  <Text
                    style={{
                      color:
                        transactionKind === kind
                          ? colors.primaryForeground
                          : colors.secondaryForeground,
                      fontFamily: 'DMSans_700Bold',
                      fontSize: 13,
                      textTransform: 'capitalize',
                    }}
                  >
                    {kind}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Field
              label="Description"
              value={description}
              onChangeText={setDescription}
              placeholder="What was this for?"
              autoCapitalize="sentences"
              testID="input-transaction-description"
            />
            <Field
              label="Category"
              value={category}
              onChangeText={setCategory}
              placeholder="e.g. Travel"
              autoCapitalize="words"
              testID="input-transaction-category"
            />
            <Field
              label="Amount in pounds"
              value={amount}
              onChangeText={setAmount}
              placeholder="0.00"
              keyboardType="decimal-pad"
              testID="input-transaction-amount"
            />
            <Field
              label="Date"
              value={date}
              onChangeText={setDate}
              placeholder="YYYY-MM-DD"
              autoCapitalize="none"
              testID="input-record-date"
            />
            {transactionKind === 'expense' ? (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: allowable }}
                onPress={() => setAllowable(!allowable)}
                testID="button-toggle-allowable"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 9,
                  paddingVertical: 5,
                }}
              >
                <Feather
                  name={allowable ? 'check-square' : 'square'}
                  size={18}
                  color={colors.primary}
                />
                <Text
                  style={{
                    color: colors.foreground,
                    fontFamily: 'DMSans_500Medium',
                    fontSize: 12,
                  }}
                >
                  Mark as an allowable business cost
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : (
          <>
            <Field
              label="Journey purpose"
              value={purpose}
              onChangeText={setPurpose}
              placeholder="e.g. Visit to a client"
              autoCapitalize="sentences"
              testID="input-mileage-purpose"
            />
            {apiMode ? (
              activeVehicles.length ? (
                <>
                  <Text style={{ color: colors.foreground, fontFamily: 'DMSans_600SemiBold', fontSize: 12 }}>Vehicle</Text>
                  <Chips
                    options={[{ value: '', label: 'Not set' }, ...activeVehicles.map((v) => ({ value: v.id, label: v.name }))]}
                    value={vehicleId}
                    onChange={setVehicleId}
                  />
                  <Text style={{ color: colors.mutedForeground, fontFamily: 'DMSans_400Regular', fontSize: 11, lineHeight: 16 }}>
                    The claim follows the HMRC rule for the vehicle type. Bicycles get no simplified mileage deduction for the self-employed.
                  </Text>
                </>
              ) : (
                <ActionButton title="Add a vehicle first (optional)" icon="truck" tone="secondary" onPress={() => router.push('/vehicles')} />
              )
            ) : null}
            <Field
              label="Business miles"
              value={miles}
              onChangeText={setMiles}
              placeholder="0.0"
              keyboardType="decimal-pad"
              testID="input-mileage-distance"
            />
            <Field
              label="Date"
              value={date}
              onChangeText={setDate}
              placeholder="YYYY-MM-DD"
              autoCapitalize="none"
              testID="input-record-date"
            />
            <Card
              style={{
                backgroundColor: colors.secondary,
                borderColor: colors.secondary,
              }}
            >
              <Text
                style={{
                  color: colors.secondaryForeground,
                  fontFamily: 'DMSans_600SemiBold',
                  fontSize: 12,
                }}
              >
                Estimated claim for this journey
              </Text>
              <Text
                style={{
                  color: colors.foreground,
                  fontFamily: 'Manrope_700Bold',
                  fontSize: 22,
                }}
              >
                {formatPence(previewClaim)}
              </Text>
              <Text
                style={{
                  color: colors.mutedForeground,
                  fontFamily: 'DMSans_400Regular',
                  fontSize: 11,
                }}
              >
                {apiMode
                  ? 'Car and van rate shown. The final claim is worked out from the vehicle type and your other journeys this tax year.'
                  : 'The final claim uses your other journeys in this tax year.'}
              </Text>
            </Card>
          </>
        )}
        {formError || mutationError ? (
          <Text
            accessibilityRole="alert"
            style={{
              color: colors.destructive,
              fontFamily: 'DMSans_500Medium',
              fontSize: 12,
              lineHeight: 18,
            }}
          >
            {formError ||
              errorMessage(mutationError)}
          </Text>
        ) : null}
        {duplicateWarning ? (
          <Notice>
            This looks like a record you already have (same date, amount and description). Save it anyway only if it is a separate payment.
          </Notice>
        ) : null}
        {duplicateWarning ? (
          <ActionButton
            title="Save anyway"
            tone="secondary"
            icon="copy"
            onPress={() => void submit(true)}
            testID="button-save-anyway"
          />
        ) : null}
        <ActionButton
          title={isSaving ? 'Saving…' : 'Save record'}
          icon="check"
          onPress={() => void submit()}
          disabled={
            isSaving ||
            (recordType === 'mileage' &&
              (mileageQuery.isLoading || mileageQuery.isError))
          }
          testID="button-save-record"
        />
        <ActionButton
          title="Cancel"
          tone="secondary"
          onPress={() => router.back()}
          testID="button-cancel-record"
        />
      </Card>
      {recordType === 'mileage' && mileageQuery.isError ? (
        <Notice>
          Your existing mileage records could not be checked, so the claim
          cannot be calculated safely. Retry from the mileage page, then try
          again.
        </Notice>
      ) : null}
    </FormPage>
  );
}
