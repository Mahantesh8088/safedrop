"""
SafeDrop Expected-Loss Decision Engine (Python Reference Implementation).
Mirrors the exact expected-loss minimization math used by the live Express/Node server.
"""

from __future__ import annotations
from dataclasses import dataclass
from typing import Dict, List


@dataclass
class SellerEconomics:
    forward_shipping_cost: float = 70.0
    return_shipping_cost: float = 60.0
    handling_cost: float = 35.0
    average_product_margin: float = 0.35
    whatsapp_cost: float = 2.5
    phone_call_cost: float = 18.0
    manual_review_cost: float = 40.0
    whatsapp_effectiveness: float = 0.42
    call_effectiveness: float = 0.65
    customer_response_prob: float = 0.72


def compute_rto_financial_loss(order_value: float, econ: SellerEconomics) -> float:
    reverse_damage_drag = round(order_value * 0.05)
    return round(
        econ.forward_shipping_cost
        + econ.return_shipping_cost
        + econ.handling_cost
        + reverse_damage_drag,
        2,
    )


def evaluate_dispatch_actions(
    order_value: float,
    rto_probability: float,
    econ: SellerEconomics,
    payment_method: str = "COD",
) -> Dict[str, object]:
    p = max(0.01, min(0.99, float(rto_probability)))
    effective_p = min(p, 0.08) if payment_method == "Prepaid" else p
    rto_loss = compute_rto_financial_loss(order_value, econ)
    margin_value = round(order_value * econ.average_product_margin, 2)

    wa_reduction = min(0.85, econ.whatsapp_effectiveness * econ.customer_response_prob)
    call_resp = min(0.95, econ.customer_response_prob * 1.12)
    call_reduction = min(0.88, econ.call_effectiveness * call_resp)
    hold_reduction = min(0.92, max(0.75, econ.call_effectiveness * 1.30))

    specs = [
        ("ship_directly", "Ship Directly", 0.0, effective_p, 0.0),
        ("whatsapp_confirmation", "WhatsApp Confirmation", econ.whatsapp_cost, effective_p * (1 - wa_reduction), 0.012),
        ("phone_call", "Phone Call Verification", econ.phone_call_cost, effective_p * (1 - call_reduction), 0.028),
        ("hold_manual_review", "Hold for Manual Review", econ.manual_review_cost, effective_p * (1 - hold_reduction), 0.22),
    ]

    ship_direct_loss = round(effective_p * rto_loss, 2)
    actions: List[Dict[str, object]] = []
    for action_id, label, cost, post_p, friction_drop in specs:
        exp_rto_loss = post_p * rto_loss
        exp_sales_loss = (1.0 - effective_p) * friction_drop * margin_value
        total_loss = cost + exp_rto_loss + exp_sales_loss
        actions.append(
            {
                "action": action_id,
                "label": label,
                "intervention_cost": round(cost, 2),
                "post_intervention_rto_prob": round(post_p, 4),
                "expected_rto_loss": round(exp_rto_loss, 2),
                "expected_sales_loss": round(exp_sales_loss, 2),
                "expected_loss": round(total_loss, 2),
                "savings_vs_ship_directly": round(ship_direct_loss - total_loss, 2),
                "is_recommended": False,
            }
        )

    best = min(actions, key=lambda item: float(item["expected_loss"]))
    best["is_recommended"] = True
    return {
        "rto_probability": round(effective_p, 4),
        "rto_financial_loss_if_occurs": rto_loss,
        "order_margin_value": margin_value,
        "recommended_action": best["action"],
        "recommended_label": best["label"],
        "expected_savings": max(0.0, float(best["savings_vs_ship_directly"])),
        "actions": actions,
    }
