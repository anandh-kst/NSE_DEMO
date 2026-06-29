const moment = require("moment");
const axios = require("axios");
const oracledb = require("oracledb");
const { default: mongoose } = require("mongoose");
const { ObjectId } = require("mongodb");
const {
    oppLogInfo,
    oppLogError,
    summarizeChildRevenue,
    oppContext,
} = require("../services/opportunityAuditLog");

function getProductModelMap() {
    return {
        "New": NewQuote,
        "Modify": NewP2PQuote,
        "Migrate": Quote,
        "Router AMC": RouterAmc,
    };
}

const username = process.env.OPP_USERNAME;
const password = process.env.OPP_PASSWORD;
const token = Buffer.from(`${username}:${password}`).toString("base64");
const oppConfig = {
    headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
    },
};

// NSE oscproductdetails (onesify_nse) maps ERP orderedItem → Oracle ProdGroupId (productNo)
const ROUTER_AMC_ORDERED_ITEM = "AMCXX-RC-ROU";
const P2P_MODIFY_ORDERED_ITEM = "POINT2POINT";

const NSE_VAS_ORDERED_ITEM = {
    "Managed Services": "MANAGED NOC",
    "Router (CISCO 8200 with 3 years warranty)": "BBROUT000305",
    "Router (CISCO C8300 with 3 years warranty)": "BBSWIT000260",
    "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)": "CPROUT000824",
    "Member last mile Link Commissioning and router installation": "SAMSS-OT-INS",
};

function getNseOscProductDetails() {
    return db.collection("oscproductdetails");
}

function resolveNewP2pOrderedItem(quote) {
    const details = quote.bandwidthDetails || [];
    if (!details.length) return P2P_MODIFY_ORDERED_ITEM;
    const isFiber = (connectionType) =>
        String(connectionType || "").replace(/_/g, " ").toUpperCase().includes("FIBER");
    const allFiber = details.every((d) => isFiber(d.connectionType));
    return allFiber ? P2P_MODIFY_ORDERED_ITEM : "Other ISP";
}

async function addOscChildRevenueLine(lines, osc, orderedItem, otc, arc, period, auditMeta = {}) {
    if (!otc && !arc) {
        oppLogInfo("CHILD_REVENUE_SKIP_ZERO_PRICE", { orderedItem, otc, arc, ...auditMeta });
        return;
    }
    const doc = await osc.findOne({ orderedItem });
    if (!doc?.productNo) {
        oppLogInfo("CHILD_REVENUE_SKIP_NO_PRODUCT", {
            orderedItem,
            otc,
            arc,
            docFound: Boolean(doc),
            productNo: doc?.productNo ?? null,
            ...auditMeta,
        });
        return;
    }

    const key = String(doc.productNo);
    const unitPrice = otc + arc;
    const tcv = otc + arc * period;

    oppLogInfo("CHILD_REVENUE_LINE_ADDED", {
        orderedItem,
        productNo: doc.productNo,
        otc,
        arc,
        period,
        unitPrice,
        tcv,
        merged: lines.has(key),
        ...auditMeta,
    });

    if (lines.has(key)) {
        lines.get(key).UnitPrice += unitPrice;
        lines.get(key).TCV_c += tcv;
    } else {
        lines.set(key, {
            ProdGroupId: doc.productNo,
            UnitPrice: unitPrice,
            PricingModel_c: "Sify Price List",
            TCV_c: tcv,
            Quantity: 1,
        });
    }
}

async function buildNewChildRevenuePayload(newPrice) {
    let quote = newPrice;
    if (!quote) {
        oppLogInfo("CHILD_REVENUE_NEW_ABORT", { reason: "quote is null" });
        return [];
    }
    if (typeof quote === "string" || quote?.$oid) {
        quote = await NewQuote.findById(quote.$oid || quote).lean();
    }
    if (!quote?.bandwidthPriceValue) {
        oppLogInfo("CHILD_REVENUE_NEW_ABORT", {
            reqId: quote?.reqId,
            reason: "bandwidthPriceValue missing",
        });
        return [];
    }

    const auditMeta = { reqId: quote.reqId, builder: "buildNewChildRevenuePayload" };
    const bp = quote.bandwidthPriceValue;
    const period = quote.contractPeriod || quote.technicalDetails?.contractPeriod || 1;
    const osc = getNseOscProductDetails();
    const lines = new Map();
    const num = (v) => parseFloat(v) || 0;

    const linkKeys = [
        ["otcPointALink1", "otcPointBLink1", "arcPointALink1", "arcPointBLink1"],
        ["otcPointALink2", "otcPointBLink2", "arcPointALink2", "arcPointBLink2"],
    ];
    const linkCount =
        quote.noOfLinks === "dual" || bp.otcPointALink2 != null || bp.arcPointALink2 != null ? 2 : 1;

    let p2pOtc = 0;
    let p2pArc = 0;
    const linkBreakdown = [];
    for (let i = 0; i < linkCount; i++) {
        const [otcA, otcB, arcA, arcB] = linkKeys[i];
        const linkOtc = num(bp[otcA]) + num(bp[otcB]);
        const linkArc = num(bp[arcA]) + num(bp[arcB]);
        p2pOtc += linkOtc;
        p2pArc += linkArc;
        linkBreakdown.push({
            link: i + 1,
            otcA: bp[otcA],
            otcB: bp[otcB],
            arcA: bp[arcA],
            arcB: bp[arcB],
            linkOtc,
            linkArc,
        });
    }

    const p2pOrderedItem = resolveNewP2pOrderedItem(quote);
    const oscDbName = process.env.MONGODB_DBNAME;
    const oscDocCount = await osc.countDocuments();
    const p2pProductDoc = await osc.findOne({ orderedItem: p2pOrderedItem });

    oppLogInfo("CHILD_REVENUE_NEW_START", {
        ...auditMeta,
        noOfLinks: quote.noOfLinks,
        linkCount,
        period,
        connectionTypes: (quote.bandwidthDetails || []).map((d) => d.connectionType),
        p2pOrderedItem,
        p2pOtc,
        p2pArc,
        linkBreakdown,
        vasLinkCount: (quote.vas_link || []).length,
        vasLink1Count: (quote.vas_link1 || []).length,
        vasLink2Count: (quote.vas_link2 || []).length,
        oscCollection: "oscproductdetails",
        oscDbName,
        oscDocCount,
        p2pProductFound: Boolean(p2pProductDoc),
        p2pProductNo: p2pProductDoc?.productNo ?? null,
    });

    await addOscChildRevenueLine(lines, osc, p2pOrderedItem, p2pOtc, p2pArc, period, {
        ...auditMeta,
        lineType: "P2P",
    });

    let vasIndex = 0;
    for (const link of quote.vas_link || []) {
        vasIndex += 1;
        for (const vas of link?.getVas || []) {
            const orderedItem = NSE_VAS_ORDERED_ITEM[vas.desc];
            if (!orderedItem) {
                oppLogInfo("CHILD_REVENUE_VAS_UNMAPPED", {
                    ...auditMeta,
                    vasIndex,
                    desc: vas.desc,
                    otc: vas.otc,
                    arc: vas.arc,
                });
                continue;
            }
            oppLogInfo("CHILD_REVENUE_VAS_PROCESS", {
                ...auditMeta,
                vasIndex,
                desc: vas.desc,
                orderedItem,
                otc: num(vas.otc),
                arc: num(vas.arc),
            });
            await addOscChildRevenueLine(lines, osc, orderedItem, num(vas.otc), num(vas.arc), period, {
                ...auditMeta,
                lineType: "VAS",
                vasDesc: vas.desc,
                vasIndex,
            });
        }
    }

    const result = [...lines.values()];
    oppLogInfo("CHILD_REVENUE_NEW_DONE", {
        ...auditMeta,
        childRevenue: summarizeChildRevenue(result),
        lines: result,
    });

    return result;
}

