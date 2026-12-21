import { useState } from 'react';
import { VEHICLE_TYPES, type JourneyDto, type MileageSummaryDto, type VehicleDto } from '@workspace/contracts';
import { Bike, Car, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { ErrorState, EmptyState, LoadingState, PageHeading } from '@/components/app-shell';
import { Field, Modal, Notice, NotesList, Section, useAction, useApi, useConfirm } from '@/components/kit';
import { api, downloadFile, newClientRef } from '@/lib/api';
import { canWrite, useBusiness } from '@/lib/auth';
import { currentTaxYear, money, numberOrNull, recentTaxYears, shortDate, taxYearLabel, todayISO } from '@/lib/format';

const typeLabel = (t: string) => VEHICLE_TYPES.find((v) => v.value === t)?.label ?? t;
const isBike = (t: string) => t === 'bicycle' || t === 'e_bicycle';

function VehicleForm({ existing, onClose }: { existing: VehicleDto | null; onClose: () => void }) {
  const business = useBusiness();
  const [f, setF] = useState({ name: existing?.name ?? '', type: existing?.type ?? 'car', registration: existing?.registration ?? '', claimMethod: existing?.claimMethod ?? 'simplified_mileage', businessUsePercent: String(existing?.businessUsePercent ?? 100), notes: existing?.notes ?? '' });
  const save = useAction(() => {
    const body = { ...f, registration: f.registration || null, notes: f.notes || null, businessUsePercent: Number(f.businessUsePercent) };
    return existing ? api(`/vehicles/${existing.id}`, { method: 'PATCH', body }) : api('/vehicles', { body });
  }, { success: 'Vehicle saved', onSuccess: onClose });
  const company = business.type === 'limited_company';
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <div className="form-grid">
        <Field label="Name"><input className="input" required placeholder="e.g. Blue Honda PCX" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="input-vehicle-name" /></Field>
        <Field label="Type"><select className="select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as VehicleDto['type'] })} data-testid="select-vehicle-type">{VEHICLE_TYPES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</select></Field>
        {!isBike(f.type) && <Field label="Registration (optional)"><input className="input" value={f.registration} onChange={(e) => setF({ ...f, registration: e.target.value })} /></Field>}
        <Field label="How will you claim running costs?" hint={company ? 'For company vehicles and staff-owned vehicles LECOVA shows mileage at the approved rates for your records; it does not deduct it automatically.' : 'Simplified mileage replaces fuel, repairs and insurance. Once you use a method for a vehicle you normally keep it.'}>
          <select className="select" value={f.claimMethod} onChange={(e) => setF({ ...f, claimMethod: e.target.value as VehicleDto['claimMethod'] })}>
            <option value="simplified_mileage">Simplified mileage rate</option>
            <option value="actual_costs">Actual costs (fuel, repairs, insurance…)</option>
            <option value="undecided">Not decided yet</option>
          </select>
        </Field>
        {f.claimMethod === 'actual_costs' && <Field label="Business use %"><input className="input" type="number" min={0} max={100} value={f.businessUsePercent} onChange={(e) => setF({ ...f, businessUsePercent: e.target.value })} /></Field>}
        <Field label="Notes" full><textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      {isBike(f.type) && !company && f.claimMethod === 'simplified_mileage' && <Notice tone="warn">HMRC's simplified mileage rates for the self-employed cover cars, vans and motorcycles, not bicycles. LECOVA will log your miles but will not add a mileage deduction. Bicycle costs can be recorded as actual expenses instead.</Notice>}
      <div className="form-actions"><button type="button" className="button button-ghost" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={save.isPending} data-testid="button-save-vehicle">Save vehicle</button></div>
    </form>
  );
}

function JourneyForm({ vehicles, onClose }: { vehicles: VehicleDto[]; onClose: () => void }) {
  const [clientRef] = useState(newClientRef);
  const [mode, setMode] = useState<'miles' | 'odometer'>('miles');
  const [f, setF] = useState({ date: todayISO(), purpose: '', vehicleId: vehicles.find((v) => v.active)?.id ?? '', miles: '', odometerStart: '', odometerEnd: '', startLocation: '', endLocation: '', isBusiness: true, notes: '' });
  const save = useAction(() => api('/journeys', { body: {
    date: f.date, purpose: f.purpose, vehicleId: f.vehicleId || null, isBusiness: f.isBusiness, startLocation: f.startLocation || null, endLocation: f.endLocation || null, notes: f.notes || null, clientRef,
    ...(mode === 'miles' ? { miles: Number(f.miles) } : { odometerStart: numberOrNull(f.odometerStart), odometerEnd: numberOrNull(f.odometerEnd) }),
  } }), { success: 'Journey logged', onSuccess: onClose });
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <div className="form-grid">
        <Field label="Date"><input className="input" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Vehicle"><select className="select" value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })} data-testid="select-journey-vehicle"><option value="">Not specified</option>{vehicles.filter((v) => v.active).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
        <Field label="Purpose" full><input className="input" required placeholder="e.g. Deliveries, Leeds city centre" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} data-testid="input-journey-purpose" /></Field>
        <Field label="From (optional)"><input className="input" value={f.startLocation} onChange={(e) => setF({ ...f, startLocation: e.target.value })} /></Field>
        <Field label="To (optional)"><input className="input" value={f.endLocation} onChange={(e) => setF({ ...f, endLocation: e.target.value })} /></Field>
        <Field label="Enter distance as"><select className="select" value={mode} onChange={(e) => setMode(e.target.value as 'miles' | 'odometer')}><option value="miles">Miles</option><option value="odometer">Odometer readings</option></select></Field>
        {mode === 'miles' ? <Field label="Miles"><input className="input mono" type="number" step="0.1" min="0.1" required value={f.miles} onChange={(e) => setF({ ...f, miles: e.target.value })} data-testid="input-journey-miles" /></Field> : <>
          <Field label="Odometer start"><input className="input mono" type="number" step="0.1" min="0" required value={f.odometerStart} onChange={(e) => setF({ ...f, odometerStart: e.target.value })} /></Field>
          <Field label="Odometer end"><input className="input mono" type="number" step="0.1" min="0" required value={f.odometerEnd} onChange={(e) => setF({ ...f, odometerEnd: e.target.value })} /></Field>
        </>}
      </div>
      <label className="inline" style={{ fontSize: 12, marginTop: 12 }}><input type="checkbox" checked={f.isBusiness} onChange={(e) => setF({ ...f, isBusiness: e.target.checked })} /> Business journey (untick for private miles, which are never claimed)</label>
      <div className="form-actions"><button type="button" className="button button-ghost" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={save.isPending} data-testid="button-save-journey">Log journey</button></div>
    </form>
  );
}

