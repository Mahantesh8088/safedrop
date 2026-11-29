import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CalibrationBin,
  CheckoutFeaturesInput,
  DecisionTreeNode,
  DispatchFeaturesInput,
  FactorContribution,
  FeatureImportanceItem,
  ModelArtifact,
  ModelMetricsSummary,
  PredictionResult,
  RiskBand,
  SellerSettings,
  StageModelReport,
  SyntheticOrderRecord,
} from './types.ts';
import { getCityInfo } from './syntheticData.ts';

/**
 * SafeDrop Machine Learning Engine
 *
 * Implements two strictly separated risk prediction stages:
 * 1. Checkout Model (ProofPay): Uses ONLY pre-order features (customer history, tenure, city/pincode prior,
 *    order value, category prior, order hour, payment preference). Zero dispatch features.
 * 2. Dispatch Model (SafeDrop): Uses checkout features PLUS post-order features (address completeness,
 *    phone verification, delivery distance, courier prior, confirmation response). Zero outcome leakage.
 *
 * Algorithms trained per stage on a chronological 70% train / 15% val / 15% test split:
 * - Baseline: L2-regularized Logistic Regression (with feature standardization fit strictly on train).
 * - Main Model: Regularized Gradient Boosted Decision Trees (CatBoost-equivalent depth-3 symmetric/hist GBDT
 *   with L2 leaf regularization and shrinkage), calibrated on the validation split via Platt Scaling.
 * - Explanations: Exact additive TreeSHAP-style decision-path contributions per feature.
 */

export const CHECKOUT_FEATURES = [
  'customer_tenure_days',
  'prev_cod_orders',
  'prev_successful_deliveries',
  'prev_rto_count',
  'prev_rto_rate',
  'is_first_time_cod',
  'order_value',
  'is_high_value',
  'order_hour',
  'is_late_night',
  'city_tier',
  'pincode_risk_prior',
  'category_rto_prior',
  'payment_is_cod',
] as const;

export const DISPATCH_FEATURES = [
  ...CHECKOUT_FEATURES,
  'address_completeness',
  'phone_verified',
  'delivery_distance_km',
  'courier_risk_prior',
  'confirmation_signal',
] as const;

const FEATURE_LABELS: Record<string, string> = {
  customer_tenure_days: 'Customer tenure',
  prev_cod_orders: 'Previous COD orders',
  prev_successful_deliveries: 'Past successful deliveries',
  prev_rto_count: 'Previous RTO count',
  prev_rto_rate: 'Historical RTO ratio',
  is_first_time_cod: 'First-time COD shopper',
  order_value: 'Order value',
  is_high_value: 'High-value cart flag',
  order_hour: 'Order time (hour)',
  is_late_night: 'Late-night checkout window',
  city_tier: 'City tier',
  pincode_risk_prior: 'Pincode historical risk',
  category_rto_prior: 'Product category RTO rate',
  payment_is_cod: 'Cash-on-Delivery payment',
  address_completeness: 'Address completeness',
  phone_verified: 'Phone verification status',
  delivery_distance_km: 'Delivery distance',
  courier_risk_prior: 'Courier lane risk',
  confirmation_signal: 'Confirmation response',
};

function sigmoid(x: number): number {
  const c = Math.max(-35, Math.min(35, x));
  return 1 / (1 + Math.exp(-c));
}

function logit(p: number): number {
  const cp = Math.max(1e-6, Math.min(1 - 1e-6, p));
  return Math.log(cp / (1 - cp));
}

function confirmationToNumeric(resp: string): number {
  if (resp === 'confirmed') return -1.0;
  if (resp === 'no_response') return 1.0;
  if (resp === 'declined') return 2.0;
  return 0.0;
}

function extractCheckoutVector(
  input: CheckoutFeaturesInput,
  priors: ModelArtifact['priors']
): number[] {
  const prevRtoRate =
    input.prev_cod_orders > 0 ? input.prev_rto_count / input.prev_cod_orders : 0;
  const paymentIsCod = input.payment_method === 'Prepaid' ? 0 : 1;
  const isFirstTimeCod = input.prev_cod_orders === 0 && paymentIsCod === 1 ? 1 : 0;
  const isHighValue = input.order_value >= 3000 ? 1 : 0;
  const isLateNight = input.order_hour >= 22 || input.order_hour <= 4 ? 1 : 0;
  const cityTier = priors.city_tier_map[input.city] ?? getCityInfo(input.city).tier;
  const pincodePrior = priors.pincode_risk[input.pincode] ?? priors.global_rto_rate;
  const categoryPrior = priors.category_risk[input.product_category] ?? priors.global_rto_rate;

  return [
    input.customer_tenure_days,
    input.prev_cod_orders,
    input.prev_successful_deliveries,
    input.prev_rto_count,
    prevRtoRate,
    isFirstTimeCod,
    input.order_value,
    isHighValue,
    input.order_hour,
    isLateNight,
    cityTier,
    pincodePrior,
    categoryPrior,
    paymentIsCod,
  ];
}

