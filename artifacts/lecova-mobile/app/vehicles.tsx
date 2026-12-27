import { useState } from 'react';
import type { MileageSummaryDto, VehicleDto } from '@workspace/contracts';
import { ActionButton, BrandHeader, Card, EmptyState, ErrorState, Field, LoadingState, Notice, Page } from '@/components/lecova-ui';
import { Chips, Row, Small, Tag, money, useApiMutation, useApiQuery } from '@/components/api-ui';
import { api } from '@/lib/api';
import { currentTaxYear, formatTaxYear } from '@/lib/finance';

export const VEHICLE_TYPES = [
  { value: 'bicycle', label: 'Bicycle' },
  { value: 'e_bicycle', label: 'E-bike' },
  { value: 'motorcycle', label: 'Motorcycle' },
  { value: 'scooter', label: 'Scooter' },
  { value: 'car', label: 'Car' },
  { value: 'electric_car', label: 'Electric car' },
  { value: 'van', label: 'Van' },
  { value: 'electric_van', label: 'Electric van' },
] as const;
const METHODS = [
  { value: 'simplified_mileage', label: 'Mileage rate' },
  { value: 'actual_costs', label: 'Actual costs' },
  { value: 'undecided', label: 'Not sure yet' },
] as const;

export default function VehiclesScreen() {
  const taxYear = currentTaxYear();
  const vehicles = useApiQuery<VehicleDto[]>('/vehicles');
  const summary = useApiQuery<MileageSummaryDto>(`/mileage/summary?taxYear=${taxYear}`);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<VehicleDto['type']>('car');
  const [method, setMethod] = useState<VehicleDto['claimMethod']>('simplified_mileage');
  const [error, setError] = useState('');
  const create = useApiMutation(() => api('/vehicles', { body: { name: name.trim(), type, claimMethod: method } }));
  const isBike = type === 'bicycle' || type === 'e_bicycle';
  return (
    <Page refreshing={vehicles.isRefetching} onRefresh={() => { void vehicles.refetch(); void summary.refetch(); }}>
      <BrandHeader eyebrow="On the road" title="Vehicles." description="Each vehicle gets the HMRC rule for its type. Log journeys against a vehicle from the Mileage tab." />
      {summary.data ? (
        <Card>
          <Row label={`Business miles, ${formatTaxYear(taxYear)}`} value={summary.data.businessMiles.toLocaleString('en-GB')} strong />
          <Row label="Estimated mileage claim" value={money(summary.data.estimatedClaim)} />
          {summary.data.lines.map((l) => <Small key={l.vehicleId ?? 'none'}>{l.vehicleName}: {l.explanation}</Small>)}
          {summary.data.notes.map((n) => <Small key={n} tone="muted">{n}</Small>)}
        </Card>
      ) : null}
      {adding ? (
        <Card>
          <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Blue Honda PCX" testID="input-vehicle-name" />
          <Chips options={VEHICLE_TYPES} value={type} onChange={setType} />
          <Chips options={METHODS} value={method} onChange={setMethod} />
          {isBike && method === 'simplified_mileage' ? <Notice>HMRC simplified mileage rates for the self-employed cover cars, vans and motorcycles, not bicycles. LECOVA logs your miles but adds no mileage deduction; record bike costs as expenses instead.</Notice> : null}
          {error ? <Notice>{error}</Notice> : null}
          <ActionButton title="Save vehicle" icon="check" disabled={create.isPending} testID="button-vehicle-save" onPress={async () => {
            setError('');
            if (!name.trim()) { setError('Give the vehicle a name.'); return; }
            try { await create.mutateAsync(undefined); setAdding(false); setName(''); } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
          }} />
          <ActionButton title="Cancel" tone="secondary" onPress={() => setAdding(false)} />
        </Card>
      ) : <ActionButton title="Add a vehicle" icon="plus" onPress={() => setAdding(true)} testID="button-add-vehicle" />}
      {vehicles.isLoading ? <LoadingState /> : vehicles.isError ? <ErrorState onRetry={() => void vehicles.refetch()} /> : vehicles.data?.length ? vehicles.data.map((v) => (
        <Card key={v.id} style={{ gap: 4 }}>
          <Row label={v.name} sub={`${VEHICLE_TYPES.find((t) => t.value === v.type)?.label} · ${METHODS.find((m) => m.value === v.claimMethod)?.label}`} />
          {!v.active ? <Tag>retired</Tag> : null}
        </Card>
      )) : <EmptyState icon="truck" title="No vehicles yet" description="Add your bike, scooter, car or van." />}
    </Page>
  );
}
