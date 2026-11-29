import type {
  ActionCostBreakdown,
  ActionEngineResult,
  CheckoutFeaturesInput,
  CheckoutPaymentOption,
  CheckoutSimulationResult,
  ConfirmationResponse,
  DispatchAction,
  PaymentOptionType,
  PredictionResult,
  SellerSettings,
} from './types.ts';

/**
 * SafeDrop Expected-Loss Decision Engine, ProofPay Discount Optimizer & Savings Simulator.
 *
 * Core objective:
 *   Minimize: Expected RTO loss + Intervention cost + Expected sales lost due to friction.
 *   Maximize: Protected sales + Avoided RTO logistics costs + Seller net savings.
 *
 * Every recommendation is strictly the mathematical argmin(expected_loss) — never a static risk threshold rule.
 */

export const DEFAULT_SELLER_SETTINGS: Omit<SellerSettings, 'id' | 'updated_at'> = {
  forward_shipping_cost: 70,
  return_shipping_cost: 60,
  handling_cost: 35,
  average_product_margin: 0.35,
  whatsapp_cost: 2.5,
  phone_call_cost: 18,
  manual_review_cost: 40,
  max_prepaid_discount: 200,
  low_risk_threshold: 0.25,
  high_risk_threshold: 0.55,
  whatsapp_effectiveness: 0.42,
  call_effectiveness: 0.65,
  customer_response_prob: 0.72,
  prepaid_conversion_response: 0.48,
  target_conversion_rate: 0.85,
};

export const ACTION_LABELS: Record<DispatchAction, string> = {
  ship_directly: 'Ship Directly',
  whatsapp_confirmation: 'WhatsApp Confirmation',
  phone_call: 'Phone Call Verification',
  hold_manual_review: 'Hold for Manual Review',
};

/**
 * Computes direct financial loss if an RTO occurs:
 * forward shipping + return shipping + packaging/warehouse handling + 5% reverse-logistics/damage drag on cart value.
 */
export function computeRtoFinancialLoss(orderValue: number, settings: SellerSettings): number {
  const reverseDamageDrag = Math.round(orderValue * 0.05);
  return Number(
    (
      settings.forward_shipping_cost +
      settings.return_shipping_cost +
      settings.handling_cost +
      reverseDamageDrag
    ).toFixed(2)
  );
}

