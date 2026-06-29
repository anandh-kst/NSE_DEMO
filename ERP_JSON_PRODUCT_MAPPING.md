# ERP JSON Product Mapping - NSE_DEMO Products

## Overview
This document shows exactly how products are captured in code and transmitted to ERP in JSON format with different product identifiers and item types.

---

## 1. P2P (Point to Point) Products

### JSON Structure in 1.json Example:
```json
{
  "ITEM": "POINT2POINT",
  "ITEM_DESCRIPTION": "POINT2POINT",
  "MODEL_TYPE": "OSP-P2P",
  "INVENTORY_ITEM_ID": 931359,
  "ITEM_TYPE": "LINK"
}
```

### Product Line Items Breakdown:

#### **1a. P2P LINK (Main Connectivity)**
```json
{
  "ITEM": "POINT2POINT",
  "ITEM_TYPE": "LINK",
  "INVENTORY_ITEM_ID": 931359,
  "ITEM_DESCRIPTION": "POINT2POINT",
  "ORDER_TYPE": "STLIN_TS_DOM",
  "SERVICE_REF_LINE_ID": null,
  "MODEL_TYPE": "OSP-P2P"
}
```
- **Code Location**: `controller/p2pQuotes.js`, `controller/popAddress.js`
- **Purpose**: Primary point-to-point connectivity link
- **Billing Pattern**: Typically Quarterly in Advance

#### **1b. P2P Recurring Charges (RC)**
```json
{
  "ITEM": "POINT2POINT-RC",
  "ITEM_TYPE": "RC",
  "INVENTORY_ITEM_ID": 813294,
  "ITEM_DESCRIPTION": "Recurring Charges for Point To Point",
  "ORDER_TYPE": "STLIN_TS_DOM",
  "SERVICE_REF_LINE_ID": 5017111,
  "MODEL_TYPE": "OSP-P2P"
}
```
- **Code Location**: `controller/p2pQuotes.js`
- **Purpose**: Monthly/recurring bandwidth charges
- **Linked To**: LINK item via SERVICE_REF_LINE_ID

#### **1c. P2P One-Time Charges (OT)**
```json
{
  "ITEM": "POINT2POINT-OT",
  "ITEM_TYPE": "OT",
  "INVENTORY_ITEM_ID": 813283,
  "ITEM_DESCRIPTION": "Onetime Charges for Point To Point",
  "ORDER_TYPE": "STLIN_TS_DOM",
  "UOM": "Each"
}
```
- **Code Location**: `controller/p2pQuotes.js`
- **Purpose**: One-time setup/commissioning charges

---

## 2. Router/Router AMC Products

### Router Models Available:
```javascript
// From controller/routerAmc.js
- "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
- "Router (CISCO 8200 with 3 years warranty)"
- "Router (CISCO C8300 with 3 years warranty)"
```

### Product Line Items Breakdown:

#### **2a. Router Hardware - CISCO 8200**
```json
{
  "ITEM": "BBROUT000305",
  "ITEM_TYPE": "PRODUCT",
  "INVENTORY_ITEM_ID": 1205466,
  "ITEM_DESCRIPTION": "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports",
  "ORDER_TYPE": "SDSIN_TIS",
  "ORDER_TYPE_ID": 10314,
  "OPG_FORM_CONTEXT": "Product"
}
```
- **Code**: `controller/addRouter.js`, `controller/routerAmc.js`
- **Warranty**: 3 years included
- **Description from code**:
  ```javascript
  data.desccc === "Router (CISCO 8200 with 3 years warranty)"
    ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
  ```

#### **2b. Router Hardware - CISCO C8300**
```json
{
  "ITEM": "BBSWIT000260",
  "ITEM_TYPE": "PRODUCT",
  "INVENTORY_ITEM_ID": 830348,
  "ITEM_DESCRIPTION": "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router",
  "ORDER_TYPE": "SDSIN_TIS",
  "ORDER_TYPE_ID": 10314,
  "OPG_FORM_CONTEXT": "Product"
}
```
- **Code**: `controller/newBilling.js`, `controller/routerAmc.js`
- **Warranty**: 3 years included

#### **2c. Router Hardware - CISCO ISR 4321**
```json
{
  "ITEM": "CPROUT000824",
  "ITEM_TYPE": "PRODUCT",
  "INVENTORY_ITEM_ID": 160495,
  "ITEM_DESCRIPTION": "ISR4321/K9 : Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)",
  "ORDER_TYPE": "SDSIN_TIS"
}
```
- **Code**: `controller/routerAmc.js`

#### **2d. Router AMC (Annual Maintenance Charges)**
```json
{
  "ITEM": "AMCXX-AMC",
  "ITEM_TYPE": "LINK",
  "INVENTORY_ITEM_ID": 9470,
  "ITEM_DESCRIPTION": "Annual Maintenance Charges",
  "ORDER_TYPE": "SDSIN_TIS",
  "ORDER_TYPE_ID": 10314,
  "OPG_FORM_CONTEXT": "Network IS B2B AMC"
}
```
- **Code**: `controller/addRouter.js`, `controller/routerAmc.js`
- **Purpose**: Annual maintenance charges for router
- **Associated with**: Router hardware item