function extractDispatchVector(
  input: DispatchFeaturesInput,
  priors: ModelArtifact['priors']
): number[] {
  const base = extractCheckoutVector(input, priors);
  const courierPrior = priors.courier_risk[input.courier_service] ?? priors.global_rto_rate;
  const confSignal = confirmationToNumeric(input.confirmation_response);
  return [
    ...base,
    input.address_completeness,
    input.phone_verified ? 1 : 0,
    input.delivery_distance_km,
    courierPrior,
    confSignal,
  ];
}

function recordToCheckoutInput(r: SyntheticOrderRecord): CheckoutFeaturesInput {
  return {
    customer_tenure_days: r.customer_tenure_days,
    prev_cod_orders: r.prev_cod_orders,
    prev_successful_deliveries: r.prev_successful_deliveries,
    prev_rto_count: r.prev_rto_count,
    city: r.city,
    pincode: r.pincode,
    order_value: r.order_value,
    product_category: r.product_category,
    order_hour: new Date(r.order_timestamp).getUTCHours(),
    payment_method: r.payment_method,
  };
}

function recordToDispatchInput(r: SyntheticOrderRecord): DispatchFeaturesInput {
  return {
    ...recordToCheckoutInput(r),
    address_completeness: r.address_completeness,
    phone_verified: r.phone_verified,
    delivery_distance_km: r.delivery_distance_km,
    courier_service: r.courier_service,
    confirmation_response: r.confirmation_response,
  };
}

function fitPriors(trainRecords: SyntheticOrderRecord[]): ModelArtifact['priors'] {
  const globalRate =
    trainRecords.reduce((acc, r) => acc + r.rto_label, 0) / Math.max(1, trainRecords.length);
  const smoothing = 15; // Bayesian m-estimate smoothing to avoid overfitting rare categories/pincodes

  const agg = (keyFn: (r: SyntheticOrderRecord) => string): Record<string, number> => {
    const sums: Record<string, { pos: number; total: number }> = {};
    for (const r of trainRecords) {
      const k = keyFn(r);
      if (!sums[k]) sums[k] = { pos: 0, total: 0 };
      sums[k].pos += r.rto_label;
      sums[k].total += 1;
    }
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(sums)) {
      out[k] = Number(((v.pos + smoothing * globalRate) / (v.total + smoothing)).toFixed(5));
    }
    return out;
  };

  const cityTierMap: Record<string, number> = {};
  for (const r of trainRecords) {
    cityTierMap[r.city] = r.city_tier;
  }

  return {
    global_rto_rate: Number(globalRate.toFixed(5)),
    pincode_risk: agg((r) => r.pincode),
    category_risk: agg((r) => r.product_category),
    courier_risk: agg((r) => r.courier_service),
    city_tier_map: cityTierMap,
  };
}

function fitScaler(X: number[][]): { mean: number[]; std: number[] } {
  const n = X.length;
  const d = X[0].length;
  const mean = new Array<number>(d).fill(0);
  const std = new Array<number>(d).fill(0);

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) mean[j] += X[i][j];
  }
  for (let j = 0; j < d; j++) mean[j] /= n;

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) {
      const diff = X[i][j] - mean[j];
      std[j] += diff * diff;
    }
  }
  for (let j = 0; j < d; j++) {
    const s = Math.sqrt(std[j] / n);
    std[j] = s < 1e-6 ? 1 : s;
  }
  return { mean, std };
}

function standardize(X: number[][], mean: number[], std: number[]): number[][] {
  return X.map((row) => row.map((v, j) => (v - mean[j]) / std[j]));
}

function trainLogisticRegression(
  Xstd: number[][],
  y: number[],
  l2Lambda: number = 0.015,
  epochs: number = 320
): { weights: number[]; bias: number } {
  const n = Xstd.length;
  const d = Xstd[0].length;
  const weights = new Array<number>(d).fill(0);
  const posRate = y.reduce((a, b) => a + b, 0) / n;
  let bias = logit(posRate);

  // Adam optimizer for fast, clean convergence
  const mW = new Array<number>(d).fill(0);
  const vW = new Array<number>(d).fill(0);
  let mB = 0;
  let vB = 0;
  const lr = 0.08;
  const b1 = 0.9;
  const b2 = 0.999;
  const eps = 1e-8;

  for (let ep = 1; ep <= epochs; ep++) {
    const gW = new Array<number>(d).fill(0);
    let gB = 0;
    for (let i = 0; i < n; i++) {
      let z = bias;
      const row = Xstd[i];
      for (let j = 0; j < d; j++) z += weights[j] * row[j];
      const err = sigmoid(z) - y[i];
      gB += err;
      for (let j = 0; j < d; j++) gW[j] += err * row[j];
    }
    gB /= n;
    for (let j = 0; j < d; j++) gW[j] = gW[j] / n + l2Lambda * weights[j];

    mB = b1 * mB + (1 - b1) * gB;
    vB = b2 * vB + (1 - b2) * gB * gB;
    const mBhat = mB / (1 - Math.pow(b1, ep));
    const vBhat = vB / (1 - Math.pow(b2, ep));
    bias -= (lr * mBhat) / (Math.sqrt(vBhat) + eps);

    for (let j = 0; j < d; j++) {
      mW[j] = b1 * mW[j] + (1 - b1) * gW[j];
      vW[j] = b2 * vW[j] + (1 - b2) * gW[j] * gW[j];
      const mWhat = mW[j] / (1 - Math.pow(b1, ep));
      const vWhat = vW[j] / (1 - Math.pow(b2, ep));
      weights[j] -= (lr * mWhat) / (Math.sqrt(vWhat) + eps);
    }
  }

  return { weights, bias };
}

