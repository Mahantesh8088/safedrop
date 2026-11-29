import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
} from 'recharts';
import { RefreshCw, ShieldAlert, AlertCircle, CheckCircle2 } from 'lucide-react';
import { api, formatPct } from '../lib/api';

interface MetricsSummary {
  roc_auc: number;
  pr_auc: number;
  brier_score: number;
  brier_score_raw: number;
  precision: number;
  recall: number;
  f1_score: number;
  accuracy: number;
  threshold: number;
}

interface ModelMetricsResponse {
  trained_at: string;
  random_seed: number;
  honesty_disclosure: string;
  dataset_summary: {
    total_orders: number;
    train_size: number;
    val_size: number;
    test_size: number;
    train_period: string;
    val_period: string;
    test_period: string;
    overall_rto_rate: number;
    cod_rto_rate: number;
    prepaid_rto_rate: number;
    note: string;
  };
  checkout: {
    selected_model: string;
    logistic_regression: MetricsSummary;
    gbdt_main: MetricsSummary;
    features_used: string[];
  };
  dispatch: {
    selected_model: string;
    logistic_regression: MetricsSummary;
    gbdt_main: MetricsSummary;
    features_used: string[];
  };
}

interface FeatureImportanceItem {
  feature: string;
  label: string;
  gbdt_importance: number;
  logistic_importance: number;
}

interface CalibrationBin {
  bin_index: number;
  bin_label: string;
  mean_predicted: number;
  observed_rate: number;
  count: number;
}