async function buildModifyChildRevenuePayload(modifyPrice) {
    // Step 1 — load quote from _id or use document passed in
    let quote = modifyPrice;
    if (!quote) return [];
    if (typeof quote === "string" || quote?.$oid) {
        quote = await NewP2PQuote.findById(quote.$oid || quote).lean();
    }
    if (!quote?.pairDetails?.length) return [];

    // Step 2 — shared helpers
    const period = quote.contractPeriod || 1;
    const osc = getNseOscProductDetails();
    const lines = new Map();
    const num = (v) => parseFloat(v) || 0;

    // new price minus old price; negative result becomes 0
    const diff = (newVal, oldVal) => Math.max(num(newVal) - num(oldVal), 0);

    // Step 3 — process each link pair
    for (const pair of quote.pairDetails) {
        const current = pair.currentDetails || {};       // old / existing details
        const proposed = pair.proposedDetails || {};     // new proposed details
        const pricing = pair.pricingDetails || {};      // new calculated prices
        const pointA = pricing.pointA || {};
        const pointB = pricing.pointB || {};
        const routerType = proposed.router_type;

        // ── quoteType: addRouter ──────────────────────────────────────────────
        // New router on existing link. No P2P change. Old router price = 0.
        if (quote.quoteType === "addRouter") {
            const newRouterOtc = num(pricing.router);
            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType]) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diff(newRouterOtc, 0), 0, period);
            }
            if (newInstallOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diff(newInstallOtc, 0), 0, period);
            }
            continue;
        }

        // ── quoteType: mergeDemerge ───────────────────────────────────────────
        // Router per pair + one-time merge/demerge charge. No P2P change.
        if (quote.quoteType === "mergeDemerge") {
            const newRouterOtc = num(pricing.router);
            const newServiceOtc = num(pricing.mergeChanges) || num(pricing.demergeChanges);
            const newInstallOtc = num(pricing.install);

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType] && proposed.router !== false) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diff(newRouterOtc, 0), 0, period);
            }
            if (newServiceOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diff(newServiceOtc, 0), 0, period);
            }
            if (newInstallOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diff(newInstallOtc, 0), 0, period);
            }
            continue;
        }

        // ── quoteType: popAddress ───────────────────────────────────────────
        // Only the selected point (A or B) is changing address.
        // Old ARC: currentDetails.existingArc / existing_BArc
        // New ARC/OTC: pricingDetails.pointA / pointB
        if (quote.quoteType === "popAddress") {
            let p2pOtc = 0;
            let p2pArc = 0;

            if (current.pointA?.isSelected) {
                p2pOtc += diff(pointA.otc, 0);
                p2pArc += diff(pointA.arc, current.existingArc);
            }
            if (current.pointB?.isSelected) {
                p2pOtc += diff(pointB.otc, 0);
                p2pArc += diff(pointB.arc, current.existing_BArc);
            }

            await addOscChildRevenueLine(lines, osc, P2P_MODIFY_ORDERED_ITEM, p2pOtc, p2pArc, period);

            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);
            if (newInstallOtc > 0 && current.pointA?.isSelected) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diff(newInstallOtc, 0), 0, period);
            }
            continue;
        }

        // ── quoteType: modifyBandwidth ──────────────────────────────────────
        // Bandwidth upgrade on same address. Differential ARC on both points.
        if (quote.quoteType === "modifyBandwidth") {
            const p2pOtc = diff(pointA.otc, 0) + diff(pointB.otc, 0);
            const p2pArc =
                diff(pointA.arc, current.existingArc) +
                diff(pointB.arc, current.existing_BArc);

            await addOscChildRevenueLine(lines, osc, P2P_MODIFY_ORDERED_ITEM, p2pOtc, p2pArc, period);

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType]) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diff(num(pricing.router), 0), 0, period);
            }

            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);
            if (newInstallOtc > 0 && routerType) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diff(newInstallOtc, 0), 0, period);
            }
            continue;
        }

        // ── quoteType: modifyAddress ──────────────────────────────────────────
        // Address shift on both points. Differential ARC on both points.
        if (quote.quoteType === "modifyAddress") {
            const p2pOtc = diff(pointA.otc, 0) + diff(pointB.otc, 0);
            const p2pArc =
                diff(pointA.arc, current.existingArc) +
                diff(pointB.arc, current.existing_BArc);

            await addOscChildRevenueLine(lines, osc, P2P_MODIFY_ORDERED_ITEM, p2pOtc, p2pArc, period);

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType]) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diff(num(pricing.router), 0), 0, period);
            }

            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);
            if (newInstallOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diff(newInstallOtc, 0), 0, period);
            }
            continue;
        }

        // ── quoteType: modifyBoth ─────────────────────────────────────────────
        // Address shift + optional bandwidth change (pair.modifyBandwidth flag).
        // Both cases use differential ARC. Install always applies for address shift.
        if (quote.quoteType === "modifyBoth") {
            const p2pOtc = diff(pointA.otc, 0) + diff(pointB.otc, 0);
            const p2pArc =
                diff(pointA.arc, current.existingArc) +
                diff(pointB.arc, current.existing_BArc);

            await addOscChildRevenueLine(lines, osc, P2P_MODIFY_ORDERED_ITEM, p2pOtc, p2pArc, period);

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType]) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diff(num(pricing.router), 0), 0, period);
            }

            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);
            if (newInstallOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diff(newInstallOtc, 0), 0, period);
            }
            continue;
        }
    }

    // Step 4 — return all child revenue lines
    return [...lines.values()];
}

async function buildRouterAmcChildRevenuePayload(amcPrice) {
    let quote = amcPrice;
    if (!quote) return [];
    if (typeof quote === "string" || quote?.$oid) {
        quote = await RouterAmc.findById(quote.$oid || quote).lean();
    }
    if (!quote?.pairDetails?.length) return [];

    const period = quote.contractPeriod || 1;
    const osc = getNseOscProductDetails();
    const lines = new Map();
    const num = (v) => parseFloat(v) || 0;

    for (const pair of quote.pairDetails) {
        const arc = num(pair.proposedDetails?.arc);
        if (!arc) continue;
        await addOscChildRevenueLine(lines, osc, ROUTER_AMC_ORDERED_ITEM, 0, arc, period);
    }

    return [...lines.values()];
}

async function buildChildRevenueByProduct(product, quote) {
    if (product === "New") {
        return buildNewChildRevenuePayload(quote);
    }
    if (product === "Router AMC") {
        return buildRouterAmcChildRevenuePayload(quote);
    }
    return buildModifyChildRevenuePayload(quote);
}

async function patchSalesOrderWithRetry(url, payload, retries = 3, delay = 2000) {
    try {
        return await axios.patch(url, payload, oppConfig);
    } catch (error) {
        const errorMessage =
            error?.response?.data?.message ||
            error?.response?.data ||
            error.message;

        if (
            retries > 1 &&
            typeof errorMessage === "string" &&
            errorMessage.includes("Another user is updating")
        ) {
            await new Promise((resolve) => setTimeout(resolve, delay));
            return patchSalesOrderWithRetry(url, payload, retries - 1, delay);
        }
        throw error;
    }
}

