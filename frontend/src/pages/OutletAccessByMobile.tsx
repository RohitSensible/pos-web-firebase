import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, CircleCheck, Mail, Phone, QrCode, Search, SearchX, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { decodeBarcodeImage } from './barcodeReader.ts';
import './OutletAccessByMobile.css';

// Internal-team tool (support admin only; the server re-checks every request).
// Look up a mobile number -> its accounts, their outlets and everyone using each outlet,
// then take an outlet for this account or give it to another mobile number's account.
interface Account { profileDocId: string; name: string; mobile: string; email: string; role: string; active: boolean; outletIds?: string[];
  outlets?: { id: string; name: string; branch: string; active: boolean }[] }
interface Outlet {
  id: string; name: string; branch: string; country: string; address: string; phone: string; gstNo: string; fssaiNo: string;
  businessId: string; dealerCode: string; active: boolean; renewalDate: number | null; selfHasAccess: boolean; users: Account[];
}
interface MobileLookup { accounts: Account[]; outlets: Outlet[]; truncated: boolean }

const formatDate = (value: number | null) => value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const Detail = ({ label, value, wide }: { label: string; value: string; wide?: boolean }) =>
  <span className={`outlet-access-detail${wide ? ' wide' : ''}`}><small>{label}</small><strong>{value || '—'}</strong></span>;

// Display-only helpers: they format values already returned by the existing lookup.
const initials = (name: string) => name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join('') || '?';
export const StatusBadge = ({ active }: { active: boolean }) =>
  <span className={`outlet-access-badge ${active ? 'active' : 'inactive'}`}>{active ? 'Active' : 'Inactive'}</span>;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

// Account summary (name, contact, role, status, outlet count). Spans only, so it also fits inside a <label>.
function AccountSummary({ account }: { account: Account }) {
  const outletCount = account.outletIds?.length ?? 0;
  return <>
    <span className="outlet-access-avatar" aria-hidden="true">{initials(account.name)}</span>
    <span className="outlet-access-account-main">
      <strong className="outlet-access-account-name">{account.name || '—'}</strong>
      <span className="outlet-access-contact">
        <span><Phone size={13} aria-hidden="true" /><span className="outlet-access-sr">Mobile </span>{account.mobile || '—'}</span>
        <span><Mail size={13} aria-hidden="true" /><span className="outlet-access-sr">Email </span>{account.email || '—'}</span>
      </span>
      <span className="outlet-access-badges">
        <span className="outlet-access-badge role"><span className="outlet-access-sr">Role </span>{account.role || '—'}</span>
        <StatusBadge active={account.active} />
      </span>
    </span>
    <span className="outlet-access-stat"><strong>{outletCount}</strong><small>Outlet{outletCount === 1 ? '' : 's'}</small></span>
  </>;
}

// Search input with icon and clear control. The clear button calls the same change handler with ''.
export function SearchField({ children, value, disabled, clearLabel, onClear }: {
  children: ReactNode; value: string; disabled?: boolean; clearLabel: string; onClear: () => void;
}) {
  return <div className="outlet-access-search-field">
    <Search size={16} aria-hidden="true" />
    {children}
    {value && <button type="button" className="outlet-access-clear" aria-label={clearLabel} title={clearLabel} disabled={disabled} onClick={onClear}>
      <X size={14} aria-hidden="true" />
    </button>}
  </div>;
}

type StatusFilter = 'all' | 'active' | 'inactive';
type SortOrder = 'default' | 'name' | 'renewal';

