import type { SyntheticOrderRecord, ConfirmationResponse, OrderStatus } from './types.ts';

/**
 * Reproducible Synthetic Indian E-Commerce COD/RTO Dataset Generator.
 *
 * Synthetic Data Assumptions (documented for transparency):
 * 1. Fixed seed (42) via Mulberry32 PRNG guarantees identical 5,000-order dataset across runs.
 * 2. Covers 120 chronological days (2026-08-01 to 2026-11-27) so train/val/test splits are strictly temporal.
 * 3. Models four realistic shopper segments:
 *    - Trusted Repeat Buyers (~32%): long tenure, 3-14 previous deliveries, 0-1 RTOs, verified phones, clean addresses.
 *    - New Tier-2/3 Buyers (~28%): 0 previous orders, moderate value, mixed address completeness.
 *    - Moderate-Risk Buyers (~24%): 1-3 prior COD orders with occasional RTO, higher cart values or fashion/footwear.
 *    - High-Risk / Impulse COD Buyers (~16%): late-night orders, high order values, incomplete addresses, prior RTOs, unverified phones.
 * 4. Overall COD RTO class imbalance is ~24-27%, prepaid return rate ~4-6%, reflecting Indian D2C COD benchmarks.
 * 5. Ground-truth RTO probability is generated from a causal structural logistic model combining pre-order and post-order drivers,
 *    with irreducible noise so ROC-AUC stays realistic (~0.80-0.88) rather than artificially perfect.
 */

export const SYNTHETIC_SEED = 42;
export const SYNTHETIC_ORDER_COUNT = 5000;

export interface CityInfo {
  city: string;
  state: string;
  tier: number;
  pincodes: string[];
  base_distance_km: number;
  regional_risk_offset: number;
}

export const INDIAN_CITIES: CityInfo[] = [
  { city: 'Mumbai', state: 'Maharashtra', tier: 1, pincodes: ['400001', '400050', '400076', '400101'], base_distance_km: 45, regional_risk_offset: -0.25 },
  { city: 'Bengaluru', state: 'Karnataka', tier: 1, pincodes: ['560001', '560034', '560078', '560102'], base_distance_km: 180, regional_risk_offset: -0.30 },
  { city: 'Delhi', state: 'Delhi', tier: 1, pincodes: ['110001', '110017', '110048', '110085'], base_distance_km: 320, regional_risk_offset: -0.05 },
  { city: 'Hyderabad', state: 'Telangana', tier: 1, pincodes: ['500001', '500032', '500081', '500090'], base_distance_km: 260, regional_risk_offset: -0.20 },
  { city: 'Pune', state: 'Maharashtra', tier: 1, pincodes: ['411001', '411014', '411038', '411057'], base_distance_km: 150, regional_risk_offset: -0.22 },
  { city: 'Chennai', state: 'Tamil Nadu', tier: 1, pincodes: ['600001', '600028', '600042', '600096'], base_distance_km: 390, regional_risk_offset: -0.28 },
  { city: 'Kolkata', state: 'West Bengal', tier: 1, pincodes: ['700001', '700019', '700064', '700091'], base_distance_km: 620, regional_risk_offset: -0.08 },
  { city: 'Ahmedabad', state: 'Gujarat', tier: 1, pincodes: ['380001', '380015', '380054', '380059'], base_distance_km: 310, regional_risk_offset: -0.10 },
  { city: 'Jaipur', state: 'Rajasthan', tier: 2, pincodes: ['302001', '302015', '302020', '302033'], base_distance_km: 480, regional_risk_offset: 0.22 },
  { city: 'Lucknow', state: 'Uttar Pradesh', tier: 2, pincodes: ['226001', '226010', '226016', '226024'], base_distance_km: 640, regional_risk_offset: 0.30 },
  { city: 'Indore', state: 'Madhya Pradesh', tier: 2, pincodes: ['452001', '452010', '452014', '452016'], base_distance_km: 410, regional_risk_offset: 0.14 },
  { city: 'Surat', state: 'Gujarat', tier: 2, pincodes: ['395001', '395007', '395009', '395017'], base_distance_km: 260, regional_risk_offset: 0.12 },
  { city: 'Nagpur', state: 'Maharashtra', tier: 2, pincodes: ['440001', '440010', '440015', '440025'], base_distance_km: 490, regional_risk_offset: 0.10 },
  { city: 'Coimbatore', state: 'Tamil Nadu', tier: 2, pincodes: ['641001', '641012', '641018', '641035'], base_distance_km: 420, regional_risk_offset: -0.14 },
  { city: 'Kochi', state: 'Kerala', tier: 2, pincodes: ['682001', '682016', '682024', '682030'], base_distance_km: 510, regional_risk_offset: -0.18 },
  { city: 'Chandigarh', state: 'Chandigarh', tier: 2, pincodes: ['160001', '160017', '160022', '160036'], base_distance_km: 560, regional_risk_offset: -0.05 },
  { city: 'Bhopal', state: 'Madhya Pradesh', tier: 2, pincodes: ['462001', '462011', '462016', '462023'], base_distance_km: 540, regional_risk_offset: 0.18 },
  { city: 'Patna', state: 'Bihar', tier: 3, pincodes: ['800001', '800014', '800020', '800026'], base_distance_km: 890, regional_risk_offset: 0.42 },
  { city: 'Kanpur', state: 'Uttar Pradesh', tier: 3, pincodes: ['208001', '208011', '208016', '208024'], base_distance_km: 720, regional_risk_offset: 0.38 },
  { city: 'Ranchi', state: 'Jharkhand', tier: 3, pincodes: ['834001', '834002', '834008', '834009'], base_distance_km: 940, regional_risk_offset: 0.34 },
];

