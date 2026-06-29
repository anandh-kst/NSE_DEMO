# ERP Order JSON — End-to-End Guide

> **Audience:** Developers who need to understand how NSE quotes become Oracle ERP orders.  
> **Related docs:** `ERP_JSON_PRODUCT_MAPPING.md` (item codes), `1.json` (full sample payload), `PROJECT_DOCUMENTATION.md` (architecture)

---

## Table of Contents

1. [Big Picture — Two Oracle Paths](#1-big-picture--two-oracle-paths)
2. [End-to-End Flow Diagram](#2-end-to-end-flow-diagram)
3. [When Is ERP JSON Posted?](#3-when-is-erp-json-posted)
4. [ERP POST Mechanics](#4-erp-post-mechanics)
5. [Payload Structure](#5-payload-structure)
6. [HEADER Fields Explained](#6-header-fields-explained)
7. [How ITEMS Are Built — Core Algorithm](#7-how-items-are-built--core-algorithm)
8. [ITEM_TYPE Pattern (LINK → RC → OT)](#8-item_type-pattern-link--rc--ot)
9. [SCOD_ID & Line Numbering](#9-scod_id--line-numbering)
10. [Product & Inventory Mapping](#10-product--inventory-mapping)
11. [ORDER_TYPE by Flow](#11-order_type-by-flow)
12. [Per Quote Type — Which Function Builds JSON](#12-per-quote-type--which-function-builds-json)
13. [New P2P Order — Step by Step](#13-new-p2p-order--step-by-step)
14. [Modify Bandwidth — Step by Step](#14-modify-bandwidth--step-by-step)
15. [Modify Address / Both — Step by Step](#15-modify-address--both--step-by-step)
16. [POP Address Shift](#16-pop-address-shift)
17. [Add Router / Merge-Demerge](#17-add-router--merge-demerge)
18. [Router AMC](#18-router-amc)
19. [Dual ERP POST (Router Hardware Split)](#19-dual-erp-post-router-hardware-split)
20. [After POST — Immediate Response](#20-after-post--immediate-response)
21. [Order Number vs Booking Number](#21-order-number-vs-booking-number)
22. [Post-ERP Status Timeline](#22-post-erp-status-timeline)
23. [How Booking Numbers Are Captured](#23-how-booking-numbers-are-captured)
24. [How Link IDs Are Captured](#24-how-link-ids-are-captured)
25. [How IR Date Is Captured](#25-how-ir-date-is-captured)
26. [Error Handling & Audit Trail](#26-error-handling--audit-trail)
27. [Environment Variables](#27-environment-variables)
28. [Sample JSON Reference](#28-sample-json-reference)
29. [ERP JSON vs OSC Opportunity (ChildRevenue)](#29-erp-json-vs-osc-opportunity-childrevenue)
30. [Troubleshooting Checklist](#30-troubleshooting-checklist)

---

## 1. Big Picture — Two Oracle Paths

NSE_DEMO talks to Oracle in **two separate ways**. Do not confuse them.

| Path | Purpose | API | Payload shape | When |
|------|---------|-----|---------------|------|
| **A — ERP Order** | Place actual service order in EBS/NCS | `POSTERP_URL` | `{ HEADER, ITEMS }` | After customer signs order |
| **B — OSC Opportunity** | CRM opportunity + pricing lines | `OPPORTUNITY_API` / ChildRevenue | Opportunity + `ChildRevenue[]` | Opportunity lifecycle (`opportunity.js`) |

**This document covers Path A only** — ERP JSON generation and POST.

```
Quote (MongoDB)  →  Build HEADER + ITEMS  →  Save audit copy  →  POST POSTERP_URL  →  Oracle EBS
                                                                              ↓
                                                                    Cron fetches bookingNo
```

---

## 2. End-to-End Flow Diagram

```mermaid
flowchart TB
    subgraph Frontend["User Journey"]
        A[Connection + Bandwidth] --> B[Billing + PO]
        B --> C[Generate CAF/PO PDF]
        C --> D[Customer Signs]
    end

    subgraph Trigger["ERP Trigger"]
        D --> E[change_quote_status = Order Signed]
        E --> F[Insert SO PDF to Oracle BLOB]
        F --> G[post_new_erp_order]
    end

    subgraph Build["JSON Build"]
        G --> H[Load quote from Mongo]
        H --> I[Build product array]
        I --> J[Allocate SCOD_ID from reqids]
        J --> K[Loop: product × item types]
        K --> L[Push to ITEMS array]
    end

    subgraph Post["ERP POST"]
        L --> M[Save to erporderjsons collection]
        M --> N[axios.post POSTERP_URL]
        N --> O{STATUS === S?}
        O -->|Yes| P[Update quote status = Order Placed]
        O -->|No| Q[Log to nseErrLog + email]
    end

    subgraph After["Post-Order"]
        P --> R[Cron: NEW_ORDER_NUMBER every 3h]
        R --> S[Query Oracle for ORDER_NUMBER by SCQH_ID]
        S --> T[Update quote with bookingNo / linkId]
    end
```

---

## 3. When Is ERP JSON Posted?

ERP POST is **not** called when the user saves pricing. It runs when the order is **signed** and ready for provisioning.

### New P2P (`NewQuote`)

| Trigger | File | Function |
|---------|------|----------|
| `change_quote_status` with `status: "Order Signed"` | `nseNewCommon.js` | Calls `post_new_erp_order(reqId)` from `newBilling.js` |
| Direct API (manual/test) | `newBilling.js` | `POST /new_billing/post_new_erp_order` |

**Pre-conditions before POST:**
1. Quote exists with full pricing (`bandwidthPriceValue`, `pointDetails`, `billingAddress`)
2. Customer signed (`order_signedDate` set)
3. In prod: signed SO PDF inserted to Oracle BLOB (`insertFileAttachment`)
4. PO/CAF uploaded if `isPoDetails === true`

### Modify flows (`NewP2PQuote`)

| quoteType | Trigger API | ERP function |
|-----------|-------------|--------------|
| `modifyBandwidth` | `POST /new_p2pLinks/post_new_erp_order` | `post_new_erp_orders` |
| `modifyAddress` | `POST /new_p2pLinks/post_new_erp_ordersAddress` | `post_new_erp_ordersAddress` |
| `modifyBoth` | `POST /new_p2pLinks/post_new_erp_ordersAddressBoth` | `post_new_erp_ordersAddressBoth` |

Typically called from `change_quote_status` in `newP2PQuotes.js` after signing.

### Other quote types

| quoteType | ERP function | Route |
|-----------|--------------|-------|
| `popAddress` | `post_new_erp_orderpop` | `POST /pop/post_new_erp_orderpop` |
| `addRouter` / `mergeDemerge` | `post_new_erp_orderRouter` | `POST /router/post_new_erp_orderRouter` |
| `routerAmc` | `post_new_erp_routerAmc` | `POST /router_amc/post_new_erp_routerAmc` |

---

## 4. ERP POST Mechanics

Every ERP submission follows the same HTTP pattern:

```javascript
// 1. Build payload
const payload = { HEADER: headersField, ITEMS: itemsField };

// 2. Audit — save copy before POST
await db.collection("erporderjsons").insertOne({
    reqId: reqId,
    product: "NSE-NEW",           // label varies by flow
    erpJson: payload
});

// 3. POST to Sify NCS interface
const response = await axios.post(
    process.env.POSTERP_URL,
    payload,
    { headers: { apikey: process.env.POSTERP_KEY } },
    { httpsAgent }   // TLS agent (self-signed cert allowed)
);

// 4. Check response
if (response.data?.STATUS === "S") {
    // success — update quote status
}
```

| Step | Collection / API | Purpose |
|------|------------------|---------|
| Audit save | `erporderjsons` (MongoDB) | Replay/debug exact JSON sent |
| POST | `POSTERP_URL` (Sify interface) | Create order in Oracle EBS |
| Auth header | `POSTERP_KEY` | API key authentication |
| Success check | `response.data.STATUS === "S"` | Oracle success flag |
| Failure | `nseErrLog` + `errorMail` | Error logging and notification |

---

## 5. Payload Structure

```json
{
  "HEADER": { /* one order header */ },
  "ITEMS": [ /* array of line items */ ]
}
```

See full example in `1.json` (~4500 lines).

### HEADER — order-level metadata

One HEADER per ERP order. Identifies the customer, PO, contract, and order type.

### ITEMS — line-level products

Each element is one ERP line (LINK, RC, OT, or PRODUCT). A single P2P point typically generates **3–4 lines**:
- LINK (connectivity shell, price = 0)
- RC (recurring bandwidth charge)
- OT (one-time setup charge)
- Optional: router PRODUCT + AMC LINK + AMC RC

---

## 6. HEADER Fields Explained

Built in each `post_new_erp_*` function. Example from **new P2P** (`newBilling.js`):

| Field | Source | Example | Notes |
|-------|--------|---------|-------|
| `ID` | `reqId` | `19971` | Maps to `SCQH_ID` in Oracle (`SCQH_ID` on each ITEM = same value) |
| `OPPORTUNITY_ID` | Hardcoded placeholder | `500000123456789` | Not dynamically set from OSC yet |
| `QUOTE_ID` | `"OSPNSE-" + reqId` | `OSPNSE-19971` | Internal quote reference |
| `ORDER_TYPE` | Flow-specific | `Change` / `ORM` / `New` | See [Section 11](#11-order_type-by-flow) |
| `ORDER_DATE` | `moment().format("DD-MMM-YYYY")` | `24-Jun-2026` | |
| `CREATED_BY` | Hardcoded | `RAJESH.HARER` | |
| `STATUS` | `"Y"` | Active | |
| `ACCOUNT_NUMBER` | `quote.ebsAccountNo` | Customer EBS account | |
| `CURRENCY` | `"INR"` | | |
| `PO_NO` | `quote.poDetails.poRefNo` | PO reference | |
| `PO_DATE` | `quote.poDetails.poDate` | | |
| `NOTICE_PERIOD` | `"30 Days"` | | |
| `CONTRACT_TYPE` | `"open"` | | |
| `TRANSPOSE_FLAG` | `"Y"` | Required for booking cron to pick up order | |
| `CONTRACT_PERIOD` | `5` (years) | | |
| `LEADBU` | `"DSP"` | | |
| `IS_TELECOM` | `"true"` | | |
| `IS_DC` | `"false"` | | |
| `SITECODE` | First point ship site code | | |
| `IS_CMS` | `"false"` | | |
| `SCQH_REC_TYPE` | `"OM"` | Router AMC only | |

---

## 7. How ITEMS Are Built — Core Algorithm

All ERP builders follow the same **3-phase pattern**:

### Phase 1 — Build `product[]` array

Transform MongoDB quote into a flat array of logical "products". Each entry = one billable unit (Point A, Point B, router, Managed NOC, etc.).

```javascript
// Example: new P2P single link
product = [
  { /* Point A — P2P link */ MULTI_LINK_ID: "L1", OPG_ATTRIBUTE41: "Point A", netArc, netOtc, ... },
  { /* Point B — P2P link */ MULTI_LINK_ID: "L1", OPG_ATTRIBUTE41: "Point B", ... },
  { /* Router VAS */ desccc: "Router (CISCO 8200...)", ... },
  { /* Managed NOC */ desccc: "Managed Services", ... },
]
```

**Key fields on each product entry:**

| Field | Purpose |
|-------|---------|
| `netOtc` / `netArc` | One-time and recurring prices |
| `discountIncludesOtc/Arc` | Net price after discount |
| `shipToAddress` / `billToAddress` | Address objects with `billTo`/`shipTo` ERP IDs |
| `shipSiteCode` / `billSiteCode` | Oracle site codes |
| `MULTI_LINK_ID` | `"L1"` or `"L2"` for dual link |
| `OPG_ATTRIBUTE41` | `"Point A"` or `"Point B"` |
| `desccc` | VAS description — triggers router/NOC item mapping (if set, entry is VAS not P2P) |
| `LINK_ID` | Existing Oracle link ID (modify flows only) |
| `FES_ID` | Feasibility ID |

For dual link quotes, `groupAndAlignByMultiLinkId()` sorts products L1 then L2.

### Phase 2 — Allocate `SCOD_ID`

```javascript
// Count how many ITEM lines will be generated
product.forEach(item => {
    if (!item.desccc)       result1 += 4;   // P2P point = 4 item types
    else if (CISCO router)  result2 += 3;   // Router = 3 types
    else                    result3 += 2;   // Managed NOC = 2 types
});

// Atomically increment counter in MongoDB
const scodId = await networkDB.collection("reqids").findOneAndUpdate(
    { id: "scod_id" },
    { $inc: { reqId: finalNumber } }
);
let SCOD_ID = scodId.reqId;  // starting line ID
```

`SCOD_ID` is the Oracle service order detail line identifier. It increments for every ITEM pushed.

### Phase 3 — Nested loop: product × item type → `itemsField.push()`

```javascript
for (const [i, data] of product.entries()) {
    // Determine which item types to generate (j = -1, 0, 1, 2, 3)
    let loopCount, loopStart;
    if (data.desccc) {
        // VAS: Managed NOC = 2 lines, Router = 2-3, Install = 1
    } else if (sifyFiber) {
        loopCount = 3;  // LINK, RC, OT (no separate PRODUCT)
    } else {
        loopCount = 4;  // full P2P set
    }

    for (let j = loopStart; j < loopCount; j++) {
        // j determines ITEM_TYPE: LINK, RC, OT, or PRODUCT
        // Set INVENTORY_ITEM_ID, ITEM code, prices, addresses
        itemsField.push({ SCOD_ID: SCOD_ID++, ... });
    }
}
```

---

## 8. ITEM_TYPE Pattern (LINK → RC → OT)

Every connectivity product follows a **parent-child line structure**:

```mermaid
flowchart LR
    LINK["LINK\n(price = 0)\nSERVICE_REF = null"] --> RC["RC\n(ARC price)\nSERVICE_REF = LINK.SCOD_ID"]
    LINK --> OT["OT\n(OTC price)\nSERVICE_REF = null"]
```

| ITEM_TYPE | Price fields | SERVICE_REF_LINE_ID | Purpose |
|-----------|-------------|---------------------|---------|
| `LINK` | `NET_PRICE = 0` | `null` | Parent connectivity line — holds addresses, bandwidth attrs |
| `RC` | `NET_PRICE = netArc` | Previous LINK's `SCOD_ID` | Recurring monthly/quarterly charge |
| `OT` | `NET_PRICE = netOtc` | `null` | One-time setup/commissioning |
| `PRODUCT` | `NET_PRICE = router OTC` | `null` | Physical router hardware (ORG_ID = 425) |

### Router VAS adds extra lines

For `desccc = "Router (CISCO 8200...)"`:

| j | ITEM_TYPE | ITEM code | INVENTORY_ITEM_ID |
|---|-----------|-----------|-------------------|
| -1 | PRODUCT | BBROUT000305 | 1205466 |
| 0 | LINK | AMCXX-AMC | 9470 |
| 1 | RC | AMCXX-RC-ROU | 10518 |

For `desccc = "Managed Services"`:

| j | ITEM_TYPE | ITEM code |
|---|-----------|-----------|
| 0 | LINK | MANAGED NOC |
| 1 | RC | MANAGED NOC-RC |

For `desccc = "Member last mile Link Commissioning..."`:

| j | ITEM_TYPE | ITEM code |
|---|-----------|-----------|
| 2 | OT | SAMSS-OT-INS |

---

## 9. SCOD_ID & Line Numbering

| Field | Meaning | Example |
|-------|---------|---------|
| `SCOD_ID` | Unique line ID in ERP order | `5017111`, `5017112`, ... |
| `SCQH_ID` | Quote header ID (= `reqId`) | `19971` |
| `SCLA_LINE_ID` | Hierarchical line position | `1.1`, `1.1.1`, `2.1` |
| `SCLA_LINE_NO` | Line group number | `1`, `2` |
| `SCLA_LINE_DEC` | Decimal sub-line | `1`, `2` |
| `SERVICE_REF_LINE_ID` | Parent line SCOD_ID | RC points to its LINK |

**RC always references its parent LINK:**
```javascript
// When building RC line (j == 1):
service_ref_line_id = SCOD_ID - 1;  // previous line was LINK
```

---

## 10. Product & Inventory Mapping

Full item code table is in `ERP_JSON_PRODUCT_MAPPING.md`. Summary:

### P2P Connectivity (Sify Fiber)

| ITEM_TYPE | ITEM | INVENTORY_ITEM_ID | ORDER_TYPE |
|-----------|------|-------------------|------------|
| LINK | POINT2POINT | 931359 | STLIN_TS_DOM |
| RC | POINT2POINT-RC | 813294 | STLIN_TS_DOM |
| OT | POINT2POINT-OT | 813283 | STLIN_TS_DOM |

### P2P Connectivity (Other ISP)

| ITEM_TYPE | ITEM | INVENTORY_ITEM_ID |
|-----------|------|-------------------|
| LINK | OTHER-ISP | 1190396 |
| RC | OTHER-ISP-RC | 1190397 |
| OT | OTHER-ISP-OT | 1190398 |

### Routers

| Router | ITEM (PRODUCT) | INVENTORY_ITEM_ID |
|--------|------------------|-------------------|
| CISCO 8200 | BBROUT000305 | 1205466 |
| CISCO C8300 | BBSWIT000260 | 830348 |
| ISR 4321 | CPROUT000824 | 160495 |

### VAS / Services

| Service | LINK item | RC item | ORDER_TYPE_ID |
|---------|-----------|---------|---------------|
| Router AMC | AMCXX-AMC (9470) | AMCXX-RC-ROU (10518) | 10314 |
| Managed NOC | MANAGED NOC (813289) | MANAGED NOC-RC (813282) | 10492 |
| Installation | — | SAMSS-OT-INS (10913) | 10314 |

### Router AMC quote type (dedicated items)

| ITEM_TYPE | ITEM | INVENTORY_ITEM_ID (prod) |
|-----------|------|--------------------------|
| LINK | NETWORK IS-B2B AMC | 1282498 |
| RC | NETWORK IS-B2B AMC-RC | 1282492 |

### ORG_ID

| Value | Used for |
|-------|----------|
| `82` | Telecom connectivity lines (STL) |
| `425` | Router hardware, AMC, installation |

---

## 11. ORDER_TYPE by Flow

| Flow | HEADER.ORDER_TYPE | Meaning |
|------|-------------------|---------|
| New P2P | `Change` | New link order via change mechanism |
| Modify bandwidth/address | `ORM` | Order Relationship Management — modify existing link |
| Add router / Router AMC | `New` | New hardware/service order |
| Router hardware split order | `New` | Separate HEADER with `-H` suffix quote ID |

**ACTIVITY field on ITEMS** (modify vs new):

| Flow | ACTIVITY value |
|------|----------------|
| New P2P | `New-Link` |
| Modify bandwidth | `Upgrade-Gross` / `Downgrade-Gross` |
| Modify address | `Shift_A_END` / `Shift_B_END` |
| POP shift | `Shift_POP` |

---

## 12. Per Quote Type — Which Function Builds JSON

| quoteType / product | Controller | Function | erporderjsons label |
|---------------------|------------|----------|---------------------|
| `new` (New P2P) | `newBilling.js` | `post_new_erp_order` | `NSE-NEW` |
| `modifyBandwidth` | `newP2PQuotes.js` | `post_new_erp_orders` | `NSE-modifyBandwidth` |
| `modifyAddress` | `newP2PQuotes.js` | `post_new_erp_ordersAddress` | `NSE-modifyAddress` |
| `modifyBoth` | `newP2PQuotes.js` | `post_new_erp_ordersAddressBoth` | `NSE-modifyBoth` |
| `popAddress` | `popAddress.js` | `post_new_erp_orderpop` | `NSE-popAddress` |
| `addRouter` | `addRouter.js` | `post_new_erp_orderRouter` | `NSE-addRouter` |
| `mergeDemerge` | `addRouter.js` | `post_new_erp_orderRouter` | `NSE-mergeDemerge` |
| `routerAmc` | `routerAmc.js` | `post_new_erp_routerAmc` | `NSE-routerAmc` |
| Legacy migrate | `newConnection.js` | `erp` | — |

All `*_test` variants build the same JSON but are used for debugging without affecting production status.

---

## 13. New P2P Order — Step by Step

**Function:** `newBilling.js → post_new_erp_order`  
**Model:** `NewQuote`  
**Trigger:** `nseNewCommon.js → change_quote_status("Order Signed")`

```
Step 1  Load NewQuote by reqId
Step 2  Sum VAS OTC/ARC from vas_link[].getVas[] if routerCount > 0
Step 3  Build HEADER from quote.poDetails, ebsAccountNo, pointDetails
Step 4  Build product[]:
          - single link: Point A + Point B (+ VAS entries per getVas)
          - dual link:  Point A + Point B (L1) + Point A + Point B (L2) (+ VAS per link)
Step 5  groupAndAlignByMultiLinkId(product) — order L1 before L2
Step 6  Allocate SCOD_ID (count × 4 per P2P point, × 3 per router, × 2 per NOC)
Step 7  For each product entry, loop j = -1..3:
          - Map j to ITEM_TYPE (LINK/RC/OT/PRODUCT)
          - Resolve INVENTORY_ITEM_ID and ITEM code from desccc / connection type
          - Copy billing/shipping addresses, GST, site codes
          - Set OPG_ATTRIBUTE* fields (bandwidth, fiber type, billing cycle)
          - Push to itemsField with SCOD_ID++
Step 8  Save to erporderjsons
Step 9  POST { HEADER, ITEMS } to POSTERP_URL
Step 10 If STATUS === "S":
          - Upload PO + CAF PDFs to Oracle BLOB (if isPoDetails)
          - Set quote.status = "Order Placed"
```

### MongoDB fields consumed

| Quote field | Used for |
|-------------|----------|
| `bandwidthPriceValue.otcPointALink1` etc. | OTC per point/link |
| `bandwidthPriceValue.arcPointALink1` etc. | ARC per point/link |
| `bandwidthDetails[].connectionType` | Sify Fiber vs Other ISP item codes |
| `bandwidthDetails[].reqBandwidth` | OPG_ATTRIBUTE2 (bandwidth value) |
| `pointDetails[].pointA/B` | Shipping/billing addresses |
| `vas_link[].getVas[].desc` | Router/NOC item mapping via `desccc` |
| `poDetails.poRefNo`, `poDate` | HEADER PO fields |
| `noOfLinks` | single vs dual link product array |

---

## 14. Modify Bandwidth — Step by Step

**Function:** `newP2PQuotes.js → post_new_erp_orders`  
**Model:** `NewP2PQuote` (`quoteType: "modifyBandwidth"`)

**Key differences from new P2P:**

| Aspect | New P2P | Modify Bandwidth |
|--------|---------|------------------|
| `ORDER_TYPE` | `Change` | `ORM` |
| `LINK_ID` | Not set (new link) | `currentDetails.pointALinkId` / `pointBLinkId` |
| Pricing source | `bandwidthPriceValue` | `pricingDetails.pointA/B` (differential) |
| Bandwidth | `reqBandwidth` | `proposedDetails.requiredBandwidth` |
| `OPG_ATTRIBUTE42` | Opposite point link ID | Cross-reference between A and B |
| `ACTIVITY` | `New-Link` | `Upgrade-Gross` or `Downgrade-Gross` |
| Addresses | From `pointDetails` | From `currentDetails.pointA/B.shipAddress82` |

If router type is CISCO 8200/C8300 → **dual POST** (see [Section 19](#19-dual-erp-post-router-hardware-split)).

---

## 15. Modify Address / Both — Step by Step

### Modify Address

**Function:** `post_new_erp_ordersAddress`  
Uses **proposed** shipping address for the changed point, **current** address for unchanged point.  
Pricing from `pricingDetails.pointA/B` (address shift OTC + differential ARC).

### Modify Both

**Function:** `post_new_erp_ordersAddressBoth`  
Combines address change + bandwidth change.  
Same dual-POST pattern as modify bandwidth when router is involved.

---

## 16. POP Address Shift

**Function:** `popAddress.js → post_new_erp_orderpop`  
**Model:** `NewP2PQuote` (`quoteType: "popAddress"`)

- Uses **selected point** only (`isSelected` on pointA or pointB)
- Pricing from `getPricing` — differential ARC on shifted point
- `LINK_ID` from existing Oracle link
- `ACTIVITY`: POP-specific shift activity
- Items: POINT2POINT LINK + RC + OT for affected point only

---

## 17. Add Router / Merge-Demerge

**Function:** `addRouter.js → post_new_erp_orderRouter`  
**Model:** `NewP2PQuote`

**`addRouter` product array per pair:**
1. Router OTC + install (`desccc: "Member last mile..."`)
2. New router hardware (`desccc: "Router (CISCO 8200...)"`)
3. Optional: merge/demerge OTC charges

**`mergeDemerge`:** Additional merge/demerge line items per pair from `onetime_service_connection` data.

`ORDER_TYPE: "New"` — treated as new hardware order on existing link (`LINK_ID` set).

---

## 18. Router AMC

**Function:** `routerAmc.js → post_new_erp_routerAmc`  
**Model:** `RouterAmc_quote`

**Simpler item structure** — uses `itemTypes` array per router:

```javascript
itemTypes = ["LINK", "RC"];  // NETWORK IS-B2B AMC + AMC-RC
```

| ITEM_TYPE | ITEM | Notes |
|-----------|------|-------|
| LINK | `NETWORK IS-B2B AMC` | AMC parent line |
| RC | `NETWORK IS-B2B AMC-RC` | Recurring AMC charge from `totalArc` |

- `LINK_ID` = `pair.proposedDetails.routerlinkId` (existing router link in Oracle)
- `ORG_ID` = 425
- `SCQH_REC_TYPE` = `"OM"` on HEADER
- Inventory IDs differ between dev and prod (`NODE_ENV` check)

---

## 19. Dual ERP POST (Router Hardware Split)

When modify bandwidth/both includes **CISCO 8200 or C8300** router, the system sends **two separate ERP orders**:

```mermaid
flowchart TB
    A[Primary Order\nORDER_TYPE: ORM\nID: reqId] -->|POST 1| ERP[Oracle ERP]
    B[Router Order\nORDER_TYPE: New\nID: router_reqId\nQUOTE_ID: OSPNSE-reqId-H] -->|POST 2| ERP
    A -->|STATUS = S| C{Router type CISCO?}
    C -->|Yes| B
```

```javascript
// 1. Allocate separate reqId for router order
const router_reqId = await networkDB.collection("reqids").findOneAndUpdate(
    { id: "req_id" }, { $inc: { reqId: 1 } }
);

// 2. Save router_reqId on quote
await NewP2PQuote.findOneAndUpdate({ reqId }, { router_reqId });

// 3. Build separate headersField_router + itemsField_router
//    QUOTE_ID: "OSPNSE-" + reqId + "-H"
//    ORDER_TYPE: "New"

// 4. After primary POST succeeds:
if (postERP.data?.STATUS === "S" && isCiscoRouter) {
    await axios.post(POSTERP_URL, { HEADER: headersField_router, ITEMS: itemsField_router });
}
```

**Why:** Telecom connectivity (ORG 82, ORM) and router hardware (ORG 425, New) must be separate ERP orders.

---

## 20. After POST — Immediate Response

```json
{ "STATUS": "S", "MESSAGE": "..." }
```

On success → quote `status` updated to `"Order Placed"`.

**Important:** At this point you have only confirmed Oracle **accepted** the order JSON. Booking numbers, link IDs, and IR dates are **not** available yet — they come from background crons polling Oracle EBS (see sections 21–25).

Manual cron triggers: `GET /onesify/nse/bookingNo`, `/irDateNew`, `/irDateMod`

---

## 21. Order Number vs Booking Number

This is a common source of confusion. In this codebase:

### Short answer

| Term in UI / MongoDB | Oracle EBS column | Same value? |
|----------------------|-------------------|-------------|
| **Booking number** (`leasedLineBookingNo`, `bookingNo`, `routerBookingNo`) | `ORDER_NUMBER` | **Yes — same value** |
| **Order number** (business speak) | `ORDER_NUMBER` | **Yes — same value** |

In Oracle table `apps.sify_online_sales_ord_det@bi2apps`, the column is always **`ORDER_NUMBER`**.  
The NSE app reads that column and saves it into MongoDB under different field names depending on product type.

### Why two names?

| Name used | Where | Meaning |
|-----------|-------|---------|
| **Order number** | General ERP / business language | The official Oracle order reference after ERP processes the submission |
| **Booking number** | NSE app field names (`leasedLineBookingNo`, `bookingNo`) | Same Oracle `ORDER_NUMBER` — called "booking" because it confirms the line is **booked** in provisioning |

There is **no separate** "order number" field in MongoDB that differs from booking number. They both come from `ORDER_NUMBER` in Oracle.

### Exception — Modify ORM flows

For **modify bandwidth / address / both**, the primary booking reference may come from a **different Oracle column**:

| Flow | Oracle source | MongoDB field | Column name |
|------|---------------|---------------|-------------|
| New P2P | `sify_online_sales_ord_det` | `leasedLineBookingNo` | `ORDER_NUMBER` |
| Modify (ORM) | `XXSIFY_OSP_ORM_ORDER_VIEW_V` | `bookingNo` | `REQUEST_ID` |
| Merge/demerge | `sify_online_sales_ord_det` | `bookingNo` | `ORDER_NUMBER` |
| Router AMC | `sify_online_sales_ord_det` | `routerBookingNo` | `ORDER_NUMBER` |

So for modify orders, `bookingNo` in Mongo may store `REQUEST_ID` (ORM request ID) rather than `ORDER_NUMBER`. Both are Oracle-assigned identifiers — but from different views.

### Multiple booking numbers per quote

One quote can have **several** booking numbers because ERP creates **separate orders** per product category:

| MongoDB field | Product line | Example ITEM filter |
|---------------|-------------|---------------------|
| `leasedLineBookingNo` | P2P leased line | `POINT2POINT` or `OTHER-ISP` |
| `managedBookingNo` | Managed NOC | `MANAGED NOC` |
| `routerBookingNo` | Router install/hardware | `SAMSS-OT-INS`, `BBROUT000305` |
| `routerBookingNo_1` / `_2` | Router (modify, per link) | Same router items per `MULTI_LINK_ID` |

Each is the `ORDER_NUMBER` of that product's order in Oracle — they may differ when telecom and router go as separate ERP orders.

### What is NOT the booking number

| Field | What it is |
|-------|------------|
| `reqId` / `SCQH_ID` / `HEADER.ID` | OSP quote reference — sent **to** Oracle, not generated **by** Oracle |
| `SCOD_ID` | Line-level detail ID inside the order JSON |
| `OrderHeaderId` | OSC sales order ID (opportunity path only — `opportunity.js`) |
| `OPPORTUNITY_ID` in HEADER | Placeholder in ERP JSON — not the real OSC opportunity ID |

---

## 22. Post-ERP Status Timeline

After ERP POST succeeds, the quote moves through statuses driven by **cron jobs** (not instant):

```mermaid
stateDiagram-v2
    [*] --> OrderSigned: Customer signs
    OrderSigned --> OrderPlaced: ERP POST STATUS=S
    OrderPlaced --> ProvisioningInProgress: Booking cron runs
    ProvisioningInProgress --> OrderImplemented: IR date cron runs
    OrderImplemented --> OrderCompleted: Manual / further ops
```

| Status | When set | What exists in Oracle / Mongo at this point |
|--------|----------|---------------------------------------------|
| `Order Signed` | Customer signs CAF/PO | Nothing in Oracle order tables yet |
| `Order Placed` | ERP POST returns `STATUS: S` | Order header + lines in Oracle; **no booking no yet** |
| `Provisioning in Progress` | Booking cron finds `ORDER_NUMBER` | `leasedLineBookingNo` / `bookingNo` + link IDs saved |
| `Order Implemented` | IR date cron finds `IR_DATE` | `irDate` saved on quote |
| `Order Completed` | Legacy migrate flow only | All booking data confirmed |

### Cron schedule (from `index.js`)

| Cron job | Schedule | Function | Manual trigger |
|----------|----------|----------|----------------|
| `NEW_ORDER_NUMBER` | Every 3 hours | New P2P booking + link IDs | `GET /bookingNo` |
| `MODIFY_ORDER_NUMBER` | Every 3 hours (+10 min) | Modify booking + link IDs | `GET /bookingNoMod` |
| `ROUTERAMC_ORDER_NUMBER` | Every 3 hours (+20 min) | AMC booking + link ID | `GET /bookNo_routerAMC` |
| `NEW_IRDATE` | Daily 1:10 AM | New P2P IR date | `GET /irDateNew` |
| `MODIFY_IRDATE` | Daily 12:30 AM | Modify IR date | `GET /irDateMod` |

---

## 23. How Booking Numbers Are Captured

Booking numbers are **never set during ERP JSON build or POST**. They are **read back from Oracle** by scheduled crons after Oracle finishes processing the order.

### Flow diagram

```mermaid
flowchart LR
    A[ERP POST\nSTATUS=S] --> B[Quote status\nOrder Placed]
    B --> C[Cron runs\nevery 3 hours]
    C --> D[Query Oracle\nsify_online_sales_ord_det]
    D --> E{ORDER_NUMBER\nnot null?}
    E -->|Yes| F[Save to Mongo\nleasedLineBookingNo etc.]
    F --> G[Status →\nProvisioning in Progress]
    E -->|No| B
```

### New P2P — `NEW_ORDER_NUMBER`

**File:** `nseNewCommon.js`  
**Model:** `NewQuote`  
**Input filter:** `status: "Order Placed"`

**Step-by-step:**

```
1. Find all NewQuote documents with status = "Order Placed"

2. Verify order exists in Oracle header:
   SELECT * FROM sify_online_sales_ord_header@bi2apps
   WHERE scqh_id IN (reqIds) AND TRANSPOSE_FLAG = 'Y'
   (TRANSPOSE_FLAG = 'Y' is required — set in ERP HEADER)

3. Query order detail lines (3 parallel queries):

   a) Leased line (P2P connectivity):
      FROM apps.sify_online_sales_ord_det@bi2apps
      WHERE model_type = 'OSP-P2P'
        AND item IN ('OTHER-ISP', 'POINT2POINT')
        AND order_number IS NOT NULL
        AND SCQH_ID = reqId

   b) Managed NOC:
      ... item IN ('MANAGED NOC') ...

   c) Router install/hardware:
      ... item IN ('SAMSS-OT-INS', 'BBROUT000305', 'BBSWIT000260') ...

4. Match lines to points:
   - Point A LINK: OPG_ATTRIBUTE41 = 'Point A', MULTI_LINK_ID = 'L1' or 'L2'
   - Point B LINK: OPG_ATTRIBUTE41 = 'Point B'

5. Update NewQuote:
   leasedLineBookingNo  ← ORDER_NUMBER from leased line query (any matching row)
   managedBookingNo     ← ORDER_NUMBER from MANAGED NOC row
   routerBookingNo      ← ORDER_NUMBER from router row
   order_provisingDate  ← current timestamp

6. If leasedLineBookingNo is set:
   status → "Provisioning in Progress"
```

**Legacy simple query** (migrate quotes in `common.js → ORDER_NUMBER`):

```sql
-- BOOKING_QUERY from .env.dev
SELECT link_id, ORDER_NUMBER, OPG_ATTRIBUTE41
FROM apps.sify_online_sales_ord_det@bi2apps
WHERE scqh_id = '<reqId>'
```

### Modify — `MODIFY_ORDER_NUMBER`

**Model:** `NewP2PQuote`  
**Input filter:** `status: "Order Placed"`

| quoteType | Oracle query | bookingNo source |
|-----------|-------------|------------------|
| `modifyBandwidth`, `modifyAddress`, `modifyBoth` | `XXSIFY_OSP_ORM_ORDER_VIEW_V` where `new_opg_attribute98 = reqId` | `REQUEST_ID` |
| `mergeDemerge` | `sify_online_sales_ord_det` where `SCQH_ID = reqId` | `ORDER_NUMBER` |
| `addRouter` | `sify_online_sales_ord_det` (router items) | `ORDER_NUMBER` on router lines |

Also captures `pointAlinkId`, `pointBlinkId`, `routerBookingNo_1`, `linkIdRouter_1` in same cron run.

### Router AMC — `ROUTERAMC_ORDER_NUMBER`

```sql
SELECT LINK_ID, ORDER_NUMBER
FROM apps.sify_online_sales_ord_det@bi2apps
WHERE SCQH_ID = '<reqId>'
  AND ITEM = 'NETWORK IS-B2B AMC'
  AND ITEM_TYPE = 'LINK'
  AND ORDER_NUMBER IS NOT NULL
```

Saves: `routerBookingNo`, `linkIdRouter`, `status: "Order Implemented"`

### MongoDB fields summary

| Model | Booking number fields |
|-------|----------------------|
| `NewQuote` | `leasedLineBookingNo`, `managedBookingNo`, `routerBookingNo` |
| `NewP2PQuote` | `bookingNo`, `routerBookingNo_1`, `routerBookingNo_2` |
| `RouterAmc_quote` | `routerBookingNo` |
| `Quote` (migrate) | `bookingNo` |

---

## 24. How Link IDs Are Captured

Link ID is Oracle's **permanent identifier for a network circuit**. Behavior differs for **new** vs **modify** orders.

### New P2P — Link ID is generated BY Oracle (after POST)

For new connections, `LINK_ID` is **not sent** in ERP JSON (commented out in `newBilling.js`). Oracle creates the circuit and assigns a `LINK_ID` after processing.

**Captured by:** `NEW_ORDER_NUMBER` cron (same run as booking number)

```javascript
// From leased line query result — Point A row:
linkIdA_1 = pointALink.LINK_ID           // Point A circuit ID for Link 1
linkIdB_1 = pointALink.OPG_ATTRIBUTE42  // Point B circuit ID (cross-ref)

// Point B row:
linkIdA_2 = pointBLink.LINK_ID
linkIdB_2 = pointBLink.OPG_ATTRIBUTE42

// Managed NOC:
linkIdMNOC_1, linkIdMNOC_2  ← LINK_ID from MANAGED NOC rows per MULTI_LINK_ID

// Router install:
linkIdRouter_1, linkIdRouter_2  ← LINK_ID from SAMSS-OT-INS rows
```

**`OPG_ATTRIBUTE42`** on a Point A row stores the **opposite point's LINK_ID** (Point B's circuit ID) — used to link the pair in Oracle.

```mermaid
flowchart LR
    subgraph Oracle["Oracle assigns after POST"]
        LA["Point A LINK_ID\n(e.g. 2023178735)"]
        LB["Point B LINK_ID\n(e.g. 2023178736)"]
    end
    subgraph Mongo["Saved on NewQuote"]
        A1["linkIdA_1 = Point A LINK_ID"]
        B1["linkIdB_1 = Point B LINK_ID\n(from OPG_ATTRIBUTE42)"]
    end
    LA --> A1
    LB --> B1
```

### Modify — Link ID is sent TO Oracle (already exists)

For modify orders, the link already exists. ERP JSON **includes** the existing `LINK_ID`:

```javascript
// In post_new_erp_orders (modifyBandwidth):
LINK_ID: parseInt(quote.pairDetails[0].currentDetails.pointALinkId)
OPG_ATTRIBUTE42: parseInt(quote.pairDetails[0].currentDetails.pointBLinkId)
```

Source: `currentDetails.pointALinkId` / `pointBLinkId` — loaded earlier from Oracle inventory API (`p2pLinks_currentDetails`).

**Captured back by:** `MODIFY_ORDER_NUMBER` cron confirms and saves:
- `pointAlinkId` ← `LINK_ID` where `NEW_OPG_ATTRIBUTE41 = 'Point A'`
- `pointBlinkId` ← `LINK_ID` where `NEW_OPG_ATTRIBUTE41 = 'Point B'`

### Where link IDs are used later

| Use | How |
|-----|-----|
| Modify quote creation | `p2pLinks_currentDetails` loads existing `LINK_ID` from Oracle ORM view |
| ORM validation | `orm_view_validation` checks link is `ACTIVE` in `ORACAL_INSTANCE_BW` |
| ERP JSON for modify | `LINK_ID` field on each ITEM line |
| Inventory lookup | `address_linkedId` in common.js |

### MongoDB link ID fields

| Model | Fields |
|-------|--------|
| `NewQuote` | `linkIdA_1`, `linkIdB_1`, `linkIdA_2`, `linkIdB_2`, `linkIdMNOC_1/2`, `linkIdRouter_1/2` |
| `NewP2PQuote` | `pointAlinkId`, `pointBlinkId`, `linkIdRouter_1`, `linkIdRouter_2` |
| `RouterAmc_quote` | `linkIdRouter` |

---

## 25. How IR Date Is Captured

**IR Date** = **Implementation Ready Date** — when Oracle confirms the circuit/service is ready for implementation. This is the last automated step in the post-order flow.

### Flow

```mermaid
flowchart LR
    A[Provisioning in Progress\nbookingNo exists] --> B[IR Date cron\ndaily]
    B --> C[Query Oracle\nby bookingNo or reqId]
    C --> D{IR_DATE found?}
    D -->|Yes| E[Save irDate on quote]
    E --> F[Status → Order Implemented]
    D -->|No| A
```

### New P2P — `NEW_IRDATE`

**File:** `nseNewCommon.js`  
**Model:** `NewQuote`  
**Input filter:** `status: "Provisioning in Progress"` AND `irDate` is null

```sql
SELECT booked_date, IR_date, ordered_date, order_header_status
FROM apps.xxsify_order_details_vw@bi2apps
WHERE order_number = '<leasedLineBookingNo>'
```

> Uses `leasedLineBookingNo` (the booking number from section 23) as the lookup key.

**On success:**
```javascript
await NewQuote.findOneAndUpdate({ reqId }, {
    irDate: data[0].IR_DATE,
    status: "Order Implemented",
    order_implementedDate: new Date()
});
```

**Schedule:** Daily at 1:10 AM (`job7` in `index.js`)  
**Manual trigger:** `GET /onesify/nse/irDateNew`

### Modify — `MODIFY_IRDATE`

**Model:** `NewP2PQuote`  
**Input filter:** `status: "Provisioning in Progress"` AND `irDate` is null

```sql
SELECT LINK_ID, request_id, NEW_OPG_ATTRIBUTE41, status, REQ_IR_DATE
FROM XXSIFY_OSP_ORM_ORDER_VIEW_V@bi2apps
WHERE new_opg_attribute98 = '<reqId>'
```

**On success:**
```javascript
await NewP2PQuote.findOneAndUpdate({ reqId }, {
    irDate: data[0].REQ_IR_DATE,
    status: "Order Implemented",
    order_implementedDate: new Date()
});
```

**Schedule:** Daily at 12:30 AM (`job6` in `index.js`)  
**Manual trigger:** `GET /onesify/nse/irDateMod`

### IR Date vs other dates on quote

| MongoDB field | Meaning | When set |
|---------------|---------|----------|
| `order_signedDate` | Customer signed documents | On sign |
| `order_provisingDate` | Booking cron ran successfully | Booking cron |
| `irDate` | Oracle implementation ready date | IR date cron |
| `order_implementedDate` | When IR date was captured in OSP | IR date cron (timestamp) |
| `request_date` | Quote request date | Quote creation |

---

## 26. Error Handling & Audit Trail

### On POST failure

```javascript
await NseErrLog.create({
    reqId,
    urlPath: req.path,
    message: error.message,
    responseData: error.response?.data,
    quoteType: quote?.quoteType,
    ...
});
errorMail.errorMail(reqId);  // notify support
return "Order not placed";
```

### Audit collection `erporderjsons`

Every POST attempt saves the exact payload **before** sending:

```json
{
  "reqId": 19971,
  "product": "NSE-NEW",
  "erpJson": {
    "HEADER": { ... },
    "ITEMS": [ ... ]
  }
}
```

Use this to replay/debug without re-running the builder.

### Common failure reasons

| Symptom | Likely cause |
|---------|--------------|
| `STATUS !== "S"` | Invalid INVENTORY_ITEM_ID, missing address IDs, price format |
| Missing booking number | `TRANSPOSE_FLAG` not `Y`, cron not run yet |
| Duplicate order | Same `reqId` posted twice |
| `Order not placed` | Network error, invalid `POSTERP_KEY`, Oracle downtime |

---

## 27. Environment Variables

| Variable | Purpose |
|----------|---------|
| `POSTERP_URL` | ERP order create endpoint (Sify NCS interface) |
| `POSTERP_KEY` | API key in `headers.apikey` |
| `ORACAL_USERNAME` / `ORACAL_PASSWORD` / `ORACAL_CONNECTIONSTRING` | Oracle DB for booking cron + BLOB |
| `BOOKING_QUERY` | SQL to fetch order numbers by SCQH_ID |
| `NEW_BOOKING_QUERY` | Extended booking query for new orders |
| `BLOB_DB` | Oracle table for signed PDF attachments |
| `NODE_ENV` | `prod` vs `dev` — affects inventory IDs and BLOB insert gate |

---

## 28. Sample JSON Reference

**File:** `1.json` — complete real payload with:
- 1 HEADER
- Multiple ITEMS for L1 and L2 links
- POINT2POINT LINK + RC + OT lines
- Full address, GST, OPG_ATTRIBUTE fields
- `SERVICE_REF_LINE_ID` linking RC to LINK

**Minimal structure:**

```json
{
  "HEADER": {
    "ID": 14052,
    "QUOTE_ID": "OSPPTOP-14052",
    "ORDER_TYPE": "ORM",
    "ACCOUNT_NUMBER": "415962",
    "PO_NO": "P2P-14052",
    "TRANSPOSE_FLAG": "Y"
  },
  "ITEMS": [
    {
      "SCOD_ID": 5017111,
      "SCQH_ID": 14052,
      "ITEM_TYPE": "LINK",
      "ITEM": "POINT2POINT",
      "INVENTORY_ITEM_ID": 931359,
      "NET_PRICE": "0.0",
      "SERVICE_REF_LINE_ID": null,
      "LINK_ID": 2023178735,
      "MODEL_TYPE": "OSP-P2P",
      "MULTI_LINK_ID": "L1",
      "OPG_ATTRIBUTE41": "Point A"
    },
    {
      "SCOD_ID": 5017112,
      "ITEM_TYPE": "RC",
      "ITEM": "POINT2POINT-RC",
      "INVENTORY_ITEM_ID": 813294,
      "NET_PRICE": "100053",
      "SERVICE_REF_LINE_ID": 5017111,
      "LINK_ID": 2023178735
    }
  ]
}
```

---

## 29. ERP JSON vs OSC Opportunity (ChildRevenue)

These are **parallel systems** — both read the same MongoDB quote but send different data to different Oracle modules.

| | ERP Order JSON | OSC ChildRevenue |
|---|----------------|------------------|
| **When** | Order signed → place order | Opportunity create / price update |
| **API** | `POSTERP_URL` | `OPPORTUNITY_API` / ChildRevenue REST |
| **Granularity** | Per line item (LINK/RC/OT/PRODUCT) | Per product group (`ProdGroupId`) |
| **Pricing** | Full OTC + ARC per line | Aggregated `UnitPrice` + `TCV_c` per product |
| **Modify logic** | Differential in `pricingDetails` | Differential in `buildModifyChildRevenuePayload` |
| **Controller** | `newBilling.js`, `newP2PQuotes.js`, etc. | `opportunity.js` |
| **Product IDs** | `INVENTORY_ITEM_ID` + `ITEM` code | `ProdGroupId` from `oscproductdetails` |

```
Same quote (reqId)
    ├── ERP JSON  →  Oracle EBS order (provisioning, billing)
    └── OSC CRM   →  Oracle opportunity (sales tracking, pipeline)
```

---

## 30. Troubleshooting Checklist

When an ERP order fails or looks wrong, check in this order:

- [ ] **Quote complete?** — `bandwidthPriceValue`, `pointDetails`, `billingAddress`, `poDetails` populated
- [ ] **Status correct?** — ERP only fires on `"Order Signed"` (new) or explicit POST API (modify)
- [ ] **Audit JSON** — Check `erporderjsons` collection for exact payload sent
- [ ] **ITEM count** — Each P2P point should have LINK + RC + OT (3–4 lines)
- [ ] **SERVICE_REF_LINE_ID** — RC line must reference its parent LINK `SCOD_ID`
- [ ] **SCOD_ID sequence** — No gaps or duplicates; check `reqids.scod_id` counter
- [ ] **INVENTORY_ITEM_ID** — Matches `desccc` and connection type (Fiber vs Other ISP)
- [ ] **ORG_ID** — 82 for telecom, 425 for router/AMC
- [ ] **LINK_ID** — Must be set for modify/AMC flows (from Oracle current details)
- [ ] **TRANSPOSE_FLAG** — Must be `"Y"` in HEADER for booking cron to pick up order
- [ ] **POSTERP_KEY** — Valid API key in env
- [ ] **Response STATUS** — Must be `"S"` for success
- [ ] **Booking cron ran?** — Quote stuck at `"Order Placed"` → run `/bookingNo` manually
- [ ] **ORDER_NUMBER in Oracle** — Query `sify_online_sales_ord_det` by `SCQH_ID = reqId` directly
- [ ] **IR date cron ran?** — Quote stuck at `"Provisioning in Progress"` → run `/irDateNew` or `/irDateMod`
- [ ] **leasedLineBookingNo set?** — IR date cron needs this for new P2P lookups
- [ ] **LINK_ID for modify** — Must exist in `currentDetails` before ERP POST
- [ ] **Compare with `1.json`** — Structure should match sample for same product type

---

## Quick Reference — Files to Read

| Order | File | What to look at |
|-------|------|-----------------|
| 1 | `1.json` | Full payload example |
| 2 | `ERP_JSON_PRODUCT_MAPPING.md` | Item codes table |
| 3 | `newBilling.js` → `post_new_erp_order` | New P2P builder (lines 1324–2400) |
| 4 | `newP2PQuotes.js` → `post_new_erp_orders` | Modify bandwidth builder |
| 5 | `routerAmc.js` → `post_new_erp_routerAmc` | AMC builder |
| 6 | `nseNewCommon.js` → `change_quote_status` | ERP trigger on sign |
| 7 | `nseNewCommon.js` → `NEW_ORDER_NUMBER` | Booking number + link ID cron |
| 8 | `nseNewCommon.js` → `NEW_IRDATE` / `MODIFY_IRDATE` | IR date cron |

---

*For API endpoints that trigger ERP POST, see `API_ENDPOINTS.md`. For overall architecture, see `PROJECT_DOCUMENTATION.md`.*
