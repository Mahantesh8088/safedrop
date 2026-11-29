import axios from 'axios';

export const api = axios.create({
  baseURL: '/api',
  timeout: 20000,
});

export function formatINR(amount: number, showDecimals: boolean = false): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(num);
}

export function formatPct(ratio: number, decimals: number = 1): string {
  const num = Number.isFinite(ratio) ? ratio : 0;
  return `${(num * 100).toFixed(decimals)}%`;
}

export function formatDateShort(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export const ACTION_LABEL_MAP: Record<string, string> = {
  ship_directly: 'Ship Directly',
  whatsapp_confirmation: 'WhatsApp Confirm',
  phone_call: 'Phone Call',
  hold_manual_review: 'Manual Hold',
};

export interface DashboardSummary {
  total_orders: number;
  cod_orders: number;
  cod_share: number;
  predicted_rto_rate: number;
  cod_predicted_rto_rate: number;
  actual_rto_rate: number;
  high_risk_orders: number;
  failed_orders: number;
  estimated_rto_cost: number;
  estimated_net_savings: number;
  date_range: { from: string; to: string };
  pending_alerts: {
    order_id: string;
    customer_name: string;
    city: string;
    order_value: number;
    dispatch_risk_score: number;
    recommended_action: string;
    order_timestamp: string;
  }[];
}

export interface DashboardCharts {
  orders_over_time: {
    period: string;
    full_date: string;
    total_orders: number;
    cod_orders: number;
    predicted_rto_pct: number;
    actual_rto_pct: number;
  }[];
  rto_by_risk_band: {
    risk_band: string;
    orders: number;
    predicted_rto_pct: number;
    actual_rto_pct: number;
  }[];
  orders_by_action: {
    action: string;
    label: string;
    count: number;
    estimated_savings: number;
  }[];
  predicted_vs_actual: {
    period: string;
    predicted_rto_pct: number;
    actual_rto_pct: number;
  }[];
  estimated_savings: {
    period: string;
    weekly_savings: number;
    cumulative_savings: number;
    baseline_exposure: number;
  }[];
}

export interface OrderSummaryRow {
  order_id: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  order_timestamp: string;
  order_value: number;
  product_category: string;
  payment_method: 'COD' | 'Prepaid' | 'Token_COD';
  customer_tenure_days?: number;
  prev_cod_orders?: number;
  prev_successful_deliveries?: number;
  prev_rto_count?: number;
  city: string;
  state: string;
  pincode: string;
  address_completeness: number;
  phone_verified: number | boolean;
  delivery_distance_km: number;
  courier_service: string;
  confirmation_response: 'none' | 'confirmed' | 'declined' | 'no_response';
  checkout_risk: number;
  checkout_risk_score: number;
  dispatch_risk: number;
  dispatch_risk_score: number;
  risk_band: 'Low' | 'Medium' | 'High';
  recommended_action: 'ship_directly' | 'whatsapp_confirmation' | 'phone_call' | 'hold_manual_review';
  actual_action: string;
  order_status: 'Pending' | 'Confirmed' | 'Held' | 'Dispatched' | 'Delivered' | 'RTO' | 'Cancelled';
  actual_outcome: string;
  prediction_explanation: string;
  discount_applied: number;
  token_paid: number;
  is_synthetic: number;
}

export interface FactorContribution {
  feature: string;
  label: string;
  value_display: string;
  impact: number;
  direction: 'increases_risk' | 'reduces_risk';
}

export interface PredictionResult {
  stage: 'checkout' | 'dispatch';
  model_used: string;
  rto_probability: number;
  raw_probability: number;
  risk_score: number;
  risk_band: 'Low' | 'Medium' | 'High';
  top_factors: FactorContribution[];
  explanation: string;
}

export interface ActionCostBreakdown {
  action: 'ship_directly' | 'whatsapp_confirmation' | 'phone_call' | 'hold_manual_review';
  label: string;
  intervention_cost: number;
  post_intervention_rto_prob: number;
  expected_rto_loss: number;
  expected_sales_loss: number;
  expected_loss: number;
  savings_vs_ship_directly: number;
  is_recommended: boolean;
}

export interface ActionEngineResult {
  rto_probability: number;
  rto_financial_loss_if_occurs: number;
  order_margin_value: number;
  recommended_action: 'ship_directly' | 'whatsapp_confirmation' | 'phone_call' | 'hold_manual_review';
  recommended_label: string;
  expected_savings: number;
  explanation: string;
  actions: ActionCostBreakdown[];
}

export interface OrderDetailResponse {
  order: OrderSummaryRow & {
    customer_tenure_days: number;
    prev_cod_orders: number;
    prev_successful_deliveries: number;
    prev_rto_count: number;
    financial_calculations: ActionEngineResult;
  };
  customer: Record<string, unknown>;
  checkout_prediction: PredictionResult;
  dispatch_prediction: PredictionResult;
  action_evaluation: ActionEngineResult;
  interventions: {
    id: number;
    channel: string;
    message_preview: string;
    response: string;
    intervention_cost: number;
    prior_risk_prob: number;
    updated_risk_prob: number;
    prior_action: string;
    updated_action: string;
    assumption_note: string;
    is_simulated: number;
    provider?: string;
    provider_message_id?: string | null;
    delivery_status?: string;
    recipient_phone?: string | null;
    created_at: string;
  }[];
}

export interface WhatsAppPublicStatus {
  provider: 'meta' | 'twilio' | 'simulated';
  live_enabled: boolean;
  configured: boolean;
  safe_test_recipient_configured: boolean;
  safe_test_recipient_masked: string | null;
  webhook_path: string;
  template_name: string | null;
  webhook_signature_enforced: boolean;
}

export interface SellerSettings {
  id: number;
  forward_shipping_cost: number;
  return_shipping_cost: number;
  handling_cost: number;
  average_product_margin: number;
  whatsapp_cost: number;
  phone_call_cost: number;
  manual_review_cost: number;
  max_prepaid_discount: number;
  low_risk_threshold: number;
  high_risk_threshold: number;
  whatsapp_effectiveness: number;
  call_effectiveness: number;
  customer_response_prob: number;
  prepaid_conversion_response: number;
  target_conversion_rate: number;
  updated_at: string;
}

export interface CheckoutPaymentOption {
  option: 'cod_normal' | 'prepaid_discount' | 'token_advance' | 'prepaid_only';
  title: string;
  subtitle: string;
  available: boolean;
  is_recommended: boolean;
  discount_amount: number;
  token_amount: number;
  remaining_cod_amount: number;
  final_payable_amount: number;
  estimated_conversion_rate: number;
  expected_rto_probability: number;
  expected_net_profit: number;
  expected_financial_impact_vs_cod: number;
  reason: string;
}

export interface CheckoutSimulationResult {
  prediction: PredictionResult;
  recommended_option: 'cod_normal' | 'prepaid_discount' | 'token_advance' | 'prepaid_only';
  optimal_discount_amount: number;
  expected_financial_impact: number;
  explanation: string;
  conversion_assumption_note: string;
  options: CheckoutPaymentOption[];
}

export interface SimulatorResponse {
  is_simulated: true;
  disclaimer: string;
  base_order_count: number;
  parameters: Record<string, number>;
  scenarios: {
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
  }[];
  tradeoff_curve: {
    risk_threshold: number;
    rto_avoided_orders: number;
    sales_lost_orders: number;
    net_savings: number;
    rto_rate_pct: number;
  }[];
  net_savings_formula: string;
}

export interface AssistantStatus {
  configured: boolean;
  model: string;
  seller: {
    seller_id: string;
    seller_name: string;
    store_name: string;
  };
  connected_data_sources: string[];
  unavailable_data_sources: string[];
}

export interface AssistantPendingAction {
  action_id: string;
  action_type: 'update_order_status';
  target_order_id: string;
  customer_name: string;
  order_value: number;
  current_status: string;
  proposed_status: string;
  reason: string;
  summary: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'expired';
  expires_at: string;
}

export interface AssistantMessage {
  id: number;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  tools_used: string[];
  data_sources: string[];
  is_demo_data: boolean;
  pending_action: AssistantPendingAction | null;
  created_at: string;
}

export interface AssistantConversationSummary {
  conversation_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface AssistantChatResponse {
  conversation_id: string;
  message: AssistantMessage;
}

export interface AssistantConfirmResponse {
  action_id: string;
  status: 'confirmed' | 'cancelled';
  order_id: string;
  new_order_status?: string;
  summary: string;
  message: AssistantMessage;
}