export function OutletAccessByMobile({ token, onChanged, onSessionExpired, onBusyChange }: {
  token: string; onChanged: () => void; onSessionExpired: () => void; onBusyChange?: (busy: boolean) => void;
}) {
  const [mobile, setMobile] = useState('');
  const qrInput = useRef<HTMLInputElement>(null);
  const mobileInput = useRef<HTMLInputElement>(null);
  const [qrDeviceId, setQrDeviceId] = useState('');
  const [readingQr, setReadingQr] = useState(false);
  const [removing, setRemoving] = useState<{ outletId: string; outletName: string; user: Account } | null>(null);
  const [found, setFound] = useState<MobileLookup | null>(null);
  const [outletId, setOutletId] = useState('');
  const [busy, setBusyState] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const setBusy = (value: boolean) => { setBusyState(value); onBusyChange?.(value); };
  // UI-only state: which outlet user lists are open, and filters/sort over the already-loaded outlets.
  const listId = useId();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [outletQuery, setOutletQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('default');

  async function post<T>(action: 'lookup-mobile' | 'grant' | 'remove', body: Record<string, unknown>): Promise<T | null> {
    setBusy(true); setError(''); setDone('');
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
  async function lookup(byDevice?: string) {
    setFound(null); setOutletId('');
    if (!byDevice) setQrDeviceId('');
    const data = await post<MobileLookup>('lookup-mobile', byDevice ? { deviceId: byDevice } : { mobile: mobile.trim() });
    if (!data) return;
    setFound(data);
    if (data.outlets.length === 1) setOutletId(data.outlets[0]!.id);
  }
  async function takeAccess() {
    if (!outlet) return;
    const data = await post<{ alreadyHadAccess: boolean }>('grant', { outletId: outlet.id, target: 'self' });
    if (!data) return;
    setDone(data.alreadyHadAccess ? `Your account already had access to ${outlet.name}. Nothing was changed.` : `${outlet.name} was added to your account.`);
    if (!data.alreadyHadAccess) {
      setFound(current => current && { ...current, outlets: current.outlets.map(item => item.id === outlet.id ? { ...item, selfHasAccess: true } : item) });
      onChanged();
    }
  }
  // Device QR sent by the customer instead of a mobile number: read it here, then look up its outlet.
  async function readQr(file: File) {
    setFound(null); setOutletId(''); setError(''); setDone(''); setMobile(''); setQrDeviceId('');
    setReadingQr(true); onBusyChange?.(true);
    try {
      const decoded = (await decodeBarcodeImage(file)).trim();
      if (!decoded) throw new Error('No QR code was found in this image.');
      setQrDeviceId(decoded);
      await lookup(decoded);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to read this QR image.');
    } finally { setReadingQr(false); onBusyChange?.(false); }
  }
  // Removes one outlet from one listed user's account (existing remove; the server keeps at least one outlet per account).
  async function removeAccess() {
    if (!removing) return;
    const { outletId: id, outletName, user } = removing;
    const data = await post<{ alreadyRemoved: boolean; profileDocId?: string }>('remove', { outletId: id, target: user.profileDocId });
    setRemoving(null);
    if (!data) return;
    const self = !data.profileDocId;
    setDone(data.alreadyRemoved ? `${user.name} did not have ${outletName}. Nothing was changed.` : `${outletName} was removed from ${user.name}.`);
    setFound(current => current && { ...current, outlets: current.outlets.map(item => item.id !== id ? item
      : { ...item, users: item.users.filter(entry => entry.profileDocId !== user.profileDocId), selfHasAccess: self ? false : item.selfHasAccess }) });
    if (!data.alreadyRemoved) onChanged();
  }
  const changeMobile = (value: string) => { setMobile(value); setQrDeviceId(''); setFound(null); setOutletId(''); setError(''); setDone(''); };
  const outlet = found?.outlets.find(item => item.id === outletId);

  // Client-side only: filters and sorts the outlets already returned by the lookup above.
  const visibleOutlets = useMemo(() => {
    if (!found) return [];
    const query = outletQuery.trim().toLowerCase();
    const list = found.outlets.filter(item => (statusFilter === 'all' || item.active === (statusFilter === 'active'))
      && (!query || item.name.toLowerCase().includes(query) || item.id.toLowerCase().includes(query)));
    if (sortOrder === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    if (sortOrder === 'renewal') return [...list].sort((a, b) => (a.renewalDate ?? Infinity) - (b.renewalDate ?? Infinity));
    return list;
  }, [found, outletQuery, statusFilter, sortOrder]);
  const filtersActive = !!outletQuery.trim() || statusFilter !== 'all';
  const clearFilters = () => { setOutletQuery(''); setStatusFilter('all'); };

  const removeConfirm = removing && <div className="outlet-access-confirm danger" role="alertdialog" aria-label="Confirm removing access">
    <p>Remove <strong>{removing.outletName}</strong> from <strong>{removing.user.name}</strong> ({removing.user.mobile || 'no mobile'})?
      They will no longer be able to open this outlet.</p>
    <div>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => setRemoving(null)}>Cancel</button>
      <button type="button" className="btn-primary-add" disabled={busy} onClick={() => void removeAccess()}>{busy ? 'Please wait…' : 'OK, Remove'}</button>
    </div>
  </div>;
  // Show the confirmation inside the outlet card it belongs to; fall back to below the list if that card is filtered out.
  const removingShownInCard = !!removing && visibleOutlets.some(item => item.id === removing.outletId);

  return <div className="outlet-access-mobile">
    <form className="outlet-access-manual-entry outlet-access-search" onSubmit={event => { event.preventDefault(); void lookup(); }}>
      <label htmlFor="outlet-access-mobile-number">Mobile number or device QR</label>
      <div className="outlet-access-search-row outlet-access-mobile-lookup-row">
        <SearchField value={mobile} disabled={busy || readingQr} clearLabel="Clear mobile number"
          onClear={() => { changeMobile(''); mobileInput.current?.focus(); }}>
          <input ref={mobileInput} id="outlet-access-mobile-number" type="tel" inputMode="tel" value={mobile} maxLength={30} autoComplete="off"
            disabled={busy || readingQr} placeholder="Enter mobile number" data-initial-focus
            onChange={event => changeMobile(event.currentTarget.value)} />
        </SearchField>
        <button type="submit" className="btn-primary-add outlet-access-lookup-button" disabled={busy || readingQr || !mobile.trim()}>
          <Search size={15} aria-hidden="true" />{busy && !found && !qrDeviceId ? 'Looking up…' : 'Look up'}
        </button>
        <button type="button" className="btn-secondary outlet-access-lookup-button outlet-access-qr-button" disabled={busy || readingQr} onClick={() => qrInput.current?.click()}>
          <QrCode size={15} aria-hidden="true" />{readingQr ? 'Reading QR…' : 'Device QR'}
        </button>
        <input ref={qrInput} type="file" accept="image/*" hidden aria-label="Device QR image"
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void readQr(file); }} />
      </div>
      <p className="outlet-access-status">No mobile number? Choose the device QR image the customer sent to find its outlet.</p>
      {qrDeviceId && <p className="outlet-access-status outlet-access-device-chip">Device ID from QR: <strong>{qrDeviceId}</strong></p>}
    </form>

    {found && <>
      {found.accounts.length > 0 && <section className="outlet-access-section" aria-label="Accounts for this mobile number">
        <div className="outlet-access-section-head"><h4>Account{found.accounts.length === 1 ? '' : 's'}</h4></div>
        <div className="outlet-access-account-list">
          {found.accounts.map(account => <article key={account.profileDocId} className="outlet-access-account-card">
            <AccountSummary account={account} />
          </article>)}
        </div>
      </section>}

      <section className="outlet-access-section" aria-label="Outlets">
        <div className="outlet-access-section-head">
          <h4>Outlets <span className="outlet-access-count" aria-label={`${found.outlets.length} total`}>{found.outlets.length}</span></h4>
          {found.outlets.length > 1 && <div className="outlet-access-toolbar">
            <SearchField value={outletQuery} clearLabel="Clear outlet search" onClear={() => setOutletQuery('')}>
              <input type="text" value={outletQuery} maxLength={100} autoComplete="off" placeholder="Search outlet name or ID"
                aria-label="Search outlets by name or ID" onChange={event => setOutletQuery(event.currentTarget.value)} />
            </SearchField>
            <select value={statusFilter} aria-label="Filter outlets by status" onChange={event => setStatusFilter(event.currentTarget.value as StatusFilter)}>
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <select value={sortOrder} aria-label="Sort outlets" onChange={event => setSortOrder(event.currentTarget.value as SortOrder)}>
              <option value="default">Default order</option>
              <option value="name">Name (A–Z)</option>
              <option value="renewal">Renewal date</option>
            </select>
          </div>}
        </div>
        {found.outlets.length === 0 && <p className="outlet-access-status outlet-access-empty">{qrDeviceId ? 'The outlet for this device no longer exists.' : 'This number has no outlets assigned.'}</p>}
        {found.truncated && <p className="outlet-access-status">Only the first {found.outlets.length} outlets are shown.</p>}
        {found.outlets.length > 0 && visibleOutlets.length === 0 && <div className="outlet-access-empty" role="status">
          <SearchX size={18} aria-hidden="true" /><span>No outlets match these filters.</span>
          {filtersActive && <button type="button" className="btn-secondary" onClick={clearFilters}>Clear filters</button>}
        </div>}
        <div className="outlet-access-mobile-outlets" role="radiogroup" aria-label="Outlet">
          {visibleOutlets.map((item, index) => {
            const selected = outletId === item.id;
            const open = !!expanded[item.id];
            const usersId = `${listId}-users-${index}`;
            return <article key={item.id} className={`outlet-access-outlet-card${selected ? ' selected' : ''}`}>
              <label className="outlet-access-outlet-select">
                <input type="radio" name="outlet-access-mobile-outlet" disabled={busy} checked={selected}
                  onChange={() => { setOutletId(item.id); setDone(''); }} />
                <span className="outlet-access-outlet-head">
                  <span className="outlet-access-outlet-title">
                    <strong className="outlet-access-outlet-name">{item.name || '—'}</strong>
                    <span className="outlet-access-badges">
                      <StatusBadge active={item.active} />
                      {item.selfHasAccess && <span className="outlet-access-badge existing outlet-access-existing"><CircleCheck size={12} aria-hidden="true" />Already in your outlets</span>}
                    </span>
                  </span>
                  <span className="outlet-access-user-count"><Users size={14} aria-hidden="true" />{plural(item.users.length, 'user')}</span>
                </span>
                <span className="outlet-access-meta">
                  <Detail label="Outlet ID" value={item.id} />
                  <Detail label="Branch" value={item.branch} />
                  <Detail label="Country" value={item.country} />
                  <Detail label="Renewal" value={formatDate(item.renewalDate)} />
                  <Detail label="GST No" value={item.gstNo} />
                  <Detail label="FSSAI No" value={item.fssaiNo} />
                  <Detail label="Business ID" value={item.businessId} />
                  <Detail label="Dealer code" value={item.dealerCode} />
                  {item.phone && <Detail label="Phone" value={item.phone} />}
                  {item.address && <Detail label="Address" value={item.address} wide />}
                </span>
              </label>
              <div className={`outlet-access-users${open ? ' open' : ''}`}>
                <button type="button" className="outlet-access-users-toggle" aria-expanded={open} aria-controls={usersId}
                  onClick={() => setExpanded(current => ({ ...current, [item.id]: !current[item.id] }))}>
                  <Users size={15} aria-hidden="true" />
                  <span>Users with access</span>
                  <span className="outlet-access-count">{item.users.length}</span>
                  <ChevronDown size={16} aria-hidden="true" className="outlet-access-chevron" />
                </button>
                <div id={usersId} className="outlet-access-users-list" hidden={!open}>
                  {item.users.length === 0 ? <p className="outlet-access-users-empty">None found.</p> : <ul>
                    {item.users.map(user => <li key={user.profileDocId} className="outlet-access-user-row">
                      <span className="outlet-access-avatar small" aria-hidden="true">{initials(user.name)}</span>
                      <span className="outlet-access-user-info">
                        <strong>{user.name}</strong>
                        <span className="outlet-access-contact">
                          <span><Phone size={12} aria-hidden="true" /><span className="outlet-access-sr">Mobile </span>{user.mobile || '—'}</span>
                          <span><Mail size={12} aria-hidden="true" /><span className="outlet-access-sr">Email </span>{user.email || '—'}</span>
                        </span>
                      </span>
                      <span className="outlet-access-badges">
                        <span className="outlet-access-badge role"><span className="outlet-access-sr">Role </span>{user.role || '—'}</span>
                        <StatusBadge active={user.active} />
                      </span>
                      <button type="button" className="outlet-access-remove" disabled={busy}
                        onClick={event => { event.preventDefault(); event.stopPropagation(); setDone(''); setError(''); setRemoving({ outletId: item.id, outletName: item.name, user }); }}>
                        <UserMinus size={13} aria-hidden="true" />Remove
                      </button>
                    </li>)}
                  </ul>}
                </div>
              </div>
              {removing?.outletId === item.id && removeConfirm}
            </article>;
          })}
        </div>
      </section>

      {!removingShownInCard && removeConfirm}

      {outlet && <section className="outlet-access-mobile-actions" aria-label="Access actions">
        <div className="outlet-access-actions-head">
          <h4>Access to {outlet.name}</h4>
          <button type="button" className="btn-primary-add" disabled={busy || outlet.selfHasAccess} onClick={() => void takeAccess()}>
            {outlet.selfHasAccess ? 'Already in your outlets' : 'Take Outlet Access'}
          </button>
        </div>
        <GiveOutletAccess key={outlet.id} token={token} outlet={outlet} knownUserIds={outlet.users.map(user => user.profileDocId)}
          onChanged={onChanged} onSessionExpired={onSessionExpired} onBusyChange={onBusyChange} />
      </section>}
    </>}
    {error && <p className="category-form-error" role="alert">{error}</p>}
    {done && <p className="outlet-access-done" role="status">{done}</p>}
  </div>;
}

