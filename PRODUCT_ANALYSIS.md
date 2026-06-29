# NSE_DEMO Codebase - Product Analysis

## Summary
**Total Unique Products: 7 Main Product Lines**

---

## Detailed Product Breakdown

### 1. **P2P (Point to Point)**
   - **Model Type:** OSP-P2P
   - **Item Types:** LINK, RC (Recurring Charges), OT (One-time Charges)
   - **Referenced In:** 
     - `1.json` (MODEL_TYPE: "OSP-P2P", ITEM: "POINT2POINT")
     - `controller/p2pQuotes.js`
     - `controller/newP2PQuotes.js`
     - `route/p2pQuotes.js`
     - `model/newP2PQuote.js`
     - `model/quote.js`
   - **Description:** Point-to-Point connectivity service

---

### 2. **Router/Router AMC** (Annual Maintenance Contract)
   - **Router Models:**
     - Cisco ISR 4321 (2GE, 2NIM, 4G FLASH, 4G DRAM, IPB)
     - Router CISCO 8200 with 3 years warranty (C8200L-1N-4T)
     - Router CISCO C8300 with 3 years warranty (C8300-1N1S-6T)
   - **Item Types:** PRODUCT, LINK, RC, OT
   - **Referenced In:**
     - `controller/routerAmc.js`
     - `controller/addRouter.js`
     - `controller/newBilling.js`
     - `controller/popAddress.js`
     - `route/routerAmc.js`
     - `route/addRouter.js`
     - `model/routerAmc.js`
   - **Sub-Services:**
     - AMC (Annual Maintenance Charges)
     - Installation Charges
     - Member last mile Link Commissioning
   - **Description:** Cisco router provisioning with warranty and AMC

---

### 3. **Managed Services (Managed NOC)**
   - **Referenced In:**
     - `controller/routerAmc.js`
     - `controller/newBilling.js`
     - `controller/popAddress.js`
   - **Item Code:** MANAGED NOC-RC (Recurring Charges)
   - **Description:** Managed Network Operations Center services for network management

---

### 4. **Connection Services**
   - **Referenced In:**
     - `controller/newConnection.js`
     - `route/newConnection.js`
     - `route/nseNewConnection.js`
   - **Connection Types:**
     - Sify Fiber
     - Other ISP
   - **Description:** Connection provisioning and link management

---

### 5. **Bandwidth Management**
   - **Referenced In:**
     - `controller/newBandwidth.js`
     - `route/newBandwidth.js`
   - **Bandwidth Options:** Multiple options based on connection type
   - **Description:** Bandwidth allocation and management for connectivity

---

### 6. **Billing & Order Management**
   - **Referenced In:**
     - `controller/newBilling.js`
     - `route/newBilling.js`
   - **Functionality:**
     - Bill generation
     - Recurring Charges (RC)
     - One-time Charges (OT)
     - Order creation in ERP
   - **Description:** Billing and order processing for all products

---

### 7. **Document Management (DocuSign)**
   - **Referenced In:**
     - `controller/docuSign.js`
     - `controller/nseDocuSign.js`
     - `route/docuSign.js`
     - `route/nseDocuSign.js`
   - **Template Types:** Multiple CAF and PO document templates
   - **Description:** Digital document signing and management

---

### 8. **Address Management (POP - Point of Presence)**
   - **Referenced In:**
     - `controller/popAddress.js`
     - `route/popAddress.js`
   - **Functionality:**
     - Address validation
     - POP site code generation
     - Billing and Shipping address management
   - **Description:** Managing multiple addresses for billing and delivery

---

### 9. **Opportunity Management**
   - **Referenced In:**
     - `controller/opportunity.js`
     - `route/opportunity.js`
   - **Description:** Sales opportunity tracking and management

---

## Item Type Mapping

| Item Type | Description | Usage |
|-----------|-------------|-------|
| LINK | Link/Connectivity Item | P2P, Router, Connections |
| RC | Recurring Charges | Monthly/Annual billing |
| OT | One-time Charges | Installation, Setup fees |
| PRODUCT | Hardware Product | Router devices |

---

## Service Models Found

1. **OSP-P2P** - Open Service Provider Point to Point model
2. **Network IS B2B AMC** - Network Infrastructure Services Business-to-Business AMC
3. **CMS** - Content Management Service (mentioned in billing context)

---

## Key ERP Integration Points

- **Oracle DB Integration** for transaction management
- **ERP API Integration** for address creation and order management
- **Item Inventory IDs** for product mapping:
  - 9470: AMC Annual Maintenance
  - 10518: Router AMC
  - 10913: Installation Charges
  - 813282: Managed Services
  - 1205466: Cisco 8200 Router
  - 830348: Cisco C8300 Router
  - 160495: Cisco ISR 4321 Router

---

## Summary Table

| Product | Product Type | Controllers | Routes | Models |
|---------|-------------|------------|--------|--------|
| P2P | Connectivity | 2 | 1 | 2 |
| Router AMC | Hardware/Services | 3 | 2 | 1 |
| Managed Services | Services | 3 | 0 | 0 |
| Connection | Services | 1 | 2 | 0 |
| Bandwidth | Services | 1 | 1 | 0 |
| Billing | Services | 1 | 1 | 0 |
| DocuSign | Document Mgmt | 2 | 2 | 0 |
| Address/POP | Support Svc | 1 | 1 | 0 |
| Opportunity | CRM | 1 | 1 | 0 |

---

## Conclusion

The codebase manages **7-9 main product lines** with various supporting services, dominated by:
- **P2P Connectivity** (Primary)
- **Router/Router AMC** (Primary Hardware + Services)
- **Managed Services** (Supporting)
- **Connection & Bandwidth Management** (Supporting)
- **Billing & Order Management** (Backend/Transactional)
- **Document Management** (Supporting)