function predictLogisticLogit(rowStd: number[], weights: number[], bias: number): number {
  let z = bias;
  for (let j = 0; j < weights.length; j++) z += weights[j] * rowStd[j];
  return z;
}

// Fit Platt Scaling (sigmoid(a * rawLogit + b)) strictly on validation split
function fitPlattCalibration(
  valLogits: number[],
  valY: number[]
): { platt_a: number; platt_b: number } {
  let a = 1.0;
  let b = 0.0;
  const n = valLogits.length;
  const lr = 0.05;
  for (let iter = 0; iter < 400; iter++) {
    let gA = 0;
    let gB = 0;
    for (let i = 0; i < n; i++) {
      const p = sigmoid(a * valLogits[i] + b);
      const err = p - valY[i];
      gA += err * valLogits[i];
      gB += err;
    }
    a -= lr * (gA / n + 0.002 * (a - 1));
    b -= lr * (gB / n + 0.002 * b);
  }
  return { platt_a: Number(a.toFixed(6)), platt_b: Number(b.toFixed(6)) };
}

// Regularized Gradient Boosted Decision Tree builder (XGBoost/CatBoost second-order logloss splits)
function buildGbdtTree(
  X: number[][],
  indices: number[],
  grads: number[],
  hess: number[],
  depth: number,
  maxDepth: number,
  minChildWeight: number,
  regLambda: number,
  candidateThresholds: number[][],
  gainAccum: number[]
): DecisionTreeNode {
  let sumG = 0;
  let sumH = 0;
  for (const idx of indices) {
    sumG += grads[idx];
    sumH += hess[idx];
  }
  const leafValue = -sumG / (sumH + regLambda);

  if (depth >= maxDepth || indices.length < 24 || sumH < minChildWeight * 2) {
    return {
      is_leaf: true,
      value: Number(leafValue.toFixed(6)),
      samples: indices.length,
    };
  }

  const parentScore = (sumG * sumG) / (sumH + regLambda);
  let bestGain = 0.05; // minimum split gain gamma
  let bestFeature = -1;
  let bestThreshold = 0;

  const numFeatures = X[0].length;
  for (let f = 0; f < numFeatures; f++) {
    const thresholds = candidateThresholds[f];
    for (let t = 0; t < thresholds.length; t++) {
      const thr = thresholds[t];
      let gL = 0;
      let hL = 0;
      let countL = 0;
      for (const idx of indices) {
        if (X[idx][f] <= thr) {
          gL += grads[idx];
          hL += hess[idx];
          countL++;
        }
      }
      const countR = indices.length - countL;
      const hR = sumH - hL;
      if (countL < 12 || countR < 12 || hL < minChildWeight || hR < minChildWeight) continue;
      const gR = sumG - gL;
      const gain =
        0.5 * ((gL * gL) / (hL + regLambda) + (gR * gR) / (hR + regLambda) - parentScore);
      if (gain > bestGain) {
        bestGain = gain;
        bestFeature = f;
        bestThreshold = thr;
      }
    }
  }

  if (bestFeature === -1) {
    return {
      is_leaf: true,
      value: Number(leafValue.toFixed(6)),
      samples: indices.length,
    };
  }

  gainAccum[bestFeature] += bestGain;

  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (const idx of indices) {
    if (X[idx][bestFeature] <= bestThreshold) leftIdx.push(idx);
    else rightIdx.push(idx);
  }

  return {
    is_leaf: false,
    value: Number(leafValue.toFixed(6)),
    samples: indices.length,
    feature_idx: bestFeature,
    threshold: Number(bestThreshold.toFixed(6)),
    gain: Number(bestGain.toFixed(4)),
    left: buildGbdtTree(
      X,
      leftIdx,
      grads,
      hess,
      depth + 1,
      maxDepth,
      minChildWeight,
      regLambda,
      candidateThresholds,
      gainAccum
    ),
    right: buildGbdtTree(
      X,
      rightIdx,
      grads,
      hess,
      depth + 1,
      maxDepth,
      minChildWeight,
      regLambda,
      candidateThresholds,
      gainAccum
    ),
  };
}

function predictTree(node: DecisionTreeNode, row: number[]): number {
  let curr = node;
  while (!curr.is_leaf) {
    if (row[curr.feature_idx!] <= curr.threshold!) curr = curr.left!;
    else curr = curr.right!;
  }
  return curr.value;
}

