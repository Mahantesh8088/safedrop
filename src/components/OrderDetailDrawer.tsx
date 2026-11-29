import React, { useEffect, useState } from 'react';
import {
  X,
  MessageSquare,
  PhoneCall,
  CheckCircle2,
  XCircle,
  Clock,
  TrendingDown,
  TrendingUp,
  Info,
  Send,
} from 'lucide-react';
import {
  api,
  formatINR,
  formatPct,
  formatDateTime,
  ACTION_LABEL_MAP,
  type OrderDetailResponse,
  type WhatsAppPublicStatus,
} from '../lib/api';

interface OrderDetailDrawerProps {
  orderId: string | null;
  onClose: () => void;
  onOrderUpdated: () => void;
}

const STATUS_OPTIONS = [
  'Pending',
  'Confirmed',
  'Held',
  'Dispatched',
  'Delivered',
  'RTO',
  'Cancelled',
] as const;

export function OrderDetailDrawer({ orderId, onClose, onOrderUpdated }: OrderDetailDrawerProps) {
  const [detail, setDetail] = useState<OrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Adaptive confirmation simulation UI state
  const [simChannel, setSimChannel] = useState<'whatsapp_confirmation' | 'phone_call'>(
    'whatsapp_confirmation'
  );
  const [simRunning, setSimRunning] = useState(false);
  const [waStatus, setWaStatus] = useState<WhatsAppPublicStatus | null>(null);
  const [testRecipientPhone, setTestRecipientPhone] = useState('');
  const [sendingRealWa, setSendingRealWa] = useState(false);
  const [waSendFeedback, setWaSendFeedback] = useState<string | null>(null);
  const [lastSimResult, setLastSimResult] = useState<{
    message_preview: string;
    channel: string;
    response: string;
    before: { risk_score: number; recommended_action: string };
    after: { risk_score: number; risk_band: string; recommended_action: string; order_status: string };
    delta_risk_score: number;
    assumption_note: string;
    simulation_notice: string;
  } | null>(null);

  const loadDetail = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<OrderDetailResponse>(`/orders/${encodeURIComponent(id)}`);
      setDetail(res.data);
      if (res.data.action_evaluation.recommended_action === 'phone_call') {
        setSimChannel('phone_call');
      } else {
        setSimChannel('whatsapp_confirmation');
      }
    } catch {
      setError('Unable to load order details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLastSimResult(null);
    setWaSendFeedback(null);
    api
      .get<WhatsAppPublicStatus>('/whatsapp/status')
      .then((res) => setWaStatus(res.data))
      .catch(() => {
        // Ignore status check error
      });
    if (orderId) {
      loadDetail(orderId);
    } else {
      setDetail(null);
    }
  }, [orderId]);

  if (!orderId) return null;

  const handleStatusChange = async (nextStatus: string) => {
    if (!detail) return;
    setUpdatingStatus(true);
    try {
      await api.put(`/orders/${encodeURIComponent(detail.order.order_id)}/status`, {
        order_status: nextStatus,
      });
      await loadDetail(detail.order.order_id);
      onOrderUpdated();
    } catch {
      setError('Failed to update order status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSimulateResponse = async (response: 'confirmed' | 'declined' | 'no_response') => {
    if (!detail) return;
    setSimRunning(true);
    setError(null);
    try {
      const res = await api.post(
        `/orders/${encodeURIComponent(detail.order.order_id)}/simulate-confirmation`,
        {
          channel: simChannel,
          response,
        }
      );
      setLastSimResult(res.data);
      await loadDetail(detail.order.order_id);
      onOrderUpdated();
    } catch {
      setError('Failed to simulate customer confirmation.');
    } finally {
      setSimRunning(false);
    }
  };

  const handleSendWhatsAppOutreach = async () => {
    if (!detail || sendingRealWa) return;
    setSendingRealWa(true);
    setError(null);
    setWaSendFeedback(null);
    try {
      const res = await api.post<{
        provider: string;
        is_simulated: boolean;
        delivery_status: string;
        recipient_phone_masked: string;
        provider_message_id: string;
      }>(`/orders/${encodeURIComponent(detail.order.order_id)}/send-whatsapp`, {
        mode: 'confirmation',
        override_phone: testRecipientPhone.trim() || undefined,
      });
      setWaSendFeedback(
        res.data.is_simulated
          ? `Simulated WhatsApp logged (${res.data.provider_message_id}). Configure WHATSAPP_PROVIDER in .env for live WhatsApp delivery.`
          : `Live WhatsApp (${res.data.provider.toUpperCase()}) sent to ${res.data.recipient_phone_masked} · Status: ${res.data.delivery_status}.`
      );
      await loadDetail(detail.order.order_id);
      onOrderUpdated();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
          ?.message ?? 'Failed to send WhatsApp confirmation message.';
      setError(msg);
    } finally {
      setSendingRealWa(false);
    }
  };

  const riskTextColor = (band: string) => {
    if (band === 'High') return 'text-red-700';
    if (band === 'Medium') return 'text-amber-700';
    return 'text-emerald-700';
  };

  const simulatedMessagePreview = detail
    ? simChannel === 'whatsapp_confirmation'
      ? `Hello ${detail.order.customer_name}! Please confirm your COD order ${detail.order.order_id} of ${formatINR(detail.order.order_value)}. Reply CONFIRM to proceed or CANCEL if you no longer need the order.`
      : `Automated verification call script to ${detail.order.customer_phone}: Confirming COD order ${detail.order.order_id} (${formatINR(detail.order.order_value)}) for ${detail.order.city} (${detail.order.pincode}). Press 1 to confirm or 2 to cancel.`
    : '';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-white">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-lg font-bold text-[#0F172A] font-mono">
                {orderId}
              </h2>
              {detail && (
                <span className={`text-xs font-semibold ${riskTextColor(detail.order.risk_band)}`}>
                  · {detail.order.risk_band} Risk ({detail.order.dispatch_risk_score}/100)
                </span>
              )}
            </div>
            {detail && (
              <p className="text-xs text-slate-500 mt-0.5">
                {detail.order.customer_name} · {detail.order.city}, {detail.order.state} ·{' '}
                {formatDateTime(detail.order.order_timestamp)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close order drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {loading && !detail && (
            <div className="space-y-4 animate-pulse">
              <div className="h-24 rounded-lg bg-slate-100" />
              <div className="h-44 rounded-lg bg-slate-100" />
              <div className="h-44 rounded-lg bg-slate-100" />
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              {error}
            </div>
          )}

          {detail && (
            <>
              {/* Top Stage 1 vs Stage 2 Risk Comparison + Lifecycle Status */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-b border-slate-200 pb-5">
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
                  <div className="text-xs text-slate-500">Stage 1: Checkout Risk</div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
                      {detail.order.checkout_risk_score}
                    </span>
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      / 100 ({formatPct(detail.order.checkout_risk)})
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">Pre-order features only</div>
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
                  <div className="text-xs text-slate-500">Stage 2: Dispatch Risk</div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span
                      className={`font-mono text-2xl font-bold tabular-nums ${riskTextColor(
                        detail.order.risk_band
                      )}`}
                    >
                      {detail.order.dispatch_risk_score}
                    </span>
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      / 100 ({formatPct(detail.order.dispatch_risk)})
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Delta:{' '}
                    <span className="font-mono font-medium">
                      {detail.order.dispatch_risk_score - detail.order.checkout_risk_score >= 0
                        ? `+${detail.order.dispatch_risk_score - detail.order.checkout_risk_score}`
                        : detail.order.dispatch_risk_score - detail.order.checkout_risk_score}
                    </span>{' '}
                    pts after post-order signals
                  </div>
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 flex flex-col justify-between">
                  <label className="text-xs text-slate-500 block">Order Lifecycle Status</label>
                  <select
                    value={detail.order.order_status}
                    disabled={updatingStatus}
                    onChange={(e) => handleStatusChange(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-semibold text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <div className="mt-1 text-[11px] text-slate-500">
                    Outcome: <span className="font-medium text-slate-700">{detail.order.actual_outcome}</span>
                  </div>
                </div>
              </div>

              {/* Customer, Order & Post-Order Signals */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 border-b border-slate-200 pb-5 text-xs">
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-[#0F172A]">Customer & Order Profile</h3>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Order Value</span>
                    <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                      {formatINR(detail.order.order_value)} ({detail.order.payment_method})
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Category</span>
                    <span className="font-medium text-slate-800">{detail.order.product_category}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Customer History</span>
                    <span className="font-mono text-slate-800 tabular-nums">
                      {detail.order.prev_successful_deliveries} delivered · {detail.order.prev_rto_count} RTO
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">Account Tenure</span>
                    <span className="font-mono text-slate-800 tabular-nums">
                      {detail.order.customer_tenure_days} days
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-[#0F172A]">Dispatch Verification Signals</h3>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Address Completeness</span>
                    <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                      {Math.round(detail.order.address_completeness * 100)}%
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Phone Verification</span>
                    <span
                      className={`font-medium ${
                        detail.order.phone_verified ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {detail.order.phone_verified ? 'Verified' : 'Unverified'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Courier & Distance</span>
                    <span className="font-mono text-slate-800 tabular-nums">
                      {detail.order.courier_service} · {detail.order.delivery_distance_km} km
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">Confirmation Status</span>
                    <span className="font-medium capitalize text-slate-800">
                      {detail.order.confirmation_response.replace('_', ' ')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Risk Explanation & Top Contributing Factors */}
              <div className="space-y-3 border-b border-slate-200 pb-5">
                <h3 className="text-sm font-semibold text-[#0F172A]">Risk Explanation & Model Drivers</h3>
                <p className="text-sm text-slate-700 leading-relaxed bg-slate-50 rounded-lg border border-slate-200 px-4 py-3">
                  {detail.dispatch_prediction.explanation}
                </p>
                <div className="space-y-2">
                  {detail.dispatch_prediction.top_factors.map((f) => {
                    const isRiskUp = f.direction === 'increases_risk';
                    const barPct = Math.min(100, Math.round(Math.abs(f.impact) * 65));
                    return (
                      <div key={f.feature} className="grid grid-cols-12 items-center gap-2 text-xs">
                        <div className="col-span-5 text-slate-700 truncate">
                          <span className="font-medium">{f.label}</span>
                          <span className="text-slate-400"> · {f.value_display}</span>
                        </div>
                        <div className="col-span-5 h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${isRiskUp ? 'bg-red-500' : 'bg-emerald-500'}`}
                            style={{ width: `${Math.max(8, barPct)}%` }}
                          />
                        </div>
                        <div
                          className={`col-span-2 text-right font-mono tabular-nums font-medium ${
                            isRiskUp ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {f.impact > 0 ? `+${f.impact.toFixed(2)}` : f.impact.toFixed(2)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Expected-Loss Action Engine Table */}
              <div className="space-y-3 border-b border-slate-200 pb-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0F172A]">
                      Expected-Loss Action Comparison
                    </h3>
                    <p className="text-xs text-slate-500">
                      RTO cost if returned: <span className="font-mono">{formatINR(detail.action_evaluation.rto_financial_loss_if_occurs)}</span> · Order margin: <span className="font-mono">{formatINR(detail.action_evaluation.order_margin_value)}</span>
                    </p>
                  </div>
                  <div className="text-xs font-semibold text-emerald-700">
                    Optimal: {detail.action_evaluation.recommended_label}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">Action</th>
                        <th className="px-3 py-2.5 font-medium text-right">Action Cost</th>
                        <th className="px-3 py-2.5 font-medium text-right">Post RTO %</th>
                        <th className="px-3 py-2.5 font-medium text-right">Exp. RTO Loss</th>
                        <th className="px-3 py-2.5 font-medium text-right">Sales Loss</th>
                        <th className="px-3 py-2.5 font-medium text-right">Total Exp. Loss</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.action_evaluation.actions.map((act) => (
                        <tr
                          key={act.action}
                          className={act.is_recommended ? 'bg-emerald-50/70 font-medium' : 'bg-white'}
                        >
                          <td className="px-3 py-2.5 text-[#0F172A] whitespace-nowrap">
                            {act.label}
                            {act.is_recommended && (
                              <span className="ml-1.5 text-[11px] font-semibold text-emerald-700">
                                (Lowest Loss)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {formatINR(act.intervention_cost, true)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {formatPct(act.post_intervention_rto_prob)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {formatINR(act.expected_rto_loss)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {formatINR(act.expected_sales_loss)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-[#0F172A]">
                            {formatINR(act.expected_loss)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  {detail.action_evaluation.explanation}
                </p>
              </div>

              {/* Adaptive Confirmation Simulation */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0F172A]">
                      Adaptive Confirmation &amp; WhatsApp Outreach
                    </h3>
                    <p className="text-xs text-slate-500">
                      {waStatus?.live_enabled
                        ? `Live WhatsApp active (${waStatus.provider.toUpperCase()}) · Webhook re-scores automatically on reply`
                        : 'Simulated outreach mode — configure WHATSAPP_PROVIDER in .env to enable live WhatsApp'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setSimChannel('whatsapp_confirmation')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        simChannel === 'whatsapp_confirmation'
                          ? 'bg-white text-[#0F172A] shadow-xs'
                          : 'text-slate-600 hover:text-[#0F172A]'
                      }`}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimChannel('phone_call')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        simChannel === 'phone_call'
                          ? 'bg-white text-[#0F172A] shadow-xs'
                          : 'text-slate-600 hover:text-[#0F172A]'
                      }`}
                    >
                      <PhoneCall className="h-3.5 w-3.5" />
                      Phone Call
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Simulated Message Preview</span>
                    <span className="font-mono">
                      Est. Cost:{' '}
                      {formatINR(
                        detail.action_evaluation.actions.find((a) => a.action === simChannel)
                          ?.intervention_cost ?? 0,
                        true
                      )}
                    </span>
                  </div>
                  <p className="rounded-md bg-white border border-slate-200 px-3.5 py-2.5 text-xs text-slate-800 leading-relaxed">
                    "{simulatedMessagePreview}"
                  </p>

                  {simChannel === 'whatsapp_confirmation' && (
                    <div className="rounded-md border border-slate-200 bg-white p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-700">
                          {waStatus?.live_enabled
                            ? `Send Live WhatsApp (${waStatus.provider.toUpperCase()})`
                            : 'Dispatch WhatsApp Outreach (Simulated Fallback)'}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500">
                          Webhook: {waStatus?.webhook_path ?? '/api/webhooks/whatsapp'}
                        </span>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={testRecipientPhone}
                          onChange={(e) => setTestRecipientPhone(e.target.value)}
                          placeholder={
                            detail.order.is_synthetic === 1
                              ? 'Optional test WhatsApp number (e.g. +9198XXXXXXXX)'
                              : 'Optional override phone'
                          }
                          className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F172A] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={sendingRealWa}
                          onClick={() => void handleSendWhatsAppOutreach()}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {sendingRealWa
                            ? 'Sending...'
                            : waStatus?.live_enabled
                              ? 'Send Live WhatsApp'
                              : 'Send WhatsApp'}
                        </button>
                      </div>
                      {waSendFeedback && (
                        <div className="text-[11px] font-medium text-emerald-700">
                          {waSendFeedback}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-1">
                    <div className="text-xs font-medium text-slate-700 mb-2">
                      Select Simulated Customer Response:
                    </div>
                    <div className="grid grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        disabled={simRunning}
                        onClick={() => handleSimulateResponse('confirmed')}
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 transition-colors"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Confirmed
                      </button>
                      <button
                        type="button"
                        disabled={simRunning}
                        onClick={() => handleSimulateResponse('no_response')}
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 transition-colors"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        No Response
                      </button>
                      <button
                        type="button"
                        disabled={simRunning}
                        onClick={() => handleSimulateResponse('declined')}
                        className="flex items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50 transition-colors"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Declined
                      </button>
                    </div>
                  </div>
                </div>

                {/* Before vs After Recalculation Banner */}
                {lastSimResult && (
                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#0F172A] flex items-center gap-1.5">
                        {lastSimResult.delta_risk_score <= 0 ? (
                          <TrendingDown className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <TrendingUp className="h-4 w-4 text-red-600" />
                        )}
                        Backend Risk Recalculated & Saved
                      </span>
                      <span className="text-[11px] text-slate-500">Simulated Response</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                      <div className="rounded-md bg-slate-50 p-2.5 border border-slate-200">
                        <div className="text-slate-500">Before Outreach</div>
                        <div className="mt-0.5 font-mono text-base font-bold text-slate-800 tabular-nums">
                          {lastSimResult.before.risk_score}/100
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ACTION_LABEL_MAP[lastSimResult.before.recommended_action] ??
                            lastSimResult.before.recommended_action}
                        </div>
                      </div>
                      <div className="rounded-md bg-slate-50 p-2.5 border border-slate-200">
                        <div className="text-slate-500">After ({lastSimResult.response.replace('_', ' ')})</div>
                        <div
                          className={`mt-0.5 font-mono text-base font-bold tabular-nums ${
                            lastSimResult.delta_risk_score <= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {lastSimResult.after.risk_score}/100 (
                          {lastSimResult.delta_risk_score > 0
                            ? `+${lastSimResult.delta_risk_score}`
                            : lastSimResult.delta_risk_score}
                          )
                        </div>
                        <div className="text-[11px] font-medium text-[#0F172A]">
                          New Action:{' '}
                          {ACTION_LABEL_MAP[lastSimResult.after.recommended_action] ??
                            lastSimResult.after.recommended_action}
                        </div>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-600 flex items-start gap-1.5">
                      <Info className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span>{lastSimResult.assumption_note}</span>
                    </p>
                  </div>
                )}

                {/* Persisted Intervention Log */}
                {detail.interventions.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <h4 className="text-xs font-semibold text-slate-700">
                      Logged Confirmation Interventions ({detail.interventions.length})
                    </h4>
                    <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                      {detail.interventions.map((iv) => (
                        <div key={iv.id} className="px-3.5 py-2.5 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#0F172A]">
                              {ACTION_LABEL_MAP[iv.channel] ?? iv.channel} ·{' '}
                              <span className="capitalize">{iv.response.replace('_', ' ')}</span>
                              {iv.delivery_status && (
                                <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-600">
                                  {iv.provider && iv.provider !== 'simulated'
                                    ? `${iv.provider}:${iv.delivery_status}`
                                    : iv.delivery_status}
                                </span>
                              )}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500">
                              {formatDateTime(iv.created_at)}
                            </span>
                          </div>
                          <div className="text-slate-600 font-mono text-[11px] tabular-nums">
                            Risk: {Math.round(iv.prior_risk_prob * 100)} →{' '}
                            {Math.round(iv.updated_risk_prob * 100)} · Action:{' '}
                            {ACTION_LABEL_MAP[iv.updated_action] ?? iv.updated_action} · Cost:{' '}
                            {formatINR(iv.intervention_cost, true)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
