# NSE_DEMO — API Endpoints Reference

> Complete list of HTTP APIs, organized **module-wise** in **business flow order**.  
> **Base URL:** `https://<host>:<PORT>/onesify/nse`  
> **Swagger UI:** `/onesify/nse/docs` (partial coverage — opportunity APIs not in Swagger yet)

---

## Legend

| Symbol | Meaning |
|--------|---------|
| 🔒 | Authentication required (`Authorization: Bearer <token>`) |
| 🔓 | No authentication on this endpoint |
| 🧪 | Test / debug endpoint — not for production UI |
| ⚠️ | Not mounted in `index.js` yet — controller exists only |

**Auth note:** Some modules have auth at the **router mount** level (`index.js`), others at **individual route** level. If mount is 🔒, all child routes require auth unless noted.

---

## Table of Contents

1. [Flow Overview](#1-flow-overview)
2. [Module 0 — System & Admin](#module-0--system--admin)
3. [Module 1 — Common (Shared)](#module-1--common-shared)
4. [Module 2 — New P2P Connection](#module-2--new-p2p-connection)
5. [Module 3 — New Bandwidth & VAS](#module-3--new-bandwidth--vas)
6. [Module 4 — New Billing & ERP Order](#module-4--new-billing--erp-order)
7. [Module 5 — New Documents (DocuSign)](#module-5--new-documents-docusign)
8. [Module 6 — New Common (Quote Management)](#module-6--new-common-quote-management)
9. [Module 7 — Modify P2P Links](#module-7--modify-p2p-links)
10. [Module 8 — POP Address Shift](#module-8--pop-address-shift)
11. [Module 9 — Add Router / Merge-Demerge](#module-9--add-router--merge-demerge)
12. [Module 10 — Router AMC](#module-10--router-amc)
13. [Module 11 — Bulk & Admin (P2P Quotes)](#module-11--bulk--admin-p2p-quotes)
14. [Module 12 — Legacy Migrate Connection](#module-12--legacy-migrate-connection)
15. [Module 13 — Legacy DocuSign](#module-13--legacy-docusign)
16. [Module 14 — Opportunity / OSC (Oracle CRM)](#module-14--opportunity--osc-oracle-crm)
17. [Quick Index — All Endpoints by Path](#quick-index--all-endpoints-by-path)

---

## 1. Flow Overview

Typical **new P2P order** uses modules in this sequence:

```
Module 2 → 3 → 4 → 5 → 6 → (ERP) → Module 14
Connection  Bandwidth  Billing  Docs  Status   Opportunity
```

Typical **modify order** uses Module 7 (and optionally 8, 9, 10 depending on quoteType).

```mermaid
flowchart LR
    subgraph New["New P2P Flow"]
        A[Mod 2 Connection] --> B[Mod 3 Bandwidth]
        B --> C[Mod 4 Billing]
        C --> D[Mod 5 Documents]
        D --> E[Mod 6 Status/Sign]
        E --> F[Mod 14 Opportunity]
    end
    subgraph Modify["Modify Flows"]
        G[Mod 7 Modify Links]
        H[Mod 8 POP]
        I[Mod 9 Router]
        J[Mod 10 AMC]
    end
```

---

## Module 0 — System & Admin

**Mount:** inline in `index.js`  
**Controller:** `common.js`, `nseNewCommon.js`

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 0.1 | GET | `/index` | 🔓 | Health check — returns `{ status: "Success", message: "One Sify NSE API" }` |
| 0.2 | GET | `/docs` | 🔓 | Swagger UI for API documentation |
| 0.3 | GET | `/logs/:logname` | 🔓 | View log files. `logname` = `error` or `activity` |
| 0.4 | GET | `/daily_report/crons` | 🔓 | Trigger daily user report manually |
| 0.5 | GET | `/executeCron` | 🔓 | Run daily user report cron |
| 0.6 | GET | `/bookingNo` | 🔓 | Manually run **new order** booking number cron (`NEW_ORDER_NUMBER`) |
| 0.7 | GET | `/bookingNoMod` | 🔓 | Manually run **modify order** booking number cron |
| 0.8 | GET | `/bookNo_routerAMC` | 🔓 | Manually run **router AMC** booking number cron |
| 0.9 | GET | `/bookNo_mgrt` | 🔓 | Manually run **migrate** order booking number cron |
| 0.10 | GET | `/irDateNew` | 🔓 | Manually run **new order** IR (implementation ready) date cron |
| 0.11 | GET | `/irDateMod` | 🔓 | Manually run **modify order** IR date cron |
| 0.12 | GET | `/comp` | 🧪 | Manual trigger for `NEW_ORDER_NUMBER20` cron variant |
| 0.13 | GET | `/compAll` | 🧪 | Manual trigger for `NEW_ORDER_NUMBER21` cron variant |

### Details

**0.6–0.11 — Booking & IR crons**  
Background jobs (also run every 3 hours via `node-schedule`) that:
- Fetch booking/order numbers from Oracle EBS for signed orders
- Update `reqId` quotes with `bookingNo`, `orderNo`, IR dates
- Separate crons for New, Modify, Router AMC, and Migrate flows

---

## Module 1 — Common (Shared)

**Mount:** `/common` 🔓 (auth per-route)  
**Route file:** `route/common.js`  
**Controller:** `controller/common.js`

Used across multiple product lines for inventory lookup, quote listing, and reporting.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 1.1 | POST | `/common/inventory_count` | 🔒 | Get inventory item counts from Oracle for a product type |
| 1.2 | POST | `/common/list_inventory` | 🔒 | List inventory items (routers, services) with pricing metadata |
| 1.3 | POST | `/common/address_linkedId` | 🔒 | Fetch address details linked to a link ID from Oracle ORM view |
| 1.4 | POST | `/common/broker_list` | 🔒 | Get broker/exchange list for NSE member selection |
| 1.5 | POST | `/common/get_quote` | 🔒 | Get a single quote by `reqId` (generic, cross-product) |
| 1.6 | POST | `/common/get_quote_list` | 🔒 | Paginated quote list with filters (status, date, company) |
| 1.7 | POST | `/common/consolidate_quote_list` | 🔓 | Consolidated quote list across order types for reporting |
| 1.8 | POST | `/common/get_links_excel` | 🔓 | Export link data to Excel format |
| 1.9 | POST | `/common/dailyuserReport` | 🔓 | Generate daily user activity report |
| 1.10 | GET | `/common/view_document/:reqId` | 🔓 | View uploaded document for a quote |
| 1.11 | POST | `/common/get_tap_id` | 🔓 | Get TAP ID for a connection from Oracle |
| 1.12 | GET | `/common/test` | 🧪 | Test/debug endpoint |

### Key request fields (common patterns)

| Field | Used in | Purpose |
|-------|---------|---------|
| `reqId` | 1.5, 1.10 | Quote reference ID |
| `ebsAccountNo` | 1.1–1.3 | Customer EBS account |
| `linkId` | 1.3 | Oracle link identifier |

---

## Module 2 — New P2P Connection

**Mount:** `/new_p2p_connection` 🔒  
**Route file:** `route/nseNewConnection.js`  
**Controller:** `controller/nseNewConnection.js`  
**Model:** `NewQuote` (`newquote` collection)

**Step 1 of new order flow** — user selects data centers and connection points.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 2.1 | POST | `/new_p2p_connection/post_new_connection` | 🔒 | Create or update a new P2P quote with Point A/B locations, DC details. Assigns `reqId` |
| 2.2 | POST | `/new_p2p_connection/delete_new_connection` | 🔒 | Delete/discard a draft new connection quote |
| 2.3 | POST | `/new_p2p_connection/get_all_dc_details` | 🔒 | List all available data centers with connectivity info |
| 2.4 | POST | `/new_p2p_connection/get_all_dc_states` | 🔒 | List states that have data centers |
| 2.5 | POST | `/new_p2p_connection/get_all_dc_cities` | 🔒 | List cities for a selected state |
| 2.6 | POST | `/new_p2p_connection/get_dc_details_by_location` | 🔒 | Get DC details filtered by state/city/location |
| 2.7 | POST | `/new_p2p_connection/get_distance` | 🔒 | Calculate distance between two connection points (for pricing/feasibility) |

### Key request fields

| Field | API | Purpose |
|-------|-----|---------|
| `reqId` | 2.1, 2.2 | Quote ID (generated on first save if new) |
| `newConnectionA`, `newConnectionB` | 2.1 | Point A and Point B location objects |
| `state`, `city` | 2.5, 2.6 | Location filters |

---

## Module 3 — New Bandwidth & VAS

**Mount:** `/new_bandwidth` 🔒  
**Route file:** `route/newBandwidth.js`  
**Controller:** `controller/newBandwidth.js`  
**Model:** `NewQuote`

**Step 2 of new order flow** — bandwidth, dual link, VAS (Managed NOC, routers), pricing.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 3.1 | GET | `/new_bandwidth/get_connectionType` | 🔒 | Get available connection types (Sify Fiber, Other ISP, etc.) |
| 3.2 | POST | `/new_bandwidth/get_bandwidth_list` | 🔒 | Get bandwidth options for selected connection type and location |
| 3.3 | POST | `/new_bandwidth/get_link_speed_list` | 🔒 | Get link speed options for dual/single link configuration |
| 3.4 | POST | `/new_bandwidth/post_bandwidth_details` | 🔒 | Save bandwidth selection, link count, contract period to quote |
| 3.5 | POST | `/new_bandwidth/get_vas_pricing` | 🔒 | Calculate VAS pricing (Managed NOC, router options) |
| 3.6 | POST | `/new_bandwidth/get_total_price` | 🔒 | Calculate total OTC + ARC price for current quote configuration |
| 3.7 | POST | `/new_bandwidth/post_router_count` | 🔒 | Save router count and router type selection |
| 3.8 | POST | `/new_bandwidth/get_total_priceeee` | 🧪 | Alternate price calculation endpoint (debug variant) |

### Pricing output

Saves to quote document fields:
- `bandwidthPriceValue` — OTC/ARC per point and link
- `vas_link[]` — VAS items with `getVas[]` array
- `totalPrice`, `totalOtc`, `totalArc`

---

## Module 4 — New Billing & ERP Order

**Mount:** `/new_billing` 🔓 (auth on selected routes)  
**Route file:** `route/newBilling.js`  
**Controller:** `controller/newBilling.js`  
**Model:** `NewQuote`

**Step 3 of new order flow** — billing address, PO details, ERP order submission.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 4.1 | POST | `/new_billing/get_address_info` | 🔓 | Fetch customer billing/shipping address from ERP by account |
| 4.2 | POST | `/new_billing/get_address_list` | 🔓 | List all saved addresses for a customer account |
| 4.3 | POST | `/new_billing/post_billing_address` | 🔒 | Save billing and shipping address to quote |
| 4.4 | POST | `/new_billing/get_price_list` | 🔓 | Get itemized price breakdown for quote summary page |
| 4.5 | POST | `/new_billing/post_po_details` | 🔒 | Save PO reference number, date, and PO document upload |
| 4.6 | POST | `/new_billing/post_new_erp_order` | 🔓 | **Submit order to Oracle ERP** — builds JSON payload, POSTs to `POSTERP_URL`, updates booking status |
| 4.7 | POST | `/new_billing/post_new_erp_order_test` | 🧪 | Test variant of ERP order submission |
| 4.8 | GET | `/new_billing/getRoutertype` | 🔓 | Get available router types for display |
| 4.9 | GET | `/new_billing/getRouter_amctype` | 🔓 | Get router AMC type options |

### ERP order (4.6) — what it does

1. Loads `NewQuote` by `reqId`
2. Builds ERP JSON with items: POINT2POINT, routers, Managed NOC, installation
3. POSTs to Sify NCS interface (`POSTERP_URL`)
4. Updates quote with order status, `scqh_id`, ERP response
5. Cron later assigns booking number from Oracle

---

## Module 5 — New Documents (DocuSign)

**Mount:** `/new_docu_sign` 🔓  
**Route file:** `route/nseDocuSign.js`  
**Controller:** `controller/nseDocuSign.js`

**Step 4 of new order flow** — generate CAF/PO/SO PDFs, e-sign, GST upload.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 5.1 | POST | `/new_docu_sign/send_mail_to_sign` | 🔒 | Email share link for customer to sign CAF/PO documents |
| 5.2 | GET | `/new_docu_sign/get_so_document/:refId` | 🔓 | Generate and download Service Order (SO) PDF for quote |
| 5.3 | GET | `/new_docu_sign/get_po_document/:refId` | 🔓 | Generate and download Purchase Order (PO) PDF |
| 5.4 | GET | `/new_docu_sign/view_po_document/:reqId` | 🔓 | View/stream PO PDF in browser |
| 5.5 | GET | `/new_docu_sign/view_so_document/:refId` | 🔓 | View/stream SO PDF in browser |
| 5.6 | POST | `/new_docu_sign/get_gst_doc/:reqId` | 🔓 | Upload GST certificate (multipart file upload) |
| 5.7 | GET | `/new_docu_sign/view_gst_doc/:reqId` | 🔓 | View uploaded GST document |
| 5.8 | POST | `/new_docu_sign/submitTerms` | 🔓 | Record customer acceptance of terms and conditions |
| 5.9 | POST | `/new_docu_sign/download_pdf` | 🔓 | Download a generated PDF by document type |

### Document generation

Uses **Puppeteer** + **Handlebars** templates from `template/` folder:
- `CAF_DOC_single.hbs`, `Po_Docu_single.hbs` — new connection
- Output saved to `uploads/caf`, `uploads/po`

---

## Module 6 — New Common (Quote Management)

**Mount:** `/new_common` 🔓 (auth on list routes)  
**Route file:** `route/nseNewCommon.js`  
**Controller:** `controller/nseNewCommon.js`

**Step 5 of new order flow** — quote listing, status updates, share & sign link.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 6.1 | POST | `/new_common/get_quote` | 🔒 | Get single new quote details by `reqId` |
| 6.2 | POST | `/new_common/get_quote_list` | 🔒 | Paginated list of new quotes for logged-in user/company |
| 6.3 | POST | `/new_common/get_quote_list_all_orders` | 🔒 | All order types list (new + modify + AMC) for dashboard |
| 6.4 | POST | `/new_common/change_quote_status` | 🔓 | Update quote workflow status (e.g. DRAFT → SUBMITTED → SIGNED) |
| 6.5 | POST | `/new_common/change_quote_status1` | 🔓 | Alternate status update handler (extended fields) |
| 6.6 | GET | `/new_common/share_and_sign/:refId/:name/:mail` | 🔓 | Public share link — customer opens to review and sign documents |
| 6.7 | GET | `/new_common/update_order_details` | 🔓 | Update order tracking dates after ERP confirmation |

### Quote status flow (typical)

```
DRAFT → ORDER SHARED → ORDER SIGNED → ORDER PLACED → IMPLEMENTED
```

---

## Module 7 — Modify P2P Links

**Mount:** `/new_p2pLinks` 🔓 (auth on selected routes)  
**Route file:** `route/newP2PQuotes.js`  
**Controller:** `controller/newP2PQuotes.js`  
**Model:** `NewP2PQuote` (`newp2pquote` collection)

Handles all **modify** quote types: `modifyBandwidth`, `modifyAddress`, `modifyBoth`.

### 7A — Quote creation & inventory lookup

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 7.1 | POST | `/new_p2pLinks/post_modifyBandwidth_details` | 🔒 | Create/update **modify bandwidth** quote with pair details and new bandwidth |
| 7.2 | POST | `/new_p2pLinks/post_modifyAddress_details` | 🔒 | Create/update **modify address** quote |
| 7.3 | POST | `/new_p2pLinks/postModifyAddress` | 🔒 | Save modified address details for selected point(s) |
| 7.4 | POST | `/new_p2pLinks/addressPricing` | 🔒 | Calculate pricing for address modification (single point) |
| 7.5 | POST | `/new_p2pLinks/addressPricingBoth` | 🔒 | Calculate pricing for address modification (both points) |
| 7.6 | POST | `/new_p2pLinks/get_quote` | 🔓 | Get modify quote by `reqId` |
| 7.7 | DELETE | `/new_p2pLinks/deleteModifyQuote/:refId` | 🔒 | Delete a draft modify quote |
| 7.8 | POST | `/new_p2pLinks/p2pLinks_inventory` | 🔓 | Fetch Oracle inventory for active links (by account) |
| 7.9 | POST | `/new_p2pLinks/p2pLinks_inventoryRoute` | 🔓 | Inventory lookup via route-specific Oracle query |
| 7.10 | POST | `/new_p2pLinks/p2pLinks_inventoryRoute1` | 🔓 | Alternate inventory route query |
| 7.11 | POST | `/new_p2pLinks/p2pLinks_inventory_quiryfind` | 🔓 | Search inventory by query parameters |
| 7.12 | POST | `/new_p2pLinks/p2pLinks_inventory_quiryfind1` | 🔓 | Inventory search variant 1 |
| 7.13 | POST | `/new_p2pLinks/p2pLinks_inventory_quiryfind2` | 🔓 | Inventory search variant 2 |
| 7.14 | POST | `/new_p2pLinks/p2pLinks_currentDetails` | 🔓 | Get current link details (ARC, address, bandwidth) from Oracle |
| 7.15 | POST | `/new_p2pLinks/p2pLinks_currentDetailsData` | 🔓 | Current details with extended metadata |
| 7.16 | POST | `/new_p2pLinks/p2pLinks_currentDetails_quiryfind` | 🔓 | Search current details by query |
| 7.17 | POST | `/new_p2pLinks/p2pLinks_currentDetails_quiryfind1` | 🔓 | Current details search variant |
| 7.18 | GET | `/new_p2pLinks/p2pLinks_currentDetails_forbulk` | 🔓 | Current details formatted for bulk operations |
| 7.19 | POST | `/new_p2pLinks/p2pLinks_425orgAddress` | 🔓 | Fetch organization address from Oracle (425 org lookup) |

### 7B — Billing & PO

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 7.20 | POST | `/new_p2pLinks/get_billingAddress` | 🔓 | Get billing address for modify quote |
| 7.21 | POST | `/new_p2pLinks/get_BillingAddress_list` | 🔓 | List billing addresses for customer |
| 7.22 | POST | `/new_p2pLinks/post_PricingPODetails` | 🔒 | Save pricing summary and PO details for modify quote |

### 7C — Documents

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 7.23 | POST | `/new_p2pLinks/upload_Document/:refId` | 🔓 | Upload supporting document to modify quote |
| 7.24 | POST | `/new_p2pLinks/deleteDocument` | 🔒 | Delete an uploaded document |
| 7.25 | GET | `/new_p2pLinks/get_Document/:documentName` | 🔓 | Download/view uploaded document |
| 7.26 | GET | `/new_p2pLinks/get_po_doc/:refId` | 🔓 | Generate modify PO PDF |
| 7.27 | GET | `/new_p2pLinks/get_sign_doc/:refId` | 🔓 | Generate modify CAF/sign PDF |
| 7.28 | POST | `/new_p2pLinks/get_gst_doc/:refId` | 🔓 | Upload GST document (multipart) |
| 7.29 | GET | `/new_p2pLinks/view_gst_doc/:refId` | 🔓 | View GST document |
| 7.30 | GET | `/new_p2pLinks/remove_gst_doc/:refId` | 🔓 | Remove uploaded GST document |

### 7D — Share, sign & status

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 7.31 | GET | `/new_p2pLinks/modifyShare_and_sign/:reqId/:name/:mail` | 🔓 | Public share link for modify order signing |
| 7.32 | POST | `/new_p2pLinks/send_mail_to_sign` | 🔒 | Email share link to customer |
| 7.33 | POST | `/new_p2pLinks/change_quote_status` | 🔓 | Update modify quote workflow status |
| 7.34 | POST | `/new_p2pLinks/change_quote_status1` | 🔓 | Extended status update |

### 7E — ERP order submission

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 7.35 | POST | `/new_p2pLinks/post_new_erp_order` | 🔓 | Submit **modify bandwidth** order to ERP |
| 7.36 | POST | `/new_p2pLinks/post_new_erp_ordersAddress` | 🔓 | Submit **modify address** order to ERP |
| 7.37 | POST | `/new_p2pLinks/post_new_erp_ordersAddressBoth` | 🔓 | Submit **modify both** (address + bandwidth) to ERP |
| 7.38 | POST | `/new_p2pLinks/post_new_erp_orders_testing` | 🧪 | Test ERP submission |
| 7.39 | POST | `/new_p2pLinks/post_new_erp_ordersAddress_test` | 🧪 | Test modify address ERP submission |
| 7.40 | POST | `/new_p2pLinks/post_new_erp_ordersAddressBoth_test` | 🧪 | Test modify both ERP submission |
| 7.41 | POST | `/new_p2pLinks/blob` | 🔓 | Upload signed PDF to Oracle BLOB storage |

### 7F — Validation & error logging

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 7.42 | POST | `/new_p2pLinks/orm_view_validation` | 🔓 | Validate link IDs against Oracle ORM active link view |
| 7.43 | POST | `/new_p2pLinks/orm_view_validationTest` | 🧪 | Test ORM validation |
| 7.44 | POST | `/new_p2pLinks/error_log` | 🔓 | Log frontend/API errors to `nseErrLog` collection |

---

## Module 8 — POP Address Shift

**Mount:** `/pop` 🔓 (auth on selected routes)  
**Route file:** `route/popAddress.js`  
**Controller:** `controller/popAddress.js`  
**Model:** `NewP2PQuote` (`quoteType: "popAddress"`)

Shift POP (Point of Presence) address for existing links.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 8.1 | POST | `/pop/postpopAddress` | 🔒 | Create/update POP address shift quote with selected link and new POP |
| 8.2 | POST | `/pop/getPricing` | 🔓 | Calculate POP shift pricing (differential ARC/OTC) |
| 8.3 | POST | `/pop/get_quote` | 🔓 | Get POP quote by `reqId` |
| 8.4 | DELETE | `/pop/delete_quote/:refId` | 🔒 | Delete draft POP quote |
| 8.5 | POST | `/pop/postPOdetails` | 🔒 | Save PO reference and document for POP quote |
| 8.6 | POST | `/pop/postUpdate` | 🔓 | Update POP quote fields (page tracker, status) |
| 8.7 | POST | `/pop/existing_arcUpdate` | 🔓 | Refresh existing ARC values from Oracle before pricing |
| 8.8 | POST | `/pop/upload_Document/:refId` | 🔓 | Upload supporting document |
| 8.9 | POST | `/pop/deleteDocument` | 🔓 | Delete uploaded document |
| 8.10 | GET | `/pop/get_Document/:documentName` | 🔓 | View/download document |
| 8.11 | POST | `/pop/editGst` | 🔒 | Update GST details on quote |
| 8.12 | POST | `/pop/get_email_doc/:refId` | 🔓 | Upload email approval document (multipart) |
| 8.13 | GET | `/pop/view_email_doc/:refId` | 🔓 | View email approval document |
| 8.14 | GET | `/pop/remove_email_doc/:refId` | 🔓 | Remove email approval document |
| 8.15 | GET | `/pop/get_po_doc/:refId` | 🔓 | Generate POP PO PDF |
| 8.16 | GET | `/pop/get_sign_doc/:refId` | 🔓 | Generate POP CAF/sign PDF |
| 8.17 | POST | `/pop/send_mail_to_sign` | 🔒 | Email share link for POP signing |
| 8.18 | GET | `/pop/popShare_and_sign/:reqId/:name/:mail` | 🔓 | Public share link for POP order signing |
| 8.19 | POST | `/pop/change_quote_status` | 🔓 | Update POP quote status |
| 8.20 | POST | `/pop/change_quote_status1` | 🔓 | Extended POP status update |
| 8.21 | POST | `/pop/post_new_erp_orderpop` | 🔓 | Submit POP shift order to Oracle ERP |
| 8.22 | POST | `/pop/post_new_erp_orderpop_test` | 🧪 | Test POP ERP submission |
| 8.23 | POST | `/pop/blob_sent` | 🔓 | Upload signed POP PDF to Oracle BLOB |

---

## Module 9 — Add Router / Merge-Demerge

**Mount:** `/router` 🔓 (auth on selected routes)  
**Route file:** `route/addRouter.js`  
**Controller:** `controller/addRouter.js`  
**Model:** `NewP2PQuote` (`quoteType: "addRouter"` or `"mergeDemerge"`)

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 9.1 | POST | `/router/postModemcharges` | 🔓 | Get default modem/router/install/merge charge amounts from `modemcharges` collection |
| 9.2 | POST | `/router/newRouter_details` | 🔒 | Create/update **add router** quote with link pair and router selection |
| 9.3 | POST | `/router/mergeDemerge_details` | 🔒 | Create/update **merge/demerge** connection quote |
| 9.4 | POST | `/router/onetime_service_connection` | 🔒 | Save one-time service connection details for merge/demerge |
| 9.5 | POST | `/router/shipping_address` | 🔒 | Save shipping address for router delivery |
| 9.6 | POST | `/router/postPOdetails` | 🔒 | Save PO details for router/merge quote |
| 9.7 | GET | `/router/get_po_doc/:refId` | 🔓 | Generate router/merge PO PDF |
| 9.8 | GET | `/router/get_sign_doc/:refId` | 🔓 | Generate router/merge CAF/sign PDF |
| 9.9 | POST | `/router/post_new_erp_orderRouter` | 🔓 | Submit add router / merge order to Oracle ERP |
| 9.10 | POST | `/router/post_new_erp_orderRouter_test` | 🧪 | Test router ERP submission |

---

## Module 10 — Router AMC

**Mount:** `/router_amc` 🔓  
**Route file:** `route/routerAmc.js`  
**Controller:** `controller/routerAmc.js`  
**Model:** `RouterAmc_quote` (`routeramc_quote` collection)

Annual Maintenance Contract renewal for existing router links.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 10.1 | POST | `/router_amc/get_mnglink_data` | 🔓 | Fetch managed link data from Oracle for AMC eligibility |
| 10.2 | POST | `/router_amc/create_routerAmc` | 🔓 | Create new Router AMC quote with pair details and proposed ARC |
| 10.3 | POST | `/router_amc/get_quote` | 🔓 | Get Router AMC quote by `reqId` |
| 10.4 | DELETE | `/router_amc/deleteQuote/:refId` | 🔓 | Delete draft AMC quote |
| 10.5 | POST | `/router_amc/postPOdetails` | 🔓 | Save PO details for AMC quote |
| 10.6 | POST | `/router_amc/place_order` | 🔓 | Place single AMC order (pre-ERP validation) |
| 10.7 | POST | `/router_amc/bulk_order_place` | 🔓 | Place multiple AMC orders in bulk |
| 10.8 | POST | `/router_amc/upload_documents` | 🔓 | Upload supporting document (multipart) |
| 10.9 | GET | `/router_amc/view_documents/:refId/:type` | 🔓 | View uploaded document by type |
| 10.10 | POST | `/router_amc/delete_documents/:refId/:type` | 🔓 | Delete uploaded document |
| 10.11 | POST | `/router_amc/editGst` | 🔓 | Update GST details |
| 10.12 | GET | `/router_amc/get_sign_doc/:refId` | 🔓 | Generate AMC CAF/sign PDF |
| 10.13 | GET | `/router_amc/get_propsal_doc/:refId` | 🔓 | Generate AMC proposal PDF |
| 10.14 | POST | `/router_amc/send_mail_to_sign` | 🔓 | Email share link for AMC signing |
| 10.15 | GET | `/router_amc/routerAmc_Share_and_sign/:reqId/:name/:mail` | 🔓 | Public share link for AMC signing |
| 10.16 | POST | `/router_amc/change_quote_status` | 🔓 | Update AMC quote workflow status |
| 10.17 | POST | `/router_amc/post_new_erp_routerAmc` | 🔓 | Submit Router AMC order to Oracle ERP |
| 10.18 | POST | `/router_amc/post_new_erp_routerAmc_test` | 🧪 | Test AMC ERP submission |
| 10.19 | GET | `/router_amc/postBulk_routeramc` | 🔓 | Bulk create AMC quotes from Excel/upload |

---

## Module 11 — Bulk & Admin (P2P Quotes)

**Mount:** `/p2pQuotes` 🔓 (auth on selected routes)  
**Route file:** `route/p2pQuotes.js`  
**Controller:** `controller/p2pQuotes.js`, `controller/newP2PQuotes.js`

Administrative, bulk, and diagnostic APIs — not part of standard user flow.

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 11.1 | GET | `/p2pQuotes/xlDatato_quote` | 🔓 | Import quotes from Excel data |
| 11.2 | GET | `/p2pQuotes/insertErpAddress` | 🔒 | Bulk insert ERP addresses for quotes |
| 11.3 | GET | `/p2pQuotes/postBulk_popAddress` | 🔒 | Bulk create POP address shift quotes |
| 11.4 | GET | `/p2pQuotes/postBulk_linkId_validation` | 🔓 | Validate link IDs in bulk before processing |
| 11.5 | POST | `/p2pQuotes/postBulk_update` | 🔒 | Bulk update quote fields |
| 11.6 | POST | `/p2pQuotes/deActivate` | 🔒 | Deactivate quotes (soft delete) |
| 11.7 | POST | `/p2pQuotes/share_orders` | 🔒 | Bulk share orders for signing |
| 11.8 | POST | `/p2pQuotes/share_orders_reqids` | 🔒 | Share specific reqIds for signing |
| 11.9 | POST | `/p2pQuotes/readOnly` | 🔓 | Set quote to read-only mode |
| 11.10 | GET | `/p2pQuotes/ormfaild_check` | 🔓 | Check ORM validation failures for a link |
| 11.11 | GET | `/p2pQuotes/ormfaild_check_all` | 🔓 | Check all ORM validation failures |
| 11.12 | POST | `/p2pQuotes/orm_view_validation_check` | 🔓 | Run ORM view validation check (uses newP2PQuotes controller) |
| 11.13 | POST | `/p2pQuotes/getError_logs` | 🔓 | Retrieve API error logs from `nseErrLog` |
| 11.14 | POST | `/p2pQuotes/post_new_erp_ordersAddress_test` | 🧪 | Test bulk address ERP submission |

---

## Module 12 — Legacy Migrate Connection

**Mount:** `/new_connection` 🔒  
**Route file:** `route/newConnection.js`  
**Controller:** `controller/newConnection.js`  
**Model:** `Quote` (`quote` collection)

> ⚠️ Legacy flow for **migrate** orders. New development uses Module 2 (`/new_p2p_connection`).

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 12.1 | POST | `/new_connection/post_new_connection` | 🔒 | Create legacy migrate connection quote |
| 12.2 | POST | `/new_connection/delete_new_connection` | 🔒 | Delete legacy connection quote |
| 12.3 | POST | `/new_connection/get_bandwidth_details` | 🔒 | Get bandwidth options (legacy) |
| 12.4 | POST | `/new_connection/get_technical_details` | 🔒 | Get technical details form data |
| 12.5 | POST | `/new_connection/post_bandwidth_details` | 🔒 | Save bandwidth (legacy) |
| 12.6 | POST | `/new_connection/post_technical_details` | 🔒 | Save technical details |
| 12.7 | POST | `/new_connection/post_billing_address` | 🔒 | Save billing address (legacy) |
| 12.8 | POST | `/new_connection/post_document` | 🔒 | Upload CAF/PO PDFs (multipart, up to 2 files) |
| 12.9 | GET | `/new_connection/erp` | 🔒 | Legacy ERP submission trigger |
| 12.10 | POST | `/new_connection/order_submitted_details` | 🔒 | Get order submission confirmation details |

---

## Module 13 — Legacy DocuSign

**Mount:** `/docu_sign` 🔓  
**Route file:** `route/docuSign.js`  
**Controller:** `controller/docuSign.js`

> ⚠️ Legacy document flow. New development uses Module 5 (`/new_docu_sign`).

| # | Method | Path | Auth | Description |
|---|--------|------|------|-------------|
| 13.1 | POST | `/docu_sign/get_po_doc/:reqId` | 🔓 | Upload PO document (multipart) |
| 13.2 | POST | `/docu_sign/get_caf_doc/:reqId` | 🔓 | Upload CAF document (multipart) |
| 13.3 | GET | `/docu_sign/view_po_doc/:reqId` | 🔓 | View PO document |
| 13.4 | GET | `/docu_sign/view_caf_doc/:reqId` | 🔓 | View CAF document |
| 13.5 | POST | `/docu_sign/get_gst_doc/:reqId` | 🔓 | Upload GST document |
| 13.6 | GET | `/docu_sign/view_gst_doc/:reqId` | 🔓 | View GST document |
| 13.7 | GET | `/docu_sign/remove_caf_doc/:refId` | 🔓 | Remove CAF document |
| 13.8 | GET | `/docu_sign/remove_po_doc/:refId` | 🔓 | Remove PO document |
| 13.9 | GET | `/docu_sign/remove_gst_doc/:refId` | 🔓 | Remove GST document |
| 13.10 | POST | `/docu_sign/get_po_docNew/:refId` | 🔓 | Upload PO document (new format) |
| 13.11 | POST | `/docu_sign/get_caf_docNew/:refId` | 🔓 | Upload CAF document (new format) |
| 13.12 | POST | `/docu_sign/get_gst_docNew/:refId` | 🔓 | Upload GST document (new format) |
| 13.13 | POST | `/docu_sign/uplod_noGst_doc` | 🔓 | Upload no-GST declaration document |
| 13.14 | GET | `/docu_sign/view_noGst_doc/:gstDoc` | 🔓 | View no-GST declaration |
| 13.15 | GET | `/docu_sign/remove_noGst_doc/:gstDoc` | 🔓 | Remove no-GST declaration |
| 13.16 | POST | `/docu_sign/get_noGst_docfile` | 🔓 | Get no-GST document file |
| 13.17 | GET | `/docu_sign/migrate_gst_docs` | 🔓 | Migration utility for GST docs |

---

## Module 14 — Opportunity / OSC (Oracle CRM)

**Controller:** `controller/opportunity.js`  
**Status:** ⚠️ **Not mounted in `index.js`** — no `route/opportunity.js` exists yet  
**Reference:** `controller/cp-ref.js` (channel partner original)

Oracle OSC (Sales Cloud) opportunity lifecycle — syncs quote pricing to CRM.

### Recommended call order

```
14.1 createOpportunity
  ↓
14.2 updateOpportunityPrice  (whenever pricing changes)
  ↓
14.3 OscInProgress
  ↓
14.4 opportunityOscProposal
  ↓
14.5 opportunityOscPoInHand
```

Cancel at any allowed stage:
```
14.7 getCancellationTypes  →  14.8 opportunityCancel
```

| # | Proposed Method | Proposed Path | Description |
|---|----------------|---------------|-------------|
| 14.1 | POST | `/opportunity/createOpportunity` | Create Oracle opportunity with ChildRevenue pricing lines. Saves to Mongo `opportunity` collection |
| 14.2 | POST | `/opportunity/updateOpportunityPrice` | Diff-sync ChildRevenue lines in Oracle when quote pricing changes |
| 14.3 | POST | `/opportunity/OscInProgress` | Create OSC sales order (Status: **In Progress**) |
| 14.4 | POST | `/opportunity/oscStatusUpdate` | PATCH OSC sales order status (**Proposal Generated** or **Order To ERP**) |
| 14.5 | POST | `/opportunity/opportunityOscProposal` | Set proposal submission date + sales stage + OSC Proposal Generated |
| 14.6 | POST | `/opportunity/opportunityOscPoInHand` | Record PO details + move to PO In Hand + OSC Order To ERP |
| 14.7 | GET | `/opportunity/getCancellationTypes` | List valid cancel status codes and reasons |
| 14.8 | POST | `/opportunity/opportunityCancel` | Cancel opportunity (Qualified Lead / Proposal Generated only) |

### 14.1 — createOpportunity

**Body:**
```json
{ "reqId": 19971, "product": "New", "ebsAccountNo": "..." }
```

**Product values:** `"New"` | `"Modify"` | `"Migrate"` | `"Router AMC"`

**Steps:** Load quote → EBS customer lookup → Oracle AccountTeam → build ChildRevenue → POST opportunity → save Mongo

---

### 14.2 — updateOpportunityPrice

**Body:**
```json
{ "reqId": 19971, "product": "Modify" }
```

**Steps:** Load saved payload → GET Oracle ChildRevenue → rebuild payload → POST new lines → DELETE removed lines → save Mongo

---

### 14.3 — OscInProgress

**Body:**
```json
{ "reqId": 19971 }
```

Creates OSC sales order if `opportunityOscStatus` not yet set. Stores `OrderHeaderId`.

---

### 14.4 — oscStatusUpdate

**Body:**
```json
{ "reqId": 19971, "poInHand": false }
```

| `poInHand` | OSC Status |
|------------|------------|
| `false` | Proposal Generated |
| `true` | Order To ERP |

---

### 14.5 — opportunityOscProposal

**Body:**
```json
{ "reqId": 19971, "date": "2026-06-24" }
```

Patches Oracle with `XXSF_ProposalSubmissionDate_c` + sales stage `02 - Proposal Generated`. Chains OscInProgress + oscStatusUpdate.

---

### 14.6 — opportunityOscPoInHand

**Body:**
```json
{
  "reqId": 19971,
  "poNumber": "PO-12345",
  "poDate": "2026-06-24",
  "poValue": 500000,
  "fileName": "po.pdf",
  "poDocumentUrl": "https://..."
}
```

Updates OSC to Order To ERP, patches PO fields, optionally uploads PO PDF attachment.

---

### 14.7 — getCancellationTypes

**Body:** none

Returns all documents from `cancellation_status_types` collection.

---

### 14.8 — opportunityCancel

**Body:**
```json
{
  "reqId": 19971,
  "statusCode": "LOST",
  "primaryReason": "RELATIONSHIP",
  "competitorName": "Competitor X"
}
```

Allowed only when `opportunityStatus` is `Qualified Lead` or `Proposal Generated`.

---

## Quick Index — All Endpoints by Path

| Path prefix | Module | # APIs |
|-------------|--------|--------|
| `/index`, `/docs`, `/logs`, `/bookingNo*`, `/irDate*` | 0 — System | 13 |
| `/common/*` | 1 — Common | 12 |
| `/new_p2p_connection/*` | 2 — New Connection | 7 |
| `/new_bandwidth/*` | 3 — Bandwidth | 8 |
| `/new_billing/*` | 4 — Billing | 9 |
| `/new_docu_sign/*` | 5 — Documents | 9 |
| `/new_common/*` | 6 — Quote Mgmt | 7 |
| `/new_p2pLinks/*` | 7 — Modify | 44 |
| `/pop/*` | 8 — POP | 23 |
| `/router/*` | 9 — Router | 10 |
| `/router_amc/*` | 10 — AMC | 19 |
| `/p2pQuotes/*` | 11 — Bulk/Admin | 14 |
| `/new_connection/*` | 12 — Legacy | 10 |
| `/docu_sign/*` | 13 — Legacy Docs | 17 |
| `/opportunity/*` | 14 — OSC ⚠️ | 8 (not routed) |

**Total live endpoints: ~190+**

---

## Related Documentation

| File | Contents |
|------|----------|
| `PROJECT_DOCUMENTATION.md` | Architecture, databases, learning path |
| `PRODUCT_ANALYSIS.md` | Product lines and ERP item IDs |
| `ERP_JSON_PRODUCT_MAPPING.md` | ERP JSON field mapping |
| `api.yaml` | Swagger spec (Modules 1–13, no opportunity) |

---

*To wire Module 14: create `route/opportunity.js`, mount in `index.js`, add OSC env vars to `.env.dev`.*
