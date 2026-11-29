import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Sliders,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
  ShoppingBag,
  Info,
  Clock,
  Search,
  RefreshCw,
  PauseCircle,
  Truck,
  XCircle,
  MessageSquare,
  CreditCard,
} from 'lucide-react';
import {
  ACTION_LABEL_MAP,
  api,
  formatINR,
  formatPct,
  type CheckoutSimulationResult,
  type OrderSummaryRow,
  type WhatsAppPublicStatus,
} from '../lib/api';

interface ProofPayCheckoutPageProps {
  onOrderCreated: (orderId: string) => void;
  onInspectOrder: (orderId: string) => void;
}

type SampleProfileKey =
  | 'trusted'
  | 'new_tier2'
  | 'moderate_fashion'
  | 'tier3_beauty'
  | 'high_ticket_watch'
  | 'high_risk';

interface BuyerProfileForm {
  profile_key: SampleProfileKey;
  customer_name: string;
  customer_phone: string;
  customer_tenure_days: number;
  prev_cod_orders: number;
  prev_successful_deliveries: number;
  prev_rto_count: number;
  city: string;
  pincode: string;
  order_value: number;
  product_category: string;
  product_name: string;
  product_image: string;
  order_hour: number;
  payment_method: 'COD' | 'Prepaid' | 'Token_COD';
  address_completeness: number;
  phone_verified: boolean;
  courier_service: string;
}

const DEMO_PROFILES: Record<SampleProfileKey, BuyerProfileForm> = {
  trusted: {
    profile_key: 'trusted',
    customer_name: 'Priya Deshmukh',
    customer_phone: '+91 98204 51290',
    customer_tenure_days: 510,
    prev_cod_orders: 9,
    prev_successful_deliveries: 9,
    prev_rto_count: 0,
    city: 'Pune',
    pincode: '411038',
    order_value: 1899,
    product_category: 'Footwear',
    product_name: 'Kora Minimalist Leather Sneakers',
    product_image: '/src/assets/images/product_sneakers_checkout_1795807312221.jpg',
    order_hour: 14,
    payment_method: 'COD',
    address_completeness: 0.96,
    phone_verified: true,
    courier_service: 'BlueDart',
  },
  new_tier2: {
    profile_key: 'new_tier2',
    customer_name: 'Arjun Verma',
    customer_phone: '+91 97841 20934',
    customer_tenure_days: 6,
    prev_cod_orders: 0,
    prev_successful_deliveries: 0,
    prev_rto_count: 0,
    city: 'Jaipur',
    pincode: '302015',
    order_value: 2399,
    product_category: 'Fashion & Apparel',
    product_name: 'Kora Minimalist Leather Sneakers',
    product_image: '/src/assets/images/product_sneakers_checkout_1795807312221.jpg',
    order_hour: 19,
    payment_method: 'COD',
    address_completeness: 0.78,
    phone_verified: true,
    courier_service: 'Delhivery',
  },
  moderate_fashion: {
    profile_key: 'moderate_fashion',
    customer_name: 'Meera Nair',
    customer_phone: '+91 94471 11234',
    customer_tenure_days: 92,
    prev_cod_orders: 3,
    prev_successful_deliveries: 2,
    prev_rto_count: 1,
    city: 'Surat',
    pincode: '395007',
    order_value: 2799,
    product_category: 'Fashion & Apparel',
    product_name: 'Kora Structured Linen Co-ord Set',
    product_image: '/src/assets/images/product_sneakers_checkout_1795807312221.jpg',
    order_hour: 21,
    payment_method: 'COD',
    address_completeness: 0.68,
    phone_verified: true,
    courier_service: 'Xpressbees',
  },
  tier3_beauty: {
    profile_key: 'tier3_beauty',
    customer_name: 'Sakshi Tiwari',
    customer_phone: '+91 97122 88912',
    customer_tenure_days: 12,
    prev_cod_orders: 1,
    prev_successful_deliveries: 0,
    prev_rto_count: 1,
    city: 'Kanpur',
    pincode: '208016',
    order_value: 1599,
    product_category: 'Beauty & Personal Care',
    product_name: 'Kora Botanical Barrier Serum Trio',
    product_image: '/src/assets/images/product_headphones_checkout_1795807310836.jpg',
    order_hour: 23,
    payment_method: 'COD',
    address_completeness: 0.52,
    phone_verified: false,
    courier_service: 'Shadowfax',
  },
  high_ticket_watch: {
    profile_key: 'high_ticket_watch',
    customer_name: 'Karan Malhotra',
    customer_phone: '+91 98114 66702',
    customer_tenure_days: 42,
    prev_cod_orders: 2,
    prev_successful_deliveries: 1,
    prev_rto_count: 1,
    city: 'Lucknow',
    pincode: '226010',
    order_value: 5499,
    product_category: 'Watches & Jewelry',
    product_name: 'Nura Chrono Minimalist Edition',
    product_image: '/src/assets/images/product_headphones_checkout_1795807310836.jpg',
    order_hour: 16,
    payment_method: 'COD',
    address_completeness: 0.65,
    phone_verified: true,
    courier_service: 'Delhivery',
  },
  high_risk: {
    profile_key: 'high_risk',
    customer_name: 'Vikram Rathore',
    customer_phone: '+91 91234 78011',
    customer_tenure_days: 4,
    prev_cod_orders: 3,
    prev_successful_deliveries: 0,
    prev_rto_count: 3,
    city: 'Patna',
    pincode: '800014',
    order_value: 6499,
    product_category: 'Electronics & Accessories',
    product_name: 'Nura One Matte Wireless Headphones',
    product_image: '/src/assets/images/product_headphones_checkout_1795807310836.jpg',
    order_hour: 2,
    payment_method: 'COD',
    address_completeness: 0.28,
    phone_verified: false,
    courier_service: 'Ecom Express',
  },
};

