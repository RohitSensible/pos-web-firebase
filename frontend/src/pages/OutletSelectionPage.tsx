import { useMobileSearch, searchRecords } from '../utils/useMobileSearch.ts';
import { useDataLoading } from '../utils/useDataLoading.ts';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, CalendarDays, KeyRound, LogOut, MapPin, RefreshCw, Search, Store, Trash2, UserRound, X } from 'lucide-react';
import type { UserSession } from './LoginPage.tsx';
import { ActionConfirmation } from './ActionPopup.tsx';
import './OutletSelectionPage.css';

export interface OutletSummary {
  id: string;
  name: string;
  branch: string;
  country: string;
  dealerCode: string;
  fssaiNo: string;
  // Display-only; read from OUTLET.gstNo (empty when not set).
  gstNo?: string;
  businessId: string;
  restaurantId: string;
  active: boolean;
  renewalDate: number | null;
  isPrimary: boolean;
  // Display-only details of an active dealer matched by dealerCode (null when none).
  dealer?: { name: string; mobile: string; code: string } | null;
}

// Internal-team tool; its code is only downloaded when the server enables it for the account.
const OutletAccessAdminDialog = lazy(() => import('./OutletAccessAdminDialog.tsx').then(module => ({ default: module.OutletAccessAdminDialog })));

const dealerCodeOf = (outlet: OutletSummary) => outlet.dealer?.code || (outlet.dealerCode ?? '').trim();

// Narrow right-side panel, shown only when the outlet has a dealer code. Without a
// matching active dealer, only the code is shown. The number is a tel: link (no button).
function DealerInformation({ outlet }: { outlet: OutletSummary }) {
  const code = dealerCodeOf(outlet);
  if (!code) return null;
  const name = outlet.dealer?.name, mobile = outlet.dealer?.mobile;
  return <aside className="outlet-dealer-info" aria-label={`Dealer information for ${outlet.name}`}>
    <span className="outlet-dealer-title"><UserRound aria-hidden="true" />Dealer Information</span>
    <div className="outlet-dealer-fields">
      {name && <span><small>Dealer Name</small><strong>{name}</strong></span>}
      {mobile && <span><small>Dealer No.</small><a href={`tel:${mobile.replace(/[^\d+]/g, '')}`}>{mobile}</a></span>}
      <span><small>Dealer Code</small><strong>{code}</strong></span>
    </div>
  </aside>;
}

interface OutletSelectionPageProps {
  session: UserSession;
  onSelect: (outlet: OutletSummary) => void;
  onLogout: () => void;
}

function formatDate(timestamp: number | null): string {
  if (!timestamp) return 'Not available';
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    .format(new Date(timestamp));
}