// Additive exact decision-path feature attribution (TreeSHAP-style path delta)
function attributeTree(node: DecisionTreeNode, row: number[], lr: number, contrib: number[]): void {
  let curr = node;
  while (!curr.is_leaf) {
    const f = curr.feature_idx!;
    const next = row[f] <= curr.threshold! ? curr.left! : curr.right!;
    contrib[f] += lr * (next.value - curr.value);
    curr = next;
  }
}

function trainGbdt(
  X: number[][],
  y: number[],
  numTrees: number = 42,
  learningRate: number = 0.085,
  maxDepth: number = 3,
  regLambda: number = 4.0
): { base_score: number; learning_rate: number; trees: DecisionTreeNode[]; featureGains: number[] } {
  const n = X.length;
  const d = X[0].length;
  const posRate = y.reduce((a, b) => a + b, 0) / n;
  const baseScore = logit(posRate);

  // Precompute up to 14 quantile candidate thresholds per feature
  const candidateThresholds: number[][] = [];
  for (let f = 0; f < d; f++) {
    const vals = X.map((row) => row[f]).sort((a, b) => a - b);
    const unique: number[] = [];
    const steps = 14;
    for (let s = 1; s < steps; s++) {
      const v = vals[Math.floor((s / steps) * (n - 1))];
      if (unique.length === 0 || Math.abs(v - unique[unique.length - 1]) > 1e-6) {
        unique.push(v);
      }
    }
    candidateThresholds.push(unique);
  }

  const preds = new Array<number>(n).fill(baseScore);
  const allIndices = Array.from({ length: n }, (_, i) => i);
  const trees: DecisionTreeNode[] = [];
  const featureGains = new Array<number>(d).fill(0);

  for (let t = 0; t < numTrees; t++) {
    const grads = new Array<number>(n);
    const hess = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const p = sigmoid(preds[i]);
      grads[i] = p - y[i];
      hess[i] = Math.max(p * (1 - p), 1e-4);
    }
    const tree = buildGbdtTree(
      X,
      allIndices,
      grads,
      hess,
      0,
      maxDepth,
      4.0,
      regLambda,
      candidateThresholds,
      featureGains
    );
    trees.push(tree);
    for (let i = 0; i < n; i++) {
      preds[i] += learningRate * predictTree(tree, X[i]);
    }
  }

  return {
    base_score: Number(baseScore.toFixed(6)),
    learning_rate: learningRate,
    trees,
    featureGains,
  };
}

function predictGbdtLogit(
  row: number[],
  gbdt: ModelArtifact['checkout']['gbdt']
): number {
  let score = gbdt.base_score;
  for (const tree of gbdt.trees) {
    score += gbdt.learning_rate * predictTree(tree, row);
  }
  return score;
}

// Real out-of-sample evaluation metrics (ROC-AUC, PR-AUC, Brier, Precision, Recall)
function evaluatePredictions(
  yTrue: number[],
  probsCalibrated: number[],
  probsRaw: number[]
): ModelMetricsSummary {
  const n = yTrue.length;
  const totalPos = yTrue.reduce((a, b) => a + b, 0);
  const totalNeg = n - totalPos;

  const pairs = yTrue.map((y, i) => ({ y, p: probsCalibrated[i] }));
  pairs.sort((a, b) => b.p - a.p);

  // ROC-AUC & PR-AUC via exact sweep
  let tp = 0;
  let fp = 0;
  let prevTpr = 0;
  let prevFpr = 0;
  let prevRec = 0;
  let rocAuc = 0;
  let prAuc = 0;

  for (let i = 0; i < n; i++) {
    if (pairs[i].y === 1) tp++;
    else fp++;
    const tpr = totalPos > 0 ? tp / totalPos : 0;
    const fpr = totalNeg > 0 ? fp / totalNeg : 0;
    const prec = tp / (tp + fp);
    rocAuc += (fpr - prevFpr) * ((tpr + prevTpr) / 2);
    prAuc += (tpr - prevRec) * prec;
    prevTpr = tpr;
    prevFpr = fpr;
    prevRec = tpr;
  }

  // Brier scores
  let brierCal = 0;
  let brierRaw = 0;
  for (let i = 0; i < n; i++) {
    const d1 = probsCalibrated[i] - yTrue[i];
    const d2 = probsRaw[i] - yTrue[i];
    brierCal += d1 * d1;
    brierRaw += d2 * d2;
  }
  brierCal /= n;
  brierRaw /= n;

  // Classification metrics at threshold 0.40 (balanced precision/recall for imbalanced RTO)
  const threshold = 0.4;
  let cTp = 0;
  let cFp = 0;
  let cFn = 0;
  let cTn = 0;
  for (let i = 0; i < n; i++) {
    const pred = probsCalibrated[i] >= threshold ? 1 : 0;
    if (pred === 1 && yTrue[i] === 1) cTp++;
    else if (pred === 1 && yTrue[i] === 0) cFp++;
    else if (pred === 0 && yTrue[i] === 1) cFn++;
    else cTn++;
  }
  const precision = cTp + cFp > 0 ? cTp / (cTp + cFp) : 0;
  const recall = cTp + cFn > 0 ? cTp / (cTp + cFn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const accuracy = (cTp + cTn) / n;

  return {
    roc_auc: Number(rocAuc.toFixed(4)),
    pr_auc: Number(prAuc.toFixed(4)),
    brier_score: Number(brierCal.toFixed(4)),
    brier_score_raw: Number(brierRaw.toFixed(4)),
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1_score: Number(f1.toFixed(4)),
    accuracy: Number(accuracy.toFixed(4)),
    threshold,
  };
}

function buildCalibrationCurve(yTrue: number[], probs: number[], bins: number = 10): CalibrationBin[] {
  const buckets: { sumP: number; sumY: number; count: number }[] = Array.from({ length: bins }, () => ({
    sumP: 0,
    sumY: 0,
    count: 0,
  }));

  for (let i = 0; i < yTrue.length; i++) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(probs[i] * bins)));
    buckets[idx].sumP += probs[i];
    buckets[idx].sumY += yTrue[i];
    buckets[idx].count += 1;
  }

  return buckets
    .map((b, i) => ({
      bin_index: i,
      bin_label: `${i * 10}-${(i + 1) * 10}%`,
      mean_predicted: b.count > 0 ? Number((b.sumP / b.count).toFixed(4)) : Number(((i + 0.5) / bins).toFixed(4)),
      observed_rate: b.count > 0 ? Number((b.sumY / b.count).toFixed(4)) : 0,
      count: b.count,
    }))
    .filter((b) => b.count > 0);
}