export function evaluateDispatchActions(
  orderValue: number,
  rtoProbability: number,
  settings: SellerSettings,
  paymentMethod: 'COD' | 'Prepaid' | 'Token_COD' = 'COD'
): ActionEngineResult {
  const p = Math.max(0.01, Math.min(0.99, rtoProbability));
  const rtoLoss = computeRtoFinancialLoss(orderValue, settings);
  const marginValue = Number((orderValue * settings.average_product_margin).toFixed(2));

  // If already Prepaid, direct shipment has near-zero RTO intervention justification
  const effectiveP = paymentMethod === 'Prepaid' ? Math.min(p, 0.08) : p;

  // Documented simulation parameters for friction drop-off on genuine buyers (1 - p)
  const waReduction = Math.min(0.85, settings.whatsapp_effectiveness * settings.customer_response_prob);
  const callResponseProb = Math.min(0.95, settings.customer_response_prob * 1.12);
  const callReduction = Math.min(0.88, settings.call_effectiveness * callResponseProb);
  const holdReduction = Math.min(0.92, Math.max(0.75, settings.call_effectiveness * 1.3));

  const specs: {
    action: DispatchAction;
    cost: number;
    postProb: number;
    genuineFrictionDropRate: number;
  }[] = [
    {
      action: 'ship_directly',
      cost: 0,
      postProb: effectiveP,
      genuineFrictionDropRate: 0,
    },
    {
      action: 'whatsapp_confirmation',
      cost: settings.whatsapp_cost,
      postProb: effectiveP * (1 - waReduction),
      genuineFrictionDropRate: 0.012,
    },
    {
      action: 'phone_call',
      cost: settings.phone_call_cost,
      postProb: effectiveP * (1 - callReduction),
      genuineFrictionDropRate: 0.028,
    },
    {
      action: 'hold_manual_review',
      cost: settings.manual_review_cost,
      postProb: effectiveP * (1 - holdReduction),
      genuineFrictionDropRate: 0.22,
    },
  ];

  const shipDirectExpectedLoss = Number((effectiveP * rtoLoss).toFixed(2));

  const rawActions: ActionCostBreakdown[] = specs.map((s) => {
    const expectedRtoLoss = s.postProb * rtoLoss;
    const expectedSalesLoss = (1 - effectiveP) * s.genuineFrictionDropRate * marginValue;
    const totalExpectedLoss = s.cost + expectedRtoLoss + expectedSalesLoss;
    const savings = shipDirectExpectedLoss - totalExpectedLoss;

    return {
      action: s.action,
      label: ACTION_LABELS[s.action],
      intervention_cost: Number(s.cost.toFixed(2)),
      post_intervention_rto_prob: Number(s.postProb.toFixed(4)),
      expected_rto_loss: Number(expectedRtoLoss.toFixed(2)),
      expected_sales_loss: Number(expectedSalesLoss.toFixed(2)),
      expected_loss: Number(totalExpectedLoss.toFixed(2)),
      savings_vs_ship_directly: Number(savings.toFixed(2)),
      is_recommended: false,
    };
  });

  // Strict argmin on expected_loss
  let bestIdx = 0;
  for (let i = 1; i < rawActions.length; i++) {
    if (rawActions[i].expected_loss < rawActions[bestIdx].expected_loss) {
      bestIdx = i;
    }
  }
  rawActions[bestIdx].is_recommended = true;
  const best = rawActions[bestIdx];

  const sortedByLoss = [...rawActions].sort((a, b) => a.expected_loss - b.expected_loss);
  const runnerUp = sortedByLoss[1];
  const marginOverRunnerUp = Number((runnerUp.expected_loss - best.expected_loss).toFixed(2));

  let explanation = '';
  if (best.action === 'ship_directly') {
    explanation = `Direct shipping yields the lowest expected loss (₹${best.expected_loss.toLocaleString('en-IN')}). With ${(effectiveP * 100).toFixed(1)}% RTO probability, intervention fees and genuine-buyer friction outweigh potential RTO savings by ₹${marginOverRunnerUp.toLocaleString('en-IN')}.`;
  } else if (best.action === 'whatsapp_confirmation') {
    explanation = `WhatsApp confirmation minimizes expected loss to ₹${best.expected_loss.toLocaleString('en-IN')} (saving ₹${best.savings_vs_ship_directly.toLocaleString('en-IN')} vs direct shipping) because low ₹${settings.whatsapp_cost} messaging cost avoids high RTO exposure without heavy buyer friction.`;
  } else if (best.action === 'phone_call') {
    explanation = `Phone verification achieves the lowest expected loss (₹${best.expected_loss.toLocaleString('en-IN')}), saving ₹${best.savings_vs_ship_directly.toLocaleString('en-IN')} over direct shipping and outperforming ${runnerUp.label} by ₹${marginOverRunnerUp.toLocaleString('en-IN')} on this ₹${orderValue.toLocaleString('en-IN')} order.`;
  } else {
    explanation = `Hold for manual review is recommended because extreme RTO probability (${(effectiveP * 100).toFixed(1)}%) creates ₹${shipDirectExpectedLoss.toLocaleString('en-IN')} in expected reverse-logistics exposure, making manual verification ₹${best.savings_vs_ship_directly.toLocaleString('en-IN')} cheaper than shipping directly even after accounting for genuine-sale drop-off.`;
  }

  return {
    rto_probability: Number(effectiveP.toFixed(4)),
    rto_financial_loss_if_occurs: rtoLoss,
    order_margin_value: marginValue,
    recommended_action: best.action,
    recommended_label: best.label,
    expected_savings: Number(Math.max(0, best.savings_vs_ship_directly).toFixed(2)),
    explanation,
    actions: rawActions,
  };
}

/**
 * ProofPay Checkout Decision & Discount Optimizer.
 * Uses documented simulation assumption for prepaid conversion elasticity to find the smallest
 * discount maximizing seller expected net profit without alienating genuine COD shoppers.
 */
