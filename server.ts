import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  bootstrapBackend,
  getDb,
  getLoadedModel,
  getSellerSettings,
  resetSellerSettings,
  setLoadedModel,
  updateSellerSettings,
  VALID_ORDER_STATUSES,
} from './server/db.ts';
import {
  getDefaultModelPath,
  getRiskBand,
  predictCheckoutRisk,
  predictDispatchRisk,
  saveModelArtifact,
  trainAllModels,
} from './server/mlEngine.ts';
import {
  applyConfirmationRiskUpdate,
  computeRtoFinancialLoss,
  evaluateDispatchActions,
  runSavingsSimulation,
  simulateProofPayCheckout,
  type BaseOrderForSimulation,
} from './server/decisionEngine.ts';
import {
  COURIER_SERVICES,
  generateSyntheticDataset,
  getCityInfo,
  INDIAN_CITIES,
  PRODUCT_CATEGORIES,
  SYNTHETIC_ORDER_COUNT,
  SYNTHETIC_SEED,
} from './server/syntheticData.ts';
import type {
  ConfirmationResponse,
  OrderStatus,
} from './server/types.ts';
import {
  GeminiServiceError,
  getActiveGeminiModel,
  isGeminiConfigured,
  type GeminiClientAdapter,
} from './server/geminiClient.ts';
import {
  DEFAULT_AUTHENTICATED_SELLER_ID,
  DEFAULT_SELLER_PROFILE,
} from './server/assistantTools.ts';
import {
  getConversationMessages,
  listSellerConversations,
  resolvePendingAction,
  runAssistantChatTurn,
} from './server/assistantService.ts';
import {
  getWhatsAppPublicStatus,
  normalizeWhatsAppPhone,
  parseWhatsAppWebhookEvents,
  resolveSafeRecipientPhone,
  sendWhatsAppMessage,
  verifyMetaWebhookSignature,
  verifyTwilioWebhookSignature,
} from './server/whatsappClient.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Validation schemas (Pydantic-equivalent strict Zod schemas)
const CheckoutPredictSchema = z.object({
  customer_tenure_days: z.number().min(0).max(5000),
  prev_cod_orders: z.number().int().min(0).max(500),
  prev_successful_deliveries: z.number().int().min(0).max(500),
  prev_rto_count: z.number().int().min(0).max(500),
  city: z.string().min(1).max(80),
  pincode: z.string().regex(/^\d{6}$/, 'Pincode must be a 6-digit Indian postal code'),
  order_value: z.number().min(50).max(500000),
  product_category: z.string().min(1).max(80),
  order_hour: z.number().int().min(0).max(23),
  payment_method: z.enum(['COD', 'Prepaid', 'Token_COD']).default('COD'),
});

const DispatchPredictSchema = CheckoutPredictSchema.extend({
  address_completeness: z.number().min(0).max(1),
  phone_verified: z.boolean(),
  delivery_distance_km: z.number().min(1).max(4000),
  courier_service: z.string().min(1).max(60),
  confirmation_response: z.enum(['none', 'confirmed', 'declined', 'no_response']).default('none'),
});

const CheckoutSimulateSchema = CheckoutPredictSchema.extend({
  max_discount: z.number().min(0).max(2000).optional(),
  prepaid_conversion_response: z.number().min(0.05).max(0.95).optional(),
  product_margin: z.number().min(0.05).max(0.85).optional(),
  target_conversion_rate: z.number().min(0.5).max(0.99).optional(),
});

const PlaceOrderSchema = CheckoutPredictSchema.extend({
  customer_name: z.string().min(2).max(100),
  customer_phone: z.string().min(8).max(20),
  customer_id: z.string().max(40).optional(),
  address_completeness: z.number().min(0).max(1).default(0.75),
  phone_verified: z.boolean().default(true),
  delivery_distance_km: z.number().min(1).max(4000).optional(),
  courier_service: z.string().min(1).max(60).default('Delhivery'),
  selected_payment_option: z
    .enum(['cod_normal', 'prepaid_discount', 'token_advance', 'prepaid_only'])
    .default('cod_normal'),
  discount_applied: z.number().min(0).max(5000).default(0),
  token_paid: z.number().min(0).max(5000).default(0),
});

const SettingsUpdateSchema = z.object({
  forward_shipping_cost: z.number().min(10).max(1000).optional(),
  return_shipping_cost: z.number().min(10).max(1000).optional(),
  handling_cost: z.number().min(0).max(500).optional(),
  average_product_margin: z.number().min(0.05).max(0.85).optional(),
  whatsapp_cost: z.number().min(0).max(100).optional(),
  phone_call_cost: z.number().min(0).max(300).optional(),
  manual_review_cost: z.number().min(0).max(500).optional(),
  max_prepaid_discount: z.number().min(0).max(2000).optional(),
  low_risk_threshold: z.number().min(0.05).max(0.6).optional(),
  high_risk_threshold: z.number().min(0.3).max(0.95).optional(),
  whatsapp_effectiveness: z.number().min(0.05).max(0.95).optional(),
  call_effectiveness: z.number().min(0.05).max(0.95).optional(),
  customer_response_prob: z.number().min(0.1).max(0.99).optional(),
  prepaid_conversion_response: z.number().min(0.05).max(0.95).optional(),
  target_conversion_rate: z.number().min(0.5).max(0.99).optional(),
});

const SimulatorRunSchema = z.object({
  risk_threshold: z.number().min(0.15).max(0.9).default(0.55),
  forward_shipping_cost: z.number().min(10).max(1000).default(70),
  return_shipping_cost: z.number().min(10).max(1000).default(60),
  handling_cost: z.number().min(0).max(500).default(35),
  average_product_margin: z.number().min(0.05).max(0.85).default(0.35),
  whatsapp_cost: z.number().min(0).max(100).default(2.5),
  phone_call_cost: z.number().min(0).max(300).default(18),
  manual_review_cost: z.number().min(0).max(500).default(40),
  prepaid_discount: z.number().min(0).max(1000).default(100),
  confirmation_effectiveness: z.number().min(0.05).max(0.95).default(0.6),
  customer_response_prob: z.number().min(0.1).max(0.99).default(0.72),
});

const SimulateConfirmationSchema = z.object({
  channel: z.enum(['whatsapp_confirmation', 'phone_call']),
  response: z.enum(['confirmed', 'declined', 'no_response']),
});

const SendPrepaidConfirmSchema = z.object({
  selected_payment_option: z
    .enum(['cod_normal', 'prepaid_discount', 'token_advance', 'prepaid_only'])
    .optional(),
  discount_applied: z.number().min(0).max(5000).optional(),
  token_paid: z.number().min(0).max(5000).optional(),
  custom_message: z.string().trim().max(600).optional(),
  override_phone: z.string().trim().max(24).optional(),
});

const SendWhatsAppOutreachSchema = z.object({
  mode: z.enum(['confirmation', 'prepaid_request']).default('confirmation'),
  custom_message: z.string().trim().max(1000).optional(),
  override_phone: z.string().trim().max(24).optional(),
  selected_payment_option: z
    .enum(['cod_normal', 'prepaid_discount', 'token_advance', 'prepaid_only'])
    .optional(),
  discount_applied: z.number().min(0).max(5000).optional(),
  token_paid: z.number().min(0).max(5000).optional(),
});

const StatusUpdateSchema = z.object({
  order_status: z.enum(['Pending', 'Confirmed', 'Held', 'Dispatched', 'Delivered', 'RTO', 'Cancelled']),
});

const CsvImportSchema = z.object({
  csv_text: z.string().min(1).max(2_000_000),
  dry_run: z.boolean().default(false),
});

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

const AssistantChatSchema = z.object({
  message: z.string().trim().min(1, 'Please enter a message.').max(2000, 'Message is too long (max 2,000 characters).'),
  conversation_id: z.string().trim().max(64).optional(),
  seller_id: z.string().trim().max(64).optional(),
});

const AssistantConfirmActionSchema = z.object({
  action_id: z.string().trim().min(4).max(64),
  confirmed: z.boolean(),
});

export interface CreateAppOptions {
  geminiAdapter?: GeminiClientAdapter;
  assistantRateLimitPerMin?: number;
  whatsappFetchImpl?: typeof fetch;
}