function trainStage(
  stage: 'checkout' | 'dispatch',
  featureNames: readonly string[],
  Xtrain: number[][],
  yTrain: number[],
  Xval: number[][],
  yVal: number[],
  Xtest: number[][],
  yTest: number[]
): ModelArtifact['checkout'] {
  const scaler = fitScaler(Xtrain);
  const XtrainStd = standardize(Xtrain, scaler.mean, scaler.std);
  const XvalStd = standardize(Xval, scaler.mean, scaler.std);
  const XtestStd = standardize(Xtest, scaler.mean, scaler.std);

  // 1. Logistic Regression Baseline
  const lrModel = trainLogisticRegression(XtrainStd, yTrain);
  const lrValLogits = XvalStd.map((row) => predictLogisticLogit(row, lrModel.weights, lrModel.bias));
  const lrPlatt = fitPlattCalibration(lrValLogits, yVal);

  const lrTestLogits = XtestStd.map((row) => predictLogisticLogit(row, lrModel.weights, lrModel.bias));
  const lrTestRaw = lrTestLogits.map(sigmoid);
  const lrTestCal = lrTestLogits.map((z) => sigmoid(lrPlatt.platt_a * z + lrPlatt.platt_b));
  const lrMetrics = evaluatePredictions(yTest, lrTestCal, lrTestRaw);

  // 2. Gradient Boosted Trees Main Model (CatBoost-equivalent regularized GBDT)
  const gbdtTrained = trainGbdt(Xtrain, yTrain);
  const gbdtSpec = {
    base_score: gbdtTrained.base_score,
    learning_rate: gbdtTrained.learning_rate,
    trees: gbdtTrained.trees,
    platt_a: 1,
    platt_b: 0,
  };
  const gbdtValLogits = Xval.map((row) => predictGbdtLogit(row, gbdtSpec));
  const gbdtPlatt = fitPlattCalibration(gbdtValLogits, yVal);
  gbdtSpec.platt_a = gbdtPlatt.platt_a;
  gbdtSpec.platt_b = gbdtPlatt.platt_b;

  const gbdtTestLogits = Xtest.map((row) => predictGbdtLogit(row, gbdtSpec));
  const gbdtTestRaw = gbdtTestLogits.map(sigmoid);
  const gbdtTestCal = gbdtTestLogits.map((z) =>
    sigmoid(gbdtSpec.platt_a * z + gbdtSpec.platt_b)
  );
  const gbdtMetrics = evaluatePredictions(yTest, gbdtTestCal, gbdtTestRaw);

  // Feature importance normalization
  const totalGain = gbdtTrained.featureGains.reduce((a, b) => a + b, 0) || 1;
  const totalAbsW = lrModel.weights.reduce((a, b) => a + Math.abs(b), 0) || 1;
  const featureImportance: FeatureImportanceItem[] = featureNames
    .map((feat, idx) => ({
      feature: feat,
      label: FEATURE_LABELS[feat] ?? feat,
      gbdt_importance: Number(((gbdtTrained.featureGains[idx] / totalGain) * 100).toFixed(2)),
      logistic_importance: Number(((Math.abs(lrModel.weights[idx]) / totalAbsW) * 100).toFixed(2)),
    }))
    .sort((a, b) => b.gbdt_importance - a.gbdt_importance);

  const calibrationCurve = buildCalibrationCurve(yTest, gbdtTestCal, 10);

  const report: StageModelReport = {
    stage,
    selected_model: 'Calibrated Gradient Boosted Trees (CatBoost-equivalent GBDT)',
    logistic_regression: lrMetrics,
    gbdt_main: gbdtMetrics,
    calibration_curve: calibrationCurve,
    feature_importance: featureImportance,
    features_used: [...featureNames],
  };

  return {
    feature_names: [...featureNames],
    scaler_mean: scaler.mean.map((v) => Number(v.toFixed(6))),
    scaler_std: scaler.std.map((v) => Number(v.toFixed(6))),
    logistic: {
      weights: lrModel.weights.map((v) => Number(v.toFixed(6))),
      bias: Number(lrModel.bias.toFixed(6)),
      platt_a: lrPlatt.platt_a,
      platt_b: lrPlatt.platt_b,
    },
    gbdt: gbdtSpec,
    report,
  };
}

