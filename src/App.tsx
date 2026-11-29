import React, { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { MessageSquareText } from 'lucide-react';
import { Layout } from './components/Layout';
import { OrderDetailDrawer } from './components/OrderDetailDrawer';
import { AssistantChatPanel } from './components/AssistantChatPanel';
import { OverviewPage } from './pages/OverviewPage';
import { OrdersPage } from './pages/OrdersPage';
import { AssistantPage } from './pages/AssistantPage';
import { ProofPayCheckoutPage } from './pages/ProofPayCheckoutPage';
import { SavingsSimulatorPage } from './pages/SavingsSimulatorPage';
import { ModelIntelligencePage } from './pages/ModelIntelligencePage';
import { SettingsPage } from './pages/SettingsPage';
import { api, type AssistantStatus } from './lib/api';

function QuickAssistantDrawer({
  onInspectOrder,
  onDataMutated,
}: {
  onInspectOrder: (orderId: string) => void;
  onDataMutated: () => void;
}) {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [status, setStatus] = useState<AssistantStatus | null>(null);

  useEffect(() => {
    if (open && !status) {
      api
        .get<AssistantStatus>('/assistant/status')
        .then((res) => setStatus(res.data))
        .catch(() => {
          // Chat panel surfaces errors if API fails
        });
    }
  }, [open, status]);

  // Hide floating quick drawer on the full-screen /assistant page
  if (location.pathname === '/assistant') {
    return null;
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-3 text-sm font-medium text-white shadow-lg hover:bg-slate-800 transition-colors cursor-pointer"
          aria-label="Open SafeDrop AI assistant"
        >
          <MessageSquareText className="h-4 w-4" />
          <span>SafeDrop AI</span>
        </button>
      )}

      {open && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/25 transition-opacity"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="SafeDrop AI Assistant"
            className="relative z-10 w-full max-w-md h-full p-2 sm:p-3"
          >
            <AssistantChatPanel
              conversationId={conversationId}
              onConversationChange={setConversationId}
              onInspectOrder={onInspectOrder}
              onDataMutated={onDataMutated}
              status={status}
              compact
              onCloseDrawer={() => setOpen(false)}
            />
          </div>
        </div>
      )}
    </>
  );
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || 'An unexpected interface error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 space-y-3 shadow-sm">
            <h2 className="font-display text-base font-bold text-[#0F172A]">
              Something went wrong
            </h2>
            <p className="text-sm text-slate-600">{this.state.message}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="inline-flex items-center rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Reload View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const bumpRefresh = () => setRefreshSignal((n) => n + 1);

  return (
    <AppErrorBoundary>
      <BrowserRouter>
        <Layout onInspectOrder={(id) => setSelectedOrderId(id)}>
          <Routes>
            <Route
              path="/"
              element={
                <OverviewPage
                  refreshSignal={refreshSignal}
                  onInspectOrder={(id) => setSelectedOrderId(id)}
                />
              }
            />
            <Route
              path="/orders"
              element={
                <OrdersPage
                  refreshSignal={refreshSignal}
                  onInspectOrder={(id) => setSelectedOrderId(id)}
                  onDataMutated={bumpRefresh}
                />
              }
            />
            <Route
              path="/assistant"
              element={
                <AssistantPage
                  onInspectOrder={(id) => setSelectedOrderId(id)}
                  onDataMutated={bumpRefresh}
                />
              }
            />
            <Route
              path="/checkout"
              element={
                <ProofPayCheckoutPage
                  onOrderCreated={() => bumpRefresh()}
                  onInspectOrder={(id) => setSelectedOrderId(id)}
                />
              }
            />
            <Route path="/simulator" element={<SavingsSimulatorPage />} />
            <Route path="/model-intelligence" element={<ModelIntelligencePage />} />
            <Route path="/settings" element={<SettingsPage onSettingsSaved={bumpRefresh} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>

        <QuickAssistantDrawer
          onInspectOrder={(id) => setSelectedOrderId(id)}
          onDataMutated={bumpRefresh}
        />

        <OrderDetailDrawer
          orderId={selectedOrderId}
          onClose={() => setSelectedOrderId(null)}
          onOrderUpdated={bumpRefresh}
        />
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