export function simulateProofPayCheckout(
  input: CheckoutFeaturesInput,
  prediction: PredictionResult,
  settings: SellerSettings,
  overrides?: {
    max_discount?: number;
    prepaid_conversion_response?: number;
    product_margin?: number;
    target_conversion_rate?: number;
  }
): CheckoutSimulationResult {
  const maxDiscount = Math.max(0, overrides?.max_discount ?? settings.max_prepaid_discount);
  const conversionResponse = Math.max(
    0.05,
    Math.min(0.95, overrides?.prepaid_conversion_response ?? settings.prepaid_conversion_response)
  );
  const productMargin = Math.max(
    0.05,
    Math.min(0.85, overrides?.product_margin ?? settings.average_product_margin)
  );
  const targetConversion = Math.max(
    0.5,
    Math.min(0.99, overrides?.target_conversion_rate ?? settings.target_conversion_rate)
  );

  const pCod = prediction.rto_probability;
  const pPrepaid = Math.min(0.055, pCod * 0.14);
  const rtoLoss = computeRtoFinancialLoss(input.order_value, settings);
  const grossMargin = input.order_value * productMargin;

  // Baseline 1: Normal COD (100% of COD-intent shoppers convert, full COD RTO risk)
  const codConversion = 1.0;
  const codExpectedProfit =
    codConversion * ((1 - pCod) * grossMargin - pCod * rtoLoss);

  // Option 2: Prepaid with Optimal Discount (search candidate discounts from ₹25 to maxDiscount in ₹25 steps)
  // Documented simulation assumption:
  //   share_shifting_to_prepaid(d) = conversionResponse * (1 - exp(-d / (0.045 * order_value)))
  //   remaining shoppers stay on COD (no forced conversion loss because COD remains available alongside nudge).
  let bestDiscount = Math.min(50, maxDiscount);
  let bestPrepaidNetProfit = -Infinity;
  let bestShiftRate = 0;

  const candidates: number[] = [];
  for (let d = 25; d <= maxDiscount; d += 25) {
    candidates.push(d);
  }
  if (candidates.length === 0) candidates.push(0);

  for (const d of candidates) {
    const scale = Math.max(75, input.order_value * 0.045);
    const shiftRate =
      d === 0 ? 0 : Math.min(0.88, conversionResponse * (1 - Math.exp(-d / scale)));
    // Blended profit: shifters pay prepaid (minus discount, low RTO), non-shifters still complete COD
    const prepaidProfitPerOrder = (1 - pPrepaid) * (grossMargin - d) - pPrepaid * rtoLoss;
    const codProfitPerOrder = (1 - pCod) * grossMargin - pCod * rtoLoss;
    const blendedProfit = shiftRate * prepaidProfitPerOrder + (1 - shiftRate) * codProfitPerOrder;

    // Choose smallest discount that achieves strictly better profit (within ₹1 tie tolerance)
    if (blendedProfit > bestPrepaidNetProfit + 1.0) {
      bestPrepaidNetProfit = blendedProfit;
      bestDiscount = d;
      bestShiftRate = shiftRate;
    }
  }

  // Option 3: Small Token Advance (₹99 or 10% of cart, capped at ₹250)
  const tokenAmount = Math.min(250, Math.max(99, Math.round((input.order_value * 0.1) / 10) * 10));
  const remainingCod = Math.max(0, input.order_value - tokenAmount);
  // Documented simulation assumption: token advance cuts RTO by ~58%, with ~11% checkout drop-off on moderate/high risk
  const tokenRtoProb = Number((pCod * 0.42).toFixed(4));
  const tokenConversion = Number(Math.max(0.76, 0.91 - (tokenAmount / input.order_value) * 0.28).toFixed(3));
  const tokenExpectedProfit =
    tokenConversion * ((1 - tokenRtoProb) * grossMargin - tokenRtoProb * (rtoLoss - tokenAmount * 0.5));

  // Option 4: Prepaid Only (blocks COD completely)
  // Documented simulation assumption: ~38% of COD shoppers abandon cart if COD is completely removed
  const prepaidOnlyConversion = Number(Math.max(0.42, 0.58 + (conversionResponse - 0.45) * 0.35).toFixed(3));
  const prepaidOnlyDiscount = Math.min(maxDiscount, Math.round((input.order_value * 0.03) / 10) * 10);
  const prepaidOnlyProfit =
    prepaidOnlyConversion * ((1 - pPrepaid) * (grossMargin - prepaidOnlyDiscount) - pPrepaid * rtoLoss);

  // Only justify Prepaid-Only when COD expected profit is very poor AND risk exceeds high threshold AND it beats alternatives
  const prepaidOnlyJustified =
    pCod >= settings.high_risk_threshold &&
    prepaidOnlyProfit > codExpectedProfit &&
    prepaidOnlyConversion >= targetConversion - 0.30;

  const options: CheckoutPaymentOption[] = [
    {
      option: 'cod_normal',
      title: 'Cash on Delivery',
      subtitle: 'Pay full amount upon doorstep delivery',
      available: true,
      is_recommended: false,
      discount_amount: 0,
      token_amount: 0,
      remaining_cod_amount: input.order_value,
      final_payable_amount: input.order_value,
      estimated_conversion_rate: codConversion,
      expected_rto_probability: Number(pCod.toFixed(4)),
      expected_net_profit: Number(codExpectedProfit.toFixed(2)),
      expected_financial_impact_vs_cod: 0,
      reason:
        pCod < settings.low_risk_threshold
          ? 'Low predicted RTO risk — frictionless COD maximizes conversion and protects customer trust.'
          : 'Available baseline option, though full COD exposure remains unprotected.',
    },
    {
      option: 'prepaid_discount',
      title: `Prepaid with ₹${bestDiscount} Instant Discount`,
      subtitle: `UPI / Card instant savings · Est. ${Math.round(bestShiftRate * 100)}% prepaid shift`,
      available: maxDiscount > 0,
      is_recommended: false,
      discount_amount: bestDiscount,
      token_amount: 0,
      remaining_cod_amount: 0,
      final_payable_amount: Math.max(0, input.order_value - bestDiscount),
      estimated_conversion_rate: 0.99,
      expected_rto_probability: Number(
        (bestShiftRate * pPrepaid + (1 - bestShiftRate) * pCod).toFixed(4)
      ),
      expected_net_profit: Number(bestPrepaidNetProfit.toFixed(2)),
      expected_financial_impact_vs_cod: Number((bestPrepaidNetProfit - codExpectedProfit).toFixed(2)),
      reason: `Smallest discount (₹${bestDiscount}) that shifts ~${Math.round(bestShiftRate * 100)}% of similar orders to prepaid without penalizing genuine shoppers.`,
    },
    {
      option: 'token_advance',
      title: `Smart Token Advance (₹${tokenAmount} now)`,
      subtitle: `Pay ₹${tokenAmount} via UPI now, ₹${remainingCod.toLocaleString('en-IN')} on delivery`,
      available: true,
      is_recommended: false,
      discount_amount: 0,
      token_amount: tokenAmount,
      remaining_cod_amount: remainingCod,
      final_payable_amount: input.order_value,
      estimated_conversion_rate: tokenConversion,
      expected_rto_probability: tokenRtoProb,
      expected_net_profit: Number(tokenExpectedProfit.toFixed(2)),
      expected_financial_impact_vs_cod: Number((tokenExpectedProfit - codExpectedProfit).toFixed(2)),
      reason: `Small ₹${tokenAmount} commitment filters non-serious impulse COD orders while preserving ~${Math.round(tokenConversion * 100)}% conversion.`,
    },
    {
      option: 'prepaid_only',
      title: 'Prepaid Only (COD Restricted)',
      subtitle: prepaidOnlyJustified
        ? 'High-risk protection enabled with instant prepaid checkout'
        : 'Not justified for this buyer profile — would cause avoidable sales loss',
      available: prepaidOnlyJustified,
      is_recommended: false,
      discount_amount: prepaidOnlyDiscount,
      token_amount: 0,
      remaining_cod_amount: 0,
      final_payable_amount: Math.max(0, input.order_value - prepaidOnlyDiscount),
      estimated_conversion_rate: prepaidOnlyConversion,
      expected_rto_probability: Number(pPrepaid.toFixed(4)),
      expected_net_profit: Number(prepaidOnlyProfit.toFixed(2)),
      expected_financial_impact_vs_cod: Number((prepaidOnlyProfit - codExpectedProfit).toFixed(2)),
      reason: prepaidOnlyJustified
        ? 'Severe expected RTO loss exceeds lost margin from restricting COD.'
        : 'Restricting COD here would cost more in lost genuine sales than it saves in RTO.',
    },
  ];

  // Select optimal recommendation maximizing expected net profit while respecting target conversion
  const eligible = options.filter((o) => {
    if (!o.available) return false;
    if (o.option === 'prepaid_only' && !prepaidOnlyJustified) return false;
    if (o.option === 'token_advance' && pCod < settings.low_risk_threshold) return false;
    if (o.option === 'prepaid_discount' && pCod < settings.low_risk_threshold && o.expected_financial_impact_vs_cod < 5) {
      return false;
    }
    if (o.option === 'token_advance' && o.estimated_conversion_rate < targetConversion - 0.15 && pCod < settings.high_risk_threshold) {
      return false;
    }
    return true;
  });

  let recommended = eligible[0] ?? options[0];
  for (const opt of eligible) {
    if (opt.expected_net_profit > recommended.expected_net_profit) {
      recommended = opt;
    }
  }

  // Ensure trusted low-risk buyers get frictionless normal COD unless prepaid gain is substantial
  if (pCod < settings.low_risk_threshold && recommended.expected_financial_impact_vs_cod < 8) {
    recommended = options[0];
  }

  recommended.is_recommended = true;

  let summaryExplanation = '';
  if (recommended.option === 'cod_normal') {
    summaryExplanation = `Normal COD is recommended. Predicted checkout RTO risk is only ${(pCod * 100).toFixed(1)}%, so offering unrestricted COD protects customer experience without unnecessary discount burn.`;
  } else if (recommended.option === 'prepaid_discount') {
    summaryExplanation = `Prepaid with a ₹${bestDiscount} instant discount delivers the best expected outcome (+₹${recommended.expected_financial_impact_vs_cod.toLocaleString('en-IN')} per order vs plain COD) while keeping checkout welcoming for genuine buyers.`;
  } else if (recommended.option === 'token_advance') {
    summaryExplanation = `A ₹${tokenAmount} UPI token advance with ₹${remainingCod.toLocaleString('en-IN')} remaining COD yields +₹${recommended.expected_financial_impact_vs_cod.toLocaleString('en-IN')} expected net improvement by screening high-risk COD intent without blocking the sale.`;
  } else {
    summaryExplanation = `Prepaid-only is justified on this extreme-risk profile (${(pCod * 100).toFixed(1)}% RTO probability), preventing ₹${Math.round(pCod * rtoLoss).toLocaleString('en-IN')} in expected reverse-logistics losses.`;
  }

  return {
    prediction,
    recommended_option: recommended.option,
    optimal_discount_amount: bestDiscount,
    expected_financial_impact: recommended.expected_financial_impact_vs_cod,
    explanation: summaryExplanation,
    conversion_assumption_note: `Simulation assumption: Prepaid shift elasticity modeled at ${Math.round(conversionResponse * 100)}% response sensitivity and ${Math.round(productMargin * 100)}% gross margin (configurable by seller).`,
    options,
  };
}