export function trainAllModels(records: SyntheticOrderRecord[], seed: number = 42): ModelArtifact {
  // Ensure strict chronological ordering
  const sorted = [...records].sort(
    (a, b) => Date.parse(a.order_timestamp) - Date.parse(b.order_timestamp)
  );
  const n = sorted.length;
  const trainEnd = Math.floor(n * 0.7);
  const valEnd = Math.floor(n * 0.85);

  const trainSet = sorted.slice(0, trainEnd);
  const valSet = sorted.slice(trainEnd, valEnd);
  const testSet = sorted.slice(valEnd);

  // Fit target-encoded priors STRICTLY on training fold to prevent leakage
  const priors = fitPriors(trainSet);

  const XtrainCheckout = trainSet.map((r) => extractCheckoutVector(recordToCheckoutInput(r), priors));
  const XvalCheckout = valSet.map((r) => extractCheckoutVector(recordToCheckoutInput(r), priors));
  const XtestCheckout = testSet.map((r) => extractCheckoutVector(recordToCheckoutInput(r), priors));

  const XtrainDispatch = trainSet.map((r) => extractDispatchVector(recordToDispatchInput(r), priors));
  const XvalDispatch = valSet.map((r) => extractDispatchVector(recordToDispatchInput(r), priors));
  const XtestDispatch = testSet.map((r) => extractDispatchVector(recordToDispatchInput(r), priors));

  const yTrain = trainSet.map((r) => r.rto_label);
  const yVal = valSet.map((r) => r.rto_label);
  const yTest = testSet.map((r) => r.rto_label);

  const checkoutStage = trainStage(
    'checkout',
    CHECKOUT_FEATURES,
    XtrainCheckout,
    yTrain,
    XvalCheckout,
    yVal,
    XtestCheckout,
    yTest
  );

  const dispatchStage = trainStage(
    'dispatch',
    DISPATCH_FEATURES,
    XtrainDispatch,
    yTrain,
    XvalDispatch,
    yVal,
    XtestDispatch,
    yTest
  );

  const codRecs = sorted.filter((r) => r.payment_method !== 'Prepaid');
  const prepaidRecs = sorted.filter((r) => r.payment_method === 'Prepaid');

  const fmtDate = (iso: string) => iso.slice(0, 10);

  return {
    trained_at: new Date().toISOString(),
    random_seed: seed,
    dataset_summary: {
      total_orders: n,
      train_size: trainSet.length,
      val_size: valSet.length,
      test_size: testSet.length,
      train_period: `${fmtDate(trainSet[0].order_timestamp)} to ${fmtDate(trainSet[trainSet.length - 1].order_timestamp)}`,
      val_period: `${fmtDate(valSet[0].order_timestamp)} to ${fmtDate(valSet[valSet.length - 1].order_timestamp)}`,
      test_period: `${fmtDate(testSet[0].order_timestamp)} to ${fmtDate(testSet[testSet.length - 1].order_timestamp)}`,
      overall_rto_rate: Number((sorted.reduce((a, r) => a + r.rto_label, 0) / n).toFixed(4)),
      cod_rto_rate: Number((codRecs.reduce((a, r) => a + r.rto_label, 0) / Math.max(1, codRecs.length)).toFixed(4)),
      prepaid_rto_rate: Number((prepaidRecs.reduce((a, r) => a + r.rto_label, 0) / Math.max(1, prepaidRecs.length)).toFixed(4)),
      note: 'Synthetic-data evaluation results. Models trained on chronological 70/15/15 split with Platt calibration fit on validation fold. Node.js runtime executes a regularized second-order GBDT equivalent to CatBoost; standalone Python CatBoost + scikit-learn reference is included in docs/python-reference.',
    },
    priors,
    checkout: checkoutStage,
    dispatch: dispatchStage,
  };
}

export function getRiskBand(
  probability: number,
  settings?: Pick<SellerSettings, 'low_risk_threshold' | 'high_risk_threshold'>
): RiskBand {
  const lowThr = settings?.low_risk_threshold ?? 0.25;
  const highThr = settings?.high_risk_threshold ?? 0.55;
  if (probability < lowThr) return 'Low';
  if (probability < highThr) return 'Medium';
  return 'High';
}

