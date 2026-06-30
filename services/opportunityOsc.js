const axios = require("axios");
const { oppLogInfo, summarizeChildRevenue } = require("./opportunityAuditLog");
const {
    getOppConfig,
    findOpportunityByReqId,
    statusHistoryEntry,
    buildOpportunityAuditUpdate,
} = require("./opportunityHelpers");

const oppConfig = getOppConfig();

// Shared by OscInProgress, oscStatusUpdate, opportunityOscProposal, opportunityOscPoInHand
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

async function createOscInProgress(opportunityDB, cancelStatus = false) {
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
    const quoteName = opportunityDB.createOpportunityResponse?.Name
        || createOpportunityPayload?.Name
        || `OSPNSE_${reqId}`;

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

    await db.collection("opportunityDetails").updateOne(
        { reqId: parseInt(reqId) },
        buildOpportunityAuditUpdate(
            {
                opportunityOscStatus: "In Progress",
                OrderHeaderId: oscRes.data.OrderHeaderId,
            },
            {
                historyEntry: statusHistoryEntry({
                    action: "OscInProgress",
                    payload: oscPayload,
                    opportunityStatus: opportunityDB.opportunityStatus,
                    oscStatus: "In Progress",
                }),
            }
        )
    );

    return findOpportunityByReqId(reqId);
}

async function updateOscStatus(opportunityDB, poInHand = false, options = {}) {
    const { reqId, OrderHeaderId } = opportunityDB;
    if (!OrderHeaderId) {
        throw new Error("OrderHeaderId not found — run OscInProgress first");
    }

    const newStatus = poInHand ? "Order To ERP" : "Proposal Generated";
    const action = poInHand ? "updateOscOrderToErp" : "updateOscProposalGenerated";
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

    await db.collection("opportunityDetails").updateOne(
        { reqId: parseInt(reqId) },
        buildOpportunityAuditUpdate(
            { opportunityOscStatus: newStatus },
            {
                historyEntry: statusHistoryEntry({
                    action: options.historyAction || action,
                    payload: updateOscPayload,
                    opportunityStatus: options.opportunityStatus ?? opportunityDB.opportunityStatus,
                    oscStatus: newStatus,
                }),
            }
        )
    );

    return oscRes.data;
}

async function postPoDoc(opportunityNo, fileName, poDocumentUrl) {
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
    return { payload, uploadRes };
}

module.exports = { createOscInProgress, updateOscStatus, postPoDoc };