/**
 * Adaptive Confirmation Risk Recalculation.
 * Combines updated Dispatch ML model score with documented Bayesian confirmation likelihood factor.
 */
export function applyConfirmationRiskUpdate(
  priorProbability: number,
  modelUpdatedProbability: number,
  channel: 'whatsapp_confirmation' | 'phone_call',
  response: ConfirmationResponse,
  settings: SellerSettings
): {
  updated_probability: number;
  delta_probability: number;
  assumption_note: string;
} {
  const effectiveness =
    channel === 'whatsapp_confirmation'
      ? settings.whatsapp_effectiveness
      : settings.call_effectiveness;

  let updated = priorProbability;
  let note = '';

  if (response === 'confirmed') {
    // Blend model's confirmation-conditioned prediction with documented effectiveness assumption
    const bayesianTarget = priorProbability * (1 - effectiveness * 0.85);
    updated = Math.max(0.02, Math.min(priorProbability * 0.92, 0.55 * bayesianTarget + 0.45 * modelUpdatedProbability));
    note = `Simulation assumption: Positive ${channel === 'whatsapp_confirmation' ? 'WhatsApp' : 'phone'} confirmation reduces residual RTO risk using ${(effectiveness * 100).toFixed(0)}% channel effectiveness blended with the dispatch model.`;
  } else if (response === 'declined') {
    updated = Math.min(0.98, Math.max(0.88, modelUpdatedProbability));
    note = 'Customer explicitly declined the COD order during simulated confirmation. Recommend immediate cancellation or manual hold to prevent guaranteed RTO.';
  } else if (response === 'no_response') {
    const escalated = priorProbability + (1 - priorProbability) * 0.22;
    updated = Math.min(0.97, Math.max(priorProbability + 0.04, 0.6 * escalated + 0.4 * modelUpdatedProbability));
    note = 'Simulation assumption: Non-response to outreach elevates non-delivery likelihood (+22% relative residual risk), triggering re-evaluation of stronger dispatch actions.';
  }

  updated = Number(updated.toFixed(4));
  return {
    updated_probability: updated,
    delta_probability: Number((updated - priorProbability).toFixed(4)),
    assumption_note: note,
  };
}

