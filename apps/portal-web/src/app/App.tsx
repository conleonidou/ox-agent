import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router';
import { can, type Role } from '../lib/types';
import { CampaignBuilder } from '../pages/CampaignBuilder';
import { CampaignNew } from '../pages/CampaignNew';
import { CheckCode } from '../pages/CheckCode';
import { Customers } from '../pages/Customers';
import { Home } from '../pages/Home';
import { Invite } from '../pages/Invite';
import { NotAllowed, NotFound } from '../pages/NotFound';
import { Offers } from '../pages/Offers';
import { Settings } from '../pages/Settings';
import { Setup, setupComplete } from '../pages/Setup';
import { SignIn } from '../pages/SignIn';
import { DataProvider, useData } from '../state/data';
import { SessionProvider, useSession, useUser } from '../state/session';
import { VaultProvider } from '../state/vault';
import { LoadError } from '../ui/common';
import { FeedbackProvider } from '../ui/feedback';
import { IconSprite } from '../ui/icons';
import { AuthFrame, Shell } from './Shell';

/**
 * Information architecture (redesign item 3): Home · Customers · Offers · Settings. Campaigns live
 * inside Offers; team, security, backup and privacy tasks inside Settings. Old addresses redirect.
 */
export function App() {
  return (
    <FeedbackProvider>
      <IconSprite />
      <SessionProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/sign-in" element={<SignIn />} />
            <Route path="/invite/:token" element={<Invite />} />
            <Route element={<RequireSession />}>
              <Route path="/setup" element={<Setup />} />
              <Route element={<RequirePartner />}>
                <Route index element={<Home />} />
                {/* One element for list and thread, so the list keeps its filter when a customer is opened. */}
                <Route path="/customers" element={<Allow when={can.readLeads}><Customers /></Allow>}>
                  <Route index element={null} />
                  <Route path=":id" element={null} />
                </Route>
                <Route path="/offers" element={<Allow when={can.readLeads}><Offers /></Allow>}>
                  <Route index element={null} />
                  <Route path="campaigns" element={null} />
                  <Route path="templates" element={null} />
                </Route>
                <Route path="/offers/check" element={<Allow when={can.checkCodes}><CheckCode /></Allow>} />
                <Route path="/offers/campaigns/new" element={<Allow when={can.readLeads}><CampaignNew /></Allow>} />
                <Route path="/offers/campaigns/new/:template" element={<Allow when={can.readLeads}><CampaignNew /></Allow>} />
                <Route path="/offers/campaigns/custom" element={<Allow when={can.readLeads}><CampaignBuilder /></Allow>} />
                <Route path="/offers/campaigns/:id/edit" element={<Allow when={can.readLeads}><CampaignBuilder /></Allow>} />
                <Route path="/settings" element={<Settings />}>
                  <Route index element={null} />
                  <Route path=":section" element={null} />
                </Route>

                {/* Addresses from before the redesign */}
                <Route path="/overview" element={<Navigate to="/" replace />} />
                <Route path="/leads" element={<Navigate to="/customers" replace />} />
                <Route path="/leads/:id" element={<RedirectWithId to="/customers/" />} />
                <Route path="/replies" element={<Navigate to="/offers" replace />} />
                <Route path="/campaigns" element={<Navigate to="/offers/campaigns" replace />} />
                <Route path="/campaigns/new" element={<Navigate to="/offers/campaigns/new" replace />} />
                <Route path="/campaigns/:id/edit" element={<RedirectWithId to="/offers/campaigns/" suffix="/edit" />} />
                <Route path="/deletions" element={<Navigate to="/settings/privacy" replace />} />
                <Route path="/settings/catalog" element={<Navigate to="/settings/business" replace />} />
                <Route path="/settings/keys" element={<Navigate to="/settings/security" replace />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </SessionProvider>
    </FeedbackProvider>
  );
}

function RedirectWithId({ to, suffix = '' }: { to: string; suffix?: string }) {
  const { id = '' } = useParams();
  return <Navigate to={`${to}${encodeURIComponent(id)}${suffix}`} replace />;
}

function Splash() {
  return (
    <AuthFrame title="Loading">
      <div className="empty" role="status">
        <span className="spinner" aria-hidden="true" />
        <p>Loading the portal…</p>
      </div>
    </AuthFrame>
  );
}

function RequireSession() {
  const s = useSession();
  const location = useLocation();
  if (s.status === 'loading') return <Splash />;
  if (s.status !== 'in' || !s.user) return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  // Keyed by user and role, so a role change starts from a clean, locked state.
  return (
    <DataProvider key={`${s.user.id}:${s.user.role}`} role={s.user.role}>
      <VaultProvider role={s.user.role}>
        <Outlet />
      </VaultProvider>
    </DataProvider>
  );
}

/** The workspace opens once the business, its key and the agreement are in place (FR-2..FR-4). */
function RequirePartner() {
  const { partner, partnerLoaded, errors, reload } = useData();
  const user = useUser();
  if (!partnerLoaded) return <Splash />;
  if (errors.partner && !partner)
    return (
      <AuthFrame title="Business setup">
        <LoadError message={errors.partner} onRetry={() => void reload('partner')} />
      </AuthFrame>
    );
  if (!setupComplete(partner)) {
    if (user.role === 'OWNER') return <Navigate to="/setup" replace />;
    return (
      <AuthFrame title="Not set up yet">
        <h1 tabIndex={-1} className="auth-h1">
          Your business isn’t set up yet
        </h1>
        <p className="muted">Your business Owner needs to finish setting up the portal before your team can use it. Ask them, then try again.</p>
      </AuthFrame>
    );
  }
  return <Shell />;
}

function Allow({ when, children }: { when: (r: Role) => boolean; children: ReactNode }) {
  const user = useUser();
  return when(user.role) ? children : <NotAllowed />;
}
