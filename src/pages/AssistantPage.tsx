import React, { useCallback, useEffect, useState } from 'react';
import {
  MessageSquareText,
  Plus,
  Trash2,
  CheckCircle2,
  Info,
  Clock,
} from 'lucide-react';
import {
  api,
  type AssistantConversationSummary,
  type AssistantStatus,
} from '../lib/api';
import { AssistantChatPanel } from '../components/AssistantChatPanel';

interface AssistantPageProps {
  onInspectOrder: (orderId: string) => void;
  onDataMutated: () => void;
}

export function AssistantPage({ onInspectOrder, onDataMutated }: AssistantPageProps) {
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [conversations, setConversations] = useState<AssistantConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadConversations = useCallback(() => {
    api
      .get<{ conversations: AssistantConversationSummary[] }>('/assistant/conversations')
      .then((res) => {
        setConversations(res.data.conversations ?? []);
      })
      .catch(() => {
        // Keep existing list on transient error
      });
  }, []);

  useEffect(() => {
    api
      .get<AssistantStatus>('/assistant/status')
      .then((res) => setStatus(res.data))
      .catch(() => {
        // Ignore status failure; chat surface will report API errors cleanly
      });
    loadConversations();
  }, [loadConversations]);

  const handleDeleteConversation = async (convId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (deletingId) return;
    setDeletingId(convId);
    try {
      await api.delete(`/assistant/conversations/${encodeURIComponent(convId)}`);
      if (activeConversationId === convId) {
        setActiveConversationId(null);
      }
      loadConversations();
    } catch {
      // Ignore delete error
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left rail: Conversation History & Data Scope */}
      <aside className="lg:col-span-4 xl:col-span-3 space-y-4">
        {/* Conversations card */}
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div className="flex items-center gap-2">
              <MessageSquareText className="h-4 w-4 text-slate-600" />
              <h2 className="font-display text-sm font-bold text-[#0F172A]">Conversations</h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveConversationId(null)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>

          <div className="divide-y divide-slate-100 max-h-64 lg:max-h-72 overflow-y-auto">
            {conversations.length === 0 ? (
              <div className="px-4 py-6 text-xs text-slate-500 text-center">
                No saved conversations yet. Start asking questions to build history.
              </div>
            ) : (
              conversations.map((conv) => {
                const isActive = conv.conversation_id === activeConversationId;
                return (
                  <div
                    key={conv.conversation_id}
                    onClick={() => setActiveConversationId(conv.conversation_id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveConversationId(conv.conversation_id);
                      }
                    }}
                    className={`flex items-start justify-between gap-2 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                      isActive ? 'bg-slate-100' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-[#0F172A] truncate">
                        {conv.title}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                        <Clock className="h-3 w-3 shrink-0" />
                        <span className="font-mono tabular-nums">
                          {new Date(conv.updated_at).toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                          })}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{conv.message_count} msgs</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={deletingId === conv.conversation_id}
                      onClick={(e) => void handleDeleteConversation(conv.conversation_id, e)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-red-600 transition-colors shrink-0 cursor-pointer"
                      aria-label={`Delete conversation ${conv.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Data Grounding Transparency Card */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div>
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500">
              Connected Data Scope
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              SafeDrop AI only reads authorized records for{' '}
              <span className="font-medium text-slate-700">
                {status?.seller.store_name ?? 'Kora Studio D2C'}
              </span>
              .
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-emerald-800">Connected</div>
            <ul className="space-y-1 text-xs text-slate-600">
              {(
                status?.connected_data_sources ?? [
                  'Orders & Delivery Status',
                  'Checkout & Dispatch RTO Risk Engine',
                  'Sales & Category Analytics',
                  'Seller Economics & Settings',
                ]
              ).map((src) => (
                <li key={src} className="flex items-start gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{src}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <div className="text-[11px] font-semibold text-slate-600">Not Connected</div>
            <ul className="space-y-1 text-xs text-slate-500">
              {(
                status?.unavailable_data_sources ?? [
                  'SKU Product Catalog & Stock Quantities',
                  'Custom Store Refund Policy Text',
                  'Live Customer SMS / WhatsApp Transmission',
                ]
              ).map((src) => (
                <li key={src} className="flex items-start gap-1.5">
                  <Info className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <span>{src}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </aside>

      {/* Main Chat Panel */}
      <section
        className="lg:col-span-8 xl:col-span-9 h-[calc(100vh-8.5rem)] min-h-[540px]"
        aria-label="SafeDrop AI chat workspace"
      >
        <AssistantChatPanel
          conversationId={activeConversationId}
          onConversationChange={setActiveConversationId}
          onConversationUpdated={loadConversations}
          onInspectOrder={onInspectOrder}
          onDataMutated={onDataMutated}
          status={status}
        />
      </section>
    </div>
  );
}
