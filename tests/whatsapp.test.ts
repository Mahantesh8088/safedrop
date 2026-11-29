import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.ts';
import { getDb } from '../server/db.ts';
import {
  normalizeWhatsAppPhone,
  resolveSafeRecipientPhone,
  verifyMetaWebhookSignature,
} from '../server/whatsappClient.ts';

async function startServer(whatsappFetchImpl?: typeof fetch) {
  const app = createApp({ whatsappFetchImpl });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

const TEST_LIVE_ORDER_ID = 'SD-WA-LIVE-901';
const TEST_SYNTH_ORDER_ID = 'SD-WA-SYNTH-902';

before(() => {
  const db = getDb();
  db.prepare(
    `INSERT OR REPLACE INTO customers (
      customer_id, seller_id, customer_name, customer_phone, customer_cohort,
      customer_tenure_days, prev_cod_orders, prev_successful_deliveries, prev_rto_count,
      city, state, pincode, phone_verified, created_at
    ) VALUES (?, 'seller_kora_studio', ?, ?, 'moderate', 30, 1, 1, 0, 'Jaipur', 'Rajasthan', '302015', 1, '2026-11-28T10:00:00.000Z')`
  ).run('CUST-WA-901', 'Riya Sharma', '+91 98765 11122');

  db.prepare(
    `INSERT OR REPLACE INTO orders (
      order_id, seller_id, customer_id, customer_name, customer_phone, order_timestamp,
      order_value, product_category, payment_method, customer_tenure_days,
      prev_cod_orders, prev_successful_deliveries, prev_rto_count,
      city, state, city_tier, pincode, address_completeness, phone_verified,
      delivery_distance_km, courier_service, confirmation_response,
      checkout_risk, checkout_risk_score, dispatch_risk, dispatch_risk_score,
      risk_band, recommended_action, actual_action, order_status, actual_outcome,
      rto_label, prediction_explanation, financial_calculations_json,
      discount_applied, token_paid, is_synthetic
    ) VALUES (
      ?, 'seller_kora_studio', 'CUST-WA-901', 'Riya Sharma', '+91 98765 11122',
      '2026-11-28T10:00:00.000Z', 2999, 'Fashion & Apparel', 'COD', 30,
      1, 1, 0, 'Jaipur', 'Rajasthan', 2, '302015', 0.65, 1,
      480, 'Delhivery', 'none', 0.55, 55, 0.62, 62,
      'High', 'whatsapp_confirmation', 'pending', 'Pending', 'Pending',
      0, 'High risk', '{}', 0, 0, 0
    )`
  ).run(TEST_LIVE_ORDER_ID);

  db.prepare(
    `INSERT OR REPLACE INTO orders (
      order_id, seller_id, customer_id, customer_name, customer_phone, order_timestamp,
      order_value, product_category, payment_method, customer_tenure_days,
      prev_cod_orders, prev_successful_deliveries, prev_rto_count,
      city, state, city_tier, pincode, address_completeness, phone_verified,
      delivery_distance_km, courier_service, confirmation_response,
      checkout_risk, checkout_risk_score, dispatch_risk, dispatch_risk_score,
      risk_band, recommended_action, actual_action, order_status, actual_outcome,
      rto_label, prediction_explanation, financial_calculations_json,
      discount_applied, token_paid, is_synthetic
    ) VALUES (
      ?, 'seller_kora_studio', 'CUST-WA-901', 'Synthetic Buyer', '+91 90000 12345',
      '2026-11-28T10:00:00.000Z', 2499, 'Fashion & Apparel', 'COD', 10,
      0, 0, 0, 'Patna', 'Bihar', 3, '800014', 0.45, 0,
      850, 'Ecom Express', 'none', 0.60, 60, 0.71, 71,
      'High', 'phone_call', 'pending', 'Pending', 'Pending',
      0, 'High risk', '{}', 0, 0, 1
    )`
  ).run(TEST_SYNTH_ORDER_ID);
});

after(() => {
  const db = getDb();
  db.prepare('DELETE FROM orders WHERE order_id IN (?, ?)').run(TEST_LIVE_ORDER_ID, TEST_SYNTH_ORDER_ID);
  db.prepare('DELETE FROM customers WHERE customer_id = ?').run('CUST-WA-901');
});

test('1. Phone normalization and synthetic-order live WhatsApp safety guard work as expected', () => {
  assert.equal(normalizeWhatsAppPhone('+91 98204 51290'), '919820451290');
  assert.equal(normalizeWhatsAppPhone('09820451290'), '919820451290');
  assert.equal(normalizeWhatsAppPhone('9820451290'), '919820451290');

  const prevTestRecipient = process.env.WHATSAPP_SAFE_TEST_RECIPIENT;
  process.env.WHATSAPP_SAFE_TEST_RECIPIENT = '';
  try {
    const blocked = resolveSafeRecipientPhone({
      orderPhone: '+91 90000 12345',
      isSynthetic: true,
      provider: 'meta',
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.code, 'SYNTHETIC_PHONE_BLOCKED');

    const overridden = resolveSafeRecipientPhone({
      orderPhone: '+91 90000 12345',
      isSynthetic: true,
      overridePhone: '+91 98111 00000',
      provider: 'meta',
    });
    assert.equal(overridden.ok, true);
    if (overridden.ok) {
      assert.equal(overridden.recipientDigits, '919811100000');
      assert.equal(overridden.routedToTestRecipient, true);
    }
  } finally {
    if (prevTestRecipient !== undefined) process.env.WHATSAPP_SAFE_TEST_RECIPIENT = prevTestRecipient;
    else delete process.env.WHATSAPP_SAFE_TEST_RECIPIENT;
  }
});

test('2. Live Meta WhatsApp outbound send, status receipt webhook, and inbound CONFIRM reply re-score order', async () => {
  const envBackup = {
    WHATSAPP_PROVIDER: process.env.WHATSAPP_PROVIDER,
    WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
    WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    WHATSAPP_SAFE_TEST_RECIPIENT: process.env.WHATSAPP_SAFE_TEST_RECIPIENT,
  };

  process.env.WHATSAPP_PROVIDER = 'meta';
  process.env.WHATSAPP_ACCESS_TOKEN = 'test_meta_token';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
  process.env.WHATSAPP_APP_SECRET = 'test_meta_secret_key';
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'verify_tok_123';
  process.env.WHATSAPP_SAFE_TEST_RECIPIENT = '';

  let calledUrl = '';
  let calledBody: Record<string, unknown> = {};
  const mockFetch: typeof fetch = async (input, init) => {
    calledUrl = String(input);
    calledBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.test.001' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const srv = await startServer(mockFetch);
  try {
    // Verify /api/whatsapp/status reflects live Meta mode
    const stRes = await fetch(`${srv.baseUrl}/api/whatsapp/status`);
    const st = (await stRes.json()) as Record<string, unknown>;
    assert.equal(st.provider, 'meta');
    assert.equal(st.live_enabled, true);
    assert.equal(st.webhook_signature_enforced, true);

    // Verify synthetic order is safely blocked when no override or test recipient is set
    const synthBlocked = await fetch(
      `${srv.baseUrl}/api/orders/${TEST_SYNTH_ORDER_ID}/send-whatsapp`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'confirmation' }),
      }
    );
    assert.equal(synthBlocked.status, 400);
    const synthErr = (await synthBlocked.json()) as { error: { code: string } };
    assert.equal(synthErr.error.code, 'SYNTHETIC_PHONE_BLOCKED');

    // Send live Meta WhatsApp confirmation for real order
    const sendRes = await fetch(`${srv.baseUrl}/api/orders/${TEST_LIVE_ORDER_ID}/send-whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'confirmation' }),
    });
    assert.equal(sendRes.status, 200);
    const sendData = (await sendRes.json()) as Record<string, unknown>;
    assert.equal(sendData.provider, 'meta');
    assert.equal(sendData.is_simulated, false);
    assert.equal(sendData.provider_message_id, 'wamid.test.001');
    assert.equal(sendData.delivery_status, 'sent');
    assert.ok(calledUrl.includes('/1234567890/messages'));
    assert.equal(calledBody.to, '919876511122');

    // Meta GET webhook handshake verification
    const handshakeOk = await fetch(
      `${srv.baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify_tok_123&hub.challenge=CHAL999`
    );
    assert.equal(handshakeOk.status, 200);
    assert.equal(await handshakeOk.text(), 'CHAL999');

    // Tampered POST webhook signature must be rejected with 403
    const badWebhook = await fetch(`${srv.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
      },
      body: JSON.stringify({ entry: [] }),
    });
    assert.equal(badWebhook.status, 403);

    // Valid Meta webhook: delivery receipt ('delivered') + customer button reply ('CONFIRM_<orderId>')
    const webhookPayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [{ id: 'wamid.test.001', status: 'delivered' }],
                messages: [
                  {
                    id: 'wamid.reply.002',
                    from: '919876511122',
                    type: 'interactive',
                    interactive: {
                      type: 'button_reply',
                      button_reply: {
                        id: `CONFIRM_${TEST_LIVE_ORDER_ID}`,
                        title: 'Confirm Order',
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const sig =
      'sha256=' +
      crypto.createHmac('sha256', 'test_meta_secret_key').update(webhookPayload).digest('hex');
    assert.equal(verifyMetaWebhookSignature(webhookPayload, sig, 'test_meta_secret_key'), true);

    const webhookRes = await fetch(`${srv.baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': sig,
      },
      body: webhookPayload,
    });
    assert.equal(webhookRes.status, 200);
    const whData = (await webhookRes.json()) as {
      events_processed: number;
      processed: Record<string, unknown>[];
    };
    assert.equal(whData.events_processed, 2);
    assert.equal(whData.processed[0].delivery_status, 'delivered');
    assert.equal(whData.processed[1].decision, 'confirmed');
    assert.equal(whData.processed[1].order_status, 'Confirmed');

    // Verify order in SQLite was updated & risk decreased
    const db = getDb();
    const updatedOrder = db
      .prepare('SELECT order_status, confirmation_response, dispatch_risk_score FROM orders WHERE order_id = ?')
      .get(TEST_LIVE_ORDER_ID) as {
      order_status: string;
      confirmation_response: string;
      dispatch_risk_score: number;
    };
    assert.equal(updatedOrder.order_status, 'Confirmed');
    assert.equal(updatedOrder.confirmation_response, 'confirmed');
    assert.ok(updatedOrder.dispatch_risk_score < 62);
  } finally {
    Object.entries(envBackup).forEach(([k, v]) => {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    });
    await srv.close();
  }
});

test('3. Live Twilio WhatsApp outbound send and inbound CANCEL reply hold order', async () => {
  const envBackup = {
    WHATSAPP_PROVIDER: process.env.WHATSAPP_PROVIDER,
    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
    TWILIO_WHATSAPP_FROM: process.env.TWILIO_WHATSAPP_FROM,
  };

  process.env.WHATSAPP_PROVIDER = 'twilio';
  process.env.TWILIO_ACCOUNT_SID = 'AC_TEST_123';
  process.env.TWILIO_AUTH_TOKEN = '';
  // Wait: isTwilioConfigured checks TWILIO_AUTH_TOKEN; keep a token for send and test signed Twilio webhook
  process.env.TWILIO_AUTH_TOKEN = 'twilio_test_secret';
  process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+14155238886';

  const mockFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ sid: 'SM_TWILIO_001', status: 'queued' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });

  const srv = await startServer(mockFetch);
  try {
    const sendRes = await fetch(`${srv.baseUrl}/api/orders/${TEST_LIVE_ORDER_ID}/send-whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'confirmation' }),
    });
    assert.equal(sendRes.status, 200);
    const sendData = (await sendRes.json()) as Record<string, unknown>;
    assert.equal(sendData.provider, 'twilio');
    assert.equal(sendData.provider_message_id, 'SM_TWILIO_001');
    assert.equal(sendData.delivery_status, 'queued');

    // Compute valid Twilio X-Twilio-Signature for form-urlencoded webhook
    const params: Record<string, string> = {
      MessageSid: 'SM_INBOUND_002',
      From: 'whatsapp:+919876511122',
      Body: `CANCEL ${TEST_LIVE_ORDER_ID}`,
    };
    const webhookUrl = `${srv.baseUrl}/api/webhooks/whatsapp`;
    const sorted = Object.keys(params).sort();
    let sigBase = webhookUrl;
    for (const k of sorted) sigBase += k + params[k];
    const twilioSig = crypto.createHmac('sha1', 'twilio_test_secret').update(sigBase).digest('base64');

    const whRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': twilioSig,
      },
      body: new URLSearchParams(params).toString(),
    });
    assert.equal(whRes.status, 200);
    const whData = (await whRes.json()) as {
      processed: { decision: string; order_status: string }[];
    };
    assert.equal(whData.processed[0].decision, 'declined');
    assert.equal(whData.processed[0].order_status, 'Held');
  } finally {
    Object.entries(envBackup).forEach(([k, v]) => {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    });
    await srv.close();
  }
});
