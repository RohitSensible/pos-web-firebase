import { useEffect, useRef, useState } from 'react';
import { CircleCheck, KeyRound, Phone, QrCode, Search, Smartphone } from 'lucide-react';
import { PageHeading } from '../components/PageHeading.tsx';
import { ActionPopup } from './ActionPopup.tsx';
import { decodeBarcodeImage } from './barcodeReader.ts';
import { GiveOutletAccess, OutletAccessByMobile, SearchField, StatusBadge } from './OutletAccessByMobile.tsx';
import './OutletAccessByMobile.css';

// Internal-team tool (shown only when the server marks the signed-in account as an
// internal admin; the server re-checks that on every request). It can add access
// for the signed-in account after a device lookup.
interface Outlet { id: string; name: string; branch: string; active: boolean; selfHasAccess: boolean }
interface Lookup { outlets: Outlet[] }

export function OutletAccessAdminDialog({ token, onClose, onChanged, onSessionExpired, initialMode = 'device', asPage = false }: {
  token: string; onClose?: () => void; onChanged: () => void; onSessionExpired: () => void; initialMode?: 'device' | 'mobile';
  /** Render as a full workspace page (sidebar) instead of a popup. */ asPage?: boolean;
}) {
  const [mode, setMode] = useState<'device' | 'mobile'>(initialMode);
  const manualDeviceInput = useRef<HTMLInputElement>(null);
  const [mobileBusy, setMobileBusy] = useState(false);
  const deviceQrInput = useRef<HTMLInputElement>(null);
  const qrPreviewImage = useRef<HTMLImageElement>(null);
  const qrPreviewPlaceholder = useRef<HTMLDivElement>(null);
  const qrPreviewUrl = useRef('');
  const [deviceId, setDeviceId] = useState('');
  const [manualDeviceId, setManualDeviceId] = useState('');
  const [deviceQrFileName, setDeviceQrFileName] = useState('');
  const [readingQr, setReadingQr] = useState(false);
  const [outletId, setOutletId] = useState('');
  const [found, setFound] = useState<Lookup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => () => {
    if (qrPreviewUrl.current) URL.revokeObjectURL(qrPreviewUrl.current);
  }, []);

  const reset = () => { setFound(null); setOutletId(''); setError(''); setDone(''); };
  const clearQrPreview = () => {
    if (qrPreviewUrl.current) URL.revokeObjectURL(qrPreviewUrl.current);
    qrPreviewUrl.current = '';
    if (qrPreviewImage.current) {
      qrPreviewImage.current.src = '';
      qrPreviewImage.current.hidden = true;
    }
    if (qrPreviewPlaceholder.current) qrPreviewPlaceholder.current.hidden = false;
  };
  async function readDeviceQr(file: File) {
    reset();
    setDeviceId('');
    setManualDeviceId('');
    setDeviceQrFileName(file.name);
    setReadingQr(true);
    try {
      const decoded = (await decodeBarcodeImage(file)).trim();
      setDeviceId(decoded);
      setManualDeviceId(decoded);
      await lookup(decoded);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to read this QR image.');
    } finally {
      setReadingQr(false);
    }
  }
  async function post<T>(action: 'lookup' | 'grant', body: Record<string, unknown>): Promise<T | null> {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/auth/outlet-access/${action}`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
      if (response.status === 401) { onSessionExpired(); return null; }
      const result = await response.json() as { success?: boolean; message?: string; data?: T };
      if (!response.ok || !result.data) { setError(result.message || 'Unable to complete this request. Nothing was changed.'); return null; }
      return result.data;
    } catch { setError('Cannot reach the server. Nothing was changed.'); return null; }
    finally { setBusy(false); }
  }
  async function lookup(deviceIdValue: string) {
    reset();
    if (!deviceIdValue.trim()) { setError('Enter a device ID or select an image containing its QR code.'); return; }
    const data = await post<Lookup>('lookup', { deviceId: deviceIdValue.trim() });
    if (!data) return;
    setFound(data);
    if (data.outlets.length === 1) setOutletId(data.outlets[0]!.id);
  }
  async function lookupManualDeviceId() {
    const value = manualDeviceId.trim();
    if (value) {
      clearQrPreview();
      setDeviceQrFileName('');
    }
    setDeviceId(value);
    await lookup(value);
  }
  async function confirm() {
    if (!found || !outlet) return;
    const data = await post<{ alreadyHadAccess: boolean }>('grant', { outletId: outlet.id, target: 'self' });
    if (!data) return;
    setDone(data.alreadyHadAccess ? 'This account already had access. Nothing was changed.'
      : `${outlet.name} was added to your outlets.`);
    setFound(null); setOutletId('');
    if (!data.alreadyHadAccess) onChanged();
  }
  function changeManualDeviceId(value: string) {
    setManualDeviceId(value);
    if (value.trim() !== deviceId) {
      reset();
      setDeviceId('');
      if (qrPreviewUrl.current || deviceQrFileName) {
        clearQrPreview();
        setDeviceQrFileName('');
      }
    }
  }
  const outlet = found?.outlets.find(item => item.id === outletId);
  // Nothing to confirm when the signed-in account already has access.
  const nothingToDo = !!found && !!outlet?.selfHasAccess;
  const ready = !!outlet && !nothingToDo;

  const takeAccessButton = mode === 'device' && found && !nothingToDo
    && <button type="button" className="btn-primary-add" disabled={busy || readingQr || !ready} onClick={() => void confirm()}>{busy ? 'Please wait…' : 'Take Access'}</button>;
  const content = <>
    <div className="outlet-access-mode" role="group" aria-label="Look up by">
      <button type="button" aria-pressed={mode === 'device'} disabled={busy || readingQr || mobileBusy} onClick={() => setMode('device')}><Smartphone size={15} aria-hidden="true" />By Device</button>
      <button type="button" aria-pressed={mode === 'mobile'} disabled={busy || readingQr || mobileBusy} onClick={() => setMode('mobile')}><Phone size={15} aria-hidden="true" />By Mobile Number</button>
    </div>
    {mode === 'mobile' ? <OutletAccessByMobile token={token} onChanged={onChanged} onSessionExpired={onSessionExpired} onBusyChange={setMobileBusy} /> : <>
    <div className="outlet-access-form">
      <input ref={deviceQrInput} id="outlet-access-device-qr" type="file" accept="image/*" hidden disabled={busy || readingQr}
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) {
            if (qrPreviewUrl.current) URL.revokeObjectURL(qrPreviewUrl.current);
            qrPreviewUrl.current = URL.createObjectURL(file);
            if (qrPreviewImage.current) {
              qrPreviewImage.current.src = qrPreviewUrl.current;
              qrPreviewImage.current.hidden = false;
            }
            if (qrPreviewPlaceholder.current) qrPreviewPlaceholder.current.hidden = true;
            void readDeviceQr(file);
          }
        }} />
      <form className="outlet-access-manual-entry outlet-access-search" onSubmit={event => { event.preventDefault(); void lookupManualDeviceId(); }}>
        <label htmlFor="outlet-access-manual-device-id">Device ID or device QR</label>
        <div className="outlet-access-search-row outlet-access-mobile-lookup-row">
          <SearchField value={manualDeviceId} disabled={busy || readingQr} clearLabel="Clear device ID"
            onClear={() => { changeManualDeviceId(''); manualDeviceInput.current?.focus(); }}>
            <input ref={manualDeviceInput} id="outlet-access-manual-device-id" type="text" value={manualDeviceId} maxLength={200}
              autoComplete="off" disabled={busy || readingQr} placeholder="Enter device ID"
              onChange={event => changeManualDeviceId(event.currentTarget.value)} />
          </SearchField>
          <button type="submit" className="btn-primary-add outlet-access-lookup-button"
            disabled={busy || readingQr || !manualDeviceId.trim()}>
            <Search size={15} aria-hidden="true" />{busy ? 'Looking up…' : 'Look up'}
          </button>
          <button type="button" className="btn-secondary outlet-access-lookup-button outlet-access-upload-button" data-initial-focus disabled={busy || readingQr}
            onClick={() => deviceQrInput.current?.click()}>
            <QrCode size={15} aria-hidden="true" />{readingQr ? 'Reading QR…' : deviceQrFileName ? 'Replace QR' : 'Device QR'}
          </button>
        </div>
        <p className="outlet-access-status" role="status">{readingQr ? 'Reading the QR code on this device…' : deviceId
          ? 'Device ID ready; outlet details appear below when found.' : 'Select a QR image or enter a device ID.'}</p>
      </form>
      <div className={`outlet-access-qr-panel${deviceQrFileName ? ' has-file' : ''}`}>
        <div className="outlet-access-qr-preview">
          <img ref={qrPreviewImage} hidden alt="Selected device QR code" />
          <div ref={qrPreviewPlaceholder} className="outlet-access-qr-placeholder" aria-hidden="true">
            <QrCode />
          </div>
        </div>
        <div className="outlet-access-qr-controls">
          <label htmlFor="outlet-access-device-qr">Device QR image</label>
          {deviceQrFileName && <span className="outlet-access-filename" title={deviceQrFileName}>{deviceQrFileName}</span>}
        </div>
      </div>
      {deviceId && <div className="outlet-access-device-id">
        <span>Device ID</span>
        <output>{deviceId}</output>
      </div>}
      {found && <section className="outlet-access-section" aria-label="Outlets">
        <div className="outlet-access-section-head">
          <h4>Outlets <span className="outlet-access-count" aria-label={`${found.outlets.length} total`}>{found.outlets.length}</span></h4>
        </div>
        <div className="outlet-access-accounts" role="radiogroup" aria-label="Outlet">
          {found.outlets.map(item => <label key={item.id} className={`outlet-access-outlet-card outlet-access-outlet-select${outletId === item.id ? ' selected' : ''}`}>
            <input type="radio" name="outlet-access-outlet-choice" disabled={busy || readingQr} checked={outletId === item.id} onChange={() => setOutletId(item.id)} />
            <span className="outlet-access-outlet-head">
              <span className="outlet-access-outlet-title">
                <strong className="outlet-access-outlet-name">{item.name}</strong>
                <span className="outlet-access-badges">
                  <StatusBadge active={item.active} />
                  {item.selfHasAccess && <span className="outlet-access-badge existing outlet-access-existing"><CircleCheck size={12} aria-hidden="true" />Already in your outlets</span>}
                </span>
              </span>
            </span>
            <span className="outlet-access-meta">
              <span className="outlet-access-detail"><small>Branch</small><strong>{item.branch || '—'}</strong></span>
            </span>
          </label>)}
          {outlet?.selfHasAccess && <p className="outlet-access-status" role="status">Your account already has access to this outlet.</p>}
        </div>
      </section>}
    </div>
    {error && <p className="category-form-error" role="alert">{error}</p>}
    {done && <p className="outlet-access-done" role="status">{done}</p>}
    {/* Outlet found from the device QR / ID: it can also be given to another mobile number. */}
    {outlet && <section className="outlet-access-mobile outlet-access-mobile-actions" aria-label="Give access">
      <GiveOutletAccess key={outlet.id} token={token} outlet={outlet} onChanged={onChanged} onSessionExpired={onSessionExpired} onBusyChange={setMobileBusy} />
    </section>}
    </>}
  </>;

  if (asPage) return <section className="outlet-access-page outlet-access-admin">
    <header className="outlet-access-page-heading">
      <PageHeading><span className="outlet-access-heading-icon" aria-hidden="true"><KeyRound size={18} /></span>Outlet Access</PageHeading>
      <p>Manage outlet access and account permissions.</p>
    </header>
    <div className="outlet-access-page-card">
      {content}
      {takeAccessButton && <div className="outlet-access-page-actions">{takeAccessButton}</div>}
    </div>
  </section>;

  return <ActionPopup title="Outlet Access" className="outlet-access-admin" onCancel={() => onClose?.()} busy={busy || readingQr || mobileBusy}
    footer={<><button type="button" className="btn-secondary" disabled={busy || readingQr || mobileBusy} onClick={() => onClose?.()}>Close</button>
      {takeAccessButton}</>}>
    {content}
  </ActionPopup>;
}