export const PRODUCT_CATEGORIES: { name: string; minVal: number; maxVal: number; riskOffset: number }[] = [
  { name: 'Fashion & Apparel', minVal: 699, maxVal: 3999, riskOffset: 0.34 },
  { name: 'Electronics & Accessories', minVal: 1299, maxVal: 9499, riskOffset: 0.28 },
  { name: 'Footwear', minVal: 999, maxVal: 4999, riskOffset: 0.24 },
  { name: 'Beauty & Personal Care', minVal: 449, maxVal: 2499, riskOffset: -0.18 },
  { name: 'Home & Kitchen', minVal: 799, maxVal: 4499, riskOffset: -0.12 },
  { name: 'Watches & Jewelry', minVal: 1499, maxVal: 7999, riskOffset: 0.36 },
];

export const COURIER_SERVICES: { name: string; riskOffset: number }[] = [
  { name: 'BlueDart', riskOffset: -0.20 },
  { name: 'Delhivery', riskOffset: -0.04 },
  { name: 'Xpressbees', riskOffset: 0.08 },
  { name: 'Ecom Express', riskOffset: 0.14 },
  { name: 'Shadowfax', riskOffset: 0.18 },
];

const FIRST_NAMES = [
  'Aarav', 'Ananya', 'Rohan', 'Priya', 'Vikram', 'Meera', 'Kabir', 'Sneha',
  'Aditya', 'Kavya', 'Siddharth', 'Neha', 'Arjun', 'Divya', 'Rahul', 'Pooja',
  'Karan', 'Ishita', 'Nikhil', 'Riya', 'Manish', 'Tanvi', 'Varun', 'Shruti',
  'Deepak', 'Nandini', 'Gaurav', 'Aishwarya', 'Suresh', 'Bhavna', 'Harsh', 'Sakshi',
  'Pranav', 'Swati', 'Vivek', 'Komal', 'Yash', 'Kritika', 'Akash', 'Pallavi',
];

