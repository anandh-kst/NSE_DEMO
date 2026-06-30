/**
 * Shared helpers used by multiple opportunity APIs.
 * (db, NewQuote, etc. are globals from initializeModels middleware)
 */

/** Allowed product values — must match keys in getProductModelMap(). */
const VALID_PRODUCTS = ["New", "Modify", "Migrate", "Router AMC"];

const SALES_METHOD_EXPANSION = "Online Sales Process Expansion";
const SALES_METHOD_PROSPECT = "Online Sales Process";

function isValidProduct(product) {
    return VALID_PRODUCTS.includes(product);
}

function getOppConfig() {
    const token = Buffer.from(`${process.env.OPP_USERNAME}:${process.env.OPP_PASSWORD}`).toString("base64");
    return {
        headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${token}`,
        },
    };
}

function getProductModelMap() {
    return {
        New: NewQuote,
        Modify: NewP2PQuote,
        Migrate: Quote,
        "Router AMC": RouterAmc,
    };
}

async function findOpportunityByReqId(reqId) {
    return db.collection("opportunityDetails").findOne({ reqId: parseInt(reqId) });
}

/** Load opportunity by reqId and/or opportunityNo (cancel API supports both). */
async function findOpportunity({ reqId, opportunityNo } = {}) {
    if (reqId != null) return findOpportunityByReqId(reqId);
    if (opportunityNo != null) {
        return db.collection("opportunityDetails").findOne({ opportunityNo: String(opportunityNo) });
    }
    return null;
}

async function loadQuote(product, reqId) {
    if (!isValidProduct(product)) return { error: "INVALID_PRODUCT" };
    const Model = getProductModelMap()[product];
    const quote = await Model.findOne({ reqId: parseInt(reqId) }).lean();
    if (!quote) return { error: "QUOTE_NOT_FOUND" };
    return { Model, quote };
}

/** Standard error payload when loadQuote returns { error }. */
function quoteLoadErrorPayload(quoteResult, details = {}) {
    if (quoteResult.error === "INVALID_PRODUCT") {
        return {
            message: details.invalidProductMessage || "Invalid product type",
            details: {
                ...details,
                step: details.step || "QUOTE_LOAD",
                validProducts: VALID_PRODUCTS,
            },
        };
    }
    return {
        message: details.quoteNotFoundMessage || "Quote not found for reqId",
        details: { ...details, step: details.step || "QUOTE_LOAD" },
    };
}

async function updateQuoteByProduct(product, reqId, updateFields) {
    const Model = getProductModelMap()[product];
    if (!Model) return { error: "INVALID_PRODUCT" };
    await Model.updateOne({ reqId: parseInt(reqId) }, { $set: updateFields });
    return { ok: true };
}

async function getSalesStage(salesStages, salesMethodName) {
    return db.collection("opportunitydatas").findOne({ salesStages, salesMethodName });
}

function oracleOpportunityUrl(opportunityNo) {
    return `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;
}

function childRevenueListUrl(opportunityNo) {
    return `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}/child/ChildRevenue?onlyData=true&fields=OptyId,OptyNumber,RevnId,RevnNumber,UnitPrice,Quantity,ProdGroupId,ProdGroupName,TCV_c`;
}

function childRevenueDeleteUrl(opportunityNo, revnId) {
    return `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}/child/ChildRevenue/${revnId}`;
}

function accountTeamUrl(oscpartyNo) {
    return `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/accounts/${oscpartyNo}/child/AccountTeam?onlyData=true&fields=ResourceId,OwnerFlag`;
}

module.exports = {
    VALID_PRODUCTS,
    SALES_METHOD_EXPANSION,
    SALES_METHOD_PROSPECT,
    isValidProduct,
    getOppConfig,
    getProductModelMap,
    findOpportunityByReqId,
    findOpportunity,
    loadQuote,
    quoteLoadErrorPayload,
    updateQuoteByProduct,
    getSalesStage,
    oracleOpportunityUrl,
    childRevenueListUrl,
    childRevenueDeleteUrl,
    accountTeamUrl,
};
