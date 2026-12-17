import { useId, useLayoutEffect, useRef } from 'react';
import { Clock3, Crown, LoaderCircle, LogOut, Pause, Play, ShieldCheck, Store } from 'lucide-react';
import './OutletAccessPaused.css';

// Expired outlet subscription: dedicated heading, message and a tappable contact number.
export interface SubscriptionExpiryNotice { message: string; contactLabel: string; contact: string }

export function OutletAccessPaused({ outlet, userName, message, blocked, checking, signedOut = false, expiry, onResume, onChangeOutlet, onSignOut, onRenew }: {
  outlet: { name: string; branch: string }; userName: string; message: string;
  blocked: boolean; checking: boolean; signedOut?: boolean; expiry?: SubscriptionExpiryNotice;
  onResume: () => void; onChangeOutlet: () => void; onSignOut: () => void;
  // Set only for an expired outlet without a dealer: shows Renew Subscription (online renewal).
  onRenew?: (() => void) | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId(), description = useId();
  useLayoutEffect(() => {
    const lockout = dialog.current!;
    const bodyOverflow = document.body.style.overflow, pageOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden'; document.documentElement.style.overflow = 'hidden';
    lockout.showModal();
    // A save completing while paused may open a native success dialog. Keep the
    // lockout on top; its hidden editor and pending result remain mounted.
    const workspace = document.querySelector('.retail-dashboard-shell');
    const observer = new MutationObserver(records => {
      if (!lockout.isConnected || !lockout.open) return;
      if (records.some(record => record.target instanceof HTMLDialogElement && record.target.open)) {
        lockout.close(); lockout.showModal();
      }
    });
    if (workspace) observer.observe(workspace, { subtree: true, attributes: true, attributeFilter: ['open'] });
    return () => {
      observer.disconnect();
      document.body.style.overflow = bodyOverflow; document.documentElement.style.overflow = pageOverflow;
    };
  }, []);
  const words = outlet.name.trim().split(/\s+/);
  const initials = (words.length === 1 ? words[0]!.slice(0, 2) : words.map(word => word[0]).join('').slice(0, 2)).toUpperCase();
  return <dialog ref={dialog} className="outlet-lockout" data-outlet-access-notice aria-modal="true" aria-labelledby={title}
    aria-describedby={description} onCancel={event => event.preventDefault()}>
    <section className="outlet-lockout-card">
      <span className="outlet-lockout-status"><span />{expiry ? 'Subscription expired' : checking ? 'Checking session' : blocked ? 'Daily limit reached' : 'Session paused'}</span>
      <div className="outlet-lockout-icon" aria-hidden="true">
        {checking ? <LoaderCircle className="outlet-lockout-spinner" /> : <Pause fill="currentColor" />}
        <span><Clock3 /></span>
      </div>
      <h1 id={title}>{expiry ? 'Subscription Expired' : checking ? 'Checking outlet access' : 'Outlet access paused'}</h1>
      <p id={description} className="outlet-lockout-description" role={checking && !expiry ? 'status' : 'alert'}>{expiry ? expiry.message : blocked
        ? `The daily 30-minute allowance has been used.${signedOut ? ' Your outlet session has ended.' : ''} Access resumes on the next calendar day.`
        : message || (checking ? 'Verifying your outlet session. Please wait a moment.' : 'Web POS usage paused. Continue when you are ready.')}</p>
      {expiry && <p className="outlet-lockout-description outlet-lockout-contact">
        <strong>{expiry.contactLabel}:</strong> <a href={`tel:${expiry.contact.replace(/[^\d+]/g, '')}`}>{expiry.contact}</a>
      </p>}
      <div className="outlet-lockout-context">
        <div className="outlet-lockout-context-heading"><span>{signedOut ? 'Previous outlet' : 'Active context'}</span><span>{blocked ? 'Daily allowance exhausted' : 'Protected outlet session'}</span></div>
        <div className="outlet-lockout-context-body">
          <span className="outlet-lockout-avatar" aria-hidden="true">{initials || <Store />}</span>
          <div className="outlet-lockout-outlet"><strong>{outlet.name}</strong><span>{outlet.branch}</span></div>
          <div className="outlet-lockout-user"><span>{signedOut ? 'Last signed in as' : 'Logged in as'}</span><strong>{userName}</strong></div>
        </div>
      </div>
      <div className="outlet-lockout-actions">
        {/* An expired subscription cannot be resumed. Outlets without a dealer can renew online here. */}
        {expiry && onRenew && <button type="button" autoFocus className="outlet-lockout-resume" onClick={onRenew}><Crown />Renew Subscription</button>}
        {!expiry && <button type="button" autoFocus={!blocked} className="outlet-lockout-resume" disabled={blocked} onClick={onResume}>
          {checking ? <LoaderCircle className="outlet-lockout-spinner" /> : <Play fill="currentColor" />}{checking ? 'Retry connection' : 'Continue / Resume'}
        </button>}
        <div>
          <button type="button" autoFocus={blocked || (!!expiry && !onRenew)} className="outlet-lockout-change" onClick={onChangeOutlet}><Store />Change Outlet</button>
          <button type="button" className="outlet-lockout-signout" onClick={onSignOut}><LogOut />Sign Out</button>
        </div>
      </div>
      <p className="outlet-lockout-footer"><ShieldCheck aria-hidden="true" />Secure session access · Sensible Connect</p>
    </section>
  </dialog>;
}

// Admission is an authentication check, not a daily-allowance warning. Keep it
// neutral until the backend has authorized the selected outlet and its policy.
export function OutletAdmission({ onRetry, onSignOut }: { onRetry: () => void; onSignOut: () => void }) {
  return <main className="outlet-admission" data-outlet-admission aria-labelledby="outlet-admission-title">
    <LoaderCircle className="outlet-lockout-spinner" aria-hidden="true" />
    <h1 id="outlet-admission-title">Checking outlet access</h1>
    <p role="status">Verifying your authorized outlet session…</p>
    <div><button type="button" autoFocus onClick={onRetry}>Retry connection</button><button type="button" onClick={onSignOut}>Sign Out</button></div>
  </main>;
}