// Gives one outlet to the account registered with another mobile number (existing grant: adds the
// outlet ID to that account's outlet list). Used after a mobile-number or device/QR lookup.
export function GiveOutletAccess({ token, outlet, knownUserIds = [], onChanged, onSessionExpired, onBusyChange }: {
  token: string; outlet: { id: string; name: string }; knownUserIds?: string[];
  onChanged: () => void; onSessionExpired: () => void; onBusyChange?: (busy: boolean) => void;
}) {
  const [targetMobile, setTargetMobile] = useState('');
  const [targets, setTargets] = useState<Account[] | null>(null);
  const [targetId, setTargetId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [given, setGiven] = useState<string[]>([]);
  const [busy, setBusyState] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const targetInput = useRef<HTMLInputElement>(null);
  const setBusy = (value: boolean) => { setBusyState(value); onBusyChange?.(value); };
  const resetTarget = () => { setTargets(null); setTargetId(''); setConfirming(false); };

  async function post<T>(action: 'lookup-mobile' | 'grant', body: Record<string, unknown>): Promise<T | null> {
    setBusy(true); setError(''); setDone('');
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
  async function findTarget() {
    resetTarget();
    const data = await post<MobileLookup>('lookup-mobile', { mobile: targetMobile.trim(), accountsOnly: true });
    if (!data) return;
    setTargets(data.accounts);
    if (data.accounts.length === 1) setTargetId(data.accounts[0]!.profileDocId);
  }
  async function give() {
    if (!targetAccount) return;
    const data = await post<{ alreadyHadAccess: boolean }>('grant', { outletId: outlet.id, target: targetAccount.profileDocId });
    setConfirming(false);
    if (!data) return;
    setDone(data.alreadyHadAccess ? `${targetAccount.name} already had access to ${outlet.name}. Nothing was changed.`
      : `${outlet.name} was given to ${targetAccount.name}.`);
    setGiven(current => [...current, targetAccount.profileDocId]);
    resetTarget(); setTargetMobile('');
    if (!data.alreadyHadAccess) onChanged();
  }
  const changeTargetMobile = (value: string) => { setTargetMobile(value); resetTarget(); setError(''); setDone(''); };
  const targetAccount = targets?.find(account => account.profileDocId === targetId);
  const targetHasAccess = !!targetAccount && (knownUserIds.includes(targetAccount.profileDocId) || given.includes(targetAccount.profileDocId));

  return <div className="outlet-access-give">
    <form className="outlet-access-manual-entry outlet-access-search" onSubmit={event => { event.preventDefault(); void findTarget(); }}>
      <label htmlFor={`outlet-access-target-mobile-${outlet.id}`}>Give {outlet.name} to another mobile number</label>
      <div className="outlet-access-search-row">
        <SearchField value={targetMobile} disabled={busy} clearLabel="Clear mobile number"
          onClear={() => { changeTargetMobile(''); targetInput.current?.focus(); }}>
          <input ref={targetInput} id={`outlet-access-target-mobile-${outlet.id}`} type="tel" inputMode="tel" value={targetMobile} maxLength={30} autoComplete="off"
            disabled={busy} placeholder="Enter mobile number"
            onChange={event => changeTargetMobile(event.currentTarget.value)} />
        </SearchField>
        <button type="submit" className="btn-secondary outlet-access-lookup-button" disabled={busy || !targetMobile.trim()}>
          <Search size={15} aria-hidden="true" />{busy && !targets ? 'Finding…' : 'Find'}
        </button>
      </div>
    </form>
    {targets && <div className="outlet-access-mobile-outlets" role="radiogroup" aria-label="Profile to give access">
      <h4>Profile{targets.length === 1 ? '' : 's'} for this mobile number</h4>
      {targets.map(account => <label key={account.profileDocId} className={`outlet-access-account-card selectable${targetId === account.profileDocId ? ' selected' : ''}`}>
        <input type="radio" name={`outlet-access-target-account-${outlet.id}`} disabled={busy} checked={targetId === account.profileDocId}
          onChange={() => { setTargetId(account.profileDocId); setConfirming(false); }} />
        <AccountSummary account={account} />
        <span className="outlet-access-profile-outlets">
          <small>Current outlets of this profile</small>
          {!account.outlets?.length ? <span className="outlet-access-users-empty">No outlets yet.</span> : <ul>
            {account.outlets.map(item => <li key={item.id}><strong>{item.name}</strong><span>{item.branch || '—'}</span>
              <span className="outlet-access-mono">{item.id}</span><StatusBadge active={item.active} /></li>)}
          </ul>}
        </span>
      </label>)}
    </div>}
    {targetAccount && !confirming && <button type="button" className="btn-primary-add" disabled={busy || targetHasAccess || !targetAccount.active}
      onClick={() => setConfirming(true)}>
      <UserPlus size={14} aria-hidden="true" />
      {targetHasAccess ? `${targetAccount.name} already has access` : !targetAccount.active ? 'This account is inactive' : 'Give Access'}
    </button>}
    {targetAccount && confirming && <div className="outlet-access-confirm" role="alertdialog" aria-label="Confirm giving access">
      <p>Give <strong>{outlet.name}</strong> to <strong>{targetAccount.name}</strong> ({targetAccount.mobile || 'no mobile'})?</p>
      <div>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
        <button type="button" className="btn-primary-add" disabled={busy} onClick={() => void give()}>{busy ? 'Please wait…' : 'OK'}</button>
      </div>
    </div>}
    {error && <p className="category-form-error" role="alert">{error}</p>}
    {done && <p className="outlet-access-done" role="status">{done}</p>}
  </div>;
}
