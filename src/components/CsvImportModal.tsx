import React, { useState } from 'react';
import { X, Upload, Download, AlertTriangle, CheckCircle2, FileSpreadsheet } from 'lucide-react';
import { api, formatINR } from '../lib/api';

interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

interface DryRunResult {
  dry_run: true;
  total_rows: number;
  valid_count: number;
  rejected_count: number;
  preview_valid: {
    order_id: string;
    customer_name: string;
    order_value: number;
    city: string;
    pincode: string;
    payment_method: string;
  }[];
  rejected_rows: {
    row_number: number;
    order_id: string;
    reasons: string[];
  }[];
}

export function CsvImportModal({ open, onClose, onImported }: CsvImportModalProps) {
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [validating, setValidating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DryRunResult | null>(null);
  const [importedCount, setImportedCount] = useState<number | null>(null);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setError(null);
    setPreview(null);
    setImportedCount(null);
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      setCsvText(content);
      runDryValidation(content);
    };
    reader.readAsText(file);
  };

  const runDryValidation = async (textToCheck: string) => {
    if (!textToCheck.trim()) {
      setError('Please upload a CSV file or paste CSV rows first.');
      return;
    }
    setValidating(true);
    setError(null);
    setImportedCount(null);
    try {
      const res = await api.post<DryRunResult>('/orders/import', {
        csv_text: textToCheck,
        dry_run: true,
      });
      setPreview(res.data);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
          ?.message ?? 'Failed to validate CSV file.';
      setError(msg);
      setPreview(null);
    } finally {
      setValidating(false);
    }
  };

  const commitImport = async () => {
    if (!csvText.trim()) return;
    setImporting(true);
    setError(null);
    try {
      const res = await api.post<{ imported_count: number; rejected_count: number }>('/orders/import', {
        csv_text: csvText,
        dry_run: false,
      });
      setImportedCount(res.data.imported_count);
      onImported();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
          ?.message ?? 'CSV import failed.';
      setError(msg);
    } finally {
      setImporting(false);
    }
  };

  const loadSampleIntoBox = async () => {
    setError(null);
    setImportedCount(null);
    try {
      const res = await api.get<string>('/orders/export?sample=true', { responseType: 'text' });
      const text = typeof res.data === 'string' ? res.data : String(res.data);
      // Append a deliberately bad row so users can also see validation catching errors cleanly
      const demoCsv = `${text.trim()}\nSD-BAD-01,,abc,Fashion & Apparel,COD,10,0,0,0,Delhi,1100,0.8,true,200,Delhivery`;
      setFileName('sample_with_validation_demo.csv');
      setCsvText(demoCsv);
      await runDryValidation(demoCsv);
    } catch {
      setError('Could not load sample CSV template.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white shadow-xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-[#0F172A]" />
            <div>
              <h2 className="font-display text-base font-bold text-[#0F172A]">Import Orders via CSV</h2>
              <p className="text-xs text-slate-500">
                Validates schema, numeric ranges, pincodes, and duplicate Order IDs before ML scoring
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 border border-slate-200 px-4 py-3">
            <div className="text-xs text-slate-600">
              Required columns: <span className="font-mono text-slate-800">order_id, customer_name, order_value, product_category, payment_method, city, pincode</span>
            </div>
            <div className="flex items-center gap-2">
              <a
                href="/api/orders/export?sample=true"
                download="safedrop_sample_orders.csv"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Download Sample CSV
              </a>
              <button
                type="button"
                onClick={loadSampleIntoBox}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 whitespace-nowrap"
              >
                Load Demo CSV
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4">
            <label className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50/50 px-4 py-5 cursor-pointer hover:border-slate-400 transition-colors">
              <Upload className="h-6 w-6 text-slate-400 mb-1.5" />
              <span className="text-sm font-medium text-slate-700">
                {fileName ? `Selected: ${fileName}` : 'Choose a CSV file to upload'}
              </span>
              <span className="text-xs text-slate-500 mt-0.5">or paste CSV rows directly below</span>
              <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="hidden" />
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">CSV Data</label>
              <textarea
                rows={5}
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  setPreview(null);
                  setImportedCount(null);
                }}
                placeholder="order_id,customer_name,order_value,product_category,payment_method,city,pincode..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-800 focus:border-[#0F172A] focus:outline-none"
              />
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => runDryValidation(csvText)}
                  disabled={validating || !csvText.trim()}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 disabled:opacity-50"
                >
                  {validating ? 'Validating...' : 'Validate & Preview'}
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {importedCount !== null && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                Successfully imported and ML-scored <strong>{importedCount}</strong> valid order(s) into SQLite.
              </span>
            </div>
          )}

          {preview && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="text-slate-600">
                  Total rows: <strong className="font-mono text-[#0F172A]">{preview.total_rows}</strong>
                </span>
                <span className="text-slate-300">·</span>
                <span className="text-emerald-700">
                  Valid ready to import: <strong className="font-mono">{preview.valid_count}</strong>
                </span>
                <span className="text-slate-300">·</span>
                <span className="text-red-700">
                  Rejected: <strong className="font-mono">{preview.rejected_count}</strong>
                </span>
              </div>

              {preview.preview_valid.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 mb-2">Valid Rows Preview</h3>
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2 font-medium">Order ID</th>
                          <th className="px-3 py-2 font-medium">Customer</th>
                          <th className="px-3 py-2 font-medium">City / Pin</th>
                          <th className="px-3 py-2 font-medium">Payment</th>
                          <th className="px-3 py-2 font-medium text-right">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {preview.preview_valid.map((r) => (
                          <tr key={r.order_id}>
                            <td className="px-3 py-2 font-mono font-medium text-[#0F172A]">{r.order_id}</td>
                            <td className="px-3 py-2 text-slate-700">{r.customer_name}</td>
                            <td className="px-3 py-2 text-slate-600">
                              {r.city} · <span className="font-mono">{r.pincode}</span>
                            </td>
                            <td className="px-3 py-2 text-slate-700">{r.payment_method}</td>
                            <td className="px-3 py-2 font-mono text-right tabular-nums">{formatINR(r.order_value)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {preview.rejected_rows.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-red-700 mb-2">Rejected Rows & Reasons</h3>
                  <div className="rounded-lg border border-red-200 bg-red-50/50 divide-y divide-red-100">
                    {preview.rejected_rows.map((rej) => (
                      <div key={`${rej.row_number}-${rej.order_id}`} className="px-3 py-2 text-xs">
                        <span className="font-mono font-semibold text-red-900">
                          Row {rej.row_number} ({rej.order_id}):
                        </span>{' '}
                        <span className="text-red-700">{rej.reasons.join('; ')}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4 bg-slate-50/70">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          <button
            type="button"
            onClick={commitImport}
            disabled={importing || !preview || preview.valid_count === 0}
            className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            {importing
              ? 'Importing & Scoring...'
              : `Import ${preview?.valid_count ?? 0} Valid Order(s)`}
          </button>
        </div>
      </div>
    </div>
  );
}
