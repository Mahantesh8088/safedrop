import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ModelArtifact,
  OrderStatus,
  SellerSettings,
  SyntheticOrderRecord,
} from './types.ts';
import {
  DEFAULT_SELLER_SETTINGS,
  evaluateDispatchActions,
} from './decisionEngine.ts';
import {
  getDefaultModelPath,
  loadModelArtifact,
  predictCheckoutRisk,
  predictDispatchRisk,
  saveModelArtifact,
  trainAllModels,
} from './mlEngine.ts';
import { generateSyntheticDataset, SYNTHETIC_ORDER_COUNT, SYNTHETIC_SEED } from './syntheticData.ts';

let dbInstance: DatabaseSync | null = null;
let cachedModelArtifact: ModelArtifact | null = null;

export function getDefaultDbPath(): string {
  const configured = process.env.SAFEDROP_DB_PATH
    ? path.resolve(process.cwd(), process.env.SAFEDROP_DB_PATH)
    : path.resolve(process.cwd(), 'data', 'safedrop.db');

  // Vercel serverless functions have a read-only filesystem outside /tmp
  const tmpDir = os.tmpdir();
  if (process.env.VERCEL === '1' && !configured.startsWith(tmpDir)) {
    const tmpDb = path.join(tmpDir, 'safedrop.db');
    if (!fs.existsSync(tmpDb) && fs.existsSync(configured)) {
      fs.copyFileSync(configured, tmpDb);
    }
    return tmpDb;
  }

  return configured;
}

