import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell } from '@/components/app-shell';
import { AuthProvider, useAuth } from '@/lib/auth';
import { ApiError } from '@/lib/api';
import Dashboard from '@/pages/dashboard';
import Transactions from '@/pages/transactions';
import Mileage from '@/pages/mileage';
import SelfAssessment from '@/pages/self-assessment';
import WorkspaceShell from '@/pages/workspace-shell';
import Settings from '@/pages/settings';
import Invoices from '@/pages/invoices';
import Contacts from '@/pages/contacts';
import Documents from '@/pages/documents';
import Imports from '@/pages/imports';
import Platforms from '@/pages/platforms';
import Reports from '@/pages/reports';
import Assistant from '@/pages/assistant';
import NotFound from '@/pages/not-found';
import { NotInvited, Onboarding, SetNewPassword, SignIn, StatusScreen, Unconfigured, VerifyEmail } from '@/pages/auth-gate';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
  },
});

function Router() {
  return <AppShell><RoutedErrorBoundary><Switch>
    <Route path="/" component={Dashboard} />
    <Route path="/transactions" component={Transactions} />
    <Route path="/documents" component={Documents} />
    <Route path="/imports" component={Imports} />
    <Route path="/invoices" component={Invoices} />
    <Route path="/contacts" component={Contacts} />
    <Route path="/mileage" component={Mileage} />
    <Route path="/platforms" component={Platforms} />
    <Route path="/reports" component={Reports} />
    <Route path="/self-assessment" component={SelfAssessment} />
    <Route path="/assistant" component={Assistant} />
    <Route path="/vat"><WorkspaceShell kind="vat" /></Route>
    <Route path="/payroll"><WorkspaceShell kind="payroll" /></Route>
    <Route path="/settings" component={Settings} />
    <Route component={NotFound} />
  </Switch></RoutedErrorBoundary></AppShell>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function Gate() {
  const { status, error, refresh, signOut } = useAuth();
  switch (status) {
    case 'unconfigured': return <Unconfigured />;
    case 'starting': return <StatusScreen title="Opening your books…" message="Checking your sign-in." />;
    case 'signed_out': return <SignIn />;
    case 'not_invited': return <NotInvited />;
    case 'unverified': return <VerifyEmail />;
    case 'recovery': return <SetNewPassword />;
    case 'needs_business': return <Onboarding />;
    case 'error': return <StatusScreen title="LECOVA could not connect" message={error ?? 'Please try again.'} action={<div className="inline"><button className="button button-primary" onClick={() => void refresh()}>Try again</button><button className="button button-ghost" onClick={() => void signOut()}>Sign out</button></div>} />;
    case 'ready': return <Router />;
  }
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Gate />
          </WouterRouter>
        </AuthProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