#### **2e. Router AMC Recurring Charges (RC)**
```json
{
  "ITEM": "AMCXX-RC-ROU",
  "ITEM_TYPE": "RC",
  "INVENTORY_ITEM_ID": 10518,
  "ITEM_DESCRIPTION": "AMC Charges - Router",
  "ORDER_TYPE": "SDSIN_TIS",
  "ORDER_TYPE_ID": 10314,
  "OPG_FORM_CONTEXT": "AMC",
  "SERVICE_REF_LINE_ID": 5017111
}
```
- **Code**: `controller/addRouter.js`, `controller/popAddress.js`
- **Purpose**: Recurring maintenance charges

#### **2f. Router Installation Charges (OT)**
```json
{
  "ITEM": "SAMSS-OT-INS",
  "ITEM_TYPE": "OT",
  "INVENTORY_ITEM_ID": 10913,
  "ITEM_DESCRIPTION": "Installation Charges",
  "ORDER_TYPE": "SDSIN_TIS",
  "ORDER_TYPE_ID": 10314,
  "OPG_FORM_CONTEXT": "Details"
}
```
- **Code**: `controller/addRouter.js`, `controller/popAddress.js`
- **Purpose**: One-time router installation and commissioning
- **Description from code**:
  ```javascript
  "Member last mile Link Commissioning and router installation"
  ```

#### **2g. Network IS B2B AMC (For routerAmc quoteType)**
```json
{
  "ITEM": "NETWORK IS-B2B AMC",
  "ITEM_TYPE": "LINK",
  "INVENTORY_ITEM_ID": 1282498 (prod) | 1243319 (dev),
  "ITEM_DESCRIPTION": "Annual Maintenance Charges",
  "ORDER_TYPE": "SDSIN_TIS",
  "ORDER_TYPE_ID": 10314,
  "OPG_FORM_CONTEXT": "Network IS B2B AMC"
}
```
- **Code**: `controller/routerAmc.js` (line 3837)
- **Environment**: Dev/Prod specific inventory IDs

#### **2h. Network IS B2B AMC-RC (For routerAmc quoteType)**
```json
{
  "ITEM": "NETWORK IS-B2B AMC-RC",
  "ITEM_TYPE": "RC",
  "INVENTORY_ITEM_ID": 1282492 (prod) | 1243320 (dev),
  "ITEM_DESCRIPTION": "Annual Maintenance Charges",
  "ORDER_TYPE": "SDSIN_TIS",
  "ORDER_TYPE_ID": 10314,
  "OPG_FORM_CONTEXT": "Not Applicable",
  "SERVICE_REF_LINE_ID": SCOD_ID - 1
}
```
- **Code**: `controller/routerAmc.js` (line 3849)

---

## 3. Managed Services Products

### Product Line Items Breakdown:

#### **3a. Managed NOC (Link)**
```json
{
  "ITEM": "MANAGED NOC",
  "ITEM_TYPE": "LINK",
  "INVENTORY_ITEM_ID": 813289,
  "ITEM_DESCRIPTION": "Managed NOC",
  "ORDER_TYPE": "SDSIN_NCS",
  "ORDER_TYPE_ID": 10492
}
```
- **Code**: `controller/popAddress.js`, `controller/routerAmc.js`
- **Purpose**: Managed Network Operations Center service
- **Order Type ID**: Different from router (10492 vs 10314)

#### **3b. Managed NOC - Recurring Charges**
```json
{
  "ITEM": "MANAGED NOC-RC",
  "ITEM_TYPE": "RC",
  "INVENTORY_ITEM_ID": 813282,
  "ITEM_DESCRIPTION": "Recurring Charges for Managed NOC",
  "ORDER_TYPE": "SDSIN_NCS",
  "ORDER_TYPE_ID": 10492
}
```
- **Code**: `controller/newBilling.js`, `controller/popAddress.js`
- **Purpose**: Monthly managed services charges

---

## 4. Product JSON Structure in ERP Payload

### Complete Item Structure:
```json
{
  "SCOD_ID": 5017111,
  "SCQH_ID": 14052,
  "SCLA_LINE_ID": 1.1,
  "ITEM_TYPE": "LINK",
  "SCLA_LINE_NO": 1,
  "SCLA_LINE_DEC": 1,
  "BATCH_ID": 14052,
  "INVENTORY_ITEM_ID": 931359,
  "ITEM": "POINT2POINT",
  "ITEM_DESCRIPTION": "POINT2POINT",
  "UOM": "Each",
  "QUANTITY": 1,
  "LIST_PRICE": "0.0",
  "DISCOUNT": "0.0",
  "NET_PRICE": "0.0",
  "NET_AMOUNT": "0.0",
  "ORDER_TYPE": "STLIN_TS_DOM",
  "ORDER_TYPE_ID": 10314,
  "SERVICE_REF_LINE_ID": null,
  "LINK_ID": 2023178735,
  "CONTRACT_PERIOD": 2,
  "MODEL_TYPE": "OSP-P2P",
  "MULTI_LINK_ID": "L1",
  "OPG_FORM_CONTEXT": "Not Applicable",
  "OPG_CONTEXT": "Not Applicable",
  "ACCOUNT_NUMBER": "415962",
  "CURRENCY": "INR",
  "ACCOUNT_MANAGER": "RAJESH.HARER"
}
```

