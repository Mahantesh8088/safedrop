# SafeDrop — AI-Powered COD Risk Intelligence & ProofPay Engine

SafeDrop is a full-stack Cash-on-Delivery (COD) Return-to-Origin (RTO) risk management platform built for Indian D2C e-commerce sellers. It runs a unified two-stage machine learning and expected-loss decision framework:

1. **Stage 1 — ProofPay (Smart Checkout)**: Predicts pre-order COD RTO risk using strictly pre-order features and optimizes between Normal COD, Prepaid with smallest optimal instant discount, Smart Token Advance, or Prepaid-Only (when economically justified).
2. **Stage 2 — SafeDrop (Smart Dispatch)**: Updates risk post-order using address completeness, phone verification, distance, courier lane risk, and confirmation status, then chooses the exact `argmin(Expected Financial Loss)` action across **Ship Directly**, **WhatsApp Confirmation**, **Phone Call Verification**, and **Hold for Manual Review**.

---

## Architecture & Runtime Note

- **Live Full-Stack Server (`server.ts`, Port 3000)**:
  - Runs Express + Vite + TypeScript with native **SQLite (`node:sqlite`, `data/safedrop.db`)** storing 5 relational tables (`customers`, `orders`, `predictions`, `interventions`, `seller_settings`).
  - Trains and persists two separate calibrated ML stages (`data/trained_models.json`):
    - **Baseline**: L2-Regularized Logistic Regression with training-fold feature standardization.
    - **Main Model**: Regularized second-order Gradient Boosted Decision Trees (CatBoost-equivalent depth-3 GBDT) with **Platt Scaling probability calibration** fit strictly on the chronological validation split.
    - **Explainability**: Exact additive decision-path feature attributions (TreeSHAP-style marginal contributions) producing per-order contributing drivers and human-readable explanations.
- **Python Companion (`docs/python-reference/`)**:
  - Includes `requirements-reference.txt` (FastAPI, Pydantic, SQLAlchemy, scikit-learn, CatBoost, SHAP) and the Python reference `decision_engine.py` for teams deploying a Python ML microservice separately.

---

## Synthetic Dataset & Evaluation Honesty Disclosure

- **Reproducibility**: Fixed seed `42` (`mulberry32` PRNG) generates **5,000 historical Indian e-commerce orders** across 120 chronological days (Aug–Nov 2026), 20 Tier-1/2/3 Indian cities, 6 product categories, and 5 couriers.
- **Chronological Split**: Strict temporal split — **70% Train (3,500)**, **15% Validation/Calibration (750)**, **15% Held-Out Test (750)**. Target-encoded priors (pincode, category, courier) are fit strictly on the training split to eliminate leakage.
- **Strict Feature Separation**:
  - Checkout model uses **14 pre-order features only** (no address quality, phone verification, distance, courier, or confirmation status).
  - Dispatch model adds **5 post-order features** and never accesses actual delivery outcomes (`rto_label`, `actual_outcome`).
- **Disclosure**: *All model metrics, calibration curves, and scenario savings are trained and evaluated on synthetic data for buildathon demonstration only and do not establish real-world production accuracy. No real WhatsApp messages or phone calls are transmitted.*

---

## Expected-Loss Decision Formula

For every COD order and candidate action $a \in \{\text{Ship Directly}, \text{WhatsApp}, \text{Phone Call}, \text{Manual Hold}\}$:

$$\text{Expected Loss}(a) = C_{\text{intervention}}(a) + P(\text{RTO} \mid a) \cdot L_{\text{RTO}} + (1 - P(\text{RTO})) \cdot \delta_{\text{friction}}(a) \cdot M_{\text{order}}$$

where:
- $L_{\text{RTO}} = \text{Forward Shipping} + \text{Return Shipping} + \text{Handling Cost} + 5\% \text{ Reverse Damage Drag}$
- $M_{\text{order}} = \text{Order Value} \times \text{Product Gross Margin}$
- SafeDrop always selects $a^* = \arg\min_a \text{Expected Loss}(a)$.

---

## Setup & Execution Commands

### 1. Install Dependencies
```bash
npm install
```

### 2. Train & Calibrate ML Models (Checkout + Dispatch)
```bash
npm run train
```

### 3. Seed SQLite Database (5,000 ML-scored Synthetic Orders)
```bash
npm run seed
```

### 4. Configure SafeDrop AI (`GEMINI_API_KEY`)
SafeDrop AI runs strictly on the backend using the official `@google/genai` SDK (`gemini-4-hydrogen` by default). Copy `.env.example` to `.env` (or configure `GEMINI_API_KEY` in AI Studio **Settings > Secrets**) before starting the server:
```bash
cp .env.example .env
# Edit .env and set GEMINI_API_KEY="your-real-gemini-api-key"
```
Never place `GEMINI_API_KEY` in frontend code or `VITE_*` variables.

### 5. Run Automated Test Suite (Core ML/Decision + 12 SafeDrop AI Scenarios)
```bash
npm test
```

### 6. Run Full-Stack Application Locally (Port 3000)
```bash
npm run dev
```

### 7. Production Build & Start
```bash
npm run build
NODE_ENV=production npm start
```

---

## SafeDrop AI — Seller Assistant

SafeDrop AI is available from the **SafeDrop AI** navigation page (`/assistant`) and via the quick-access drawer across all dashboard views.

- **Supported Capabilities**:
  - General e-commerce Q&A, customer reply drafting (explicitly labeled as drafts), product copy, and store strategy.
  - Grounded order lookup, pending/high-risk attention triage, and clickable Order ID inspection.
  - Actual ML risk-engine explanations using SafeDrop's real checkout/dispatch drivers and expected-loss actions.
  - Sales and category analytics with explicit date ranges and period comparisons.
  - Seller settings and unit-economics inspection.
  - Safe two-step order status updates requiring explicit seller confirmation before writing to SQLite.
- **Data Boundaries & Security**:
  - Strictly scoped to the authenticated seller account (cross-seller access is rejected with `403`).
  - Customer phone numbers are masked before entering LLM context; retrieved database fields are wrapped in prompt-injection boundaries.
  - **Currently Not Connected**: SKU-level product catalog and stock/inventory quantities, custom store refund policy documents, and live customer SMS/WhatsApp transmission. SafeDrop AI discloses these gaps rather than fabricating numbers or policies.

