
const moment = require("moment");
const axios = require("axios");
const oracledb = require("oracledb");
const {
    oppLogInfo,
    oppLogError,
    summarizeChildRevenue,
    oppContext,
} = require("../services/opportunityAuditLog");
const { opportunitySuccess, opportunityError } = require("../services/opportunityResponse");
const { buildChildRevenueByProduct } = require("../services/opportunityChildRevenue");
const { createOscInProgress, updateOscStatus, postPoDoc } = require("../services/opportunityOsc");
const {
    getOppConfig,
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
    VALID_PRODUCTS,
    SALES_METHOD_EXPANSION,
    SALES_METHOD_PROSPECT,
    isValidProduct,
    pickCreateOpportunityResponse,
    statusHistoryEntry,
    sanitizePoDocPayload,
    buildOpportunityAuditUpdate,
} = require("../services/opportunityHelpers");

const oppConfig = getOppConfig();


exports.createOpportunity = async (req, res) => {
    const { reqId, product } = req.body;
    oppLogInfo("CREATE_OPPORTUNITY_START", oppContext(req, { reqId, product }));


    async function fetchGtmNumber() {
        const companyName = "Sify Technologes Limited";
        const productDetails = await db.collection("oscproductdetails").findOne({ company: companyName });
        if (!productDetails?.gtmNo) {
            return { error: "GTM_NOT_FOUND", companyName };
        }
        return { gtmNo: productDetails.gtmNo };
    }

    async function fetchEbsPartyIds(ebsAccountNo) {
        const connection = await oracledb.getConnection({
            user: process.env.ORACAL_USERNAME,
            password: process.env.ORACAL_PASSWORD,
            connectString: process.env.ORACAL_CONNECTIONSTRING,
        });
        try {
            const customerQuery = `
                SELECT OSC_PARTY_NUMBER, OSC_PARTY_ID, PARTY_NUMBER
                FROM xxsify_cust_mast_data_v@bi2apps
                WHERE customer_code = :ebsAccountNo AND CUSTOMER_STATUS = 'ACTIVE'
            `;
            const customerData = await connection.execute(
                customerQuery,
                { ebsAccountNo },
                { outFormat: oracledb.OUT_FORMAT_OBJECT }
            );
            if (!customerData.rows?.length) {
                return { error: "CUSTOMER_NOT_FOUND", ebsAccountNo };
            }
            const row = customerData.rows[0];
            return {
                oscpartyNo: row.OSC_PARTY_NUMBER,
                targetPartyId: row.OSC_PARTY_ID,
                partyNo: row.PARTY_NUMBER,
            };
        } finally {
            await connection.close();
        }
    }

    async function fetchOwnerResourcePartyId(oscpartyNo) {
        const oracleApiResponse = await axios.get(accountTeamUrl(oscpartyNo), oppConfig);
        const ownerResource = oracleApiResponse.data.items?.find((member) => member.OwnerFlag === "true");
        if (!ownerResource?.ResourceId) {
            return { error: "OWNER_NOT_FOUND", oscpartyNo };
        }
        return { ownerResourcePartyId: ownerResource.ResourceId };
    }

    function readContactPersonFromQuote(quoteDoc, productType) {
        if (productType === "New") {
            return (
                quoteDoc.pointDetails?.[0]?.pointA?.[0]?.contactPerson ||
                quoteDoc.contactPersonDetailsA ||
                quoteDoc.contactPersonDetailsB
            );
        }
        if ((productType === "Modify" || productType === "Router AMC") && quoteDoc.email) {
            const nameParts = quoteDoc.name ? String(quoteDoc.name).trim().split(/\s+/) : ["Contact"];
            return {
                firstName: nameParts[0],
                lastName: nameParts.slice(1).join(" ") || "-",
                email: quoteDoc.email,
                mobile: quoteDoc.mobile || quoteDoc.phone || "",
            };
        }
        if (productType === "Migrate" && typeof quoteDoc.contactPersonDetails === "object") {
            return quoteDoc.contactPersonDetails;
        }
        return null;
    }

    async function resolveKeyContactId({ quoteDoc, productType, targetPartyId, partyNo, reqId }) {
        let primaryContactPartyId = null;
        try {
            const accountUrl =
                `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/latest/accounts?q=OrganizationDEO_XXSF_PartyNumber_c=${partyNo}&onlyData=true&fields=PrimaryContactPartyId`;
            const accountRes = await axios.get(accountUrl, oppConfig);
            primaryContactPartyId = accountRes.data?.items?.[0]?.PrimaryContactPartyId || null;
        } catch (error) {
            oppLogError("CREATE_STEP_PRIMARY_CONTACT_ERROR", error, { reqId, partyNo });
        }

        const person = readContactPersonFromQuote(quoteDoc, productType);
        const contactFirstName = String(person?.firstName || person?.contactFirstName || "").trim();
        const contactLastName = String(person?.lastName || person?.contactLastName || "-").trim();
        const contactPhoneNumber1 = String(person?.mobile || person?.contactPhoneNumber1 || person?.phone || "").trim();
        const contactPhoneNumber2 = String(person?.contactPhoneNumber2 || "").trim();
        const contactEmail = String(person?.email || person?.contactEmail || "").trim();
        const ebsAcc = quoteDoc.ebsAccountNo || quoteDoc.ebsaccountNo;

        oppLogInfo("CREATE_STEP_KEY_CONTACT_READ", {
            reqId,
            partyNo,
            primaryContactPartyId,
            quoteContact: {
                firstName: contactFirstName || null,
                lastName: contactLastName || null,
                email: contactEmail || null,
                phone: contactPhoneNumber1 || null,
            },
        });

        let keyContactId = null;
        let contactSource = null;

        if (contactFirstName && contactLastName && contactEmail && contactPhoneNumber1) {
            const existingContact = await db.collection("keycontactids").findOne({
                contactFirstName,
                contactLastName,
                contactPhoneNumber1,
                contactEmail,
                ebsAccountNo: String(ebsAcc),
            });

            if (existingContact?.responseData?.PartyId) {
                keyContactId = existingContact.responseData.PartyId;
                contactSource = "existing";
            } else {
                try {
                    const contactUrl =
                        `${process.env.OPPORTUNITY_BASE_URL}/crmCommonApi/resources/11.12.1.0/contacts?onlyData=true&fields=ContactName,PartyId,AccountName,EmailAddress,OverallPrimaryFormattedPhoneNumber`;
                    const contactRes = await axios.post(contactUrl, {
                        FirstName: contactFirstName,
                        LastName: contactLastName,
                        MiddleName: "",
                        Type: "Partner",
                        AccountPartyId: String(targetPartyId),
                        PersonDEO_JobTitle_c: "SER",
                        MobileCountryCode: "91",
                        MobileNumber: contactPhoneNumber1,
                        EmailAddress: contactEmail,
                        WorkPhoneCountryCode: "91",
                        WorkPhoneNumber: contactPhoneNumber2 || contactPhoneNumber1,
                    }, oppConfig);

                    keyContactId = contactRes.data.PartyId;
                    contactSource = "new";

                    await db.collection("keycontactids").insertOne({
                        contactFirstName,
                        contactLastName,
                        contactPhoneNumber1,
                        contactPhoneNumber2,
                        contactEmail,
                        ebsAccountNo: String(ebsAcc),
                        responseData: contactRes.data,
                        reqId,
                        createdAt: new Date(),
                    });
                } catch (error) {
                    oppLogError("CREATE_STEP_KEY_CONTACT_CREATE_ERROR", error, { reqId, contactEmail });
                }
            }
        }

        if (!keyContactId && primaryContactPartyId) {
            keyContactId = primaryContactPartyId;
            contactSource = "primary";
        }

        if (!keyContactId) {
            keyContactId = process.env.OPP_DEFAULT_KEY_CONTACT_ID || "300000675978293";
            contactSource = "fallback";
        }

        oppLogInfo("CREATE_STEP_KEY_CONTACT_RESOLVED", { reqId, contactSource, keyContactId });

        return { keyContactId };
    }

    try {
        if (!reqId || !product) {
            return opportunityError(res, {
                message: "reqId and product are required",
                details: { field: !reqId ? "reqId" : "product" },
            });
        }

        if (!isValidProduct(product)) {
            return opportunityError(res, {
                message: "Invalid product type",
                details: { reqId, product, step: "VALIDATION", validProducts: VALID_PRODUCTS },
            });
        }

        // Step 1 — load quote by product + reqId
        let quote;
        try {
            const quoteResult = await loadQuote(product, reqId);
            if (quoteResult.error) {
                oppLogError(
                    "CREATE_OPPORTUNITY_FAIL",
                    new Error(quoteResult.error === "INVALID_PRODUCT" ? "Invalid product type" : "Quote not found"),
                    oppContext(req, { reqId, product })
                );
                return opportunityError(res, quoteLoadErrorPayload(quoteResult, { reqId, product }));
            }
            ({ quote } = quoteResult);
            oppLogInfo("CREATE_STEP_QUOTE_LOADED", { reqId, product, ebsAccountNo: quote.ebsAccountNo });
        } catch (error) {
            oppLogError("CREATE_STEP_QUOTE_ERROR", error, oppContext(req, { reqId, product }));
            return opportunityError(res, {
                message: "Failed to fetch quote",
                details: { reqId, product, step: "QUOTE_LOAD" },
            });
        }

        // Step 2 — block duplicate opportunity for same reqId
        const existingOpp = await findOpportunityByReqId(reqId);
        const existingOpportunityId = quote.opportunityId || existingOpp?.opportunityId;
        const existingOpportunityNo = quote.opportunityNo || existingOpp?.opportunityNo;

        if (existingOpportunityId || existingOpportunityNo) {
            oppLogInfo("CREATE_OPPORTUNITY_DUPLICATE", {
                reqId,
                opportunityId: existingOpportunityId,
                opportunityNo: existingOpportunityNo,
            });
            return opportunityError(res, {
                message: "Opportunity already exists for this reqId. Use updateOpportunityPrice to sync price changes.",
                details: {
                    reqId,
                    opportunityId: existingOpportunityId,
                    opportunityNo: existingOpportunityNo,
                    step: "DUPLICATE_CHECK",
                },
            });
        }

        let opportunityData;
        try {
            opportunityData = await getSalesStage(
                "01 - Qualified Lead",
                product === "prospect" ? SALES_METHOD_PROSPECT : SALES_METHOD_EXPANSION
            );
            if (!opportunityData) {
                oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Sales Method and Stage data not found"), { reqId, product });
                return opportunityError(res, {
                    message: "Sales Method and Stage data not found",
                    details: { reqId, product, step: "SALES_STAGE_LOOKUP" },
                });
            }
            oppLogInfo("CREATE_STEP_SALES_STAGE", {
                reqId,
                salesMethodId: opportunityData.salesMethodId,
                salesStagesId: opportunityData.salesStagesId,
            });
        } catch (error) {
            oppLogError("CREATE_STEP_SALES_STAGE_ERROR", error, { reqId, product });
            return opportunityError(res, {
                message: "Failed to fetch opportunity data",
                details: { reqId, product, step: "SALES_STAGE_LOOKUP" },
            });
        }

        let gtmNo;
        try {
            const gtmResult = await fetchGtmNumber();
            if (gtmResult.error) {
                oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("GTM Number not found"), { reqId, companyName: gtmResult.companyName });
                return opportunityError(res, {
                    message: "Product details/GTM Number not found",
                    details: { reqId, step: "GTM_LOOKUP" },
                });
            }
            gtmNo = gtmResult.gtmNo;
            oppLogInfo("CREATE_STEP_GTM_LOADED", { reqId, gtmNo });
        } catch (error) {
            oppLogError("CREATE_STEP_GTM_ERROR", error, { reqId });
            return opportunityError(res, {
                message: "Failed to fetch product details",
                details: { reqId, step: "GTM_LOOKUP" },
            });
        }

        let targetPartyId;
        let partyNo;
        let oscpartyNo;
        try {
            const ebsResult = await fetchEbsPartyIds(quote.ebsAccountNo);
            if (ebsResult.error) {
                oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Customer not found in EBS"), {
                    reqId,
                    ebsAccountNo: quote.ebsAccountNo,
                });
                return opportunityError(res, {
                    message: "Customer not found in EBS",
                    details: { reqId, ebsAccountNo: quote.ebsAccountNo, step: "EBS_CUSTOMER" },
                });
            }
            ({ targetPartyId, partyNo, oscpartyNo } = ebsResult);
            // temp values for testing
            targetPartyId = "300000632255443";
            oscpartyNo = "202156";
            if (!oscpartyNo || !targetPartyId || !partyNo) {
                return opportunityError(res, {
                    message: "Required customer party identifiers not available",
                    details: { reqId, oscpartyNo, targetPartyId, partyNo, step: "EBS_CUSTOMER" },
                });
            }
            oppLogInfo("CREATE_STEP_EBS_CUSTOMER", {
                reqId,
                ebsAccountNo: quote.ebsAccountNo,
                oscpartyNo,
                targetPartyId,
                partyNo,
            });
        } catch (error) {
            oppLogError("CREATE_STEP_EBS_ERROR", error, { reqId, ebsAccountNo: quote?.ebsAccountNo });
            return opportunityError(res, {
                message: "Failed to fetch customer identifiers from EBS",
                details: { reqId, step: "EBS_CUSTOMER" },
            });
        }

        let ownerResourcePartyId;
        try {
            const ownerResult = await fetchOwnerResourcePartyId(oscpartyNo);
            if (ownerResult.error) {
                oppLogError("CREATE_OPPORTUNITY_FAIL", new Error("Owner Resource not found"), { reqId, oscpartyNo });
                return opportunityError(res, {
                    message: "Owner Resource Party ID not found in AccountTeam",
                    details: { reqId, oscpartyNo, step: "OWNER_RESOURCE" },
                });
            }
            ({ ownerResourcePartyId } = ownerResult);
            oppLogInfo("CREATE_STEP_OWNER_RESOURCE", { reqId, ownerResourcePartyId, oscpartyNo });
        } catch (error) {
            oppLogError("CREATE_STEP_OWNER_RESOURCE_ERROR", error, { reqId, oscpartyNo });
            return opportunityError(res, {
                message: "Failed to fetch Owner Resource Party ID",
                details: { reqId, step: "OWNER_RESOURCE" },
            });
        }

        let keyContactId;
        try {
            const contactResult = await resolveKeyContactId({
                quoteDoc: quote,
                productType: product,
                targetPartyId,
                partyNo,
                reqId,
            });
            ({ keyContactId } = contactResult);
        } catch (error) {
            oppLogError("CREATE_STEP_KEY_CONTACT_ERROR", error, { reqId, partyNo });
            return opportunityError(res, {
                message: "Failed to resolve Key Contact ID",
                details: { reqId, step: "KEY_CONTACT" },
            });
        }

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
            return opportunityError(res, {
                message: "Failed to build ChildRevenue payload",
                details: { reqId, product, step: "CHILD_REVENUE_BUILD" },
            });
        }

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
                return opportunityError(res, {
                    message: "Invalid Oracle API response - no OptyId",
                    details: { reqId, step: "ORACLE_CREATE" },
                });
            }
            oppLogInfo("CREATE_ORACLE_POST_SUCCESS", {
                reqId,
                opportunityId: erpResponse.data.OptyId,
                opportunityNo: erpResponse.data.OptyNumber,
                statusCode: erpResponse.data.StatusCode,
            });
        } catch (error) {
            const oracleResponse = error?.response?.data;
            const oracleMessage = typeof oracleResponse === "string"
                ? oracleResponse
                : oracleResponse?.detail || oracleResponse?.message || "";
            const isDuplicate = error?.response?.status === 400
                && /already an opportunity|MOO-450022/i.test(oracleMessage);

            oppLogError("CREATE_ORACLE_POST_ERROR", error, { reqId, product });

            if (isDuplicate) {
                return opportunityError(res, {
                    message: "Opportunity already exists for this reqId. Use updateOpportunityPrice to sync price changes.",
                    details: {
                        reqId,
                        opportunityName: opportunityPayload.Name,
                        step: "ORACLE_CREATE",
                        oracleError: oracleMessage,
                    },
                });
            }
            return opportunityError(res, {
                message: "Failed to create opportunity in Oracle",
                details: { reqId, product, step: "ORACLE_CREATE" },
            });
        }

        try {
            await db.collection("opportunityDetails").updateOne(
                { reqId: parseInt(quote.reqId) },
                buildOpportunityAuditUpdate(
                    {
                        ebsAccountNo: quote.ebsAccountNo || quote.ebsaccountNo,
                        opportunityId: erpResponse.data.OptyId,
                        opportunityNo: erpResponse.data.OptyNumber,
                        statusCode: erpResponse.data.StatusCode,
                        createdDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
                        product: product,
                        opportunityStatus: "Qualified Lead",
                        createOpportunityPayload: opportunityPayload,
                        createOpportunityResponse: pickCreateOpportunityResponse(erpResponse.data),
                        updateOpportunityPricePayload: childRevenueItems,
                    },
                    {
                        historyEntry: statusHistoryEntry({
                            action: "createOpportunity",
                            payload: opportunityPayload,
                            opportunityStatus: "Qualified Lead",
                            oscStatus: null,
                        }),
                    }
                ),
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
            return opportunityError(res, {
                message: "Failed to update opportunity collection",
                details: { reqId, step: "MONGO_OPPORTUNITY_SAVE" },
            });
        }

        try {
            await updateQuoteByProduct(product, reqId, {
                statusCode: erpResponse.data.StatusCode,
                opportunityNo: erpResponse.data.OptyNumber,
                opportunityId: erpResponse.data.OptyId,
                opportunityStatus: "Qualified Lead",
            });
            oppLogInfo("CREATE_QUOTE_UPDATED", { reqId, product, opportunityStatus: "Qualified Lead" });
        } catch (error) {
            oppLogError("CREATE_QUOTE_UPDATE_ERROR", error, { reqId, product });
            return opportunityError(res, {
                message: "Failed to update quote collection",
                details: { reqId, product, step: "MONGO_QUOTE_UPDATE" },
            });
        }

        oppLogInfo("CREATE_OPPORTUNITY_SUCCESS", {
            reqId,
            product,
            opportunityId: erpResponse.data.OptyId,
            opportunityNo: erpResponse.data.OptyNumber,
            childRevenue: summarizeChildRevenue(childRevenueItems),
        });

        return opportunitySuccess(res, {
            message: "Opportunity created successfully",
            data: {
                reqId: parseInt(reqId),
                product,
                opportunityId: erpResponse.data.OptyId,
                opportunityNo: erpResponse.data.OptyNumber,
                opportunityStatus: "Qualified Lead",
                childRevenueItems,
            },
        });

    } catch (error) {
        oppLogError("CREATE_OPPORTUNITY_UNEXPECTED", error, oppContext(req, { reqId, product }));
        return opportunityError(res, {
            message: error.message || "Unexpected error creating opportunity",
            details: { reqId, product, step: "UNEXPECTED" },
        });
    }
}