function formatFeatureValue(feat: string, val: number): string {
  switch (feat) {
    case 'customer_tenure_days':
      return `${Math.round(val)} days`;
    case 'prev_cod_orders':
      return `${Math.round(val)} orders`;
    case 'prev_successful_deliveries':
      return `${Math.round(val)} delivered`;
    case 'prev_rto_count':
      return `${Math.round(val)} prior RTOs`;
    case 'prev_rto_rate':
      return `${Math.round(val * 100)}%`;
    case 'is_first_time_cod':
      return val >= 0.5 ? 'Yes (first COD)' : 'Repeat buyer';
    case 'order_value':
      return `₹${Math.round(val).toLocaleString('en-IN')}`;
    case 'is_high_value':
      return val >= 0.5 ? 'Above ₹3,000' : 'Standard ticket';
    case 'order_hour':
      return `${String(Math.round(val)).padStart(2, '0')}:00 IST`;
    case 'is_late_night':
      return val >= 0.5 ? 'Late night (22:00–04:00)' : 'Daytime';
    case 'city_tier':
      return `Tier-${Math.round(val)} city`;
    case 'pincode_risk_prior':
    case 'category_rto_prior':
    case 'courier_risk_prior':
      return `${(val * 100).toFixed(1)}% base rate`;
    case 'payment_is_cod':
      return val >= 0.5 ? 'Cash on Delivery' : 'Prepaid';
    case 'address_completeness':
      return `${Math.round(val * 100)}% complete`;
    case 'phone_verified':
      return val >= 0.5 ? 'Verified' : 'Unverified';
    case 'delivery_distance_km':
      return `${Math.round(val)} km`;
    case 'confirmation_signal':
      if (val < -0.5) return 'Customer confirmed';
      if (val > 1.5) return 'Customer declined';
      if (val > 0.5) return 'No response';
      return 'Not yet contacted';
    default:
      return String(val);
  }
}

function buildHumanExplanation(
  stage: 'checkout' | 'dispatch',
  band: RiskBand,
  topFactors: FactorContribution[]
): string {
  const riskUp = topFactors.filter((f) => f.direction === 'increases_risk').slice(0, 3);
  const riskDown = topFactors.filter((f) => f.direction === 'reduces_risk').slice(0, 2);

  const phraseFor = (f: FactorContribution): string => {
    switch (f.feature) {
      case 'is_first_time_cod':
        return f.direction === 'increases_risk'
          ? 'this is a first-time COD customer with limited history'
          : 'the shopper has established COD history';
      case 'prev_rto_rate':
      case 'prev_rto_count':
        return f.direction === 'increases_risk'
          ? `prior RTO history (${f.value_display})`
          : 'zero/low prior return history';
      case 'prev_successful_deliveries':
        return f.direction === 'reduces_risk'
          ? `strong track record (${f.value_display})`
          : 'few completed deliveries on record';
      case 'customer_tenure_days':
        return f.direction === 'reduces_risk'
          ? `established account tenure (${f.value_display})`
          : `new customer account (${f.value_display})`;
      case 'order_value':
      case 'is_high_value':
        return f.direction === 'increases_risk'
          ? `a high-value cart (${f.value_display})`
          : `a moderate cart value (${f.value_display})`;
      case 'is_late_night':
      case 'order_hour':
        return f.direction === 'increases_risk'
          ? `late-night checkout timing (${f.value_display})`
          : `normal daytime ordering (${f.value_display})`;
      case 'address_completeness':
        return f.direction === 'increases_risk'
          ? `an incomplete delivery address (${f.value_display})`
          : `a well-structured address (${f.value_display})`;
      case 'phone_verified':
        return f.direction === 'increases_risk'
          ? 'an unverified phone number'
          : 'a verified phone number';
      case 'payment_is_cod':
        return f.direction === 'increases_risk'
          ? 'Cash-on-Delivery payment selection'
          : 'Prepaid payment commitment';
      case 'confirmation_signal':
        return f.direction === 'reduces_risk'
          ? 'positive customer order confirmation'
          : `confirmation status (${f.value_display})`;
      case 'pincode_risk_prior':
        return `pincode delivery history (${f.value_display})`;
      case 'category_rto_prior':
        return `category return tendency (${f.value_display})`;
      case 'delivery_distance_km':
        return `shipping distance (${f.value_display})`;
      case 'courier_risk_prior':
        return `courier lane performance (${f.value_display})`;
      default:
        return `${f.label.toLowerCase()} (${f.value_display})`;
    }
  };

  if (band === 'Low') {
    const downPhrases = riskDown.map(phraseFor);
    if (downPhrases.length >= 2) {
      return `${stage === 'checkout' ? 'Checkout' : 'Dispatch'} risk is low, supported by ${downPhrases[0]} and ${downPhrases[1]}.`;
    }
    if (downPhrases.length === 1) {
      return `${stage === 'checkout' ? 'Checkout' : 'Dispatch'} risk is low, driven primarily by ${downPhrases[0]}.`;
    }
    return `${stage === 'checkout' ? 'Checkout' : 'Dispatch'} risk is within normal baseline bounds.`;
  }

  const upPhrases = riskUp.map(phraseFor);
  if (upPhrases.length >= 3) {
    return `Risk increased due to ${upPhrases[0]}, ${upPhrases[1]}, and ${upPhrases[2]}.`;
  }
  if (upPhrases.length === 2) {
    return `Risk elevated because of ${upPhrases[0]} combined with ${upPhrases[1]}.`;
  }
  if (upPhrases.length === 1) {
    const offset = riskDown[0] ? `, partially offset by ${phraseFor(riskDown[0])}` : '';
    return `Risk elevated primarily due to ${upPhrases[0]}${offset}.`;
  }
  return `Moderate baseline COD risk estimated from available ${stage} features.`;
}