export function createApp(options?: CreateAppOptions) {
  bootstrapBackend();

  const app = express();
  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: false }));

  // Simple sliding-window rate limiter for SafeDrop AI chat endpoint
  const rateLimitWindowMs = 60_000;
  const maxChatRequestsPerWindow = options?.assistantRateLimitPerMin ?? 25;
  const chatRateBuckets = new Map<string, number[]>();

  const checkAssistantRateLimit = (bucketKey: string): boolean => {
    const now = Date.now();
    const recent = (chatRateBuckets.get(bucketKey) ?? []).filter(
      (ts) => now - ts < rateLimitWindowMs
    );
    if (recent.length >= maxChatRequestsPerWindow) {
      chatRateBuckets.set(bucketKey, recent);
      return false;
    }
    recent.push(now);
    chatRateBuckets.set(bucketKey, recent);
    return true;
  };

  /**
   * Resolves the server-authenticated seller ID for the active dashboard session.
   * Never lets untrusted request parameters switch to another seller's records.
   */
  const resolveAuthenticatedSellerId = (req: express.Request): string => {
    // In this single-workspace dashboard build, the authenticated session belongs to Kora Studio D2C.
    // A test/internal header `x-test-auth-seller` is only honored during automated tests if explicitly allowed;
    // otherwise always bound to DEFAULT_AUTHENTICATED_SELLER_ID.
    const claimedHeader = req.header('x-seller-id')?.trim();
    if (claimedHeader && claimedHeader !== DEFAULT_AUTHENTICATED_SELLER_ID) {
      throw new Error('SELLER_AUTH_MISMATCH');
    }
    return DEFAULT_AUTHENTICATED_SELLER_ID;
  };

  // Helper for consistent structured errors
  const sendError = (
    res: express.Response,
    status: number,
    code: string,
    message: string,
    details?: unknown
  ) => {
    res.status(status).json({ error: { code, message, details } });
  };

  // Reference metadata for dropdowns
  app.get('/api/meta/options', (_req, res) => {
    res.json({
      cities: INDIAN_CITIES.map((c) => ({
        city: c.city,
        state: c.state,
        tier: c.tier,
        pincodes: c.pincodes,
        base_distance_km: c.base_distance_km,
      })),
      categories: PRODUCT_CATEGORIES.map((c) => c.name),
      couriers: COURIER_SERVICES.map((c) => c.name),
      statuses: VALID_ORDER_STATUSES,
    });
  });

  // -------------------------------------------------------------------------
  // 1. DASHBOARD ENDPOINTS
  // -------------------------------------------------------------------------
  app.get('/api/dashboard/summary', (_req, res) => {
    try {
      const db = getDb();
      const settings = getSellerSettings(db);

      const totals = db
        .prepare(
          `SELECT
            COUNT(*) as total_orders,
            SUM(CASE WHEN payment_method != 'Prepaid' THEN 1 ELSE 0 END) as cod_orders,
            SUM(CASE WHEN risk_band = 'High' THEN 1 ELSE 0 END) as high_risk_orders,
            SUM(CASE WHEN actual_outcome = 'RTO' OR order_status = 'RTO' THEN 1 ELSE 0 END) as failed_orders,
            SUM(CASE WHEN actual_outcome IN ('Delivered', 'RTO') THEN 1 ELSE 0 END) as completed_orders,
            AVG(dispatch_risk) as avg_predicted_rto,
            AVG(CASE WHEN payment_method != 'Prepaid' THEN dispatch_risk ELSE NULL END) as avg_cod_predicted_rto,
            SUM(CASE WHEN actual_outcome = 'RTO' THEN order_value ELSE 0 END) as rto_gmv,
            MIN(order_timestamp) as min_date,
            MAX(order_timestamp) as max_date
           FROM orders`
        )
        .get() as Record<string, number | string | null>;

      const totalOrders = Number(totals.total_orders ?? 0);
      const codOrders = Number(totals.cod_orders ?? 0);
      const highRiskOrders = Number(totals.high_risk_orders ?? 0);
      const failedOrders = Number(totals.failed_orders ?? 0);
      const completedOrders = Number(totals.completed_orders ?? 1);

      // Compute exact estimated RTO cost & estimated net savings across stored orders using current settings
      const allOrders = db
        .prepare(
          `SELECT order_value, payment_method, dispatch_risk, actual_outcome, financial_calculations_json
           FROM orders`
        )
        .all() as {
        order_value: number;
        payment_method: string;
        dispatch_risk: number;
        actual_outcome: string;
        financial_calculations_json: string;
      }[];

      let estimatedRtoCost = 0;
      let estimatedNetSavings = 0;

      for (const row of allOrders) {
        const rtoLoss = computeRtoFinancialLoss(row.order_value, settings);
        if (row.actual_outcome === 'RTO') {
          estimatedRtoCost += rtoLoss;
        } else if (row.actual_outcome === 'Pending' && row.payment_method !== 'Prepaid') {
          estimatedRtoCost += row.dispatch_risk * rtoLoss;
        }
        if (row.payment_method !== 'Prepaid') {
          const evalRes = evaluateDispatchActions(
            row.order_value,
            row.dispatch_risk,
            settings,
            row.payment_method as 'COD' | 'Prepaid' | 'Token_COD'
          );
          estimatedNetSavings += evalRes.expected_savings;
        }
      }

      // Recent notifications: top 5 pending high-risk orders needing seller action
      const pendingAlerts = db
        .prepare(
          `SELECT order_id, customer_name, city, order_value, dispatch_risk_score, recommended_action, order_timestamp
           FROM orders
           WHERE order_status IN ('Pending', 'Held') AND risk_band = 'High'
           ORDER BY order_timestamp DESC
           LIMIT 5`
        )
        .all();

      res.json({
        total_orders: totalOrders,
        cod_orders: codOrders,
        cod_share: totalOrders > 0 ? Number((codOrders / totalOrders).toFixed(4)) : 0,
        predicted_rto_rate: Number(Number(totals.avg_predicted_rto ?? 0).toFixed(4)),
        cod_predicted_rto_rate: Number(Number(totals.avg_cod_predicted_rto ?? 0).toFixed(4)),
        actual_rto_rate: Number((failedOrders / Math.max(1, completedOrders)).toFixed(4)),
        high_risk_orders: highRiskOrders,
        failed_orders: failedOrders,
        estimated_rto_cost: Math.round(estimatedRtoCost),
        estimated_net_savings: Math.round(estimatedNetSavings),
        date_range: {
          from: String(totals.min_date ?? '').slice(0, 10),
          to: String(totals.max_date ?? '').slice(0, 10),
        },
        pending_alerts: pendingAlerts,
      });
    } catch (err) {
      sendError(res, 500, 'DASHBOARD_SUMMARY_ERROR', (err as Error).message);
    }
  });

  app.get('/api/dashboard/charts', (_req, res) => {
    try {
      const db = getDb();
      const settings = getSellerSettings(db);

      // 1. Orders over time (grouped by week for crisp readability across 120 days)
      const weeklyRows = db
        .prepare(
          `SELECT
            strftime('%Y-W%W', order_timestamp) as week_key,
            MIN(substr(order_timestamp, 1, 10)) as period_label,
            COUNT(*) as total_orders,
            SUM(CASE WHEN payment_method != 'Prepaid' THEN 1 ELSE 0 END) as cod_orders,
            SUM(CASE WHEN actual_outcome = 'RTO' THEN 1 ELSE 0 END) as actual_rto_count,
            SUM(CASE WHEN actual_outcome IN ('Delivered', 'RTO') THEN 1 ELSE 0 END) as completed_count,
            AVG(dispatch_risk) as avg_predicted_rto
           FROM orders
           GROUP BY week_key
           ORDER BY week_key ASC`
        )
        .all() as {
        week_key: string;
        period_label: string;
        total_orders: number;
        cod_orders: number;
        actual_rto_count: number;
        completed_count: number;
        avg_predicted_rto: number;
      }[];

      const ordersOverTime = weeklyRows.map((w) => ({
        period: w.period_label.slice(5), // MM-DD
        full_date: w.period_label,
        total_orders: w.total_orders,
        cod_orders: w.cod_orders,
        predicted_rto_pct: Number((w.avg_predicted_rto * 100).toFixed(1)),
        actual_rto_pct:
          w.completed_count > 0
            ? Number(((w.actual_rto_count / w.completed_count) * 100).toFixed(1))
            : Number((w.avg_predicted_rto * 100).toFixed(1)),
      }));

      // 2. RTO rate by risk band
      const bandRows = db
        .prepare(
          `SELECT
            risk_band,
            COUNT(*) as total_orders,
            AVG(dispatch_risk) as avg_predicted_rto,
            SUM(CASE WHEN actual_outcome = 'RTO' THEN 1 ELSE 0 END) as actual_rto_count,
            SUM(CASE WHEN actual_outcome IN ('Delivered', 'RTO') THEN 1 ELSE 0 END) as completed_count
           FROM orders
           GROUP BY risk_band`
        )
        .all() as {
        risk_band: string;
        total_orders: number;
        avg_predicted_rto: number;
        actual_rto_count: number;
        completed_count: number;
      }[];

      const bandOrder = ['Low', 'Medium', 'High'];
      const rtoByRiskBand = bandOrder.map((band) => {
        const found = bandRows.find((b) => b.risk_band === band);
        return {
          risk_band: band,
          orders: found?.total_orders ?? 0,
          predicted_rto_pct: found ? Number((found.avg_predicted_rto * 100).toFixed(1)) : 0,
          actual_rto_pct:
            found && found.completed_count > 0
              ? Number(((found.actual_rto_count / found.completed_count) * 100).toFixed(1))
              : 0,
        };
      });

      // 3. Orders by recommended action & estimated savings per action
      const actionMap: Record<
        string,
        { action: string; label: string; count: number; estimated_savings: number }
      > = {
        ship_directly: { action: 'ship_directly', label: 'Ship Directly', count: 0, estimated_savings: 0 },
        whatsapp_confirmation: {
          action: 'whatsapp_confirmation',
          label: 'WhatsApp Confirm',
          count: 0,
          estimated_savings: 0,
        },
        phone_call: { action: 'phone_call', label: 'Phone Call', count: 0, estimated_savings: 0 },
        hold_manual_review: {
          action: 'hold_manual_review',
          label: 'Manual Hold',
          count: 0,
          estimated_savings: 0,
        },
      };

      const ordersForSavings = db
        .prepare(
          `SELECT strftime('%Y-W%W', order_timestamp) as week_key,
                  substr(order_timestamp, 1, 10) as order_date,
                  order_value, payment_method, dispatch_risk
           FROM orders
           ORDER BY order_timestamp ASC`
        )
        .all() as {
        week_key: string;
        order_date: string;
        order_value: number;
        payment_method: string;
        dispatch_risk: number;
      }[];

      const weeklySavingsMap: Record<
        string,
        { period: string; baseline_rto_loss: number; estimated_savings: number }
      > = {};

      for (const o of ordersForSavings) {
        const evalRes = evaluateDispatchActions(
          o.order_value,
          o.dispatch_risk,
          settings,
          o.payment_method as 'COD' | 'Prepaid' | 'Token_COD'
        );
        const bucket = actionMap[evalRes.recommended_action];
        if (bucket) {
          bucket.count += 1;
          bucket.estimated_savings += evalRes.expected_savings;
        }
        if (!weeklySavingsMap[o.week_key]) {
          weeklySavingsMap[o.week_key] = {
            period: o.order_date.slice(5),
            baseline_rto_loss: 0,
            estimated_savings: 0,
          };
        }
        if (o.payment_method !== 'Prepaid') {
          weeklySavingsMap[o.week_key].baseline_rto_loss +=
            o.dispatch_risk * evalRes.rto_financial_loss_if_occurs;
          weeklySavingsMap[o.week_key].estimated_savings += evalRes.expected_savings;
        }
      }

      const ordersByAction = Object.values(actionMap).map((a) => ({
        ...a,
        estimated_savings: Math.round(a.estimated_savings),
      }));

      let cumulativeSavings = 0;
      const estimatedSavingsSeries = Object.entries(weeklySavingsMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, val]) => {
          cumulativeSavings += val.estimated_savings;
          return {
            period: val.period,
            weekly_savings: Math.round(val.estimated_savings),
            cumulative_savings: Math.round(cumulativeSavings),
            baseline_exposure: Math.round(val.baseline_rto_loss),
          };
        });

      res.json({
        orders_over_time: ordersOverTime,
        rto_by_risk_band: rtoByRiskBand,
        orders_by_action: ordersByAction,
        predicted_vs_actual: ordersOverTime,
        estimated_savings: estimatedSavingsSeries,
      });
    } catch (err) {
      sendError(res, 500, 'DASHBOARD_CHARTS_ERROR', (err as Error).message);
    }
  });

  // -------------------------------------------------------------------------
  // 2. ORDERS MANAGEMENT & CSV IMPORT/EXPORT
  // -------------------------------------------------------------------------
  app.get('/api/orders/export', (req, res) => {
    try {
      const sample = req.query.sample === 'true';
      const headers = [
        'order_id',
        'customer_name',
        'customer_phone',
        'order_value',
        'product_category',
        'payment_method',
        'customer_tenure_days',
        'prev_cod_orders',
        'prev_successful_deliveries',
        'prev_rto_count',
        'city',
        'pincode',
        'address_completeness',
        'phone_verified',
        'delivery_distance_km',
        'courier_service',
      ];

      if (sample) {
        const sampleRows = [
          [
            'SD-IMP-1001',
            'Ananya Kulkarni',
            '+91 98201 44510',
            '1899',
            'Beauty & Personal Care',
            'COD',
            '420',
            '7',
            '7',
            '0',
            'Pune',
            '411038',
            '0.95',
            'true',
            '145',
            'BlueDart',
          ],
          [
            'SD-IMP-1002',
            'Deepak Tiwari',
            '+91 97122 88912',
            '4599',
            'Electronics & Accessories',
            'COD',
            '4',
            '0',
            '0',
            '0',
            'Patna',
            '800014',
            '0.35',
            'false',
            '870',
            'Ecom Express',
          ],
          [
            'SD-IMP-1003',
            'Meera Nair',
            '+91 94471 11234',
            '2499',
            'Fashion & Apparel',
            'COD',
            '85',
            '2',
            '1',
            '1',
            'Jaipur',
            '302015',
            '0.62',
            'true',
            '490',
            'Delhivery',
          ],
        ];
        const csv = [headers.join(','), ...sampleRows.map((r) => r.map(csvEscape).join(','))].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="safedrop_sample_orders.csv"');
        return res.send(csv);
      }

      const db = getDb();
      const limit = Math.min(5000, Math.max(1, Number(req.query.limit ?? 1000)));
      const rows = db
        .prepare(
          `SELECT order_id, customer_id, customer_name, customer_phone, order_timestamp,
                  order_value, product_category, payment_method, city, state, pincode,
                  address_completeness, phone_verified, delivery_distance_km, courier_service,
                  checkout_risk, dispatch_risk, dispatch_risk_score, risk_band,
                  recommended_action, actual_action, order_status, actual_outcome
           FROM orders
           ORDER BY order_timestamp DESC
           LIMIT ?`
        )
        .all(limit) as Record<string, unknown>[];

      const exportHeaders = [
        'order_id',
        'customer_id',
        'customer_name',
        'customer_phone',
        'order_timestamp',
        'order_value',
        'product_category',
        'payment_method',
        'city',
        'state',
        'pincode',
        'address_completeness',
        'phone_verified',
        'delivery_distance_km',
        'courier_service',
        'checkout_risk',
        'dispatch_risk',
        'dispatch_risk_score',
        'risk_band',
        'recommended_action',
        'actual_action',
        'order_status',
        'actual_outcome',
      ];
      const csvLines = [
        exportHeaders.join(','),
        ...rows.map((r) => exportHeaders.map((h) => csvEscape(r[h])).join(',')),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="safedrop_orders_export.csv"');
      return res.send(csvLines.join('\n'));
    } catch (err) {
      return sendError(res, 500, 'EXPORT_ERROR', (err as Error).message);
    }
  });

  app.post('/api/orders/import', (req, res) => {
    try {
      const parsed = CsvImportSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'INVALID_IMPORT_REQUEST', 'Invalid CSV payload.', parsed.error.flatten());
      }

      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);

      const lines = parsed.data.csv_text
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

      if (lines.length < 2) {
        return sendError(res, 400, 'EMPTY_CSV', 'CSV must include a header row and at least one order row.');
      }

      const headerCols = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
      const requiredCols = [
        'order_id',
        'customer_name',
        'order_value',
        'product_category',
        'payment_method',
        'city',
        'pincode',
      ];
      const missingCols = requiredCols.filter((c) => !headerCols.includes(c));
      if (missingCols.length > 0) {
        return sendError(
          res,
          400,
          'MISSING_CSV_COLUMNS',
          `Missing required CSV columns: ${missingCols.join(', ')}`,
          { missing_columns: missingCols, found_columns: headerCols }
        );
      }

      const existingIds = new Set<string>(
        (db.prepare('SELECT order_id FROM orders').all() as { order_id: string }[]).map(
          (r) => r.order_id
        )
      );
      const batchSeenIds = new Set<string>();

      const validRows: Record<string, unknown>[] = [];
      const rejectedRows: { row_number: number; order_id: string; reasons: string[] }[] = [];

      for (let i = 1; i < lines.length; i++) {
        const vals = parseCsvLine(lines[i]);
        const rowObj: Record<string, string> = {};
        headerCols.forEach((col, idx) => {
          rowObj[col] = vals[idx] ?? '';
        });

        const reasons: string[] = [];
        const orderId = rowObj.order_id || '';
        if (!orderId) reasons.push('Missing order_id');
        else if (existingIds.has(orderId)) reasons.push(`Duplicate order_id (${orderId} already exists in DB)`);
        else if (batchSeenIds.has(orderId)) reasons.push(`Duplicate order_id (${orderId} repeated inside CSV)`);

        if (!rowObj.customer_name) reasons.push('Missing customer_name');
        const orderVal = Number(rowObj.order_value);
        if (!Number.isFinite(orderVal) || orderVal <= 0) reasons.push('Invalid numeric order_value');
        if (!rowObj.city) reasons.push('Missing city');
        if (!/^\d{6}$/.test(rowObj.pincode || '')) reasons.push('Invalid 6-digit pincode');

        const payment = rowObj.payment_method || 'COD';
        if (!['COD', 'Prepaid', 'Token_COD'].includes(payment)) {
          reasons.push(`Invalid payment_method (${payment}; expected COD, Prepaid, or Token_COD)`);
        }

        const tenure = rowObj.customer_tenure_days ? Number(rowObj.customer_tenure_days) : 30;
        const prevCod = rowObj.prev_cod_orders ? Number(rowObj.prev_cod_orders) : 0;
        const prevDeliv = rowObj.prev_successful_deliveries ? Number(rowObj.prev_successful_deliveries) : 0;
        const prevRto = rowObj.prev_rto_count ? Number(rowObj.prev_rto_count) : 0;
        const addrComp = rowObj.address_completeness ? Number(rowObj.address_completeness) : 0.7;
        const distKm = rowObj.delivery_distance_km ? Number(rowObj.delivery_distance_km) : getCityInfo(rowObj.city || 'Jaipur').base_distance_km;

        if (!Number.isFinite(tenure) || tenure < 0) reasons.push('Invalid customer_tenure_days');
        if (!Number.isFinite(prevCod) || prevCod < 0) reasons.push('Invalid prev_cod_orders');
        if (!Number.isFinite(addrComp) || addrComp < 0 || addrComp > 1) {
          reasons.push('address_completeness must be between 0 and 1');
        }
        if (!Number.isFinite(distKm) || distKm <= 0) reasons.push('Invalid delivery_distance_km');

        if (reasons.length > 0) {
          rejectedRows.push({ row_number: i + 1, order_id: orderId || `(row ${i + 1})`, reasons });
          continue;
        }

        batchSeenIds.add(orderId);
        const cityInfo = getCityInfo(rowObj.city);
        const phoneVerified = String(rowObj.phone_verified ?? 'true').toLowerCase() === 'true';

        validRows.push({
          order_id: orderId,
          customer_id: `CUST-CSV-${orderId}`,
          customer_name: rowObj.customer_name,
          customer_phone: rowObj.customer_phone || '+91 98000 00000',
          order_value: orderVal,
          product_category: rowObj.product_category || 'Fashion & Apparel',
          payment_method: payment as 'COD' | 'Prepaid' | 'Token_COD',
          customer_tenure_days: Math.round(tenure),
          prev_cod_orders: Math.round(prevCod),
          prev_successful_deliveries: Math.round(prevDeliv),
          prev_rto_count: Math.round(prevRto),
          city: rowObj.city,
          state: cityInfo.state,
          city_tier: cityInfo.tier,
          pincode: rowObj.pincode,
          address_completeness: addrComp,
          phone_verified: phoneVerified,
          delivery_distance_km: Math.round(distKm),
          courier_service: rowObj.courier_service || 'Delhivery',
        });
      }

      if (parsed.data.dry_run) {
        return res.json({
          dry_run: true,
          total_rows: lines.length - 1,
          valid_count: validRows.length,
          rejected_count: rejectedRows.length,
          preview_valid: validRows.slice(0, 20),
          rejected_rows: rejectedRows,
        });
      }

      // Persist valid rows with real ML scoring + expected-loss evaluation
      const now = new Date().toISOString();
      const orderHour = new Date().getUTCHours();

      db.exec('BEGIN TRANSACTION;');
      try {
        const insCust = db.prepare(`
          INSERT OR IGNORE INTO customers (
            customer_id, customer_name, customer_phone, customer_cohort,
            customer_tenure_days, prev_cod_orders, prev_successful_deliveries,
            prev_rto_count, city, state, pincode, phone_verified, created_at
          ) VALUES (?, ?, ?, 'imported', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const insOrd = db.prepare(`
          INSERT INTO orders (
            order_id, customer_id, customer_name, customer_phone, order_timestamp,
            order_value, product_category, payment_method, customer_tenure_days,
            prev_cod_orders, prev_successful_deliveries, prev_rto_count,
            city, state, city_tier, pincode, address_completeness, phone_verified,
            delivery_distance_km, courier_service, confirmation_response,
            checkout_risk, checkout_risk_score, dispatch_risk, dispatch_risk_score,
            risk_band, recommended_action, actual_action, order_status,
            actual_outcome, rto_label, prediction_explanation,
            financial_calculations_json, discount_applied, token_paid, is_synthetic
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none',
            ?, ?, ?, ?, ?, ?, 'pending', 'Pending', 'Pending', 0, ?, ?, 0, 0, 0
          )
        `);
        const insPred = db.prepare(`
          INSERT INTO predictions (
            order_id, stage, model_used, rto_probability, risk_score, risk_band,
            top_factors_json, explanation, recommended_action, expected_loss, expected_savings, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const r of validRows) {
          const checkoutPred = predictCheckoutRisk(
            model,
            {
              customer_tenure_days: r.customer_tenure_days as number,
              prev_cod_orders: r.prev_cod_orders as number,
              prev_successful_deliveries: r.prev_successful_deliveries as number,
              prev_rto_count: r.prev_rto_count as number,
              city: r.city as string,
              pincode: r.pincode as string,
              order_value: r.order_value as number,
              product_category: r.product_category as string,
              order_hour: orderHour,
              payment_method: r.payment_method as 'COD' | 'Prepaid' | 'Token_COD',
            },
            settings
          );

          const dispatchPred = predictDispatchRisk(
            model,
            {
              customer_tenure_days: r.customer_tenure_days as number,
              prev_cod_orders: r.prev_cod_orders as number,
              prev_successful_deliveries: r.prev_successful_deliveries as number,
              prev_rto_count: r.prev_rto_count as number,
              city: r.city as string,
              pincode: r.pincode as string,
              order_value: r.order_value as number,
              product_category: r.product_category as string,
              order_hour: orderHour,
              payment_method: r.payment_method as 'COD' | 'Prepaid' | 'Token_COD',
              address_completeness: r.address_completeness as number,
              phone_verified: r.phone_verified as boolean,
              delivery_distance_km: r.delivery_distance_km as number,
              courier_service: r.courier_service as string,
              confirmation_response: 'none',
            },
            settings
          );

          const actionEval = evaluateDispatchActions(
            r.order_value as number,
            dispatchPred.rto_probability,
            settings,
            r.payment_method as 'COD' | 'Prepaid' | 'Token_COD'
          );
          const chosen = actionEval.actions.find((a) => a.is_recommended)!;

          insCust.run(
            r.customer_id as string,
            r.customer_name as string,
            r.customer_phone as string,
            r.customer_tenure_days as number,
            r.prev_cod_orders as number,
            r.prev_successful_deliveries as number,
            r.prev_rto_count as number,
            r.city as string,
            r.state as string,
            r.pincode as string,
            r.phone_verified ? 1 : 0,
            now
          );

          insOrd.run(
            r.order_id as string,
            r.customer_id as string,
            r.customer_name as string,
            r.customer_phone as string,
            now,
            r.order_value as number,
            r.product_category as string,
            r.payment_method as string,
            r.customer_tenure_days as number,
            r.prev_cod_orders as number,
            r.prev_successful_deliveries as number,
            r.prev_rto_count as number,
            r.city as string,
            r.state as string,
            r.city_tier as number,
            r.pincode as string,
            r.address_completeness as number,
            r.phone_verified ? 1 : 0,
            r.delivery_distance_km as number,
            r.courier_service as string,
            checkoutPred.rto_probability,
            checkoutPred.risk_score,
            dispatchPred.rto_probability,
            dispatchPred.risk_score,
            dispatchPred.risk_band,
            actionEval.recommended_action,
            dispatchPred.explanation,
            JSON.stringify(actionEval)
          );

          insPred.run(
            r.order_id as string,
            'dispatch',
            dispatchPred.model_used,
            dispatchPred.rto_probability,
            dispatchPred.risk_score,
            dispatchPred.risk_band,
            JSON.stringify(dispatchPred.top_factors),
            dispatchPred.explanation,
            actionEval.recommended_action,
            chosen.expected_loss,
            actionEval.expected_savings,
            now
          );
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      return res.status(201).json({
        dry_run: false,
        imported_count: validRows.length,
        rejected_count: rejectedRows.length,
        rejected_rows: rejectedRows,
      });
    } catch (err) {
      return sendError(res, 500, 'IMPORT_ERROR', (err as Error).message);
    }
  });

  app.get('/api/orders', (req, res) => {
    try {
      const db = getDb();
      const search = String(req.query.search ?? '').trim();
      const riskBand = String(req.query.risk_band ?? '').trim();
      const recommendedAction = String(req.query.recommended_action ?? '').trim();
      const state = String(req.query.state ?? '').trim();
      const orderStatus = String(req.query.order_status ?? '').trim();
      const paymentMethod = String(req.query.payment_method ?? '').trim();
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(5, Number(req.query.page_size ?? 20)));
      const sortByRaw = String(req.query.sort_by ?? 'order_timestamp');
      const sortDirRaw = String(req.query.sort_dir ?? 'desc').toLowerCase();

      // Strict allowlist for ORDER BY to prevent SQL injection
      const allowedSortCols: Record<string, string> = {
        order_timestamp: 'order_timestamp',
        order_value: 'order_value',
        dispatch_risk_score: 'dispatch_risk_score',
        checkout_risk_score: 'checkout_risk_score',
        customer_name: 'customer_name',
        order_id: 'order_id',
        order_status: 'order_status',
      };
      const sortCol = allowedSortCols[sortByRaw] ?? 'order_timestamp';
      const sortDir = sortDirRaw === 'asc' ? 'ASC' : 'DESC';

      const clauses: string[] = [];
      const params: (string | number)[] = [];

      if (search) {
        clauses.push('(order_id LIKE ? OR customer_name LIKE ? OR city LIKE ? OR pincode LIKE ?)');
        const pat = `%${search}%`;
        params.push(pat, pat, pat, pat);
      }
      if (riskBand && ['Low', 'Medium', 'High'].includes(riskBand)) {
        clauses.push('risk_band = ?');
        params.push(riskBand);
      }
      if (
        recommendedAction &&
        ['ship_directly', 'whatsapp_confirmation', 'phone_call', 'hold_manual_review'].includes(
          recommendedAction
        )
      ) {
        clauses.push('recommended_action = ?');
        params.push(recommendedAction);
      }
      if (state) {
        clauses.push('state = ?');
        params.push(state);
      }
      if (orderStatus && VALID_ORDER_STATUSES.includes(orderStatus as OrderStatus)) {
        clauses.push('order_status = ?');
        params.push(orderStatus);
      }
      if (paymentMethod && ['COD', 'Prepaid', 'Token_COD'].includes(paymentMethod)) {
        clauses.push('payment_method = ?');
        params.push(paymentMethod);
      }

      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const countRow = db
        .prepare(`SELECT COUNT(*) as total FROM orders ${whereSql}`)
        .get(...params) as { total: number };

      const offset = (page - 1) * pageSize;
      const items = db
        .prepare(
          `SELECT order_id, customer_id, customer_name, customer_phone, order_timestamp,
                  order_value, product_category, payment_method,
                  customer_tenure_days, prev_cod_orders, prev_successful_deliveries, prev_rto_count,
                  city, state, pincode,
                  address_completeness, phone_verified, delivery_distance_km, courier_service,
                  confirmation_response, checkout_risk, checkout_risk_score,
                  dispatch_risk, dispatch_risk_score, risk_band,
                  recommended_action, actual_action, order_status, actual_outcome,
                  prediction_explanation, discount_applied, token_paid, is_synthetic
           FROM orders
           ${whereSql}
           ORDER BY ${sortCol} ${sortDir}
           LIMIT ? OFFSET ?`
        )
        .all(...params, pageSize, offset);

      const states = (
        db.prepare('SELECT DISTINCT state FROM orders ORDER BY state ASC').all() as { state: string }[]
      ).map((r) => r.state);

      res.json({
        items,
        total: countRow.total,
        page,
        page_size: pageSize,
        total_pages: Math.max(1, Math.ceil(countRow.total / pageSize)),
        available_states: states,
      });
    } catch (err) {
      sendError(res, 500, 'ORDERS_LIST_ERROR', (err as Error).message);
    }
  });

  app.get('/api/orders/:order_id', (req, res) => {
    try {
      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);
      const orderId = req.params.order_id;

      const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId) as
        | Record<string, unknown>
        | undefined;
      if (!order) {
        return sendError(res, 404, 'ORDER_NOT_FOUND', `Order ${orderId} was not found.`);
      }

      const customer = db
        .prepare('SELECT * FROM customers WHERE customer_id = ?')
        .get(order.customer_id as string);

      const orderHour = new Date(order.order_timestamp as string).getUTCHours();

      // Recompute live explanation factors & live expected-loss table using current seller settings
      const checkoutPred = predictCheckoutRisk(
        model,
        {
          customer_tenure_days: Number(order.customer_tenure_days),
          prev_cod_orders: Number(order.prev_cod_orders),
          prev_successful_deliveries: Number(order.prev_successful_deliveries),
          prev_rto_count: Number(order.prev_rto_count),
          city: String(order.city),
          pincode: String(order.pincode),
          order_value: Number(order.order_value),
          product_category: String(order.product_category),
          order_hour: orderHour,
          payment_method: order.payment_method as 'COD' | 'Prepaid' | 'Token_COD',
        },
        settings
      );

      const dispatchPred = predictDispatchRisk(
        model,
        {
          customer_tenure_days: Number(order.customer_tenure_days),
          prev_cod_orders: Number(order.prev_cod_orders),
          prev_successful_deliveries: Number(order.prev_successful_deliveries),
          prev_rto_count: Number(order.prev_rto_count),
          city: String(order.city),
          pincode: String(order.pincode),
          order_value: Number(order.order_value),
          product_category: String(order.product_category),
          order_hour: orderHour,
          payment_method: order.payment_method as 'COD' | 'Prepaid' | 'Token_COD',
          address_completeness: Number(order.address_completeness),
          phone_verified: Boolean(order.phone_verified),
          delivery_distance_km: Number(order.delivery_distance_km),
          courier_service: String(order.courier_service),
          confirmation_response: order.confirmation_response as ConfirmationResponse,
        },
        settings
      );

      // Use stored dispatch_risk if an adaptive confirmation intervention already adjusted it
      const effectiveDispatchProb = Number(order.dispatch_risk);
      const actionEvaluation = evaluateDispatchActions(
        Number(order.order_value),
        effectiveDispatchProb,
        settings,
        order.payment_method as 'COD' | 'Prepaid' | 'Token_COD'
      );

      const interventions = db
        .prepare('SELECT * FROM interventions WHERE order_id = ? ORDER BY created_at DESC')
        .all(orderId);

      const predictionHistory = db
        .prepare('SELECT * FROM predictions WHERE order_id = ? ORDER BY created_at DESC LIMIT 10')
        .all(orderId);

      return res.json({
        order: {
          ...order,
          phone_verified: Boolean(order.phone_verified),
          recommended_action: actionEvaluation.recommended_action,
          financial_calculations: actionEvaluation,
        },
        customer,
        checkout_prediction: checkoutPred,
        dispatch_prediction: {
          ...dispatchPred,
          rto_probability: effectiveDispatchProb,
          risk_score: Number(order.dispatch_risk_score),
          risk_band: String(order.risk_band),
        },
        action_evaluation: actionEvaluation,
        interventions,
        prediction_history: predictionHistory,
      });
    } catch (err) {
      return sendError(res, 500, 'ORDER_DETAIL_ERROR', (err as Error).message);
    }
  });

  app.put('/api/orders/:order_id/status', (req, res) => {
    try {
      const parsed = StatusUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'INVALID_STATUS', 'Invalid order status.', parsed.error.flatten());
      }
      const db = getDb();
      const orderId = req.params.order_id;
      const existing = db.prepare('SELECT order_id FROM orders WHERE order_id = ?').get(orderId);
      if (!existing) {
        return sendError(res, 404, 'ORDER_NOT_FOUND', `Order ${orderId} not found.`);
      }

      const nextStatus = parsed.data.order_status;
      let nextOutcome = 'Pending';
      let nextRtoLabel = 0;
      if (nextStatus === 'Delivered') {
        nextOutcome = 'Delivered';
        nextRtoLabel = 0;
      } else if (nextStatus === 'RTO') {
        nextOutcome = 'RTO';
        nextRtoLabel = 1;
      } else if (nextStatus === 'Cancelled') {
        nextOutcome = 'Cancelled';
        nextRtoLabel = 0;
      }

      db.prepare(
        `UPDATE orders SET order_status = ?, actual_outcome = ?, rto_label = ? WHERE order_id = ?`
      ).run(nextStatus, nextOutcome, nextRtoLabel, orderId);

      const updated = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
      return res.json({ order: updated });
    } catch (err) {
      return sendError(res, 500, 'STATUS_UPDATE_ERROR', (err as Error).message);
    }
  });

  // -------------------------------------------------------------------------
  // 3. PREDICTION ENDPOINTS
  // -------------------------------------------------------------------------
  app.post('/api/predict/checkout', (req, res) => {
    try {
      const parsed = CheckoutPredictSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid checkout feature payload.', parsed.error.flatten());
      }
      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);
      const prediction = predictCheckoutRisk(model, parsed.data, settings);
      return res.json(prediction);
    } catch (err) {
      const msg = (err as Error).message;
      const status = msg.startsWith('MODEL_NOT_TRAINED') ? 503 : 500;
      return sendError(res, status, 'CHECKOUT_PREDICTION_ERROR', msg);
    }
  });

  app.post('/api/predict/dispatch', (req, res) => {
    try {
      const parsed = DispatchPredictSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid dispatch feature payload.', parsed.error.flatten());
      }
      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);
      const prediction = predictDispatchRisk(model, parsed.data, settings);
      const actionEval = evaluateDispatchActions(
        parsed.data.order_value,
        prediction.rto_probability,
        settings,
        parsed.data.payment_method
      );
      return res.json({ prediction, action_evaluation: actionEval });
    } catch (err) {
      const msg = (err as Error).message;
      const status = msg.startsWith('MODEL_NOT_TRAINED') ? 503 : 500;
      return sendError(res, status, 'DISPATCH_PREDICTION_ERROR', msg);
    }
  });

  // -------------------------------------------------------------------------
  // 4. PROOFPAY CHECKOUT SIMULATION & ORDER PLACEMENT
  // -------------------------------------------------------------------------
  app.post('/api/checkout/simulate', (req, res) => {
    try {
      const parsed = CheckoutSimulateSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid checkout simulation input.', parsed.error.flatten());
      }
      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);

      const {
        max_discount,
        prepaid_conversion_response,
        product_margin,
        target_conversion_rate,
        ...features
      } = parsed.data;

      // Always score checkout risk on COD baseline so ProofPay can evaluate COD vs Prepaid nudges
      const prediction = predictCheckoutRisk(
        model,
        { ...features, payment_method: features.payment_method },
        settings
      );

      const simulation = simulateProofPayCheckout(features, prediction, settings, {
        max_discount,
        prepaid_conversion_response,
        product_margin,
        target_conversion_rate,
      });

      return res.json(simulation);
    } catch (err) {
      const msg = (err as Error).message;
      const status = msg.startsWith('MODEL_NOT_TRAINED') ? 503 : 500;
      return sendError(res, status, 'CHECKOUT_SIMULATION_ERROR', msg);
    }
  });

  const handleCreateOrder = (req: express.Request, res: express.Response) => {
    try {
      const parsed = PlaceOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid order checkout payload.', parsed.error.flatten());
      }
      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);
      const data = parsed.data;

      const cityInfo = getCityInfo(data.city);
      const now = new Date();
      const nowIso = now.toISOString();

      // Determine final payment_method from chosen checkout option
      let finalPaymentMethod: 'COD' | 'Prepaid' | 'Token_COD' = data.payment_method;
      if (data.selected_payment_option === 'prepaid_discount' || data.selected_payment_option === 'prepaid_only') {
        finalPaymentMethod = 'Prepaid';
      } else if (data.selected_payment_option === 'token_advance') {
        finalPaymentMethod = 'Token_COD';
      } else {
        finalPaymentMethod = 'COD';
      }

      const checkoutPred = predictCheckoutRisk(
        model,
        {
          customer_tenure_days: data.customer_tenure_days,
          prev_cod_orders: data.prev_cod_orders,
          prev_successful_deliveries: data.prev_successful_deliveries,
          prev_rto_count: data.prev_rto_count,
          city: data.city,
          pincode: data.pincode,
          order_value: data.order_value,
          product_category: data.product_category,
          order_hour: data.order_hour,
          payment_method: finalPaymentMethod,
        },
        settings
      );

      const distanceKm = data.delivery_distance_km ?? cityInfo.base_distance_km;
      const dispatchPred = predictDispatchRisk(
        model,
        {
          customer_tenure_days: data.customer_tenure_days,
          prev_cod_orders: data.prev_cod_orders,
          prev_successful_deliveries: data.prev_successful_deliveries,
          prev_rto_count: data.prev_rto_count,
          city: data.city,
          pincode: data.pincode,
          order_value: data.order_value,
          product_category: data.product_category,
          order_hour: data.order_hour,
          payment_method: finalPaymentMethod,
          address_completeness: data.address_completeness,
          phone_verified: data.phone_verified,
          delivery_distance_km: distanceKm,
          courier_service: data.courier_service,
          confirmation_response: 'none',
        },
        settings
      );

      // Apply token advance risk reduction if shopper paid a partial UPI token at checkout
      const effectiveDispatchProb =
        finalPaymentMethod === 'Token_COD'
          ? Number(Math.max(0.03, dispatchPred.rto_probability * 0.55).toFixed(4))
          : dispatchPred.rto_probability;
      const effectiveDispatchScore = Math.round(effectiveDispatchProb * 100);
      const effectiveBand = getRiskBand(effectiveDispatchProb, settings);

      const actionEval = evaluateDispatchActions(
        data.order_value,
        effectiveDispatchProb,
        settings,
        finalPaymentMethod
      );
      const chosen = actionEval.actions.find((a) => a.is_recommended)!;

      // Unique order ID & customer ID
      const countRow = db.prepare('SELECT COUNT(*) as cnt FROM orders').get() as { cnt: number };
      const orderId = `SD-${100001 + countRow.cnt + Math.floor(Math.random() * 900)}`;
      const customerId = data.customer_id || `CUST-LIVE-${Date.now().toString().slice(-6)}`;

      const initialStatus: OrderStatus =
        finalPaymentMethod === 'Prepaid'
          ? 'Confirmed'
          : actionEval.recommended_action === 'hold_manual_review'
            ? 'Held'
            : 'Pending';

      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare(`
          INSERT OR REPLACE INTO customers (
            customer_id, customer_name, customer_phone, customer_cohort,
            customer_tenure_days, prev_cod_orders, prev_successful_deliveries,
            prev_rto_count, city, state, pincode, phone_verified, created_at
          ) VALUES (?, ?, ?, 'live_checkout', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          customerId,
          data.customer_name,
          data.customer_phone,
          data.customer_tenure_days,
          data.prev_cod_orders,
          data.prev_successful_deliveries,
          data.prev_rto_count,
          data.city,
          cityInfo.state,
          data.pincode,
          data.phone_verified ? 1 : 0,
          nowIso
        );

        db.prepare(`
          INSERT INTO orders (
            order_id, customer_id, customer_name, customer_phone, order_timestamp,
            order_value, product_category, payment_method, customer_tenure_days,
            prev_cod_orders, prev_successful_deliveries, prev_rto_count,
            city, state, city_tier, pincode, address_completeness, phone_verified,
            delivery_distance_km, courier_service, confirmation_response,
            checkout_risk, checkout_risk_score, dispatch_risk, dispatch_risk_score,
            risk_band, recommended_action, actual_action, order_status,
            actual_outcome, rto_label, prediction_explanation,
            financial_calculations_json, discount_applied, token_paid, is_synthetic
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none',
            ?, ?, ?, ?, ?, ?, 'pending', ?, 'Pending', 0, ?, ?, ?, ?, 0
          )
        `).run(
          orderId,
          customerId,
          data.customer_name,
          data.customer_phone,
          nowIso,
          data.order_value,
          data.product_category,
          finalPaymentMethod,
          data.customer_tenure_days,
          data.prev_cod_orders,
          data.prev_successful_deliveries,
          data.prev_rto_count,
          data.city,
          cityInfo.state,
          cityInfo.tier,
          data.pincode,
          data.address_completeness,
          data.phone_verified ? 1 : 0,
          distanceKm,
          data.courier_service,
          checkoutPred.rto_probability,
          checkoutPred.risk_score,
          effectiveDispatchProb,
          effectiveDispatchScore,
          effectiveBand,
          actionEval.recommended_action,
          initialStatus,
          dispatchPred.explanation,
          JSON.stringify(actionEval),
          data.discount_applied,
          data.token_paid
        );

        db.prepare(`
          INSERT INTO predictions (
            order_id, stage, model_used, rto_probability, risk_score, risk_band,
            top_factors_json, explanation, recommended_action, expected_loss, expected_savings, created_at
          ) VALUES (?, 'checkout', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          orderId,
          checkoutPred.model_used,
          checkoutPred.rto_probability,
          checkoutPred.risk_score,
          checkoutPred.risk_band,
          JSON.stringify(checkoutPred.top_factors),
          checkoutPred.explanation,
          actionEval.recommended_action,
          chosen.expected_loss,
          actionEval.expected_savings,
          nowIso
        );

        db.prepare(`
          INSERT INTO predictions (
            order_id, stage, model_used, rto_probability, risk_score, risk_band,
            top_factors_json, explanation, recommended_action, expected_loss, expected_savings, created_at
          ) VALUES (?, 'dispatch', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          orderId,
          dispatchPred.model_used,
          effectiveDispatchProb,
          effectiveDispatchScore,
          effectiveBand,
          JSON.stringify(dispatchPred.top_factors),
          dispatchPred.explanation,
          actionEval.recommended_action,
          chosen.expected_loss,
          actionEval.expected_savings,
          nowIso
        );

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      return res.status(201).json({
        order_id: orderId,
        customer_id: customerId,
        payment_method: finalPaymentMethod,
        order_status: initialStatus,
        order_value: data.order_value,
        discount_applied: data.discount_applied,
        token_paid: data.token_paid,
        final_payable_now:
          finalPaymentMethod === 'Prepaid'
            ? Math.max(0, data.order_value - data.discount_applied)
            : finalPaymentMethod === 'Token_COD'
              ? data.token_paid
              : 0,
        remaining_cod:
          finalPaymentMethod === 'Prepaid'
            ? 0
            : Math.max(0, data.order_value - data.token_paid),
        checkout_prediction: checkoutPred,
        dispatch_prediction: {
          ...dispatchPred,
          rto_probability: effectiveDispatchProb,
          risk_score: effectiveDispatchScore,
          risk_band: effectiveBand,
        },
        action_evaluation: actionEval,
      });
    } catch (err) {
      return sendError(res, 500, 'ORDER_CREATION_ERROR', (err as Error).message);
    }
  };

  app.post('/api/checkout/place-order', handleCreateOrder);
  app.post('/api/orders', handleCreateOrder);

  // -------------------------------------------------------------------------
  // 5. EXPECTED-LOSS ACTION ENGINE & ADAPTIVE CONFIRMATION
  // -------------------------------------------------------------------------
  app.post('/api/orders/:order_id/recommend-action', (req, res) => {
    try {
      const db = getDb();
      const settings = getSellerSettings(db);
      const orderId = req.params.order_id;
      const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId) as
        | Record<string, unknown>
        | undefined;
      if (!order) {
        return sendError(res, 404, 'ORDER_NOT_FOUND', `Order ${orderId} not found.`);
      }

      const actionEval = evaluateDispatchActions(
        Number(order.order_value),
        Number(order.dispatch_risk),
        settings,
        order.payment_method as 'COD' | 'Prepaid' | 'Token_COD'
      );

      db.prepare(
        `UPDATE orders SET recommended_action = ?, financial_calculations_json = ? WHERE order_id = ?`
      ).run(actionEval.recommended_action, JSON.stringify(actionEval), orderId);

      return res.json(actionEval);
    } catch (err) {
      return sendError(res, 500, 'ACTION_RECOMMENDATION_ERROR', (err as Error).message);
    }
  });

  app.post('/api/orders/:order_id/simulate-confirmation', (req, res) => {
    try {
      const parsed = SimulateConfirmationSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid confirmation simulation parameters.',
          parsed.error.flatten()
        );
      }
      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);
      const orderId = req.params.order_id;

      const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId) as
        | Record<string, unknown>
        | undefined;
      if (!order) {
        return sendError(res, 404, 'ORDER_NOT_FOUND', `Order ${orderId} not found.`);
      }

      const { channel, response } = parsed.data;
      const priorProb = Number(order.dispatch_risk);
      const priorScore = Number(order.dispatch_risk_score);
      const priorAction = String(order.recommended_action);
      const orderValue = Number(order.order_value);
      const orderHour = new Date(String(order.order_timestamp)).getUTCHours();

      // Re-run Dispatch ML model with the updated confirmation response
      const modelUpdated = predictDispatchRisk(
        model,
        {
          customer_tenure_days: Number(order.customer_tenure_days),
          prev_cod_orders: Number(order.prev_cod_orders),
          prev_successful_deliveries: Number(order.prev_successful_deliveries),
          prev_rto_count: Number(order.prev_rto_count),
          city: String(order.city),
          pincode: String(order.pincode),
          order_value: orderValue,
          product_category: String(order.product_category),
          order_hour: orderHour,
          payment_method: order.payment_method as 'COD' | 'Prepaid' | 'Token_COD',
          address_completeness: Number(order.address_completeness),
          phone_verified: Boolean(order.phone_verified),
          delivery_distance_km: Number(order.delivery_distance_km),
          courier_service: String(order.courier_service),
          confirmation_response: response,
        },
        settings
      );

      const updateResult = applyConfirmationRiskUpdate(
        priorProb,
        modelUpdated.rto_probability,
        channel,
        response,
        settings
      );

      const updatedProb = updateResult.updated_probability;
      const updatedScore = Math.max(0, Math.min(100, Math.round(updatedProb * 100)));
      const updatedBand = getRiskBand(updatedProb, settings);

      const updatedActionEval = evaluateDispatchActions(
        orderValue,
        updatedProb,
        settings,
        order.payment_method as 'COD' | 'Prepaid' | 'Token_COD'
      );

      // If customer explicitly declined, recommend hold/cancel immediately
      const recommendedAfter =
        response === 'declined' ? 'hold_manual_review' : updatedActionEval.recommended_action;

      let nextStatus: OrderStatus = String(order.order_status) as OrderStatus;
      if (response === 'confirmed') nextStatus = 'Confirmed';
      else if (response === 'declined') nextStatus = 'Held';
      else if (response === 'no_response' && recommendedAfter === 'hold_manual_review') {
        nextStatus = 'Held';
      }

      const interventionCost =
        channel === 'whatsapp_confirmation' ? settings.whatsapp_cost : settings.phone_call_cost;

      const messagePreview =
        channel === 'whatsapp_confirmation'
          ? `[SIMULATED WHATSAPP] Hello ${order.customer_name}! Please confirm your COD order ${orderId} of ₹${orderValue.toLocaleString('en-IN')}. Reply CONFIRM to dispatch or CANCEL if you no longer need the order.`
          : `[SIMULATED PHONE CALL] Automated verification script to ${order.customer_phone}: Confirming COD order ${orderId} (₹${orderValue.toLocaleString('en-IN')}) for delivery to ${order.city} (${order.pincode}).`;

      const nowIso = new Date().toISOString();
      const chosenCost = updatedActionEval.actions.find((a) => a.is_recommended)!;

      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare(`
          INSERT INTO interventions (
            order_id, channel, message_preview, response, intervention_cost,
            prior_risk_prob, updated_risk_prob, prior_action, updated_action,
            assumption_note, is_simulated, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(
          orderId,
          channel,
          messagePreview,
          response,
          interventionCost,
          priorProb,
          updatedProb,
          priorAction,
          recommendedAfter,
          updateResult.assumption_note,
          nowIso
        );

        db.prepare(`
          UPDATE orders SET
            confirmation_response = ?,
            dispatch_risk = ?,
            dispatch_risk_score = ?,
            risk_band = ?,
            recommended_action = ?,
            actual_action = ?,
            order_status = ?,
            prediction_explanation = ?,
            financial_calculations_json = ?
          WHERE order_id = ?
        `).run(
          response,
          updatedProb,
          updatedScore,
          updatedBand,
          recommendedAfter,
          channel,
          nextStatus,
          modelUpdated.explanation,
          JSON.stringify(updatedActionEval),
          orderId
        );

        db.prepare(`
          INSERT INTO predictions (
            order_id, stage, model_used, rto_probability, risk_score, risk_band,
            top_factors_json, explanation, recommended_action, expected_loss, expected_savings, created_at
          ) VALUES (?, 'dispatch_post_confirmation', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          orderId,
          modelUpdated.model_used,
          updatedProb,
          updatedScore,
          updatedBand,
          JSON.stringify(modelUpdated.top_factors),
          modelUpdated.explanation,
          recommendedAfter,
          chosenCost.expected_loss,
          updatedActionEval.expected_savings,
          nowIso
        );

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      return res.json({
        is_simulated: true,
        simulation_notice:
          'Simulated outreach only — no real WhatsApp message or phone call was transmitted.',
        order_id: orderId,
        channel,
        response,
        message_preview: messagePreview,
        intervention_cost: interventionCost,
        before: {
          rto_probability: priorProb,
          risk_score: priorScore,
          recommended_action: priorAction,
        },
        after: {
          rto_probability: updatedProb,
          risk_score: updatedScore,
          risk_band: updatedBand,
          recommended_action: recommendedAfter,
          order_status: nextStatus,
        },
        delta_risk_score: updatedScore - priorScore,
        assumption_note: updateResult.assumption_note,
        updated_action_evaluation: updatedActionEval,
      });
    } catch (err) {
      return sendError(res, 500, 'CONFIRMATION_SIMULATION_ERROR', (err as Error).message);
    }
  });

  app.post('/api/orders/:order_id/send-prepaid-confirm', async (req, res) => {
    try {
      const parsed = SendPrepaidConfirmSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid customer message & confirmation payload.',
          parsed.error.flatten()
        );
      }

      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);
      const orderId = req.params.order_id;

      const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId) as
        | Record<string, unknown>
        | undefined;
      if (!order) {
        return sendError(res, 404, 'ORDER_NOT_FOUND', `Order ${orderId} not found.`);
      }

      const opt = parsed.data.selected_payment_option;
      let finalPaymentMethod = String(order.payment_method) as 'COD' | 'Prepaid' | 'Token_COD';
      let discountApplied = parsed.data.discount_applied ?? Number(order.discount_applied ?? 0);
      let tokenPaid = parsed.data.token_paid ?? Number(order.token_paid ?? 0);

      if (opt === 'prepaid_only' || opt === 'prepaid_discount') {
        finalPaymentMethod = 'Prepaid';
        tokenPaid = 0;
        if (opt === 'prepaid_only') discountApplied = 0;
      } else if (opt === 'token_advance') {
        finalPaymentMethod = 'Token_COD';
        discountApplied = 0;
      } else if (opt === 'cod_normal') {
        finalPaymentMethod = 'COD';
        discountApplied = 0;
        tokenPaid = 0;
      }

      const orderValue = Number(order.order_value);
      const payableNow =
        finalPaymentMethod === 'Prepaid'
          ? Math.max(0, orderValue - discountApplied)
          : finalPaymentMethod === 'Token_COD'
            ? tokenPaid
            : 0;

      const recipientCheck = resolveSafeRecipientPhone({
        orderPhone: String(order.customer_phone ?? ''),
        isSynthetic: Number(order.is_synthetic) === 1,
        overridePhone: parsed.data.override_phone,
      });
      if (!recipientCheck.ok) {
        return sendError(res, 400, recipientCheck.code, recipientCheck.message);
      }

      const defaultMsg =
        finalPaymentMethod === 'Prepaid'
          ? `Hi ${order.customer_name}, Cash on Delivery is not available for order ${orderId} (₹${orderValue.toLocaleString('en-IN')}). Please complete your Prepaid payment of ₹${payableNow.toLocaleString('en-IN')}${discountApplied > 0 ? ` (includes ₹${discountApplied.toLocaleString('en-IN')} instant discount)` : ''} via ProofPay to confirm dispatch.`
          : finalPaymentMethod === 'Token_COD'
            ? `Hi ${order.customer_name}, to confirm order ${orderId} (₹${orderValue.toLocaleString('en-IN')}), please complete the ₹${payableNow.toLocaleString('en-IN')} prepaid token advance via ProofPay (remaining ₹${Math.max(0, orderValue - payableNow).toLocaleString('en-IN')} payable on delivery).`
            : `Hi ${order.customer_name}, your Cash on Delivery order ${orderId} of ₹${orderValue.toLocaleString('en-IN')} is confirmed and scheduled for dispatch to ${order.city}.`;

      const rawMessage = parsed.data.custom_message || defaultMsg;
      const waSend = await sendWhatsAppMessage({
        toPhone: recipientCheck.recipientDigits,
        bodyText: rawMessage,
        orderId,
        customerName: String(order.customer_name),
        isPrepaidRequest: finalPaymentMethod !== 'COD',
        payableAmountInr: payableNow,
        orderValueInr: orderValue,
        fetchImpl: options?.whatsappFetchImpl,
      });

      const messageSent = waSend.is_simulated
        ? rawMessage.startsWith('[SIMULATED')
          ? rawMessage
          : `[SIMULATED WHATSAPP] ${rawMessage}`
        : rawMessage;

      const orderHour = new Date(String(order.order_timestamp)).getUTCHours();

      const updatedPred = predictDispatchRisk(
        model,
        {
          customer_tenure_days: Number(order.customer_tenure_days),
          prev_cod_orders: Number(order.prev_cod_orders),
          prev_successful_deliveries: Number(order.prev_successful_deliveries),
          prev_rto_count: Number(order.prev_rto_count),
          city: String(order.city),
          pincode: String(order.pincode),
          order_value: orderValue,
          product_category: String(order.product_category),
          order_hour: orderHour,
          payment_method: finalPaymentMethod,
          address_completeness: Number(order.address_completeness),
          phone_verified: Boolean(order.phone_verified),
          delivery_distance_km: Number(order.delivery_distance_km),
          courier_service: String(order.courier_service),
          confirmation_response: 'confirmed',
        },
        settings
      );

      const effectiveProb =
        finalPaymentMethod === 'Prepaid'
          ? Number(Math.min(0.06, updatedPred.rto_probability * 0.25).toFixed(4))
          : finalPaymentMethod === 'Token_COD'
            ? Number(Math.max(0.03, updatedPred.rto_probability * 0.55).toFixed(4))
            : updatedPred.rto_probability;
      const effectiveScore = Math.max(1, Math.min(100, Math.round(effectiveProb * 100)));
      const effectiveBand = getRiskBand(effectiveProb, settings);
      const actionEval = evaluateDispatchActions(orderValue, effectiveProb, settings, finalPaymentMethod);
      const nowIso = new Date().toISOString();

      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare(`
          INSERT INTO interventions (
            order_id, channel, message_preview, response, intervention_cost,
            prior_risk_prob, updated_risk_prob, prior_action, updated_action,
            assumption_note, is_simulated, provider, provider_message_id,
            delivery_status, recipient_phone, created_at
          ) VALUES (?, 'whatsapp_confirmation', ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          orderId,
          messageSent,
          settings.whatsapp_cost,
          Number(order.dispatch_risk),
          effectiveProb,
          String(order.recommended_action),
          actionEval.recommended_action,
          waSend.is_simulated
            ? finalPaymentMethod !== 'COD'
              ? 'Simulated ProofPay customer payment notification and order confirmation.'
              : 'Simulated WhatsApp order confirmation sent to customer.'
            : `Live WhatsApp (${waSend.provider}) message dispatched to ${waSend.recipient_phone_masked}.`,
          waSend.is_simulated ? 1 : 0,
          waSend.provider,
          waSend.provider_message_id,
          waSend.delivery_status,
          waSend.recipient_phone_masked,
          nowIso
        );

        db.prepare(`
          UPDATE orders SET
            payment_method = ?,
            discount_applied = ?,
            token_paid = ?,
            confirmation_response = 'confirmed',
            dispatch_risk = ?,
            dispatch_risk_score = ?,
            risk_band = ?,
            recommended_action = ?,
            actual_action = 'whatsapp_confirmation',
            order_status = 'Confirmed',
            actual_outcome = 'Pending',
            rto_label = 0,
            prediction_explanation = ?,
            financial_calculations_json = ?
          WHERE order_id = ?
        `).run(
          finalPaymentMethod,
          discountApplied,
          tokenPaid,
          effectiveProb,
          effectiveScore,
          effectiveBand,
          actionEval.recommended_action,
          updatedPred.explanation,
          JSON.stringify(actionEval),
          orderId
        );

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      return res.json({
        is_simulated: waSend.is_simulated,
        provider: waSend.provider,
        delivery_status: waSend.delivery_status,
        provider_message_id: waSend.provider_message_id,
        recipient_phone_masked: waSend.recipient_phone_masked,
        routed_to_test_recipient: recipientCheck.routedToTestRecipient,
        simulation_notice: waSend.is_simulated
          ? 'Simulated customer notification only — configure WHATSAPP_PROVIDER in .env for live WhatsApp delivery.'
          : `Live WhatsApp message sent via ${waSend.provider} (${waSend.delivery_status}).`,
        order_id: orderId,
        payment_method: finalPaymentMethod,
        prepaid_required: finalPaymentMethod !== 'COD',
        payable_now: payableNow,
        discount_applied: discountApplied,
        token_paid: tokenPaid,
        order_status: 'Confirmed',
        message_sent: messageSent,
        updated_risk_score: effectiveScore,
        updated_risk_band: effectiveBand,
        recommended_action: actionEval.recommended_action,
      });
    } catch (err) {
      return sendError(res, 500, 'SEND_PREPAID_CONFIRM_ERROR', (err as Error).message);
    }
  });

  // -------------------------------------------------------------------------
  // 5B. REAL WHATSAPP MESSAGING & INBOUND WEBHOOKS (META / TWILIO / SIMULATED)
  // -------------------------------------------------------------------------
  app.get('/api/whatsapp/status', (_req, res) => {
    res.json(getWhatsAppPublicStatus());
  });

  app.post('/api/orders/:order_id/send-whatsapp', async (req, res) => {
    try {
      const parsed = SendWhatsAppOutreachSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid WhatsApp send request.', parsed.error.flatten());
      }

      const db = getDb();
      const orderId = req.params.order_id;
      const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId) as
        | Record<string, unknown>
        | undefined;
      if (!order) {
        return sendError(res, 404, 'ORDER_NOT_FOUND', `Order ${orderId} not found.`);
      }

      const recipientCheck = resolveSafeRecipientPhone({
        orderPhone: String(order.customer_phone ?? ''),
        isSynthetic: Number(order.is_synthetic) === 1,
        overridePhone: parsed.data.override_phone,
      });
      if (!recipientCheck.ok) {
        return sendError(res, 400, recipientCheck.code, recipientCheck.message);
      }

      const settings = getSellerSettings(db);
      const orderValue = Number(order.order_value);
      const isPrepaidReq = parsed.data.mode === 'prepaid_request';
      const discountApplied = parsed.data.discount_applied ?? Number(order.discount_applied ?? 0);
      const payableNow = isPrepaidReq ? Math.max(0, orderValue - discountApplied) : orderValue;

      const defaultBody = isPrepaidReq
        ? `Hi ${order.customer_name}, please complete Prepaid payment of ₹${payableNow.toLocaleString('en-IN')} via ProofPay to confirm order ${orderId} (₹${orderValue.toLocaleString('en-IN')}).`
        : `Hi ${order.customer_name}! Please confirm your COD order ${orderId} of ₹${orderValue.toLocaleString('en-IN')} for delivery to ${order.city}. Reply CONFIRM to ship or CANCEL to cancel.`;

      const messageBody = parsed.data.custom_message || defaultBody;
      const waResult = await sendWhatsAppMessage({
        toPhone: recipientCheck.recipientDigits,
        bodyText: messageBody,
        orderId,
        customerName: String(order.customer_name),
        isPrepaidRequest: isPrepaidReq,
        payableAmountInr: payableNow,
        orderValueInr: orderValue,
        fetchImpl: options?.whatsappFetchImpl,
      });

      const nowIso = new Date().toISOString();
      const priorProb = Number(order.dispatch_risk);
      const priorAction = String(order.recommended_action);

      db.prepare(`
        INSERT INTO interventions (
          order_id, channel, message_preview, response, intervention_cost,
          prior_risk_prob, updated_risk_prob, prior_action, updated_action,
          assumption_note, is_simulated, provider, provider_message_id,
          delivery_status, recipient_phone, created_at
        ) VALUES (?, 'whatsapp_confirmation', ?, 'awaiting_reply', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        orderId,
        waResult.is_simulated ? `[SIMULATED WHATSAPP] ${messageBody}` : messageBody,
        settings.whatsapp_cost,
        priorProb,
        priorProb,
        priorAction,
        priorAction,
        waResult.is_simulated
          ? 'Simulated outbound WhatsApp message logged (awaiting reply).'
          : `Live WhatsApp outreach sent via ${waResult.provider} to ${waResult.recipient_phone_masked} (awaiting webhook reply).`,
        waResult.is_simulated ? 1 : 0,
        waResult.provider,
        waResult.provider_message_id,
        waResult.delivery_status,
        waResult.recipient_phone_masked,
        nowIso
      );

      db.prepare(`UPDATE orders SET actual_action = 'whatsapp_confirmation' WHERE order_id = ?`).run(
        orderId
      );

      return res.json({
        order_id: orderId,
        provider: waResult.provider,
        is_simulated: waResult.is_simulated,
        delivery_status: waResult.delivery_status,
        provider_message_id: waResult.provider_message_id,
        recipient_phone_masked: waResult.recipient_phone_masked,
        routed_to_test_recipient: recipientCheck.routedToTestRecipient,
        message_preview: messageBody,
      });
    } catch (err) {
      return sendError(res, 502, 'WHATSAPP_SEND_ERROR', (err as Error).message);
    }
  });

  // Meta WhatsApp Webhook Verification Handshake
  app.get('/api/webhooks/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || 'safedrop_whatsapp_verify';

    if (mode === 'subscribe' && token === expectedToken && typeof challenge === 'string') {
      return res.status(200).send(challenge);
    }
    return sendError(res, 403, 'WEBHOOK_VERIFICATION_FAILED', 'Invalid WhatsApp webhook verify token.');
  });

  // Meta & Twilio Inbound WhatsApp Webhook (delivery receipts + customer CONFIRM / CANCEL replies)
  app.post('/api/webhooks/whatsapp', (req, res) => {
    try {
      const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody ?? JSON.stringify(req.body ?? {});
      const metaSecret = process.env.WHATSAPP_APP_SECRET?.trim();
      const metaSig = req.header('x-hub-signature-256');
      if (metaSecret && Array.isArray(req.body?.entry)) {
        if (!verifyMetaWebhookSignature(rawBody, metaSig, metaSecret)) {
          return sendError(res, 403, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Meta X-Hub-Signature-256.');
        }
      }

      const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
      const twilioSig = req.header('x-twilio-signature');
      if (twilioToken && (req.body?.MessageSid || req.body?.SmsSid)) {
        const proto = req.header('x-forwarded-proto') || req.protocol;
        const host = req.header('host') || 'localhost';
        const fullUrl = `${proto}://${host}${req.originalUrl}`;
        if (!verifyTwilioWebhookSignature(fullUrl, req.body as Record<string, string>, twilioSig, twilioToken)) {
          return sendError(res, 403, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Twilio X-Twilio-Signature.');
        }
      }

      const db = getDb();
      const model = getLoadedModel();
      const settings = getSellerSettings(db);
      const events = parseWhatsAppWebhookEvents((req.body ?? {}) as Record<string, unknown>);
      const processed: Record<string, unknown>[] = [];

      for (const evt of events) {
        if (evt.kind === 'status') {
          const upd = db
            .prepare(
              `UPDATE interventions
               SET delivery_status = ?, raw_webhook_json = ?
               WHERE provider_message_id = ?`
            )
            .run(evt.status, JSON.stringify(evt.raw), evt.providerMessageId);
          processed.push({
            kind: 'status',
            provider_message_id: evt.providerMessageId,
            delivery_status: evt.status,
            updated_rows: upd.changes,
          });
          continue;
        }

        // Inbound customer reply event
        let targetOrderId = evt.referencedOrderId;
        if (!targetOrderId) {
          // Match latest awaiting WhatsApp intervention or latest order matching phone digits
          const phoneTail = evt.fromPhoneDigits.slice(-10);
          const pendingIv = db
            .prepare(
              `SELECT i.order_id
               FROM interventions i
               JOIN orders o ON o.order_id = i.order_id
               WHERE i.channel = 'whatsapp_confirmation'
                 AND (i.response = 'awaiting_reply' OR o.confirmation_response = 'none')
                 AND REPLACE(REPLACE(REPLACE(o.customer_phone, '+', ''), ' ', ''), '-', '') LIKE ?
               ORDER BY i.created_at DESC
               LIMIT 1`
            )
            .get(`%${phoneTail}`) as { order_id: string } | undefined;

          if (pendingIv) {
            targetOrderId = pendingIv.order_id;
          } else {
            const fallbackIv = db
              .prepare(
                `SELECT order_id FROM interventions
                 WHERE channel = 'whatsapp_confirmation' AND response = 'awaiting_reply'
                 ORDER BY created_at DESC LIMIT 1`
              )
              .get() as { order_id: string } | undefined;
            if (fallbackIv) targetOrderId = fallbackIv.order_id;
          }
        }

        if (!targetOrderId || evt.parsedDecision === 'unknown') {
          processed.push({
            kind: 'reply',
            order_id: targetOrderId,
            decision: evt.parsedDecision,
            applied: false,
          });
          continue;
        }

        const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(targetOrderId) as
          | Record<string, unknown>
          | undefined;
        if (!order) {
          processed.push({ kind: 'reply', order_id: targetOrderId, applied: false, reason: 'ORDER_NOT_FOUND' });
          continue;
        }

        const response: ConfirmationResponse = evt.parsedDecision;
        const priorProb = Number(order.dispatch_risk);
        const orderValue = Number(order.order_value);
        const orderHour = new Date(String(order.order_timestamp)).getUTCHours();

        const modelUpdated = predictDispatchRisk(
          model,
          {
            customer_tenure_days: Number(order.customer_tenure_days),
            prev_cod_orders: Number(order.prev_cod_orders),
            prev_successful_deliveries: Number(order.prev_successful_deliveries),
            prev_rto_count: Number(order.prev_rto_count),
            city: String(order.city),
            pincode: String(order.pincode),
            order_value: orderValue,
            product_category: String(order.product_category),
            order_hour: orderHour,
            payment_method: order.payment_method as 'COD' | 'Prepaid' | 'Token_COD',
            address_completeness: Number(order.address_completeness),
            phone_verified: Boolean(order.phone_verified),
            delivery_distance_km: Number(order.delivery_distance_km),
            courier_service: String(order.courier_service),
            confirmation_response: response,
          },
          settings
        );

        const updateResult = applyConfirmationRiskUpdate(
          priorProb,
          modelUpdated.rto_probability,
          'whatsapp_confirmation',
          response,
          settings
        );

        const updatedProb = updateResult.updated_probability;
        const updatedScore = Math.max(0, Math.min(100, Math.round(updatedProb * 100)));
        const updatedBand = getRiskBand(updatedProb, settings);
        const updatedActionEval = evaluateDispatchActions(
          orderValue,
          updatedProb,
          settings,
          order.payment_method as 'COD' | 'Prepaid' | 'Token_COD'
        );
        const recommendedAfter =
          response === 'declined' ? 'hold_manual_review' : updatedActionEval.recommended_action;
        const nextStatus: OrderStatus = response === 'confirmed' ? 'Confirmed' : 'Held';
        const nowIso = new Date().toISOString();

        db.exec('BEGIN TRANSACTION;');
        try {
          db.prepare(`
            INSERT INTO interventions (
              order_id, channel, message_preview, response, intervention_cost,
              prior_risk_prob, updated_risk_prob, prior_action, updated_action,
              assumption_note, is_simulated, provider, provider_message_id,
              delivery_status, recipient_phone, raw_webhook_json, created_at
            ) VALUES (?, 'whatsapp_confirmation', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'read', ?, ?, ?)
          `).run(
            targetOrderId,
            `[INBOUND WHATSAPP REPLY] ${evt.replyText}`,
            response,
            settings.whatsapp_cost,
            priorProb,
            updatedProb,
            String(order.recommended_action),
            recommendedAfter,
            `Real customer WhatsApp reply (${evt.provider}) processed via webhook.`,
            evt.provider,
            evt.providerMessageId || null,
            normalizeWhatsAppPhone(evt.fromPhoneDigits),
            JSON.stringify(evt.raw),
            nowIso
          );

          db.prepare(`
            UPDATE orders SET
              confirmation_response = ?,
              dispatch_risk = ?,
              dispatch_risk_score = ?,
              risk_band = ?,
              recommended_action = ?,
              actual_action = 'whatsapp_confirmation',
              order_status = ?,
              prediction_explanation = ?,
              financial_calculations_json = ?
            WHERE order_id = ?
          `).run(
            response,
            updatedProb,
            updatedScore,
            updatedBand,
            recommendedAfter,
            nextStatus,
            modelUpdated.explanation,
            JSON.stringify(updatedActionEval),
            targetOrderId
          );

          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }

        processed.push({
          kind: 'reply',
          order_id: targetOrderId,
          decision: response,
          applied: true,
          updated_risk_score: updatedScore,
          order_status: nextStatus,
        });
      }

      return res.json({ received: true, events_processed: processed.length, processed });
    } catch (err) {
      return sendError(res, 500, 'WHATSAPP_WEBHOOK_ERROR', (err as Error).message);
    }
  });

  // -------------------------------------------------------------------------
  // 6. SAVINGS SIMULATOR
  // -------------------------------------------------------------------------
  app.post('/api/simulator/run', (req, res) => {
    try {
      const parsed = SimulatorRunSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid simulator parameters.', parsed.error.flatten());
      }
      const db = getDb();
      const settings = getSellerSettings(db);

      const baseOrders = db
        .prepare(
          `SELECT order_id, order_value, payment_method, checkout_risk, dispatch_risk
           FROM orders`
        )
        .all() as unknown as BaseOrderForSimulation[];

      const result = runSavingsSimulation(baseOrders, parsed.data, settings);
      return res.json(result);
    } catch (err) {
      return sendError(res, 500, 'SIMULATOR_ERROR', (err as Error).message);
    }
  });

  // -------------------------------------------------------------------------
  // 7. SELLER SETTINGS
  // -------------------------------------------------------------------------
  app.get('/api/settings', (_req, res) => {
    try {
      const db = getDb();
      res.json(getSellerSettings(db));
    } catch (err) {
      sendError(res, 500, 'SETTINGS_FETCH_ERROR', (err as Error).message);
    }
  });

  app.put('/api/settings', (req, res) => {
    try {
      const parsed = SettingsUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid seller settings.', parsed.error.flatten());
      }
      const db = getDb();
      const updated = updateSellerSettings(db, parsed.data);
      return res.json(updated);
    } catch (err) {
      return sendError(res, 500, 'SETTINGS_UPDATE_ERROR', (err as Error).message);
    }
  });

  app.post('/api/settings/reset', (_req, res) => {
    try {
      const db = getDb();
      const reset = resetSellerSettings(db);
      return res.json(reset);
    } catch (err) {
      return sendError(res, 500, 'SETTINGS_RESET_ERROR', (err as Error).message);
    }
  });

  // -------------------------------------------------------------------------
  // 8. MODEL INTELLIGENCE REPORT
  // -------------------------------------------------------------------------
  app.get('/api/model/metrics', (_req, res) => {
    try {
      const model = getLoadedModel();
      return res.json({
        trained_at: model.trained_at,
        random_seed: model.random_seed,
        dataset_summary: model.dataset_summary,
        honesty_disclosure:
          'This model was trained and evaluated using synthetic data. Performance metrics and savings estimates are for demonstration only and do not establish real-world accuracy.',
        checkout: {
          stage: 'checkout',
          selected_model: model.checkout.report.selected_model,
          logistic_regression: model.checkout.report.logistic_regression,
          gbdt_main: model.checkout.report.gbdt_main,
          features_used: model.checkout.report.features_used,
        },
        dispatch: {
          stage: 'dispatch',
          selected_model: model.dispatch.report.selected_model,
          logistic_regression: model.dispatch.report.logistic_regression,
          gbdt_main: model.dispatch.report.gbdt_main,
          features_used: model.dispatch.report.features_used,
        },
      });
    } catch (err) {
      const msg = (err as Error).message;
      const status = msg.startsWith('MODEL_NOT_TRAINED') ? 503 : 500;
      return sendError(res, status, 'MODEL_METRICS_ERROR', msg);
    }
  });

  app.get('/api/model/feature-importance', (_req, res) => {
    try {
      const model = getLoadedModel();
      return res.json({
        checkout: model.checkout.report.feature_importance,
        dispatch: model.dispatch.report.feature_importance,
      });
    } catch (err) {
      return sendError(res, 500, 'FEATURE_IMPORTANCE_ERROR', (err as Error).message);
    }
  });

  app.get('/api/model/calibration', (_req, res) => {
    try {
      const model = getLoadedModel();
      return res.json({
        checkout: model.checkout.report.calibration_curve,
        dispatch: model.dispatch.report.calibration_curve,
      });
    } catch (err) {
      return sendError(res, 500, 'CALIBRATION_ERROR', (err as Error).message);
    }
  });

  app.post('/api/model/retrain', (_req, res) => {
    try {
      const records = generateSyntheticDataset(SYNTHETIC_ORDER_COUNT, SYNTHETIC_SEED);
      const artifact = trainAllModels(records, SYNTHETIC_SEED);
      saveModelArtifact(artifact, getDefaultModelPath());
      setLoadedModel(artifact);
      return res.json({
        status: 'retrained',
        trained_at: artifact.trained_at,
        checkout_roc_auc: artifact.checkout.report.gbdt_main.roc_auc,
        dispatch_roc_auc: artifact.dispatch.report.gbdt_main.roc_auc,
      });
    } catch (err) {
      return sendError(res, 500, 'RETRAIN_ERROR', (err as Error).message);
    }
  });

  // -------------------------------------------------------------------------
  // 9. SAFEDROP AI — SELLER ASSISTANT CHATBOT
  // -------------------------------------------------------------------------
  app.get('/api/assistant/status', (req, res) => {
    try {
      const sellerId = resolveAuthenticatedSellerId(req);
      const waStatus = getWhatsAppPublicStatus();
      return res.json({
        configured: isGeminiConfigured(),
        model: getActiveGeminiModel(),
        seller: { ...DEFAULT_SELLER_PROFILE, seller_id: sellerId },
        connected_data_sources: [
          'Orders & Delivery Status (SQLite — Demo + Live Orders)',
          'Checkout & Dispatch RTO Risk Engine (ML Predictions & Drivers)',
          'Expected-Loss Action & ProofPay What-If Simulators',
          'Courier, City & Category RTO Hotspots',
          'Customer Risk Profiles & Repeat RTO History',
          'Sales & Category Analytics',
          'Seller Economics & Settings',
          ...(waStatus.live_enabled
            ? [`Live WhatsApp Messaging (${waStatus.provider.toUpperCase()})`]
            : []),
        ],
        unavailable_data_sources: [
          'SKU Product Catalog & Stock / Inventory Quantities',
          'Custom Store Refund & Return Policy Text',
          ...(waStatus.live_enabled ? [] : ['Live Customer SMS / WhatsApp Transmission']),
        ],
      });
    } catch (err) {
      if ((err as Error).message === 'SELLER_AUTH_MISMATCH') {
        return sendError(
          res,
          403,
          'AUTHORIZATION_DENIED',
          'Access denied: you are only authorized to access your own seller account.'
        );
      }
      return sendError(res, 500, 'ASSISTANT_STATUS_ERROR', (err as Error).message);
    }
  });

  app.get('/api/assistant/conversations', (req, res) => {
    try {
      const sellerId = resolveAuthenticatedSellerId(req);
      const db = getDb();
      const conversations = listSellerConversations(db, sellerId);
      return res.json({ conversations });
    } catch (err) {
      if ((err as Error).message === 'SELLER_AUTH_MISMATCH') {
        return sendError(
          res,
          403,
          'AUTHORIZATION_DENIED',
          'Access denied: cross-seller conversation access is prohibited.'
        );
      }
      return sendError(res, 500, 'CONVERSATIONS_LIST_ERROR', (err as Error).message);
    }
  });

  app.get('/api/assistant/conversations/:conversation_id', (req, res) => {
    try {
      const sellerId = resolveAuthenticatedSellerId(req);
      const db = getDb();
      const messages = getConversationMessages(db, sellerId, req.params.conversation_id);
      if (!messages) {
        return sendError(
          res,
          404,
          'CONVERSATION_NOT_FOUND',
          'Conversation was not found for your seller account.'
        );
      }
      return res.json({
        conversation_id: req.params.conversation_id,
        messages,
      });
    } catch (err) {
      if ((err as Error).message === 'SELLER_AUTH_MISMATCH') {
        return sendError(
          res,
          403,
          'AUTHORIZATION_DENIED',
          'Access denied: cross-seller conversation access is prohibited.'
        );
      }
      return sendError(res, 500, 'CONVERSATION_FETCH_ERROR', (err as Error).message);
    }
  });

  app.delete('/api/assistant/conversations/:conversation_id', (req, res) => {
    try {
      const sellerId = resolveAuthenticatedSellerId(req);
      const db = getDb();
      const result = db
        .prepare('DELETE FROM assistant_conversations WHERE conversation_id = ? AND seller_id = ?')
        .run(req.params.conversation_id, sellerId);
      if (result.changes === 0) {
        return sendError(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
      }
      return res.json({ deleted: true, conversation_id: req.params.conversation_id });
    } catch (err) {
      if ((err as Error).message === 'SELLER_AUTH_MISMATCH') {
        return sendError(res, 403, 'AUTHORIZATION_DENIED', 'Access denied.');
      }
      return sendError(res, 500, 'CONVERSATION_DELETE_ERROR', (err as Error).message);
    }
  });

  app.post('/api/assistant/chat', async (req, res) => {
    try {
      const sellerId = resolveAuthenticatedSellerId(req);
      const parsed = AssistantChatSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid chat message payload.',
          parsed.error.flatten()
        );
      }

      // Block explicit body-level attempts to target a different seller_id
      if (parsed.data.seller_id && parsed.data.seller_id !== sellerId) {
        return sendError(
          res,
          403,
          'AUTHORIZATION_DENIED',
          'Access denied: SafeDrop AI can only access data for the authenticated seller account.'
        );
      }

      const rateKey = `${sellerId}:${req.ip ?? 'local'}`;
      if (!checkAssistantRateLimit(rateKey)) {
        return sendError(
          res,
          429,
          'ASSISTANT_RATE_LIMITED',
          'Too many messages sent in a short time. Please wait a moment before sending another question.',
          { retryable: true }
        );
      }

      const db = getDb();
      const result = await runAssistantChatTurn({
        db,
        sellerId,
        message: parsed.data.message,
        conversationId: parsed.data.conversation_id,
        geminiAdapter: options?.geminiAdapter,
      });

      return res.json(result);
    } catch (err) {
      if ((err as Error).message === 'SELLER_AUTH_MISMATCH') {
        return sendError(
          res,
          403,
          'AUTHORIZATION_DENIED',
          'Access denied: you are only authorized to access your own seller account.'
        );
      }
      if (err instanceof GeminiServiceError) {
        return sendError(res, err.httpStatus, err.code, err.message, {
          retryable: err.retryable,
        });
      }
      const msg = (err as Error).message;
      if (msg.startsWith('CONVERSATION_NOT_FOUND')) {
        return sendError(res, 404, 'CONVERSATION_NOT_FOUND', msg);
      }
      return sendError(
        res,
        500,
        'ASSISTANT_CHAT_ERROR',
        'SafeDrop AI encountered an unexpected error. Please retry.',
        { retryable: true }
      );
    }
  });

  app.post('/api/assistant/actions/confirm', (req, res) => {
    try {
      const sellerId = resolveAuthenticatedSellerId(req);
      const parsed = AssistantConfirmActionSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid action confirmation payload.',
          parsed.error.flatten()
        );
      }

      const db = getDb();
      const outcome = resolvePendingAction({
        db,
        sellerId,
        actionId: parsed.data.action_id,
        confirmed: parsed.data.confirmed,
      });
      return res.json(outcome);
    } catch (err) {
      if ((err as Error).message === 'SELLER_AUTH_MISMATCH') {
        return sendError(res, 403, 'AUTHORIZATION_DENIED', 'Access denied.');
      }
      const msg = (err as Error).message;
      if (msg.startsWith('ACTION_NOT_FOUND') || msg.startsWith('ORDER_NOT_FOUND')) {
        return sendError(res, 404, 'ACTION_NOT_FOUND', msg);
      }
      if (msg.startsWith('ACTION_ALREADY_RESOLVED') || msg.startsWith('ACTION_EXPIRED')) {
        return sendError(res, 409, 'ACTION_INVALID_STATE', msg);
      }
      return sendError(res, 500, 'ACTION_CONFIRM_ERROR', msg);
    }
  });

  // 404 for unknown API routes
  app.use('/api', (_req, res) => {
    sendError(res, 404, 'API_NOT_FOUND', 'Requested API endpoint does not exist.');
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const port = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[SafeDrop] Full-stack server running on http://0.0.0.0:${port}`);
  });
}

// Only auto-listen when executed directly (not when imported by unit tests)
const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('[SafeDrop] Fatal server startup error:', err);
    process.exit(1);
  });
}
