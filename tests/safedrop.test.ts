import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.ts';
import {
  CHECKOUT_FEATURES,
  DISPATCH_FEATURES,
  predictCheckoutRisk,
  predictDispatchRisk,
} from '../server/mlEngine.ts';
import {
  DEFAULT_SELLER_SETTINGS,
  evaluateDispatchActions,
  simulateProofPayCheckout,
} from '../server/decisionEngine.ts';
import { getLoadedModel } from '../server/db.ts';
import type { SellerSettings } from '../server/types.ts';

let server: http.Server;
let baseUrl: string;

async function apiFetch<T = unknown>(
  urlPath: string,
  options?: { method?: string; body?: unknown }
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options?.method ?? 'GET',
    headers: options?.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // non-json response (e.g. CSV)
  }
  return { status: res.status, data: data as T };
}

const TEST_SETTINGS: SellerSettings = {
  id: 1,
  ...DEFAULT_SELLER_SETTINGS,
  updated_at: new Date().toISOString(),
};

before(async () => {
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('SafeDrop Core ML, Expected-Loss, and API Verification', () => {
  it('1. Enforces strict feature isolation (no dispatch features in checkout; no outcome leakage in dispatch)', () => {
    const dispatchOnly = [
      'address_completeness',
      'phone_verified',
      'delivery_distance_km',
      'courier_risk_prior',
      'confirmation_signal',
    ];
    for (const f of dispatchOnly) {
      assert.equal(
        (CHECKOUT_FEATURES as readonly string[]).includes(f),
        false,
        `Checkout model must NOT use dispatch-only feature: ${f}`
      );
    }

    const forbiddenOutcomeFeatures = ['actual_outcome', 'rto_label', 'order_status', 'delivered'];
    for (const f of forbiddenOutcomeFeatures) {
      assert.equal(
        (DISPATCH_FEATURES as readonly string[]).includes(f),
        false,
        `Dispatch model must NOT use outcome feature: ${f}`
      );
    }
  });

  it('2. Checkout & Dispatch predictions produce valid [0,1] probabilities and [0,100] risk scores', () => {
    const model = getLoadedModel();

    const trustedCheckout = predictCheckoutRisk(
      model,
      {
        customer_tenure_days: 520,
        prev_cod_orders: 10,
        prev_successful_deliveries: 10,
        prev_rto_count: 0,
        city: 'Pune',
        pincode: '411038',
        order_value: 1599,
        product_category: 'Beauty & Personal Care',
        order_hour: 13,
        payment_method: 'COD',
      },
      TEST_SETTINGS
    );

    const riskyCheckout = predictCheckoutRisk(
      model,
      {
        customer_tenure_days: 2,
        prev_cod_orders: 3,
        prev_successful_deliveries: 0,
        prev_rto_count: 3,
        city: 'Patna',
        pincode: '800014',
        order_value: 6999,
        product_category: 'Electronics & Accessories',
        order_hour: 2,
        payment_method: 'COD',
      },
      TEST_SETTINGS
    );

    for (const pred of [trustedCheckout, riskyCheckout]) {
      assert.ok(pred.rto_probability >= 0 && pred.rto_probability <= 1);
      assert.ok(pred.risk_score >= 0 && pred.risk_score <= 100);
      assert.ok(pred.explanation.length > 10);
      assert.ok(pred.top_factors.length > 0);
    }

    assert.ok(
      riskyCheckout.rto_probability > trustedCheckout.rto_probability + 0.25,
      'Risky buyer must have substantially higher predicted checkout RTO risk than trusted repeat buyer'
    );

    const riskyDispatch = predictDispatchRisk(
      model,
      {
        customer_tenure_days: 2,
        prev_cod_orders: 3,
        prev_successful_deliveries: 0,
        prev_rto_count: 3,
        city: 'Patna',
        pincode: '800014',
        order_value: 6999,
        product_category: 'Electronics & Accessories',
        order_hour: 2,
        payment_method: 'COD',
        address_completeness: 0.25,
        phone_verified: false,
        delivery_distance_km: 920,
        courier_service: 'Shadowfax',
        confirmation_response: 'none',
      },
      TEST_SETTINGS
    );

    assert.ok(riskyDispatch.rto_probability >= 0 && riskyDispatch.rto_probability <= 1);
    assert.ok(riskyDispatch.risk_score >= 0 && riskyDispatch.risk_score <= 100);
  });

  it('3. Expected-loss action engine always selects the action with the strictly lowest expected loss', () => {
    const testCases = [
      { value: 1200, prob: 0.06 },
      { value: 2499, prob: 0.35 },
      { value: 4999, prob: 0.68 },
      { value: 1100, prob: 0.91 },
    ];

    for (const tc of testCases) {
      const res = evaluateDispatchActions(tc.value, tc.prob, TEST_SETTINGS, 'COD');
      assert.equal(res.actions.length, 4);
      const recommended = res.actions.filter((a) => a.is_recommended);
      assert.equal(recommended.length, 1);
      const minLoss = Math.min(...res.actions.map((a) => a.expected_loss));
      assert.equal(
        recommended[0].expected_loss,
        minLoss,
        `Recommended action ${recommended[0].action} must equal min expected loss ${minLoss}`
      );
      assert.equal(res.recommended_action, recommended[0].action);
    }
  });

  it('4. ProofPay discount optimizer computes bounded discounts and accurate payable amounts', () => {
    const model = getLoadedModel();
    const input = {
      customer_tenure_days: 10,
      prev_cod_orders: 1,
      prev_successful_deliveries: 0,
      prev_rto_count: 1,
      city: 'Jaipur',
      pincode: '302015',
      order_value: 3499,
      product_category: 'Fashion & Apparel',
      order_hour: 23,
      payment_method: 'COD' as const,
    };
    const pred = predictCheckoutRisk(model, input, TEST_SETTINGS);
    const sim = simulateProofPayCheckout(input, pred, TEST_SETTINGS);

    assert.ok(sim.optimal_discount_amount >= 0 && sim.optimal_discount_amount <= TEST_SETTINGS.max_prepaid_discount);
    assert.equal(sim.options.length, 4);
    const recCount = sim.options.filter((o) => o.is_recommended).length;
    assert.equal(recCount, 1);

    const tokenOpt = sim.options.find((o) => o.option === 'token_advance')!;
    assert.equal(tokenOpt.token_amount + tokenOpt.remaining_cod_amount, input.order_value);
  });

  it('5. Places real order into SQLite, verifies dashboard & orders list, and simulates adaptive confirmation', async () => {
    const beforeDash = await apiFetch<{ total_orders: number }>('/api/dashboard/summary');
    assert.equal(beforeDash.status, 200);
    assert.ok(beforeDash.data.total_orders >= 5000);

    const createRes = await apiFetch<{
      order_id: string;
      dispatch_prediction: { risk_score: number };
    }>('/api/checkout/place-order', {
      method: 'POST',
      body: {
        customer_name: 'Test Buyer Demo',
        customer_phone: '+91 98111 22334',
        customer_tenure_days: 3,
        prev_cod_orders: 2,
        prev_successful_deliveries: 0,
        prev_rto_count: 2,
        city: 'Patna',
        pincode: '800014',
        order_value: 4499,
        product_category: 'Electronics & Accessories',
        order_hour: 1,
        payment_method: 'COD',
        address_completeness: 0.35,
        phone_verified: false,
        courier_service: 'Ecom Express',
        selected_payment_option: 'cod_normal',
        discount_applied: 0,
        token_paid: 0,
      },
    });
    assert.equal(createRes.status, 201);
    const orderId = createRes.data.order_id;
    assert.ok(orderId.startsWith('SD-'));

    const afterDash = await apiFetch<{ total_orders: number }>('/api/dashboard/summary');
    assert.equal(afterDash.data.total_orders, beforeDash.data.total_orders + 1);

    // Simulate WhatsApp Confirmed response
    const simConf = await apiFetch<{
      is_simulated: boolean;
      before: { risk_score: number };
      after: { risk_score: number; order_status: string };
      message_preview: string;
    }>(`/api/orders/${encodeURIComponent(orderId)}/simulate-confirmation`, {
      method: 'POST',
      body: { channel: 'whatsapp_confirmation', response: 'confirmed' },
    });
    assert.equal(simConf.status, 200);
    assert.equal(simConf.data.is_simulated, true);
    assert.ok(simConf.data.message_preview.includes('SIMULATED'));
    assert.ok(
      simConf.data.after.risk_score < simConf.data.before.risk_score,
      'Confirmed response must decrease dispatch risk score'
    );
    assert.equal(simConf.data.after.order_status, 'Confirmed');

    // Verify persistence in GET /api/orders/:id
    const detail = await apiFetch<{ interventions: unknown[]; order: { confirmation_response: string } }>(
      `/api/orders/${encodeURIComponent(orderId)}`
    );
    assert.equal(detail.status, 200);
    assert.equal(detail.data.order.confirmation_response, 'confirmed');
    assert.ok(detail.data.interventions.length >= 1);
  });

  it('6. Savings simulator uses identical base dataset across all 3 scenarios and prevents double-counting', async () => {
    const simRes = await apiFetch<{
      is_simulated: boolean;
      base_order_count: number;
      scenarios: { scenario_id: string; total_orders: number; rto_rate: number; net_savings: number }[];
      tradeoff_curve: unknown[];
    }>('/api/simulator/run', {
      method: 'POST',
      body: {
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
      },
    });
    assert.equal(simRes.status, 200);
    assert.equal(simRes.data.is_simulated, true);
    assert.equal(simRes.data.scenarios.length, 3);

    const [s1, s2, s3] = simRes.data.scenarios;
    assert.equal(s1.total_orders, simRes.data.base_order_count);
    assert.equal(s2.total_orders, simRes.data.base_order_count);
    assert.equal(s3.total_orders, simRes.data.base_order_count);
    assert.ok(s3.rto_rate <= s2.rto_rate && s2.rto_rate <= s1.rto_rate);
    assert.ok(simRes.data.tradeoff_curve.length >= 5);
  });

  it('7. CSV dry-run validation detects missing fields, bad numbers, invalid pincodes, and duplicates', async () => {
    const csv = [
      'order_id,customer_name,order_value,product_category,payment_method,city,pincode',
      'SD-TEST-CSV-1,Valid Buyer,1999,Footwear,COD,Pune,411038',
      'SD-TEST-CSV-1,Duplicate ID,1499,Footwear,COD,Pune,411038',
      'SD-TEST-CSV-2,,not_a_number,Footwear,COD,Delhi,1100',
    ].join('\n');

    const res = await apiFetch<{
      valid_count: number;
      rejected_count: number;
      rejected_rows: { row_number: number; reasons: string[] }[];
    }>('/api/orders/import', {
      method: 'POST',
      body: { csv_text: csv, dry_run: true },
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.valid_count, 1);
    assert.equal(res.data.rejected_count, 2);
    assert.ok(res.data.rejected_rows[0].reasons.some((r) => r.toLowerCase().includes('duplicate')));
    assert.ok(res.data.rejected_rows[1].reasons.some((r) => r.toLowerCase().includes('pincode')));
  });

  it('8. Sends prepaid payment request message to customer and confirms non-COD order cleanly', async () => {
    const prevProvider = process.env.WHATSAPP_PROVIDER;
    process.env.WHATSAPP_PROVIDER = 'simulated';
    try {
    const createRes = await apiFetch<{ order_id: string }>('/api/checkout/place-order', {
      method: 'POST',
      body: {
        customer_name: 'Prepaid Prompt Test',
        customer_phone: '+91 98222 33445',
        customer_tenure_days: 5,
        prev_cod_orders: 1,
        prev_successful_deliveries: 0,
        prev_rto_count: 1,
        city: 'Patna',
        pincode: '800014',
        order_value: 2999,
        product_category: 'Fashion & Apparel',
        order_hour: 22,
        payment_method: 'COD',
        address_completeness: 0.45,
        phone_verified: false,
        courier_service: 'Delhivery',
        selected_payment_option: 'cod_normal',
        discount_applied: 0,
        token_paid: 0,
      },
    });
    assert.equal(createRes.status, 201);
    const orderId = createRes.data.order_id;

    const confirmRes = await apiFetch<{
      order_id: string;
      payment_method: string;
      prepaid_required: boolean;
      payable_now: number;
      order_status: string;
      message_sent: string;
      updated_risk_score: number;
    }>(`/api/orders/${encodeURIComponent(orderId)}/send-prepaid-confirm`, {
      method: 'POST',
      body: {
        selected_payment_option: 'prepaid_discount',
        discount_applied: 100,
        token_paid: 0,
      },
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.data.payment_method, 'Prepaid');
    assert.equal(confirmRes.data.prepaid_required, true);
    assert.equal(confirmRes.data.payable_now, 2899);
    assert.equal(confirmRes.data.order_status, 'Confirmed');
    assert.ok(confirmRes.data.message_sent.includes('Prepaid'));
    assert.ok(confirmRes.data.updated_risk_score <= 25);

    const detail = await apiFetch<{
      order: { order_status: string; payment_method: string; confirmation_response: string };
      interventions: { message_preview: string }[];
    }>(`/api/orders/${encodeURIComponent(orderId)}`);
    assert.equal(detail.data.order.order_status, 'Confirmed');
    assert.equal(detail.data.order.payment_method, 'Prepaid');
    assert.equal(detail.data.order.confirmation_response, 'confirmed');
    assert.ok(detail.data.interventions.length >= 1);
    } finally {
      if (prevProvider !== undefined) process.env.WHATSAPP_PROVIDER = prevProvider;
      else delete process.env.WHATSAPP_PROVIDER;
    }
  });
});