const SAMPLE_PROFILE_META: { key: SampleProfileKey; label: string; tag: string }[] = [
  { key: 'trusted', label: '1. Trusted Repeat Buyer', tag: 'Low Risk' },
  { key: 'new_tier2', label: '2. New Tier-2 Buyer', tag: 'Medium Risk' },
  { key: 'moderate_fashion', label: '3. Repeat Fashion (1 RTO)', tag: 'Medium Risk' },
  { key: 'tier3_beauty', label: '4. Tier-3 Impulse COD', tag: 'Elevated' },
  { key: 'high_ticket_watch', label: '5. High-Ticket Watch COD', tag: 'High Value' },
  { key: 'high_risk', label: '6. Late-Night Repeat RTO', tag: 'High Risk' },
];

function getCategoryProductPreview(category: string): { name: string; image: string } {
  if (category === 'Electronics & Accessories' || category === 'Watches & Jewelry') {
    return {
      name: `${category} Order`,
      image: '/src/assets/images/product_headphones_checkout_1795807310836.jpg',
    };
  }
  return {
    name: `${category} Order`,
    image: '/src/assets/images/product_sneakers_checkout_1795807312221.jpg',
  };
}

const CITY_PINCODES: Record<string, string> = {
  Mumbai: '400050',
  Bengaluru: '560034',
  Delhi: '110017',
  Hyderabad: '500081',
  Pune: '411038',
  Chennai: '600042',
  Jaipur: '302015',
  Lucknow: '226010',
  Indore: '452010',
  Surat: '395007',
  Nagpur: '440010',
  Coimbatore: '641018',
  Kochi: '682016',
  Bhopal: '462016',
  Patna: '800014',
  Kanpur: '208016',
  Ranchi: '834008',
};

const CATEGORIES = [
  'Fashion & Apparel',
  'Electronics & Accessories',
  'Footwear',
  'Beauty & Personal Care',
  'Home & Kitchen',
  'Watches & Jewelry',
];