export function getDb(customPath?: string): DatabaseSync {
  if (dbInstance && !customPath) return dbInstance;
  const dbPath = customPath ?? getDefaultDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  if (!customPath) dbInstance = db;
  return db;
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      customer_id TEXT PRIMARY KEY,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_cohort TEXT NOT NULL DEFAULT 'moderate',
      customer_tenure_days INTEGER NOT NULL DEFAULT 0,
      prev_cod_orders INTEGER NOT NULL DEFAULT 0,
      prev_successful_deliveries INTEGER NOT NULL DEFAULT 0,
      prev_rto_count INTEGER NOT NULL DEFAULT 0,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      pincode TEXT NOT NULL,
      phone_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seller_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      forward_shipping_cost REAL NOT NULL,
      return_shipping_cost REAL NOT NULL,
      handling_cost REAL NOT NULL,
      average_product_margin REAL NOT NULL,
      whatsapp_cost REAL NOT NULL,
      phone_call_cost REAL NOT NULL,
      manual_review_cost REAL NOT NULL,
      max_prepaid_discount REAL NOT NULL,
      low_risk_threshold REAL NOT NULL,
      high_risk_threshold REAL NOT NULL,
      whatsapp_effectiveness REAL NOT NULL,
      call_effectiveness REAL NOT NULL,
      customer_response_prob REAL NOT NULL,
      prepaid_conversion_response REAL NOT NULL,
      target_conversion_rate REAL NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      order_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      order_timestamp TEXT NOT NULL,
      order_value REAL NOT NULL,
      product_category TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      customer_tenure_days INTEGER NOT NULL,
      prev_cod_orders INTEGER NOT NULL,
      prev_successful_deliveries INTEGER NOT NULL,
      prev_rto_count INTEGER NOT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      city_tier INTEGER NOT NULL DEFAULT 2,
      pincode TEXT NOT NULL,
      address_completeness REAL NOT NULL,
      phone_verified INTEGER NOT NULL,
      delivery_distance_km REAL NOT NULL,
      courier_service TEXT NOT NULL,
      confirmation_response TEXT NOT NULL DEFAULT 'none',
      checkout_risk REAL NOT NULL,
      checkout_risk_score INTEGER NOT NULL,
      dispatch_risk REAL NOT NULL,
      dispatch_risk_score INTEGER NOT NULL,
      risk_band TEXT NOT NULL,
      recommended_action TEXT NOT NULL,
      actual_action TEXT NOT NULL DEFAULT 'pending',
      order_status TEXT NOT NULL,
      actual_outcome TEXT NOT NULL,
      rto_label INTEGER NOT NULL DEFAULT 0,
      prediction_explanation TEXT NOT NULL,
      financial_calculations_json TEXT NOT NULL,
      discount_applied REAL NOT NULL DEFAULT 0,
      token_paid REAL NOT NULL DEFAULT 0,
      is_synthetic INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
    );

    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      model_used TEXT NOT NULL,
      rto_probability REAL NOT NULL,
      risk_score INTEGER NOT NULL,
      risk_band TEXT NOT NULL,
      top_factors_json TEXT NOT NULL,
      explanation TEXT NOT NULL,
      recommended_action TEXT NOT NULL,
      expected_loss REAL NOT NULL,
      expected_savings REAL NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS interventions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      message_preview TEXT NOT NULL,
      response TEXT NOT NULL,
      intervention_cost REAL NOT NULL,
      prior_risk_prob REAL NOT NULL,
      updated_risk_prob REAL NOT NULL,
      prior_action TEXT NOT NULL,
      updated_action TEXT NOT NULL,
      assumption_note TEXT NOT NULL,
      is_simulated INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_orders_timestamp ON orders(order_timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_risk_band ON orders(risk_band);
    CREATE INDEX IF NOT EXISTS idx_orders_action ON orders(recommended_action);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(order_status);
    CREATE INDEX IF NOT EXISTS idx_orders_state ON orders(state);
    CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_predictions_order ON predictions(order_id);
    CREATE INDEX IF NOT EXISTS idx_interventions_order ON interventions(order_id);

    CREATE TABLE IF NOT EXISTS assistant_conversations (
      conversation_id TEXT PRIMARY KEY,
      seller_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assistant_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL,
      seller_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tools_used_json TEXT NOT NULL DEFAULT '[]',
      data_sources_json TEXT NOT NULL DEFAULT '[]',
      is_demo_data INTEGER NOT NULL DEFAULT 0,
      pending_action_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES assistant_conversations(conversation_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS assistant_pending_actions (
      action_id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      seller_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_order_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      resolved_at TEXT,
      FOREIGN KEY (conversation_id) REFERENCES assistant_conversations(conversation_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_asst_conv_seller ON assistant_conversations(seller_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_asst_msg_conv ON assistant_messages(conversation_id, id ASC);
    CREATE INDEX IF NOT EXISTS idx_asst_act_seller ON assistant_pending_actions(seller_id, status);
  `);

  // Safe additive migration: ensure seller_id column exists on orders, customers, and interventions
  const ensureSellerIdColumn = (tableName: 'orders' | 'customers' | 'interventions') => {
    const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === 'seller_id')) {
      db.exec(
        `ALTER TABLE ${tableName} ADD COLUMN seller_id TEXT NOT NULL DEFAULT 'seller_kora_studio';`
      );
    }
  };
  ensureSellerIdColumn('orders');
  ensureSellerIdColumn('customers');
  ensureSellerIdColumn('interventions');
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_customers_seller ON customers(seller_id);');

  // Safe additive migration: WhatsApp delivery tracking columns on interventions
  const interventionCols = db.prepare('PRAGMA table_info(interventions)').all() as { name: string }[];
  const ensureInterventionCol = (colName: string, sqlDef: string) => {
    if (!interventionCols.some((c) => c.name === colName)) {
      db.exec(`ALTER TABLE interventions ADD COLUMN ${colName} ${sqlDef};`);
    }
  };
  ensureInterventionCol('provider', "TEXT NOT NULL DEFAULT 'simulated'");
  ensureInterventionCol('provider_message_id', 'TEXT');
  ensureInterventionCol('delivery_status', "TEXT NOT NULL DEFAULT 'simulated'");
  ensureInterventionCol('recipient_phone', 'TEXT');
  ensureInterventionCol('raw_webhook_json', 'TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_interventions_provider_msg ON interventions(provider_message_id);');

  // Ensure default seller settings row exists
  const existing = db.prepare('SELECT id FROM seller_settings WHERE id = 1').get();
  if (!existing) {
    const now = new Date().toISOString();
    const s = DEFAULT_SELLER_SETTINGS;
    db.prepare(`
      INSERT INTO seller_settings (
        id, forward_shipping_cost, return_shipping_cost, handling_cost,
        average_product_margin, whatsapp_cost, phone_call_cost, manual_review_cost,
        max_prepaid_discount, low_risk_threshold, high_risk_threshold,
        whatsapp_effectiveness, call_effectiveness, customer_response_prob,
        prepaid_conversion_response, target_conversion_rate, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      s.forward_shipping_cost,
      s.return_shipping_cost,
      s.handling_cost,
      s.average_product_margin,
      s.whatsapp_cost,
      s.phone_call_cost,
      s.manual_review_cost,
      s.max_prepaid_discount,
      s.low_risk_threshold,
      s.high_risk_threshold,
      s.whatsapp_effectiveness,
      s.call_effectiveness,
      s.customer_response_prob,
      s.prepaid_conversion_response,
      s.target_conversion_rate,
      now
    );
  }
}

export function getSellerSettings(db: DatabaseSync): SellerSettings {
  const row = db.prepare('SELECT * FROM seller_settings WHERE id = 1').get() as unknown as SellerSettings;
  return row;
}

export function updateSellerSettings(
  db: DatabaseSync,
  patch: Partial<Omit<SellerSettings, 'id' | 'updated_at'>>
): SellerSettings {
  const current = getSellerSettings(db);
  const next: SellerSettings = {
    ...current,
    ...patch,
    id: 1,
    updated_at: new Date().toISOString(),
  };

  db.prepare(`
    UPDATE seller_settings SET
      forward_shipping_cost = ?,
      return_shipping_cost = ?,
      handling_cost = ?,
      average_product_margin = ?,
      whatsapp_cost = ?,
      phone_call_cost = ?,
      manual_review_cost = ?,
      max_prepaid_discount = ?,
      low_risk_threshold = ?,
      high_risk_threshold = ?,
      whatsapp_effectiveness = ?,
      call_effectiveness = ?,
      customer_response_prob = ?,
      prepaid_conversion_response = ?,
      target_conversion_rate = ?,
      updated_at = ?
    WHERE id = 1
  `).run(
    next.forward_shipping_cost,
    next.return_shipping_cost,
    next.handling_cost,
    next.average_product_margin,
    next.whatsapp_cost,
    next.phone_call_cost,
    next.manual_review_cost,
    next.max_prepaid_discount,
    next.low_risk_threshold,
    next.high_risk_threshold,
    next.whatsapp_effectiveness,
    next.call_effectiveness,
    next.customer_response_prob,
    next.prepaid_conversion_response,
    next.target_conversion_rate,
    next.updated_at
  );

  return getSellerSettings(db);
}

export function resetSellerSettings(db: DatabaseSync): SellerSettings {
  return updateSellerSettings(db, DEFAULT_SELLER_SETTINGS);
}

export function getLoadedModel(): ModelArtifact {
  if (cachedModelArtifact) return cachedModelArtifact;
  const loaded = loadModelArtifact();
  if (!loaded) {
    throw new Error(
      'MODEL_NOT_TRAINED: Trained SafeDrop risk models were not found. Run `npm run train` to train and calibrate the Checkout and Dispatch models before requesting predictions.'
    );
  }
  cachedModelArtifact = loaded;
  return loaded;
}

export function setLoadedModel(artifact: ModelArtifact): void {
  cachedModelArtifact = artifact;
}

export function seedDatabaseWithSyntheticData(
  db: DatabaseSync,
  artifact: ModelArtifact,
  records: SyntheticOrderRecord[],
  forceReseed: boolean = false
): { insertedOrders: number; insertedCustomers: number } {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM orders').get() as { cnt: number };
  if (countRow.cnt > 0 && !forceReseed) {
    return { insertedOrders: 0, insertedCustomers: 0 };
  }

  const settings = getSellerSettings(db);

  db.exec('BEGIN TRANSACTION;');
  try {
    if (forceReseed) {
      db.exec('DELETE FROM interventions; DELETE FROM predictions; DELETE FROM orders; DELETE FROM customers;');
    }

    const insertCustomer = db.prepare(`
      INSERT OR IGNORE INTO customers (
        customer_id, customer_name, customer_phone, customer_cohort,
        customer_tenure_days, prev_cod_orders, prev_successful_deliveries,
        prev_rto_count, city, state, pincode, phone_verified, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertOrder = db.prepare(`
      INSERT OR REPLACE INTO orders (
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
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1
      )
    `);

    const insertPrediction = db.prepare(`
      INSERT INTO predictions (
        order_id, stage, model_used, rto_probability, risk_score, risk_band,
        top_factors_json, explanation, recommended_action, expected_loss, expected_savings, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seenCustomers = new Set<string>();
    const totalCount = records.length;

    for (let i = 0; i < totalCount; i++) {
      const r = records[i];
      if (!seenCustomers.has(r.customer_id)) {
        seenCustomers.add(r.customer_id);
        insertCustomer.run(
          r.customer_id,
          r.customer_name,
          r.customer_phone,
          r.customer_cohort,
          r.customer_tenure_days,
          r.prev_cod_orders,
          r.prev_successful_deliveries,
          r.prev_rto_count,
          r.city,
          r.state,
          r.pincode,
          r.phone_verified ? 1 : 0,
          r.order_timestamp
        );
      }

      const orderHour = new Date(r.order_timestamp).getUTCHours();
      const checkoutPred = predictCheckoutRisk(
        artifact,
        {
          customer_tenure_days: r.customer_tenure_days,
          prev_cod_orders: r.prev_cod_orders,
          prev_successful_deliveries: r.prev_successful_deliveries,
          prev_rto_count: r.prev_rto_count,
          city: r.city,
          pincode: r.pincode,
          order_value: r.order_value,
          product_category: r.product_category,
          order_hour: orderHour,
          payment_method: r.payment_method,
        },
        settings
      );

      const dispatchPred = predictDispatchRisk(
        artifact,
        {
          customer_tenure_days: r.customer_tenure_days,
          prev_cod_orders: r.prev_cod_orders,
          prev_successful_deliveries: r.prev_successful_deliveries,
          prev_rto_count: r.prev_rto_count,
          city: r.city,
          pincode: r.pincode,
          order_value: r.order_value,
          product_category: r.product_category,
          order_hour: orderHour,
          payment_method: r.payment_method,
          address_completeness: r.address_completeness,
          phone_verified: r.phone_verified,
          delivery_distance_km: r.delivery_distance_km,
          courier_service: r.courier_service,
          confirmation_response: r.confirmation_response,
        },
        settings
      );

      const actionEval = evaluateDispatchActions(
        r.order_value,
        dispatchPred.rto_probability,
        settings,
        r.payment_method
      );

      const actualAction =
        r.order_status === 'Pending' || r.order_status === 'Held'
          ? 'pending'
          : actionEval.recommended_action;

      insertOrder.run(
        r.order_id,
        r.customer_id,
        r.customer_name,
        r.customer_phone,
        r.order_timestamp,
        r.order_value,
        r.product_category,
        r.payment_method,
        r.customer_tenure_days,
        r.prev_cod_orders,
        r.prev_successful_deliveries,
        r.prev_rto_count,
        r.city,
        r.state,
        r.city_tier,
        r.pincode,
        r.address_completeness,
        r.phone_verified ? 1 : 0,
        r.delivery_distance_km,
        r.courier_service,
        r.confirmation_response,
        checkoutPred.rto_probability,
        checkoutPred.risk_score,
        dispatchPred.rto_probability,
        dispatchPred.risk_score,
        dispatchPred.risk_band,
        actionEval.recommended_action,
        actualAction,
        r.order_status,
        r.actual_outcome,
        r.rto_label,
        dispatchPred.explanation,
        JSON.stringify(actionEval),
        0,
        0
      );

      // Persist detailed prediction history rows for the most recent 600 orders (keeps SQLite snappy & inspectable)
      if (i >= totalCount - 600) {
        const chosenCost = actionEval.actions.find((a) => a.is_recommended)!;
        insertPrediction.run(
          r.order_id,
          'checkout',
          checkoutPred.model_used,
          checkoutPred.rto_probability,
          checkoutPred.risk_score,
          checkoutPred.risk_band,
          JSON.stringify(checkoutPred.top_factors),
          checkoutPred.explanation,
          actionEval.recommended_action,
          chosenCost.expected_loss,
          actionEval.expected_savings,
          r.order_timestamp
        );
        insertPrediction.run(
          r.order_id,
          'dispatch',
          dispatchPred.model_used,
          dispatchPred.rto_probability,
          dispatchPred.risk_score,
          dispatchPred.risk_band,
          JSON.stringify(dispatchPred.top_factors),
          dispatchPred.explanation,
          actionEval.recommended_action,
          chosenCost.expected_loss,
          actionEval.expected_savings,
          r.order_timestamp
        );
      }
    }

    db.exec('COMMIT;');
    return { insertedOrders: records.length, insertedCustomers: seenCustomers.size };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function bootstrapBackend(): { db: DatabaseSync; model: ModelArtifact } {
  const db = getDb();
  let artifact = loadModelArtifact();
  let syntheticRecords: SyntheticOrderRecord[] | null = null;

  if (!artifact) {
    console.log('[SafeDrop] Training Checkout & Dispatch ML models on 5,000 synthetic orders...');
    syntheticRecords = generateSyntheticDataset(SYNTHETIC_ORDER_COUNT, SYNTHETIC_SEED);
    artifact = trainAllModels(syntheticRecords, SYNTHETIC_SEED);
    const savedAt = saveModelArtifact(artifact, getDefaultModelPath());
    console.log(`[SafeDrop] Models trained & saved to ${savedAt}`);
  }
  setLoadedModel(artifact);

  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM orders').get() as { cnt: number };
  if (countRow.cnt === 0) {
    console.log('[SafeDrop] Seeding SQLite database with 5,000 scored synthetic orders...');
    const records = syntheticRecords ?? generateSyntheticDataset(SYNTHETIC_ORDER_COUNT, SYNTHETIC_SEED);
    const res = seedDatabaseWithSyntheticData(db, artifact, records, false);
    console.log(`[SafeDrop] Seeded ${res.insertedOrders} orders & ${res.insertedCustomers} customers.`);
  }

  return { db, model: artifact };
}

export const VALID_ORDER_STATUSES: OrderStatus[] = [
  'Pending',
  'Confirmed',
  'Held',
  'Dispatched',
  'Delivered',
  'RTO',
  'Cancelled',
];