export const OutletSelectionPage = ({ session, onSelect, onLogout }: OutletSelectionPageProps) => {
  const [outlets, setOutlets] = useState<OutletSummary[]>([]);
  const [loading, setLoading] = useState(true);
  useDataLoading(loading, 'Outlets');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  // Set only from the server's outlet response for the internal admin account.
  const [accessAdmin, setAccessAdmin] = useState(false);
  const [accessDialog, setAccessDialog] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<OutletSummary | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const mobileSearch = useMobileSearch();
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const clearSearch = () => {
    setSearchQuery('');
    searchInputRef.current?.focus();
  };
  async function removeOutletAccess() {
    if (!removeTarget) return;
    setRemoveBusy(true);
    setRemoveError('');
    try {
      const response = await fetch('/api/auth/outlet-access/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({ outletId: removeTarget.id }),
      });
      if (response.status === 401) {
        onLogout();
        return;
      }
      const result = await response.json() as { message?: string; data?: { outletId: string; alreadyRemoved: boolean } };
      if (!response.ok || !result.data) {
        setRemoveError(result.message || 'Unable to remove outlet access. Nothing was changed.');
        return;
      }
      setRemoveTarget(null);
      setReloadKey(value => value + 1);
    } catch {
      setRemoveError('Cannot reach the server. Refresh the outlet list before retrying.');
    } finally {
      setRemoveBusy(false);
    }
  }

  const filteredOutlets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return outlets;
    // Only the outlet-access admin sees outlet IDs, so only that account can search by them.
    const ids = (outlet: OutletSummary) => accessAdmin ? [outlet.id] : [];
    if (mobileSearch) return searchRecords(outlets, searchQuery, outlet => ({ primary: [outlet.name], text: [outlet.name, outlet.branch, outlet.country], identifiers: [...ids(outlet), outlet.dealerCode, outlet.fssaiNo, outlet.gstNo ?? ''] }));

    return outlets.filter(outlet => [
      outlet.name,
      outlet.branch,
      outlet.country,
      ...ids(outlet),
      outlet.dealerCode,
      outlet.fssaiNo,
      outlet.gstNo ?? '',
    ].some(value => value.toLowerCase().includes(query)));
  }, [outlets, searchQuery, mobileSearch, accessAdmin]);

  useEffect(() => {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
      setError('Loading outlets timed out. Please try again.');
      setLoading(false);
    }, 15000);

    const loadOutlets = async () => {
      setLoading(true);
      setError('');
      try {
        const response = await fetch('/api/auth/outlets', {
          headers: { Authorization: `Bearer ${session.token}` },
          signal: controller.signal,
        });
        const result = await response.json() as {
          success: boolean;
          message?: string;
          data?: { outlets: OutletSummary[]; outletAccessAdmin?: boolean };
        };

        if (response.status === 401) {
          onLogout();
          return;
        }
        if (!response.ok || !result.data) {
          setError(result.message || 'Unable to load your outlets.');
          return;
        }
        setOutlets(result.data.outlets);
        setAccessAdmin(result.data.outletAccessAdmin === true);
      } catch (requestError) {
        if ((requestError as Error).name !== 'AbortError' && !timedOut) {
          setError('Cannot reach the server. Please try again.');
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void loadOutlets();
    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [session.token, onLogout, reloadKey]);

  return (
    <main className="outlet-selection-page">
      <header className="outlet-selection-header">
        <span className="outlet-logo-crop"><img src="/logo1.png" alt="Sensible Connect" /></span>
        <div>
          <span>Signed in as</span>
          <strong>{session.name}</strong>
        </div>
        {accessAdmin && <button type="button" className="outlet-access-admin-button" onClick={() => setAccessDialog(true)}><KeyRound /> Outlet Access</button>}
        <button type="button" onClick={onLogout}><LogOut /> Sign out</button>
      </header>
      {accessAdmin && accessDialog && <Suspense fallback={null}><OutletAccessAdminDialog token={session.token} onClose={() => setAccessDialog(false)}
        onChanged={() => setReloadKey(value => value + 1)} onSessionExpired={onLogout} /></Suspense>}
      {accessAdmin && removeTarget && <ActionConfirmation action="remove access to" item={removeTarget.name}
        title="Remove outlet access?" confirmLabel="Remove Access" busy={removeBusy} error={removeError}
        onConfirm={() => void removeOutletAccess()} onCancel={() => { setRemoveTarget(null); setRemoveError(''); }}>
        <p>This removes the outlet only from this internal account. The outlet and other accounts remain unchanged. At least one outlet must remain assigned so this account can sign in.</p>
      </ActionConfirmation>}

      <section className="outlet-selection-content" aria-busy={loading}>
        <div className="outlet-selection-title">
          <span>POS WORKSPACE</span>
          <h1><span className="outlet-desktop-copy">Select an outlet</span><span className="outlet-mobile-copy">Your Outlets</span></h1>
          <p><span className="outlet-desktop-copy">Choose an outlet to manage.</span><span className="outlet-mobile-copy">Manage and open your outlets</span></p>
        </div>

        {!loading && !error && outlets.length > 0 && (
          <div className="outlet-search-wrap">
            <Search />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
              placeholder="Search by outlet name"
              aria-label="Search outlets"
              aria-describedby="outlet-search-count"
            />
            {searchQuery && <button type="button" onClick={clearSearch} aria-label="Clear outlet search"><X /></button>}
            <span id="outlet-search-count" role="status" aria-atomic="true">{filteredOutlets.length} of {outlets.length} outlets</span>
          </div>
        )}

        {loading && <div className="outlet-state-card" role="status" data-inline-loading><RefreshCw className="outlet-spinner" aria-hidden="true" /><strong>Loading your outlets…</strong></div>}

        {!loading && error && (
          <div className="outlet-state-card error" role="alert">
            <strong>Couldn’t load your outlets</strong>
            <p>{error}</p>
            <button type="button" onClick={() => setReloadKey(value => value + 1)}><RefreshCw aria-hidden="true" /> Retry</button>
          </div>
        )}

        {!loading && !error && outlets.length === 0 && (
          <div className="outlet-state-card"><Store /><strong>No outlets are assigned to this account.</strong><p>Ask your administrator to assign an outlet to your account.</p></div>
        )}

        {!loading && !error && outlets.length > 0 && filteredOutlets.length === 0 && (
          <div className="outlet-state-card outlet-no-results">
            <Search />
            <strong>No matching outlets found.</strong>
            <p>{accessAdmin ? 'Try searching with a different name, branch, ID, or dealer code.' : 'Try searching with a different name, branch, or dealer code.'}</p>
            <button type="button" onClick={clearSearch}><X aria-hidden="true" /> Clear search</button>
          </div>
        )}

        {!loading && !error && filteredOutlets.length > 0 && (
          <div className="outlet-card-grid">
            {filteredOutlets.map(outlet => (
              <article className={`outlet-card ${!outlet.active ? 'inactive' : ''}${dealerCodeOf(outlet) ? ' has-dealer' : ''}`} key={outlet.id}>
                {/* Body: outlet information (left) | divider | dealer panel (right, only with a dealer code). */}
                <div className="outlet-card-body">
                  <div className="outlet-card-main">
                    <div className="outlet-card-heading">
                      <span className="outlet-icon"><Building2 /></span>
                      <div>
                        <h2>{outlet.name}</h2>
                        <p className="outlet-card-meta">
                          <span><MapPin /> {outlet.branch || outlet.country || 'Branch not specified'}</span>
                          <span><CalendarDays /> Renewal {formatDate(outlet.renewalDate)}</span>
                        </p>
                      </div>
                      {outlet.isPrimary && <span className="primary-badge">Primary</span>}
                    </div>
                    {/* Outlet IDs are shown only to the internal outlet-access admin account. */}
                    <dl>
                      {accessAdmin && <div><dt>Outlet ID</dt><dd className="outlet-id">{outlet.id}</dd></div>}
                      <div><dt>GST number</dt><dd className={outlet.gstNo?.trim() ? '' : 'outlet-gst-missing'}>{outlet.gstNo?.trim() || 'Not added'}</dd></div>
                      {outlet.fssaiNo && <div className="outlet-extra-detail"><dt>FSSAI number</dt><dd>{outlet.fssaiNo}</dd></div>}
                    </dl>
                  </div>
                  <DealerInformation outlet={outlet} />
                </div>
                {/* Full-width footer: status pill left, Open outlet at the card's right edge. */}
                <div className="outlet-card-footer">
                  <span className={outlet.active ? 'active' : 'inactive'}>{outlet.active ? 'Active' : 'Inactive'}</span>
                  <div className="outlet-card-actions">
                    {accessAdmin && <button type="button" className="outlet-remove-access"
                      aria-label={`Remove access to ${outlet.name}`}
                      title={outlets.length <= 1 ? 'At least one outlet must remain assigned so this account can sign in.' : 'Remove access to this outlet'}
                      disabled={removeBusy || outlets.length <= 1}
                      onClick={() => { setRemoveTarget(outlet); setRemoveError(''); }}>
                      <Trash2 aria-hidden="true" /><span>Remove Access</span>
                    </button>}
                    <button type="button" disabled={!outlet.active} aria-label={accessAdmin ? `Open outlet ${outlet.name} (${outlet.id})` : `Open outlet ${outlet.name}`} onClick={() => onSelect(outlet)}>Open outlet</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
};