export function ProofPayCheckoutPage({ onOrderCreated, onInspectOrder }: ProofPayCheckoutPageProps) {
  const navigate = useNavigate();
  const [sourceMode, setSourceMode] = useState<'pending' | 'samples'>('pending');
  const [form, setForm] = useState<BuyerProfileForm>(DEMO_PROFILES.trusted);
  const [pendingOrders, setPendingOrders] = useState<OrderSummaryRow[]>([]);
  const [pendingLoading, setPendingLoading] = useState(false);
  const [pendingRiskFilter, setPendingRiskFilter] = useState<'All' | 'High' | 'Medium' | 'Low'>('All');
  const [pendingSearch, setPendingSearch] = useState('');
  const [selectedPendingOrder, setSelectedPendingOrder] = useState<OrderSummaryRow | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [sendingAndConfirming, setSendingAndConfirming] = useState(false);
  const [customMessage, setCustomMessage] = useState('');
  const [overridePhone, setOverridePhone] = useState('');
  const [waStatus, setWaStatus] = useState<WhatsAppPublicStatus | null>(null);
  const [decisionFeedback, setDecisionFeedback] = useState<{
    order_id: string;
    new_status: string;
    message: string;
    message_sent?: string;
  } | null>(null);

  const [optimizer, setOptimizer] = useState({
    max_discount: 200,
    prepaid_conversion_response: 0.48,
    product_margin: 0.35,
    target_conversion_rate: 0.85,
  });
  const [showOptimizer, setShowOptimizer] = useState(false);

  const [simResult, setSimResult] = useState<CheckoutSimulationResult | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const [selectedOption, setSelectedOption] = useState<
    'cod_normal' | 'prepaid_discount' | 'token_advance' | 'prepaid_only'
  >('cod_normal');

  const [placing, setPlacing] = useState(false);
  const [placedOrder, setPlacedOrder] = useState<{
    order_id: string;
    payment_method: string;
    order_status: string;
    order_value: number;
    discount_applied: number;
    token_paid: number;
    final_payable_now: number;
    remaining_cod: number;
    checkout_prediction: { risk_score: number; risk_band: string };
    dispatch_prediction: { risk_score: number; risk_band: string };
    action_evaluation: { recommended_action: string; recommended_label: string; expected_savings: number };
    message_sent?: string;
  } | null>(null);

  const loadOrderIntoForm = useCallback((order: OrderSummaryRow) => {
    const preview = getCategoryProductPreview(order.product_category);
    const parsedHour = new Date(order.order_timestamp).getUTCHours();
    setSelectedPendingOrder(order);
    setPlacedOrder(null);
    setDecisionFeedback(null);
    setForm({
      profile_key:
        order.risk_band === 'High'
          ? 'high_risk'
          : order.risk_band === 'Medium'
            ? 'new_tier2'
            : 'trusted',
      customer_name: order.customer_name,
      customer_phone: order.customer_phone,
      customer_tenure_days: Number(order.customer_tenure_days ?? 30),
      prev_cod_orders: Number(order.prev_cod_orders ?? 0),
      prev_successful_deliveries: Number(order.prev_successful_deliveries ?? 0),
      prev_rto_count: Number(order.prev_rto_count ?? 0),
      city: order.city,
      pincode: order.pincode,
      order_value: Number(order.order_value),
      product_category: order.product_category,
      product_name: `${preview.name} (${order.order_id})`,
      product_image: preview.image,
      order_hour: Number.isFinite(parsedHour) ? parsedHour : 14,
      payment_method: order.payment_method,
      address_completeness: Number(order.address_completeness ?? 0.75),
      phone_verified: Boolean(order.phone_verified),
      courier_service: order.courier_service || 'Delhivery',
    });
  }, []);

  const fetchPendingOrders = useCallback(
    async (autoSelectFirst = false) => {
      setPendingLoading(true);
      try {
        const res = await api.get<{ items: OrderSummaryRow[] }>('/orders', {
          params: {
            order_status: 'Pending',
            page_size: 60,
            sort_by: 'dispatch_risk_score',
            sort_dir: 'desc',
          },
        });
        const items = res.data.items ?? [];
        setPendingOrders(items);
        if (autoSelectFirst && items.length > 0) {
          loadOrderIntoForm(items[0]);
        }
      } catch {
        // Keep existing list on transient error
      } finally {
        setPendingLoading(false);
      }
    },
    [loadOrderIntoForm]
  );

  useEffect(() => {
    void fetchPendingOrders(true);
    api
      .get<WhatsAppPublicStatus>('/whatsapp/status')
      .then((res) => setWaStatus(res.data))
      .catch(() => {
        // Ignore status check error
      });
  }, [fetchPendingOrders]);

  const filteredPendingOrders = useMemo(() => {
    const q = pendingSearch.trim().toLowerCase();
    return pendingOrders.filter((o) => {
      if (pendingRiskFilter !== 'All' && o.risk_band !== pendingRiskFilter) {
        return false;
      }
      if (q) {
        return (
          o.order_id.toLowerCase().includes(q) ||
          o.customer_name.toLowerCase().includes(q) ||
          o.city.toLowerCase().includes(q) ||
          o.pincode.includes(q)
        );
      }
      return true;
    });
  }, [pendingOrders, pendingRiskFilter, pendingSearch]);

  // Run backend checkout simulation whenever form or discount optimizer settings change
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!/^\d{6}$/.test(form.pincode)) return;
      setSimLoading(true);
      setSimError(null);
      try {
        const res = await api.post<CheckoutSimulationResult>('/checkout/simulate', {
          customer_tenure_days: Number(form.customer_tenure_days),
          prev_cod_orders: Number(form.prev_cod_orders),
          prev_successful_deliveries: Number(form.prev_successful_deliveries),
          prev_rto_count: Number(form.prev_rto_count),
          city: form.city,
          pincode: form.pincode,
          order_value: Number(form.order_value),
          product_category: form.product_category,
          order_hour: Number(form.order_hour),
          payment_method: form.payment_method,
          max_discount: optimizer.max_discount,
          prepaid_conversion_response: optimizer.prepaid_conversion_response,
          product_margin: optimizer.product_margin,
          target_conversion_rate: optimizer.target_conversion_rate,
        });
        setSimResult(res.data);
        setSelectedOption(res.data.recommended_option);
      } catch (err: unknown) {
        const msg =
          (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
            ?.message ?? 'Unable to compute checkout risk prediction.';
        setSimError(msg);
      } finally {
        setSimLoading(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [
    form.customer_tenure_days,
    form.prev_cod_orders,
    form.prev_successful_deliveries,
    form.prev_rto_count,
    form.city,
    form.pincode,
    form.order_value,
    form.product_category,
    form.order_hour,
    form.payment_method,
    optimizer.max_discount,
    optimizer.prepaid_conversion_response,
    optimizer.product_margin,
    optimizer.target_conversion_rate,
  ]);

  const selectDemoProfile = (key: SampleProfileKey) => {
    setSourceMode('samples');
    setSelectedPendingOrder(null);
    setDecisionFeedback(null);
    setForm(DEMO_PROFILES[key]);
    setPlacedOrder(null);
  };

  const handlePendingOrderDecision = async (
    nextStatus: 'Confirmed' | 'Held' | 'Dispatched' | 'Cancelled'
  ) => {
    if (!selectedPendingOrder || decisionBusy) return;
    setDecisionBusy(true);
    setSimError(null);
    try {
      await api.put(`/orders/${encodeURIComponent(selectedPendingOrder.order_id)}/status`, {
        order_status: nextStatus,
      });
      const resolvedId = selectedPendingOrder.order_id;
      setDecisionFeedback({
        order_id: resolvedId,
        new_status: nextStatus,
        message: `Order ${resolvedId} (${selectedPendingOrder.customer_name}) updated from Pending to ${nextStatus}.`,
      });
      setSelectedPendingOrder((prev) =>
        prev ? { ...prev, order_status: nextStatus } : null
      );
      onOrderCreated(resolvedId);
      void fetchPendingOrders(false);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
          ?.message ?? 'Unable to update pending order status.';
      setSimError(msg);
    } finally {
      setDecisionBusy(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (!simResult) return;
    if (!form.customer_name.trim() || !/^\d{6}$/.test(form.pincode)) {
      setSimError('Please provide a valid customer name and 6-digit Indian pincode.');
      return;
    }

    const chosenOpt = simResult.options.find((o) => o.option === selectedOption);
    setPlacing(true);
    setSimError(null);
    try {
      const res = await api.post('/checkout/place-order', {
        customer_name: form.customer_name.trim(),
        customer_phone: form.customer_phone.trim(),
        customer_tenure_days: Number(form.customer_tenure_days),
        prev_cod_orders: Number(form.prev_cod_orders),
        prev_successful_deliveries: Number(form.prev_successful_deliveries),
        prev_rto_count: Number(form.prev_rto_count),
        city: form.city,
        pincode: form.pincode,
        order_value: Number(form.order_value),
        product_category: form.product_category,
        order_hour: Number(form.order_hour),
        payment_method: form.payment_method,
        address_completeness: Number(form.address_completeness),
        phone_verified: form.phone_verified,
        courier_service: form.courier_service,
        selected_payment_option: selectedOption,
        discount_applied: chosenOpt?.discount_amount ?? 0,
        token_paid: chosenOpt?.token_amount ?? 0,
      });
      setPlacedOrder(res.data);
      onOrderCreated(res.data.order_id);
      void fetchPendingOrders(false);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
          ?.message ?? 'Order placement failed.';
      setSimError(msg);
    } finally {
      setPlacing(false);
    }
  };

  const chosenOptionObj = simResult?.options.find((o) => o.option === selectedOption);
  const isNotCashOnDelivery = selectedOption !== 'cod_normal' || form.payment_method !== 'COD';

  const prepaidDueNow = (() => {
    if (selectedOption === 'prepaid_only' || selectedOption === 'prepaid_discount') {
      return chosenOptionObj?.final_payable_amount ?? form.order_value;
    }
    if (selectedOption === 'token_advance') {
      return (
        chosenOptionObj?.token_amount ??
        Math.min(250, Math.max(99, Math.round((form.order_value * 0.1) / 10) * 10))
      );
    }
    if (form.payment_method === 'Prepaid') return form.order_value;
    if (form.payment_method === 'Token_COD') {
      return Math.min(250, Math.max(99, Math.round((form.order_value * 0.1) / 10) * 10));
    }
    return 0;
  })();

  const defaultCustomerMessage = useMemo(() => {
    const orderTag = selectedPendingOrder ? ` (${selectedPendingOrder.order_id})` : '';
    const isToken =
      selectedOption === 'token_advance' ||
      (selectedOption === 'cod_normal' && form.payment_method === 'Token_COD');

    if (isNotCashOnDelivery) {
      if (isToken) {
        const remCod = Math.max(0, form.order_value - prepaidDueNow);
        return `Hi ${form.customer_name}, to confirm your order${orderTag} of ${formatINR(form.order_value)}, please complete the ${formatINR(prepaidDueNow)} prepaid token advance via ProofPay (remaining ${formatINR(remCod)} payable on delivery).`;
      }
      const discountAmt = chosenOptionObj?.discount_amount ?? 0;
      return `Hi ${form.customer_name}, Cash on Delivery is not available for order${orderTag} (${formatINR(form.order_value)}). Please complete your Prepaid payment of ${formatINR(prepaidDueNow)}${discountAmt > 0 ? ` (includes ${formatINR(discountAmt)} instant discount)` : ''} via ProofPay to confirm dispatch.`;
    }
    return `Hi ${form.customer_name}, your Cash on Delivery order${orderTag} of ${formatINR(form.order_value)} is confirmed and scheduled for dispatch to ${form.city}.`;
  }, [
    selectedPendingOrder,
    selectedOption,
    form.payment_method,
    form.customer_name,
    form.order_value,
    form.city,
    isNotCashOnDelivery,
    prepaidDueNow,
    chosenOptionObj?.discount_amount,
  ]);

  useEffect(() => {
    setCustomMessage(defaultCustomerMessage);
  }, [defaultCustomerMessage]);

  const handleSendMessageAndConfirmOrder = async () => {
    if (sendingAndConfirming) return;
    if (!form.customer_name.trim() || !/^\d{6}$/.test(form.pincode)) {
      setSimError('Please provide a valid customer name and 6-digit Indian pincode.');
      return;
    }

    setSendingAndConfirming(true);
    setSimError(null);
    const msgToSend = customMessage.trim() || defaultCustomerMessage;
    const effectiveOption =
      selectedPendingOrder && selectedOption === 'cod_normal' && form.payment_method === 'Prepaid'
        ? 'prepaid_only'
        : selectedPendingOrder && selectedOption === 'cod_normal' && form.payment_method === 'Token_COD'
          ? 'token_advance'
          : selectedOption;

    const discountApplied =
      effectiveOption === 'prepaid_discount' ? (chosenOptionObj?.discount_amount ?? 0) : 0;
    const tokenPaid =
      effectiveOption === 'token_advance'
        ? (chosenOptionObj?.token_amount ?? prepaidDueNow)
        : 0;

    try {
      if (selectedPendingOrder) {
        const res = await api.post<{
          order_id: string;
          payment_method: 'COD' | 'Prepaid' | 'Token_COD';
          order_status: 'Confirmed';
          payable_now: number;
          message_sent: string;
          updated_risk_score: number;
          updated_risk_band: 'Low' | 'Medium' | 'High';
          provider?: string;
          delivery_status?: string;
          is_simulated?: boolean;
        }>(`/orders/${encodeURIComponent(selectedPendingOrder.order_id)}/send-prepaid-confirm`, {
          selected_payment_option: effectiveOption,
          discount_applied: discountApplied,
          token_paid: tokenPaid,
          custom_message: msgToSend,
          override_phone: overridePhone.trim() || undefined,
        });

        const data = res.data;
        setSelectedPendingOrder((prev) =>
          prev
            ? {
                ...prev,
                order_status: 'Confirmed',
                payment_method: data.payment_method,
                dispatch_risk_score: data.updated_risk_score,
                risk_band: data.updated_risk_band,
              }
            : null
        );
        const deliveryTag =
          data.is_simulated === false && data.provider
            ? ` (${data.provider.toUpperCase()}: ${data.delivery_status})`
            : '';
        setDecisionFeedback({
          order_id: data.order_id,
          new_status: 'Confirmed',
          message:
            data.payment_method !== 'COD'
              ? `Prepaid payment link (${formatINR(data.payable_now)}) message sent${deliveryTag} & Order ${data.order_id} confirmed as ${data.payment_method}.`
              : `Confirmation message sent${deliveryTag} & Order ${data.order_id} confirmed.`,
          message_sent: data.message_sent,
        });
        onOrderCreated(data.order_id);
        void fetchPendingOrders(false);
      } else {
        if (!simResult) return;
        const placeRes = await api.post('/checkout/place-order', {
          customer_name: form.customer_name.trim(),
          customer_phone: form.customer_phone.trim(),
          customer_tenure_days: Number(form.customer_tenure_days),
          prev_cod_orders: Number(form.prev_cod_orders),
          prev_successful_deliveries: Number(form.prev_successful_deliveries),
          prev_rto_count: Number(form.prev_rto_count),
          city: form.city,
          pincode: form.pincode,
          order_value: Number(form.order_value),
          product_category: form.product_category,
          order_hour: Number(form.order_hour),
          payment_method: form.payment_method,
          address_completeness: Number(form.address_completeness),
          phone_verified: form.phone_verified,
          courier_service: form.courier_service,
          selected_payment_option: effectiveOption,
          discount_applied: discountApplied,
          token_paid: tokenPaid,
        });

        const created = placeRes.data;
        const notifyRes = await api.post<{
          payment_method: string;
          order_status: string;
          payable_now: number;
          message_sent: string;
          updated_risk_score: number;
          updated_risk_band: string;
        }>(`/orders/${encodeURIComponent(created.order_id)}/send-prepaid-confirm`, {
          selected_payment_option: effectiveOption,
          discount_applied: discountApplied,
          token_paid: tokenPaid,
          custom_message: msgToSend,
          override_phone: overridePhone.trim() || undefined,
        });

        setPlacedOrder({
          ...created,
          payment_method: notifyRes.data.payment_method,
          order_status: notifyRes.data.order_status,
          final_payable_now: notifyRes.data.payable_now,
          remaining_cod:
            notifyRes.data.payment_method === 'Prepaid'
              ? 0
              : Math.max(0, Number(created.order_value) - tokenPaid),
          dispatch_prediction: {
            ...created.dispatch_prediction,
            risk_score: notifyRes.data.updated_risk_score,
            risk_band: notifyRes.data.updated_risk_band,
          },
          message_sent: notifyRes.data.message_sent,
        });
        onOrderCreated(created.order_id);
        void fetchPendingOrders(false);
      }
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
          ?.message ?? 'Failed to send customer message and confirm order.';
      setSimError(msg);
    } finally {
      setSendingAndConfirming(false);
    }
  };

  // Order Confirmation Page after placing an order
  if (placedOrder) {
    return (
      <div className="max-w-2xl mx-auto">
        <div className="rounded-xl border border-slate-200 bg-white p-8 space-y-6">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 shrink-0">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold text-[#0F172A]">
                Order Confirmed & Stored in SafeDrop
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Order <span className="font-mono font-semibold text-[#0F172A]">{placedOrder.order_id}</span> has
                been persisted in SQLite along with Stage 1 checkout and Stage 2 dispatch predictions.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-y border-slate-200 py-5 text-xs">
            <div>
              <div className="text-slate-500">Order ID</div>
              <div className="mt-1 font-mono font-bold text-sm text-[#0F172A]">{placedOrder.order_id}</div>
            </div>
            <div>
              <div className="text-slate-500">Payment Mode</div>
              <div className="mt-1 font-semibold text-sm text-[#0F172A]">{placedOrder.payment_method}</div>
            </div>
            <div>
              <div className="text-slate-500">Paid Now / COD Due</div>
              <div className="mt-1 font-mono font-semibold text-sm text-[#0F172A] tabular-nums">
                {formatINR(placedOrder.final_payable_now)} / {formatINR(placedOrder.remaining_cod)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Initial Status</div>
              <div className="mt-1 font-semibold text-sm text-emerald-700">{placedOrder.order_status}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
              <div className="text-slate-500">Stage 1 Checkout Risk</div>
              <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                {placedOrder.checkout_prediction.risk_score}/100 ({placedOrder.checkout_prediction.risk_band})
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
              <div className="text-slate-500">Stage 2 Dispatch Recommendation</div>
              <div className="mt-1 font-semibold text-sm text-[#0F172A]">
                {placedOrder.action_evaluation.recommended_label}
              </div>
              <div className="mt-0.5 text-slate-500 font-mono">
                Dispatch score: {placedOrder.dispatch_prediction.risk_score}/100
              </div>
            </div>
          </div>

          {placedOrder.message_sent && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-xs space-y-1">
              <div className="font-semibold text-emerald-900 flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5" />
                Customer Notification Logged (Simulated)
              </div>
              <p className="text-emerald-800 leading-relaxed">{placedOrder.message_sent}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onInspectOrder(placedOrder.order_id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Inspect Order Risk Drawer
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => navigate('/orders')}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
            >
              Open Seller Orders Table
            </button>
            <button
              type="button"
              onClick={() => setPlacedOrder(null)}
              className="rounded-lg px-4 py-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              Simulate Another Checkout
            </button>
          </div>
        </div>
      </div>
    );
  }

  const riskColor = (band?: string) => {
    if (band === 'High') return 'text-red-700';
    if (band === 'Medium') return 'text-amber-700';
    return 'text-emerald-700';
  };

  const riskBadgeClass = (band?: string) => {
    if (band === 'High') return 'bg-red-50 text-red-700 border-red-200';
    if (band === 'Medium') return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  };

  return (
    <div className="space-y-6">
      {/* Mode Switcher: Pending Store Orders Queue vs. 6 Sample Checkout Profiles */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A]">
              Checkout Risk Inspector &amp; Pending Orders Queue
            </h2>
            <p className="text-xs text-slate-500">
              Pick a real pending order to inspect its Stage 1 ProofPay risk and make a seller decision, or test 6 sample buyer profiles
            </p>
          </div>
          <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setSourceMode('pending');
                if (!selectedPendingOrder && pendingOrders.length > 0) {
                  loadOrderIntoForm(pendingOrders[0]);
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                sourceMode === 'pending'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Pending Store Orders ({pendingOrders.length})
            </button>
            <button
              type="button"
              onClick={() => selectDemoProfile(form.profile_key)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                sourceMode === 'samples'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              Sample Profiles ({SAMPLE_PROFILE_META.length})
            </button>
          </div>
        </div>

        {sourceMode === 'pending' ? (
          <div className="space-y-3 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['All', 'High', 'Medium', 'Low'] as const).map((band) => (
                  <button
                    key={band}
                    type="button"
                    onClick={() => setPendingRiskFilter(band)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium border transition-colors cursor-pointer ${
                      pendingRiskFilter === band
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {band === 'All' ? `All Pending (${pendingOrders.length})` : `${band} Risk`}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={pendingSearch}
                    onChange={(e) => setPendingSearch(e.target.value)}
                    placeholder="Filter Order ID, customer, city..."
                    className="rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F172A] focus:bg-white focus:outline-none w-56"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void fetchPendingOrders(false)}
                  disabled={pendingLoading}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-[#0F172A] disabled:opacity-50 cursor-pointer"
                  title="Refresh pending orders"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${pendingLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {filteredPendingOrders.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-center text-xs text-slate-500">
                {pendingLoading
                  ? 'Loading pending orders from SafeDrop SQLite...'
                  : 'No pending orders match this filter. Try switching risk band or use Sample Profiles to place a new order.'}
              </div>
            ) : (
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {filteredPendingOrders.map((ord) => {
                  const isSelected = selectedPendingOrder?.order_id === ord.order_id;
                  return (
                    <button
                      key={ord.order_id}
                      type="button"
                      onClick={() => loadOrderIntoForm(ord)}
                      className={`shrink-0 w-60 text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-[#0F172A] bg-slate-50 ring-1 ring-[#0F172A]'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-[#0F172A]">
                          {ord.order_id}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${riskBadgeClass(
                            ord.risk_band
                          )}`}
                        >
                          {ord.risk_band} · {ord.dispatch_risk_score}/100
                        </span>
                      </div>
                      <div className="mt-1.5 text-xs font-medium text-slate-800 truncate">
                        {ord.customer_name}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-500">
                        <span className="truncate">
                          {ord.city} · {ord.payment_method}
                        </span>
                        <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                          {formatINR(ord.order_value)}
                        </span>
                      </div>
                      <div className="mt-1.5 text-[10px] text-slate-500 truncate">
                        Rec: {ACTION_LABEL_MAP[ord.recommended_action] ?? ord.recommended_action}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="border-t border-slate-100 pt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {SAMPLE_PROFILE_META.map((item) => {
              const preset = DEMO_PROFILES[item.key];
              const isActive = !selectedPendingOrder && form.profile_key === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => selectDemoProfile(item.key)}
                  className={`text-left rounded-lg border px-3 py-2.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[#0F172A] bg-slate-50 ring-1 ring-[#0F172A]'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#0F172A] truncate">
                      {item.label}
                    </span>
                    <span className="text-[10px] font-medium text-slate-500 shrink-0">
                      {item.tag}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                    <span className="truncate">
                      {preset.customer_name} · {preset.city}
                    </span>
                    <span className="font-mono font-semibold text-slate-700 tabular-nums">
                      {formatINR(preset.order_value)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Main 2-Column Split: Left = Shopper Checkout & Editable Signals | Right = ProofPay Live Risk & Payment Options */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Storefront Cart + Editable Shopper Parameters */}
        <div className="lg:col-span-6 space-y-5">
          {/* Mock Storefront Cart Header */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <ShoppingBag className="h-4 w-4 text-slate-600" />
                <span>
                  {selectedPendingOrder
                    ? `Pending Order ${selectedPendingOrder.order_id}`
                    : 'Kora Studio Checkout Bag'}
                </span>
              </div>
              {selectedPendingOrder ? (
                <div className="flex items-center gap-2">
                  <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                    {selectedPendingOrder.order_status} · {selectedPendingOrder.courier_service}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPendingOrder(null);
                      setDecisionFeedback(null);
                      setSourceMode('samples');
                    }}
                    className="text-[11px] font-medium text-slate-500 hover:text-[#0F172A] underline cursor-pointer"
                  >
                    Simulate new
                  </button>
                </div>
              ) : (
                <span className="text-xs text-slate-500">1 item · Express Delivery</span>
              )}
            </div>

            <div className="flex items-center gap-4">
              <img
                src={form.product_image}
                alt={form.product_name}
                referrerPolicy="no-referrer"
                className="h-20 w-24 rounded-lg object-cover border border-slate-200 bg-slate-100 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[#0F172A] truncate">{form.product_name}</div>
                <div className="text-xs text-slate-500 mt-0.5">{form.product_category}</div>
                <div className="mt-2 font-mono text-base font-bold text-[#0F172A] tabular-nums">
                  {formatINR(form.order_value)}
                </div>
              </div>
            </div>
          </div>

          {/* Editable Checkout Features */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-[#0F172A]">
                Shopper & Order Signals
              </h3>
              <span className="text-xs text-slate-500">Live edits call /api/checkout/simulate</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Customer Name</label>
                <input
                  type="text"
                  value={form.customer_name}
                  onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Payment Method</label>
                <select
                  value={form.payment_method}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      payment_method: e.target.value as 'COD' | 'Prepaid' | 'Token_COD',
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                >
                  <option value="COD">Cash on Delivery (COD)</option>
                  <option value="Token_COD">Token Advance + COD</option>
                  <option value="Prepaid">Prepaid</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Order Value (INR)</label>
                <input
                  type="number"
                  min={199}
                  max={50000}
                  step={100}
                  value={form.order_value}
                  onChange={(e) => setForm({ ...form, order_value: Number(e.target.value) || 0 })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">City</label>
                <select
                  value={form.city}
                  onChange={(e) => {
                    const nextCity = e.target.value;
                    setForm({
                      ...form,
                      city: nextCity,
                      pincode: CITY_PINCODES[nextCity] ?? form.pincode,
                    });
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                >
                  {Object.keys(CITY_PINCODES).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Pincode (6-digit)</label>
                <input
                  type="text"
                  maxLength={6}
                  value={form.pincode}
                  onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '') })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Product Category</label>
                <select
                  value={form.product_category}
                  onChange={(e) => setForm({ ...form, product_category: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Order Time (Hour IST: {String(form.order_hour).padStart(2, '0')}:00)
                </label>
                <input
                  type="range"
                  min={0}
                  max={23}
                  value={form.order_hour}
                  onChange={(e) => setForm({ ...form, order_hour: Number(e.target.value) })}
                  className="w-full accent-[#0F172A] mt-2"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Account Tenure (Days)</label>
                <input
                  type="number"
                  min={0}
                  max={2000}
                  value={form.customer_tenure_days}
                  onChange={(e) => setForm({ ...form, customer_tenure_days: Math.max(0, Number(e.target.value)) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums text-[#0F172A]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Previous COD Orders</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.prev_cod_orders}
                  onChange={(e) => setForm({ ...form, prev_cod_orders: Math.max(0, Number(e.target.value)) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums text-[#0F172A]"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Prev. Successful Deliveries</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.prev_successful_deliveries}
                  onChange={(e) =>
                    setForm({ ...form, prev_successful_deliveries: Math.max(0, Number(e.target.value)) })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums text-[#0F172A]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Previous RTO Count</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={form.prev_rto_count}
                  onChange={(e) => setForm({ ...form, prev_rto_count: Math.max(0, Number(e.target.value)) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums text-[#0F172A]"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Address Completeness (Post-Order: {Math.round(form.address_completeness * 100)}%)
                </label>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={form.address_completeness}
                  onChange={(e) => setForm({ ...form, address_completeness: Number(e.target.value) })}
                  className="w-full accent-[#0F172A] mt-2"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
                  <input
                    type="checkbox"
                    checked={form.phone_verified}
                    onChange={(e) => setForm({ ...form, phone_verified: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 accent-[#0F172A]"
                  />
                  Phone OTP Verified (used at Dispatch)
                </label>
              </div>
            </div>

            {/* Discount Optimizer Config Toggle */}
            <div className="border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={() => setShowOptimizer((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E3A8A] hover:text-[#0F172A]"
              >
                <Sliders className="h-3.5 w-3.5" />
                {showOptimizer ? 'Hide' : 'Configure'} ProofPay Discount Optimizer Assumptions
              </button>

              {showOptimizer && (
                <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-xs">
                  <div>
                    <label className="block text-slate-600 mb-1">Max Prepaid Discount (₹)</label>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      step={25}
                      value={optimizer.max_discount}
                      onChange={(e) =>
                        setOptimizer({ ...optimizer, max_discount: Number(e.target.value) || 0 })
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">
                      Product Margin ({Math.round(optimizer.product_margin * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={0.1}
                      max={0.7}
                      step={0.05}
                      value={optimizer.product_margin}
                      onChange={(e) =>
                        setOptimizer({ ...optimizer, product_margin: Number(e.target.value) })
                      }
                      className="w-full accent-[#0F172A] mt-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">
                      Prepaid Conversion Response ({Math.round(optimizer.prepaid_conversion_response * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={0.1}
                      max={0.9}
                      step={0.05}
                      value={optimizer.prepaid_conversion_response}
                      onChange={(e) =>
                        setOptimizer({
                          ...optimizer,
                          prepaid_conversion_response: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[#0F172A] mt-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">
                      Target Conversion Rate ({Math.round(optimizer.target_conversion_rate * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={0.6}
                      max={0.98}
                      step={0.02}
                      value={optimizer.target_conversion_rate}
                      onChange={(e) =>
                        setOptimizer({ ...optimizer, target_conversion_rate: Number(e.target.value) })
                      }
                      className="w-full accent-[#0F172A] mt-1.5"
                    />
                  </div>
                  <div className="col-span-2 text-[11px] text-slate-500">
                    Simulation assumption: conversion elasticity models the share of COD shoppers switching to prepaid for a given instant discount.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: ProofPay Live Prediction + Recommended Payment Options + Place Order */}
        <div className="lg:col-span-6 space-y-5">
          {simError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{simError}</span>
            </div>
          )}

          {/* Live Checkout Risk Assessment Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-slate-500">
                  Stage 1 · ProofPay Checkout Risk Prediction
                </div>
                <div className="mt-1 flex items-baseline gap-3">
                  <span
                    className={`font-mono text-3xl font-bold tabular-nums ${riskColor(
                      simResult?.prediction.risk_band
                    )}`}
                  >
                    {simResult ? simResult.prediction.risk_score : '—'}
                  </span>
                  <span className="text-sm text-slate-500 font-mono tabular-nums">
                    / 100 · {simResult ? `${formatPct(simResult.prediction.rto_probability)} RTO prob` : 'Calculating...'}
                  </span>
                </div>
              </div>
              <div className="text-right">
                <div className={`text-sm font-bold ${riskColor(simResult?.prediction.risk_band)}`}>
                  {simResult ? `${simResult.prediction.risk_band} Risk` : '...'}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 font-mono">
                  {simResult
                    ? `Impact: ${simResult.expected_financial_impact >= 0 ? '+' : ''}${formatINR(simResult.expected_financial_impact)}`
                    : ''}
                </div>
              </div>
            </div>

            {simResult && (
              <>
                <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 rounded-lg border border-slate-200 px-3.5 py-2.5">
                  {simResult.prediction.explanation}
                </p>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500">Top Pre-Order Model Factors</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {simResult.prediction.top_factors.slice(0, 4).map((f) => (
                      <span
                        key={f.feature}
                        className={
                          f.direction === 'increases_risk' ? 'text-red-700' : 'text-emerald-700'
                        }
                      >
                        {f.direction === 'increases_risk' ? '↑' : '↓'} {f.label} ({f.value_display})
                      </span>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Payment Options Selector */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-[#0F172A]">
                  ProofPay Recommended Payment Options
                </h3>
                <p className="text-xs text-slate-500">
                  {simLoading ? 'Recalculating optimal payment offer...' : simResult?.explanation}
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {simResult?.options.map((opt) => {
                const isSelected = selectedOption === opt.option;
                return (
                  <button
                    key={opt.option}
                    type="button"
                    disabled={!opt.available}
                    onClick={() => setSelectedOption(opt.option)}
                    className={`w-full text-left rounded-lg border p-4 transition-colors ${
                      !opt.available
                        ? 'border-slate-200 bg-slate-50/70 opacity-60 cursor-not-allowed'
                        : isSelected
                          ? 'border-[#0F172A] bg-slate-50'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#0F172A]">{opt.title}</span>
                          {opt.is_recommended && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              Recommended
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{opt.subtitle}</p>
                        <p className="text-xs text-slate-600 mt-1.5">{opt.reason}</p>
                      </div>

                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <div className="text-sm font-bold text-[#0F172A]">
                          {formatINR(opt.final_payable_amount)}
                        </div>
                        <div
                          className={`text-[11px] font-medium mt-0.5 ${
                            opt.expected_financial_impact_vs_cod > 0
                              ? 'text-emerald-700'
                              : opt.expected_financial_impact_vs_cod < 0
                                ? 'text-red-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {opt.expected_financial_impact_vs_cod >= 0 ? '+' : ''}
                          {formatINR(opt.expected_financial_impact_vs_cod)} vs COD
                        </div>
                      </div>
                    </div>

                    {/* Explicit Rupee Payment Breakdown */}
                    <div className="mt-3 pt-2.5 border-t border-slate-200/70 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-600 font-mono tabular-nums">
                      <span>Discount: {formatINR(opt.discount_amount)}</span>
                      <span>Token Now: {formatINR(opt.token_amount)}</span>
                      <span>Remaining COD: {formatINR(opt.remaining_cod_amount)}</span>
                      <span>Est. RTO: {formatPct(opt.expected_rto_probability)}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {simResult && (
              <div className="flex items-start gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[11px] text-slate-600">
                <Info className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>{simResult.conversion_assumption_note}</span>
              </div>
            )}

            {/* Prepaid Prompt when NOT Cash on Delivery + Customer Message Preview */}
            <div
              className={`rounded-xl border p-4 space-y-2.5 text-xs ${
                isNotCashOnDelivery
                  ? 'border-amber-200 bg-amber-50/70'
                  : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  {isNotCashOnDelivery ? (
                    <CreditCard className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  ) : (
                    <MessageSquare className="h-4 w-4 text-slate-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div
                      className={`font-semibold ${
                        isNotCashOnDelivery ? 'text-amber-900' : 'text-[#0F172A]'
                      }`}
                    >
                      {isNotCashOnDelivery
                        ? `Prepaid Payment Required (${formatINR(prepaidDueNow)}) to Confirm Order`
                        : 'Cash on Delivery Confirmation Message'}
                    </div>
                    <p
                      className={`mt-0.5 text-[11px] leading-relaxed ${
                        isNotCashOnDelivery ? 'text-amber-800' : 'text-slate-600'
                      }`}
                    >
                      {isNotCashOnDelivery
                        ? `This order is not plain Cash on Delivery. Ask ${form.customer_name || 'the customer'} to complete ${formatINR(prepaidDueNow)} prepaid payment before confirming dispatch.`
                        : `Send a confirmation message to ${form.customer_name || 'the customer'} and mark this COD order Confirmed.`}
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="proofpay-customer-msg"
                    className="block text-[11px] font-medium text-slate-600"
                  >
                    Customer Message Preview ({waStatus?.live_enabled ? `Live WhatsApp · ${waStatus.provider.toUpperCase()}` : 'Simulated WhatsApp'})
                  </label>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      waStatus?.live_enabled
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {waStatus?.live_enabled ? 'Live Mode' : 'Simulated'}
                  </span>
                </div>
                <textarea
                  id="proofpay-customer-msg"
                  rows={2}
                  value={customMessage}
                  onChange={(e) => setCustomMessage(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                />
              </div>

              {waStatus?.live_enabled && (
                <div>
                  <label
                    htmlFor="proofpay-override-phone"
                    className="block text-[11px] font-medium text-slate-600 mb-1"
                  >
                    Test WhatsApp Recipient Override (Required for synthetic demo orders if not set in .env)
                  </label>
                  <input
                    id="proofpay-override-phone"
                    type="text"
                    value={overridePhone}
                    onChange={(e) => setOverridePhone(e.target.value)}
                    placeholder="e.g. +91 98XXXXXXXX"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F172A] focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* Seller Decision Panel for Loaded Pending Order OR Place New Order CTA */}
            {selectedPendingOrder ? (
              <div className="border-t border-slate-200 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#0F172A]">
                      Seller Decision for {selectedPendingOrder.order_id}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Current status:{' '}
                      <span className="font-semibold text-slate-700">
                        {selectedPendingOrder.order_status}
                      </span>{' '}
                      · Dispatch recommendation:{' '}
                      <span className="font-semibold text-slate-700">
                        {ACTION_LABEL_MAP[selectedPendingOrder.recommended_action] ??
                          selectedPendingOrder.recommended_action}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectOrder(selectedPendingOrder.order_id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Full Risk Drawer
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {decisionFeedback && decisionFeedback.order_id === selectedPendingOrder.order_id && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{decisionFeedback.message}</span>
                      {pendingOrders.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = pendingOrders.find(
                              (o) => o.order_id !== selectedPendingOrder.order_id
                            );
                            if (next) loadOrderIntoForm(next);
                          }}
                          className="shrink-0 font-semibold text-emerald-800 underline cursor-pointer"
                        >
                          Next Pending Order
                        </button>
                      )}
                    </div>
                    {decisionFeedback.message_sent && (
                      <div className="text-[11px] text-emerald-800 border-t border-emerald-200/80 pt-1.5">
                        {decisionFeedback.message_sent}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    disabled={decisionBusy || selectedPendingOrder.order_status === 'Confirmed'}
                    onClick={() => void handlePendingOrderDecision('Confirmed')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Confirm
                  </button>
                  <button
                    type="button"
                    disabled={decisionBusy || selectedPendingOrder.order_status === 'Held'}
                    onClick={() => void handlePendingOrderDecision('Held')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    Hold Review
                  </button>
                  <button
                    type="button"
                    disabled={decisionBusy || selectedPendingOrder.order_status === 'Dispatched'}
                    onClick={() => void handlePendingOrderDecision('Dispatched')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    <Truck className="h-3.5 w-3.5" />
                    Dispatch
                  </button>
                  <button
                    type="button"
                    disabled={decisionBusy || selectedPendingOrder.order_status === 'Cancelled'}
                    onClick={() => void handlePendingOrderDecision('Cancelled')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                </div>

                {/* Final Primary Button at Bottom of ProofPay Checkout */}
                <button
                  type="button"
                  disabled={sendingAndConfirming || !simResult}
                  onClick={() => void handleSendMessageAndConfirmOrder()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <MessageSquare className="h-4 w-4" />
                  {sendingAndConfirming
                    ? 'Sending Message & Confirming Order...'
                    : isNotCashOnDelivery
                      ? `Send Prepaid Link (${formatINR(prepaidDueNow)}) to Customer & Confirm Order`
                      : 'Send Message to Customer & Confirm Order'}
                </button>
              </div>
            ) : (
              <div className="border-t border-slate-200 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="text-xs">
                    <div className="text-slate-500">Final Payable Order Total</div>
                    <div className="font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                      {chosenOptionObj ? formatINR(chosenOptionObj.final_payable_amount) : formatINR(form.order_value)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={placing || !simResult}
                    onClick={handlePlaceOrder}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {placing ? 'Placing Order...' : 'Place Order & Persist to SQLite'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>

                {/* Final Primary Button at Bottom of ProofPay Checkout */}
                <button
                  type="button"
                  disabled={sendingAndConfirming || placing || !simResult}
                  onClick={() => void handleSendMessageAndConfirmOrder()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <MessageSquare className="h-4 w-4" />
                  {sendingAndConfirming
                    ? 'Sending Message & Confirming Order...'
                    : isNotCashOnDelivery
                      ? `Send Prepaid Link (${formatINR(prepaidDueNow)}) to Customer & Confirm Order`
                      : 'Send Message to Customer & Confirm Order'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
