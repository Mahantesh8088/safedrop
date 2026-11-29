import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  BarChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { Download, RotateCcw, Info, AlertCircle } from 'lucide-react';
import { api, formatINR, formatPct, type SimulatorResponse, type SellerSettings } from '../lib/api';

const DEFAULT_SIM_PARAMS = {
  risk_threshold: 0.55,
  forward_shipping_cost: 70,
  return_shipping_cost: 60,
  handling_cost: 35,
  average_product_margin: 0.35,
  whatsapp_cost: 2.5,
  phone_call_cost: 18,
  manual_review_cost: 40,
  prepaid_discount: 100,
  confirmation_effectiveness: 0.6,
  customer_response_prob: 0.72,
};

export function SavingsSimulatorPage() {
  const [params, setParams] = useState(DEFAULT_SIM_PARAMS);
  const [result, setResult] = useState<SimulatorResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Initialize simulator controls from persisted seller settings once
  useEffect(() => {
    api
      .get<SellerSettings>('/settings')
      .then((res) => {
        const s = res.data;
        setParams({
          risk_threshold: s.high_risk_threshold,
          forward_shipping_cost: s.forward_shipping_cost,
          return_shipping_cost: s.return_shipping_cost,
          handling_cost: s.handling_cost,
          average_product_margin: s.average_product_margin,
          whatsapp_cost: s.whatsapp_cost,
          phone_call_cost: s.phone_call_cost,
          manual_review_cost: s.manual_review_cost,
          prepaid_discount: Math.min(200, Math.round(s.max_prepaid_discount * 0.5)),
          confirmation_effectiveness: s.call_effectiveness,
          customer_response_prob: s.customer_response_prob,
        });
      })
      .catch(() => {
        // fallback to defaults
      });
  }, []);

  useEffect(() => {
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.post<SimulatorResponse>('/simulator/run', params);
        setResult(res.data);
      } catch {
        setError('Unable to run scenario simulation on the backend.');
      } finally {
        setLoading(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [params]);

  const exportSimulationCsv = () => {
    if (!result) return;
    const headers = [
      'scenario_name',
      'total_orders',
      'rto_rate',
      'expected_failed_orders',
      'sales_lost_orders',
      'intervention_costs_inr',
      'discount_costs_inr',
      'shipping_losses_inr',
      'net_savings_inr',
      'revenue_protected_inr',
      'orders_saved',
    ];
    const rows = result.scenarios.map((s) =>
      [
        `"${s.name}"`,
        s.total_orders,
        s.rto_rate,
        s.expected_failed_orders,
        s.sales_lost_orders,
        s.intervention_costs,
        s.discount_costs,
        s.shipping_losses,
        s.net_savings,
        s.revenue_protected,
        s.orders_saved,
      ].join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'safedrop_simulation_results.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const costBreakdownChartData = result
    ? result.scenarios.map((s) => ({
        name:
          s.scenario_id === 'no_prevention'
            ? 'No Prevention'
            : s.scenario_id === 'proofpay_only'
              ? 'ProofPay Only'
              : 'ProofPay + SafeDrop',
        'RTO Shipping Loss': s.shipping_losses,
        'Intervention & Discounts': s.intervention_costs + s.discount_costs,
        'Lost Margin (Friction)': s.sales_lost_value,
      }))
    : [];

  return (
    <div className="space-y-6">
      {/* Simulated Estimate Disclaimer Banner */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs text-amber-900">
          <Info className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            <strong>Simulated Estimates:</strong> All three scenarios evaluate the exact same{' '}
            <span className="font-mono font-semibold">
              {result ? result.base_order_count.toLocaleString('en-IN') : '—'}
            </span>{' '}
            COD orders stored in SQLite. Orders converted to prepaid by ProofPay are excluded from SafeDrop dispatch interventions to prevent double-counting.
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setParams(DEFAULT_SIM_PARAMS)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Sliders
          </button>
          <button
            type="button"
            disabled={!result}
            onClick={exportSimulationCsv}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export Results CSV
          </button>
        </div>
      </div>

      {/* Interactive Controls Grid + Scenario Results */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Controls Panel */}
        <section className="xl:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A]">Simulation Controls</h2>
            <p className="text-xs text-slate-500">Adjust seller unit economics and policy parameters</p>
          </div>

          <div className="space-y-3.5 text-xs">
            <div>
              <div className="flex justify-between mb-1">
                <label className="font-medium text-slate-700">Checkout Risk Threshold</label>
                <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                  {Math.round(params.risk_threshold * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.2}
                max={0.8}
                step={0.05}
                value={params.risk_threshold}
                onChange={(e) => setParams({ ...params, risk_threshold: Number(e.target.value) })}
                className="w-full accent-[#0F172A]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Forward Shipping (₹)</label>
                <input
                  type="number"
                  min={20}
                  max={400}
                  value={params.forward_shipping_cost}
                  onChange={(e) =>
                    setParams({ ...params, forward_shipping_cost: Number(e.target.value) || 0 })
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Return Shipping (₹)</label>
                <input
                  type="number"
                  min={20}
                  max={400}
                  value={params.return_shipping_cost}
                  onChange={(e) =>
                    setParams({ ...params, return_shipping_cost: Number(e.target.value) || 0 })
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Handling Cost (₹)</label>
                <input
                  type="number"
                  min={0}
                  max={250}
                  value={params.handling_cost}
                  onChange={(e) => setParams({ ...params, handling_cost: Number(e.target.value) || 0 })}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Prepaid Discount (₹)</label>
                <input
                  type="number"
                  min={0}
                  max={500}
                  step={25}
                  value={params.prepaid_discount}
                  onChange={(e) =>
                    setParams({ ...params, prepaid_discount: Number(e.target.value) || 0 })
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">WhatsApp Cost (₹)</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={0.5}
                  value={params.whatsapp_cost}
                  onChange={(e) => setParams({ ...params, whatsapp_cost: Number(e.target.value) || 0 })}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Phone Call Cost (₹)</label>
                <input
                  type="number"
                  min={0}
                  max={150}
                  value={params.phone_call_cost}
                  onChange={(e) => setParams({ ...params, phone_call_cost: Number(e.target.value) || 0 })}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <label className="font-medium text-slate-700">Product Gross Margin</label>
                <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                  {Math.round(params.average_product_margin * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.7}
                step={0.05}
                value={params.average_product_margin}
                onChange={(e) =>
                  setParams({ ...params, average_product_margin: Number(e.target.value) })
                }
                className="w-full accent-[#0F172A]"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <label className="font-medium text-slate-700">Confirmation Effectiveness</label>
                <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                  {Math.round(params.confirmation_effectiveness * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.15}
                max={0.9}
                step={0.05}
                value={params.confirmation_effectiveness}
                onChange={(e) =>
                  setParams({ ...params, confirmation_effectiveness: Number(e.target.value) })
                }
                className="w-full accent-[#0F172A]"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <label className="font-medium text-slate-700">Customer Response Probability</label>
                <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                  {Math.round(params.customer_response_prob * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.25}
                max={0.95}
                step={0.05}
                value={params.customer_response_prob}
                onChange={(e) =>
                  setParams({ ...params, customer_response_prob: Number(e.target.value) })
                }
                className="w-full accent-[#0F172A]"
              />
            </div>
          </div>
        </section>

        {/* Right Column: Scenario Comparison + Charts */}
        <div className="xl:col-span-8 space-y-6">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* 3-Scenario Comparison Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {result?.scenarios.map((sc) => {
              const isFull = sc.scenario_id === 'proofpay_safedrop';
              return (
                <div
                  key={sc.scenario_id}
                  className={`rounded-xl border p-5 space-y-3 ${
                    isFull
                      ? 'border-emerald-300 bg-emerald-50/30'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-500">
                      {sc.scenario_id === 'no_prevention'
                        ? 'Scenario 1'
                        : sc.scenario_id === 'proofpay_only'
                          ? 'Scenario 2'
                          : 'Scenario 3 · Full Stack'}
                    </div>
                    <h3 className="font-display text-sm font-bold text-[#0F172A] mt-0.5">{sc.name}</h3>
                  </div>

                  <div className="border-y border-slate-200/80 py-3">
                    <div className="text-[11px] text-slate-500">Estimated Net Savings</div>
                    <div
                      className={`font-mono text-2xl font-bold tabular-nums mt-0.5 ${
                        sc.net_savings > 0 ? 'text-emerald-700' : 'text-slate-700'
                      }`}
                    >
                      {sc.net_savings >= 0 ? `+${formatINR(sc.net_savings)}` : formatINR(sc.net_savings)}
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Simulated RTO Rate</span>
                      <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                        {formatPct(sc.rto_rate)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Expected Failed Orders</span>
                      <span className="font-mono tabular-nums text-red-700">
                        {sc.expected_failed_orders.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Orders Saved</span>
                      <span className="font-mono font-semibold tabular-nums text-emerald-700">
                        {sc.orders_saved.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Genuine Sales Lost</span>
                      <span className="font-mono tabular-nums text-amber-700">
                        {sc.sales_lost_orders.toLocaleString('en-IN')} ({formatINR(sc.sales_lost_value)})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Shipping Losses</span>
                      <span className="font-mono tabular-nums text-slate-800">
                        {formatINR(sc.shipping_losses)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Interventions + Discounts</span>
                      <span className="font-mono tabular-nums text-slate-800">
                        {formatINR(sc.intervention_costs + sc.discount_costs)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Revenue Protected</span>
                      <span className="font-mono font-semibold tabular-nums text-emerald-700">
                        {formatINR(sc.revenue_protected)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Transparent Net Savings Formula */}
          {result && (
            <div className="rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-xs text-slate-600">
              <span className="font-semibold text-[#0F172A]">Calculation Basis: </span>
              {result.net_savings_formula}
              {loading && <span className="ml-2 text-slate-400">(Recalculating...)</span>}
            </div>
          )}

          {/* Trade-Off Chart (RTO Avoided vs Sales Lost) + Cost Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="font-display text-sm font-bold text-[#0F172A]">
                Policy Trade-Off: RTO Avoided vs Sales Lost
              </h3>
              <p className="text-xs text-slate-500 mb-4">
                Impact of tightening or relaxing the checkout risk threshold across the dataset
              </p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={result?.tradeoff_curve ?? []}
                    margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="risk_threshold"
                      tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickLine={false} axisLine={false} />
                    <Tooltip
                      labelFormatter={(v) => `Risk Threshold: ${Math.round(Number(v ?? 0) * 100)}%`}
                      contentStyle={{ borderRadius: 8, fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      dataKey="rto_avoided_orders"
                      name="RTO Orders Avoided"
                      fill="#059669"
                      radius={[4, 4, 0, 0]}
                    />
                    <Line
                      type="monotone"
                      dataKey="sales_lost_orders"
                      name="Genuine Sales Lost"
                      stroke="#DC2626"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="font-display text-sm font-bold text-[#0F172A]">
                Total Economic Cost Comparison (INR)
              </h3>
              <p className="text-xs text-slate-500 mb-4">
                Shipping losses + interventions/discounts + genuine sales margin lost
              </p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={costBreakdownChartData}
                    margin={{ top: 8, right: 8, left: 4, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} tickLine={false} axisLine={false} />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) => `₹${Math.round(v / 1000)}k`}
                    />
                    <Tooltip
                      formatter={(v) => formatINR(Number(v ?? 0))}
                      contentStyle={{ borderRadius: 8, fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="RTO Shipping Loss" stackId="a" fill="#DC2626" />
                    <Bar dataKey="Intervention & Discounts" stackId="a" fill="#1E3A8A" />
                    <Bar dataKey="Lost Margin (Friction)" stackId="a" fill="#D97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
