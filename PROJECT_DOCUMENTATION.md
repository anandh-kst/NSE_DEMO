# NSE_DEMO — Project Documentation

> **Audience:** New developers joining the NSE (National Stock Exchange) connectivity ordering module within the Sify OneSify platform.  
> **Last updated:** June 2026  
> **Repo:** `NSE_DEMO` — Node.js / Express HTTPS API

---

## Table of Contents

1. [What Is This Project?](#1-what-is-this-project)
2. [Business Context](#2-business-context)
3. [Technology Stack](#3-technology-stack)
4. [How the Application Starts](#4-how-the-application-starts)
5. [Project Folder Structure](#5-project-folder-structure)
6. [Request Flow (Architecture)](#6-request-flow-architecture)
7. [Authentication](#7-authentication)
8. [Databases & Data Stores](#8-databases--data-stores)
9. [Product Lines & Quote Types](#9-product-lines--quote-types)
10. [API Routes Overview](#10-api-routes-overview)
11. [Typical Order Journey (End-to-End)](#11-typical-order-journey-end-to-end)
12. [ERP Integration — Two Paths](#12-erp-integration--two-paths)
13. [Opportunity Module (`controller/opportunity.js`)](#13-opportunity-module-controlleropportunityjs)
14. [Reference File: `cp-ref.js`](#14-reference-file-cp-refjs)
15. [Document Generation (CAF / PO / SO)](#15-document-generation-caf--po--so)
16. [Environment Variables](#16-environment-variables)
17. [Scheduled Jobs (Crons)](#17-scheduled-jobs-crons)
18. [Existing Docs in This Repo](#18-existing-docs-in-this-repo)
19. [Local Setup Guide](#19-local-setup-guide)
20. [Recommended Learning Path](#20-recommended-learning-path)
21. [Known Gaps & TODOs](#21-known-gaps--todos)

---

## 1. What Is This Project?

**NSE_DEMO** is a backend API service for **Sify's NSE (National Stock Exchange) online sales portal**. It lets NSE customers:

- Request **new Point-to-Point (P2P)** network links
- **Modify** existing links (bandwidth, address, both)
- **Add routers**, **merge/demerge** connections
- Shift **POP (Point of Presence)** addresses
- Renew **Router AMC** (Annual Maintenance Contract)
- Generate **CAF / PO / Service Order** PDF documents
- Submit orders to **Oracle EBS ERP**
- Sync sales data to **Oracle OSC (CRM)** as **Opportunities**

The API is mounted under:

```
https://<host>:<PORT>/onesify/nse/*
```

Swagger docs (partial coverage):

```
/onesify/nse/docs
```

---

## 2. Business Context

| Term | Meaning |
|------|---------|
| **NSE** | National Stock Exchange — the customer organization using this portal |
| **Sify** | Telecom / cloud service provider |
| **OneSify** | Sify's unified online sales platform (`APP_PATH` / `BASE_URL`) |
| **OSP** | Online Sales Process — internal prefix for opportunity names (e.g. `OSPNSE_19971`) |
| **P2P** | Point-to-Point dedicated connectivity between two locations |
| **ARC** | Annual Recurring Charge (monthly × contract period) |
| **OTC** | One-Time Charge (installation, setup) |
| **CAF** | Customer Application Form — signed PDF |
| **PO** | Purchase Order document |
| **OSC / CRM** | Oracle Sales Cloud — opportunity & quote tracking |
| **EBS** | Oracle ERP backend — orders, inventory, customer master |
| **reqId** | Unique quote/request ID (integer) used across MongoDB and ERP |

---

## 3. Technology Stack

| Layer | Technology |
|-------|------------|
| Runtime | Node.js |
| Web framework | Express 4 |
| Protocol | HTTPS (cert in `cert/`) |
| Primary DB | MongoDB via Mongoose (`onesify_nse`) |
| Secondary DB | MongoDB (`network_demo`) — opportunity & product config |
| ERP DB | Oracle via `oracledb` driver |
| ERP REST | Sify interface APIs (`POSTERP_URL`, address APIs) |
| CRM REST | Oracle Fusion CRM REST (`OPPORTUNITY_BASE_URL`) |
| Auth | JWT Bearer token validated against OneSify SSO |
| PDF | Puppeteer + Handlebars templates |
| Email | Nodemailer (SMTP) |
| Scheduling | `node-schedule` (cron jobs in `index.js`) |
| Logging | Winston (`config/winston.js`) |
| API docs | Swagger UI + `api.yaml` |

---

## 4. How the Application Starts

**Entry point:** `index.js` (not `app.js`)

```
npm start  →  node index.js
```

**Boot sequence:**

```
1. Load environment     → services/envConfig.js  (loads .env.dev or .env.prod)
2. Create Express app   → middleware (JSON, CORS, cookies, static /uploads)
3. Connect MongoDB      → services/withDatabase.js  (attaches req.db, req.networkDB)
4. Initialize globals   → services/initializeModels.js  (NewQuote, networkDB, etc.)
5. Mount route modules  → /onesify/nse/*
6. Start HTTPS server   → process.env.PORT (default 4025, .env.dev uses 4050)
7. Register cron jobs   → booking numbers, IR dates, order signatures, reports
```

### Global model pattern (important)

Controllers do **not** import Mongoose models directly. Instead, `initializeModels.js` copies models from `req` into **implicit global variables**:

```javascript
// services/initializeModels.js
NewQuote = req.NewQuote
networkDB = req.networkDB
RouterAmc_quote = req.RouterAmc_quote
// ...
```

This is an older pattern — when reading any controller, expect globals like `NewQuote`, `networkDB`, `oracalDb`.

---

## 5. Project Folder Structure

```
NSE_DEMO/
├── index.js                 # Entry point, routes, crons, HTTPS server
├── auth.js                  # JWT / SSO authentication middleware
├── errorHandler.js          # Global error handler + logging
├── api.yaml                 # Swagger specification
├── package.json
│
├── controller/              # Business logic (15 files)
│   ├── opportunity.js       # ★ Oracle OSC opportunity flow (NSE-specific, NEW)
│   ├── cp-ref.js            # ★ Reference only — channel partner port (NOT wired)
│   ├── nseNewConnection.js  # New P2P — DC/location selection
│   ├── newBandwidth.js      # Bandwidth & VAS pricing
│   ├── newBilling.js        # Billing address + ERP order create
│   ├── nseDocuSign.js       # New-flow document generation & e-sign
│   ├── nseNewCommon.js      # Quote list, status, share & sign, crons
│   ├── newP2PQuotes.js      # Modify flows (bandwidth, address, both)
│   ├── addRouter.js         # Add router, merge/demerge
│   ├── routerAmc.js         # Router AMC lifecycle
│   ├── popAddress.js        # POP address shift
│   ├── p2pQuotes.js         # Bulk ops, ORM validation, error logs
│   ├── common.js            # Inventory, Oracle broker list
│   ├── newConnection.js     # Legacy migrate connection flow
│   └── docuSign.js          # Legacy document signing
│
├── route/                   # Express routers (13 files) — map URL → controller
├── model/                   # Mongoose schemas
├── services/                # DB connection, env, model init
├── config/                  # Winston loggers
├── template/                # Handlebars PDF templates (CAF, PO, SO)
├── uploads/                 # Runtime uploads (caf, gst, po, pop, signedOrders)
├── cert/                    # HTTPS certificates
│
├── PRODUCT_ANALYSIS.md      # Product inventory analysis
├── ERP_JSON_PRODUCT_MAPPING.md  # ERP JSON field mapping
└── PROJECT_DOCUMENTATION.md # This file
```

---

## 6. Request Flow (Architecture)

```mermaid
flowchart TB
    subgraph Client
        UI[OneSify NSE Frontend]
    end

    subgraph API["NSE_DEMO (index.js)"]
        Auth[auth.js]
        DBMW[withDatabase + initializeModels]
        Routes[route/*.js]
        Ctrl[controller/*.js]
    end

    subgraph Storage
        MongoMain[(MongoDB: onesify_nse)]
        MongoNet[(MongoDB: network_demo)]
        OracleEBS[(Oracle EBS via oracledb)]
    end

    subgraph External
        ERPAPI[Sify ERP REST APIs]
        OSC[Oracle OSC CRM REST]
        SMTP[Email SMTP]
    end

    UI -->|HTTPS Bearer JWT| Auth
    Auth --> DBMW --> Routes --> Ctrl
    Ctrl --> MongoMain
    Ctrl --> MongoNet
    Ctrl --> OracleEBS
    Ctrl --> ERPAPI
    Ctrl --> OSC
    Ctrl --> SMTP
```

**Typical request path:**

```
Client POST /onesify/nse/new_bandwidth/savePricing
  → auth middleware (if route is protected)
  → withDatabase (Mongo connection on req)
  → initializeModels (globals set)
  → route/newBandwidth.js
  → controller/newBandwidth.js
  → MongoDB save + optional Oracle call
  → JSON response
```

---

## 7. Authentication

**File:** `auth.js`

- Expects `Authorization: Bearer <token>` header
- Validates token against OneSify SSO (`APP_PATH` auth APIs)
- Falls back to local `JWT_SECRET` verification
- Applied on selected routes in `index.js`:
  - `/onesify/nse/new_connection`
  - `/onesify/nse/new_p2p_connection`
  - `/onesify/nse/new_bandwidth`
- Other routes may be open or use per-route auth

---

## 8. Databases & Data Stores

### 8.1 MongoDB — Main (`onesify_nse`)

Connected via `services/mongoose.js`. Models registered in `withDatabase.js`.

| Global variable | Collection | Schema file | Purpose |
|-----------------|------------|-------------|---------|
| `NewQuote` | `newquote` | `model/newQuote.js` | **New P2P** connection quotes |
| `NewP2PQuote` | `newp2pquote` | `model/newP2PQuote.js` | **Modify** flow quotes |
| `Quote` | `quote` | `model/quote.js` | **Migrate** (legacy) quotes |
| `RouterAmc_quote` | `routeramc_quote` | `model/routerAmc.js` | **Router AMC** quotes |
| `LinkId` | `linkids` | `model/linkId.js` | Link ID tracking |
| `Modemcharges` | `modemcharges` | `model/modemcharges.js` | Default router/install charges |
| `NseErrLog` | `nseErrLog` | `model/nseErrLog.js` | API error logging |
| `Terms` | `termsandcondition` | `model/termsAndCondition.js` | Terms & conditions |

### 8.2 MongoDB — Network (`network_demo`)

Accessed via `networkDB.collection("...")` (raw driver, not Mongoose).

| Collection | Used by | Purpose |
|------------|---------|---------|
| `opportunity` | `opportunity.js` | NSE opportunity records (Oracle sync state) |
| `opportunitydatas` | `opportunity.js` | Sales method & stage IDs for Oracle |
| `oscproductdetails` | `opportunity.js` | Product → Oracle `ProdGroupId` / GTM mapping |
| `cancellation_status_types` | `opportunity.js` | Cancel reason codes & validation |

### 8.3 Oracle EBS (direct SQL)

**Connection:** `ORACAL_USERNAME`, `ORACAL_PASSWORD`, `ORACAL_CONNECTIONSTRING`

Common usage patterns:

| Pattern | Example | Used for |
|---------|---------|----------|
| Customer master | `xxsify_cust_mast_data_v@bi2apps` | Party IDs for opportunity create |
| Booking numbers | `BOOKING_QUERY`, `NEW_BOOKING_QUERY` | Fetch order numbers by reqId |
| ORM validation | `ORACAL_INSTANCE_BW` view | Active link checks |
| BLOB storage | `BLOB_DB` table | Signed PDF attachments |

### 8.4 ERP REST APIs

| Env variable | Purpose |
|--------------|---------|
| `POSTERP_URL` | Create order in NCS/ERP |
| `CREATE_ADDRESS`, `GET_STATE`, `GET_ADDRESS` | Customer address management |
| `POSTERP_KEY` | API authentication header |

---

## 9. Product Lines & Quote Types

### 9.1 Opportunity `product` field (`productModelMap`)

Used by `controller/opportunity.js` to pick the correct Mongo model:

| `product` value | Mongo model | Business meaning |
|-----------------|-------------|------------------|
| `"New"` | `NewQuote` | Brand-new P2P link order |
| `"Modify"` | `NewP2PQuote` | Any modify-type quote |
| `"Migrate"` | `Quote` | Legacy migration quote |
| `"Router AMC"` | `RouterAmc_quote` | Router annual maintenance |

### 9.2 Modify `quoteType` values (on `NewP2PQuote` documents)

| `quoteType` | Route / Controller | Description |
|-------------|-------------------|-------------|
| `new` | `newBandwidth`, `nseNewCommon` | New connection |
| `modifyBandwidth` | `newP2PQuotes` | Bandwidth upgrade/downgrade |
| `modifyAddress` | `newP2PQuotes` | Address change (one or both points) |
| `modifyBoth` | `newP2PQuotes` | Address + bandwidth change |
| `popAddress` | `popAddress` | POP address shift |
| `addRouter` | `addRouter` | Add router to existing link |
| `mergeDemerge` | `addRouter` | Merge or demerge connections |
| `routerAmc` | `routerAmc` | Router AMC renewal |

### 9.3 ERP item types

| Item Type | Meaning | Examples |
|-----------|---------|----------|
| `LINK` | Connectivity line | POINT2POINT |
| `RC` | Recurring charge | Bandwidth ARC, AMC, Managed NOC |
| `OT` | One-time charge | Installation, router setup |
| `PRODUCT` | Hardware SKU | Cisco routers |

See `ERP_JSON_PRODUCT_MAPPING.md` for full SKU → ERP code mapping.

---

## 10. API Routes Overview

All routes are mounted in `index.js`:

| Mount path | Route file | Controller | Auth | Purpose |
|------------|------------|------------|------|---------|
| `/onesify/nse/new_connection` | `route/newConnection.js` | `newConnection.js` | ✅ | Legacy migrate connection |
| `/onesify/nse/common` | `route/common.js` | `common.js` | ❌ | Inventory, broker list |
| `/onesify/nse/docu_sign` | `route/docuSign.js` | `docuSign.js` | ❌ | Legacy DocuSign |
| `/onesify/nse/new_p2p_connection` | `route/nseNewConnection.js` | `nseNewConnection.js` | ✅ | New P2P DC/location |
| `/onesify/nse/new_common` | `route/nseNewCommon.js` | `nseNewCommon.js` | ❌ | Quote list, status, crons |
| `/onesify/nse/new_bandwidth` | `route/newBandwidth.js` | `newBandwidth.js` | ✅ | Bandwidth, VAS, pricing |
| `/onesify/nse/new_billing` | `route/newBilling.js` | `newBilling.js` | ❌ | Billing + ERP order |
| `/onesify/nse/new_docu_sign` | `route/nseDocuSign.js` | `nseDocuSign.js` | ❌ | New-flow PDF & e-sign |
| `/onesify/nse/new_p2pLinks` | `route/newP2PQuotes.js` | `newP2PQuotes.js` | ❌ | Modify bandwidth/address |
| `/onesify/nse/p2pQuotes` | `route/p2pQuotes.js` | `p2pQuotes.js` | ❌ | Bulk ops, validation |
| `/onesify/nse/router` | `route/addRouter.js` | `addRouter.js` | ❌ | Add router, merge/demerge |
| `/onesify/nse/router_amc` | `route/routerAmc.js` | `routerAmc.js` | ❌ | Router AMC |
| `/onesify/nse/pop` | `route/popAddress.js` | `popAddress.js` | ❌ | POP address shift |

> **Note:** `controller/opportunity.js` has **no route file yet** — APIs exist but are not exposed via HTTP until a route is added.

### Inline routes in `index.js`

| Path | Purpose |
|------|---------|
| `/onesify/nse/index` | Health check |
| `/onesify/nse/docs` | Swagger UI |
| `/onesify/nse/bookingNo` | Manual cron — booking numbers |
| `/onesify/nse/irDateNew` | Manual cron — IR dates (new) |
| `/onesify/nse/irDateModify` | Manual cron — IR dates (modify) |

---

## 11. Typical Order Journey (End-to-End)

This is the **new P2P flow** — the most common path:

```mermaid
flowchart LR
    A[1. Select DC / Location] --> B[2. Bandwidth & VAS]
    B --> C[3. Billing Address]
    C --> D[4. Generate CAF/PO PDF]
    D --> E[5. Share & E-Sign]
    E --> F[6. Create ERP Order]
    F --> G[7. Opportunity in OSC]
    G --> H[8. Proposal → PO In Hand]
```

| Step | API area | What happens |
|------|----------|----------------|
| 1 | `new_p2p_connection` | User picks data centers, connection points → `NewQuote` created with `reqId` |
| 2 | `new_bandwidth` | Bandwidth, dual link, VAS (Managed NOC, routers) → pricing saved in `bandwidthPriceValue` |
| 3 | `new_billing` | Billing/shipping address, contract period |
| 4 | `new_docu_sign` | Puppeteer renders Handlebars template → CAF/PO PDF saved to `uploads/` |
| 5 | `new_common` | Email share link, customer signs, status → `order_signedDate` |
| 6 | `new_billing` | Builds ERP JSON → POST to `POSTERP_URL` → booking number assigned |
| 7 | `opportunity.js` | Creates Oracle Opportunity + ChildRevenue pricing lines |
| 8 | `opportunity.js` | Moves through OSC stages: In Progress → Proposal Generated → PO In Hand |

**Modify flows** follow the same pattern but use `NewP2PQuote`, different controllers, and **differential pricing** (only incremental ARC/OTC sent to OSC).

---

## 12. ERP Integration — Two Paths

This codebase talks to Oracle in **two distinct ways**:

### Path A — Direct ERP Order (`newBilling.js`, `newP2PQuotes.js`, etc.)

- Builds a JSON order payload (see `1.json` for samples)
- POSTs to Sify NCS interface (`POSTERP_URL`)
- Uses item codes like `POINT2POINT`, `BBROUT000305`, `MANAGED NOC`
- Gets back booking/order numbers via Oracle SQL queries

### Path B — Oracle OSC Opportunity (`opportunity.js`)

- Creates/updates **Opportunities** in Oracle CRM
- Manages **ChildRevenue** pricing lines on the opportunity
- Creates **Sales Orders (OSC quotes)** with status lifecycle
- Uses Oracle Fusion REST API with Basic auth (`OPP_USERNAME` / `OPP_PASSWORD`)

```
Path A = "Place the order in ERP"
Path B = "Track the sale in CRM with pricing"
```

Both paths use the same underlying quote data in MongoDB but serve different Oracle modules.

---

## 13. Opportunity Module (`controller/opportunity.js`)

This is the **NSE-specific rewrite** of the channel-partner opportunity module. It syncs quote pricing to Oracle OSC.

### 13.1 Exported API functions

| Function | Purpose | Oracle action |
|----------|---------|---------------|
| `createOpportunity` | Create opportunity with ChildRevenue lines | POST `/opportunities` |
| `updateOpportunityPrice` | Sync price changes (diff-based) | GET + POST + DELETE ChildRevenue |
| `OscInProgress` | Create OSC sales order | POST `/salesOrders` (Status: In Progress) |
| `oscStatusUpdate` | Update OSC quote status | PATCH `/salesOrders/{id}` |
| `opportunityOscProposal` | Mark proposal submitted | PATCH opportunity + chain OSC updates |
| `opportunityOscPoInHand` | PO received | PATCH opportunity PO fields + OSC Order To ERP |
| `getCancellationTypes` | List cancel reasons | Mongo read only |
| `opportunityCancel` | Cancel opportunity | PATCH opportunity status |

### 13.2 Opportunity lifecycle

```mermaid
stateDiagram-v2
    [*] --> QualifiedLead: createOpportunity
    QualifiedLead --> InProgress: OscInProgress
    InProgress --> ProposalGenerated: opportunityOscProposal
    ProposalGenerated --> PoInHand: opportunityOscPoInHand
    QualifiedLead --> Cancelled: opportunityCancel
    ProposalGenerated --> Cancelled: opportunityCancel
```

| Stage | `opportunityStatus` (Mongo) | `opportunityOscStatus` | Oracle sales order Status |
|-------|----------------------------|------------------------|---------------------------|
| Created | Qualified Lead | — | — |
| OSC created | Qualified Lead | In Progress | In Progress |
| Proposal sent | Proposal Generated | Proposal Generated | Proposal Generated |
| PO received | PO in Hand | Order To ERP | Order To ERP |
| Cancelled | Cancelled | — | LOST/WON/etc. |

### 13.3 `createOpportunity` — step-by-step

| Step | Action |
|------|--------|
| 1 | Load quote by `product` + `reqId` from `productModelMap` |
| 2 | Get sales method/stage (`01 - Qualified Lead`) from `opportunitydatas` |
| 3 | Get GTM number from `oscproductdetails` |
| 4 | Fetch customer party IDs from Oracle EBS (`xxsify_cust_mast_data_v`) |
| 5 | Get owner resource from Oracle AccountTeam API |
| 6 | Get primary contact from Oracle Accounts API |
| 7 | Build `ChildRevenue` payload via `buildChildRevenueByProduct` |
| 8 | POST opportunity to Oracle (`OPPORTUNITY_API`) |
| 9 | Save to Mongo `opportunity` collection |
| 10 | Update quote with `opportunityId`, `opportunityNo` |

**Request body:**
```json
{ "reqId": 19971, "product": "New", "ebsAccountNo": "..." }
```

### 13.4 ChildRevenue pricing builders

Internal functions (not exported) build Oracle pricing lines:

| Function | Used for | Logic |
|----------|----------|-------|
| `buildNewChildRevenuePayload` | `product: "New"` | POINT2POINT (link1 + link2 if dual) + VAS lines |
| `buildModifyChildRevenuePayload` | `product: "Modify"` | Differential pricing per `quoteType` |
| `buildRouterAmcChildRevenuePayload` | `product: "Router AMC"` | AMC-RC line per pair |
| `buildChildRevenueByProduct` | Dispatcher | Routes to correct builder |

**ProdGroupId** comes from `oscproductdetails` collection (`productNo` field) — never hardcoded dummy IDs.

#### Modify pricing rule (differential)

```
incremental = max(newPrice - oldPrice, 0)
```

Old values from `currentDetails.existingArc` / `existing_BArc`.  
New values from `pricingDetails.pointA` / `pointB`.  
OTC old is always treated as 0.

| quoteType | What gets priced |
|-----------|-----------------|
| `addRouter` | Router + installation only |
| `mergeDemerge` | Router per pair + merge/demerge/install OTC |
| `popAddress` | Diff on selected point only (A or B via `isSelected`) |
| `modifyBandwidth` | Diff ARC both points + OTC + optional router/install |
| `modifyAddress` | Diff ARC both points + OTC + install |
| `modifyBoth` | Same as modifyAddress + install |

### 13.5 `updateOpportunityPrice` — diff sync

| Step | Action |
|------|--------|
| 1 | Load last saved `updateOpportunityPricePayload` from Mongo |
| 2 | GET existing ChildRevenue lines from Oracle |
| 3 | Build new payload from current quote |
| 4 | Compare keys: `ProdGroupId`, `UnitPrice`, `TCV_c`, `Quantity` |
| 5 | **POST** new/changed lines first |
| 6 | **DELETE** lines no longer matching |
| 7 | Save latest payload to Mongo for next diff |

### 13.6 Mongo `opportunity` document (key fields)

| Field | Set by | Purpose |
|-------|--------|---------|
| `reqId` | createOpportunity | Link to quote |
| `opportunityId` | createOpportunity | Oracle OptyId |
| `opportunityNo` | createOpportunity | Oracle OptyNumber |
| `product` | createOpportunity | New / Modify / Router AMC |
| `createOpportunityPayload` | createOpportunity | Full Oracle POST body |
| `updateOpportunityPricePayload` | create/update price | Baseline for price diff |
| `opportunityOscStatus` | OscInProgress+ | OSC quote status |
| `OrderHeaderId` | OscInProgress | Oracle sales order ID |
| `ProposalSubmissionDate` | opportunityOscProposal | Proposal date |
| `poRefNo`, `poDate`, `totalARC` | opportunityOscPoInHand | PO details |
| `opportunityStatus` | various | Business stage label |

---

## 14. Reference File: `cp-ref.js`

| | `cp-ref.js` | `opportunity.js` |
|---|-------------|------------------|
| **Status** | Reference only — **not imported anywhere** | Active NSE implementation |
| **Origin** | Channel Partner (CP) codebase port | NSE-specific rewrite |
| **Products** | cloud, ills, mpls, p2ps, colo, gccs, ccds, cis | New, Modify, Migrate, Router AMC |
| **Mongo collection** | `opportunityDetails` | `opportunity` |
| **Pricing logic** | Per-product calculators (DIA, MPLS, cloud, etc.) | NSE quote shape builders |
| **Size** | ~4930 lines | ~1273 lines |

**When to use `cp-ref.js`:**  
Read it when you need to understand the **original Oracle API behavior** (payload shapes, error handling, notify patterns). Do **not** call it from production code.

**Function mapping (cp-ref → opportunity.js):**

| cp-ref.js | opportunity.js |
|-----------|----------------|
| `createOpportunity` | `createOpportunity` |
| `updateOpportunityPrice` | `updateOpportunityPrice` |
| `createOpportunityStatus` | `OscInProgress` |
| `oscStatusUpdate` | `oscStatusUpdate` |
| `opportunityUpdateDate` | `opportunityOscProposal` |
| `opportunityUpdate` | `opportunityOscPoInHand` |
| `postPoDoc` | `postPoDocInternal` (helper) |
| `getCancellationTypes` | `getCancellationTypes` |
| `opportunityCancel` | `opportunityCancel` |

---

## 15. Document Generation (CAF / PO / SO)

**Templates:** `template/*.hbs` (Handlebars)

| Template prefix | Used for |
|-----------------|----------|
| `CAF_DOC_*` | Customer Application Form |
| `Po_Docu_*` | Purchase Order |
| `Modify_*` | Modify flow documents |
| `Router_*` | Router add / router PO |
| `RouterAmc_*` | Router AMC documents |
| `Pop_*` | POP address shift |
| `Merge_*` | Merge/demerge |

**Controllers:** `nseDocuSign.js` (new flow), `docuSign.js` (legacy)

**Output:** PDF files saved under `uploads/caf`, `uploads/po`, etc.

**Engine:** Puppeteer renders HTML from Handlebars → PDF buffer → file write

---

## 16. Environment Variables

Config loaded by `services/envConfig.js`. Dev uses `.env.dev`.

### Core (in `.env.dev`)

| Variable | Purpose |
|----------|---------|
| `PORT` | HTTPS listen port |
| `MONGODB_CLUSTER`, `MONGODB_DBNAME`, `MONGODB_DBNAME_NETWORK` | MongoDB |
| `DB_USERNAME`, `DB_PASSWORD` | Mongo auth |
| `BASE_URL`, `APP_PATH` | Self & OneSify platform URLs |
| `JWT_SECRET` | Token verification fallback |
| `ORACAL_*` | Oracle EBS connection |
| `POSTERP_URL`, `POSTERP_KEY` | ERP order API |
| `CREATE_ADDRESS`, `GET_STATE`, `GET_ADDRESS` | Address APIs |
| `BOOKING_QUERY`, `NEW_BOOKING_QUERY` | Booking number SQL |
| `BLOB_DB` | Oracle BLOB table for attachments |
| `SMTP_*` | Email |
| `ORACAL_INSTANCE_BW` | ORM line validation view |

### Required for opportunity module (may be missing from `.env.dev`)

| Variable | Purpose |
|----------|---------|
| `OPP_USERNAME`, `OPP_PASSWORD` | Oracle OSC Basic auth |
| `OPPORTUNITY_BASE_URL` | Oracle CRM REST base URL |
| `OPPORTUNITY_API` | Create opportunity endpoint URL |

---

## 17. Scheduled Jobs (Crons)

Registered in `index.js` via `node-schedule`:

| Job | Interval | Function | Purpose |
|-----|----------|----------|---------|
| Booking numbers | Every 3 hours | `NEW_ORDER_NUMBER`, etc. | Assign ERP booking numbers to signed orders |
| IR dates | Every 3 hours | `NEW_IRDATE`, `MODIFY_IRDATE` | Update implementation ready dates |
| Order signed | Scheduled | `order_signed` | Process signed order notifications |
| Daily report | Scheduled | `awaiting_mail` | Send awaiting-action reports |

Manual triggers available at `/onesify/nse/bookingNo`, `/irDateNew`, `/irDateModify`.

---

## 18. Existing Docs in This Repo

| File | Contents |
|------|----------|
| `PRODUCT_ANALYSIS.md` | 7+ product lines, item types, ERP inventory IDs, controller references |
| `ERP_JSON_PRODUCT_MAPPING.md` | ERP JSON fields, router SKUs, P2P LINK/RC/OT mapping with code locations |
| `ERP_ORDER_JSON_GUIDE.md` | **End-to-end ERP JSON generation & POST guide** — build algorithm, triggers, per quoteType |
| `API_ENDPOINTS.md` | **Full API reference** — all endpoints module-wise with descriptions |
| `api.yaml` | Swagger spec for NSE APIs (no opportunity endpoints yet) |
| `PROJECT_DOCUMENTATION.md` | This document |

---

## 19. Local Setup Guide

```bash
# 1. Clone and install
cd NSE_DEMO
npm install

# 2. Configure environment
#    Copy/adjust .env.dev with valid MongoDB, Oracle, and API credentials

# 3. Ensure cert files exist
#    cert/domain.com.key
#    cert/server.crt

# 4. Start server
npm start
# Server runs on https://localhost:<PORT>

# 5. Open Swagger
#    https://localhost:<PORT>/onesify/nse/docs
```

**Prerequisites:**
- Node.js 18+
- Access to MongoDB cluster (`onesify_nse` + `network_demo`)
- Oracle client / network access for EBS (if testing ERP flows)
- Oracle OSC credentials for opportunity APIs

---

## 20. Recommended Learning Path

Read files in this order to build understanding:

### Week 1 — Core flow
1. `index.js` — see how everything connects
2. `services/withDatabase.js` + `initializeModels.js` — understand globals
3. `model/newQuote.js` — new quote schema
4. `controller/nseNewConnection.js` — how a quote starts
5. `controller/newBandwidth.js` — pricing structure
6. `controller/newBilling.js` — ERP order submission

### Week 2 — Modify & documents
7. `model/newP2PQuote.js` — modify quote schema
8. `controller/newP2PQuotes.js` — modify flows
9. `controller/nseDocuSign.js` — PDF generation
10. `ERP_JSON_PRODUCT_MAPPING.md` — ERP payload structure

### Week 3 — Opportunity / OSC
11. `controller/opportunity.js` — full OSC lifecycle
12. `controller/cp-ref.js` (sections: createOpportunity, updateOpportunityPrice, createOpportunityStatus) — reference behavior
13. `PRODUCT_ANALYSIS.md` — product inventory

### Key concepts to internalize
- **`reqId`** is the primary key linking quote → opportunity → ERP order
- **`quoteType`** drives modify pricing logic and document templates
- **`product`** (in opportunity APIs) picks the Mongo model
- **Two Oracle paths:** ERP order (Path A) vs OSC opportunity (Path B)
- **Differential pricing** for modify quotes — only incremental revenue goes to OSC

---

## 21. Known Gaps & TODOs

| Item | Status | Notes |
|------|--------|-------|
| `route/opportunity.js` | ❌ Missing | `opportunity.js` exports exist but no HTTP routes mounted |
| OSC env vars in `.env.dev` | ⚠️ May be missing | `OPP_USERNAME`, `OPPORTUNITY_BASE_URL`, etc. |
| `oracledb` import in `opportunity.js` | ⚠️ Check | `createOpportunity` uses `oracalDb` / `oracledb` without visible import — may rely on global from another controller |
| `cp-ref.js` in repo | ℹ️ Reference only | Do not wire to routes; use for behavioral reference |
| Swagger `api.yaml` | ⚠️ Incomplete | Opportunity endpoints not documented |
| Dual doc flows | ℹ️ Legacy + new | `docuSign` (old) vs `nseDocuSign` (new) coexist |
| `.env.dev` secrets in repo | ⚠️ Security | Treat credentials as sensitive; rotate if exposed |

### To wire opportunity APIs (when ready)

1. Create `route/opportunity.js` mapping endpoints to `controller/opportunity.js` exports
2. Mount in `index.js`: `app.use("/onesify/nse/opportunity", auth, opportunityRoutes)`
3. Add OSC env vars to environment
4. Add endpoints to `api.yaml`
5. Verify `oracledb` is properly imported in `opportunity.js`

---

## Quick Reference — Opportunity API Request Bodies

```json
// createOpportunity
{ "reqId": 19971, "product": "New" }

// updateOpportunityPrice
{ "reqId": 19971, "product": "Modify" }

// OscInProgress
{ "reqId": 19971 }

// oscStatusUpdate
{ "reqId": 19971, "poInHand": false }

// opportunityOscProposal
{ "reqId": 19971, "date": "2026-06-24" }

// opportunityOscPoInHand
{ "reqId": 19971, "poNumber": "PO-123", "poDate": "2026-06-24", "poValue": 500000 }

// opportunityCancel
{ "reqId": 19971, "statusCode": "LOST", "primaryReason": "RELATIONSHIP", "competitorName": "..." }

// getCancellationTypes
(no body required)
```

---

*For questions about specific quote types or ERP JSON structure, see `ERP_JSON_PRODUCT_MAPPING.md`. For product inventory, see `PRODUCT_ANALYSIS.md`.*