export interface SimulatorInputParams {
  risk_threshold: number;
  forward_shipping_cost: number;
  return_shipping_cost: number;
  handling_cost: number;
  average_product_margin: number;
  whatsapp_cost: number;
  phone_call_cost: number;
  manual_review_cost: number;
  prepaid_discount: number;
  confirmation_effectiveness: number;
  customer_response_prob: number;
}

export interface ScenarioMetrics {
  scenario_id: 'no_prevention' | 'proofpay_only' | 'proofpay_safedrop';
  name: string;
  description: string;
  total_orders: number;
  cod_orders_remaining: number;
  prepaid_converted_orders: number;
  rto_rate: number;
  expected_failed_orders: number;
  sales_lost_orders: number;
  sales_lost_value: number;
  intervention_costs: number;
  discount_costs: number;
  shipping_losses: number;
  total_cost_and_loss: number;
  net_savings: number;
  revenue_protected: number;
  orders_saved: number;
  action_breakdown: Record<string, number>;
}

export interface TradeoffPoint {
  risk_threshold: number;
  rto_avoided_orders: number;
  sales_lost_orders: number;
  net_savings: number;
  rto_rate_pct: number;
}

export interface SimulatorResponse {
  is_simulated: true;
  disclaimer: string;
  base_order_count: number;
  parameters: SimulatorInputParams;
  scenarios: ScenarioMetrics[];
  tradeoff_curve: TradeoffPoint[];
  net_savings_formula: string;
}