export default function Mileage() {
  const business = useBusiness();
  const writable = canWrite(business);
  const [taxYear, setTaxYear] = useState(currentTaxYear());
  const vehicles = useApi<VehicleDto[]>('/vehicles');
  const journeys = useApi<JourneyDto[]>(`/journeys?taxYear=${taxYear}`);
  const summary = useApi<MileageSummaryDto>(`/mileage/summary?taxYear=${taxYear}`);
  const [vehicleForm, setVehicleForm] = useState<VehicleDto | 'new' | null>(null);
  const [journeyForm, setJourneyForm] = useState(false);
  const { confirm, element } = useConfirm();
  const delJourney = useAction((id: string) => api(`/journeys/${id}`, { method: 'DELETE' }), { success: 'Journey deleted' });
  const toggleVehicle = useAction((v: VehicleDto) => api(`/vehicles/${v.id}`, { method: 'PATCH', body: { active: !v.active } }));
  const vName = (id: string | null) => vehicles.data?.find((v) => v.id === id)?.name ?? 'Not specified';
  const s = summary.data;

  return <section className="content">
    <PageHeading eyebrow="On the road" title="Vehicles & mileage" description="Log business journeys for each vehicle. LECOVA applies the HMRC rate for each vehicle type and tells you when a rule does not apply." action={writable && <div className="inline"><button className="button button-ghost" onClick={() => setVehicleForm('new')} data-testid="button-new-vehicle"><Car /> Add vehicle</button><button className="button button-amber" onClick={() => setJourneyForm(true)} data-testid="button-new-journey"><Plus /> Log journey</button></div>} />
    <div className="toolbar"><div className="toolbar-left"><select className="select" value={taxYear} onChange={(e) => setTaxYear(e.target.value)} aria-label="Tax year">{recentTaxYears(6).map((y) => <option key={y} value={y}>Tax year {taxYearLabel(y)}</option>)}</select></div><button className="button button-ghost button-small" onClick={() => void downloadFile(`/exports/mileage?format=csv&taxYear=${taxYear}`, `lecova-mileage-${taxYear}.csv`)}><Download /> Mileage log CSV</button></div>
    <div className="dashboard-grid">
      <div className="card card-pad stat-card stat-sage span-4"><span className="card-label">Business miles</span><div className="metric" data-testid="metric-business-miles">{(s?.businessMiles ?? 0).toLocaleString('en-GB')}</div><div className="metric-note">{(s?.privateMiles ?? 0).toLocaleString('en-GB')} private miles also logged</div></div>
      <div className="card card-pad stat-card stat-accent span-4"><span className="card-label">{business.type === 'limited_company' ? 'At approved rates (for records)' : 'Estimated mileage claim'}</span><div className="metric" data-testid="metric-mileage-claim">{money(s?.estimatedClaim)}</div><div className="metric-note">rules checked {s?.rulesVerifiedAt ? shortDate(s.rulesVerifiedAt) : '—'}</div></div>
      <div className="card card-pad span-4"><span className="card-label">Vehicles</span><div className="metric">{vehicles.data?.filter((v) => v.active).length ?? 0}</div><div className="metric-note">active</div></div>
      {s && s.lines.length > 0 && <Section className="span-12" label="By vehicle" title="How the claim is worked out">
        <table className="data-table compact"><thead><tr><th>Vehicle</th><th>Type</th><th>Business miles</th><th>Method</th><th style={{ textAlign: 'right' }}>Estimate</th></tr></thead><tbody>{s.lines.map((l) => <tr key={l.vehicleId ?? 'none'}><td><strong>{l.vehicleName}</strong><div style={{ fontSize: 10, opacity: .7, maxWidth: 420 }}>{l.explanation}</div></td><td>{typeLabel(l.vehicleType)}</td><td className="mono">{l.businessMiles.toLocaleString('en-GB')}</td><td>{l.method.replaceAll('_', ' ')}</td><td className="amount">{l.claimable ? money(l.estimatedClaim) : '—'}</td></tr>)}</tbody></table>
        <NotesList notes={s.notes} />
      </Section>}
      <Section className="span-12" label="Your vehicles" title="Vehicles">
        {vehicles.isLoading ? <LoadingState rows={2} /> : vehicles.data?.length ? <table className="data-table compact"><thead><tr><th>Name</th><th>Type</th><th>Claim method</th><th>Status</th><th /></tr></thead><tbody>{vehicles.data.map((v) => <tr key={v.id} className={v.active ? '' : 'muted'}><td><strong>{v.name}</strong>{v.registration && <span className="tag" style={{ marginLeft: 6 }}>{v.registration}</span>}</td><td>{isBike(v.type) ? <Bike style={{ width: 14, verticalAlign: 'middle' }} /> : null} {typeLabel(v.type)}</td><td>{v.claimMethod.replaceAll('_', ' ')}</td><td>{v.active ? 'Active' : 'Retired'}</td><td><div className="row-actions">{writable && <><button className="icon-button" aria-label="Edit vehicle" onClick={() => setVehicleForm(v)}><Pencil /></button><button className="button button-ghost button-small" onClick={() => toggleVehicle.mutate(v)}>{v.active ? 'Retire' : 'Reactivate'}</button></>}</div></td></tr>)}</tbody></table> : <EmptyState title="Add your first vehicle" description="Bicycle, e-bike, motorcycle, scooter, car, electric car, van or electric van." action={writable ? <button className="button button-primary" onClick={() => setVehicleForm('new')}><Plus /> Add vehicle</button> : undefined} />}
      </Section>
      <Section className="span-12" label={`Tax year ${taxYearLabel(taxYear)}`} title="Journeys">
        {journeys.isLoading ? <LoadingState /> : journeys.isError ? <ErrorState onRetry={() => journeys.refetch()} /> : journeys.data?.length ? <div className="table-scroll"><table className="data-table compact"><thead><tr><th>Date</th><th>Purpose</th><th>Vehicle</th><th>Route</th><th style={{ textAlign: 'right' }}>Miles</th><th /></tr></thead><tbody>{journeys.data.map((j) => <tr key={j.id} className={j.isBusiness ? '' : 'muted'}><td className="mono">{shortDate(j.date)}</td><td><strong>{j.purpose}</strong>{!j.isBusiness && <span className="tag" style={{ marginLeft: 6 }}>private</span>}</td><td>{vName(j.vehicleId)}</td><td style={{ fontSize: 11 }}>{[j.startLocation, j.endLocation].filter(Boolean).join(' → ') || (j.odometerStart != null ? `odometer ${j.odometerStart} → ${j.odometerEnd}` : '—')}</td><td className="amount">{j.miles.toLocaleString('en-GB')}</td><td>{writable && <button className="icon-button" aria-label="Delete journey" onClick={async () => { if (await confirm(`Delete the ${j.miles}-mile journey on ${shortDate(j.date)}?`)) delJourney.mutate(j.id); }}><Trash2 /></button>}</td></tr>)}</tbody></table></div> : <EmptyState title="No journeys logged" description="Log journeys as you go. A record made at the time is the best evidence if HMRC asks." />}
      </Section>
    </div>
    {vehicleForm && <Modal wide title={vehicleForm === 'new' ? 'Add a vehicle' : `Edit ${vehicleForm.name}`} onClose={() => setVehicleForm(null)}><VehicleForm existing={vehicleForm === 'new' ? null : vehicleForm} onClose={() => setVehicleForm(null)} /></Modal>}
    {journeyForm && <Modal wide title="Log a journey" onClose={() => setJourneyForm(false)}><JourneyForm vehicles={vehicles.data ?? []} onClose={() => setJourneyForm(false)} /></Modal>}
    {element}
  </section>;
}
