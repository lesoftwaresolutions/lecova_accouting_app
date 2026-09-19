import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import Dashboard from '@/pages/dashboard';
import Transactions from '@/pages/transactions';
import Mileage from '@/pages/mileage';
import SelfAssessment from '@/pages/self-assessment';
import WorkspaceShell from '@/pages/workspace-shell';
import Settings from '@/pages/settings';
import NotFound from '@/pages/not-found';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { AppShell } from '@/components/app-shell';

const queryClient = new QueryClient();

function Router() {
  return <AppShell><RoutedErrorBoundary><Switch>
    <Route path="/" component={Dashboard} />
    <Route path="/transactions" component={Transactions} />
    <Route path="/mileage" component={Mileage} />
    <Route path="/self-assessment" component={SelfAssessment} />
    <Route path="/invoices"><WorkspaceShell kind="invoices" /></Route>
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

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
