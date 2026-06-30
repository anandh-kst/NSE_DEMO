const { oppLogInfo, summarizeChildRevenue } = require("./opportunityAuditLog");

// Shared by createOpportunity + updateOpportunityPrice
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

function resolveModifyP2pOrderedItem(current) {
    const connectionType = String(current?.conectionType || current?.connectionType || "").toUpperCase();
    if (connectionType.includes("OTHER")) return "Other ISP";
    return P2P_MODIFY_ORDERED_ITEM;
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

async function addModifyP2pRevenueLine(lines, osc, current, totalOtc, totalArc, existedTotalArc, period, auditMeta = {}) {
    const num = (v) => parseFloat(v) || 0;
    const effectiveArc = Math.max(num(totalArc) - num(existedTotalArc), 0);
    const orderedItem = resolveModifyP2pOrderedItem(current);

    await addOscChildRevenueLine(lines, osc, orderedItem, num(totalOtc), effectiveArc, period, {
        orderedItem,
        totalOtc: num(totalOtc),
        totalArc: num(totalArc),
        existedTotalArc: num(existedTotalArc),
        effectiveArc,
        ...auditMeta,
    });
}

async function buildModifyChildRevenuePayload(modifyPrice) {
    // Step 1 — load quote from _id or use document passed in
    let quote = modifyPrice;
    if (!quote) return [];
    if (typeof quote === "string" || quote?.$oid) {
        quote = await NewP2PQuote.findById(quote.$oid || quote).lean();
    }
    if (!quote?.pairDetails?.length) return [];

    // Step 2 — shared helpers (cp-ref: effectiveArc = max(totalARC - existedTotalARC, 0))
    const period = quote.contractPeriod || 1;
    const osc = getNseOscProductDetails();
    const lines = new Map();
    const num = (v) => parseFloat(v) || 0;
    const auditMeta = { reqId: quote.reqId, builder: "buildModifyChildRevenuePayload" };

    const pairTotalArc = (pointA, pointB) => num(pointA.arc) + num(pointB.arc);
    const pairExistedArc = (current) => num(current.existingArc) + num(current.existing_BArc);
    const pairTotalOtc = (pointA, pointB) => num(pointA.otc) + num(pointB.otc);
    const selectedPointsOtc = (current, pointA, pointB) => {
        let otc = 0;
        if (current.pointA?.isSelected) otc += num(pointA.otc);
        if (current.pointB?.isSelected) otc += num(pointB.otc);
        return otc;
    };
    const diffFromZero = (value) => Math.max(num(value), 0);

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
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diffFromZero(newRouterOtc), 0, period, auditMeta);
            }
            if (newInstallOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diffFromZero(newInstallOtc), 0, period, auditMeta);
            }
            continue;
        }

        // ── quoteType: mergeDemerge ───────────────────────────────────────────
        if (quote.quoteType === "mergeDemerge") {
            const newRouterOtc = num(pricing.router);
            const newServiceOtc = num(pricing.mergeChanges) || num(pricing.demergeChanges);
            const newInstallOtc = num(pricing.install);

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType] && proposed.router !== false) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diffFromZero(newRouterOtc), 0, period, auditMeta);
            }
            if (newServiceOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diffFromZero(newServiceOtc), 0, period, auditMeta);
            }
            if (newInstallOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diffFromZero(newInstallOtc), 0, period, auditMeta);
            }
            continue;
        }

        // ── quoteType: popAddress ─────────────────────────────────────────────
        // OTC on selected point(s); ARC differential = total new ARC − total existing ARC.
        if (quote.quoteType === "popAddress") {
            await addModifyP2pRevenueLine(
                lines,
                osc,
                current,
                selectedPointsOtc(current, pointA, pointB),
                pairTotalArc(pointA, pointB),
                pairExistedArc(current),
                period,
                { ...auditMeta, quoteType: "popAddress" }
            );

            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);
            if (newInstallOtc > 0 && current.pointA?.isSelected) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diffFromZero(newInstallOtc), 0, period, auditMeta);
            }
            continue;
        }

        // ── quoteType: modifyBandwidth ────────────────────────────────────────
        if (quote.quoteType === "modifyBandwidth") {
            await addModifyP2pRevenueLine(
                lines,
                osc,
                current,
                pairTotalOtc(pointA, pointB),
                pairTotalArc(pointA, pointB),
                pairExistedArc(current),
                period,
                { ...auditMeta, quoteType: "modifyBandwidth" }
            );

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType]) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diffFromZero(pricing.router), 0, period, auditMeta);
            }

            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);
            if (newInstallOtc > 0 && routerType) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diffFromZero(newInstallOtc), 0, period, auditMeta);
            }
            continue;
        }

        // ── quoteType: modifyAddress ──────────────────────────────────────────
        if (quote.quoteType === "modifyAddress") {
            await addModifyP2pRevenueLine(
                lines,
                osc,
                current,
                pairTotalOtc(pointA, pointB),
                pairTotalArc(pointA, pointB),
                pairExistedArc(current),
                period,
                { ...auditMeta, quoteType: "modifyAddress" }
            );

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType]) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diffFromZero(pricing.router), 0, period, auditMeta);
            }

            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);
            if (newInstallOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diffFromZero(newInstallOtc), 0, period, auditMeta);
            }
            continue;
        }

        // ── quoteType: modifyBoth ─────────────────────────────────────────────
        if (quote.quoteType === "modifyBoth") {
            await addModifyP2pRevenueLine(
                lines,
                osc,
                current,
                pairTotalOtc(pointA, pointB),
                pairTotalArc(pointA, pointB),
                pairExistedArc(current),
                period,
                { ...auditMeta, quoteType: "modifyBoth" }
            );

            if (routerType && NSE_VAS_ORDERED_ITEM[routerType]) {
                await addOscChildRevenueLine(lines, osc, NSE_VAS_ORDERED_ITEM[routerType], diffFromZero(pricing.router), 0, period, auditMeta);
            }

            const newInstallOtc = num(pricing.install || pricing.Router_otc || pricing.modemCharges);
            if (newInstallOtc > 0) {
                await addOscChildRevenueLine(lines, osc, "SAMSS-OT-INS", diffFromZero(newInstallOtc), 0, period, auditMeta);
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

module.exports = { buildChildRevenueByProduct };
