export type RiskBand = 'Low' | 'Medium' | 'High';

export type DispatchAction =
  | 'ship_directly'
  | 'whatsapp_confirmation'
  | 'phone_call'
  | 'hold_manual_review';

export type PaymentOptionType =
  | 'cod_normal'
  | 'prepaid_discount'
  | 'token_advance'
  | 'prepaid_only';

export type OrderStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Held'
  | 'Dispatched'
  | 'Delivered'
  | 'RTO'
  | 'Cancelled';

export type ConfirmationResponse = 'none' | 'confirmed' | 'declined' | 'no_response';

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

export interface SyntheticOrderRecord {
  order_id: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  customer_cohort: 'trusted' | 'new_tier2' | 'moderate' | 'high_risk';
  order_timestamp: string;
  order_value: number;
  product_category: string;
  payment_method: 'COD' | 'Prepaid' | 'Token_COD';
  customer_tenure_days: number;
  prev_cod_orders: number;
  prev_successful_deliveries: number;
  prev_rto_count: number;
  city: string;
  state: string;
  city_tier: number;
  pincode: string;
  address_completeness: number;
  phone_verified: boolean;
  delivery_distance_km: number;
  courier_service: string;
  confirmation_response: ConfirmationResponse;
  actual_outcome: 'Delivered' | 'RTO' | 'Pending' | 'Cancelled';
  rto_label: number;
  order_status: OrderStatus;
}

export interface CheckoutFeaturesInput {
  customer_tenure_days: number;
  prev_cod_orders: number;
  prev_successful_deliveries: number;
  prev_rto_count: number;
  city: string;
  pincode: string;
  order_value: number;
  product_category: string;
  order_hour: number;
  payment_method: 'COD' | 'Prepaid' | 'Token_COD';
}

export interface DispatchFeaturesInput extends CheckoutFeaturesInput {
  address_completeness: number;
  phone_verified: boolean;
  delivery_distance_km: number;
  courier_service: string;
  confirmation_response: ConfirmationResponse;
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
  risk_band: RiskBand;
  top_factors: FactorContribution[];
  explanation: string;
}

export interface ActionCostBreakdown {
  action: DispatchAction;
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
  recommended_action: DispatchAction;
  recommended_label: string;
  expected_savings: number;
  explanation: string;
  actions: ActionCostBreakdown[];
}

export interface CheckoutPaymentOption {
  option: PaymentOptionType;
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
  recommended_option: PaymentOptionType;
  optimal_discount_amount: number;
  expected_financial_impact: number;
  explanation: string;
  conversion_assumption_note: string;
  options: CheckoutPaymentOption[];
}

export interface ModelMetricsSummary {
  roc_auc: number;
  pr_auc: number;
  brier_score: number;
  brier_score_raw: number;
  precision: number;
  recall: number;
  f1_score: number;
  accuracy: number;
  threshold: number;
}

export interface CalibrationBin {
  bin_index: number;
  bin_label: string;
  mean_predicted: number;
  observed_rate: number;
  count: number;
}

export interface FeatureImportanceItem {
  feature: string;
  label: string;
  gbdt_importance: number;
  logistic_importance: number;
}

export interface StageModelReport {
  stage: 'checkout' | 'dispatch';
  selected_model: string;
  logistic_regression: ModelMetricsSummary;
  gbdt_main: ModelMetricsSummary;
  calibration_curve: CalibrationBin[];
  feature_importance: FeatureImportanceItem[];
  features_used: string[];
}

export interface ModelArtifact {
  trained_at: string;
  random_seed: number;
  dataset_summary: {
    total_orders: number;
    train_size: number;
    val_size: number;
    test_size: number;
    train_period: string;
    val_period: string;
    test_period: string;
    overall_rto_rate: number;
    cod_rto_rate: number;
    prepaid_rto_rate: number;
    note: string;
  };
  priors: {
    global_rto_rate: number;
    pincode_risk: Record<string, number>;
    category_risk: Record<string, number>;
    courier_risk: Record<string, number>;
    city_tier_map: Record<string, number>;
  };
  checkout: {
    feature_names: string[];
    scaler_mean: number[];
    scaler_std: number[];
    logistic: {
      weights: number[];
      bias: number;
      platt_a: number;
      platt_b: number;
    };
    gbdt: {
      base_score: number;
      learning_rate: number;
      trees: DecisionTreeNode[];
      platt_a: number;
      platt_b: number;
    };
    report: StageModelReport;
  };
  dispatch: {
    feature_names: string[];
    scaler_mean: number[];
    scaler_std: number[];
    logistic: {
      weights: number[];
      bias: number;
      platt_a: number;
      platt_b: number;
    };
    gbdt: {
      base_score: number;
      learning_rate: number;
      trees: DecisionTreeNode[];
      platt_a: number;
      platt_b: number;
    };
    report: StageModelReport;
  };
}

export interface DecisionTreeNode {
  is_leaf: boolean;
  value: number;
  samples: number;
  feature_idx?: number;
  threshold?: number;
  gain?: number;
  left?: DecisionTreeNode;
  right?: DecisionTreeNode;
}