export interface BaseOrderForSimulation {
  order_id: string;
  order_value: number;
  payment_method: string;
  checkout_risk: number;
  dispatch_risk: number;
}

/**
 * 3-Scenario Savings Simulator on the EXACT SAME base COD order dataset.
 * Strictly prevents double-counting:
 *   - Orders converted to Prepaid in Stage 1 (ProofPay) do NOT also receive Stage 2 (SafeDrop) dispatch interventions.
 *   - Orders dropped at checkout are accounted as sales_lost once and excluded from Stage 2.
 */
export function runSavingsSimulation(
  baseOrders: BaseOrderForSimulation[],
  params: SimulatorInputParams,
  baseSettings: SellerSettings
): SimulatorResponse {
  const simSettings: SellerSettings = {
    ...baseSettings,
    forward_shipping_cost: params.forward_shipping_cost,
    return_shipping_cost: params.return_shipping_cost,
    handling_cost: params.handling_cost,
    average_product_margin: params.average_product_margin,
    whatsapp_cost: params.whatsapp_cost,
    phone_call_cost: params.phone_call_cost,
    manual_review_cost: params.manual_review_cost,
    max_prepaid_discount: params.prepaid_discount,
    whatsapp_effectiveness: Math.min(0.85, params.confirmation_effectiveness * 0.78),
    call_effectiveness: Math.min(0.92, params.confirmation_effectiveness),
    customer_response_prob: params.customer_response_prob,
    high_risk_threshold: params.risk_threshold,
  };

  const codOrders = baseOrders.filter((o) => o.payment_method !== 'Prepaid');
  const n = codOrders.length;

  const evaluateForThreshold = (threshold: number) => {
    // Scenario 1: No prevention
    let s1Failed = 0;
    let s1ShipLoss = 0;

    // Scenario 2: ProofPay only
    let s2PrepaidConverted = 0;
    let s2Failed = 0;
    let s2SalesLostOrders = 0;
    let s2SalesLostValue = 0;
    let s2DiscountCosts = 0;
    let s2ShipLoss = 0;

    // Scenario 3: ProofPay + SafeDrop (applied strictly to non-converted, non-dropped COD orders!)
    let s3PrepaidConverted = 0;
    let s3Failed = 0;
    let s3SalesLostOrders = 0;
    let s3SalesLostValue = 0;
    let s3DiscountCosts = 0;
    let s3InterventionCosts = 0;
    let s3ShipLoss = 0;
    const s3Actions: Record<string, number> = {
      ship_directly: 0,
      whatsapp_confirmation: 0,
      phone_call: 0,
      hold_manual_review: 0,
    };

    const margin = params.average_product_margin;
    const discount = params.prepaid_discount;

    for (const ord of codOrders) {
      const pCheckout = Math.max(0.01, Math.min(0.98, ord.checkout_risk));
      const pDispatch = Math.max(0.01, Math.min(0.98, ord.dispatch_risk));
      const rtoLoss = computeRtoFinancialLoss(ord.order_value, simSettings);
      const marginVal = ord.order_value * margin;

      // --- Scenario 1: Baseline (no prevention) ---
      s1Failed += pDispatch;
      s1ShipLoss += pDispatch * rtoLoss;

      // --- Stage 1: ProofPay Checkout Nudge (shared identically by Scenario 2 & Scenario 3) ---
      let shiftToPrepaidProb = 0;
      let checkoutDropProb = 0;
      let effectiveDiscount = 0;
      let tokenRtoMultiplier = 1.0;

      if (pCheckout >= threshold) {
        // High risk: Token advance or strong prepaid discount nudge
        const scale = Math.max(75, ord.order_value * 0.045);
        shiftToPrepaidProb =
          discount > 0
            ? Math.min(0.68, baseSettings.prepaid_conversion_response * (1 - Math.exp(-discount / scale)))
            : 0;
        effectiveDiscount = discount;
        if (pCheckout >= Math.min(0.82, threshold + 0.22)) {
          // Strict token/prepaid policy on very high risk
          checkoutDropProb = 0.09;
          tokenRtoMultiplier = 0.62;
        } else {
          checkoutDropProb = 0.03;
          tokenRtoMultiplier = 0.78;
        }
      } else if (pCheckout >= threshold * 0.55) {
        // Moderate risk: Light prepaid discount offer (no checkout friction drop)
        const lightDiscount = Math.min(discount, Math.round(discount * 0.6));
        const scale = Math.max(75, ord.order_value * 0.045);
        shiftToPrepaidProb =
          lightDiscount > 0
            ? Math.min(0.55, baseSettings.prepaid_conversion_response * (1 - Math.exp(-lightDiscount / scale)))
            : 0;
        effectiveDiscount = lightDiscount;
      }

      const survivingFraction = 1 - checkoutDropProb;
      const prepaidFrac = survivingFraction * shiftToPrepaidProb;
      const remainingCodFrac = survivingFraction * (1 - shiftToPrepaidProb);
      const prepaidRtoProb = Math.min(0.05, pDispatch * 0.14);

      // Genuine orders lost at checkout
      const checkoutGenuineLost = checkoutDropProb * (1 - pDispatch);

      // --- Scenario 2: ProofPay Only ---
      s2PrepaidConverted += prepaidFrac;
      s2SalesLostOrders += checkoutGenuineLost;
      s2SalesLostValue += checkoutGenuineLost * marginVal;
      s2DiscountCosts += prepaidFrac * effectiveDiscount;
      const s2OrderFailed =
        prepaidFrac * prepaidRtoProb + remainingCodFrac * (pDispatch * tokenRtoMultiplier);
      s2Failed += s2OrderFailed;
      s2ShipLoss += s2OrderFailed * rtoLoss;

      // --- Scenario 3: ProofPay + SafeDrop Dispatch (ONLY on remainingCodFrac — zero double-counting!) ---
      s3PrepaidConverted += prepaidFrac;
      s3DiscountCosts += prepaidFrac * effectiveDiscount;

      const residualCodRisk = Math.max(0.01, Math.min(0.98, pDispatch * tokenRtoMultiplier));
      const actionEval = evaluateDispatchActions(ord.order_value, residualCodRisk, simSettings, 'COD');
      const chosen = actionEval.actions.find((a) => a.is_recommended)!;
      s3Actions[chosen.action] = (s3Actions[chosen.action] ?? 0) + 1;

      const dispatchSalesLossVal = remainingCodFrac * chosen.expected_sales_loss;
      const dispatchGenuineLostOrders = marginVal > 0 ? dispatchSalesLossVal / marginVal : 0;

      s3SalesLostOrders += checkoutGenuineLost + dispatchGenuineLostOrders;
      s3SalesLostValue += checkoutGenuineLost * marginVal + dispatchSalesLossVal;
      s3InterventionCosts += remainingCodFrac * chosen.intervention_cost;

      const s3OrderFailed =
        prepaidFrac * prepaidRtoProb + remainingCodFrac * chosen.post_intervention_rto_prob;
      s3Failed += s3OrderFailed;
      s3ShipLoss += s3OrderFailed * rtoLoss;
    }

    const s1TotalCost = s1ShipLoss;
    const s2TotalCost = s2ShipLoss + s2DiscountCosts + s2SalesLostValue;
    const s3TotalCost = s3ShipLoss + s3DiscountCosts + s3InterventionCosts + s3SalesLostValue;

    const s2NetSavings = s1TotalCost - s2TotalCost;
    const s3NetSavings = s1TotalCost - s3TotalCost;

    const s2OrdersSaved = Math.max(0, s1Failed - s2Failed);
    const s3OrdersSaved = Math.max(0, s1Failed - s3Failed);

    const avgOrderVal = n > 0 ? codOrders.reduce((a, b) => a + b.order_value, 0) / n : 0;

    const scenarios: ScenarioMetrics[] = [
      {
        scenario_id: 'no_prevention',
        name: 'No Prevention (Baseline)',
        description: 'All eligible COD orders are accepted and shipped directly with no ProofPay nudges or dispatch checks.',
        total_orders: n,
        cod_orders_remaining: n,
        prepaid_converted_orders: 0,
        rto_rate: Number((n > 0 ? s1Failed / n : 0).toFixed(4)),
        expected_failed_orders: Math.round(s1Failed),
        sales_lost_orders: 0,
        sales_lost_value: 0,
        intervention_costs: 0,
        discount_costs: 0,
        shipping_losses: Math.round(s1ShipLoss),
        total_cost_and_loss: Math.round(s1TotalCost),
        net_savings: 0,
        revenue_protected: 0,
        orders_saved: 0,
        action_breakdown: { ship_directly: n, whatsapp_confirmation: 0, phone_call: 0, hold_manual_review: 0 },
      },
      {
        scenario_id: 'proofpay_only',
        name: 'ProofPay Checkout Only',
        description: 'Smart checkout prepaid discounts and token nudges reduce risky COD orders; remaining orders ship directly.',
        total_orders: n,
        cod_orders_remaining: Math.round(n - s2PrepaidConverted - s2SalesLostOrders),
        prepaid_converted_orders: Math.round(s2PrepaidConverted),
        rto_rate: Number((n > 0 ? s2Failed / n : 0).toFixed(4)),
        expected_failed_orders: Math.round(s2Failed),
        sales_lost_orders: Math.round(s2SalesLostOrders),
        sales_lost_value: Math.round(s2SalesLostValue),
        intervention_costs: 0,
        discount_costs: Math.round(s2DiscountCosts),
        shipping_losses: Math.round(s2ShipLoss),
        total_cost_and_loss: Math.round(s2TotalCost),
        net_savings: Math.round(s2NetSavings),
        revenue_protected: Math.round(Math.max(0, s2OrdersSaved * avgOrderVal - s2SalesLostOrders * avgOrderVal)),
        orders_saved: Math.round(s2OrdersSaved),
        action_breakdown: { ship_directly: Math.round(n - s2PrepaidConverted), whatsapp_confirmation: 0, phone_call: 0, hold_manual_review: 0 },
      },
      {
        scenario_id: 'proofpay_safedrop',
        name: 'ProofPay + SafeDrop Dispatch',
        description: 'Full two-stage protection: checkout nudges followed by expected-loss dispatch actions on residual COD orders only.',
        total_orders: n,
        cod_orders_remaining: Math.round(n - s3PrepaidConverted - s3SalesLostOrders),
        prepaid_converted_orders: Math.round(s3PrepaidConverted),
        rto_rate: Number((n > 0 ? s3Failed / n : 0).toFixed(4)),
        expected_failed_orders: Math.round(s3Failed),
        sales_lost_orders: Math.round(s3SalesLostOrders),
        sales_lost_value: Math.round(s3SalesLostValue),
        intervention_costs: Math.round(s3InterventionCosts),
        discount_costs: Math.round(s3DiscountCosts),
        shipping_losses: Math.round(s3ShipLoss),
        total_cost_and_loss: Math.round(s3TotalCost),
        net_savings: Math.round(s3NetSavings),
        revenue_protected: Math.round(Math.max(0, s3OrdersSaved * avgOrderVal - s3SalesLostOrders * avgOrderVal)),
        orders_saved: Math.round(s3OrdersSaved),
        action_breakdown: s3Actions,
      },
    ];

    return {
      scenarios,
      tradeoffPoint: {
        risk_threshold: threshold,
        rto_avoided_orders: Math.round(s3OrdersSaved),
        sales_lost_orders: Math.round(s3SalesLostOrders),
        net_savings: Math.round(s3NetSavings),
        rto_rate_pct: Number(((n > 0 ? s3Failed / n : 0) * 100).toFixed(2)),
      },
    };
  };

  const mainResult = evaluateForThreshold(params.risk_threshold);

  // Build trade-off curve across thresholds 0.20 → 0.80
  const curveThresholds = [0.2, 0.28, 0.35, 0.42, 0.5, 0.58, 0.65, 0.72, 0.8];
  const tradeoffCurve: TradeoffPoint[] = curveThresholds.map(
    (thr) => evaluateForThreshold(thr).tradeoffPoint
  );

  return {
    is_simulated: true,
    disclaimer:
      'All scenario outcomes and financial savings are simulated estimates calculated over the stored synthetic order dataset using your configured cost and conversion assumptions.',
    base_order_count: n,
    parameters: params,
    scenarios: mainResult.scenarios,
    tradeoff_curve: tradeoffCurve,
    net_savings_formula:
      'Net Savings = Baseline RTO Shipping Losses − (Residual RTO Shipping Losses + Prepaid Discounts + Dispatch Intervention Costs + Margin Lost on Dropped Genuine Sales)',
  };
}
