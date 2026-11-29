import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { ArrowRight, RefreshCw, AlertCircle } from 'lucide-react';
import {
  api,
  formatINR,
  formatPct,
  ACTION_LABEL_MAP,
  type DashboardCharts,
  type DashboardSummary,
  type OrderSummaryRow,
} from '../lib/api';

interface OverviewPageProps {
  refreshSignal: number;
  onInspectOrder: (orderId: string) => void;
}

export function OverviewPage({ refreshSignal, onInspectOrder }: OverviewPageProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [charts, setCharts] = useState<DashboardCharts | null>(null);
  const [recentOrders, setRecentOrders] = useState<OrderSummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, chartRes, ordersRes] = await Promise.all([
        api.get<DashboardSummary>('/dashboard/summary'),
        api.get<DashboardCharts>('/dashboard/charts'),
        api.get<{ items: OrderSummaryRow[] }>('/orders', {
          params: { page: 1, page_size: 10, sort_by: 'order_timestamp', sort_dir: 'desc' },
        }),
      ]);
      setSummary(sumRes.data);
      setCharts(chartRes.data);
      setRecentOrders(ordersRes.data.items);
    } catch {
      setError('Failed to load dashboard metrics from the backend database.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [refreshSignal]);

  if (loading && !summary) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-white border border-slate-200" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-xl bg-white border border-slate-200" />
          <div className="h-72 rounded-xl bg-white border border-slate-200" />
        </div>
      </div>
    );
  }

  if (error || !summary || !charts) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-6 flex items-center justify-between">
        <div className="flex items-center gap-3 text-sm text-red-700">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error ?? 'Dashboard data unavailable.'}</span>
        </div>
        <button
          type="button"
          onClick={fetchData}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const kpis = [
    {
      label: 'Total Orders',
      value: summary.total_orders.toLocaleString('en-IN'),
      sub: `${summary.date_range.from} to ${summary.date_range.to}`,
      tone: 'text-[#0F172A]',
    },
    {
      label: 'COD Orders',
      value: summary.cod_orders.toLocaleString('en-IN'),
      sub: `${formatPct(summary.cod_share)} of total order volume`,
      tone: 'text-[#0F172A]',
    },
    {
      label: 'Predicted RTO Rate',
      value: formatPct(summary.predicted_rto_rate),
      sub: `COD-only avg: ${formatPct(summary.cod_predicted_rto_rate)}`,
      tone: 'text-amber-700',
    },
    {
      label: 'Actual RTO Rate',
      value: formatPct(summary.actual_rto_rate),
      sub: 'Across completed historical orders',
      tone: 'text-[#0F172A]',
    },
    {
      label: 'High-Risk Orders',
      value: summary.high_risk_orders.toLocaleString('en-IN'),
      sub: `${formatPct(summary.high_risk_orders / Math.max(1, summary.total_orders))} flagged for triage`,
      tone: 'text-red-700',
    },
    {
      label: 'Failed Orders (RTO)',
      value: summary.failed_orders.toLocaleString('en-IN'),
      sub: 'Confirmed historical returns',
      tone: 'text-red-700',
    },
    {
      label: 'Estimated RTO Cost',
      value: formatINR(summary.estimated_rto_cost),
      sub: 'Forward + return shipping & handling',
      tone: 'text-red-700',
    },
    {
      label: 'Estimated Net Savings',
      value: formatINR(summary.estimated_net_savings),
      sub: 'Expected-loss engine vs direct ship',
      tone: 'text-emerald-700',
    },
  ];

  const riskTone = (band: string) => {
    if (band === 'High') return 'text-red-700 font-semibold';
    if (band === 'Medium') return 'text-amber-700 font-semibold';
    return 'text-emerald-700 font-semibold';
  };

  return (
    <div className="space-y-6">
      {/* KPI Grid (8 metrics in 4x2 structured grid) */}
      <section aria-label="Key Performance Metrics">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {kpis.map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-xl border border-slate-200 bg-white px-5 py-4 transition-colors hover:border-slate-300"
            >
              <div className="text-xs font-medium text-slate-500">{kpi.label}</div>
              <div className={`mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums ${kpi.tone}`}>
                {kpi.value}
              </div>
              <div className="mt-1 text-xs text-slate-500 truncate">{kpi.sub}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Primary Charts Row: Orders Over Time & Predicted vs Actual RTO */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-sm font-bold text-[#0F172A]">Orders Over Time</h2>
              <p className="text-xs text-slate-500">Weekly total order volume vs Cash-on-Delivery share</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.orders_over_time} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="totalFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1E3A8A" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#1E3A8A" stopOpacity={0.01} />
                  </linearGradient>
                  <linearGradient id="codFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#059669" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#059669" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#64748B' }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                    boxShadow: '0 4px 12px rgba(15,23,42,0.06)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area
                  type="monotone"
                  dataKey="total_orders"
                  name="Total Orders"
                  stroke="#1E3A8A"
                  strokeWidth={2}
                  fill="url(#totalFill)"
                />
                <Area
                  type="monotone"
                  dataKey="cod_orders"
                  name="COD Orders"
                  stroke="#059669"
                  strokeWidth={2}
                  fill="url(#codFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-sm font-bold text-[#0F172A]">Predicted vs Actual RTO Rate</h2>
              <p className="text-xs text-slate-500">Weekly calibrated model probability compared with observed returns (%)</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={charts.predicted_vs_actual} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#64748B' }} tickLine={false} axisLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={false}
                  unit="%"
                />
                <Tooltip
                  formatter={(v) => `${Number(v ?? 0)}%`}
                  contentStyle={{
                    borderRadius: 8,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line
                  type="monotone"
                  dataKey="predicted_rto_pct"
                  name="Predicted RTO %"
                  stroke="#1E3A8A"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="actual_rto_pct"
                  name="Actual RTO %"
                  stroke="#DC2626"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Secondary Charts Row: RTO by Risk Band, Orders by Recommended Action, Cumulative Savings */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-display text-sm font-bold text-[#0F172A]">RTO Rate by Risk Band</h2>
          <p className="text-xs text-slate-500 mb-4">Predicted vs actual return rate per risk segment</p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.rto_by_risk_band} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="risk_band" tick={{ fontSize: 11, fill: '#475569' }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} tickLine={false} axisLine={false} unit="%" />
                <Tooltip formatter={(v) => `${Number(v ?? 0)}%`} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="predicted_rto_pct" name="Predicted %" fill="#1E3A8A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="actual_rto_pct" name="Actual %" fill="#D97706" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-display text-sm font-bold text-[#0F172A]">Orders by Recommended Action</h2>
          <p className="text-xs text-slate-500 mb-4">Expected-loss optimal dispatch routing distribution</p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={charts.orders_by_action}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} tickLine={false} axisLine={false} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={108}
                  tick={{ fontSize: 11, fill: '#334155' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  formatter={(val, name) =>
                    name === 'Orders' ? Number(val ?? 0).toLocaleString('en-IN') : formatINR(Number(val ?? 0))
                  }
                  contentStyle={{ borderRadius: 8, fontSize: 12 }}
                />
                <Bar dataKey="count" name="Orders" fill="#0F172A" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-display text-sm font-bold text-[#0F172A]">Estimated Cumulative Savings</h2>
          <p className="text-xs text-slate-500 mb-4">Projected INR saved via expected-loss dispatch decisions</p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.estimated_savings} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="savFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#059669" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#64748B' }} tickLine={false} axisLine={false} />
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
                <Area
                  type="monotone"
                  dataKey="cumulative_savings"
                  name="Cumulative Savings"
                  stroke="#059669"
                  strokeWidth={2}
                  fill="url(#savFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Recent Orders Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A]">Recent Orders</h2>
            <p className="text-xs text-slate-500">
              Click any order row to inspect risk drivers, expected-loss math, and confirmation outreach
            </p>
          </div>
          <Link
            to="/orders"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E3A8A] hover:text-[#0F172A] whitespace-nowrap"
          >
            View All Orders
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Order ID</th>
                <th className="px-4 py-3 font-medium">Customer</th>
                <th className="px-4 py-3 font-medium">City</th>
                <th className="px-4 py-3 font-medium text-right">Order Value</th>
                <th className="px-4 py-3 font-medium">Payment</th>
                <th className="px-4 py-3 font-medium text-right">Risk Score</th>
                <th className="px-4 py-3 font-medium">Risk Band</th>
                <th className="px-4 py-3 font-medium">Recommended Action</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentOrders.map((ord) => (
                <tr
                  key={ord.order_id}
                  onClick={() => onInspectOrder(ord.order_id)}
                  className="cursor-pointer hover:bg-slate-50 transition-colors"
                >
                  <td className="px-4 py-3 font-mono font-semibold text-[#0F172A] whitespace-nowrap">
                    {ord.order_id}
                    {ord.is_synthetic === 0 && (
                      <span className="ml-1.5 text-[10px] font-sans font-semibold text-emerald-700">
                        NEW
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-800 whitespace-nowrap">{ord.customer_name}</td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{ord.city}</td>
                  <td className="px-4 py-3 font-mono text-right tabular-nums text-[#0F172A] whitespace-nowrap">
                    {formatINR(ord.order_value)}
                  </td>
                  <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{ord.payment_method}</td>
                  <td className="px-4 py-3 font-mono text-right tabular-nums font-semibold text-[#0F172A]">
                    {ord.dispatch_risk_score}
                  </td>
                  <td className={`px-4 py-3 whitespace-nowrap ${riskTone(ord.risk_band)}`}>
                    {ord.risk_band}
                  </td>
                  <td className="px-4 py-3 text-slate-800 whitespace-nowrap">
                    {ACTION_LABEL_MAP[ord.recommended_action] ?? ord.recommended_action}
                  </td>
                  <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{ord.order_status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