const LAST_NAMES = [
  'Sharma', 'Patel', 'Verma', 'Nair', 'Kulkarni', 'Reddy', 'Iyer', 'Gupta',
  'Mehta', 'Joshi', 'Desai', 'Singh', 'Rao', 'Malhotra', 'Kapoor', 'Chatterjee',
  'Banerjee', 'Menon', 'Agarwal', 'Bhatia', 'Saxena', 'Mishra', 'Tiwari', 'Choudhary',
  'Pandey', 'Srivastava', 'Goyal', 'Bansal', 'Chauhan', 'Jain', 'Shah', 'Rathore',
];

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function pick<T>(rng: () => number, arr: T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

function randInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function getCityInfo(cityName: string): CityInfo {
  const found = INDIAN_CITIES.find((c) => c.city.toLowerCase() === cityName.trim().toLowerCase());
  return found ?? INDIAN_CITIES[8]; // Default Jaipur (Tier-2)
}

export function generateSyntheticDataset(
  count: number = SYNTHETIC_ORDER_COUNT,
  seed: number = SYNTHETIC_SEED
): SyntheticOrderRecord[] {
  const rng = mulberry32(seed);

  // Build reusable customer pool (~2,200 customers) so repeat buyer relationships are authentic
  interface CustomerProto {
    customer_id: string;
    name: string;
    phone: string;
    cohort: 'trusted' | 'new_tier2' | 'moderate' | 'high_risk';
    cityInfo: CityInfo;
    pincode: string;
    baseTenureDays: number;
    baseCodOrders: number;
    baseDelivered: number;
    baseRto: number;
    basePhoneVerified: boolean;
  }

  const customerPoolSize = Math.floor(count * 0.44);
  const customers: CustomerProto[] = [];

  for (let i = 0; i < customerPoolSize; i++) {
    const r = rng();
    let cohort: CustomerProto['cohort'];
    if (r < 0.32) cohort = 'trusted';
    else if (r < 0.60) cohort = 'new_tier2';
    else if (r < 0.84) cohort = 'moderate';
    else cohort = 'high_risk';

    let cityPool = INDIAN_CITIES;
    if (cohort === 'trusted') {
      cityPool = INDIAN_CITIES.filter((c) => c.tier <= 2);
    } else if (cohort === 'new_tier2') {
      cityPool = INDIAN_CITIES.filter((c) => c.tier >= 2);
    }
    const cityInfo = pick(rng, cityPool);
    const pincode = pick(rng, cityInfo.pincodes);

    let baseTenureDays = 0;
    let baseCodOrders = 0;
    let baseDelivered = 0;
    let baseRto = 0;
    let basePhoneVerified = true;

    if (cohort === 'trusted') {
      baseTenureDays = randInt(rng, 180, 920);
      baseCodOrders = randInt(rng, 3, 14);
      baseRto = rng() < 0.14 ? 1 : 0;
      baseDelivered = Math.max(2, baseCodOrders - baseRto + randInt(rng, 0, 4));
      basePhoneVerified = rng() < 0.96;
    } else if (cohort === 'new_tier2') {
      baseTenureDays = randInt(rng, 0, 21);
      baseCodOrders = rng() < 0.78 ? 0 : 1;
      baseDelivered = baseCodOrders === 1 && rng() < 0.75 ? 1 : 0;
      baseRto = baseCodOrders === 1 && baseDelivered === 0 ? 1 : 0;
      basePhoneVerified = rng() < 0.72;
    } else if (cohort === 'moderate') {
      baseTenureDays = randInt(rng, 30, 300);
      baseCodOrders = randInt(rng, 1, 6);
      baseRto = randInt(rng, 0, Math.min(2, baseCodOrders));
      baseDelivered = Math.max(0, baseCodOrders - baseRto);
      basePhoneVerified = rng() < 0.76;
    } else {
      baseTenureDays = randInt(rng, 0, 90);
      baseCodOrders = randInt(rng, 0, 5);
      baseRto = baseCodOrders === 0 ? 0 : randInt(rng, 1, Math.min(4, baseCodOrders));
      baseDelivered = Math.max(0, baseCodOrders - baseRto);
      basePhoneVerified = rng() < 0.34;
    }

    const firstName = pick(rng, FIRST_NAMES);
    const lastName = pick(rng, LAST_NAMES);
    const phoneDigits = `${randInt(rng, 70, 99)}${String(randInt(rng, 10000000, 99999999))}`;

    customers.push({
      customer_id: `CUST-${String(10001 + i)}`,
      name: `${firstName} ${lastName}`,
      phone: `+91 ${phoneDigits.slice(0, 5)} ${phoneDigits.slice(5)}`,
      cohort,
      cityInfo,
      pincode,
      baseTenureDays,
      baseCodOrders,
      baseDelivered,
      baseRto,
      basePhoneVerified,
    });
  }

  // Chronological timestamps from 2026-08-01T00:00:00Z to 2026-11-27T11:00:00Z (~118.5 days)
  const startMs = Date.parse('2026-08-01T04:00:00.000Z');
  const endMs = Date.parse('2026-11-27T10:30:00.000Z');
  const spanMs = endMs - startMs;

  // Generate sorted timestamps by spacing + slight jitter
  const timestamps: number[] = [];
  for (let i = 0; i < count; i++) {
    const frac = (i + rng() * 0.85) / count;
    timestamps.push(Math.floor(startMs + frac * spanMs));
  }
  timestamps.sort((a, b) => a - b);

  const records: SyntheticOrderRecord[] = [];

  for (let i = 0; i < count; i++) {
    const cust = pick(rng, customers);
    const tsMs = timestamps[i];
    const baseDate = new Date(tsMs);

    // Adjust hour of day realistically based on cohort (late-night orders more common in high_risk)
    let hour = baseDate.getUTCHours();
    if (cust.cohort === 'high_risk' && rng() < 0.55) {
      hour = rng() < 0.65 ? randInt(rng, 22, 23) : randInt(rng, 0, 3);
    } else if (cust.cohort === 'trusted' && rng() < 0.78) {
      hour = randInt(rng, 9, 21);
    } else {
      hour = randInt(rng, 7, 23);
    }
    const orderDate = new Date(tsMs);
    orderDate.setUTCHours(hour, randInt(rng, 0, 59), randInt(rng, 0, 59), 0);

    const category = pick(rng, PRODUCT_CATEGORIES);
    let orderValue = Math.round(
      (category.minVal + rng() * (category.maxVal - category.minVal)) / 50
    ) * 50 - 1;
    if (cust.cohort === 'high_risk' && rng() < 0.58) {
      orderValue = Math.round((3400 + rng() * 5600) / 100) * 100 - 1;
    } else if (cust.cohort === 'trusted' && rng() < 0.4) {
      orderValue = Math.round((900 + rng() * 2600) / 100) * 100 - 1;
    }
    orderValue = Math.max(399, orderValue);

    // Payment method distribution: ~68% COD, ~32% Prepaid (trusted more likely prepaid)
    let paymentMethod: 'COD' | 'Prepaid' | 'Token_COD' = 'COD';
    const pmRoll = rng();
    if (cust.cohort === 'trusted') {
      paymentMethod = pmRoll < 0.48 ? 'Prepaid' : 'COD';
    } else if (cust.cohort === 'new_tier2') {
      paymentMethod = pmRoll < 0.24 ? 'Prepaid' : 'COD';
    } else if (cust.cohort === 'moderate') {
      paymentMethod = pmRoll < 0.26 ? 'Prepaid' : 'COD';
    } else {
      paymentMethod = pmRoll < 0.10 ? 'Prepaid' : 'COD';
    }

    const courier = pick(rng, COURIER_SERVICES);

    // Post-order features (available ONLY at dispatch)
    let addressCompleteness: number;
    if (cust.cohort === 'trusted') {
      addressCompleteness = clamp(Math.round((0.80 + rng() * 0.20) * 100) / 100, 0.5, 1.0);
    } else if (cust.cohort === 'new_tier2') {
      addressCompleteness = clamp(Math.round((0.52 + rng() * 0.44) * 100) / 100, 0.25, 1.0);
    } else if (cust.cohort === 'moderate') {
      addressCompleteness = clamp(Math.round((0.48 + rng() * 0.46) * 100) / 100, 0.22, 1.0);
    } else {
      addressCompleteness = clamp(Math.round((0.18 + rng() * 0.52) * 100) / 100, 0.15, 0.92);
    }

    const phoneVerified = rng() < 0.92 ? cust.basePhoneVerified : !cust.basePhoneVerified;
    const deliveryDistanceKm = Math.max(
      12,
      Math.round(cust.cityInfo.base_distance_km * (0.65 + rng() * 0.75))
    );

    // Historical confirmation response (for historical orders, most had 'none', some had prior responses)
    let confirmationResponse: ConfirmationResponse = 'none';
    const confRoll = rng();
    if (paymentMethod === 'COD' && confRoll < 0.26) {
      if (cust.cohort === 'trusted') {
        confirmationResponse = rng() < 0.85 ? 'confirmed' : 'no_response';
      } else if (cust.cohort === 'high_risk') {
        const r2 = rng();
        confirmationResponse = r2 < 0.24 ? 'confirmed' : r2 < 0.58 ? 'no_response' : 'declined';
      } else {
        const r2 = rng();
        confirmationResponse = r2 < 0.58 ? 'confirmed' : r2 < 0.88 ? 'no_response' : 'declined';
      }
    }

    // Causal ground-truth logit (checkout drivers + dispatch drivers + realistic unobserved noise)
    const prevRtoRate =
      cust.baseCodOrders > 0 ? cust.baseRto / cust.baseCodOrders : 0.0;
    const isFirstTimeCod = cust.baseCodOrders === 0 && paymentMethod === 'COD' ? 1 : 0;
    const isLateNight = hour >= 22 || hour <= 4 ? 1 : 0;

    let logit = -2.35;
    // Payment method has huge real-world effect on RTO
    logit += paymentMethod === 'COD' ? 1.55 : -0.95;
    // Customer history
    logit += prevRtoRate * 2.45;
    logit += Math.min(cust.baseRto, 4) * 0.32;
    logit -= Math.min(cust.baseDelivered, 10) * 0.20;
    logit -= Math.log1p(cust.baseTenureDays) * 0.18;
    logit += isFirstTimeCod * 0.42;
    // Cart value & timing
    logit += Math.max(0, (orderValue - 2000) / 2500) * 0.62;
    logit += isLateNight * 0.68;
    // Geography & Category
    logit += cust.cityInfo.regional_risk_offset;
    logit += (cust.cityInfo.tier - 1) * 0.16;
    logit += category.riskOffset;
    // Post-order / dispatch-only drivers
    logit += (1 - addressCompleteness) * 1.95;
    logit += phoneVerified ? -0.45 : 0.72;
    logit += Math.max(0, (deliveryDistanceKm - 300) / 600) * 0.35;
    logit += courier.riskOffset;
    if (confirmationResponse === 'confirmed') logit -= 0.95;
    else if (confirmationResponse === 'no_response') logit += 0.65;
    else if (confirmationResponse === 'declined') logit += 1.45;

    // Irreducible real-world stochastic noise (logistic variance)
    const noise = (rng() + rng() + rng() - 1.5) * 0.55;
    const trueProb = sigmoid(logit + noise);
    const rtoLabel = rng() < trueProb ? 1 : 0;

    // Last ~90 orders in the final 2 days are active/pending/confirmed/held/dispatched for live demo!
    const isRecentOpen = i >= count - 90;
    let actualOutcome: SyntheticOrderRecord['actual_outcome'];
    let orderStatus: OrderStatus;

    if (isRecentOpen) {
      const openRoll = rng();
      if (confirmationResponse === 'declined') {
        actualOutcome = 'Cancelled';
        orderStatus = 'Cancelled';
      } else if (openRoll < 0.46) {
        actualOutcome = 'Pending';
        orderStatus = 'Pending';
      } else if (openRoll < 0.68) {
        actualOutcome = 'Pending';
        orderStatus = 'Confirmed';
      } else if (openRoll < 0.82) {
        actualOutcome = 'Pending';
        orderStatus = 'Held';
      } else {
        actualOutcome = 'Pending';
        orderStatus = 'Dispatched';
      }
    } else {
      if (confirmationResponse === 'declined' && rng() < 0.45) {
        actualOutcome = 'Cancelled';
        orderStatus = 'Cancelled';
      } else {
        actualOutcome = rtoLabel === 1 ? 'RTO' : 'Delivered';
        orderStatus = rtoLabel === 1 ? 'RTO' : 'Delivered';
      }
    }

    records.push({
      order_id: `SD-${String(100001 + i)}`,
      customer_id: cust.customer_id,
      customer_name: cust.name,
      customer_phone: cust.phone,
      customer_cohort: cust.cohort,
      order_timestamp: orderDate.toISOString(),
      order_value: orderValue,
      product_category: category.name,
      payment_method: paymentMethod,
      customer_tenure_days: cust.baseTenureDays,
      prev_cod_orders: cust.baseCodOrders,
      prev_successful_deliveries: cust.baseDelivered,
      prev_rto_count: cust.baseRto,
      city: cust.cityInfo.city,
      state: cust.cityInfo.state,
      city_tier: cust.cityInfo.tier,
      pincode: cust.pincode,
      address_completeness: addressCompleteness,
      phone_verified: phoneVerified,
      delivery_distance_km: deliveryDistanceKm,
      courier_service: courier.name,
      confirmation_response: confirmationResponse,
      actual_outcome: actualOutcome,
      rto_label: rtoLabel,
      order_status: orderStatus,
    });
  }

  return records;
}