async function createOscInProgressInternal(opportunityDB, cancelStatus = false) {
    if (Object.prototype.hasOwnProperty.call(opportunityDB, "opportunityOscStatus")) {
        return opportunityDB;
    }

    const { reqId, opportunityId, updateOpportunityPricePayload, createOpportunityPayload } = opportunityDB;
    const childRevenue = createOpportunityPayload?.ChildRevenue || [];
    const revenueLines = cancelStatus === true
        ? childRevenue
        : (updateOpportunityPricePayload?.length ? updateOpportunityPricePayload : childRevenue);

    if (!revenueLines.length) {
        throw new Error("No ChildRevenue lines found to create OSC status");
    }

    const orderDate = new Date(opportunityDB.createdDate);
    const validityDate = new Date(orderDate);
    validityDate.setDate(orderDate.getDate() + 30);
    const QuoteValidityDate_c = validityDate.toISOString().split("T")[0];

    const salesOrderLines = revenueLines.map((item, index) => ({
        OptyId: opportunityId,
        InventoryOrgId: item.ProdGroupId,
        ProdGroupId_c: item.ProdGroupId,
        Quantity: item.Quantity || 1,
        Amount: item.UnitPrice,
        ExternalOrderLineNumber: index + 1,
        DataCenterLocation_c: null,
        OEM_c: null,
        CurrencyCode: "INR",
        ProductType_c: "Sify Service",
        TCV_c: item.TCV_c,
        PricingModel_c: item.PricingModel_c || "Sify Price List",
        LineSource_c: "OSP",
        MarginPercentage_c: null,
        NoOfRacks_c: null,
        TotalPowerDensityInKW_c: null,
        RFSDate_c: null,
    }));

    const OrderTotal = revenueLines.reduce((sum, item) => sum + (item.UnitPrice || 0), 0);
    const QuoteTCV_c = revenueLines.reduce((sum, item) => sum + (item.TCV_c || 0), 0);
    const quoteName = opportunityDB.createOpportunityResponse?.Name || createOpportunityPayload?.Name;

    const oscPayload = {
        CurrencyCode: "INR",
        Name: quoteName,
        OptyId: opportunityId,
        OrderTotal,
        QuoteTCV_c,
        SoldCustomerPartyId: createOpportunityPayload?.TargetPartyId,
        XXSF_QuoteNumber_c: quoteName,
        VersionNumber: 1,
        SourceInternalSystem_c: "OSP",
        Status: "In Progress",
        QuoteValidityDate_c,
        SalesOrderLine: salesOrderLines,
    };

    const salesOrderUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/salesOrders`;
    oppLogInfo("OSC_IN_PROGRESS_ORACLE_POST", {
        reqId,
        opportunityId,
        opportunityNo: opportunityDB.opportunityNo,
        lineCount: revenueLines.length,
        orderTotal: OrderTotal,
        quoteTCV: QuoteTCV_c,
        childRevenue: summarizeChildRevenue(revenueLines),
    });
    const oscRes = await axios.post(salesOrderUrl, oscPayload, oppConfig);
    oppLogInfo("OSC_IN_PROGRESS_ORACLE_SUCCESS", {
        reqId,
        opportunityId,
        opportunityNo: opportunityDB.opportunityNo,
        OrderHeaderId: oscRes.data?.OrderHeaderId,
        oracleStatus: oscRes.status,
    });

    await networkDB.collection("opportunity").updateOne(
        { reqId: parseInt(reqId) },
        {
            $set: {
                opportunityOscStatus: "In Progress",
                createOscPayload: oscPayload,
                createOscResponse: oscRes.data,
                OrderHeaderId: oscRes.data.OrderHeaderId,
                updatedDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
            },
        }
    );

    return networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });
}

async function updateOscStatusInternal(opportunityDB, poInHand = false) {
    const { reqId, OrderHeaderId } = opportunityDB;
    if (!OrderHeaderId) {
        throw new Error("OrderHeaderId not found — run OscInProgress first");
    }

    const newStatus = poInHand ? "Order To ERP" : "Proposal Generated";
    const updateOscPayload = { Status: newStatus };
    const salesOrderUrl =
        `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/salesOrders/${OrderHeaderId}`;

    oppLogInfo("OSC_STATUS_PATCH_START", {
        reqId,
        OrderHeaderId,
        newStatus,
        poInHand,
        opportunityNo: opportunityDB.opportunityNo,
    });
    const oscRes = await patchSalesOrderWithRetry(salesOrderUrl, updateOscPayload);
    oppLogInfo("OSC_STATUS_PATCH_SUCCESS", {
        reqId,
        OrderHeaderId,
        newStatus,
        oracleStatus: oscRes.status,
    });

    await networkDB.collection("opportunity").updateOne(
        { reqId: parseInt(reqId) },
        {
            $set: {
                opportunityOscStatus: newStatus,
                updateOscPayload,
                updateOscResponse: oscRes.data,
                updatedDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
            },
        }
    );

    return oscRes.data;
}

async function postPoDocInternal(opportunityNo, fileName, poDocumentUrl) {
    oppLogInfo("PO_DOC_UPLOAD_START", { opportunityNo, fileName, poDocumentUrl });
    const response = await axios.get(poDocumentUrl, { responseType: "arraybuffer" });
    const payload = {
        FileName: fileName,
        UploadedFileContentType: "application/pdf",
        Title: "PO Document",
        FileContents: Buffer.from(response.data, "binary").toString("base64"),
    };
    const attachmentUrl =
        `${process.env.OPPORTUNITY_BASE_URL}/salesApi/resources/11.12.1.0/opportunities/${opportunityNo}/child/Attachment`;
    const uploadRes = await axios.post(attachmentUrl, payload, oppConfig);
    oppLogInfo("PO_DOC_UPLOAD_SUCCESS", {
        opportunityNo,
        fileName,
        oracleStatus: uploadRes.status,
    });
    return uploadRes;
}

exports.createOpportunity = async (req, res, next) => {
    const { reqId, product, ebsAccountNo } = req.body;
    oppLogInfo("CREATE_OPPORTUNITY_START", oppContext(req, { reqId, product, ebsAccountNo }));

    try {

        // STEP 1: Validate product and get quote model
        let quote;
        try {
            const Model = getProductModelMap()[product];
            if (!Model) {
                oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Invalid product type"), oppContext(req, { reqId, product }));
                return res.status(400).json({ error: "Invalid product type" });
            }
            quote = await Model.findOne({ reqId: reqId });
            if (!quote) {
                oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Quote not found"), oppContext(req, { reqId, product }));
                return res.status(404).json({ error: "Quote not found for reqId" });
            }
            oppLogInfo("CREATE_STEP_QUOTE_LOADED", { reqId, product, ebsAccountNo: quote.ebsAccountNo });
        } catch (error) {
            oppLogError("CREATE_STEP_QUOTE_ERROR", error, oppContext(req, { reqId, product }));
            return res.status(500).json({ error: "Failed to fetch quote" });
        }

        // STEP 2: Get Opportunity Data (Sales Method & Stage)
        let opportunityData;
        try {
            opportunityData = await networkDB.collection("opportunitydatas").findOne({
                salesStages: "01 - Qualified Lead",
                salesMethodName: product === "prospect" ? "Online Sales Process" : "Online Sales Process Expansion",
            });
            if (!opportunityData) {
                oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Sales Method and Stage data not found"), { reqId, product });
                return res.status(500).json({ error: "Sales Method and Stage data not found" });
            }
            oppLogInfo("CREATE_STEP_SALES_STAGE", {
                reqId,
                salesMethodId: opportunityData.salesMethodId,
                salesStagesId: opportunityData.salesStagesId,
            });
        } catch (error) {
            oppLogError("CREATE_STEP_SALES_STAGE_ERROR", error, { reqId, product });
            return res.status(500).json({ error: "Failed to fetch opportunity data" });
        }

        // STEP 3: Get Product Details (GTM Number)
        let gtmNo;
        try {
            const companyName = "Sify Technologes Limited";
            const productDetails = await networkDB.collection("oscproductdetails").findOne({ company: companyName });
            if (!productDetails || !productDetails.gtmNo) {
                oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("GTM Number not found"), { reqId, companyName });
                return res.status(500).json({ error: "Product details/GTM Number not found" });
            }
            gtmNo = productDetails.gtmNo;
            oppLogInfo("CREATE_STEP_GTM_LOADED", { reqId, gtmNo });
        } catch (error) {
            oppLogError("CREATE_STEP_GTM_ERROR", error, { reqId });
            return res.status(500).json({ error: "Failed to fetch product details" });
        }

        // STEP 4: Fetch customer party identifiers from EBS
        let targetPartyId = '300000001718016';
        let partyNo = '981935';
        let oscpartyNo = '71725';
        // let oracalDb;
        // try {
        //     oracalDb = await oracledb.getConnection({
        //         user: process.env.ORACAL_USERNAME,
        //         password: process.env.ORACAL_PASSWORD,
        //         connectString: process.env.ORACAL_CONNECTIONSTRING,
        //     });
        //     const customerQuery = `
        //         SELECT OSC_PARTY_NUMBER, OSC_PARTY_ID, PARTY_NUMBER FROM xxsify_cust_mast_data_v@bi2apps 
        //         WHERE customer_code = '${quote.ebsAccountNo}' AND CUSTOMER_STATUS = 'ACTIVE'
        //     `;
        //     const customerData = await oracalDb.execute(customerQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
        //     if (customerData.rows.length === 0) {
        //         oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Customer not found in EBS"), {
        //             reqId,
        //             ebsAccountNo: quote.ebsAccountNo,
        //         });
        //         return res.status(404).json({ error: "Customer not found in EBS" });
        //     }
        //     const row = customerData.rows[0];
        //     oscpartyNo = row.OSC_PARTY_NUMBER;
        //     targetPartyId = row.OSC_PARTY_ID;
        //     partyNo = row.PARTY_NUMBER;
        //     if (!oscpartyNo || !targetPartyId || !partyNo) {
        //         oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Missing party identifiers"), {
        //             reqId,
        //             oscpartyNo,
        //             targetPartyId,
        //             partyNo,
        //         });
        //         return res.status(400).json({ error: "Required customer party identifiers not available" });
        //     }
        //     oppLogInfo("CREATE_STEP_EBS_CUSTOMER", {
        //         reqId,
        //         ebsAccountNo: quote.ebsAccountNo,
        //         oscpartyNo,
        //         targetPartyId,
        //         partyNo,
        //     });
        // } catch (error) {
        //     oppLogError("CREATE_STEP_EBS_ERROR", error, { reqId, ebsAccountNo: quote?.ebsAccountNo });
        //     return res.status(500).json({ error: "Failed to fetch customer identifiers from EBS" });
        // } finally {
        //     if (oracalDb) {
        //         try {
        //             await oracalDb.close();
        //         } catch (closeError) {
        //             oppLogError("CREATE_ORACLE_CONN_CLOSE_ERROR", closeError, { reqId });
        //         }
        //     }
        // }

        // STEP 5: Get Owner Resource Party ID from Oracle AccountTeam
        let ownerResourcePartyId = '100000000572704';
        // try {
        //     const oracleApiUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/accounts/${oscpartyNo}/child/AccountTeam?onlyData=true&fields=ResourceId,OwnerFlag`;
        //     const oracleApiResponse = await axios.get(oracleApiUrl, oppConfig);
        //     const ownerResource = oracleApiResponse.data.items?.find(member => member.OwnerFlag === "true");
        //     if (!ownerResource || !ownerResource.ResourceId) {
        //         oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Owner Resource not found"), { reqId, oscpartyNo });
        //         return res.status(400).json({ error: "Owner Resource Party ID not found in AccountTeam" });
        //     }
        //     ownerResourcePartyId = ownerResource.ResourceId;
        //     oppLogInfo("CREATE_STEP_OWNER_RESOURCE", { reqId, ownerResourcePartyId, oscpartyNo });
        // } catch (error) {
        //     oppLogError("CREATE_STEP_OWNER_RESOURCE_ERROR", error, { reqId, oscpartyNo });
        //     return res.status(500).json({ error: "Failed to fetch Owner Resource Party ID" });
        // }

        // STEP 6: Get Key Contact ID from Oracle Accounts API

        let keyContactId = '300000626565450';
        // try {
        //     const oracleApiUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/latest/accounts?q=OrganizationDEO_XXSF_PartyNumber_c=${partyNo}&onlyData=true&fields=PrimaryContactPartyId`;
        //     const oracleApiResponse = await axios.get(oracleApiUrl, oppConfig);
        //     const keyContactData = oracleApiResponse.data.items?.[0];
        //     if (!keyContactData || !keyContactData.PrimaryContactPartyId) {
        //         oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Key Contact ID not found"), { reqId, partyNo });
        //         return res.status(400).json({ error: "Key Contact ID not found" });
        //     }
        //     keyContactId = keyContactData.PrimaryContactPartyId;
        //     oppLogInfo("CREATE_STEP_KEY_CONTACT", { reqId, keyContactId, partyNo });
        // } catch (error) {
        //     oppLogError("CREATE_STEP_KEY_CONTACT_ERROR", error, { reqId, partyNo });
        //     return res.status(500).json({ error: "Failed to fetch Key Contact ID" });
        // }

        // STEP 7: Build ChildRevenue price payload by product type

        let childRevenueItems;
        try {
            childRevenueItems = await buildChildRevenueByProduct(product, quote);
            oppLogInfo("CREATE_STEP_CHILD_REVENUE_BUILT", {
                reqId,
                product,
                childRevenue: summarizeChildRevenue(childRevenueItems),
            });
        } catch (error) {
            oppLogError("CREATE_STEP_CHILD_REVENUE_ERROR", error, { reqId, product });
            return res.status(500).json({ error: "Failed to build ChildRevenue payload" });
        }

        // STEP 8: Build Opportunity Payload (with ChildRevenue)
        let opportunityPayload = {
            ProposalId_c: reqId,
            SalesMethodId: opportunityData.salesMethodId,
            SalesStageId: opportunityData.salesStagesId,
            Name: `OSPNSE_${reqId}`,
            OwnerResourcePartyId: String(ownerResourcePartyId),
            TargetPartyId: String(targetPartyId),
            XXSI_OptyLeadBU_c: String(gtmNo),
            KeyContactId: String(keyContactId),
            OpportunityTypeCode: "EXPANSION",
            ChildRevenue: childRevenueItems,
        };
        oppLogInfo("CREATE_OPPORTUNITY_PAYLOAD", {
            reqId,
            product,
            opportunityPayload,
        });
        // STEP 9: Create Opportunity in Oracle ERP
        let erpResponse;
        try {
            oppLogInfo("CREATE_ORACLE_POST_START", {
                reqId,
                product,
                opportunityName: opportunityPayload.Name,
                childRevenue: summarizeChildRevenue(childRevenueItems),
            });
            erpResponse = await axios.post(process.env.OPPORTUNITY_API, opportunityPayload, oppConfig);
            if (!erpResponse.data?.OptyId) {
                oppLogError("CREATE_ORACLE_POST_FAIL", new Error("No OptyId in response"), {
                    reqId,
                    oracleResponse: erpResponse.data,
                });
                return res.status(400).json({ error: "Invalid Oracle API response - no OptyId" });
            }
            oppLogInfo("CREATE_ORACLE_POST_SUCCESS", {
                reqId,
                opportunityId: erpResponse.data.OptyId,
                opportunityNo: erpResponse.data.OptyNumber,
                statusCode: erpResponse.data.StatusCode,
            });
        } catch (error) {
            oppLogError("CREATE_ORACLE_POST_ERROR", error, { reqId, product });
            return res.status(500).json({ error: "Failed to create opportunity in Oracle" });
        }

        // STEP 10: Update MongoDB Opportunity Collection
        try {
            await networkDB.collection("opportunity").updateOne(
                { reqId: parseInt(quote.reqId) },
                {
                    $set: {
                        ebsAccountNo: quote.ebsAccountNo || quote.ebsaccountNo,
                        opportunityId: erpResponse.data.OptyId,
                        opportunityNo: erpResponse.data.OptyNumber,
                        statusCode: erpResponse.data.StatusCode,
                        createdDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
                        updatedDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
                        product: product,
                        opportunityStatus: "Qualified Lead",
                        createOpportunityPayload: opportunityPayload,
                        createOpportunityResponse: erpResponse.data,
                        updateOpportunityPricePayload: childRevenueItems,
                    }
                },
                { upsert: true }
            );
            oppLogInfo("CREATE_MONGO_OPPORTUNITY_SAVED", {
                reqId,
                opportunityId: erpResponse.data.OptyId,
                opportunityNo: erpResponse.data.OptyNumber,
            });
        } catch (error) {
            oppLogError("CREATE_MONGO_OPPORTUNITY_ERROR", error, {
                reqId,
                opportunityId: erpResponse.data?.OptyId,
            });
            return res.status(500).json({ error: "Failed to update opportunity collection" });
        }

        // STEP 11: Update Quote Collection
        try {
            const Model = getProductModelMap()[product];
            await Model.updateOne(
                { reqId },
                {
                    $set: {
                        statusCode: erpResponse.data.StatusCode,
                        opportunityNo: erpResponse.data.OptyNumber,
                        opportunityId: erpResponse.data.OptyId,
                        opportunityStatus: "Qualified Lead"
                    }
                }
            );
            oppLogInfo("CREATE_QUOTE_UPDATED", { reqId, product, opportunityStatus: "Qualified Lead" });
        } catch (error) {
            oppLogError("CREATE_QUOTE_UPDATE_ERROR", error, { reqId, product });
            return res.status(500).json({ error: "Failed to update quote collection" });
        }

        oppLogInfo("CREATE_OPPORTUNITY_SUCCESS", {
            reqId,
            product,
            opportunityId: erpResponse.data.OptyId,
            opportunityNo: erpResponse.data.OptyNumber,
            childRevenue: summarizeChildRevenue(childRevenueItems),
        });

        return res.status(200).json({
            opportunityId: erpResponse.data.OptyId,
            opportunityNo: erpResponse.data.OptyNumber,
            childRevenueItems,
            message: "Opportunity created successfully"
        });

    } catch (error) {
        oppLogError("CREATE_OPPORTUNITY_UNEXPECTED", error, oppContext(req, { reqId, product }));
        return res.status(500).json({ error: "Unexpected error creating opportunity" });
    }
}
exports.updateOpportunityPrice = async (req, res) => {
    const { reqId, product, opportunityNo: bodyOpportunityNo, _id } = req.body;
    oppLogInfo("UPDATE_PRICE_START", oppContext(req, { reqId, product, opportunityNo: bodyOpportunityNo }));

    try {

        // Step 1 — load last saved ChildRevenue payload from Mongo (used for diff on POST)
        const existingDocument = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });
        const opportunityNo = bodyOpportunityNo || existingDocument?.opportunityNo;
        if (!opportunityNo) {
            oppLogError("UPDATE_PRICE_FAIL", new Error("opportunityNo not found"), { reqId, product });
            return res.status(400).json({ error: "opportunityNo not found" });
        }

        const updateOpportunityPricePayload = existingDocument?.updateOpportunityPricePayload || [];

        // Step 2 — fetch existing ChildRevenue lines from Oracle ERP
        const childRevenueUrl =
            `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}/child/ChildRevenue?onlyData=true&fields=OptyId,OptyNumber,RevnId,RevnNumber,UnitPrice,Quantity,ProdGroupId,ProdGroupName,TCV_c`;

        let items = [];
        let status;
        try {
            const resp = await axios.get(childRevenueUrl, oppConfig);
            status = resp.status;
            items = resp.data?.items || [];
        } catch (error) {
            oppLogError("UPDATE_PRICE_ORACLE_GET_ERROR", error, { reqId, opportunityNo });
            throw new Error(
                error.response?.data?.message ||
                `Unable to fetch ChildRevenue for opportunity ${opportunityNo}`
            );
        }

        if (status !== 200) throw new Error("Failed to fetch existing revenue lines");
        oppLogInfo("UPDATE_PRICE_ORACLE_LINES_FETCHED", {
            reqId,
            opportunityNo,
            oracleLineCount: items.length,
            revnIds: items.map((item) => item.RevnId),
        });

        // Step 3 — load quote and build new ChildRevenue payload by product type
        let quote;
        if (_id) {
            quote = _id;
        } else {
            const Model = getProductModelMap()[product];
            if (!Model) {
                return res.status(400).json({ error: "Invalid product type" });
            }
            quote = await Model.findOne({ reqId }).lean();
            if (!quote) {
                return res.status(404).json({ error: "Quote not found for reqId" });
            }
        }

        const childRevenueItems = await buildChildRevenueByProduct(product, quote);

        // Step 4 — compare keys (ProdGroupId, UnitPrice, TCV_c, Quantity) to find what changed
        const relevantKeys = ["ProdGroupId", "UnitPrice", "TCV_c", "Quantity"];

        function getDifferencesByKeys(source, target) {
            return source.filter((sourceItem) => {
                const match = target.find((t) => t.ProdGroupId === sourceItem.ProdGroupId);
                if (!match) return true;
                return relevantKeys.some((key) => sourceItem[key] !== match[key]);
            });
        }

        // diffChildRevenue        → new lines or price changes → POST to Oracle
        // diffDeletedChildRevenue → Oracle lines no longer in new payload → DELETE from Oracle
        const diffChildRevenue = getDifferencesByKeys(childRevenueItems, updateOpportunityPricePayload);
        const diffDeletedChildRevenue = getDifferencesByKeys(items, childRevenueItems);
        const revnIds = (updateOpportunityPricePayload.length === 0 ? items : diffDeletedChildRevenue)
            .map((item) => item.RevnId);

        oppLogInfo("UPDATE_PRICE_DIFF", {
            reqId,
            opportunityNo,
            product,
            newPayload: summarizeChildRevenue(childRevenueItems),
            toCreate: summarizeChildRevenue(diffChildRevenue),
            toDeleteRevnIds: revnIds,
            oracleExistingCount: items.length,
        });

        // Step 5 — POST new or changed ChildRevenue lines first (insert before delete)
        if (diffChildRevenue.length > 0) {
            for (const payload of diffChildRevenue) {
                oppLogInfo("UPDATE_PRICE_CHILD_REVENUE_POST", {
                    reqId,
                    opportunityNo,
                    ProdGroupId: payload.ProdGroupId,
                    UnitPrice: payload.UnitPrice,
                    TCV_c: payload.TCV_c,
                });
                const response = await axios.post(childRevenueUrl, payload, oppConfig);
                if (response.status !== 201) {
                    oppLogError("UPDATE_PRICE_CHILD_REVENUE_POST_FAIL", new Error("Create ChildRevenue failed"), {
                        reqId,
                        opportunityNo,
                        ProdGroupId: payload.ProdGroupId,
                        oracleStatus: response.status,
                    });
                    throw new Error(`Create ChildRevenue failed for ProdGroupId ${payload.ProdGroupId}`);
                }
                await new Promise((resolve) => setTimeout(resolve, 1500));
            }
        }

        // Step 6 — DELETE ChildRevenue lines that no longer match new pricing
        if (revnIds.length > 0) {
            for (const revnId of revnIds) {
                oppLogInfo("UPDATE_PRICE_CHILD_REVENUE_DELETE", { reqId, opportunityNo, revnId });
                const deleteUrl =
                    `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}/child/ChildRevenue/${revnId}`;
                const response = await axios.delete(deleteUrl, oppConfig);
                if (response.status !== 204) {
                    oppLogError("UPDATE_PRICE_CHILD_REVENUE_DELETE_FAIL", new Error("Delete ChildRevenue failed"), {
                        reqId,
                        opportunityNo,
                        revnId,
                        oracleStatus: response.status,
                    });
                    throw new Error(`Delete ChildRevenue failed for RevnId ${revnId}`);
                }
            }
        }

        // Step 7 — save latest ChildRevenue payload in Mongo for next diff
        await networkDB.collection("opportunity").updateOne(
            { reqId: parseInt(reqId) },
            { $set: { updateOpportunityPricePayload: childRevenueItems } }
        );

        oppLogInfo("UPDATE_PRICE_SUCCESS", {
            reqId,
            opportunityNo,
            product,
            created: diffChildRevenue.length,
            deleted: revnIds.length,
            childRevenue: summarizeChildRevenue(childRevenueItems),
        });

        return res.status(200).json({
            status: "Success",
            message: "Opportunity price updated successfully",
            created: diffChildRevenue.length,
            deleted: revnIds.length,
            childRevenueItems,
        });
    } catch (error) {
        oppLogError("UPDATE_PRICE_UNEXPECTED", error, oppContext(req, { reqId, product }));
        return res.status(500).json({
            error: error.message || "Failed to update opportunity price",
        });
    }
};
exports.OscInProgress = async (req, res) => {
    const { reqId, cancelStatus } = req.body;
    oppLogInfo("OSC_IN_PROGRESS_START", oppContext(req, { reqId, cancelStatus }));

    try {

        // Step 1 — load opportunity from Mongo
        const opportunityDB = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });
        if (!opportunityDB) {
            oppLogError("OSC_IN_PROGRESS_FAIL", new Error("Opportunity not found"), { reqId });
            return res.status(404).json({ error: "Opportunity not found for reqId" });
        }

        if (!opportunityDB.opportunityId || !opportunityDB.opportunityNo) {
            oppLogError("OSC_IN_PROGRESS_FAIL", new Error("opportunityId or opportunityNo missing"), {
                reqId,
                opportunityId: opportunityDB.opportunityId,
                opportunityNo: opportunityDB.opportunityNo,
            });
            return res.status(400).json({ error: "opportunityId or opportunityNo missing" });
        }

        // Step 2 — skip if OSC status already created
        if (Object.prototype.hasOwnProperty.call(opportunityDB, "opportunityOscStatus")) {
            oppLogInfo("OSC_IN_PROGRESS_SKIPPED", {
                reqId,
                opportunityNo: opportunityDB.opportunityNo,
                opportunityOscStatus: opportunityDB.opportunityOscStatus,
                OrderHeaderId: opportunityDB.OrderHeaderId,
            });
            return res.status(200).json({
                status: "Success",
                message: "OSC status already exists",
                opportunityOscStatus: opportunityDB.opportunityOscStatus,
                OrderHeaderId: opportunityDB.OrderHeaderId,
            });
        }

        // Step 3 — create OSC In Progress in Oracle and save in Mongo
        const updatedOpp = await createOscInProgressInternal(opportunityDB, cancelStatus);

        oppLogInfo("OSC_IN_PROGRESS_SUCCESS", {
            reqId,
            opportunityNo: updatedOpp.opportunityNo,
            opportunityOscStatus: updatedOpp.opportunityOscStatus,
            OrderHeaderId: updatedOpp.OrderHeaderId,
        });

        return res.status(200).json({
            status: "Success",
            message: "OSC In Progress status created successfully",
            opportunityOscStatus: updatedOpp.opportunityOscStatus,
            OrderHeaderId: updatedOpp.OrderHeaderId,
            data: updatedOpp.createOscResponse,
        });
    } catch (error) {
        oppLogError("OSC_IN_PROGRESS_UNEXPECTED", error, oppContext(req, { reqId, cancelStatus }));
        return res.status(500).json({ error: error.message || "Unexpected error in OscInProgress" });
    }
};
exports.oscStatusUpdate = async (req, res) => {
    const { reqId, poInHand } = req.body;
    oppLogInfo("OSC_STATUS_UPDATE_START", oppContext(req, { reqId, poInHand }));

    try {

        // Step 1 — load opportunity from Mongo
        const opportunityDB = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });
        if (!opportunityDB) {
            oppLogError("OSC_STATUS_UPDATE_FAIL", new Error("Opportunity not found"), { reqId });
            return res.status(404).json({ error: "Opportunity not found for reqId" });
        }

        // Step 2 — PATCH sales order status in Oracle and save in Mongo
        const oscData = await updateOscStatusInternal(opportunityDB, poInHand);

        oppLogInfo("OSC_STATUS_UPDATE_SUCCESS", {
            reqId,
            opportunityNo: opportunityDB.opportunityNo,
            opportunityOscStatus: poInHand ? "Order To ERP" : "Proposal Generated",
            OrderHeaderId: opportunityDB.OrderHeaderId,
        });

        return res.status(200).json({
            status: "Success",
            message: "OSC status updated successfully",
            opportunityOscStatus: poInHand ? "Order To ERP" : "Proposal Generated",
            data: oscData,
        });
    } catch (error) {
        oppLogError("OSC_STATUS_UPDATE_UNEXPECTED", error, oppContext(req, { reqId, poInHand }));
        return res.status(500).json({ error: error.message || "Unexpected error in oscStatusUpdate" });
    }
};
exports.opportunityOscProposal = async (req, res) => {
    const { reqId, date } = req.body;
    oppLogInfo("OSC_PROPOSAL_START", oppContext(req, { reqId, date }));

    try {

        // Step 1 — load opportunity from Mongo
        const opportunityDB = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });
        if (!opportunityDB) {
            oppLogError("OSC_PROPOSAL_FAIL", new Error("Opportunity not found"), { reqId });
            return res.status(404).json({ error: "Opportunity not found for reqId" });
        }

        const { opportunityNo, product } = opportunityDB;
        if (!opportunityNo) {
            oppLogError("OSC_PROPOSAL_FAIL", new Error("opportunityNo not found"), { reqId });
            return res.status(400).json({ error: "opportunityNo not found" });
        }

        // Step 2 — get Proposal Generated sales stage from opportunitydatas
        const opportunityData = await networkDB.collection("opportunitydatas").findOne({
            salesStages: "02 - Proposal Generated",
            salesMethodName: "Online Sales Process Expansion",
        });
        if (!opportunityData) {
            return res.status(500).json({ error: "Sales Method and Stage data not found" });
        }

        // Step 3 — proposal submission date (from body or today)
        const proposalDate = date || new Date().toISOString().split("T")[0];

        // Step 4 — PATCH Oracle opportunity with proposal date and sales stage
        const opportunityUrl =
            `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;
        const patchPayload = {
            XXSF_ProposalSubmissionDate_c: proposalDate,
            SalesStageId: opportunityData.salesStagesId,
        };

        let oracleRes;
        try {
            oppLogInfo("OSC_PROPOSAL_ORACLE_PATCH_START", { reqId, opportunityNo, patchPayload });
            oracleRes = await axios.patch(opportunityUrl, patchPayload, oppConfig);
            oppLogInfo("OSC_PROPOSAL_ORACLE_PATCH_SUCCESS", {
                reqId,
                opportunityNo,
                proposalSubmissionDate: oracleRes.data?.XXSF_ProposalSubmissionDate_c,
            });
        } catch (error) {
            oppLogError("OSC_PROPOSAL_ORACLE_PATCH_ERROR", error, { reqId, opportunityNo, patchPayload });
            return res.status(500).json({
                error: error.response?.data?.message || "Failed to update proposal date in Oracle",
            });
        }

        const proposalSubmissionDate = oracleRes.data?.XXSF_ProposalSubmissionDate_c || proposalDate;

        // Step 5 — save proposal date and status in Mongo (opportunity + quote)
        await networkDB.collection("opportunity").updateOne(
            { reqId: parseInt(reqId) },
            {
                $set: {
                    ProposalSubmissionDate: proposalSubmissionDate,
                    opportunityStatus: "Proposal Generated",
                    updatedDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
                },
            }
        );

        const Model = getProductModelMap()[product];
        if (Model) {
            await Model.updateOne(
                { reqId },
                { $set: { opportunityStatus: "Proposal Generated" } }
            );
        }

        // Step 6 — create OSC In Progress if not yet created
        let currentOpp = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });
        if (!Object.prototype.hasOwnProperty.call(currentOpp, "opportunityOscStatus")) {
            try {
                currentOpp = await createOscInProgressInternal(currentOpp);
            } catch (error) {
                oppLogError("OSC_PROPOSAL_OSC_IN_PROGRESS_ERROR", error, { reqId, opportunityNo });
            }
        }

        // Step 7 — update OSC status to Proposal Generated
        let oscUpdateData;
        try {
            currentOpp = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });
            oscUpdateData = await updateOscStatusInternal(currentOpp, false);
        } catch (error) {
            oppLogError("OSC_PROPOSAL_STATUS_UPDATE_ERROR", error, { reqId, opportunityNo });
            return res.status(500).json({
                error: error.message || "Failed to update OSC to Proposal Generated",
            });
        }

        // Step 8 — return updated opportunity data
        const result = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });

        oppLogInfo("OSC_PROPOSAL_SUCCESS", {
            reqId,
            opportunityNo,
            ProposalSubmissionDate: proposalSubmissionDate,
            opportunityOscStatus: "Proposal Generated",
        });

        return res.status(200).json({
            status: "Success",
            message: "Opportunity proposal updated successfully",
            ProposalSubmissionDate: proposalSubmissionDate,
            opportunityOscStatus: "Proposal Generated",
            data: result,
            oscUpdate: oscUpdateData,
        });
    } catch (error) {
        oppLogError("OSC_PROPOSAL_UNEXPECTED", error, oppContext(req, { reqId, date }));
        return res.status(500).json({ error: error.message || "Unexpected error in opportunityOscProposal" });
    }
};
exports.opportunityOscPoInHand = async (req, res) => {
    const {
        reqId,
        poNumber,
        fileName,
        poDocumentUrl,
        poDate,
        poValue,
        contractPeriod,
        attachmentType,
    } = req.body;

    oppLogInfo("OSC_PO_IN_HAND_START", oppContext(req, {
        reqId,
        poNumber,
        poDate,
        poValue,
        contractPeriod,
        fileName,
        hasPoDocumentUrl: Boolean(poDocumentUrl),
    }));

    try {

        if (!poNumber) {
            oppLogError("OSC_PO_IN_HAND_FAIL", new Error("poNumber is required"), { reqId });
            return res.status(400).json({ error: "poNumber is required" });
        }

        // Step 1 — load opportunity from Mongo
        const opportunityDB = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });
        if (!opportunityDB) {
            return res.status(404).json({ error: "Opportunity not found for reqId" });
        }

        const { opportunityNo, product } = opportunityDB;
        if (!opportunityNo) {
            return res.status(400).json({ error: "opportunityNo not found" });
        }

        // Step 2 — update OSC status to Order To ERP
        let oscUpdateData;
        try {
            oscUpdateData = await updateOscStatusInternal(opportunityDB, true);
        } catch (error) {
            oppLogError("OSC_PO_IN_HAND_STATUS_ERROR", error, { reqId, opportunityNo });
            return res.status(500).json({
                error: error.message || "Failed to update OSC to Order To ERP",
            });
        }

        // Step 3 — get PO In Hand sales stage from opportunitydatas
        const opportunityData = await networkDB.collection("opportunitydatas").findOne({
            salesStages: "03 - PO In Hand",
            salesMethodName: "Online Sales Process Expansion",
        });
        if (!opportunityData) {
            return res.status(500).json({ error: "Sales Method and Stage data not found" });
        }

        // Step 4 — post PO document attachment (optional)
        if (fileName && poDocumentUrl) {
            try {
                await postPoDocInternal(opportunityNo, fileName, poDocumentUrl);
            } catch (error) {
                oppLogError("OSC_PO_IN_HAND_DOC_UPLOAD_ERROR", error, { reqId, opportunityNo, fileName });
            }
        }

        // Step 5 — PATCH Oracle opportunity with PO details
        const opportunityUrl =
            `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;
        const patchPayload = {
            PONumber_c: poNumber,
            PODate_c: poDate,
            POValue_c: poValue,
            ContractPeriod_c: contractPeriod || "1 Year",
            AttachmentType_c: attachmentType || "Feasbility Report",
            SalesStageId: opportunityData.salesStagesId,
        };

        let oracleRes;
        try {
            oppLogInfo("OSC_PO_IN_HAND_ORACLE_PATCH_START", { reqId, opportunityNo, patchPayload });
            oracleRes = await axios.patch(opportunityUrl, patchPayload, oppConfig);
            oppLogInfo("OSC_PO_IN_HAND_ORACLE_PATCH_SUCCESS", {
                reqId,
                opportunityNo,
                poRefNo: oracleRes.data?.PONumber_c || poNumber,
            });
        } catch (error) {
            oppLogError("OSC_PO_IN_HAND_ORACLE_PATCH_ERROR", error, { reqId, opportunityNo, patchPayload });
            return res.status(500).json({
                error: error.response?.data?.message || "Failed to update PO details in Oracle",
            });
        }

        // Step 6 — save PO details and status in Mongo (opportunity + quote)
        await networkDB.collection("opportunity").updateOne(
            { reqId: parseInt(reqId) },
            {
                $set: {
                    poRefNo: oracleRes.data?.PONumber_c || poNumber,
                    poDate: oracleRes.data?.PODate_c || poDate,
                    totalARC: oracleRes.data?.POValue_c || poValue,
                    opportunityStatus: "PO in Hand",
                    opportunityOscStatus: "Order To ERP",
                    updatedDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
                },
            }
        );

        const Model = getProductModelMap()[product];
        if (Model) {
            await Model.updateOne(
                { reqId },
                { $set: { opportunityStatus: "PO in Hand" } }
            );
        }

        // Step 7 — return updated opportunity data
        const result = await networkDB.collection("opportunity").findOne({ reqId: parseInt(reqId) });

        oppLogInfo("OSC_PO_IN_HAND_SUCCESS", {
            reqId,
            opportunityNo,
            poNumber,
            poValue,
            opportunityOscStatus: "Order To ERP",
            opportunityStatus: "PO in Hand",
        });

        return res.status(200).json({
            status: "Success",
            message: "Opportunity PO in Hand updated successfully",
            opportunityOscStatus: "Order To ERP",
            data: result,
            oscUpdate: oscUpdateData,
        });
    } catch (error) {
        oppLogError("OSC_PO_IN_HAND_UNEXPECTED", error, oppContext(req, { reqId, poNumber }));
        return res.status(500).json({ error: error.message || "Unexpected error in opportunityOscPoInHand" });
    }
};