---

## 5. Product-to-Code Mapping Reference

| Product | ITEM Code | INVENTORY_ID | ITEM_TYPE | Controller | Quote Type |
|---------|-----------|--------------|-----------|------------|-----------|
| P2P Link | POINT2POINT | 931359 | LINK | p2pQuotes | p2pAddress |
| P2P RC | POINT2POINT-RC | 813294 | RC | p2pQuotes | p2pAddress |
| P2P OT | POINT2POINT-OT | 813283 | OT | p2pQuotes | p2pAddress |
| Router 8200 | BBROUT000305 | 1205466 | PRODUCT | addRouter | addRouter |
| Router C8300 | BBSWIT000260 | 830348 | PRODUCT | routerAmc | routerAmc |
| Router ISR4321 | CPROUT000824 | 160495 | PRODUCT | routerAmc | routerAmc |
| Router AMC | AMCXX-AMC | 9470 | LINK | addRouter | addRouter |
| Router AMC RC | AMCXX-RC-ROU | 10518 | RC | addRouter | addRouter |
| Installation | SAMSS-OT-INS | 10913 | OT | addRouter | addRouter |
| Managed NOC | MANAGED NOC | 813289 | LINK | popAddress | routerAmc |
| Managed NOC RC | MANAGED NOC-RC | 813282 | RC | newBilling | routerAmc |

---

## 6. Quote Type vs Product Mapping

### Quote Type: `popAddress`
Products Sent:
- POINT2POINT (LINK)
- POINT2POINT-RC (RC)
- POINT2POINT-OT (OT)

### Quote Type: `addRouter`
Products Sent:
- BBROUT000305 (Router CISCO 8200 - PRODUCT)
- AMCXX-AMC (AMC - LINK)
- AMCXX-RC-ROU (AMC RC - RC)
- SAMSS-OT-INS (Installation - OT)

### Quote Type: `routerAmc`
Products Sent:
- NETWORK IS-B2B AMC (LINK)
- NETWORK IS-B2B AMC-RC (RC)
- Plus Router Hardware (PRODUCT) based on router type

### Quote Type: `mergeDemerge`
Products Sent:
- Router products via addRouter controller

---

## 7. Item Type Legend

| Item Type | ERP Context | Purpose | Bill Type |
|-----------|------------|---------|-----------|
| LINK | Network Link | Primary service/AMC link | One-time |
| RC | Recurring | Monthly/Quarterly charges | Recurring |
| OT | One-time | Installation, setup, init | One-time |
| PRODUCT | Hardware | Physical equipment | One-time |

---

## 8. Code Examples

### How Product Names Are Captured:
```javascript
// From controller/routerAmc.js - Line 3749
const product = [];
product.push({
    desccc: pair?.proposedDetails?.router_type, // Captures product name
    // This becomes: "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
});

// From controller/addRouter.js - Line 2530
MODEL_TYPE: "OSP-P2P",
MULTI_LINK_ID: data.MULTI_LINK_ID,

// From controller/p2pQuotes.js - Line 2792
generateItem(data, "RC", 10518, "AMCXX-RC-ROU", 
  "AMC Charges - Router", data.netArc, data.discountIncludesArc, "AMC", "AMC");
```

### ERP API Call:
```javascript
// Products wrapped in HEADER and ITEMS
const erpPayload = {
  HEADER: { /* Order header details */ },
  ITEMS: [
    { ITEM: "POINT2POINT", ITEM_TYPE: "LINK", ... },
    { ITEM: "POINT2POINT-RC", ITEM_TYPE: "RC", ... },
    { ITEM: "POINT2POINT-OT", ITEM_TYPE: "OT", ... }
  ]
};

// Sent to ERP via POST
await axios.post(ERP_API_ENDPOINT, erpPayload);
```

---

## Key Observations

1. **Product Identification**: Products identified by combination of:
   - `ITEM` (product code)
   - `INVENTORY_ITEM_ID` (ERP inventory reference)
   - `ITEM_TYPE` (category: LINK, RC, OT, PRODUCT)
   - `desccc` field in code (human description)

2. **Recurring Pattern**: Most products follow 3-part structure:
   - Base service (LINK)
   - Recurring charges (RC)
   - One-time charges (OT)

3. **Quote Type Determines Products**: Different quote types send different product combinations

4. **Order Type ID Varies**: 
   - Standard connectivity: 10314
   - Managed Services: 10492

5. **Environment-Specific IDs**: Network IS products have different IDs for prod vs dev
