import { useEffect, useRef, useState } from 'react';
import { QrCode, Search, Upload } from 'lucide-react';
import { ActionPopup } from './ActionPopup.tsx';
import { decodeBarcodeImage } from './barcodeReader.ts';

// Internal-team tool (shown only when the server marks the signed-in account as an
// internal admin; the server re-checks that on every request). It can add access
// for the signed-in account after a device lookup.
interface Outlet { id: string; name: string; branch: string; active: boolean; selfHasAccess: boolean }
interface Lookup { outlets: Outlet[] }

export function OutletAccessAdminDialog({ token, onClose, onChanged, onSessionExpired }: {
  token: string; onClose: () => void; onChanged: () => void; onSessionExpired: () => void;
}) {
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
  const outlet = found?.outlets.find(item => item.id === outletId);
  // Nothing to confirm when the signed-in account already has access.
  const nothingToDo = !!found && !!outlet?.selfHasAccess;
  const ready = !!outlet && !nothingToDo;

  return <ActionPopup title="Outlet Access" className="outlet-access-admin" onCancel={onClose} busy={busy || readingQr}
    footer={<><button type="button" className="btn-secondary" disabled={busy || readingQr} onClick={onClose}>Close</button>
      {found && !nothingToDo && <button type="button" className="btn-primary-add" disabled={busy || readingQr || !ready} onClick={() => void confirm()}>{busy ? 'Please wait…' : 'Take Access'}</button>}</>}>
    <div className="outlet-access-form">
      <div className="outlet-access-qr-panel">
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
        <div className="outlet-access-qr-preview">
          <img ref={qrPreviewImage} hidden alt="Selected device QR code" />
          <div ref={qrPreviewPlaceholder} className="outlet-access-qr-placeholder" aria-hidden="true">
            <QrCode />
            <span>QR preview</span>
          </div>
        </div>
        <div className="outlet-access-qr-controls">
          <label htmlFor="outlet-access-device-qr">Device QR image</label>
          <p>Choose an image of the device QR code to look up its outlet.</p>
          <button type="button" className="btn-secondary outlet-access-upload-button" data-initial-focus disabled={busy || readingQr}
            onClick={() => deviceQrInput.current?.click()}>
            <Upload size={15} aria-hidden="true" />{readingQr ? 'Reading QR…' : deviceQrFileName ? 'Replace image' : 'Choose image'}
          </button>
          {deviceQrFileName && <span className="outlet-access-filename" title={deviceQrFileName}>{deviceQrFileName}</span>}
        </div>
      </div>
      <form className="outlet-access-manual-entry" onSubmit={event => { event.preventDefault(); void lookupManualDeviceId(); }}>
        <label htmlFor="outlet-access-manual-device-id">Or enter Device ID</label>
        <div>
          <input id="outlet-access-manual-device-id" type="text" value={manualDeviceId} maxLength={200}
            autoComplete="off" disabled={busy || readingQr} placeholder="Enter device ID"
            onChange={event => {
              const value = event.currentTarget.value;
              setManualDeviceId(value);
              if (value.trim() !== deviceId) {
                reset();
                setDeviceId('');
                if (qrPreviewUrl.current || deviceQrFileName) {
                  clearQrPreview();
                  setDeviceQrFileName('');
                }
              }
            }} />
          <button type="submit" className="btn-secondary outlet-access-lookup-button"
            disabled={busy || readingQr || !manualDeviceId.trim()}>
            <Search size={14} aria-hidden="true" />{busy ? 'Looking up…' : 'Look up'}
          </button>
        </div>
      </form>
      <p className="outlet-access-status" role="status">{readingQr ? 'Reading the QR code on this device…' : deviceId
        ? 'Device ID ready; outlet details appear below when found.' : 'Select a QR image or enter a device ID.'}</p>
      {deviceId && <div className="outlet-access-device-id">
        <span>Device ID</span>
        <output>{deviceId}</output>
      </div>}
      {found && <div className="outlet-access-accounts" role="radiogroup" aria-label="Outlet">
          {found.outlets.map(item => <label key={item.id} className={outletId === item.id ? 'selected' : ''}>
            <input type="radio" name="outlet-access-outlet-choice" disabled={busy || readingQr} checked={outletId === item.id} onChange={() => setOutletId(item.id)} />
            <span className={`outlet-access-outlet-details${outletId === item.id ? ' selected' : ''}`}>
              <span><small>Outlet Name</small><strong>{item.name}</strong></span>
              <span><small>Branch Name</small><strong>{item.branch || '—'}</strong></span>
              <span><small>Outlet Status</small><strong className={item.active ? 'active' : 'inactive'}>{item.active ? 'Active' : 'Inactive'}</strong></span>
              {item.selfHasAccess && <small className="outlet-access-existing">Already in your outlets</small>}
            </span>
          </label>)}
          {outlet?.selfHasAccess && <p role="status">Your account already has access to this outlet.</p>}
        </div>}
    </div>
    {error && <p className="category-form-error" role="alert">{error}</p>}
    {done && <p className="outlet-access-done" role="status">{done}</p>}
  </ActionPopup>;
}
