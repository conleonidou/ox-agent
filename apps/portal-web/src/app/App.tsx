import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { can, type Role } from '../lib/types';
import { CampaignBuilder } from '../pages/CampaignBuilder';
import { Campaigns } from '../pages/Campaigns';
import { Deletions } from '../pages/Deletions';
import { Invite } from '../pages/Invite';
import { Leads } from '../pages/Leads';
import { NotAllowed, NotFound } from '../pages/NotFound';
import { Overview } from '../pages/Overview';
import { Replies } from '../pages/Replies';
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
                <Route index element={<Navigate to="/overview" replace />} />
                <Route path="/overview" element={<Overview />} />
                {/* One element for list and detail, so filters survive opening a lead. */}
                <Route path="/leads" element={<Allow when={can.readLeads}><Leads /></Allow>}>
                  <Route index element={null} />
                  <Route path=":id" element={null} />
                </Route>
                <Route path="/replies" element={<Allow when={can.readLeads}><Replies /></Allow>} />
                <Route path="/campaigns" element={<Allow when={can.readLeads}><Campaigns /></Allow>} />
                <Route path="/campaigns/new" element={<Allow when={can.readLeads}><CampaignBuilder /></Allow>} />
                <Route path="/campaigns/:id/edit" element={<Allow when={can.readLeads}><CampaignBuilder /></Allow>} />
                <Route path="/deletions" element={<Allow when={can.handleDeletions}><Deletions /></Allow>} />
                <Route path="/settings" element={<Settings />}>
                  <Route index element={null} />
                  <Route path=":tab" element={null} />
                </Route>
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
        <p className="muted">Your business Owner needs to finish setting up the portal (business details, inbox security and the partner agreement) before your team can use it. Ask them, then try again.</p>
      </AuthFrame>
    );
  }
  return <Shell />;
}

function Allow({ when, children }: { when: (r: Role) => boolean; children: ReactNode }) {
  const user = useUser();
  return when(user.role) ? children : <NotAllowed />;
}