exports.updateOpportunityPrice = async (req, res) => {
    const { reqId } = req.body;
    oppLogInfo("UPDATE_PRICE_START", oppContext(req, { reqId }));

    try {
        // Step 1 — validate input and load opportunity
        if (!reqId) {
            return opportunityError(res, {
                message: "reqId is required",
                details: { field: "reqId" },
            });
        }

        const existingDocument = await findOpportunityByReqId(reqId);
        if (!existingDocument) {
            oppLogError("UPDATE_PRICE_FAIL", new Error("Opportunity not found"), { reqId });
            return opportunityError(res, {
                message: "Opportunity not found for reqId",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }

        const product = existingDocument.product;
        const opportunityNo = existingDocument.opportunityNo;
        if (!product) {
            return opportunityError(res, {
                message: "product not found on opportunity record",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }
        if (!opportunityNo) {
            oppLogError("UPDATE_PRICE_FAIL", new Error("opportunityNo not found"), { reqId, product });
            return opportunityError(res, {
                message: "opportunityNo not found",
                details: { reqId, product, step: "OPPORTUNITY_LOAD" },
            });
        }

        const updateOpportunityPricePayload = existingDocument.updateOpportunityPricePayload || [];

        const childRevenueUrl = childRevenueListUrl(opportunityNo);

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

        // Step 3 — load quote by reqId + product from opportunity record
        const quoteResult = await loadQuote(product, reqId);
        if (quoteResult.error) {
            return opportunityError(res, quoteLoadErrorPayload(quoteResult, {
                reqId,
                product,
                invalidProductMessage: "Invalid product type on opportunity record",
            }));
        }
        const { quote } = quoteResult;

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
                const deleteUrl = childRevenueDeleteUrl(opportunityNo, revnId);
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
        const priceActionPayload = {
            postedPayloads: diffChildRevenue,
            deletedRevnIds: revnIds,
            baselinePayload: childRevenueItems,
        };
        await db.collection("opportunityDetails").updateOne(
            { reqId: parseInt(reqId) },
            buildOpportunityAuditUpdate(
                { updateOpportunityPricePayload: childRevenueItems },
                {
                    historyEntry: statusHistoryEntry({
                        action: "updateOpportunityPrice",
                        payload: priceActionPayload,
                        opportunityStatus: existingDocument.opportunityStatus,
                        oscStatus: existingDocument.opportunityOscStatus ?? null,
                    }),
                }
            )
        );

        oppLogInfo("UPDATE_PRICE_SUCCESS", {
            reqId,
            opportunityNo,
            product,
            created: diffChildRevenue.length,
            deleted: revnIds.length,
            childRevenue: summarizeChildRevenue(childRevenueItems),
        });

        return opportunitySuccess(res, {
            message: "Opportunity price updated successfully",
            data: {
                reqId: parseInt(reqId),
                opportunityNo,
                product,
                created: diffChildRevenue.length,
                deleted: revnIds.length,
                childRevenueItems,
            },
        });
    } catch (error) {
        oppLogError("UPDATE_PRICE_UNEXPECTED", error, oppContext(req, { reqId }));
        return opportunityError(res, {
            message: error.message || "Failed to update opportunity price",
            details: { reqId, step: "UNEXPECTED" },
        });
    }
};

// ─── 3. OSC IN PROGRESS ──────────────────────────────────────────────────────

exports.OscInProgress = async (req, res) => {
    const { reqId } = req.body;
    const cancelStatus = req.body.cancelStatus === true;
    oppLogInfo("OSC_IN_PROGRESS_START", oppContext(req, { reqId, cancelStatus }));

    try {
        if (!reqId) {
            return opportunityError(res, {
                message: "reqId is required",
                details: { field: "reqId" },
            });
        }

        const opportunityDB = await findOpportunityByReqId(reqId);
        if (!opportunityDB) {
            oppLogError("OSC_IN_PROGRESS_FAIL", new Error("Opportunity not found"), { reqId });
            return opportunityError(res, {
                message: "Opportunity not found for reqId",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }

        if (!opportunityDB.opportunityId || !opportunityDB.opportunityNo) {
            oppLogError("OSC_IN_PROGRESS_FAIL", new Error("opportunityId or opportunityNo missing"), {
                reqId,
                opportunityId: opportunityDB.opportunityId,
                opportunityNo: opportunityDB.opportunityNo,
            });
            return opportunityError(res, {
                message: "opportunityId or opportunityNo missing",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }

        if (Object.prototype.hasOwnProperty.call(opportunityDB, "opportunityOscStatus")) {
            oppLogInfo("OSC_IN_PROGRESS_SKIPPED", {
                reqId,
                opportunityNo: opportunityDB.opportunityNo,
                opportunityOscStatus: opportunityDB.opportunityOscStatus,
                OrderHeaderId: opportunityDB.OrderHeaderId,
            });
            return opportunitySuccess(res, {
                message: "OSC status already exists",
                data: {
                    reqId: parseInt(reqId),
                    opportunityNo: opportunityDB.opportunityNo,
                    opportunityOscStatus: opportunityDB.opportunityOscStatus,
                    OrderHeaderId: opportunityDB.OrderHeaderId,
                },
            });
        }

        const updatedOpp = await createOscInProgress(opportunityDB, cancelStatus);

        oppLogInfo("OSC_IN_PROGRESS_SUCCESS", {
            reqId,
            opportunityNo: updatedOpp.opportunityNo,
            opportunityOscStatus: updatedOpp.opportunityOscStatus,
            OrderHeaderId: updatedOpp.OrderHeaderId,
        });

        return opportunitySuccess(res, {
            message: "OSC In Progress status created successfully",
            data: {
                reqId: parseInt(reqId),
                opportunityNo: updatedOpp.opportunityNo,
                opportunityOscStatus: updatedOpp.opportunityOscStatus,
                OrderHeaderId: updatedOpp.OrderHeaderId,
            },
        });
    } catch (error) {
        oppLogError("OSC_IN_PROGRESS_UNEXPECTED", error, oppContext(req, { reqId, cancelStatus }));
        return opportunityError(res, {
            message: error.message || "Unexpected error in OscInProgress",
            details: { reqId, step: "UNEXPECTED" },
        });
    }
};

// ─── 4. OSC STATUS UPDATE ────────────────────────────────────────────────────

exports.oscStatusUpdate = async (req, res) => {
    const { reqId } = req.body;
    const poInHand = req.body.poInHand === true;
    oppLogInfo("OSC_STATUS_UPDATE_START", oppContext(req, { reqId, poInHand }));

    try {
        if (!reqId) {
            return opportunityError(res, {
                message: "reqId is required",
                details: { field: "reqId" },
            });
        }

        const opportunityDB = await findOpportunityByReqId(reqId);
        if (!opportunityDB) {
            oppLogError("OSC_STATUS_UPDATE_FAIL", new Error("Opportunity not found"), { reqId });
            return opportunityError(res, {
                message: "Opportunity not found for reqId",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }

        await updateOscStatus(opportunityDB, poInHand);
        const opportunityOscStatus = poInHand ? "Order To ERP" : "Proposal Generated";

        oppLogInfo("OSC_STATUS_UPDATE_SUCCESS", {
            reqId,
            opportunityNo: opportunityDB.opportunityNo,
            opportunityOscStatus,
            OrderHeaderId: opportunityDB.OrderHeaderId,
        });

        return opportunitySuccess(res, {
            message: "OSC status updated successfully",
            data: {
                reqId: parseInt(reqId),
                opportunityNo: opportunityDB.opportunityNo,
                opportunityOscStatus,
                OrderHeaderId: opportunityDB.OrderHeaderId,
            },
        });
    } catch (error) {
        oppLogError("OSC_STATUS_UPDATE_UNEXPECTED", error, oppContext(req, { reqId, poInHand }));
        return opportunityError(res, {
            message: error.message || "Unexpected error in oscStatusUpdate",
            details: { reqId, step: "UNEXPECTED" },
        });
    }
};

// ─── 5. OSC PROPOSAL ─────────────────────────────────────────────────────────

exports.opportunityOscProposal = async (req, res) => {
    const { reqId } = req.body;
    oppLogInfo("OSC_PROPOSAL_START", oppContext(req, { reqId }));

    try {
        if (!reqId) {
            return opportunityError(res, {
                message: "reqId is required",
                details: { field: "reqId" },
            });
        }

        const opportunityDB = await findOpportunityByReqId(reqId);
        if (!opportunityDB) {
            oppLogError("OSC_PROPOSAL_FAIL", new Error("Opportunity not found"), { reqId });
            return opportunityError(res, {
                message: "Opportunity not found for reqId",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }

        const { opportunityNo, product } = opportunityDB;
        if (!opportunityNo) {
            oppLogError("OSC_PROPOSAL_FAIL", new Error("opportunityNo not found"), { reqId });
            return opportunityError(res, {
                message: "opportunityNo not found",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }

        const opportunityData = await getSalesStage("02 - Proposal Generated", SALES_METHOD_EXPANSION);
        if (!opportunityData) {
            return opportunityError(res, {
                message: "Sales Method and Stage data not found",
                details: { reqId, step: "SALES_STAGE_LOOKUP" },
            });
        }

        const proposalDate = new Date().toISOString().split("T")[0];
        const patchPayload = {
            XXSF_ProposalSubmissionDate_c: proposalDate,
            SalesStageId: opportunityData.salesStagesId,
        };

        let oracleRes;
        try {
            oppLogInfo("OSC_PROPOSAL_ORACLE_PATCH_START", { reqId, opportunityNo, patchPayload });
            oracleRes = await axios.patch(oracleOpportunityUrl(opportunityNo), patchPayload, oppConfig);
            oppLogInfo("OSC_PROPOSAL_ORACLE_PATCH_SUCCESS", {
                reqId,
                opportunityNo,
                proposalSubmissionDate: oracleRes.data?.XXSF_ProposalSubmissionDate_c,
            });
        } catch (error) {
            oppLogError("OSC_PROPOSAL_ORACLE_PATCH_ERROR", error, { reqId, opportunityNo, patchPayload });
            return opportunityError(res, {
                message: error.response?.data?.message || "Failed to update proposal date in Oracle",
                details: { reqId, opportunityNo, step: "ORACLE_PATCH" },
            });
        }

        const proposalSubmissionDate = oracleRes.data?.XXSF_ProposalSubmissionDate_c || proposalDate;

        await db.collection("opportunityDetails").updateOne(
            { reqId: parseInt(reqId) },
            buildOpportunityAuditUpdate(
                {
                    ProposalSubmissionDate: proposalSubmissionDate,
                    opportunityStatus: "Proposal Generated",
                },
                {
                    historyEntry: statusHistoryEntry({
                        action: "opportunityOscProposal",
                        payload: patchPayload,
                        opportunityStatus: "Proposal Generated",
                        oscStatus: opportunityDB.opportunityOscStatus ?? null,
                    }),
                }
            )
        );

        await updateQuoteByProduct(product, reqId, { opportunityStatus: "Proposal Generated" });

        let currentOpp = await findOpportunityByReqId(reqId);
        if (!Object.prototype.hasOwnProperty.call(currentOpp, "opportunityOscStatus")) {
            try {
                currentOpp = await createOscInProgress(currentOpp);
            } catch (error) {
                oppLogError("OSC_PROPOSAL_OSC_IN_PROGRESS_ERROR", error, { reqId, opportunityNo });
            }
        }

        try {
            currentOpp = await findOpportunityByReqId(reqId);
            await updateOscStatus(currentOpp, false, {
                historyAction: "opportunityOscProposalOscStatus",
                opportunityStatus: "Proposal Generated",
            });
        } catch (error) {
            oppLogError("OSC_PROPOSAL_STATUS_UPDATE_ERROR", error, { reqId, opportunityNo });
            return opportunityError(res, {
                message: error.message || "Failed to update OSC to Proposal Generated",
                details: { reqId, opportunityNo, step: "OSC_STATUS_UPDATE" },
            });
        }

        oppLogInfo("OSC_PROPOSAL_SUCCESS", {
            reqId,
            opportunityNo,
            ProposalSubmissionDate: proposalSubmissionDate,
            opportunityOscStatus: "Proposal Generated",
        });

        return opportunitySuccess(res, {
            message: "Opportunity proposal updated successfully",
            data: {
                reqId: parseInt(reqId),
                opportunityNo,
                proposalSubmissionDate,
                opportunityStatus: "Proposal Generated",
                opportunityOscStatus: "Proposal Generated",
                OrderHeaderId: currentOpp?.OrderHeaderId || null,
            },
        });
    } catch (error) {
        oppLogError("OSC_PROPOSAL_UNEXPECTED", error, oppContext(req, { reqId }));
        return opportunityError(res, {
            message: error.message || "Unexpected error in opportunityOscProposal",
            details: { reqId, step: "UNEXPECTED" },
        });
    }
};

// ─── 6. OSC PO IN HAND ───────────────────────────────────────────────────────

exports.opportunityOscPoInHand = async (req, res) => {
    const { reqId, url } = req.body;

    function readPoFromQuote(quoteDoc, productType) {
        const poDetails = quoteDoc.poDetails || {};
        const poDeatils = quoteDoc.poDeatils || {};
        const p2pLinks = poDeatils.p2pLinks || {};
        let poNumber = null;
        let poDate = null;

        if (productType === "New" || productType === "Migrate") {
            poNumber = poDetails.poRefNo || poDetails.poReferenceNo;
            poDate = poDetails.poDate;
        } else if (productType === "Router AMC") {
            poNumber = poDeatils.poReferenceNo || p2pLinks.poReferenceNo;
            poDate = poDeatils.poDate || p2pLinks.poDate;
        } else {
            poNumber = p2pLinks.poReferenceNo || poDeatils.poReferenceNo || poDetails.poRefNo;
            poDate = p2pLinks.poDate || poDeatils.poDate || poDetails.poDate;
        }

        const poValue =
            quoteDoc.totalPrice ??
            quoteDoc.total_stl_Price ??
            (quoteDoc.totalOtc != null && quoteDoc.totalArc != null
                ? Number(quoteDoc.totalOtc) + Number(quoteDoc.totalArc)
                : null);

        return {
            poNumber: poNumber ? String(poNumber) : null,
            poDate: poDate ? String(poDate) : null,
            poValue: poValue != null ? Number(poValue) : null,
            contractPeriod: "1 Year",
            attachmentType: "Feasbility Report",
        };
    }

    oppLogInfo("OSC_PO_IN_HAND_START", oppContext(req, { reqId, hasUrl: Boolean(url) }));

    try {
        // Step 1 — validate input
        if (!reqId) {
            return opportunityError(res, {
                message: "reqId is required",
                details: { field: "reqId" },
            });
        }
        if (!url) {
            return opportunityError(res, {
                message: "url is required — PO document must be uploaded",
                details: { field: "url", step: "VALIDATION" },
            });
        }

        // Step 2 — load opportunity + quote
        const opportunityDB = await findOpportunityByReqId(reqId);
        if (!opportunityDB) {
            return opportunityError(res, {
                message: "Opportunity not found for reqId",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }

        const { opportunityNo, product } = opportunityDB;
        if (!opportunityNo || !product) {
            return opportunityError(res, {
                message: !opportunityNo ? "opportunityNo not found" : "product not found on opportunity record",
                details: { reqId, step: "OPPORTUNITY_LOAD" },
            });
        }

        const quoteResult = await loadQuote(product, reqId);
        if (quoteResult.error) {
            return opportunityError(res, quoteLoadErrorPayload(quoteResult, {
                reqId,
                product,
                invalidProductMessage: "Invalid product type on opportunity record",
            }));
        }
        const { quote } = quoteResult;

        // Step 3 — read PO number, date, value from quote
        const poFromQuote = readPoFromQuote(quote, product);
        const { poNumber, poDate, poValue, contractPeriod, attachmentType } = poFromQuote;
        const fileName = "OSPILL_" + reqId + ".pdf";

        if (!poNumber) {
            return opportunityError(res, {
                message: "PO reference not found on quote",
                details: { reqId, product, step: "PO_DETAILS_LOOKUP" },
            });
        }
        if (poValue == null || Number.isNaN(poValue)) {
            return opportunityError(res, {
                message: "PO value (totalPrice) not found on quote",
                details: { reqId, product, step: "PO_DETAILS_LOOKUP" },
            });
        }

        oppLogInfo("OSC_PO_IN_HAND_QUOTE_PO", { reqId, product, poNumber, poDate, poValue, contractPeriod });

        // Step 4 — OSC status → Order To ERP
        try {
            await updateOscStatus(opportunityDB, true, {
                historyAction: "opportunityOscPoInHandOscStatus",
                opportunityStatus: opportunityDB.opportunityStatus,
            });
        } catch (error) {
            oppLogError("OSC_PO_IN_HAND_STATUS_ERROR", error, { reqId, opportunityNo });
            return opportunityError(res, {
                message: error.message || "Failed to update OSC to Order To ERP",
                details: { reqId, opportunityNo, step: "OSC_STATUS_UPDATE" },
            });
        }

        // Step 5 — upload PO document to Oracle (required)
        let poDocUploadPayload;
        try {
            const poDocResult = await postPoDoc(opportunityNo, fileName, url);
            poDocUploadPayload = sanitizePoDocPayload(poDocResult.payload);
            await db.collection("opportunityDetails").updateOne(
                { reqId: parseInt(reqId) },
                buildOpportunityAuditUpdate(
                    {},
                    {
                        historyEntry: statusHistoryEntry({
                            action: "poDocUpload",
                            payload: poDocUploadPayload,
                            opportunityStatus: opportunityDB.opportunityStatus,
                            oscStatus: "Order To ERP",
                        }),
                    }
                )
            );
            oppLogInfo("OSC_PO_IN_HAND_DOC_UPLOAD_SUCCESS", { reqId, opportunityNo, fileName, url });
        } catch (error) {
            oppLogError("OSC_PO_IN_HAND_DOC_UPLOAD_ERROR", error, { reqId, opportunityNo, fileName, url });
            return opportunityError(res, {
                message: error.response?.data?.message || error.message || "Failed to upload PO document to Oracle",
                details: { reqId, opportunityNo, fileName, step: "PO_DOC_UPLOAD" },
            });
        }

        // Step 6 — PATCH Oracle opportunity (PO fields + sales stage)
        const salesStage = await getSalesStage("03 - PO In Hand", SALES_METHOD_EXPANSION);
        if (!salesStage) {
            return opportunityError(res, {
                message: "Sales Method and Stage data not found",
                details: { reqId, step: "SALES_STAGE_LOOKUP" },
            });
        }

        const poDateOracle = moment(poDate, "DD-MMM-YY").format("YYYY-MM-DD");
        const patchPayload = {
            PONumber_c: poNumber,
            PODate_c: poDateOracle,
            POValue_c: poValue,
            ContractPeriod_c: contractPeriod,
            AttachmentType_c: attachmentType,
            SalesStageId: salesStage.salesStagesId,
        };

        let oracleRes;
        try {
            oppLogInfo("OSC_PO_IN_HAND_ORACLE_PATCH_START", { reqId, opportunityNo, patchPayload });
            oracleRes = await axios.patch(oracleOpportunityUrl(opportunityNo), patchPayload, oppConfig);
        } catch (error) {
            oppLogError("OSC_PO_IN_HAND_ORACLE_PATCH_ERROR", error, { reqId, opportunityNo, patchPayload });
            return opportunityError(res, {
                message: error.response?.data?.message || "Failed to update PO details in Oracle",
                details: { reqId, opportunityNo, step: "ORACLE_PATCH", oracleStatus: error.response?.status },
            });
        }

        const poRefNo = oracleRes.data?.PONumber_c || poNumber;
        const savedPoDate = oracleRes.data?.PODate_c || poDate;
        const savedPoValue = oracleRes.data?.POValue_c || poValue;

        // Step 7 — save PO details in Mongo (opportunity + quote)
        await db.collection("opportunityDetails").updateOne(
            { reqId: parseInt(reqId) },
            buildOpportunityAuditUpdate(
                {
                    poRefNo,
                    poDate: savedPoDate,
                    totalARC: savedPoValue,
                    opportunityStatus: "PO in Hand",
                    opportunityOscStatus: "Order To ERP",
                },
                {
                    historyEntry: statusHistoryEntry({
                        action: "opportunityOscPoInHand",
                        payload: patchPayload,
                        opportunityStatus: "PO in Hand",
                        oscStatus: "Order To ERP",
                    }),
                }
            )
        );
        await updateQuoteByProduct(product, reqId, { opportunityStatus: "PO in Hand" });

        return opportunitySuccess(res, {
            message: "Opportunity PO in Hand updated successfully",
            data: {
                reqId: parseInt(reqId),
                opportunityNo,
                poRefNo,
                poDate: savedPoDate,
                poValue: savedPoValue,
                contractPeriod,
                attachmentType,
                opportunityStatus: "PO in Hand",
                opportunityOscStatus: "Order To ERP",
                poDocumentUploaded: true,
                fileName,
                OrderHeaderId: opportunityDB.OrderHeaderId || null,
            },
        });
    } catch (error) {
        oppLogError("OSC_PO_IN_HAND_UNEXPECTED", error, oppContext(req, { reqId }));
        return opportunityError(res, {
            message: error.message || "Unexpected error in opportunityOscPoInHand",
            details: { reqId, step: "UNEXPECTED" },
        });
    }
};

// ─── 7. GET CANCELLATION TYPES ───────────────────────────────────────────────

exports.getCancellationTypes = async (req, res) => {
    oppLogInfo("GET_CANCELLATION_TYPES_START", oppContext(req));

    try {
        const statusTypes = await db
            .collection("cancellation_status_types")
            .find({})
            .project({ _id: 0 })
            .toArray();

        if (!statusTypes?.length) {
            oppLogError("GET_CANCELLATION_TYPES_FAIL", new Error("No cancellation types found"), {});
            return opportunityError(res, {
                message: "No cancellation status types found in the database",
                details: { step: "CANCELLATION_TYPES_LOOKUP" },
            });
        }

        oppLogInfo("GET_CANCELLATION_TYPES_SUCCESS", { count: statusTypes.length });

        return opportunitySuccess(res, {
            message: "Cancellation types fetched successfully",
            data: {
                count: statusTypes.length,
                items: statusTypes,
            },
        });
    } catch (error) {
        oppLogError("GET_CANCELLATION_TYPES_UNEXPECTED", error, oppContext(req));
        return opportunityError(res, {
            message: error.message || "Internal Server Error",
            details: { step: "UNEXPECTED" },
        });
    }
};

// ─── 8. CANCEL OPPORTUNITY ───────────────────────────────────────────────────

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
            return opportunityError(res, {
                message: "statusCode and primaryReason are required",
                details: { reqId, field: !statusCode ? "statusCode" : "primaryReason" },
            });
        }

        // Step 1 — load opportunity from Mongo (by reqId or opportunityNo)
        if (!reqId && !bodyOpportunityNo) {
            return opportunityError(res, {
                message: "reqId or opportunityNo is required",
                details: { field: "reqId" },
            });
        }

        const opportunityDB = await findOpportunity({ reqId, opportunityNo: bodyOpportunityNo });
        if (!opportunityDB) {
            return opportunityError(res, {
                message: "Opportunity not found",
                details: { reqId, opportunityNo: bodyOpportunityNo, step: "OPPORTUNITY_LOAD" },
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
            return opportunityError(res, {
                message: `Cancellation not allowed at current stage: ${currentStage}`,
                details: {
                    reqId: opportunityDB.reqId,
                    opportunityNo,
                    currentStage,
                    step: "STAGE_VALIDATION",
                },
            });
        }

        // Step 3 — validate statusCode and primaryReason from cancellation_status_types
        const statusTypeDoc = await db.collection("cancellation_status_types").findOne({
            status: statusCode,
        });

        if (!statusTypeDoc) {
            return opportunityError(res, {
                message: `Invalid statusCode: ${statusCode}. Not found in configuration.`,
                details: { reqId: opportunityDB.reqId, statusCode, step: "STATUS_CODE_VALIDATION" },
            });
        }

        if (!statusTypeDoc.reasons?.includes(primaryReason)) {
            return opportunityError(res, {
                message: `Invalid primaryReason for status ${statusCode}`,
                details: { reqId: opportunityDB.reqId, statusCode, primaryReason, step: "REASON_VALIDATION" },
            });
        }

        if (statusCode === "LOST" && primaryReason === "RELATIONSHIP" && !competitorName) {
            return opportunityError(res, {
                message: "competitorName is required when status is LOST and reason is RELATIONSHIP",
                details: { reqId: opportunityDB.reqId, statusCode, primaryReason, field: "competitorName" },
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
        let oracleRes;
        try {
            oppLogInfo("CANCEL_OPPORTUNITY_ORACLE_PATCH_START", {
                reqId: opportunityDB.reqId,
                opportunityNo,
                patchPayload,
            });
            oracleRes = await axios.patch(oracleOpportunityUrl(opportunityNo), patchPayload, oppConfig);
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
            return opportunityError(res, {
                message: error.response?.data?.message || "Failed to cancel opportunity in Oracle",
                details: {
                    reqId: opportunityDB.reqId,
                    opportunityNo,
                    step: "ORACLE_PATCH",
                },
            });
        }

        // Step 6 — save cancel details in Mongo (opportunity + quote)
        await db.collection("opportunityDetails").updateOne(
            { opportunityNo: String(opportunityNo) },
            buildOpportunityAuditUpdate(
                {
                    statusCode,
                    opportunityStatus: "Cancelled",
                    cancelReason: primaryReason,
                    competitorName: competitorName || null,
                },
                {
                    historyEntry: statusHistoryEntry({
                        action: "opportunityCancel",
                        payload: patchPayload,
                        opportunityStatus: "Cancelled",
                        oscStatus: opportunityDB.opportunityOscStatus ?? null,
                    }),
                }
            )
        );

        await updateQuoteByProduct(product, opportunityDB.reqId, {
            statusCode,
            opportunityStatus: "Cancelled",
        });

        oppLogInfo("CANCEL_OPPORTUNITY_SUCCESS", {
            reqId: opportunityDB.reqId,
            opportunityNo,
            statusCode,
            primaryReason,
            competitorName: competitorName || null,
        });

        return opportunitySuccess(res, {
            message: "Opportunity cancelled successfully",
            data: {
                reqId: opportunityDB.reqId,
                opportunityNo,
                statusCode,
                primaryReason,
                competitorName: competitorName || null,
                opportunityStatus: "Cancelled",
            },
        });
    } catch (error) {
        oppLogError("CANCEL_OPPORTUNITY_UNEXPECTED", error, oppContext(req, {
            reqId,
            opportunityNo: bodyOpportunityNo,
            statusCode,
            primaryReason,
        }));
        return opportunityError(res, {
            message: error.message || "Failed to cancel opportunity",
            details: { reqId, opportunityNo: bodyOpportunityNo, step: "UNEXPECTED" },
        });
    }
};