exports.getCancellationTypes = async (req, res) => {
    oppLogInfo("GET_CANCELLATION_TYPES_START", oppContext(req));

    try {
        // Step 1 — fetch all cancellation status types from Mongo
        const statusTypes = await networkDB
            .collection("cancellation_status_types")
            .find({})
            .project({ _id: 0 })
            .toArray();

        if (!statusTypes?.length) {
            oppLogError("GET_CANCELLATION_TYPES_FAIL", new Error("No cancellation types found"), {});
            return res.status(404).json({
                status: "Error",
                message: "No cancellation status types found in the database",
            });
        }

        oppLogInfo("GET_CANCELLATION_TYPES_SUCCESS", { count: statusTypes.length });

        // Step 2 — return status types list
        return res.status(200).json({
            status: "Success",
            count: statusTypes.length,
            data: statusTypes,
        });
    } catch (error) {
        oppLogError("GET_CANCELLATION_TYPES_UNEXPECTED", error, oppContext(req));
        return res.status(500).json({
            status: "Error",
            message: "Internal Server Error",
        });
    }
};

exports.opportunityCancel = async (req, res) => {
    const { reqId, opportunityNo: bodyOpportunityNo, statusCode, primaryReason, competitorName } = req.body;
    oppLogInfo("CANCEL_OPPORTUNITY_START", oppContext(req, {
        reqId,
        opportunityNo: bodyOpportunityNo,
        statusCode,
        primaryReason,
        competitorName,
    }));

    try {

        if (!statusCode || !primaryReason) {
            oppLogError("CANCEL_OPPORTUNITY_FAIL", new Error("statusCode and primaryReason are required"), {
                reqId,
                opportunityNo: bodyOpportunityNo,
            });
            return res.status(400).json({
                status: "Error",
                message: "statusCode and primaryReason are required",
            });
        }

        // Step 1 — load opportunity from Mongo (by reqId or opportunityNo)
        const query = reqId
            ? { reqId: parseInt(reqId) }
            : bodyOpportunityNo
                ? { opportunityNo: String(bodyOpportunityNo) }
                : null;

        if (!query) {
            return res.status(400).json({
                status: "Error",
                message: "reqId or opportunityNo is required",
            });
        }

        const opportunityDB = await networkDB.collection("opportunity").findOne(query);
        if (!opportunityDB) {
            return res.status(404).json({
                status: "Error",
                message: "Opportunity not found",
            });
        }

        const { opportunityNo, product, opportunityStatus: currentStage } = opportunityDB;

        // Step 2 — allow cancel only in Qualified Lead or Proposal Generated stage
        const allowedStages = ["Qualified Lead", "Proposal Generated"];
        if (!allowedStages.includes(currentStage)) {
            oppLogError("CANCEL_OPPORTUNITY_FAIL", new Error("Cancellation not allowed at current stage"), {
                reqId: opportunityDB.reqId,
                opportunityNo,
                currentStage,
            });
            return res.status(400).json({
                status: "Error",
                message: `Cancellation not allowed at current stage: ${currentStage}`,
            });
        }

        // Step 3 — validate statusCode and primaryReason from cancellation_status_types
        const statusTypeDoc = await networkDB.collection("cancellation_status_types").findOne({
            status: statusCode,
        });

        if (!statusTypeDoc) {
            return res.status(400).json({
                status: "Error",
                message: `Invalid statusCode: ${statusCode}. Not found in configuration.`,
            });
        }

        if (!statusTypeDoc.reasons?.includes(primaryReason)) {
            return res.status(400).json({
                status: "Error",
                message: `Invalid primaryReason for status ${statusCode}`,
            });
        }

        if (statusCode === "LOST" && primaryReason === "RELATIONSHIP" && !competitorName) {
            return res.status(400).json({
                status: "Error",
                message: "competitorName is required when status is LOST and reason is RELATIONSHIP",
            });
        }

        // Step 4 — build Oracle cancel payload
        const patchPayload = {
            StatusCode: statusCode,
            PrimaryReason_c: primaryReason,
            ReasonWonLostCode: primaryReason,
        };

        if (statusCode === "LOST" && primaryReason === "RELATIONSHIP") {
            patchPayload.CompetitorName_c = competitorName;
        }

        // Step 5 — PATCH Oracle opportunity with cancel details
        const opportunityUrl =
            `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;

        let oracleRes;
        try {
            oppLogInfo("CANCEL_OPPORTUNITY_ORACLE_PATCH_START", {
                reqId: opportunityDB.reqId,
                opportunityNo,
                patchPayload,
            });
            oracleRes = await axios.patch(opportunityUrl, patchPayload, oppConfig);
            oppLogInfo("CANCEL_OPPORTUNITY_ORACLE_PATCH_SUCCESS", {
                reqId: opportunityDB.reqId,
                opportunityNo,
                statusCode,
                primaryReason,
            });
        } catch (error) {
            oppLogError("CANCEL_OPPORTUNITY_ORACLE_PATCH_ERROR", error, {
                reqId: opportunityDB.reqId,
                opportunityNo,
                patchPayload,
            });
            return res.status(500).json({
                status: "Error",
                message: error.response?.data?.message || "Failed to cancel opportunity in Oracle",
            });
        }

        // Step 6 — save cancel details in Mongo (opportunity + quote)
        await networkDB.collection("opportunity").updateOne(
            { opportunityNo: String(opportunityNo) },
            {
                $set: {
                    statusCode,
                    opportunityStatus: "Cancelled",
                    cancelReason: primaryReason,
                    competitorName: competitorName || null,
                    updatedDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
                },
            }
        );

        const Model = getProductModelMap()[product];
        if (Model) {
            await Model.updateOne(
                { reqId: opportunityDB.reqId },
                {
                    $set: {
                        statusCode,
                        opportunityStatus: "Cancelled",
                    },
                }
            );
        }

        // Step 7 — return updated opportunity data
        const result = await networkDB.collection("opportunity").findOne({ opportunityNo: String(opportunityNo) });

        oppLogInfo("CANCEL_OPPORTUNITY_SUCCESS", {
            reqId: opportunityDB.reqId,
            opportunityNo,
            statusCode,
            primaryReason,
            competitorName: competitorName || null,
        });

        return res.status(200).json({
            status: "Success",
            message: "Opportunity cancelled successfully",
            data: result,
            oracleResponse: oracleRes.data,
        });
    } catch (error) {
        oppLogError("CANCEL_OPPORTUNITY_UNEXPECTED", error, oppContext(req, {
            reqId,
            opportunityNo: bodyOpportunityNo,
            statusCode,
            primaryReason,
        }));
        return res.status(500).json({
            status: "Error",
            message: error.message || "Failed to cancel opportunity",
        });
    }
};