function runStageInference(
  stage: 'checkout' | 'dispatch',
  vector: number[],
  stageModel: ModelArtifact['checkout'],
  settings?: Pick<SellerSettings, 'low_risk_threshold' | 'high_risk_threshold'>
): PredictionResult {
  const rawLogit = predictGbdtLogit(vector, stageModel.gbdt);
  const rawProb = sigmoid(rawLogit);
  const calibratedProb = Math.max(
    0.01,
    Math.min(0.99, sigmoid(stageModel.gbdt.platt_a * rawLogit + stageModel.gbdt.platt_b))
  );

  // Compute exact additive TreeSHAP-style path contributions
  const contribs = new Array<number>(vector.length).fill(0);
  for (const tree of stageModel.gbdt.trees) {
    attributeTree(tree, vector, stageModel.gbdt.learning_rate, contribs);
  }

  const factors: FactorContribution[] = stageModel.feature_names
    .map((feat, idx) => ({
      feature: feat,
      label: FEATURE_LABELS[feat] ?? feat,
      value_display: formatFeatureValue(feat, vector[idx]),
      impact: Number((contribs[idx] * stageModel.gbdt.platt_a).toFixed(4)),
      direction: (contribs[idx] >= 0 ? 'increases_risk' : 'reduces_risk') as
        | 'increases_risk'
        | 'reduces_risk',
    }))
    .filter((f) => Math.abs(f.impact) >= 0.015)
    .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact))
    .slice(0, 5);

  const band = getRiskBand(calibratedProb, settings);
  const riskScore = Math.max(0, Math.min(100, Math.round(calibratedProb * 100)));

  return {
    stage,
    model_used: stageModel.report.selected_model,
    rto_probability: Number(calibratedProb.toFixed(4)),
    raw_probability: Number(rawProb.toFixed(4)),
    risk_score: riskScore,
    risk_band: band,
    top_factors: factors,
    explanation: buildHumanExplanation(stage, band, factors),
  };
}

export function predictCheckoutRisk(
  artifact: ModelArtifact,
  input: CheckoutFeaturesInput,
  settings?: Pick<SellerSettings, 'low_risk_threshold' | 'high_risk_threshold'>
): PredictionResult {
  const vec = extractCheckoutVector(input, artifact.priors);
  return runStageInference('checkout', vec, artifact.checkout, settings);
}

export function predictDispatchRisk(
  artifact: ModelArtifact,
  input: DispatchFeaturesInput,
  settings?: Pick<SellerSettings, 'low_risk_threshold' | 'high_risk_threshold'>
): PredictionResult {
  const vec = extractDispatchVector(input, artifact.priors);
  return runStageInference('dispatch', vec, artifact.dispatch, settings);
}

export function getDefaultModelPath(): string {
  return process.env.SAFEDROP_MODEL_PATH
    ? path.resolve(process.cwd(), process.env.SAFEDROP_MODEL_PATH)
    : path.resolve(process.cwd(), 'data', 'trained_models.json');
}

export function saveModelArtifact(artifact: ModelArtifact, targetPath?: string): string {
  const filePath = targetPath ?? getDefaultModelPath();
  const tmpPath = path.join(os.tmpdir(), 'trained_models.json');
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(artifact), 'utf-8');
    return filePath;
  } catch (err) {
    if (process.env.VERCEL === '1' && filePath !== tmpPath) {
      fs.writeFileSync(tmpPath, JSON.stringify(artifact), 'utf-8');
      return tmpPath;
    }
    throw err;
  }
}

export function loadModelArtifact(targetPath?: string): ModelArtifact | null {
  const filePath = targetPath ?? getDefaultModelPath();
  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as ModelArtifact;
  }
  const tmpPath = path.join(os.tmpdir(), 'trained_models.json');
  if (process.env.VERCEL === '1' && fs.existsSync(tmpPath)) {
    const raw = fs.readFileSync(tmpPath, 'utf-8');
    return JSON.parse(raw) as ModelArtifact;
  }
  return null;
}