export function ModelIntelligencePage() {
  const [stage, setStage] = useState<'dispatch' | 'checkout'>('dispatch');
  const [metrics, setMetrics] = useState<ModelMetricsResponse | null>(null);
  const [importance, setImportance] = useState<{
    checkout: FeatureImportanceItem[];
    dispatch: FeatureImportanceItem[];
  } | null>(null);
  const [calibration, setCalibration] = useState<{
    checkout: CalibrationBin[];
    dispatch: CalibrationBin[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [retraining, setRetraining] = useState(false);
  const [retrainSuccess, setRetrainSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [mRes, fiRes, calRes] = await Promise.all([
        api.get<ModelMetricsResponse>('/model/metrics'),
        api.get('/model/feature-importance'),
        api.get('/model/calibration'),
      ]);
      setMetrics(mRes.data);
      setImportance(fiRes.data);
      setCalibration(calRes.data);
    } catch {
      setError('Failed to fetch model evaluation metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleRetrain = async () => {
    setRetraining(true);
    setRetrainSuccess(null);
    try {
      const res = await api.post('/model/retrain');
      await loadAll();
      setRetrainSuccess(
        `Retrained on seed ${metrics?.random_seed ?? 42} — Checkout ROC-AUC ${res.data.checkout_roc_auc}, Dispatch ROC-AUC ${res.data.dispatch_roc_auc}.`
      );
    } catch {
      setError('Model retraining failed.');
    } finally {
      setRetraining(false);
    }
  };

  if (loading && !metrics) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-20 rounded-xl bg-white border border-slate-200" />
        <div className="h-64 rounded-xl bg-white border border-slate-200" />
      </div>
    );
  }

  if (error || !metrics || !importance || !calibration) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-6 text-sm text-red-700 flex items-center gap-2">
        <AlertCircle className="h-5 w-5" />
        <span>{error ?? 'Model metrics unavailable.'}</span>
      </div>
    );
  }

  const activeStage = stage === 'dispatch' ? metrics.dispatch : metrics.checkout;
  const activeImportance = (stage === 'dispatch' ? importance.dispatch : importance.checkout).slice(0, 10);
  const activeCalibration = (stage === 'dispatch' ? calibration.dispatch : calibration.checkout).map(
    (b) => ({
      ...b,
      predicted_pct: Number((b.mean_predicted * 100).toFixed(1)),
      observed_pct: Number((b.observed_rate * 100).toFixed(1)),
      ideal_pct: Number((b.mean_predicted * 100).toFixed(1)),
    })
  );

  const metricRows = [
    {
      name: 'ROC-AUC',
      lr: activeStage.logistic_regression.roc_auc.toFixed(4),
      gbdt: activeStage.gbdt_main.roc_auc.toFixed(4),
      desc: 'Ranking discrimination across thresholds (higher is better)',
    },
    {
      name: 'PR-AUC',
      lr: activeStage.logistic_regression.pr_auc.toFixed(4),
      gbdt: activeStage.gbdt_main.pr_auc.toFixed(4),
      desc: 'Precision-Recall area under curve for imbalanced RTO detection',
    },
    {
      name: 'Brier Score (Calibrated)',
      lr: activeStage.logistic_regression.brier_score.toFixed(4),
      gbdt: activeStage.gbdt_main.brier_score.toFixed(4),
      desc: `Mean squared probability error (raw uncalibrated GBDT: ${activeStage.gbdt_main.brier_score_raw.toFixed(4)}; lower is better)`,
    },
    {
      name: 'Precision',
      lr: formatPct(activeStage.logistic_regression.precision),
      gbdt: formatPct(activeStage.gbdt_main.precision),
      desc: `Share of flagged high-risk orders that were actual RTOs at ${activeStage.gbdt_main.threshold} cutoff`,
    },
    {
      name: 'Recall',
      lr: formatPct(activeStage.logistic_regression.recall),
      gbdt: formatPct(activeStage.gbdt_main.recall),
      desc: 'Share of actual RTOs captured before shipping',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Mandatory Honesty Disclosure Panel */}
      <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-5">
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="font-display text-sm font-bold text-amber-950">
              Synthetic Data & Evaluation Disclosure
            </h2>
            <p className="text-xs text-amber-900 leading-relaxed">
              {metrics.honesty_disclosure}
            </p>
            <p className="text-[11px] text-amber-800/90 leading-relaxed">
              {metrics.dataset_summary.note}
            </p>
          </div>
        </div>
      </section>

      {/* Stage Switcher + Retrain Action */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => setStage('dispatch')}
            className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              stage === 'dispatch'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-slate-600 hover:text-[#0F172A]'
            }`}
          >
            Stage 2 · Dispatch Model ({metrics.dispatch.features_used.length} features)
          </button>
          <button
            type="button"
            onClick={() => setStage('checkout')}
            className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              stage === 'checkout'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-slate-600 hover:text-[#0F172A]'
            }`}
          >
            Stage 1 · Checkout Model ({metrics.checkout.features_used.length} pre-order features)
          </button>
        </div>

        <button
          type="button"
          disabled={retraining}
          onClick={handleRetrain}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${retraining ? 'animate-spin' : ''}`} />
          {retraining ? 'Retraining Models...' : 'Re-run Training & Evaluation'}
        </button>
      </div>

      {retrainSuccess && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{retrainSuccess}</span>
        </div>
      )}

      {/* Chronological Split Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <div className="text-xs text-slate-500">Training Dataset (70%)</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] tabular-nums">
            {metrics.dataset_summary.train_size.toLocaleString('en-IN')} orders
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            {metrics.dataset_summary.train_period}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <div className="text-xs text-slate-500">Calibration / Val Split (15%)</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] tabular-nums">
            {metrics.dataset_summary.val_size.toLocaleString('en-IN')} orders
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            {metrics.dataset_summary.val_period}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <div className="text-xs text-slate-500">Held-Out Test Split (15%)</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] tabular-nums">
            {metrics.dataset_summary.test_size.toLocaleString('en-IN')} orders
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            {metrics.dataset_summary.test_period}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <div className="text-xs text-slate-500">Synthetic Class Balance</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] tabular-nums">
            {formatPct(metrics.dataset_summary.cod_rto_rate)} COD RTO
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500">
            Overall: {formatPct(metrics.dataset_summary.overall_rto_rate)} · Prepaid:{' '}
            {formatPct(metrics.dataset_summary.prepaid_rto_rate)}
          </div>
        </div>
      </section>

      {/* Model Benchmark Table: Logistic Regression vs Calibrated GBDT */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="font-display text-sm font-bold text-[#0F172A]">
            Held-Out Test Set Evaluation — {stage === 'dispatch' ? 'Dispatch Stage' : 'Checkout Stage'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Synthetic-data out-of-sample metrics · Active model: {activeStage.selected_model}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3 font-medium">Evaluation Metric</th>
                <th className="px-5 py-3 font-medium text-right">Logistic Regression (Baseline)</th>
                <th className="px-5 py-3 font-medium text-right">Calibrated GBDT (Main Model)</th>
                <th className="px-5 py-3 font-medium">Interpretation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {metricRows.map((row) => (
                <tr key={row.name}>
                  <td className="px-5 py-3 font-semibold text-[#0F172A] whitespace-nowrap">{row.name}</td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-700">{row.lr}</td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums font-bold text-emerald-700">
                    {row.gbdt}
                  </td>
                  <td className="px-5 py-3 text-slate-500">{row.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Calibration Curve & Feature Importance Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="font-display text-sm font-bold text-[#0F172A]">
            Probability Calibration Curve (Held-Out Test)
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Platt-calibrated predicted RTO probability vs observed test-set RTO rate (closer to diagonal = better calibration)
          </p>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={activeCalibration} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="predicted_pct"
                  type="number"
                  domain={[0, 100]}
                  unit="%"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                />
                <YAxis
                  domain={[0, 100]}
                  unit="%"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                />
                <Tooltip
                  formatter={(v) => `${Number(v ?? 0)}%`}
                  labelFormatter={(v) => `Mean Predicted: ${Number(v ?? 0)}%`}
                  contentStyle={{ borderRadius: 8, fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <ReferenceLine
                  segment={[
                    { x: 0, y: 0 },
                    { x: 100, y: 100 },
                  ]}
                  stroke="#94A3B8"
                  strokeDasharray="4 4"
                />
                <Line
                  type="monotone"
                  dataKey="observed_pct"
                  name="Observed RTO Rate (%)"
                  stroke="#1E3A8A"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#1E3A8A' }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="font-display text-sm font-bold text-[#0F172A]">
            Top Feature Importance ({stage === 'dispatch' ? 'Dispatch' : 'Checkout'})
          </h3>
          <p className="text-xs text-slate-500 mb-4">
            Relative GBDT split-gain contribution (%) vs Logistic Regression weight share (%)
          </p>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={activeImportance}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" unit="%" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={145}
                  tick={{ fontSize: 11, fill: '#334155' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip formatter={(v) => `${Number(v ?? 0)}%`} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="gbdt_importance" name="GBDT Gain %" fill="#0F172A" radius={[0, 4, 4, 0]} />
                <Bar dataKey="logistic_importance" name="Logistic Weight %" fill="#94A3B8" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
    </div>
  );
}
