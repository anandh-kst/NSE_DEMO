const moment = require("moment");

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

/** Keep only defined keys from an object (for lean Mongo storage). */
function pickFields(obj, keys) {
    if (!obj || typeof obj !== "object") return {};
    return keys.reduce((acc, key) => {
        if (obj[key] !== undefined) acc[key] = obj[key];
        return acc;
    }, {});
}

const CREATE_OPPORTUNITY_RESPONSE_KEYS = [
    "OptyId",
    "OptyNumber",
    "Name",
    "SalesStage",
    "SalesStageId",
    "StatusCode",
    "TargetPartyName",
    "OpportunityTypeCode",
    "PrimaryRevenueId",
];

const OSC_RESPONSE_KEYS = [
    "OptyId",
    "OrderHeaderId",
    "OrderTotal",
    "Name",
    "CurrencyCode",
    "Status",
    "QuoteTCV_c",
];

function pickCreateOpportunityResponse(data) {
    return pickFields(data, CREATE_OPPORTUNITY_RESPONSE_KEYS);
}

function pickOscResponse(data) {
    return pickFields(data, OSC_RESPONSE_KEYS);
}

const OPPORTUNITY_PATCH_RESPONSE_KEYS = [
    ...CREATE_OPPORTUNITY_RESPONSE_KEYS,
    "XXSF_ProposalSubmissionDate_c",
    "PONumber_c",
    "PODate_c",
    "POValue_c",
    "ContractPeriod_c",
    "AttachmentType_c",
    "PrimaryReason_c",
    "ReasonWonLostCode",
    "CompetitorName_c",
];

function pickOpportunityPatchResponse(data) {
    return pickFields(data, OPPORTUNITY_PATCH_RESPONSE_KEYS);
}

function nowTimestamp() {
    return moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ");
}

/** Indian timezone display: DD-MM-YY hh:mm:ss AM/PM */
function indianTimestamp() {
    return moment().utcOffset("+05:30").format("DD-MM-YY hh:mm:ss A");
}

/**
 * Single append-only history entry — payload + both statuses per action.
 * Top-level opportunityStatus / opportunityOscStatus remain the current values.
 */
function statusHistoryEntry({ action, payload, opportunityStatus, oscStatus }) {
    return {
        at: indianTimestamp(),
        action,
        payload: payload ?? null,
        opportunityStatus: opportunityStatus ?? null,
        oscStatus: oscStatus ?? null,
    };
}

/** PO attachment payload — omit large base64 while keeping other fields. */
function sanitizePoDocPayload(payload) {
    if (!payload?.FileContents) return payload;
    return {
        ...payload,
        FileContents: `[base64 omitted, length=${payload.FileContents.length}]`,
    };
}

/**
 * Build a Mongo update with $set plus optional $push to statusHistory.
 */
function buildOpportunityAuditUpdate(setFields, { historyEntry } = {}) {
    const update = { $set: { ...setFields, updatedDate: nowTimestamp() } };
    if (historyEntry) {
        update.$push = { statusHistory: historyEntry };
    }
    return update;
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
    pickCreateOpportunityResponse,
    pickOscResponse,
    pickOpportunityPatchResponse,
    statusHistoryEntry,
    sanitizePoDocPayload,
    buildOpportunityAuditUpdate,
    nowTimestamp,
    indianTimestamp,
};
