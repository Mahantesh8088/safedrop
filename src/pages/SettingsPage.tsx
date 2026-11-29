import React, { useEffect, useState } from 'react';
import { Save, RotateCcw, CheckCircle2, AlertCircle, MessageSquare } from 'lucide-react';
import { api, type SellerSettings, type WhatsAppPublicStatus } from '../lib/api';

interface SettingsPageProps {
  onSettingsSaved: () => void;
}

export function SettingsPage({ onSettingsSaved }: SettingsPageProps) {
  const [settings, setSettings] = useState<SellerSettings | null>(null);
  const [waStatus, setWaStatus] = useState<WhatsAppPublicStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.get<SellerSettings>('/settings'),
      api.get<WhatsAppPublicStatus>('/whatsapp/status').catch(() => null),
    ])
      .then(([settingsRes, waRes]) => {
        setSettings(settingsRes.data);
        if (waRes) setWaStatus(waRes.data);
      })
      .catch(() => setError('Failed to load seller settings from database.'))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    if (settings.low_risk_threshold >= settings.high_risk_threshold) {
      setError('Low risk threshold must be strictly less than High risk threshold.');
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.put<SellerSettings>('/settings', {
        forward_shipping_cost: Number(settings.forward_shipping_cost),
        return_shipping_cost: Number(settings.return_shipping_cost),
        handling_cost: Number(settings.handling_cost),
        average_product_margin: Number(settings.average_product_margin),
        whatsapp_cost: Number(settings.whatsapp_cost),
        phone_call_cost: Number(settings.phone_call_cost),
        manual_review_cost: Number(settings.manual_review_cost),
        max_prepaid_discount: Number(settings.max_prepaid_discount),
        low_risk_threshold: Number(settings.low_risk_threshold),
        high_risk_threshold: Number(settings.high_risk_threshold),
        whatsapp_effectiveness: Number(settings.whatsapp_effectiveness),
        call_effectiveness: Number(settings.call_effectiveness),
        customer_response_prob: Number(settings.customer_response_prob),
        prepaid_conversion_response: Number(settings.prepaid_conversion_response),
        target_conversion_rate: Number(settings.target_conversion_rate),
      });
      setSettings(res.data);
      setMessage('Seller economics saved to SQLite. All ProofPay and Expected-Loss calculations now use these values.');
      onSettingsSaved();
    } catch {
      setError('Could not save seller settings. Please check input ranges.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.post<SellerSettings>('/settings/reset');
      setSettings(res.data);
      setMessage('Seller settings restored to recommended Indian D2C defaults.');
      onSettingsSaved();
    } catch {
      setError('Failed to reset settings.');
    } finally {
      setResetting(false);
    }
  };

  if (loading || !settings) {
    return <div className="h-96 rounded-xl bg-white border border-slate-200 animate-pulse" />;
  }

  return (
    <form onSubmit={handleSave} className="max-w-4xl space-y-6">
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Logistics & Unit Economics */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div>
          <h2 className="font-display text-sm font-bold text-[#0F172A]">
            Logistics & Order Unit Economics
          </h2>
          <p className="text-xs text-slate-500">
            Directly governs RTO loss calculations in the Expected-Loss Action Engine
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Forward Shipping (₹)</label>
            <input
              type="number"
              min={10}
              max={1000}
              value={settings.forward_shipping_cost}
              onChange={(e) =>
                setSettings({ ...settings, forward_shipping_cost: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Return Shipping (₹)</label>
            <input
              type="number"
              min={10}
              max={1000}
              value={settings.return_shipping_cost}
              onChange={(e) =>
                setSettings({ ...settings, return_shipping_cost: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Handling & Packaging (₹)</label>
            <input
              type="number"
              min={0}
              max={500}
              value={settings.handling_cost}
              onChange={(e) => setSettings({ ...settings, handling_cost: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Average Product Margin ({Math.round(settings.average_product_margin * 100)}%)
            </label>
            <input
              type="number"
              min={0.05}
              max={0.85}
              step={0.01}
              value={settings.average_product_margin}
              onChange={(e) =>
                setSettings({ ...settings, average_product_margin: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
        </div>
      </section>

      {/* Intervention Costs & Checkout Limits */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div>
          <h2 className="font-display text-sm font-bold text-[#0F172A]">
            Intervention Costs & Checkout Discount Cap
          </h2>
          <p className="text-xs text-slate-500">
            Per-order outreach costs compared against avoided RTO shipping losses
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">WhatsApp Cost (₹)</label>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={settings.whatsapp_cost}
              onChange={(e) => setSettings({ ...settings, whatsapp_cost: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Phone Call Cost (₹)</label>
            <input
              type="number"
              min={0}
              max={300}
              value={settings.phone_call_cost}
              onChange={(e) => setSettings({ ...settings, phone_call_cost: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Manual Review Cost (₹)</label>
            <input
              type="number"
              min={0}
              max={500}
              value={settings.manual_review_cost}
              onChange={(e) =>
                setSettings({ ...settings, manual_review_cost: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Max Prepaid Discount (₹)</label>
            <input
              type="number"
              min={0}
              max={2000}
              step={25}
              value={settings.max_prepaid_discount}
              onChange={(e) =>
                setSettings({ ...settings, max_prepaid_discount: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
        </div>
      </section>

      {/* Risk Bands & Simulation Effectiveness Assumptions */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div>
          <h2 className="font-display text-sm font-bold text-[#0F172A]">
            Risk Thresholds & Simulation Effectiveness Assumptions
          </h2>
          <p className="text-xs text-slate-500">
            Configurable simulation assumptions for outreach response rates and risk band labeling
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Low / Medium Cutoff ({Math.round(settings.low_risk_threshold * 100)}%)
            </label>
            <input
              type="number"
              min={0.05}
              max={0.5}
              step={0.05}
              value={settings.low_risk_threshold}
              onChange={(e) =>
                setSettings({ ...settings, low_risk_threshold: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Medium / High Cutoff ({Math.round(settings.high_risk_threshold * 100)}%)
            </label>
            <input
              type="number"
              min={0.35}
              max={0.9}
              step={0.05}
              value={settings.high_risk_threshold}
              onChange={(e) =>
                setSettings({ ...settings, high_risk_threshold: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Customer Response Prob ({Math.round(settings.customer_response_prob * 100)}%)
            </label>
            <input
              type="number"
              min={0.1}
              max={0.99}
              step={0.02}
              value={settings.customer_response_prob}
              onChange={(e) =>
                setSettings({ ...settings, customer_response_prob: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              WhatsApp Effectiveness ({Math.round(settings.whatsapp_effectiveness * 100)}%)
            </label>
            <input
              type="number"
              min={0.05}
              max={0.95}
              step={0.02}
              value={settings.whatsapp_effectiveness}
              onChange={(e) =>
                setSettings({ ...settings, whatsapp_effectiveness: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Phone Call Effectiveness ({Math.round(settings.call_effectiveness * 100)}%)
            </label>
            <input
              type="number"
              min={0.05}
              max={0.95}
              step={0.02}
              value={settings.call_effectiveness}
              onChange={(e) =>
                setSettings({ ...settings, call_effectiveness: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Prepaid Conversion Sensitivity ({Math.round(settings.prepaid_conversion_response * 100)}%)
            </label>
            <input
              type="number"
              min={0.05}
              max={0.95}
              step={0.02}
              value={settings.prepaid_conversion_response}
              onChange={(e) =>
                setSettings({ ...settings, prepaid_conversion_response: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
            />
          </div>
        </div>
      </section>

      {/* WhatsApp Integration Status */}
      {waStatus && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-slate-700" />
              <div>
                <h2 className="font-display text-sm font-bold text-[#0F172A]">
                  WhatsApp Business Integration
                </h2>
                <p className="text-xs text-slate-500">
                  Supports Meta WhatsApp Cloud API, Twilio WhatsApp, or safe local simulation
                </p>
              </div>
            </div>
            <span
              className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${
                waStatus.live_enabled
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {waStatus.live_enabled
                ? `Live (${waStatus.provider.toUpperCase()})`
                : 'Simulated Fallback'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Inbound Webhook Path</div>
              <div className="mt-1 font-mono font-semibold text-[#0F172A]">
                {waStatus.webhook_path}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Webhook Signature Guard</div>
              <div className="mt-1 font-semibold text-[#0F172A]">
                {waStatus.webhook_signature_enforced ? 'Enforced' : 'Not Enforced (Simulated / No Secret)'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Demo Safety Test Recipient</div>
              <div className="mt-1 font-mono font-semibold text-[#0F172A]">
                {waStatus.safe_test_recipient_configured
                  ? waStatus.safe_test_recipient_masked
                  : 'Not Set (Override in UI)'}
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Configure <code className="font-mono text-slate-700">WHATSAPP_PROVIDER=&quot;meta&quot;</code> or{' '}
            <code className="font-mono text-slate-700">&quot;twilio&quot;</code> in your server{' '}
            <code className="font-mono text-slate-700">.env</code> file along with provider tokens and{' '}
            <code className="font-mono text-slate-700">WHATSAPP_SAFE_TEST_RECIPIENT</code> to enable real customer messages and automatic webhook re-scoring.
          </p>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          disabled={resetting}
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {resetting ? 'Resetting...' : 'Reset to Defaults'}
        </button>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving...' : 'Save Settings to Database'}
        </button>
      </div>
    </form>
  );
}
