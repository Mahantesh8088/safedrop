import React, { useEffect, useState } from 'react';
import {
  Search,
  Upload,
  Download,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  FileDown,
} from 'lucide-react';
import {
  api,
  formatINR,
  formatDateShort,
  ACTION_LABEL_MAP,
  type OrderSummaryRow,
} from '../lib/api';
import { CsvImportModal } from '../components/CsvImportModal';

interface OrdersPageProps {
  refreshSignal: number;
  onInspectOrder: (orderId: string) => void;
  onDataMutated: () => void;
}

interface OrdersListResponse {
  items: OrderSummaryRow[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  available_states: string[];
}

export function OrdersPage({ refreshSignal, onInspectOrder, onDataMutated }: OrdersPageProps) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [riskBand, setRiskBand] = useState('');
  const [recommendedAction, setRecommendedAction] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [orderStatus, setOrderStatus] = useState('');
  const [sortBy, setSortBy] = useState('order_timestamp');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<OrdersListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [search]);

  const loadOrders = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<OrdersListResponse>('/orders', {
        params: {
          search: debouncedSearch || undefined,
          risk_band: riskBand || undefined,
          recommended_action: recommendedAction || undefined,
          state: stateFilter || undefined,
          order_status: orderStatus || undefined,
          sort_by: sortBy,
          sort_dir: sortDir,
          page,
          page_size: 20,
        },
      });
      setData(res.data);
    } catch {
      setError('Failed to fetch orders from SQLite database.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
  }, [
    debouncedSearch,
    riskBand,
    recommendedAction,
    stateFilter,
    orderStatus,
    sortBy,
    sortDir,
    page,
    refreshSignal,
  ]);

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
    setPage(1);
  };

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setRiskBand('');
    setRecommendedAction('');
    setStateFilter('');
    setOrderStatus('');
    setPage(1);
  };

  const hasFilters = Boolean(search || riskBand || recommendedAction || stateFilter || orderStatus);

  const riskTone = (band: string) => {
    if (band === 'High') return 'text-red-700 font-semibold';
    if (band === 'Medium') return 'text-amber-700 font-semibold';
    return 'text-emerald-700 font-semibold';
  };

  return (
    <div className="space-y-5">
      {/* Toolbar: Search, Filters & CSV Actions */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Order ID, customer, city, or pincode..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F172A] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/orders/export?sample=true"
              download="safedrop_sample_orders.csv"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileDown className="h-3.5 w-3.5" />
              Sample CSV
            </a>
            <a
              href="/api/orders/export"
              download="safedrop_orders_export.csv"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </a>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Import CSV
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-slate-100">
          <select
            value={riskBand}
            onChange={(e) => {
              setRiskBand(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by risk band"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0F172A] focus:outline-none"
          >
            <option value="">All Risk Bands</option>
            <option value="High">High Risk</option>
            <option value="Medium">Medium Risk</option>
            <option value="Low">Low Risk</option>
          </select>

          <select
            value={recommendedAction}
            onChange={(e) => {
              setRecommendedAction(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by recommended action"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0F172A] focus:outline-none"
          >
            <option value="">All Actions</option>
            <option value="ship_directly">Ship Directly</option>
            <option value="whatsapp_confirmation">WhatsApp Confirm</option>
            <option value="phone_call">Phone Call</option>
            <option value="hold_manual_review">Manual Hold</option>
          </select>

          <select
            value={stateFilter}
            onChange={(e) => {
              setStateFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by Indian state"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0F172A] focus:outline-none"
          >
            <option value="">All States</option>
            {(data?.available_states ?? []).map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            value={orderStatus}
            onChange={(e) => {
              setOrderStatus(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by order status"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0F172A] focus:outline-none"
          >
            <option value="">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Confirmed">Confirmed</option>
            <option value="Held">Held</option>
            <option value="Dispatched">Dispatched</option>
            <option value="Delivered">Delivered</option>
            <option value="RTO">RTO</option>
            <option value="Cancelled">Cancelled</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-[#0F172A]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Filters
            </button>
          )}

          <div className="ml-auto text-xs text-slate-500 font-mono tabular-nums">
            {data ? `${data.total.toLocaleString('en-IN')} matching orders` : ''}
          </div>
        </div>
      </div>

      {/* Orders Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {error ? (
          <div className="p-6 text-center text-sm text-red-700">{error}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('order_id')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      Order ID
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('order_timestamp')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      Date
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Location</th>
                  <th className="px-4 py-3 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('order_value')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A] ml-auto"
                    >
                      Value
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 font-medium">Payment</th>
                  <th className="px-4 py-3 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('dispatch_risk_score')}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A] ml-auto"
                    >
                      Risk Score
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 font-medium">Recommended Action</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && !data ? (
                  Array.from({ length: 10 }).map((_, idx) => (
                    <tr key={idx} className="animate-pulse">
                      <td colSpan={9} className="px-4 py-3">
                        <div className="h-4 rounded bg-slate-100" />
                      </td>
                    </tr>
                  ))
                ) : data && data.items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                      <div className="text-sm font-medium text-slate-700">No orders match your current filters</div>
                      <p className="text-xs mt-1">Try clearing one or more filters or importing a new CSV batch.</p>
                      {hasFilters && (
                        <button
                          type="button"
                          onClick={clearFilters}
                          className="mt-3 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
                        >
                          Clear Filters
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  data?.items.map((ord) => (
                    <tr
                      key={ord.order_id}
                      onClick={() => onInspectOrder(ord.order_id)}
                      className="cursor-pointer hover:bg-slate-50 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono font-semibold text-[#0F172A] whitespace-nowrap">
                        {ord.order_id}
                        {ord.is_synthetic === 0 && (
                          <span className="ml-1.5 font-sans text-[10px] font-semibold text-emerald-700">
                            LIVE
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                        {formatDateShort(ord.order_timestamp)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{ord.customer_name}</div>
                        <div className="text-[11px] text-slate-500">{ord.product_category}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        {ord.city}, {ord.state}
                      </td>
                      <td className="px-4 py-3 font-mono text-right font-medium text-[#0F172A] tabular-nums whitespace-nowrap">
                        {formatINR(ord.order_value)}
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{ord.payment_method}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <span className={`font-mono tabular-nums ${riskTone(ord.risk_band)}`}>
                          {ord.dispatch_risk_score}
                        </span>
                        <span className="text-slate-400"> · </span>
                        <span className={riskTone(ord.risk_band)}>{ord.risk_band}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-800 whitespace-nowrap">
                        {ACTION_LABEL_MAP[ord.recommended_action] ?? ord.recommended_action}
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{ord.order_status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {data && data.total_pages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 bg-slate-50/70 text-xs">
            <span className="text-slate-600 font-mono tabular-nums">
              Page {data.page} of {data.total_pages} ({data.total.toLocaleString('en-IN')} orders)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Previous
              </button>
              <button
                type="button"
                disabled={page >= data.total_pages}
                onClick={() => setPage((p) => Math.min(data.total_pages, p + 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      <CsvImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          loadOrders();
          onDataMutated();
        }}
      />
    </div>
  );
}
