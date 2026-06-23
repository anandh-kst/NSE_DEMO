//const nseErrLog = require("../model/nseErrLog");
const fs = require("fs");
const multer = require("multer");
const moment = require('moment');
const path = require("path");
const common = require("../newCommon");
const popAddress = require("../controller/popAddress");
global.print = console.log;
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB, closeDB } = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const XLSX = require('xlsx');
const mongoose = require('mongoose');
const crypto = require("crypto");
const axios = require("axios");
const https = require("https");
const { data } = require("../config/winston");
const oracledb = require("oracledb");
const errorMail = require("./p2pQuotes");
const { PDFDocument } = require("pdf-lib");
const handlebars = require("handlebars");
const logger = require("../config/winston");
const puppeteer = require("puppeteer");


handlebars.registerHelper("safeAccess", (obj, key) => {
    return obj && obj[key] ? obj[key] : "";
});
const httpsAgent = new https.Agent({
    rejectUnauthorized: false,
});
const apiKey = {
    apikey: process.env.POSTERP_KEY,
    username: process.env.TO_GET_ERP_ADDRESS_USERNAME,
    password: process.env.TO_GET_ERP_ADDRESS_PASSWORD,
    "Content-Type": "application/json",
};
const apiCall = async (apiData) => {
    console.log({ apiCall: apiData });
    const apiValue = await axios.post(process.env.CREATE_ADDRESS, apiData, {
        headers: apiKey,
        httpsAgent: httpsAgent,
    });
    console.log({ apiValue: apiValue });
    return apiValue;
};
const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
};
const downloadAndSavePDF = async (reqID) => {
    const existingQuote = await RouterAmc.findOne({ reqId: reqID });
    console.log("existingQuote", existingQuote._id)
    //const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/NseRouter-SO-${reqID}`;
    const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/nse/router_amc/get_sign_doc/po-so-${existingQuote._id}`;
    console.log("signedPdfUrl", signedPdfUrl)
    const pdfPath = `${appRoot}/uploads/signedOrders/NseRouter-SO-${reqID}.pdf`;

    const response = await axios.get(signedPdfUrl, {
        responseType: "stream",
        httpsAgent,
    });

    //console.log("response**", response)
    const contentType = response.headers["content-type"];
    console.log("Content-Type:", contentType);
    if (contentType && contentType.includes("application/json")) {
        throw new Error("Document not signed yet (API returned JSON)");
    }

    const outputStream = fs.createWriteStream(pdfPath);

    await response.data.pipe(outputStream);
    await new Promise((resolve) => outputStream.on("finish", resolve));

    const pdfData = fs.readFileSync(pdfPath);
    return pdfData;
};
const insertFileAttachment = async (oracalDb, reqId, pdfData, fileType) => {
    const newReqId = await networkDB.collection("reqids").findOneAndUpdate(
        { id: "file_id" }, // The filter: identifies the document to update
        { $inc: { reqId: 1 } },
        { returnDocument: "before" }
    );
    console.log(newReqId);

    const bindParams = {
        FILE_ID: newReqId.reqId,
        CREATE_ON: new Date().toISOString().slice(0, 23).replace("T", " "),
        FILE_CONTENT: pdfData,
        BS_ID: reqId,
        FILE_NAME: `${fileType}-${newReqId.reqId}`,
        FILE_EXTENSION: "pdf",
        FILE_CONTENT_TYPE: "application/pdf",
    };
    console.log(bindParams);
    //old SIFY_OSC_FILE_ATTACHMENT@link2ebst
    const query = `
    INSERT INTO ${process.env.BLOB_DB} (
      FILE_ID, CREATE_ON, FILE_CONTENT, BS_ID, FILE_NAME, FILE_EXTENSION, FILE_CONTENT_TYPE
    ) VALUES (
      :FILE_ID,
      TO_TIMESTAMP(:CREATE_ON, 'YYYY-MM-DD HH24:MI:SS.FF'),
      :FILE_CONTENT,
      :BS_ID,
      :FILE_NAME,
      :FILE_EXTENSION,
      :FILE_CONTENT_TYPE
    )
  `;

    const result = await oracalDb.execute(query, bindParams, {
        autoCommit: true,
    });
    console.log("!!=!", result);
    return result;
};
async function increasePdfSize(inputPath) {
    const pdfBytes = fs.readFileSync(inputPath);
    const pdfDoc = await PDFDocument.load(pdfBytes);

    const modifiedPdfBytes = await pdfDoc.save();
    const result = Buffer.from(modifiedPdfBytes, "base64");

    return result;
}
const generateSiteCode = async (city) => {
    console.log('city', city)
    const autoCode = crypto.randomBytes(4).toString("hex");
    let siteCode = city.toUpperCase() + "-" + autoCode.toUpperCase();
    return siteCode;
};
const removeQuotes = (str) => {
    return str ? str.replace(/['"]/g, "") : str;
};
const erpshipAddress = async (req, dataValue, ebsAccountNo, _id) => {
    console.log("dataValue.city", dataValue.city);
    let shipSiteCode = await generateSiteCode(dataValue.city);
    let shipAddress1 = {
        ACCOUNT_NUMBER: ebsAccountNo,
        SITE_CODE: shipSiteCode,
        ADDRESS1: removeQuotes(dataValue.address1),
        ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
        ADDRESS3: removeQuotes(dataValue.address3) || "-",
        CITY: dataValue.city,
        STATE: dataValue.state,
        POSTAL_CODE: dataValue.pincode || dataValue.pinCode,
        SITE_USE_CODE: "SHIP_TO",
        ORG_ID: "425",
        GST_NO: dataValue.gst || "UNREGISTERED",
        COUNTRY_CODE: "IN",
    };
    console.log("shipSiteCode", shipSiteCode)
    console.log("shipAddressB", shipAddress1)
    let shipTo425;
    let result1, shipTo1, siteCode1;
    let shipAddress425;
    try {
        shipTo425 = await apiCall(shipAddress1);
        result1 = shipTo425.data;

        console.log("result1", result1);
        console.log("shipSiteCode", shipSiteCode);

        if (result1.STATUS === "S") {

            shipTo1 = shipTo425.data.SITE_USE_ID
                ? shipTo425.data.SITE_USE_ID
                : shipTo425.data.MATCHING[0].SITE_USE_ID;
            siteCode1 = shipSiteCode;
            shipAddress425 = {
                address1: dataValue.address1,
                address2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
                address3: removeQuotes(dataValue.address3) || "-",
                city: dataValue.city,
                state: dataValue.state,
                pincode: dataValue.pincode || dataValue.pinCode,
                gst: dataValue.gst || "UNREGISTERED",
                siteUseId: shipTo425.data.SITE_USE_ID,
                siteCode: shipSiteCode,
            };
        } else if (
            (result1.STATUS === "E" && result1.MATCHING)
        ) {
            shipTo1 = shipTo425.data.SITE_USE_ID
                ? shipTo425.data.SITE_USE_ID
                : shipTo425.data.MATCHING[0].SITE_USE_ID;
            shipAddress425 = {
                address1: shipTo425.data.MATCHING[0].ADDRESS1,
                address2: shipTo425.data.MATCHING[0].ADDRESS2,
                address3: shipTo425.data.MATCHING[0].ADDRESS3,
                city: shipTo425.data.MATCHING[0].CITY,
                state: shipTo425.data.MATCHING[0].STATE,
                pincode: shipTo425.data.MATCHING[0].POSTAL_CODE,
                gst: shipTo425.data.MATCHING[0].GST_NO,
                siteUseId: shipTo425.data.MATCHING[0].SITE_USE_ID,
                siteCode: shipTo425.data.MATCHING[0].SITE_CODE,
            };
        }
    } catch (error) {
        console.log(error);
        console.log(error?.response?.data);
        console.log("erpshipAddress");
        const structuredError = {
            message: "Temporary service outage. Please try again later.",
            //originalError: error,
            responseData: error?.response?.data,
            requestPayload: shipAddress1, // This is the payload you sent
            configData: error?.response?.config?.data, // This is what you're trying to save
            timestamp: new Date().toISOString()
        };

        throw structuredError;
        //throw "Temporary service outage. Please try again later.";
    }

    return { shipTo1, siteCode1, shipAddress425 };
};
const erpBillAddress = async (req, dataValue, ebsAccountNo, _id) => {
    console.log("erpBillAddress-called");
    let billSiteCode = await generateSiteCode(dataValue.city);
    let billAddress = {
        ACCOUNT_NUMBER: ebsAccountNo,
        // SITE_CODE: dataValue.siteCode,
        SITE_CODE: billSiteCode,
        ADDRESS1: removeQuotes(dataValue.address1),
        ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
        ADDRESS3: removeQuotes(dataValue.address3) || "-",
        CITY: dataValue.city,
        STATE: dataValue.state,
        POSTAL_CODE: dataValue.pincode || dataValue.pinCode,
        SITE_USE_CODE: "BILL_TO",
        ORG_ID: "425",
        GST_NO: dataValue.gst || "UNREGISTERED",
        COUNTRY_CODE: "IN",
    };
    console.log("billSiteCode", billSiteCode)

    console.log("billAddress", billAddress)
    let billTo425;
    let result, billTo1;
    let billAddress425;

    try {
        billTo425 = await apiCall(billAddress);
        console.log("erpBillAddress", billTo425);
        result = billTo425.data;

        if (result.STATUS === "S") {
            billTo1 = billTo425.data.SITE_USE_ID
                ? billTo425.data.SITE_USE_ID
                : billTo425.data.MATCHING[0].SITE_USE_ID;
            billAddress425 = {
                address1: dataValue.address1,
                address2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
                address3: dataValue.address3,
                city: dataValue.city,
                state: dataValue.state,
                pincode: dataValue.pincode || dataValue.pinCode,
                gst: dataValue.gst || "UNREGISTERED",
                siteUseId: billTo425.data.SITE_USE_ID,
                siteCode: billSiteCode,
            };
        } else if (result.STATUS === "E" && result.MATCHING) {
            billTo1 = billTo425.data.SITE_USE_ID
                ? billTo425.data.SITE_USE_ID
                : billTo425.data.MATCHING[0].SITE_USE_ID;
            billSiteCode = billTo425.data.MATCHING[0].SITE_CODE;

            billAddress425 = {
                address1: billTo425.data.MATCHING[0].ADDRESS1,
                address2: billTo425.data.MATCHING[0].ADDRESS2,
                address3: billTo425.data.MATCHING[0].ADDRESS3,
                city: billTo425.data.MATCHING[0].CITY,
                state: billTo425.data.MATCHING[0].STATE,
                pincode: billTo425.data.MATCHING[0].POSTAL_CODE,
                gst: billTo425.data.MATCHING[0].GST_NO,
                siteUseId: billTo425.data.MATCHING[0].SITE_USE_ID,
                siteCode: billTo425.data.MATCHING[0].SITE_CODE,
            };
        }
        // billTo1 = billTo425.data.SITE_USE_ID ? billTo425.data.SITE_USE_ID : billTo425.data.MATCHING[0].SITE_USE_ID;
    } catch (error) {
        console.log(error);
        console.log(error?.response?.data);
        console.log("erpBillAddress");
        const structuredError = {
            message: "Temporary service outage. Please try again later.",
            //originalError: error,
            responseData: error?.response?.data,
            requestPayload: billAddress, // This is the payload you sent
            configData: error?.response?.config?.data, // This is what you're trying to save
            timestamp: new Date().toISOString()
        };

        throw structuredError;
        //throw "Temporary service outage. Please try again later.";
    }

    console.log("billTo1", billTo1);
    return { billToId: billTo1, billSiteCode, billAddress425, };
};

const erpAddress = async (req, dataValue, type, ebsAccountNo, _id) => {
    console.log("erAddress-called Bulk");
    let SiteCode = await generateSiteCode(dataValue.city);
    let erp_Address = {
        ACCOUNT_NUMBER: ebsAccountNo,
        // SITE_CODE: dataValue.siteCode,
        SITE_CODE: SiteCode,
        ADDRESS1: removeQuotes(dataValue.address1),
        ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
        ADDRESS3: removeQuotes(dataValue.address3) || "-",
        CITY: dataValue.city,
        STATE: dataValue.state,
        POSTAL_CODE: dataValue.pincode || dataValue.pinCode,
        SITE_USE_CODE: type,
        ORG_ID: "425",
        GST_NO: dataValue.gst || "UNREGISTERED",
        COUNTRY_CODE: "IN",
    };
    console.log("SiteCode", SiteCode)

    console.log("erp_Address Payload", erp_Address)
    let addressTo425;
    let result, siteUseId;
    let erpAddress425;

    try {
        addressTo425 = await apiCall(erp_Address);
        console.log("erp_Address", addressTo425);
        result = addressTo425.data;

        if (result.STATUS === "S") {
            siteUseId = addressTo425.data.SITE_USE_ID
                ? addressTo425.data.SITE_USE_ID
                : addressTo425.data.MATCHING[0].SITE_USE_ID;
            erpAddress425 = {
                address1: dataValue.address1,
                address2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
                address3: dataValue.address3,
                city: dataValue.city,
                state: dataValue.state,
                pincode: dataValue.pincode || dataValue.pinCode,
                gst: dataValue.gst || "UNREGISTERED",
                siteUseId: addressTo425.data.SITE_USE_ID,
                siteCode: SiteCode,
            };
        } else if (result.STATUS === "E" && result.MATCHING) {
            siteUseId = addressTo425.data.SITE_USE_ID
                ? addressTo425.data.SITE_USE_ID
                : addressTo425.data.MATCHING[0].SITE_USE_ID;
            SiteCode = addressTo425.data.MATCHING[0].SITE_CODE;

            erpAddress425 = {
                address1: addressTo425.data.MATCHING[0].ADDRESS1,
                address2: addressTo425.data.MATCHING[0].ADDRESS2,
                address3: addressTo425.data.MATCHING[0].ADDRESS3,
                city: addressTo425.data.MATCHING[0].CITY,
                state: addressTo425.data.MATCHING[0].STATE,
                pincode: addressTo425.data.MATCHING[0].POSTAL_CODE,
                gst: addressTo425.data.MATCHING[0].GST_NO || "UNREGISTERED",
                siteUseId: addressTo425.data.MATCHING[0].SITE_USE_ID,
                siteCode: addressTo425.data.MATCHING[0].SITE_CODE,
            };
        }
        // billTo1 = addressTo425.data.SITE_USE_ID ? addressTo425.data.SITE_USE_ID : addressTo425.data.MATCHING[0].SITE_USE_ID;
    } catch (error) {
        console.log(error);
        console.log(error?.response?.data);
        console.log("erpAddress");
        const structuredError = {
            message: "Temporary service outage. Please try again later.",
            status: "Error",
            //originalError: error,
            responseData: error?.response?.data,
            requestPayload: erp_Address,
            configData: error?.response?.config?.data,
            timestamp: new Date().toISOString()
        };

        throw structuredError;
        //throw "Temporary service outage. Please try again later.";
    }

    console.log("siteUseId", siteUseId);
    return { siteUseId, SiteCode, erpAddress425, };
};

const get_gst = async (stateCode, panNo) => {
    console.log("==== get_gst called ====");

    //let shipToGST = "UNREGISTERED";
    let shipToGSTs = [];

    try {
        /* const stateCodeDetails = await axios.post(
            `${process.env.APP_PATH_URL}/onesify/auth/api/v1/get-city`,
            { state },
            { httpsAgent }
        );

        const stateCode = stateCodeDetails?.data?.stateCode;
        console.log("stateCodeDetails:", stateCodeDetails.data);

        if (!stateCode) {
            console.warn("State code not found, skipping GST lookup.");
            return "UNREGISTERED";
        } */

        const gstPayload = {
            Org_Code: "60002",
            SecretKey: "hgnfds87r94hrfiosef8984o59",
            ServiceCode: "GSP",
            consent: "y",
            reason: "For KYC of User",
            PAN_Number: panNo,
            state_code: stateCode,
        };

        console.log("gstPayload:", gstPayload);

        const gstData = await axios.post(
            `${process.env.APP_PATH}/kyc_live/eAPI/TAX_API/GST_Search_with_PAN`,
            gstPayload,
            { httpsAgent }
        );

        /* const gstin = gstData?.data?.data?.[0]?.gstin;
        console.log("gstin:", gstin);
    
        if (gstin) {
          shipToGST = gstin;
        } else {
          console.warn("gstin not found, defaulting to UNREGISTERED");
        } */
        const allGstEntries = gstData?.data?.data || [];
        console.log("Total GST Entries:", allGstEntries.length);

        if (allGstEntries.length === 0) {
            console.warn("No GSTIN records found, returning []");
            return [];
        }

        const activeEntries = allGstEntries.filter(
            (entry) => entry?.data?.sts?.toUpperCase() === "ACTIVE"
        );

        if (activeEntries.length > 0) {
            shipToGSTs = activeEntries.map((entry) => entry.gstin);
            console.log("Active GSTINs found:", shipToGSTs);
        } else {
            shipToGSTs = allGstEntries.map((entry) => entry.gstin);
            console.warn("No ACTIVE GSTINs found, returning all:", shipToGSTs);
        }
    } catch (error) {
        console.error("get_gst error:", error.message || error);
    }

    return shipToGSTs;
};
async function validateGST({
    type,
    dataGst,
    oracleGst,
    state,
    dataId,
    skippedRecords,
    errorCountRef
}) {
    console.log("==== validateGST called ====")
    const gstval = ["UNREGISTERED", null, undefined, "", "-"];

    const isOracleGstInvalid = !oracleGst || gstval.includes(oracleGst);

    if (isOracleGstInvalid && dataGst) {
        const gstOrPan = dataGst.trim().toUpperCase();

        const gstRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
        const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

        let isValid = false;
        let panNo = null;

        if (gstRegex.test(gstOrPan)) {
            isValid = true;
            panNo = gstOrPan.substring(2, 12);
        }
        else if (panRegex.test(gstOrPan)) {
            isValid = true;
            panNo = gstOrPan;
        }

        if (!isValid) {
            console.log("GST/PAN format invalid, skipping GST lookup.");
            await db.collection("bulk_routeramc").updateOne(
                { _id: dataId },
                {
                    $set: {
                        isOrderSuccess: false,
                        reason: `${type} GST Invalid GST: ${gstOrPan}`,
                        updatedDate: new Date()
                    }
                }
            );

            skippedRecords.push({ _id: dataId, reason: `${type} GST Invalid` });
            errorCountRef.count++;
            return false;
        }

        const stateCodeDetails = await axios.post(
            `${process.env.APP_PATH_URL}/onesify/auth/api/v1/get-city`,
            { state },
            { httpsAgent }
        );

        const stateCode = stateCodeDetails?.data?.stateCode;
        console.log("stateCodeDetails:", stateCodeDetails.data);

        if (!stateCode) {
            console.warn("State code not found, skipping GST lookup.");
            await db.collection("bulk_routeramc").updateOne(
                { _id: dataId },
                {
                    $set: {
                        isOrderSuccess: false,
                        reason: `${type} GST Invalid - State Code Not Found`,
                        updatedDate: new Date()
                    }
                }
            );
            skippedRecords.push({ _id: dataId, reason: `${type} GST Invalid - State Code Not Found` });
            errorCountRef.count++;
            return false;
        }

        const gstValidate = await get_gst(stateCode, panNo);
        const norm = (val) => (val || "").toString().trim().toUpperCase();

        if (
            !gstValidate ||
            gstValidate === "UNREGISTERED" ||
            (Array.isArray(gstValidate) && gstValidate.length === 0)
        ) {
            await db.collection("bulk_routeramc").updateOne(
                { _id: dataId },
                {
                    $set: {
                        isOrderSuccess: false,
                        reason: `${type} GST Invalid GST: ${dataGst}`,
                        updatedDate: new Date()
                    }
                }
            );

            skippedRecords.push({ _id: dataId, reason: `${type} GST Invalid GST: ${dataGst}` });
            errorCountRef.count++;
            return false;
        }

        const gstArray = Array.isArray(gstValidate) ? gstValidate : [gstValidate];

        const matchFound = gstArray.some(
            (gst) => norm(gst) === norm(dataGst)
        );

        if (!matchFound) {
            await db.collection("bulk_routeramc").updateOne(
                { _id: dataId },
                {
                    $set: {
                        isOrderSuccess: false,
                        reason: `${type} GST Mismatch`,
                        updatedDate: new Date()
                    }
                }
            );

            skippedRecords.push({ _id: dataId, reason: `${type} GST Mismatch` });
            errorCountRef.count++;
            return false;
        }
    }

    return true;
}
async function validateAndSyncErpAddress(req, data, db_inData, oracleData, db) {
    console.log("cust address view  called")
    const oracleDb = await oracledb.getConnection(dbConfig);
    const siteTypes = [
        {
            type: "BILL_TO",
            siteCode: oracleData.BILL_LOCATION,
            siteUseId: oracleData.BILL_TO_ID,
            addressInfo: db_inData.billingAddress,
            errorMsg: "Bill GST Invalid",
            targetPath: "billingAddress.billAddress425",
            isNoGstDecl: !!db_inData.billingAddress.isBillinGst
        },
        {
            type: "SHIP_TO",
            siteCode: oracleData.SITE_CODE,
            siteUseId: oracleData.SHIP_TO_ID,
            addressInfo: db_inData.shippingAddress,
            errorMsg: "Ship GST Invalid",
            targetPath: "shippingAddress.shipAddress425",
            isNoGstDecl: !!db_inData.shippingAddress.isShippinGst
        }
    ];

    let gstFailed = false;
    let message = "";
    let skippedRecords = [];
    let errorCount = 0;

    for (const site of siteTypes) {
        const addressQuery = `
            SELECT * 
            FROM apps.sify_cpq_cust_address_v@BI2APPS 
            WHERE account_number = '${oracleData.CUSTOMER_CODE}'
                AND site_use_code = '${site.type}'
                AND site_code = '${site.siteCode}'
                AND site_use_id = '${site.siteUseId}'
                AND org_id = '425'
        `;
        console.log(`${site.type} Query:`, addressQuery);

        const addressData = await oracleDb.execute(addressQuery, [], {
            outFormat: oracledb.OUT_FORMAT_OBJECT,
        });

        const address = addressData.rows[0];
        console.log(`${site.type} Address:`, address);

        if (!address) {
            console.log(`${site.type}: No siteCode Address found in ERP Cust Address View`);
            const erpResponse = await erpAddress(
                req,
                site.addressInfo,
                site.type,
                db_inData.ebsAccountNo,
                data._id,
            );
            console.log(`${site.type} erpResponse:`, erpResponse);
            if (erpResponse.status === "Error") {
                await db.collection("bulk_routeramc").updateOne(
                    { _id: data._id },
                    {
                        $set: {
                            isOrderSuccess: false, reason: site.errorMsg + "Erp insert error", erpErrorDetails: erpResponse.responseData || null,
                            updatedDate: new Date()
                        }
                    }
                )
                skippedRecords.push({ _id: data._id, reason: site.errorMsg + "Erp insert error" });
                errorCount++;
                gstFailed = true;
                message = site.errorMsg + "Erp insert error";
                continue;
            } else {
                if (site.type === "BILL_TO") {
                    db_inData.billingAddress.billAddress425 = erpResponse.erpAddress425;
                    db_inData.billingAddress.billAddress425.siteUseId = erpResponse.siteUseId;
                    db_inData.billingAddress.billAddress425.siteCode = erpResponse.SiteCode;
                } else {
                    db_inData.shippingAddress.shipAddress425 = erpResponse.erpAddress425;
                    db_inData.shippingAddress.shipAddress425.siteUseId = erpResponse.siteUseId;
                    db_inData.shippingAddress.shipAddress425.siteCode = erpResponse.SiteCode;
                }
            }
        } else {
            console.log(`${site.type}: SiteCode Address found`);
            if (!site.isNoGstDecl) {
                const erpGst = address.GST_NO ? address.GST_NO.trim().toUpperCase() : "";
                const dataGst = site.addressInfo.gst ? site.addressInfo.gst.trim().toUpperCase() : "";
                //error messge includ gst nu also 
                if (data.gst !== "UNREGISTERED") {
                    if (!erpGst || ["", "UNREGISTERED", "-"].includes(erpGst) || erpGst !== dataGst) {
                        await db.collection("bulk_routeramc").updateOne(
                            { _id: data._id },
                            { $set: { isOrderSuccess: false, reason: `${site.errorMsg} GST:${erpGst || dataGst}`, updatedDate: new Date() } }
                        )
                        skippedRecords.push({ _id: data._id, reason: `${site.errorMsg} GST:${erpGst || dataGst}` });
                        errorCount++;
                        gstFailed = true;
                        message = site.errorMsg;
                        continue;
                    }
                }

            }

            console.log(`${site.type}: GST matched successfully`);
        }
    }

    await oracleDb.close();
    return {
        success: !gstFailed,
        status: gstFailed ? "Error" : "Success",
        message: message,
        skippedRecords: skippedRecords,
        errorCount: errorCount
    };
}

async function processNoGstDocument(fileBaseName) {
    const folderPaths = [
        path.join(__dirname, "../uploads/router_nogst"),
        path.join(__dirname, "../uploads/no_gst")
    ];
    console.log("fileBaseName==1", fileBaseName);

    fileBaseName = fileBaseName.trim();

    const extensions = ["pdf", "jpg", "jpeg", "png"];
    let sourceFile = null;
    let sourceExt = null;

    outer:
    for (const folderPath of folderPaths) {
        for (const ext of extensions) {
            const lower = path.join(folderPath, `${fileBaseName}.${ext}`);
            const upper = path.join(folderPath, `${fileBaseName}.${ext.toUpperCase()}`);

            if (fs.existsSync(lower)) {
                sourceFile = lower;
                sourceExt = ext;
                break outer;
            }

            if (fs.existsSync(upper)) {
                sourceFile = upper;
                sourceExt = ext;
                break outer;
            }
        }
    }

    if (!sourceFile) {
        console.log("No Source File Found for", fileBaseName);
        return null;
    }

    console.log("Source Found:", sourceFile);

    if (sourceExt === "pdf") return `${fileBaseName}.pdf`;

    const imageBuffer = fs.readFileSync(sourceFile);
    const pdfDoc = await PDFDocument.create();

    const header = imageBuffer.slice(0, 8).toString("hex");
    const image = header.startsWith("ffd8")
        ? await pdfDoc.embedJpg(imageBuffer)
        : await pdfDoc.embedPng(imageBuffer);

    const page = pdfDoc.addPage([image.width, image.height]);
    page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });

    const pdfBytes = await pdfDoc.save();
    const finalPDFPath = path.join(path.dirname(sourceFile), `${fileBaseName}.pdf`);
    fs.writeFileSync(finalPDFPath, pdfBytes);

    console.log("PDF Created:", finalPDFPath);
    return `${fileBaseName}.pdf`;
}

function getNoGstFileNames() {
    const folderPath = path.join(__dirname, "../uploads/router_nogst");
    const folderPath1 = path.join(__dirname, "../uploads/no_gst");
    try {
        const files = fs.readdirSync(folderPath).concat(fs.readdirSync(folderPath1));
        return files.map(file => path.parse(file).name);
    } catch (error) {
        console.error("Error reading folder:", error);
        return [];
    }
}
function parseNoGstFileNames(fileNames) {
    return fileNames.map(name => {
        const parts = name.split("-");

        return {
            ebs: parts[0],
            states: parts
                .slice(1)
                .map(s =>
                    s
                        .toString()
                        .trim()
                        .toUpperCase()
                        .replace(/\s+/g, "")
                ),
            originalName: name
        };
    });
}
function findDeclaration(parsedFiles, ebs, state) {
    const normState = state
        ? state.toString().trim().toUpperCase().replace(/\s+/g, "")
        : "";

    return parsedFiles.find(f =>
        f.ebs === ebs && f.states.includes(normState)
    );
}

exports.postBulk_routeramc = async (req, res) => {
    try {
        const dbConfig = {
            user: process.env.ORACAL_USERNAME,
            password: process.env.ORACAL_PASSWORD,
            connectString: process.env.ORACAL_CONNECTIONSTRING,
        };
        const oracleDb = await oracledb.getConnection(dbConfig);


        const bulkData = await db.collection("bulk_routeramc").find({
            isOrderSuccess: { $ne: true },
            isActive: true,
            "PointA_linkId": { $ne: "surrendered" }

        }).toArray();
        console.log("bulkData.length", bulkData.length)

        if (!bulkData || bulkData.length === 0) {
            return res.status(200).json({
                success: false,
                message: 'No unprocessed data found in bulk_routeramc collection'
            });
        }

        let successCount = 0;
        let succesRecords = [];
        let errorCount = 0;
        const skippedRecords = [];
        const errors = [];

        for (const data of bulkData) {
            try {
                const pointALinkId = data["PointA_linkId"]?.trim()
                const managedNocLinkId = data["ManagedNoc_linkId"]?.trim()
                const hasNumber = str => /\d/.test(str);

                let linkid = "";
                let isPointA = false;
                if (hasNumber(pointALinkId)) {
                    linkid = String(pointALinkId).trim();
                    isPointA = true;
                } else if (hasNumber(managedNocLinkId)) {
                    linkid = String(managedNocLinkId).trim();
                    isPointA = false;
                }

                const requiredFields = {
                    ebsAccountNo: data.ebsAccountNo?.trim(),
                    companyName: data.companyName?.trim(),
                    linkId: linkid,
                    serial_number: data.serial_number?.trim(),
                    router: data["Router_model"]?.trim() || "",
                    name: data.name?.trim(),
                    email: data.email?.trim()
                };
                console.log("requiredFields", requiredFields)
                const missingFields = Object.entries(requiredFields)
                    .filter(([key, value]) => !value || String(value).trim() === '')
                    .map(([key]) => key);

                if (missingFields.length > 0) {
                    await db.collection("bulk_routeramc").updateOne(
                        { _id: data._id }, { $set: { isOrderSuccess: false, reason: `Missing fields`, updatedDate: new Date() } }
                    );
                    skippedRecords.push({ _id: data._id, reason: `Missing fields: ${missingFields.join(', ')}` });
                    errorCount++;
                    continue;
                }

                const exist_serial = await RouterAmc.findOne({
                    "pairDetails.proposedDetails.serial_number": requiredFields.serial_number,
                    isActive: true
                });
                if (exist_serial) {
                    await db.collection("bulk_routeramc").updateOne(
                        { _id: data._id }, { $set: { isOrderSuccess: false, reason: `Serial number already exist`, updatedDate: new Date() } }
                    );
                    skippedRecords.push({ _id: data._id, reason: `Serial number already exist` });
                    errorCount++;
                    continue;
                }

                const amcQuory = `select * from APPS.sify_consol_link_inv_V@BI2APPS where link_id ='${linkid}'`;
                const outData = await oracleDb.execute(amcQuory, [], {
                    outFormat: oracledb.OUT_FORMAT_OBJECT,
                });
                const oracleData = outData.rows[0];
                console.log("ormdata_Count", oracleData)
                if (!oracleData) {
                    await db.collection("bulk_routeramc").updateOne(
                        { _id: data._id }, { $set: { isOrderSuccess: false, reason: `ERP Data undifind`, updatedDate: new Date() } }
                    );
                    skippedRecords.push({ _id: data._id, reason: `ERP Data undifind` });
                    errorCount++;
                    continue;
                }

                if (!oracleData.CUSTOMER_NAME?.trim().toUpperCase().endsWith('-NSE')) {
                    await db.collection("bulk_routeramc").updateOne(
                        { _id: data._id },
                        { $set: { isOrderSuccess: false, reason: `Customer is not an NSE customer`, updatedDate: new Date() } }
                    )
                    skippedRecords.push({ _id: data._id, reason: `Customer is not an NSE customer` });
                    errorCount++;
                    continue;
                }

                if (data.ebsAccountNo !== oracleData.CUSTOMER_CODE || linkid !== oracleData.LINK_ID) {
                    console.log("ERP Data and XL Data mismatch: ebsAccountNo or LinkId do not match")
                    await db.collection("bulk_routeramc").updateOne(
                        { _id: data._id },
                        {
                            $set: {
                                isOrderSuccess: false, reason: `ERP Data and XL Data mismatch: XL-ebsAccountNo=${data.ebsAccountNo}, ERP-ebsAccountNo=${oracleData.CUSTOMER_CODE}, XL-LinkId=${linkid}, ERP-LinkId=${oracleData.LINK_ID}`, updatedDate: new Date()
                            }
                        }
                    )
                    skippedRecords.push({ _id: data._id, reason: `ERP Data and XL Data mismatch: ebsAccountNo or LinkId do not match` });
                    errorCount++;
                    continue;
                }

                const gstval = ["UNREGISTERED", null, undefined, "", "-"];

                const isDataShipGstInvalid = !data.ship_gst || gstval.includes(data.ship_gst);
                const isOracleShipGstInvalid = !oracleData.SHIP_GSTN_NO || gstval.includes(oracleData.SHIP_GSTN_NO);

                const isDataBillGstInvalid = !data.bill_gst || gstval.includes(data.bill_gst);
                const isOracleBillGstInvalid = !oracleData.BILL_GSTN_NO || gstval.includes(oracleData.BILL_GSTN_NO);

                if (isOracleShipGstInvalid && isDataShipGstInvalid === false) {
                    const shipResult = await validateGST({
                        type: "Ship",
                        dataGst: data.ship_gst,
                        oracleGst: oracleData.SHIP_GSTN_NO,
                        state: oracleData.SHIP_STATE,
                        dataId: data._id,
                        skippedRecords,
                        errorCountRef: { count: errorCount }
                    });
                    if (!shipResult) continue;
                }
                if (isOracleBillGstInvalid && isDataBillGstInvalid === false) {
                    const billResult = await validateGST({
                        type: "Bill",
                        dataGst: data.bill_gst,
                        oracleGst: oracleData.BILL_GSTN_NO,
                        state: oracleData.BILL_STATE,
                        dataId: data._id,
                        skippedRecords,
                        errorCountRef: { count: errorCount }
                    });
                    if (!billResult) continue;
                }

                /* let isNoDeclaration = false;
                let noGstFilePath = null; */

                const ebs = requiredFields.ebsAccountNo;
                const shipState = oracleData.SHIP_STATE;
                const billState = oracleData.BILL_STATE;

                const noGstFileNames = await getNoGstFileNames();
                console.log("noGstFileNames", noGstFileNames)

                const parsedNoGstFiles = parseNoGstFileNames(noGstFileNames);
                console.log("parsedNoGstFiles", parsedNoGstFiles)
                console.log(" ebs, shipState, billState", ebs, shipState, billState)

                const shipDecl = findDeclaration(parsedNoGstFiles, ebs, shipState);
                const billDecl = findDeclaration(parsedNoGstFiles, ebs, billState);
                console.log("shipDecl", shipDecl, "billDecl", billDecl)

                let isShip_nodecl = false;
                let isBill_nodecl = false;
                let isShip_path = null;
                let isBill_path = null;

                const loadAddressRow = async (siteUseId, siteCode) => {
                    const custAddressQuery = `SELECT *
                                                    FROM apps.sify_cpq_cust_address_v@BI2APPS
                                                    WHERE account_number = '${oracleData.CUSTOMER_CODE}'
                                                    AND site_use_id = '${siteUseId}'
                                                    AND org_id = '425'
                                                    AND site_code = '${siteCode}'`;
                    console.log("custAddressQuery", custAddressQuery)
                    const outData = await oracleDb.execute(custAddressQuery, [], {
                        outFormat: oracledb.OUT_FORMAT_OBJECT,
                    });
                    return outData.rows?.[0];
                };

                /* ship gst invalid */
                if (isDataShipGstInvalid && isOracleShipGstInvalid) {
                    if (shipDecl) {
                        isShip_nodecl = true;
                        isShip_path = await processNoGstDocument(shipDecl.originalName);
                    } else {
                        const shipAddressRow = await loadAddressRow(oracleData.SHIP_TO_ID, oracleData.SITE_CODE);
                        console.log("shipAddressRow", shipAddressRow)
                        if (shipAddressRow?.GST_NO && !gstval.includes(shipAddressRow.GST_NO)) {
                            oracleData.SHIP_GSTN_NO = shipAddressRow.GST_NO;
                        } else if (data.gst !== "UNREGISTERED") {
                            await db.collection("bulk_routeramc").updateOne(
                                { _id: data._id },
                                { $set: { isOrderSuccess: false, reason: `Ship GST Invalid - No Declaration (${shipState})`, updatedDate: new Date() } }
                            );
                            skippedRecords.push({ _id: data._id, reason: `Ship GST Invalid - No Declaration (${shipState})` });
                            errorCount++;
                            continue;
                        }
                    }
                }
                console.log("isDataShipGstInvalid", isDataShipGstInvalid, "isOracleShipGstInvalid", isOracleShipGstInvalid)
                console.log("isShip_path", isShip_path)

                /* bill gst invalid */
                if (isDataBillGstInvalid && isOracleBillGstInvalid) {
                    if (billDecl) {
                        isBill_nodecl = true;
                        isBill_path = await processNoGstDocument(billDecl.originalName);
                    } else {
                        const billAddressRow = await loadAddressRow(oracleData.BILL_TO_ID, oracleData.BILL_LOCATION);
                        console.log("billAddressRow", billAddressRow)
                        if (billAddressRow?.GST_NO && !gstval.includes(billAddressRow.GST_NO)) {
                            oracleData.BILL_GSTN_NO = billAddressRow.GST_NO;
                        } else if (data.gst !== "UNREGISTERED") {
                            await db.collection("bulk_routeramc").updateOne(
                                { _id: data._id },
                                { $set: { isOrderSuccess: false, reason: `Bill GST Invalid - No Declaration (${billState})`, updatedDate: new Date() } }
                            );
                            skippedRecords.push({ _id: data._id, reason: `Bill GST Invalid - No Declaration (${billState})` });
                            errorCount++;
                            continue;
                        }
                    }
                }
                console.log("isDataBillGstInvalid", isDataBillGstInvalid, "isOracleBillGstInvalid", isOracleBillGstInvalid)
                console.log("isBill_path", isBill_path)


                console.log(
                    "No-GST check",
                    {
                        ebs, recordId: data._id, shipState, billState, shipMatched: !!shipDecl, billMatched: !!billDecl, shipPdf: isShip_path, billPdf: isBill_path
                    }
                );


                if (oracleData) {
                    /* if (data.ebsAccountNo !== oracleData.CUSTOMER_CODE || linkid !== oracleData.LINK_ID) {
                        console.log("ERP Data and XL Data mismatch: ebsAccountNo or LinkId do not match")
                        await db.collection("bulk_routeramc").updateOne(
                            { _id: data._id },
                            { $set: { isOrderSuccess: false, reason: "ERP Data and XL Data mismatch: ebsAccountNo or LinkId do not match", updatedDate: new Date() } }
                        )
                        skippedRecords.push({ _id: data._id, reason: `ERP Data and XL Data mismatch: ebsAccountNo or LinkId do not match` });
                        errorCount++;
                        continue;
                    } */
                    const routers = await db.collection("newprice").find({
                        desc: {
                            $regex: /ISR/i
                        }/* ,
                        sheet: data.sheet */
                    }).toArray();

                    const otcAmount = routers[0].arc || 0;
                    const arcAmount = routers[0].otc || 2;

                    const text = data.email?.trim();
                    const match = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:com|in)/);
                    const firstEmail = match ? match[0] : null;

                    /* const router_price = await db.collection("newprice").findOne({
                        desc: "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)",
                        //desc: { $regex: /CISCO|Managed/i }
                    }) */
                    const cleanCustomerName = (oracleData.CUSTOMER_NAME || "")
                        .replace(/\s*[-–—]\s*NSE\s*$/i, "")
                        .trim();

                    console.log("gst:", Array.isArray(gstval), " &&", gstval.includes(oracleData.SHIP_GSTN_NO)
                        , "?", data.ship_gst
                        , ":", oracleData.SHIP_GSTN_NO)
                    const db_inData = {
                        //reqId: reqId,
                        noOfLink: "single",
                        companyId: data.companyId || "",
                        ebsAccountNo: oracleData.CUSTOMER_CODE,
                        companyName: cleanCustomerName,
                        linkId: linkid,
                        billingAddress: {
                            billToId: oracleData.BILL_TO_ID,
                            siteCode: oracleData.BILL_LOCATION,
                            address: oracleData.BILL_TO_ADDRESS,
                            address1: oracleData.BILL_ADDRESS1,
                            address2: oracleData.BILL_ADDRESS2,
                            address3: oracleData.BILL_ADDRESS3,
                            address4: oracleData.BILL_ADDRESS4,
                            city: oracleData.BILL_CITY,
                            state: oracleData.BILL_STATE,
                            pinCode: oracleData.BILL_POSTAL_CODE,
                            gst: Array.isArray(gstval) && gstval.includes(oracleData.BILL_GSTN_NO)
                                ? data.bill_gst || "UNREGISTERED"
                                : oracleData.BILL_GSTN_NO,
                            ...(isBill_nodecl && {
                                gstDoc: isBill_path,
                                isBillinGst: true
                            }),
                            billAddress425: {
                                address1: oracleData.BILL_ADDRESS1,
                                address2: oracleData.BILL_ADDRESS2,
                                address3: oracleData.BILL_ADDRESS3,
                                city: oracleData.BILL_CITY,
                                state: oracleData.BILL_STATE,
                                pincode: oracleData.BILL_POSTAL_CODE,
                                gst: Array.isArray(gstval) && gstval.includes(oracleData.BILL_GSTN_NO)
                                    ? data.bill_gst || "UNREGISTERED"
                                    : oracleData.BILL_GSTN_NO,
                                siteUseId: oracleData.BILL_TO_ID,
                                siteCode: oracleData.BILL_LOCATION,
                            }
                        },
                        shippingAddress: {
                            siteCode: oracleData.SITE_CODE,
                            shipToId: oracleData.SHIP_TO_ID,
                            address: oracleData.SHIP_TO_ADDRESS,
                            address1: oracleData.SHIP_ADDRESS1,
                            address2: oracleData.SHIP_ADDRESS2,
                            address3: oracleData.SHIP_ADDRESS3,
                            address4: oracleData.SHIP_ADDRESS4,
                            city: oracleData.SHIP_CITY,
                            state: oracleData.SHIP_STATE,
                            pinCode: oracleData.SHIP_POSTAL_CODE,
                            gst: Array.isArray(gstval) && gstval.includes(oracleData.SHIP_GSTN_NO)
                                ? data.ship_gst || "UNREGISTERED"
                                : oracleData.SHIP_GSTN_NO,
                            ...(isShip_nodecl && {
                                gstDoc: isShip_path,
                                isShippinGst: true
                            }),
                            shipAddress425: {
                                address1: oracleData.SHIP_ADDRESS1,
                                address2: oracleData.SHIP_ADDRESS2,
                                address3: oracleData.SHIP_ADDRESS3,
                                city: oracleData.SHIP_CITY,
                                state: oracleData.SHIP_STATE,
                                pincode: oracleData.SHIP_POSTAL_CODE,
                                gst: Array.isArray(gstval) && gstval.includes(oracleData.SHIP_GSTN_NO)
                                    ? data.ship_gst || "UNREGISTERED"
                                    : oracleData.SHIP_GSTN_NO,
                                siteUseId: oracleData.SHIP_TO_ID,
                                siteCode: oracleData.SITE_CODE,
                            }
                        },
                        pairDetails: [
                            {
                                type: "pair1",
                                provisionType: "New-Link",
                                proposedDetails: {
                                    linkId: oracleData.LINK_ID,
                                    router_type: data["Router_model"].trim() === "Cisco ISR 4321"
                                        ? "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                        : "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)",
                                    arc: arcAmount,
                                    isPointA: isPointA,
                                    serial_number: data.serial_number?.trim(),

                                    pointA_linkId: data["PointA_linkId"]?.trim() || "",
                                    managedNoc_linkId: data["ManagedNoc_linkId"]?.trim() || "",
                                }
                            }
                        ],

                        name: data.name?.trim(),
                        email: firstEmail,

                        isActive: true,
                        totalOtc: 0,
                        totalArc: arcAmount,
                        totalPrice: arcAmount,
                        total_stl_Price: 0,
                        total_sdsl_Price: arcAmount,
                        status: "Draft",

                        request_date: new Date(),
                        createdDate: new Date(),
                        quoteType: "routerAmc",
                        orderType: "bulkOrders",
                    }

                    // ERP 
                    /*  let erpbill425;
                     try {
                         erpbill425 = await erpBillAddress(req, db_inData.billingAddress, data.ebsAccountNo, data._id);
                         db_inData.billingAddress.billAddress425 = erpbill425.billAddress425;
                         console.log("erpbill425===", erpbill425)
                     } catch (error) {
                         const reason = error || error?.response?.data?.MESSAGE || "ERP Shipping failed";
 
                         console.log("error===>", error);
                         console.log(`ERP billing error for record ${data._id}:`, reason);
                         await db.collection("bulk_routeramc").updateOne(
                             { _id: data._id },
                             { $set: { isOrderSuccess: false, reason: reason, updatedDate: new Date() } }
                         );
 
                         skippedRecords.push({ _id: data._id, reason: reason });
                         errorCount++;
                         continue;
                     }
 
 
                     let erpship425;
                     try {
                         erpship425 = await erpshipAddress(req, db_inData.shippingAddress, data.ebsAccountNo, data._id);
                         db_inData.shippingAddress.shipAddress425 = erpship425.shipAddress425;
                     } catch (error) {
                         const reason = error || error?.response?.data?.MESSAGE || "ERP Shipping failed";
 
                         console.log("error===>", error);
                         console.log(`ERP shipping error for record ${data._id}:`, reason);
                         await db.collection("bulk_routeramc").updateOne(
                             { _id: data._id },
                             { $set: { isOrderSuccess: false, reason: reason, updatedDate: new Date() } }
                         );
                         skippedRecords.push({ _id: data._id, reason: reason });
                         errorCount++;
                         continue;
                     } */
                    /*  if (!gstval && oracleData) {
                         console.log("cust address view  called")
                         const oracleDb = await oracledb.getConnection(dbConfig);
                         const siteTypes = [
                             {
                                 type: "BILL_TO",
                                 siteCode: oracleData.BILL_LOCATION,
                                 siteUseId: oracleData.BILL_TO_ID,
                                 addressInfo: db_inData.billingAddress,
                                 errorMsg: "Bill GST Invalid",
                                 targetPath: "billingAddress.billAddress425"
                             },
                             {
                                 type: "SHIP_TO",
                                 siteCode: oracleData.SHIP_LOCATION,
                                 siteUseId: oracleData.SHIP_TO_ID,
                                 addressInfo: db_inData.shippingAddress,
                                 errorMsg: "Ship GST Invalid",
                                 targetPath: "shippingAddress.shipAddress425"
                             }
                         ];
 
                         let gstFailed = false;
                         for (const site of siteTypes) {
                             const addressQuery = `
                                 SELECT * 
                                 FROM apps.sify_cpq_cust_address_v@BI2APPS 
                                 WHERE account_number = '${oracleData.CUSTOMER_CODE}'
                                     AND site_use_code = '${site.type}'
                                     AND site_code = '${site.siteCode}'
                                     AND site_use_id = '${site.siteUseId}'
                                     AND org_id = '425'
                             `;
                             console.log(`${site.type} Query:`, addressQuery);
 
                             const addressData = await oracleDb.execute(addressQuery, [], {
                                 outFormat: oracledb.OUT_FORMAT_OBJECT,
                             });
 
                             const address = addressData.rows[0];
                             console.log(`${site.type} Address:`, address);
 
                             if (!address) {
                                 console.log(`${site.type}: No site found in ERP`);
                                 const erpResponse = await erpAddress(
                                     req,
                                     site.addressInfo,
                                     site.type,
                                     db_inData.ebsAccountNo,
                                     data._id,
                                 );
                                 console.log(`${site.type} erpResponse:`, erpResponse);
                                 if (erpResponse.status === "Error") {
                                     await db.collection("bulk_routeramc").updateOne(
                                         { _id: data._id },
                                         {
                                             $set: {
                                                 isOrderSuccess: false, reason: site.errorMsg + "Erp insert error", erpErrorDetails: erpResponse.responseData || null,
                                                 updatedDate: new Date()
                                             }
                                         }
                                     )
                                     skippedRecords.push({ _id: data._id, reason: site.errorMsg + "Erp insert error" });
                                     errorCount++;
                                     gstFailed = true;
                                     continue;
                                 } else {
                                     if (site.type === "BILL_TO") {
                                         db_inData.billingAddress.billAddress425 = erpResponse.erpAddress425;
                                         db_inData.billingAddress.billAddress425.siteUseId = erpResponse.siteUseId;
                                         db_inData.billingAddress.billAddress425.siteCode = erpResponse.SiteCode;
                                     } else {
                                         db_inData.shippingAddress.shipAddress425 = erpResponse.erpAddress425;
                                         db_inData.shippingAddress.shipAddress425.siteUseId = erpResponse.siteUseId;
                                         db_inData.shippingAddress.shipAddress425.siteCode = erpResponse.SiteCode;
                                     }
                                 }
                             } else {
                                 if (
                                     !address.GST_NO ||
                                     address.GST_NO.trim().toUpperCase() !== site.addressInfo.gst.trim().toUpperCase() ||
                                     ["", "UNREGISTERED", "-", null, undefined].includes(address.GST_NO.trim().toUpperCase())
                                 ) {
                                     await db.collection("bulk_routeramc").updateOne(
                                         { _id: data._id },
                                         { $set: { isOrderSuccess: false, reason: site.errorMsg, updatedDate: new Date() } }
                                     )
                                     skippedRecords.push({ _id: data._id, reason: site.errorMsg });
                                     errorCount++;
                                     gstFailed = true;
                                     continue;
                                 }
 
                                 console.log(`${site.type}: GST matched successfully`);
                             }
                         }
 
                         if (gstFailed) continue;
                         console.log("Both BILL_TO and SHIP_TO validations done successfully");
                     } */
                    console.log("gst val", gstval)
                    if (oracleData) {
                        const requiredBillingFields = [
                            /* "BILL_GSTN_NO", */ /* "BILL_POSTAL_CODE", */ "BILL_LOCATION", "BILL_TO_ID", "BILL_CITY", "BILL_STATE"
                        ];
                        const requiredShippingFields = [
                            /* "SHIP_GSTN_NO", */ /* "SHIP_POSTAL_CODE", */ "SITE_CODE", "SHIP_TO_ID", "SHIP_CITY", "SHIP_STATE"
                        ];
                        const requiredPincodes = ["BILL_POSTAL_CODE", "SHIP_POSTAL_CODE"];
                        const findMissingFields = (obj, fields) =>
                            fields.filter(field => {
                                const value = obj?.[field];
                                return !value || value === "" || value === null || value === undefined || value === "UNREGISTERED" || value === "-";
                            });
                        const missingBilling = findMissingFields(oracleData, requiredBillingFields);
                        const missingShipping = findMissingFields(oracleData, requiredShippingFields);
                        const missingPincodes = findMissingFields(oracleData, requiredPincodes);

                        if (missingPincodes.length > 0) {
                            console.log("Missing Pincode Fields checking started for", missingPincodes);

                            let ship_pin = null, bill_pin = null;

                            if (missingPincodes.includes("BILL_POSTAL_CODE")) {
                                const billAddressRow = await loadAddressRow(oracleData.BILL_TO_ID, oracleData.BILL_LOCATION);
                                console.log("billAddressRow", billAddressRow)
                                if (billAddressRow?.POSTAL_CODE) {
                                    bill_pin = billAddressRow.POSTAL_CODE
                                    db_inData.billingAddress.pinCode = billAddressRow.POSTAL_CODE;
                                    if (db_inData.billingAddress.billAddress425) {
                                        db_inData.billingAddress.billAddress425.pincode = billAddressRow.POSTAL_CODE;
                                    }
                                    console.log("Updated BILL_POSTAL_CODE from ERP address view");
                                } else if (data.bill_pin) {
                                    bill_pin = data.bill_pin;
                                    db_inData.billingAddress.pinCode = data.bill_pin;
                                    if (db_inData.billingAddress.billAddress425) {
                                        db_inData.billingAddress.billAddress425.pincode = data.bill_pin;
                                    }
                                    console.log("Updated BILL_POSTAL_CODE from excel sheet");
                                }

                            }

                            if (missingPincodes.includes("SHIP_POSTAL_CODE")) {
                                const shipAddressRow = await loadAddressRow(oracleData.SHIP_TO_ID, oracleData.SITE_CODE);
                                console.log("shipAddressRow", shipAddressRow)
                                if (shipAddressRow?.POSTAL_CODE) {
                                    ship_pin = shipAddressRow.POSTAL_CODE
                                    db_inData.shippingAddress.pinCode = shipAddressRow.POSTAL_CODE;
                                    if (db_inData.shippingAddress.shipAddress425) {
                                        db_inData.shippingAddress.shipAddress425.pincode = shipAddressRow.POSTAL_CODE;
                                    }
                                    console.log("Updated SHIP_POSTAL_CODE from ERP address view");
                                } else if (data.ship_pin) {
                                    ship_pin = data.ship_pin;
                                    db_inData.shippingAddress.pinCode = data.ship_pin;
                                    if (db_inData.shippingAddress.shipAddress425) {
                                        db_inData.shippingAddress.shipAddress425.pincode = data.ship_pin;
                                    }
                                    console.log("Updated SHIP_POSTAL_CODE from excel sheet");
                                }
                            }

                            const stillMissingPincodes = [];
                            if (missingPincodes.includes("BILL_POSTAL_CODE") && !bill_pin) {
                                stillMissingPincodes.push("BILL_POSTAL_CODE");
                            }
                            if (missingPincodes.includes("SHIP_POSTAL_CODE") && !ship_pin) {
                                stillMissingPincodes.push("SHIP_POSTAL_CODE");
                            }

                            if (stillMissingPincodes.length > 0) {
                                await db.collection("bulk_routeramc").updateOne(
                                    { _id: data._id },
                                    {
                                        $set: {
                                            isOrderSuccess: false,
                                            reason: `Missing Pincode Fields: ${stillMissingPincodes.join(", ")}`,
                                            updatedDate: new Date()
                                        }
                                    }
                                );
                                skippedRecords.push({ _id: data._id, reason: `Missing Pincode Fields: ${stillMissingPincodes.join(", ")}` });
                                errorCount++;
                                continue;
                            }
                        }
                        if (missingBilling.length > 0 || missingShipping.length > 0) {
                            console.log("Missing Billing or Shipping Fields checking failed");
                            const reasonParts = [];
                            if (missingBilling.length > 0) {
                                reasonParts.push(`Missing Billing Fields: ${missingBilling.join(", ")}`);
                            }
                            if (missingShipping.length > 0) {
                                reasonParts.push(`Missing Shipping Fields: ${missingShipping.join(", ")}`);
                            }
                            await db.collection("bulk_routeramc").updateOne(
                                { _id: data._id },
                                {
                                    $set: {
                                        isOrderSuccess: false, reason: reasonParts.join(", "), updatedDate: new Date()
                                    }
                                }
                            );
                            skippedRecords.push({ _id: data._id, reason: reasonParts.join(", ") });
                            errorCount++;
                            continue;

                        } else {
                            const gstValid = await validateAndSyncErpAddress(req, data, db_inData, oracleData, db);
                            print("validateAndSyncErpAddress", gstValid)
                            if (gstValid.status === "Error") {
                                skippedRecords.push(...gstValid.skippedRecords);
                                errorCount += gstValid.errorCount || 1;
                                skippedRecords.push({ _id: data._id, reason: gstValid.message });
                                continue;
                            }
                        }
                    }

                    const updatedReqIdDoc = await networkDB.collection("reqids").findOneAndUpdate(
                        { id: "req_id" }, { $inc: { reqId: 1 } }
                    );
                    const reqId = updatedReqIdDoc.reqId;

                    const poDate = data.poDate || moment().format("DD-MMM-YY").toUpperCase();
                    const poReferenceNo = data.poReferenceNo || `PO-${reqId}`;

                    const poDeatils = {
                        poReferenceNo: poReferenceNo,
                        poDate: poDate,
                        //ISOpoDate: poDate.toISOString(),
                        isDefault: true
                    }

                    const savedRecord = new RouterAmc({ ...db_inData, reqId, poDeatils });
                    await savedRecord.save();

                    console.log("savedRecord", savedRecord)

                    await RouterAmc.findOneAndUpdate(
                        { reqId: savedRecord.reqId },
                        {
                            $set: {
                                "isOrderSuccess": true,
                                "status": "Awaiting Submission",
                            }
                        }
                    );
                    await db.collection("bulk_routeramc").updateOne(
                        { _id: data._id },
                        {
                            $set: {
                                isOrderSuccess: true,
                                processedDate: new Date(),
                                reqId: reqId
                            }
                        }
                    );
                    const reqiddetailslogs = await networkDB.collection("reqiddetailslogs").insertOne({
                        reqId: savedRecord.reqId,
                        customerCode: savedRecord.ebsAccountNo,
                        customerName: savedRecord.companyName,
                        product: "NSE",
                        sub_product: "Router AMC",
                        orderType: "bulkOrders",
                        createdAt: new Date(),
                    })
                    succesRecords.push({ _id: data._id, reqId: reqId });
                    console.log(`Successfully processed record ${data._id} with reqId: ${reqId}`);
                    successCount++;
                }
            } catch (error) {
                console.error('Transaction Error:', error);
                skippedRecords.push({ _id: data._id, reason: error.message });
                errorCount++;
            }
        }

        res.status(200).json({
            success: true,
            message: 'Bulk processing completed',
            stats: {
                totalRecords: bulkData.length,
                processedSuccessfully: successCount,
                failed: errorCount,
                skippedRecords: skippedRecords.length,
            },
            succesRecords: succesRecords,
            skippedRecords: skippedRecords,
            errors: errors.length > 0 ? errors : undefined
        });
    } catch (error) {
        console.error('Transaction Error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to process bulk data',
            error: error.message,
            stack: process.env.NODE_ENV === 'dev' ? error.stack : undefined
        });
    }
};
exports.send_mail_to_routeramc = async (refId, name, email, to, cc = [], linkId, req, res) => {
    console.log("Starting email sending process with parameters:", { refId, name, email, to, cc, });

    try {
        const quoteref = await RouterAmc.findOne({ _id: refId });
        if (!quoteref) {
            return { status: "Error", message: "ReferenceId not found" }
        }

        console.log("originalId", quoteref.pairDetails[0].proposedDetails.linkId)
        console.log("linkId", linkId)
        console.log("refId", refId)
        if (quoteref.pairDetails[0].proposedDetails.linkId !== linkId && quoteref._id !== refId) {
            return res
                .status(200)
                .send({ status: "Error", message: "The customer's Request ID does not match the request" });
        }

        const { reqId } = quoteref;

        const existingQuote = await RouterAmc.findOne({ _id: refId });
        if (existingQuote.status !== "Awaiting Signature") {
            return { status: "Error", message: "Your Order has been already Placed." };
        }

        if (to.length === 0) {
            throw new Error("Error: Missing 'to' field data");
        }

        const toArray = to.map(item => {
            if (!item.mail && !item.email) {
                throw new Error("Recipient email is required");
            }
            return {
                mail: item.mail || item.email,
                name: item.name || "Recipient"
            };
        });

        const ccArray = cc.map(item => {
            if (!item.mail && !item.email) {
                throw new Error("CC recipient email is required");
            }
            return {
                mail: item.mail || item.email,
                name: item.name || "CC Recipient"
            };
        });

        const toEmails = toArray.map(item => item.mail).filter(Boolean);
        const ccEmails = ccArray.map(item => item.mail).filter(Boolean);

        if (toEmails.length === 0) {
            throw new Error("No valid recipient emails found");
        }

        const quote = await RouterAmc.findOne({ reqId });
        if (!quote) {
            throw new Error(`No quote found for reqId: ${reqId}`);
        }

        const docuSignUrl = `${process.env.APP_PATH}/onesify/nse/router_amc/routerAmc_Share_and_sign/${reqId}/${encodeURIComponent(toArray[0].name)}/${encodeURIComponent(toArray[0].mail)}`;
        const docuSignUrlForCc = `${process.env.APP_PATH}/onesify/nse/router_amc/get_sign_doc/po-so-${refId}`;
        const currentYear = new Date().getFullYear();

        const subject = "Sign the Enclosed Document - Sify";

        const html = `<html>
        <head>
            <title>pTOp Template</title>
        </head>
        <body>
            <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747;font-family:'Myriad Pro', sans-serif" width="100%">
                <br/>
                <table align="center" border="0" cellpadding="0" cellspacing="0" width="70%" bgcolor="white">
                    <tbody>
                        <tr style="border: none; background-color: #ffffff; height: 40px; color:white; padding-bottom: 20px; text-align: left;">
                            <td height="50px" align="left">
                                <a href="" style="border: 0; text-decoration:none;">
                                    <!--[if mso]>
                                    <table width="50%"><tr><td><img width="200" src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; width: 207px; border: 0; text-decoration:none; vertical-align: baseline;"></td></tr></table>
                                    <div style="display:none"><![endif]-->
                                    <!--[if !mso]>-->
                                        <img src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; min-width: 50px; max-width: 207px; border: 0; text-decoration:none; vertical-align: baseline;">
                                    <!--<![endif]-->
                                </a>
                                <hr/>
                            </td>
                        </tr>
                        <tr style="display: inline-block;">
                            <td style="border: none; background-color: white; padding-left: 25px; padding-right: 25px;">
                                <p>Dear <span style="font-size: 18px; color: #0E3346;">${to[0].name}</span></p>
                                <!-- <p>The user ${name} from the company ${quote.companyName} has shared the document for your signature.</p>  -->
                                <p>The user Payal Govind Pradhan <!--${name}--> from the company SIFY TECHNOLOGIES LIMITED <!--${quote.companyName}--> has shared the document for your signature.</p>
                                <br/>
                            </td>
                        </tr>
                        <!-- Green Card -->
                        <tr style="display: inline-block;">
                            <td style="height: 150px; width: 100%; padding-left: 25px; padding-right: 25px; border: none; background-color: white;">
                                <!--[if mso]>
                                    <table style="width: 100%; height: 100px; background: #E9EBEC; padding: 25px; box-sizing: border-box; border-radius: 5px; color: #FFF;">
                                        <tr>
                                            <td style="border-radius: 2px; text-align: left;">
                                                <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${docuSignUrl}" style="background-color: #E9EBEC; color: #FFFFFF; padding: 20px; margin: 50px; padding-left: 50px; border-radius: 5px;">
                                                    <w:anchorlock/>
                                                    <center style="background-color: #0E3346; border: none; border-radius: 5px; font-family: 'Myriad Pro', sans-serif; color: #fff; padding: 15px 32px; text-align: center; text-decoration: none; display: inline-block; font-size: 16px; margin: 20px 0px; cursor: pointer;">Click Here to Sign</center>
                                                </v:roundrect>
                                            </td>
                                        </tr>
                                    </table>
                                <![endif]-->
                                <!--[if !mso]>-->
                                    <table style="width: 100%; height: 100px; background: #E9EBEC; padding: 15px; border-radius: 5px; box-sizing: border-box; color: #FFF;">
                                        <tr>
                                            <td style="border-radius: 2px; text-align: left;">
                                                <a href="${docuSignUrl}" target="_blank" style="background-color: #0E3346; border: none; border-radius: 5px; font-family: 'Myriad Pro', sans-serif; color: #fff; padding: 15px 32px; text-align: center; text-decoration: none; display: inline-block; font-size: 16px; margin: 20px 0px; cursor: pointer;">
                                                    Click Here to Sign
                                                </a>
                                            </td>
                                        </tr>
                                    </table>
                                <!--<![endif]-->
                                <h4>(or)</h4>
                                <p style="margin-bottom: 0px;">Click the link</p>
                                <p>
                                    <a href="${docuSignUrl}" class="link">${process.env.APP_PATH}</a>
                                </p>
                                <br>
                                <p class="bestRegards">Best Regards,</p>
                                <p>Sify Team</p>
                                <p><a href="mailto:online.sales@sifycorp.com" target="_blank" class="link">online.sales@sifycorp.com</a></p>
                                <br>
                                <p>If you do not recognize this activity or did not initiate the request, report to the above email id.</p>
                                <br>
                            </td>
                        </tr>
                        <tr style="display: inline-block;">
                            <td style="height: 150px; padding: 20px; border: none; background-color: white;">
                                <h4>Headquarters</h4>
                                <p>II Floor, TIDEL Park,<br/> No.4, Rajiv Gandhi Salai, Taramani,<br/> Chennai - 600 113, India</p>
                                <br>
                            </td>
                        </tr>
                        <td style="font-size:16px; line-height:18px; color:#0A2134;" valign="top" align="center">
                            <p>This is an auto generated mail. Please do not reply.<br> ©  ${currentYear} Sify Technologies Limited. All Rights Reserved.</p>
                        </td>
                        </tr>
                    </tbody>
                </table>
                <br/>
                </div>
        </body>
       </html>`;
        const subjectForCc = "The Enclosed Document - Sify";

        const htmlForCc = `<html>
        <head>
            <title>ILL Purchase Order</title>
        </head>
        <body>
            <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747;font-family:'Myriad Pro', sans-serif" width="100%">
                <br/>
                <table align="center" border="0" cellpadding="0" cellspacing="0"
                    width="70%" bgcolor="white" >
                    <tbody>
                        <tr style="border: none;
                        background-color: #ffffff;
                        height: 40px;
                        color:white;
                        padding-bottom: 20px;
                        text-align: left;">
                            <td height="50px" align="left">
                            <a href="" style="border: 0; text-decoration:none;">
                                    <!--[if mso]>
                                    <table width="50%"><tr><td><img width="200" src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; width: 207px; border: 0; text-decoration:none; vertical-align: baseline;"></td></tr></table>
                                        <div style="display:none">
                                        <![endif]-->
                                        <!--[if mso]>
                                        </div>
                                    <![endif]-->
                                    <!--[if !mso]>-->
                                        <img  src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; min-width: 50px; max-width: 207px; border: 0; text-decoration:none; vertical-align: baseline;">
                                    <!--<![endif]-->
                                </a>
                                <hr/>
                            </td>
                        </tr>
                        <tr style="display: inline-block;">
                            <td style="
                            border: none;
                            background-color: white;
                            padding-left: 25px;
                            padding-right: 25px;">
                                <p>Dear <span style="font-size: 18px; color: #0E3346;">${to[0].name}</span></p>
                                <p>The user Payal Govind Pradhan <!--${name}--> from the company SIFY TECHNOLOGIES LIMITED <!--${quote.companyName}--> has shared the document.</p>
                                <br/>
                            </td>
                        </tr>
        
                        <!-- Green Card -->
                        <tr style="display: inline-block;">
                            <td style="height: 150px;
                                    width: 100%;
                                    padding-left: 25px;
                                    padding-right: 25px;
                                    border: none;
                                    background-color: white;">
                                    <!--[if mso]>
                                        <table style="width: 100%;
                                        height: 100px;
                                        background: #E9EBEC;
                                        padding: 25px;
                                        box-sizing: border-box;
                                        border-radius: 5px;
                                        color: #FFF;">
                                            <tr>
                                                <td style="border-radius: 2px; text-align: left;">
                                                    <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${docuSignUrlForCc}" style="background-color: #E9EBEC;
            ">                                          color: #FFFFFF;
                                                        padding: 20px;
                                                        margin: 50px;
                                                        padding-left: 50px;
                                                        border-radius: 5px;
                                                    <w:anchorlock/>
                                                    <center style="background-color: #0E3346;
                                                        border: none;
                                                        border-radius: 5px;
                                                        font-family: 'Myriad Pro', sans-serif;
                                                        color: #fff;
                                                        padding: 15px 32px;
                                                        text-align: center;
                                                        text-decoration: none;
                                                        display: inline-block;
                                                        font-size: 16px;
                                                        margin: 20px 0px;
                                                        cursor: pointer;">Click Here to View</center>
                                                    </v:roundrect>
                                                </td>
                                            </tr>
                                        </table>
                                <![endif]-->
                                <!--[if !mso]>-->
                                    <table style="width: 100%;
                                        height: 100px;
                                        background: #E9EBEC;
                                        padding: 15px;
                                        border-radius: 5px;
                                        box-sizing: border-box;
                                        color: #FFF;">
                                        <tr>
                                            <td style="border-radius: 2px; text-align: left;">
                                                <a href="${docuSignUrlForCc}" target="_blank" style="background-color: #0E3346;
                                                            border: none;
                                                            border-radius: 5px;
                                                            font-family: 'Myriad Pro', sans-serif;
                                                            color: #fff;
                                                            padding: 15px 32px;
                                                            text-align: center;
                                                            text-decoration: none;
                                                            display: inline-block;
                                                            font-size: 16px;
                                                            margin: 20px 0px;
                                                            cursor: pointer;">
                                                    Click Here to View
                                                </a>
                                            </td>
                                        </tr>
                                    </table>
                                <!--<![endif]-->
                                <h4>(or)</h4>
                                <p style="margin-bottom: 0px;">Click the link</p>
                                <p>
                                <a href="${docuSignUrlForCc}" class="link">${process.env.APP_PATH}</a>
                                </p>
                                <br>
                                <p class="bestRegards">Best Regards,</p>
                                <p>Sify Team</p>
                                <p><a href="mailto:online.sales@sifycorp.com" target="_blank" class="link">online.sales@sifycorp.com</a>
                                </p>
                                <br>
                                <p>If you do not recognize this activity or did not initiate the request, report to the above email id.</p>
                                <br>
                            </td>
                        </tr>
                        <tr style="display: inline-block;">
                            <td style="height: 150px;
                                    padding: 20px;
                                    border: none;
                                    background-color: white;">
                                    <h4>Headquarters</h4>
                                    <p>II Floor, TIDEL Park,<br/>
                                    No.4, Rajiv Gandhi Salai, Taramani,<br/>
                                    Chennai - 600 113, India</p>
                                    <br>
                            </td>
                        </tr>
                        <td style="
                                font-size:16px; line-height:18px;
                                color:#0A2134;" valign="top" align="center">
                                <p>This is an auto generated mail. Please do not reply.<br>
                                    ©  ${currentYear}
         Sify Technologies Limited. All Rights Reserved.</p>
                            </td>
                        </tr>
                </tbody>
                </table>
                <br/>
                </div>
        </body>
       </html>`;

        const RETRIES = 5;
        const BASE_DELAY_MS = 1000;

        const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

        const sendEmailWithRetry = async () => {
            let lastError = null;

            for (let attempt = 0; attempt < RETRIES; attempt++) {
                try {
                    console.log(`Attempt ${attempt + 1} to send email...`);

                    const sendMailResult = await common.send_mail(
                        toEmails,
                        [],
                        subject,
                        html,
                        null
                    );

                    let sendMailToCcResult = { success: true };
                    if (ccEmails.length > 0) {
                        sendMailToCcResult = await common.send_mail(
                            ccEmails,
                            [],
                            subjectForCc,
                            htmlForCc,
                            null
                        );
                    }

                    if (!sendMailResult.success || !sendMailToCcResult.success) {
                        throw new Error(sendMailResult.error || sendMailToCcResult.error);
                    }
                    console.log("sendMailResult", sendMailResult)
                    return sendMailResult;

                } catch (error) {
                    lastError = error;
                    console.error(`Attempt ${attempt + 1} failed:`, error.message);

                    if (attempt < RETRIES - 1) {
                        const waitTime = BASE_DELAY_MS * Math.pow(2, attempt);
                        console.log(`Waiting ${waitTime}ms before next attempt...`);
                        await delay(waitTime);
                    }
                }
            }
            throw lastError || new Error("All attempts to send email failed");
        };

        try {
            const sendMailResult = await sendEmailWithRetry();
            await RouterAmc.findOneAndUpdate(
                { reqId },
                {
                    $set: { order_sharedDate: new Date() },
                    $push: {
                        mailDetails: {
                            data: { to: toArray, cc: ccArray },
                            date: moment().format("DD-MM-YYYY h:mm A")
                        }
                    }
                }
            );

            const mailLog = {
                reqId,
                status: "Success",
                data: { to: toArray, cc: ccArray },
                product: existingQuote.quoteType,
                messageId: sendMailResult.messageId,
                date: moment().format("DD-MM-YYYY h:mm A"),
            };

            await db.collection("mailToSignLogs").insertOne(mailLog);
            logger.info(`Email sent successfully for reqId: ${reqId}`);

            return { status: "Success" };

        } catch (emailError) {
            console.error("Email sending failed after retries:", emailError);

            const errorLog = {
                reqId,
                status: "Failed",
                data: { to: toArray, cc: ccArray },
                product: existingQuote.quoteType,
                error: emailError.message,
                stack: emailError.stack,
                date: moment().format("DD-MM-YYYY h:mm A"),
            };

            await db.collection("mailToSignLogs").insertOne(errorLog);
            try {
                errorMail.errorMail(reqId, req, res);
            } catch (mailErr) {
                console.error("Failed to send error email:", mailErr);
            }
            logger.error(`Email failed for reqId: ${reqId}`);

            return {
                status: "Error",
                message: "Failed to send email after multiple attempts",
                error: emailError.message
            };
        }

    } catch (error) {
        console.error("Error in send_mail_to_sign:", error);
        //next(error);
    }
};
exports.send_mail_to_sign = async (req, res, next) => {
    console.log("first");
    const { to = [], cc = [], refId, linkId } = req.body;
    console.log("req.body", req.body);
    console.log("req.body.firstName", req.body.firstName)
    console.log("req.firstName", req.firstName)
    console.log("req.body.name", req.body.name)
    //const { refId } = req.body;

    const quoteref = await RouterAmc.findOne({ _id: refId });
    if (!quoteref) {
        return res
            .status(200)
            .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { reqId } = quoteref;

    const originalId = await RouterAmc.findOne({ _id: refId });
    console.log("originalId", originalId.pairDetails[0].proposedDetails.linkId, originalId._id)
    console.log("linkId", linkId)
    console.log("refId", refId)
    if (originalId.pairDetails[0].proposedDetails.linkId !== linkId && originalId._id !== refId) {
        return res
            .status(200)
            .send({ status: "Error", message: "The customer's Request ID does not match the request" });
    }
    const date = new Date();

    try {
        const existingQuote = await RouterAmc.findOne({ _id: refId });
        if (
            existingQuote.status === "Awaiting Signature"
        ) {
            if (to.length === 0) {
                throw new Error("Error: Missing 'to' field data");
            }

            if (!reqId) {
                throw new Error("Error: Missing reqId");
            }

            const quote = await RouterAmc.findOne({ reqId });
            console.log("Quote:", quote);

            const quoteStatus = await RouterAmc.findOneAndUpdate(
                { reqId },
                { $set: { order_sharedDate: date } },
                { new: true }
            );
            console.log("order_sharedDate", quoteStatus);

            if (!quote) {
                throw new Error(`No quote found for reqId: ${reqId}`);
            }

            const toArray = to.map((item) => item.mail);
            const ccArray = cc.map((item) => item.mail);
            const toArray1 = to.map(item => {
                if (!item.mail && !item.email) {
                    throw new Error("Recipient email is required");
                }
                return {
                    mail: item.mail || item.email,
                    name: item.name || "Recipient"
                };
            });

            /*  const ccArray1 = cc.map(item => {
                 if (!item.mail && !item.email) {
                     throw new Error("CC recipient email is required");
                 }
                 return {
                     mail: item.mail || item.email,
                     name: item.name || "CC Recipient"
                 };
             }); */
            console.log("toArray", toArray);
            console.log("ccArray", ccArray);
            const docuSignUrl = `${process.env.APP_PATH}/onesify/nse/router_amc/routerAmc_Share_and_sign/${reqId}/${encodeURIComponent(toArray1[0].name)}/${encodeURIComponent(toArray1[0].mail)}`;
            console.log("docuSignUrl", docuSignUrl);
            const docuSignUrlForCc = `${process.env.APP_PATH}/onesify/nse/router_amc/get_sign_doc/po-so-${refId}`;
            const currentYear = new Date().getFullYear();

            const subject = "Sign the Enclosed Document - Sify";

            const html = `<html>
        <head>
            <title>pTOp Template</title>
        </head>
        <body>
            <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747;font-family:'Myriad Pro', sans-serif" width="100%">
                <br/>
                <table align="center" border="0" cellpadding="0" cellspacing="0" width="70%" bgcolor="white">
                    <tbody>
                        <tr style="border: none; background-color: #ffffff; height: 40px; color:white; padding-bottom: 20px; text-align: left;">
                            <td height="50px" align="left">
                                <a href="" style="border: 0; text-decoration:none;">
                                    <!--[if mso]>
                                    <table width="50%"><tr><td><img width="200" src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; width: 207px; border: 0; text-decoration:none; vertical-align: baseline;"></td></tr></table>
                                    <div style="display:none"><![endif]-->
                                    <!--[if !mso]>-->
                                        <img src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; min-width: 50px; max-width: 207px; border: 0; text-decoration:none; vertical-align: baseline;">
                                    <!--<![endif]-->
                                </a>
                                <hr/>
                            </td>
                        </tr>
                        <tr style="display: inline-block;">
                            <td style="border: none; background-color: white; padding-left: 25px; padding-right: 25px;">
                                <p>Dear <span style="font-size: 18px; color: #0E3346;">${to[0].name}</span></p>
                                <!-- <p>The user ${req.firstName} ${req.lastName} from the company ${quote.companyName} has shared the document for your signature.</p>  -->
                                <p>The user ${req.body.name} from the company SIFY TECHNOLOGIES LIMITED has shared the document for your signature.</p>
                                <br/>
                            </td>
                        </tr>
                        <!-- Green Card -->
                        <tr style="display: inline-block;">
                            <td style="height: 150px; width: 100%; padding-left: 25px; padding-right: 25px; border: none; background-color: white;">
                                <!--[if mso]>
                                    <table style="width: 100%; height: 100px; background: #E9EBEC; padding: 25px; box-sizing: border-box; border-radius: 5px; color: #FFF;">
                                        <tr>
                                            <td style="border-radius: 2px; text-align: left;">
                                                <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${docuSignUrl}" style="background-color: #E9EBEC; color: #FFFFFF; padding: 20px; margin: 50px; padding-left: 50px; border-radius: 5px;">
                                                    <w:anchorlock/>
                                                    <center style="background-color: #0E3346; border: none; border-radius: 5px; font-family: 'Myriad Pro', sans-serif; color: #fff; padding: 15px 32px; text-align: center; text-decoration: none; display: inline-block; font-size: 16px; margin: 20px 0px; cursor: pointer;">Click Here to Sign</center>
                                                </v:roundrect>
                                            </td>
                                        </tr>
                                    </table>
                                <![endif]-->
                                <!--[if !mso]>-->
                                    <table style="width: 100%; height: 100px; background: #E9EBEC; padding: 15px; border-radius: 5px; box-sizing: border-box; color: #FFF;">
                                        <tr>
                                            <td style="border-radius: 2px; text-align: left;">
                                                <a href="${docuSignUrl}" target="_blank" style="background-color: #0E3346; border: none; border-radius: 5px; font-family: 'Myriad Pro', sans-serif; color: #fff; padding: 15px 32px; text-align: center; text-decoration: none; display: inline-block; font-size: 16px; margin: 20px 0px; cursor: pointer;">
                                                    Click Here to Sign
                                                </a>
                                            </td>
                                        </tr>
                                    </table>
                                <!--<![endif]-->
                                <h4>(or)</h4>
                                <p style="margin-bottom: 0px;">Click the link</p>
                                <p>
                                    <a href="${docuSignUrl}" class="link">${process.env.APP_PATH}</a>
                                </p>
                                <br>
                                <p class="bestRegards">Best Regards,</p>
                                <p>Sify Team</p>
                                <p><a href="mailto:online.sales@sifycorp.com" target="_blank" class="link">online.sales@sifycorp.com</a></p>
                                <br>
                                <p>If you do not recognize this activity or did not initiate the request, report to the above email id.</p>
                                <br>
                            </td>
                        </tr>
                        <tr style="display: inline-block;">
                            <td style="height: 150px; padding: 20px; border: none; background-color: white;">
                                <h4>Headquarters</h4>
                                <p>II Floor, TIDEL Park,<br/> No.4, Rajiv Gandhi Salai, Taramani,<br/> Chennai - 600 113, India</p>
                                <br>
                            </td>
                        </tr>
                        <td style="font-size:16px; line-height:18px; color:#0A2134;" valign="top" align="center">
                            <p>This is an auto generated mail. Please do not reply.<br> ©  ${currentYear} Sify Technologies Limited. All Rights Reserved.</p>
                        </td>
                        </tr>
                    </tbody>
                </table>
                <br/>
                </div>
        </body>
    </html>`;
            const subjectForCc = "The Enclosed Document - Sify";

            const htmlForCc = `<html>
        <head>
            <title>ILL Purchase Order</title>
        </head>
        <body>
            <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747;font-family:'Myriad Pro', sans-serif" width="100%">
                <br/>
                <table align="center" border="0" cellpadding="0" cellspacing="0"
                    width="70%" bgcolor="white" >
                    <tbody>
                        <tr style="border: none;
                        background-color: #ffffff;
                        height: 40px;
                        color:white;
                        padding-bottom: 20px;
                        text-align: left;">
                            <td height="50px" align="left">
                            <a href="" style="border: 0; text-decoration:none;">
                                    <!--[if mso]>
                                    <table width="50%"><tr><td><img width="200" src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; width: 207px; border: 0; text-decoration:none; vertical-align: baseline;"></td></tr></table>
                                        <div style="display:none">
                                        <![endif]-->
                                        <!--[if mso]>
                                        </div>
                                    <![endif]-->
                                    <!--[if !mso]>-->
                                        <img  src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; min-width: 50px; max-width: 207px; border: 0; text-decoration:none; vertical-align: baseline;">
                                    <!--<![endif]-->
                                </a>
                                <hr/>
                            </td>
                        </tr>
                        <tr style="display: inline-block;">
                            <td style="
                            border: none;
                            background-color: white;
                            padding-left: 25px;
                            padding-right: 25px;">
                                <p>Dear <span style="font-size: 18px; color: #0E3346;">${to[0].name}</span></p>
                                <p>The user ${quote.customerName} from the company SIFY TECHNOLOGIES LIMITED has shared the document.</p>
                                <br/>
                            </td>
                        </tr>
        
                        <!-- Green Card -->
                        <tr style="display: inline-block;">
                            <td style="height: 150px;
                                    width: 100%;
                                    padding-left: 25px;
                                    padding-right: 25px;
                                    border: none;
                                    background-color: white;">
                                    <!--[if mso]>
                                        <table style="width: 100%;
                                        height: 100px;
                                        background: #E9EBEC;
                                        padding: 25px;
                                        box-sizing: border-box;
                                        border-radius: 5px;
                                        color: #FFF;">
                                            <tr>
                                                <td style="border-radius: 2px; text-align: left;">
                                                    <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${docuSignUrlForCc}" style="background-color: #E9EBEC;
            ">                                          color: #FFFFFF;
                                                        padding: 20px;
                                                        margin: 50px;
                                                        padding-left: 50px;
                                                        border-radius: 5px;
                                                    <w:anchorlock/>
                                                    <center style="background-color: #0E3346;
                                                        border: none;
                                                        border-radius: 5px;
                                                        font-family: 'Myriad Pro', sans-serif;
                                                        color: #fff;
                                                        padding: 15px 32px;
                                                        text-align: center;
                                                        text-decoration: none;
                                                        display: inline-block;
                                                        font-size: 16px;
                                                        margin: 20px 0px;
                                                        cursor: pointer;">Click Here to View</center>
                                                    </v:roundrect>
                                                </td>
                                            </tr>
                                        </table>
                                <![endif]-->
                                <!--[if !mso]>-->
                                    <table style="width: 100%;
                                        height: 100px;
                                        background: #E9EBEC;
                                        padding: 15px;
                                        border-radius: 5px;
                                        box-sizing: border-box;
                                        color: #FFF;">
                                        <tr>
                                            <td style="border-radius: 2px; text-align: left;">
                                                <a href="${docuSignUrlForCc}" target="_blank" style="background-color: #0E3346;
                                                            border: none;
                                                            border-radius: 5px;
                                                            font-family: 'Myriad Pro', sans-serif;
                                                            color: #fff;
                                                            padding: 15px 32px;
                                                            text-align: center;
                                                            text-decoration: none;
                                                            display: inline-block;
                                                            font-size: 16px;
                                                            margin: 20px 0px;
                                                            cursor: pointer;">
                                                    Click Here to View
                                                </a>
                                            </td>
                                        </tr>
                                    </table>
                                <!--<![endif]-->
                                <h4>(or)</h4>
                                <p style="margin-bottom: 0px;">Click the link</p>
                                <p>
                                <a href="${docuSignUrlForCc}" class="link">${process.env.APP_PATH}</a>
                                </p>
                                <br>
                                <p class="bestRegards">Best Regards,</p>
                                <p>Sify Team</p>
                                <p><a href="mailto:online.sales@sifycorp.com" target="_blank" class="link">online.sales@sifycorp.com</a>
                                </p>
                                <br>
                                <p>If you do not recognize this activity or did not initiate the request, report to the above email id.</p>
                                <br>
                            </td>
                        </tr>
                        <tr style="display: inline-block;">
                            <td style="height: 150px;
                                    padding: 20px;
                                    border: none;
                                    background-color: white;">
                                    <h4>Headquarters</h4>
                                    <p>II Floor, TIDEL Park,<br/>
                                    No.4, Rajiv Gandhi Salai, Taramani,<br/>
                                    Chennai - 600 113, India</p>
                                    <br>
                            </td>
                        </tr>
                        <td style="
                                font-size:16px; line-height:18px;
                                color:#0A2134;" valign="top" align="center">
                                <p>This is an auto generated mail. Please do not reply.<br>
                                    ©  ${currentYear}
         Sify Technologies Limited. All Rights Reserved.</p>
                            </td>
                        </tr>
                </tbody>
                </table>
                <br/>
                </div>
        </body>
    </html>`;
            try {
                const EMAIL_TIMEOUT = 31000;
                const sendEmails = async () => {
                    const sendMailPromise =
                        common.send_mail(toArray, [], subject, html, (attachment = null));
                    const sendMailToCcPromise = ccArray.length > 0
                        ? common.send_mail(ccArray, [], subjectForCc, htmlForCc, (attachments = null))
                        : Promise.resolve({ success: true });

                    return Promise.all([sendMailPromise, sendMailToCcPromise]);
                };

                const [sendMailResult, sendMailToCcResult] = await Promise.race([
                    sendEmails(),
                    new Promise((_, reject) =>
                        setTimeout(() => reject(new Error("Email service timed out (504 Gateway Time-out)")), EMAIL_TIMEOUT)
                    )
                ]);

                if (!sendMailResult.success || !sendMailToCcResult.success) {
                    throw new Error(sendMailResult.error || sendMailToCcResult.error);
                }

                const update = await RouterAmc.findOneAndUpdate(
                    { reqId }, { $push: { "mailDetails": { data: req.body, date: moment().format("DD-MM-YYYY h:mm A"), }, }, },
                    { new: true }
                );

                const mailLog = {
                    reqId,
                    status: "Success",
                    data: req.body,
                    product: existingQuote.quoteType,
                    messageId: sendMailResult.messageId,
                    date: moment().format("DD-MM-YYYY h:mm A"),
                };

                await db.collection("mailToSignLogs").insertOne(mailLog);
                logger.info(`Email sent successfully for reqId: ${reqId}`);

                return res.json({ status: "Success" });

            } catch (emailError) {
                console.error("Email sending failed:", emailError);

                const isTimeout = /(504|timeout)/i.test(emailError.message);
                const errorType = isTimeout ? "Timeout" : "ServiceError";

                const errorLog = {
                    reqId,
                    status: "Pending",
                    data: req.body,
                    product: existingQuote.quoteType,
                    errorType,
                    error: emailError.message,
                    stack: emailError.stack,
                    date: moment().format("DD-MM-YYYY h:mm A"),
                };

                await db.collection("mailToSignLogs").insertOne(errorLog);
                logger.error(`Email failed for reqId: ${reqId} - ${errorType}`);

                /*  const userMessage = isTimeout
                   ? "Email service timed out. You will receive the document shortly."
                   : "Temporary service outage. Please try again later."; */

                /* return res.status(200).json({
                  status: "Error",
                  message: userMessage,
                  error: errorType,
                }); */
            }
        } else {
            return res
                .status(200)
                .send({ status: "Error", message: "Your Order has been already Placed." });
        }
    } catch (error) {
        console.error("Error in send_mail_to_sign:", error);
        next(error);
    }
};
exports.routerAmc_Share_and_sign = async (req, res, next) => {
    console.log("first");
    try {
        const reqId = req.params.reqId;
        const name = req.params.name;
        const mail = req.params.mail;
        //const { refId } = req.body;
        const quoteref = await RouterAmc.findOne({ reqId });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { _id: refId } = quoteref;
        let docuSignPayload = {
            name: name,
            email: mail,
            filePath: `${process.env.APP_PATH}/onesify/nse/router_amc/get_sign_doc/po-so-${refId}`,
            service: "NSE-ROUTER",
        };
        console.log("fdefdefasdfdfsdv");

        const docuSignApi = await axios.post(
            `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/get-jwt-token/NseRouter-SO-${reqId}`,
            docuSignPayload,
            { httpsAgent }
        );

        console.log(docuSignApi);
        const docuSignUrl = docuSignApi.data.data;

        res.redirect(docuSignUrl);
    } catch (error) {
        next(error);
    }
};

exports.get_po_doc = async (req, res, next) => {
    const fileName = req.params.refId;
    try {
        if (!fileName) {
            throw new Error("Missing Parameter");
        }
        //const reqID = fileName.match(/\d+/g).join("");
        const reqID = fileName.split("po-so-")[1];
        console.log(`Request ID: ${reqID}`);

        // const { refId } = req.body;
        const quoteref = await RouterAmc.findOne({ _id: reqID });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quoteref;

        let docs = await RouterAmc.findOne({ reqId, isActive: true }).lean();
        const currentYear = new Date().getFullYear();

        if (!docs) {
            throw new Error("Request ID not found");
        }

        let pairCount = docs.pairDetails.length;
        console.log(pairCount);
        let templateFile;
        let quote;
        if (docs.noOfLink === "single") {
            console.log("first");
            if (docs.orderType === "bulkOrders") {
                templateFile = fs.readFileSync(
                    `${appRoot}/template/Pop_bulk_CAF_DOC_single.hbs`,
                    "utf-8"
                );
            } else {
                templateFile = fs.readFileSync(
                    `${appRoot}/template/Pop_CAF_DOC_single.hbs`,
                    "utf-8"
                );
            }
            let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            });
            quote = {
                ...docs,
                /*  poDeatils: docs.poDeatils.p2pLinks, */
                /* poDate, */
                currentYear,
                termsAndCondition: termsValue.terms,
                serviceProvider: docs.pairDetails[0].proposedDetails.provider,
            };
        } else if (
            docs.noOfLink == "dual" &&
            docs.pairDetails[0].proposedDetails.provider ===
            docs.pairDetails[1].proposedDetails.provider
        ) {
            console.log("dual");
            templateFile = fs.readFileSync(
                `${appRoot}/template/Modify_CAF_DOC_dual.hbs`,
                "utf-8"
            );
            let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            });

            quote = {
                ...docs,
                /*    poDeatils: docs.poDeatils.p2pLinks, */
                currentYear,
                termsAndCondition: termsValue.terms,
                serviceProvider: docs.pairDetails[0].proposedDetails.provider,

                /* billingPattern: docs.pairDetails[0].billingPattern,
                requiredBandwidth: docs.pairDetails[0].proposedDetails.requiredBandwidth, */
            };
        } else {
            console.log("dual term");
            templateFile = fs.readFileSync(
                `${appRoot}/template/Modify_CAF_DOC_dual_terms.hbs`,
                "utf-8"
            );
            let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            });
            let termsValue1 = await Terms.findOne({
                provider: docs.pairDetails[1].proposedDetails.provider,
            });
            quote = {
                ...docs,
                /*  poDeatils: docs.poDeatils.p2pLinks, */
                currentYear,
                termsAndCondition: termsValue.terms,
                termsAndCondition1: termsValue1.terms,
                serviceProvider: docs.pairDetails[0].proposedDetails.provider,
                serviceProvider1: docs.pairDetails[1].proposedDetails.provider,
            };
        }
        const template = handlebars.compile(templateFile);
        var serialNumber = 0;
        var linkSerialNumber = 0;
        handlebars.registerHelper("incSerial", function () {
            return ++serialNumber;
        });
        handlebars.registerHelper("linkSerialNumber", function () {
            return ++linkSerialNumber;
        });
        handlebars.registerHelper("now", function (data) {
            const currentTime = new Date().toLocaleTimeString("en-US", {
                hour12: true,
                hour: "numeric",
                minute: "numeric",
            });
            const formattedTime = currentTime.replace(/:\d+ /, " $&IST ");
            // const date = new Date().toLocaleDateString("en-GB").split("/").join(" - ");
            const time = formattedTime;

            const currentDate = moment().format("DD-MMM-YYYY");
            if (data === "date") {
                return currentDate;
            } else if (data === "endDate") {
                const currentDate = new Date();
                currentDate.setDate(currentDate.getDate() + 15);
                const formattedDate = currentDate
                    .toLocaleDateString("en-GB")
                    .split("/")
                    .join(" - ");

                return formattedDate;
            } else {
                return time;
            }
        });

        handlebars.registerHelper("loop", function (n, block) {
            let accum = "";
            for (let i = 0; i < n; ++i) {
                accum += block.fn(i);
            }
            return accum;
        });
        handlebars.registerHelper("dynamicProperty", function (obj, key) {
            return obj[key];
        });
        handlebars.registerHelper("dynamicCity", function (link) {
            const item = pointBDetail.find((item) => item.link === link);
            return item.city;
        });
        handlebars.registerHelper("dynamicDistance", function (link) {
            const item = pointBDetail.find((item) => item.link === link);
            return item.distance;
        });
        handlebars.registerHelper("concat", function (...args) {
            args.pop();
            return args.join("");
        });
        handlebars.registerHelper("toUpperCase", function (str) {
            return str?.toUpperCase();
        });
        handlebars.registerHelper('showGst', function (gstnNo) {
            return gstnNo && gstnNo !== "UNREGISTERED";
        });
        handlebars.registerHelper("neq", function (a, b, options) {
            if (a !== b) {
                return options.fn(this);
            } else {
                return options.inverse(this);
            }
        });
        handlebars.registerHelper('and', function () {
            return Array.prototype.slice.call(arguments).every(Boolean);
        });
        /* handlebars.registerHelper('neq', function(a, b) {
          return a !== b;
        }); */
        handlebars.registerHelper('formatGST', function (gstnNo) {
            return gstnNo && gstnNo !== "UNREGISTERED" ? `, GST No: ${gstnNo}` : "";
        });

        handlebars.registerHelper('displayGSTIfValid', function (gstnNo, options) {
            // Check if GST exists AND is not "UNREGISTERED"
            if (gstnNo && gstnNo !== "UNREGISTERED") {
                return options.fn(this); // Render the block content
            }
            return ""; // Return empty if invalid
        });
        handlebars.registerHelper('formatGST', function (gstnNo) {
            return gstnNo && gstnNo !== "UNREGISTERED" ? `, GST No: ${gstnNo}` : "";
        });
        console.log(quote);
        const htmlContent = template(quote);

        const browser = await puppeteer.launch({
            headless: true,
            args: ["--no-sandbox"],
        });
        const page = await browser.newPage();
        await page.setContent(htmlContent, { waitUntil: "networkidle0" });

        const pdfPath = `${appRoot}/uploads/po/${fileName}.pdf`;
        const pdfOptions = {
            path: pdfPath,
            format: "A4",
            preferCSSPageSize: true,
            printBackground: true,
        };

        await page.pdf(pdfOptions);
        await browser.close();

        const pdfBuffer = fs.readFileSync(pdfPath);
        res.contentType("application/pdf");
        res.send(pdfBuffer);
    } catch (error) {
        console.error("Error generating pricing document:", error);
        next(error);
    }
};
exports.get_sign_doc = async (req, res, next) => {
    const fileName = req.params.refId;

    try {
        if (!fileName) {
            throw new Error("Missing Parameter");
        }
        //const reqID = fileName.match(/\d+/g).join("");
        const reqID = fileName.split("po-so-")[1];
        console.log(`Request ID: ${reqID}`);
        // const { refId } = req.body;
        const quoteref = await RouterAmc.findOne({ _id: reqID });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quoteref;

        let docs = await RouterAmc.findOne({ reqId, isActive: true }).lean();
        let poDate = docs.poDeatils?.poDate
            ? moment(docs.poDeatils?.poDate).format("DD-MMM-YYYY")
            : moment().format("DD-MMM-YYYY");

        if (!docs) {
            throw new Error("Request ID not found");
        }

        let templateFile;
        let quote;
        const currentYear = new Date().getFullYear();

        if (docs.noOfLink === "single") {
            console.log("first");
            if (docs.orderType === "bulkOrders") {
                templateFile = fs.readFileSync(
                    `${appRoot}/template/RouterAmc_Po_Docu_single.hbs`,
                    "utf-8"
                );
            } else {
                templateFile = fs.readFileSync(
                    `${appRoot}/template/RouterAmc_Po_Docu_single.hbs`,
                    "utf-8"
                );
            }
            /* let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            }); */
            quote = {
                ...docs,
                poDate,
                currentYear,
                poDeatils: docs.poDeatils,
                provisionType: docs.pairDetails[0].provisionType,
                /*   billingAddress: docs.billingAddress.address,
                  shippingAddress: docs.shippingAddress.address, */
                pairDetails: docs.pairDetails
            }

        } else if (
            docs.noOfLink == "dual" &&
            docs.pairDetails[0].proposedDetails.provider ===
            docs.pairDetails[1].proposedDetails.provider
        ) {
            console.log("dual");
            templateFile = fs.readFileSync(
                `${appRoot}/template/Modify_Po_Docu_dual.hbs`,
                "utf-8"
            );
            let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            });

            quote = {
                ...docs,
                poDate,
                currentYear,
                poDeatils: docs.poDeatils.p2pLinks,
                termsAndCondition: termsValue.terms,
                serviceProvider: docs.pairDetails[0].proposedDetails.provider,
                provisionType: docs.pairDetails[0].provisionType,
                //pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}-GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`,
                pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}` +
                    (docs.pairDetails[0].currentDetails.billingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`
                        : ""),
                //pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`,
                pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}` +
                    (docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`
                        : ""),
                //pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`,
                pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}` +
                    (docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`
                        : "")
            };
        } else {
            console.log("dual term");
            templateFile = fs.readFileSync(
                `${appRoot}/template/Modify_Po_Docu_dual_terms.hbs`,
                "utf-8"
            );
            let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            });

            let termsValue1 = await Terms.findOne({
                provider: docs.pairDetails[1].proposedDetails.provider,
            });
            quote = {
                ...docs,
                poDate,
                currentYear,
                poDeatils: docs.poDeatils.p2pLinks,
                termsAndCondition: termsValue.terms,
                termsAndCondition1: termsValue1.terms,
                serviceProvider: docs.pairDetails[0].proposedDetails.provider,
                serviceProvider1: docs.pairDetails[1].proposedDetails.provider,
                provisionType: docs.pairDetails[0].provisionType,
                //pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}-GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`,
                //pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`,
                //pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`,
                pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}` +
                    (docs.pairDetails[0].currentDetails.billingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`
                        : ""),
                pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}` +
                    (docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`
                        : ""),
                pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}` +
                    (docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`
                        : ""),
            };
        }
        const template = handlebars.compile(templateFile);
        var serialNumber = 0;
        var linkSerialNumber = 0;
        handlebars.registerHelper('displayPairType', function (type) {
            if (type === 'pair1') return 'Pair 1';
            if (type === 'pair2') return 'Pair 2';
            return type;
        });
        handlebars.registerHelper("incSerial", function () {
            return ++serialNumber;
        });
        handlebars.registerHelper("linkSerialNumber", function () {
            return ++linkSerialNumber;
        });
        handlebars.registerHelper("now", function (data) {
            const currentTime = new Date().toLocaleTimeString("en-US", {
                hour12: true,
                hour: "numeric",
                minute: "numeric",
            });
            const formattedTime = currentTime.replace(/:\d+ /, " $&IST ");
            // const date = new Date().toLocaleDateString("en-GB").split("/").join(" - ");
            const time = formattedTime;

            const currentDate = moment().format("DD-MMM-YYYY");
            if (data === "date") {
                return currentDate;
            } else if (data === "endDate") {
                const currentDate = new Date();
                currentDate.setDate(currentDate.getDate() + 15);
                const formattedDate = currentDate
                    .toLocaleDateString("en-GB")
                    .split("/")
                    .join(" - ");

                return formattedDate;
            } else {
                return time;
            }
        });
        handlebars.registerHelper("loop", function (n, block) {
            let accum = "";
            for (let i = 0; i < n; ++i) {
                accum += block.fn(i);
            }
            return accum;
        });
        handlebars.registerHelper("dynamicProperty", function (obj, key) {
            return obj[key];
        });
        handlebars.registerHelper("dynamicCity", function (link) {
            const item = pointBDetail.find((item) => item.link === link);
            return item.city;
        });
        handlebars.registerHelper("dynamicDistance", function (link) {
            const item = pointBDetail.find((item) => item.link === link);
            return item.distance;
        });
        handlebars.registerHelper("concat", function (...args) {
            args.pop();
            return args.join("");
        });
        handlebars.registerHelper("toUpperCase", function (str) {
            return str?.toUpperCase();
        });
        handlebars.registerHelper(
            "isEqualOr",
            function (value1, value2, value3, options) {
                if (value1 === value2 || value1 === value3) {
                    return options.fn(this);
                } else {
                    return options.inverse(this);
                }
            }
        );
        handlebars.registerHelper('showGst', function (gstnNo) {
            return gstnNo && gstnNo !== "UNREGISTERED";
        });
        handlebars.registerHelper("neq", function (a, b, options) {
            if (a !== b) {
                return options.fn(this);
            } else {
                return options.inverse(this);
            }
        });
        handlebars.registerHelper('and', function () {
            return Array.prototype.slice.call(arguments).every(Boolean);
        });
        /* handlebars.registerHelper('neq', function(a, b) {
          return a !== b;
        }); */
        handlebars.registerHelper('formatGST', function (gstnNo) {
            return gstnNo && gstnNo !== "UNREGISTERED" ? `, GST No: ${gstnNo}` : "";
        });

        console.log(quote);
        const htmlContent = template(quote);

        const browser = await puppeteer.launch({
            headless: true,
            args: ["--no-sandbox"],
        });
        const page = await browser.newPage();
        await page.setContent(htmlContent, { waitUntil: "networkidle0" });

        const pdfPath = `${appRoot}/uploads/po/${fileName}.pdf`;
        const pdfOptions = {
            path: pdfPath,
            format: "A4",
            preferCSSPageSize: true,
            printBackground: true,
        };

        await page.pdf(pdfOptions);
        await browser.close();

        const pdfBuffer = fs.readFileSync(pdfPath);
        res.contentType("application/pdf");
        res.send(pdfBuffer);
    } catch (error) {
        console.log(error)
        console.error("Error generating pricing document:", error);
        //next("Product ARC Price value should not be null or 0");
        next(error)
    }
};
exports.get_propsal_doc = async (req, res, next) => {
    const fileName = req.params.refId;

    try {
        if (!fileName) {
            throw new Error("Missing Parameter");
        }
        //const reqID = fileName.match(/\d+/g).join("");
        const reqID = fileName.split("po-so-")[1];
        console.log(`Request ID: ${reqID}`);
        // const { refId } = req.body;
        const quoteref = await RouterAmc.findOne({ _id: reqID });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quoteref;

        let docs = await RouterAmc.findOne({ reqId, isActive: true }).lean();
        let poDate = docs.poDeatils?.poDate
            ? moment(docs.poDeatils?.poDate).format("DD-MMM-YYYY")
            : moment().format("DD-MMM-YYYY");

        if (!docs) {
            throw new Error("Request ID not found");
        }

        let templateFile;
        let quote;
        const currentYear = new Date().getFullYear();

        if (docs.noOfLink === "single") {
            console.log("first");
            if (docs.orderType === "bulkOrders") {
                templateFile = fs.readFileSync(
                    `${appRoot}/template/RouterAmc_CAF_Docu_single.hbs`,
                    "utf-8"
                );
            } else {
                templateFile = fs.readFileSync(
                    `${appRoot}/template/RouterAmc_CAF_Docu_single.hbs`,
                    "utf-8"
                );
            }
            /* let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            }); */
            quote = {
                ...docs,
                poDate,
                currentYear,
                poDeatils: docs.poDeatils,
                provisionType: docs.pairDetails[0].provisionType,
                /*   billingAddress: docs.billingAddress.address,
                  shippingAddress: docs.shippingAddress.address, */
                pairDetails: docs.pairDetails
            }

        } else if (
            docs.noOfLink == "dual" &&
            docs.pairDetails[0].proposedDetails.provider ===
            docs.pairDetails[1].proposedDetails.provider
        ) {
            console.log("dual");
            templateFile = fs.readFileSync(
                `${appRoot}/template/RouterAmc_CAF_Docu_single.hbs`,
                "utf-8"
            );
            let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            });

            quote = {
                ...docs,
                poDate,
                currentYear,
                poDeatils: docs.poDeatils.p2pLinks,
                termsAndCondition: termsValue.terms,
                serviceProvider: docs.pairDetails[0].proposedDetails.provider,
                provisionType: docs.pairDetails[0].provisionType,
                //pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}-GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`,
                pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}` +
                    (docs.pairDetails[0].currentDetails.billingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`
                        : ""),
                //pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`,
                pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}` +
                    (docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`
                        : ""),
                //pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`,
                pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}` +
                    (docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`
                        : "")
            };
        } else {
            console.log("dual term");
            templateFile = fs.readFileSync(
                `${appRoot}/template/RouterAmc_CAF_Docu_single.hbs`,
                "utf-8"
            );
            let termsValue = await Terms.findOne({
                provider: docs.pairDetails[0].proposedDetails.provider,
            });

            let termsValue1 = await Terms.findOne({
                provider: docs.pairDetails[1].proposedDetails.provider,
            });
            quote = {
                ...docs,
                poDate,
                currentYear,
                poDeatils: docs.poDeatils.p2pLinks,
                termsAndCondition: termsValue.terms,
                termsAndCondition1: termsValue1.terms,
                serviceProvider: docs.pairDetails[0].proposedDetails.provider,
                serviceProvider1: docs.pairDetails[1].proposedDetails.provider,
                provisionType: docs.pairDetails[0].provisionType,
                //pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}-GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`,
                //pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`,
                //pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`,
                pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}` +
                    (docs.pairDetails[0].currentDetails.billingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`
                        : ""),
                pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}` +
                    (docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`
                        : ""),
                pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}` +
                    (docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo &&
                        docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo !== "UNREGISTERED"
                        ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`
                        : ""),
            };
        }
        const template = handlebars.compile(templateFile);
        var serialNumber = 0;
        var linkSerialNumber = 0;
        handlebars.registerHelper('displayPairType', function (type) {
            if (type === 'pair1') return 'Pair 1';
            if (type === 'pair2') return 'Pair 2';
            return type;
        });
        handlebars.registerHelper("incSerial", function () {
            return ++serialNumber;
        });
        handlebars.registerHelper("linkSerialNumber", function () {
            return ++linkSerialNumber;
        });
        handlebars.registerHelper("now", function (data) {
            const currentTime = new Date().toLocaleTimeString("en-US", {
                hour12: true,
                hour: "numeric",
                minute: "numeric",
            });
            const formattedTime = currentTime.replace(/:\d+ /, " $&IST ");
            // const date = new Date().toLocaleDateString("en-GB").split("/").join(" - ");
            const time = formattedTime;

            const currentDate = moment().format("DD-MMM-YYYY");
            if (data === "date") {
                return currentDate;
            } else if (data === "endDate") {
                const currentDate = new Date();
                currentDate.setDate(currentDate.getDate() + 15);
                const formattedDate = currentDate
                    .toLocaleDateString("en-GB")
                    .split("/")
                    .join(" - ");

                return formattedDate;
            } else {
                return time;
            }
        });
        handlebars.registerHelper("loop", function (n, block) {
            let accum = "";
            for (let i = 0; i < n; ++i) {
                accum += block.fn(i);
            }
            return accum;
        });
        handlebars.registerHelper("dynamicProperty", function (obj, key) {
            return obj[key];
        });
        handlebars.registerHelper("dynamicCity", function (link) {
            const item = pointBDetail.find((item) => item.link === link);
            return item.city;
        });
        handlebars.registerHelper("dynamicDistance", function (link) {
            const item = pointBDetail.find((item) => item.link === link);
            return item.distance;
        });
        handlebars.registerHelper("concat", function (...args) {
            args.pop();
            return args.join("");
        });
        handlebars.registerHelper("toUpperCase", function (str) {
            return str?.toUpperCase();
        });
        handlebars.registerHelper(
            "isEqualOr",
            function (value1, value2, value3, options) {
                if (value1 === value2 || value1 === value3) {
                    return options.fn(this);
                } else {
                    return options.inverse(this);
                }
            }
        );
        handlebars.registerHelper('showGst', function (gstnNo) {
            return gstnNo && gstnNo !== "UNREGISTERED";
        });
        handlebars.registerHelper("neq", function (a, b, options) {
            if (a !== b) {
                return options.fn(this);
            } else {
                return options.inverse(this);
            }
        });
        handlebars.registerHelper('and', function () {
            return Array.prototype.slice.call(arguments).every(Boolean);
        });
        /* handlebars.registerHelper('neq', function(a, b) {
          return a !== b;
        }); */
        handlebars.registerHelper('formatGST', function (gstnNo) {
            return gstnNo && gstnNo !== "UNREGISTERED" ? `, GST No: ${gstnNo}` : "";
        });

        console.log(quote);
        const htmlContent = template(quote);

        const browser = await puppeteer.launch({
            headless: true,
            args: ["--no-sandbox"],
        });
        const page = await browser.newPage();
        await page.setContent(htmlContent, { waitUntil: "networkidle0" });

        const pdfPath = `${appRoot}/uploads/po/${fileName}.pdf`;
        const pdfOptions = {
            path: pdfPath,
            format: "A4",
            preferCSSPageSize: true,
            printBackground: true,
        };

        await page.pdf(pdfOptions);
        await browser.close();

        const pdfBuffer = fs.readFileSync(pdfPath);
        res.contentType("application/pdf");
        res.send(pdfBuffer);
    } catch (error) {
        console.log(error)
        console.error("Error generating pricing document:", error);
        //next("Product ARC Price value should not be null or 0");
        next(error)
    }
};

exports.change_quote_status = async (req, res, next) => {
    const { reqId, status } = req.body;
    try {
        if (!reqId) {
            throw "Missing Parameter";
        }
        console.log("req.body", req.body);
        const dbConfig = {
            user: process.env.ORACAL_USERNAME,
            password: process.env.ORACAL_PASSWORD,
            connectString: process.env.ORACAL_CONNECTIONSTRING,
        };

        const oracalDbTest = await oracledb.getConnection(dbConfig);

        //const refID = reqId.match(/demo-NseRouter-SO-(\w+)/)[1];
        /*  const refID = reqId.slice(-24); 
    
        console.log("refID",refID)
        //const { refId } = req.body;
        const quoteref = await RouterAmc.findOne({ _id: refID });
        if (!quoteref) {
          return res
            .status(200)
            .send({ status: "Error", message: "ReferenceId not found" });
        }
        const reqID = quoteref.reqId;
        console.log("reqID", reqID);  */
        const reqID = reqId.match(/\d+/g).join("");
        let updateData = { status };

        console.log("reqID", reqID)
        const getStatus = await RouterAmc.findOne({ reqId: reqID });
        if (!["Awaiting Submission", "Order Submitted"].includes(getStatus.status)) {
            res.send({ status: "Success" });
            return;
        }

        const quote = await RouterAmc.findOne({ reqId: reqID, isActive: true });
        if (!quote) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const date = new Date();
        await RouterAmc.findOneAndUpdate(
            { reqId: reqID, status: { $nin: ["Order Placed", "Provisioning in Progress", "Order Implemented", "Order Completed"] } },
            { $set: { order_signedDate: date, status: "Order Submitted" } },
            { new: true }
        );
        if (status === "Order Signed") {
            /* const dbConfig = {
              user: process.env.ORACAL_USERNAME,
              password: process.env.ORACAL_PASSWORD,
              connectString: process.env.ORACAL_CONNECTIONSTRING,
            };
             const oracalDb = await oracledb.getConnection(dbConfig);
             let linkIdList = [
              `'${quote.pairDetails[0]?.currentDetails.pointALinkId}'`,
              `'${quote.pairDetails[0]?.currentDetails.pointBLinkId}'`,
            ];
            console.log(linkIdList);
            console.log(
              `SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdList}) AND CONTRACT_STATUS='ACTIVE'`
            );
            const dataCount = `SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdList}) AND CONTRACT_STATUS='ACTIVE'`;
            const hasData = await oracalDb.execute(dataCount, [], {
              outFormat: oracledb.OUT_FORMAT_OBJECT,
            });
            const data = hasData.rows[0];
            console.log(data);   */
            //if (data.DATACOUNT > 1) {
            //const erpPush = await this.post_new_erp_orders(reqID);
            let insertData;
            if (process.env.NODE_ENV === "prod") {
                const pdfData = await downloadAndSavePDF(reqID);
                console.log(pdfData, "!");
                insertData = await insertFileAttachment(
                    oracalDbTest,
                    reqID,
                    pdfData,
                    "NseRouter-SO"
                );
            }
            console.log(insertData, "!!");
            if (insertData?.rowsAffected === 1 || process.env.NODE_ENV === "dev") {
                try {

                    let erpPush;
                    if (quote.quoteType === "routerAmc") {
                        erpPush = await this.post_new_erp_routerAmc(reqID, req);
                    } else if (quote.quoteType === "popAddress") {
                        erpPush = await this.post_new_erp_routerAmc(reqID, req);
                    }

                    console.log(erpPush, "fbhvdfvdfvgdfv");
                    if (erpPush.STATUS == "S") {
                        updateData.pageTracker = "docuSign";
                        updateData.status = "Order Placed";
                        const quoteStatus = await RouterAmc.findOneAndUpdate(
                            { reqId: reqID, isActive: true },
                            updateData
                        );
                    }
                    function formatDate(date) {
                        const options = { day: "2-digit", month: "long", year: "numeric" };
                        return date.toLocaleDateString("en-US", options);
                    }

                    const currentDate = formatDate(new Date());
                    const currentYear = new Date().getFullYear();

                    let tomail = process.env.MODIFY_PLACEDTO;
                    let ccmail = process.env.MODIFY_PLACEDCC;

                    let toArrays = tomail ? tomail.split(",") : [];
                    let ccArrays = ccmail ? ccmail.split(",") : [];
                    const updatedQuote = await RouterAmc.findOne({
                        reqId: reqID,
                        isActive: true,
                    });

                    //signed--document attch 
                    const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/nse/router_amc/get_sign_doc/po-so-${updatedQuote._id}`;
                    const response = await axios.get(signedPdfUrl, {
                        responseType: 'stream',
                    });
                    console.log("signedPdfUrl", signedPdfUrl)
                    console.log("response123", response)
                    const docsDir = path.join(__dirname, "./../../uploads/docs");
                    if (!fs.existsSync(docsDir)) {
                        fs.mkdirSync(docsDir, { recursive: true }); // Create the directory if it doesn't exist
                        console.log("Created directory:", docsDir);
                    }
                    const pdfFilePath = path.join(docsDir, `NseRouter-SO-${reqID}.pdf`);
                    const writer = fs.createWriteStream(pdfFilePath);
                    await response.data.pipe(writer);
                    await new Promise((resolve, reject) => {
                        writer.on('finish', resolve);
                        writer.on('error', reject);
                    });
                    console.log('PDF downloaded successfully:', pdfFilePath);

                    //         if (
                    //             updatedQuote.quoteType === "addRouter" &&
                    //             updatedQuote.status === "Order Placed"
                    //         ) {
                    //             try {
                    //                 /* let toArray = ["ajayarama9@gmail.com"];
                    //                let ccArray = ["ajayaram694@gmail.com", "ajayaram69@gmail.com"]; */
                    //                 let toArray = process.env.MODIFY_ROUTER_PLACEDTO?.split(",") || [];
                    //                 let ccArray = process.env.MODIFY_ROUTER_PLACEDCC?.split(",") || [];

                    //                 const subject = `NSE - Order Signed Successfully Request ID:${reqID}`;
                    //                 const html = `
                    //     <html>
                    //       <head>
                    //         <title>NSE-MODIFY</title>
                    //         <style>
                    //           table { width: 100%; border-collapse: collapse; }
                    //           thead tr, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                    //           tbody th, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                    //           th { color: white; font-weight: bold; }
                    //         </style>
                    //       </head>
                    //       <body>
                    //         <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747; font-family: 'Myriad Pro', sans-serif;">
                    //           <br/>
                    //           <table>
                    //             <thead>
                    //               <tr>
                    //                 <td colspan="2" style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                    //                   NSE Router
                    //                 </td>
                    //               </tr>
                    //             </thead>
                    //           </table>
                    //           <table style="width: 100%; border-spacing: 10px 5px;">
                    //             <tr>
                    //               <td style="font-weight: bold;">SCQH_ID:</td>
                    //               <td>${quote?.reqId}</td>
                    //             </tr>
                    //             <tr>
                    //               <td style="width: 40%; font-weight: bold;">Customer Code:</td>
                    //               <td>${quote?.ebsAccountNo}</td>
                    //             </tr>
                    //             <tr>
                    //               <td style="font-weight: bold;">Customer Name:</td>
                    //               <td>${quote?.companyName}</td>
                    //             </tr>
                    //             <tr>
                    //               <td style="font-weight: bold;">Order signed date:</td>
                    //               <td>${currentDate}</td>
                    //             </tr>
                    //             <tr>
                    //               <td style="font-weight: bold;">Order Type:</td>
                    //               <td>${quote?.pairDetails[0]?.provisionType}</td>
                    //             </tr>
                    //             <tr>
                    //               <td style="font-weight: bold;">Router Pair1:</td>
                    //               <td>${quote?.pairDetails[0]?.proposedDetails?.router_type}</td>
                    //             </tr>
                    //             ${quote?.pairDetails[1]?.proposedDetails?.router_type ? `
                    //              <tr>
                    //               <td style="font-weight: bold;">Router Pair2:</td>
                    //               <td>${quote?.pairDetails[1]?.proposedDetails?.router_type}</td>
                    //              </tr>
                    //             ` : ''}     
                    //           </table>
                    //           <br/>
                    //           <p style="font-size:16px; line-height:18px; color:#0A2134; text-align:center;">   ${currentYear} Sify Technologies Limited. All Rights Reserved.</p>
                    //           <br/>
                    //         </div>
                    //       </body>
                    //     </html>
                    //   `;

                    //                 const delay = (ms) =>
                    //                     new Promise((resolve) => setTimeout(resolve, ms));
                    //                 const sendEmailWithRetry = async (to, cc, subject, html, attachment, retries = 10, delayMs = 5000) => {
                    //                     let attempt = 0;
                    //                     let emailSent = false;
                    //                     while (attempt < retries && !emailSent) {
                    //                         attempt++;
                    //                         console.log(`Attempt ${attempt} to send email...`);
                    //                         try {
                    //                             const response = await common.send_mail(
                    //                                 to, cc, subject, html, attachment
                    //                             );
                    //                             if (response?.success) {
                    //                                 console.log("Email sent successfully on attempt:", attempt);
                    //                                 emailSent = true;
                    //                                 return response;
                    //                             } else {
                    //                                 console.error(`Email failed on attempt ${attempt}:`, response?.error || "No error info");
                    //                             }
                    //                         } catch (error) {
                    //                             console.error(`Critical error on attempt ${attempt}:`, error.message);
                    //                         }
                    //                         if (!emailSent && attempt < retries) {
                    //                             const nextDelay = delayMs * Math.pow(2, attempt - 1);
                    //                             console.log(`Waiting for ${nextDelay}ms before the next attempt...`);
                    //                             await delay(nextDelay);
                    //                         }
                    //                     }
                    //                     if (!emailSent) {
                    //                         throw new Error("All attempts to send email failed");
                    //                     }
                    //                 };
                    //                 sendEmailWithRetry(
                    //                     toArray, ccArray, subject, html,
                    //                     null
                    //     /* {
                    //       filename: `signed_document${reqID}.pdf`, 
                    //       path: pdfFilePath, 
                    //     } */, 10, 5000
                    //                 )
                    //                     .then((response) => {
                    //                         console.log('Email sent successfully' /* with PDF attachment' */, response);
                    //                         //fs.unlinkSync(pdfFilePath);
                    //                         //console.log('Temporary PDF file deleted:', pdfFilePath);
                    //                     })
                    //                     .catch((error) => {
                    //                         console.error("Error sending email:", error.message);
                    //                     });
                    //             } catch (error) {
                    //                 console.log("Error sending mail:", error);
                    //             }
                    //         }
                    //         if (
                    //             updatedQuote.quoteType === "popAddress" &&
                    //             updatedQuote.status === "Order Placed"
                    //         ) {
                    //             try {
                    //                 /* let toArray = ["ajayarama9@gmail.com"];
                    //                   let ccArray = ["ajayaram694@gmail.com", "ajayaram69@gmail.com"]; */
                    //                 let toArray = toArrays;
                    //                 let ccArray = ccArrays;

                    //                 const subject = `NSE - Order Signed Successfully Request ID:${reqID}`;
                    //                 const html = `
                    //        <html>
                    //         <head>
                    //           <title>NSE-POP</title>
                    //           <style>
                    //             table { width: 100%; border-collapse: collapse; }
                    //             thead tr, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                    //             tbody th, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                    //             th { color: white; font-weight: bold; }

                    //             /* Style the first column (key names) */
                    //             td.key-name {
                    //               width: 30%; /* Adjust this percentage as needed */
                    //               font-weight: bold;
                    //             }

                    //             /* Style the second column (values) */
                    //             td.value {
                    //               width: 70%; /* Adjust this percentage as needed */
                    //             }
                    //           </style>
                    //         </head>
                    //         <body>
                    //           <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747; font-family: 'Myriad Pro', sans-serif;">
                    //             <br/>
                    //             <table>
                    //               <thead>
                    //                 <tr>
                    //                   <td colspan="2" style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                    //                     NSE POP ADDRESS
                    //                   </td>
                    //                 </tr>
                    //               </thead>
                    //             </table>
                    //             <table style="width: 100%; border-spacing: 10px 5px;">
                    //               <tr>
                    //                 <td class="key-name">SCQH_ID:</td>
                    //                 <td class="value">${quote?.reqId}</td>
                    //               </tr>
                    //               <tr>
                    //                 <td class="key-name">Customer Code:</td>
                    //                 <td class="value">${quote?.ebsAccountNo}</td>
                    //               </tr>
                    //               <tr>
                    //                 <td class="key-name">Customer Name:</td>
                    //                 <td class="value">${quote?.companyName}</td>
                    //               </tr>
                    //               <tr>
                    //                 <td class="key-name">Order signed date:</td>
                    //                 <td class="value">${currentDate}</td>
                    //               </tr>
                    //               <tr>
                    //                 <td class="key-name">Order Type:</td>
                    //                 <td class="value">${quote?.pairDetails[0]?.provisionType}</td>
                    //               </tr>
                    //               <tr>
                    //                 <td class="key-name">Service Provider:</td>
                    //                 <td class="value">${quote?.pairDetails[0]?.proposedDetails?.provider
                    //                     }</td>
                    //               </tr>
                    //               <tr>
                    //                 <td class="key-name">Existing Address:</td>
                    //                 <td class="value">
                    //                   ${
                    //                     /* Object.values( quote?.pairDetails[0]?.proposedDetails?.pointA
                    //                       ? Object.values(quote?.pairDetails[0]?.currentDetails?.pointA?.shippingAddress?.pointAaddress || {})
                    //                       : Object.values(quote?.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.pointBaddress || {})
                    //                 )
                    //                       .filter(value => value)
                    //                       .join(', ') */
                    //                     quote?.pairDetails[0]?.currentDetails?.pointA.isSelected === true
                    //                         ? quote?.pairDetails[0]?.currentDetails?.pointA?.shippingAddress?.pointAaddress
                    //                         : quote?.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.pointBaddress
                    //                     }
                    //                 </td>
                    //               </tr>
                    //               <tr>
                    //                 <td class="key-name">Proposed Address:</td>
                    //                 <td class="value">
                    //                   ${
                    //                     /*  Object.values(quote?.pairDetails[0]?.proposedDetails?.pointA?.address || 
                    //                                   quote?.pairDetails[0]?.proposedDetails?.pointB?.address || {})
                    //                       .filter(value => value)
                    //                       .join(', ') */
                    //                     quote?.pairDetails[0]?.currentDetails?.pointA.isSelected === true
                    //                         ? quote?.pairDetails[0]?.proposedDetails?.pointA?.address
                    //                         : quote?.pairDetails[0]?.proposedDetails?.pointB?.address
                    //                     }
                    //                 </td>
                    //               </tr>
                    //             </table>
                    //             <br/>
                    //             <p style="font-size:16px; line-height:18px; color:#0A2134; text-align:center;">  ${currentYear} Sify Technologies Limited. All Rights Reserved.</p>
                    //             <br/>
                    //           </div>
                    //         </body>
                    //       </html>
                    //      `;
                    //                 const delay = (ms) =>
                    //                     new Promise((resolve) => setTimeout(resolve, ms));

                    //                 const sendEmailWithRetry = async (to, cc, subject, html, attachment, retries = 10, delayMs = 5000) => {
                    //                     let attempt = 0;
                    //                     let emailSent = false;
                    //                     while (attempt < retries && !emailSent) {
                    //                         attempt++;
                    //                         console.log(`Attempt ${attempt} to send email...`);
                    //                         try {
                    //                             const response = await common.send_mail(to, cc, subject, html, attachment);
                    //                             if (response?.success) {
                    //                                 console.log("Email sent successfully on attempt:", attempt);
                    //                                 emailSent = true;
                    //                                 return response;
                    //                             } else {
                    //                                 console.error(`Email failed on attempt ${attempt}:`, response?.error || "No error info");
                    //                             }
                    //                         } catch (error) {
                    //                             console.error(`Critical error on attempt ${attempt}:`, error.message);
                    //                         }
                    //                         if (!emailSent && attempt < retries) {
                    //                             const nextDelay = delayMs * Math.pow(2, attempt - 1);
                    //                             console.log(`Waiting for ${nextDelay}ms before the next attempt...`);
                    //                             await delay(nextDelay);
                    //                         }
                    //                     }
                    //                     if (!emailSent) {
                    //                         throw new Error("All attempts to send email failed");
                    //                     }
                    //                 };

                    //                 sendEmailWithRetry(
                    //                     toArray,
                    //                     ccArray,
                    //                     subject,
                    //                     html,
                    //                     null
                    //     /* {
                    //       filename: `signed_document${reqID}.pdf`, 
                    //       path: pdfFilePath, 
                    //     } */, 10, 5000
                    //                 )
                    //                     .then((response) => {
                    //                         console.log('Email sent successfully' /* with PDF attachment */, response);
                    //                         // fs.unlinkSync(pdfFilePath);
                    //                         //console.log('Temporary PDF file deleted:', pdfFilePath);
                    //                     })
                    //                     .catch((error) => {
                    //                         console.error("Error sending email:", error.message);
                    //                     });
                    //             } catch (error) {
                    //                 console.log("Error sending mail:", error);
                    //             }
                    //         }
                } catch (error) {
                    console.error(
                        "Error during file attachment insertion:",
                        error.message
                    );
                    return {
                        status: "Error",
                        message: `Failed to insert file attachment for reqID: ${reqID}`,
                        error: error.message,
                    };
                } /* finally {
          try {
            await delay(5000)
            if (networkDB) await closeDBAll(networkDB);
            //if (db) await closeDBAll(db);
            await closeDB();
          } catch (closeError) {
            console.error('Error during cleanup:', closeError);
          }
        }  */
            }
            // } else {
            //   console.log("ERROR ON COUNT");
            // }
        }
        const quoteStatus = await RouterAmc.findOne(
            {
                reqId: reqID,
                isActive: true,
            },
        );
        console.log(quoteStatus.status, "Update Order Submitted");
        res.send({ status: "Success" });
    } catch (error) {
        //next(err);
        console.error("API Error:", error.message);
        const reqID = reqId.match(/\d+/g).join("");
        const quote = await RouterAmc.findOne({ reqId: reqID });
        await NseErrLog.create({
            reqId: reqID,
            urlPath: req.path,
            message: error.message || "Unknown Error",
            stack: error.stack || "No stack trace",
            responseData: error.response?.data || "No response data",
            quoteType: quote?.quoteType,
            config: JSON.stringify(error.config) || "No config data",
            errorDetails: JSON.stringify(error),
            date: new Date(),
            /* formattedTime: new Intl.DateTimeFormat("en-IN", {
              timeZone: "Asia/Kolkata",
              year: "numeric",
              month: "short",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
              hour12: true, 
            }).format(new Date()),  */
        });
        try {
            errorMail.errorMail(reqID, req, res);
        } catch (mailErr) {
            console.error("Failed to send error email:", mailErr);
        }
        //await closeDB();
        next(error);
    }
};

exports.post_new_erp_routerAmc = async (reqId, req, res, next) => {
    try {
        if (!reqId) {
            throw `Missing Credential`;
        }
        const quote = await RouterAmc.findOne({ reqId });
        if (!quote) throw "reqId Not Found";

        const orderDate = moment().format("DD-MMM-YYYY");
        // const poDate = moment(quote?.poDeatils?.poDate).format("DD-MMM-YY");
        //const poDate = moment(quote?.poDeatils?.poDate, "DD-MMM-YY").format("DD-MMM-YY");
        let poDate = quote?.poDeatils?.poDate
        const headersField = {
            ID: reqId,
            OPPORTUNITY_ID: 500000123456789,
            QUOTE_ID: "OSPNSE-" + reqId,
            ORDER_DATE: orderDate,
            BS_ID: null,
            CREATED_BY: "RAJESH.HARER",
            CREATED_DATE: orderDate,
            STATUS: "Y",
            ACCOUNT_NUMBER: quote.ebsAccountNo,
            ACCOUNT_MANAGER: "RAJESH.HARER",
            CURRENCY: "INR",
            PO_NO: quote?.poDeatils?.poReferenceNo,
            PO_DATE: poDate,
            NOTICE_PERIOD: "30 Days",
            CONTRACT_TYPE: "open",
            TRANSPOSE_FLAG: "Y",
            CONTRACT_PERIOD: 5,
            REMARKS: "",
            LEADBU: "DSP",
            IS_TELECOM: "true",
            IS_DC: "false",
            SITECODE: quote?.shippingAddress.shipAddress425?.siteCode,
            IS_CMS: "false",
            ORDER_TYPE: "New",
            SCQH_REC_TYPE: "OM"
        };

        const product = [];
        let activityData;

        if (quote.noOfLink === "single") {
            const quantity = quote.quantity || 1;
            for (let i = 0; i < quantity; i++) {

                const pair = quote.pairDetails[i];

                product.push({
                    LINK_ID: parseInt(pair.proposedDetails.routerlinkId),
                    netOtc: Number(quote?.totalArc || 0).toFixed(2),
                    installOtc: Number(quote?.totalArc || 0).toFixed(2),
                    discountOtc: 0,
                    discountArc: 0,
                    //bandwidth: pair?.currentDetails?.bandwidth,
                    //provider: pair?.currentDetails?.provider,
                    //linkType: pair?.currentDetails?.linkType,
                    //linkSpeed: pair?.currentDetails?.linkSpeed,
                    discountIncludesOtc: Number(quote?.totalArc || 0).toFixed(2),
                    discountIncInstallOtc: Number(quote?.totalOtc || 0).toFixed(2),
                    shipToAddress: quote.shippingAddress?.shipAddress425,
                    billToAddress: quote.billingAddress?.billAddress425,
                    shipSiteCode: quote.shippingAddress?.shipAddress425?.siteCode,
                    billSiteCode: quote?.billingAddress?.billAddress425?.siteCode,
                    shipGstNo: quote.shippingAddress?.shipAddress425?.gst,
                    //OPG_ATTRIBUTE41: "Point A",
                    //MULTI_LINK_ID: `L${i+1}`,
                    MULTI_LINK_ID: "L1",
                    serial_number: pair?.proposedDetails?.serial_number,
                    desccc: pair?.proposedDetails?.router_type /* === "Cisco ISR 4321" */,
                    ORG_ID: 425,
                });
            }
        } else {
            //
        }

        const itemsField = [];
        const scodId = await networkDB.collection("reqids").findOneAndUpdate(
            { id: "scod_id" },
            { $inc: { reqId: product.length * 2 } }
        );
        let SCOD_ID = scodId.reqId;
        let count = 1;
        let countDec = 1;

        for (const data of product) {
            let itemTypes = [];
            console.log("data.desccc", data.desccc)
            if (quote.quoteType === "routerAmc") {
                switch (data.desccc) {
                    case "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)":
                    case "Router (CISCO 8200 with 3 years warranty)":
                    case "Router (CISCO C8300 with 3 years warranty)":
                        itemTypes = ["LINK", "RC", /* "PRODUCT" *//* , "OT" */];
                        break;
                    case "Member last mile Link Commissioning and router installation":
                        itemTypes = ["OT"];
                        break;
                    default:
                        itemTypes = ["LINK", "RC"/* , "OT", "RC" */];
                        break;
                }
            }

            for (const type of itemTypes) {
                const itemDetails = {
                    PRODUCT: {
                        inventoryItemId:
                            data.desccc === "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                ? 160495
                                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                                    ? 830348
                                    : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                                        ? 1205466
                                        : "",
                        item:
                            data.desccc === "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                ? /* "CPROUT000824" */"NETWORK IS-B2B AMC-RC"
                                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                                    ? "BBSWIT000260"
                                    : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                                        ? "BBROUT000305"
                                        : "",
                        description:
                            data.desccc === "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                ? "ISR4321/K9 : Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                                    ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
                                    : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                                        ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                                        : "",
                        /* listPrice: data.netOtc,
                        netPrice: data.discountIncludesOtc, */
                        listPrice: "0.0",
                        netPrice: "0.0",
                        orderType: "SDSIN_TIS",
                        orderTypeId: 10314,
                        opgFormContext: "Product",
                        serviceref_linkId: null
                    },
                    LINK: {
                        description_prod:
                            data.desccc === "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                ? "ISR4321/K9 : Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                                    ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
                                    : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                                        ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                                        : "",

                        //inventoryItemId: 1243319, //demo
                        //inventoryItemId: 1282498, //prod
                        inventoryItemId: process.env.NODE_ENV === "prod"
                            ? 1282498
                            : 1243319,
                        item: "NETWORK IS-B2B AMC",
                        description: "Annual Maintenance Charges",
                        listPrice: "0.0",
                        netPrice: "0.0",
                        orderType: "SDSIN_TIS",
                        orderTypeId: 10314,
                        opgFormContext: "Network IS B2B AMC",
                        serviceref_linkId: null
                    },
                    RC: {
                        //inventoryItemId: 1243320, //demo
                        //inventoryItemId: 1282492, //prod
                        inventoryItemId: process.env.NODE_ENV === "prod"
                            ? 1282492
                            : 1243320,
                        item: "NETWORK IS-B2B AMC-RC",
                        description: "Annual Maintenance Charges",
                        /*  listPrice: "0.0",
                         netPrice: "0.0", */
                        listPrice: data.netOtc,
                        netPrice: data.discountIncludesOtc,
                        orderType: "SDSIN_TIS",
                        orderTypeId: 10314,
                        opgFormContext: "Not Applicable",
                        serviceref_linkId: SCOD_ID - 1,
                    },
                    OT: {
                        inventoryItemId: 10913,
                        item: "SAMSS-OT-INS",
                        description: "Installation Charges",
                        listPrice: data.discountIncInstallOtc,
                        netPrice: data.discountIncInstallOtc,
                        orderType: "SDSIN_TIS",
                        orderTypeId: 10314,
                        opgFormContext: "Details",
                        serviceref_linkId: null,
                        //linkId: data.LINK_ID,
                    },
                    /*  LINK: {
                       inventoryItemId: 1190396,
                       item: "OTHER-ISP",
                       description: "Other ISP Links",
                       listPrice: 0,
                       netPrice: 0,
                       orderType: "STLIN_TS_DOM",
                       orderTypeId: 1541,
                       opgFormContext: "Not Applicable",
                     }, */
                }[type];

                let opgValue = {};
                let opg15_valu = null;
                if (quote.quoteType === "mergeDemerge") {
                    opg15_valu = data.desccc
                }
                if (!data.desccc) {
                    opgValue = {
                        OPG_ATTRIBUTE1: type === "LINK" ? data.linkType : null,
                        OPG_ATTRIBUTE2: type === "LINK" ? data.linkSpeed : null,
                        OPG_ATTRIBUTE3: type === "LINK" ? "MBPS" : null,
                        OPG_ATTRIBUTE4: type === "LINK" ? "Leased Line" : null,
                        OPG_ATTRIBUTE5: type === "LINK" ? "EVPL" : null,
                        OPG_ATTRIBUTE8: `Open`,
                        //OPG_ATTRIBUTE32: quote?.pairDetails[0]?.proposedDetails?.linkId,
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE36: type === "OT" ? "100% against Installation" : (data.bandwidth === 'MTNL' || data.bandwidth === 'BSNL') ? "Annual in Advance" : "Quarterly in Advance",
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE40: type === "LINK" ? "New-Link" : null,
                        OPG_ATTRIBUTE41: type === "LINK" ? data.OPG_ATTRIBUTE41 : null,
                        OPG_ATTRIBUTE28: type === "LINK" ? data.bandwidth : null,
                        OPG_ATTRIBUTE47: `5 Years`,
                        OPG_ATTRIBUTE50: type === "LINK" ? "Invoice" : null,
                    };
                } else if (itemDetails.opgFormContext === "Product") {
                    opgValue = {
                        OPG_ATTRIBUTE40: "New-Link",
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE25: "Available",
                        OPG_ATTRIBUTE26: "NA",
                        OPG_ATTRIBUTE27: "Direct Sales",
                        OPG_ATTRIBUTE1: "Sale",
                        //OPG_ATTRIBUTE32: quote?.pairDetails[0]?.proposedDetails?.routerlinkId,
                        OPG_ATTRIBUTE36: "100% in Advance",
                        OPG_ATTRIBUTE50: "Invoice",
                    };
                } else if (itemDetails.opgFormContext === "Details") {
                    opgValue = {
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE36: "100% Against Installation",
                        OPG_ATTRIBUTE1: "NA",
                        OPG_ATTRIBUTE15: opg15_valu
                    };
                } else if (itemDetails.opgFormContext === "Network IS B2B AMC") {
                    opgValue = {
                        OPG_ATTRIBUTE1: "CONSNT",
                        OPG_ATTRIBUTE2: "Router",
                        OPG_ATTRIBUTE3: /* "Ea" */data.serial_number || ""/* ? data.serial_number : "FDO2338M2LT" */,
                        OPG_ATTRIBUTE15: itemDetails.description_prod,
                        OPG_ATTRIBUTE32: quote?.pairDetails[0]?.proposedDetails?.linkId,
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE36: "Single Period Subscription",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE50: "Invoice",
                    };
                } else if (itemDetails.opgFormContext === "Managed NOC") {
                    opgValue = {
                        OPG_ATTRIBUTE40: "New-Link",
                        OPG_ATTRIBUTE7: "Router",
                        OPG_ATTRIBUTE14: "Configuration and Hardware Management",
                        OPG_ATTRIBUTE11: "Yes",
                        //OPG_ATTRIBUTE32: quote?.pairDetails[0]?.proposedDetails?.routerlinkId,
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE36: "Annual in Advance",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE47: `5 Years`,
                    };
                } else if (
                    (data.desccc && itemDetails.opgFormContext === "Not Applicable") || itemDetails.item === "LASTMILE-RC") {
                    opgValue = {
                        OPG_ATTRIBUTE3: type === "RC" ? /* "DAY"  */ data.serial_number || "" /* ? data.serial_number : "FDO2338M2LT" */ : null,
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE36: "Single Period Subscription",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE47: `5 Years`,
                    };
                }
                const excludedRouters = [
                    "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)",
                    "Router (CISCO C8300 with 3 years warranty)"
                ];
                itemsField.push({
                    SCOD_ID: SCOD_ID++,
                    SCQH_ID: reqId,
                    SCLA_LINE_ID: `1.${count++}`,
                    ITEM_TYPE: type,
                    SCLA_LINE_NO: 1,
                    SCLA_LINE_DEC: countDec++,
                    BATCH_ID: reqId,
                    INVENTORY_ITEM_ID: itemDetails.inventoryItemId,
                    ITEM: itemDetails.item,
                    ITEM_DESCRIPTION: itemDetails.description,
                    QUANTITY: 1,
                    LIST_PRICE: itemDetails.listPrice,
                    DISCOUNT: "0.0",
                    NET_PRICE: itemDetails.netPrice,
                    NET_AMOUNT: itemDetails.netPrice,
                    ORDER_TYPE: itemDetails.orderType,
                    ORDER_TYPE_ID: itemDetails.orderTypeId,
                    SERVICE_REF_LINE_ID: itemDetails.serviceref_linkId,
                    CONTRACT_PERIOD: 2,
                    SHIP_SITE_CODE: data.shipSiteCode,
                    BILL_SITECODE: data.billSiteCode,
                    BILL_ADDRESS1: data.billToAddress?.address1,
                    BILL_ADDRESS2: data.billToAddress?.address2 || "-",
                    BILL_ADDRESS3: data.billToAddress?.address3 || "-",
                    BILL_CITY: data.billToAddress?.city,
                    BILL_STATE: data.billToAddress?.state,
                    BILL_REGION: "East",
                    BILL_PIN: data.billToAddress?.pinCode || data.billToAddress?.pincode,
                    BILL_TO_ID: data.billToAddress?.siteUseId,
                    SHIP_TO_ID: data.shipToAddress?.siteUseId,
                    SHIP_ADDRESS1: data.shipToAddress?.address1,
                    SHIP_ADDRESS2: data.shipToAddress?.address2 || "-",
                    SHIP_ADDRESS3: data.shipToAddress?.address3 || "-",
                    SHIP_CITY: data.shipToAddress?.city,
                    SHIP_STATE: data.shipToAddress?.state,
                    SHIP_REGION: "East",
                    SHIP_PIN: data.shipToAddress?.pincode || data.shipToAddress?.pinCode,
                    BU: "NULL",
                    BUSINESS_LINE: "CMS",
                    OPG_FORM_CONTEXT: itemDetails.opgFormContext,
                    ACTIVITY: activityData || "New-Link",
                    //LINK_ID: itemDetails.linkId,
                    OPG_CONTEXT: itemDetails.opgFormContext,
                    BILL_GST_NO: data.billToAddress?.gst,
                    SHIP_GST_NO: data.shipGstNo,
                    ORG_ID: data.ORG_ID || 425,
                    //MODEL_TYPE: "OSP-P2P",
                    MODEL_TYPE: null,
                    MULTI_LINK_ID: null,
                    PARENT_CHILD_FLAG: "C",
                    FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
                    ...opgValue,
                });
            }
        }

        console.log("first");
        // res.send({ HEADER: headersField, ITEMS: itemsField })
        let apikeys = process.env.POSTERP_KEY;
        let configDatas = {
            headers: {
                apikey: apikeys,
            },
        };
        const erpPush = await db.collection("erporderjsons").insertOne({
            reqId: reqId,
            product: "NSE-Router AMC",
            erpJson: { HEADER: headersField, ITEMS: itemsField },
        });
        console.log(erpPush);
        try {
            const postERP = await axios.post(
                process.env.POSTERP_URL,
                { HEADER: headersField, ITEMS: itemsField },
                configDatas,
                { httpsAgent }
            );
            console.log(postERP, "postERP");
            console.log({ HEADER: headersField, ITEMS: itemsField });
            return postERP.data;
        } catch (error) {
            console.log("rgtrtrtrtryt", error);
            console.error("API Error:", error.message);
            const quote = await RouterAmc.findOne({ reqId: reqId });
            await NseErrLog.create({
                reqId: reqId,
                urlPath: req.path,
                message: error.message || "Unknown Error",
                stack: error.stack || "No stack trace",
                responseData: error.response?.data || "No response data",
                quoteType: quote?.quoteType,
                config: JSON.stringify(error.config) || "No config data",
                errorDetails: JSON.stringify(error),
                date: new Date(),
                isoDate: new Date(),
            });
            //const response = errorMail.errorMail(reqID);
            try {
                errorMail.errorMail(reqId);
            } catch (mailErr) {
                console.error("Failed to send error email:", mailErr);
            }
            return "Order not placed";
        }
        // res.send({ product: product })
    } catch (error) {
        console.log(error);
        console.error("API Error:", error.message);
        const quote = await RouterAmc.findOne({ reqId: reqId });
        await NseErrLog.create({
            reqId: reqId,
            urlPath: req.path,
            message: error.message || "Unknown Error",
            stack: error.stack || "No stack trace",
            responseData: error.response?.data || "No response data",
            quoteType: quote?.quoteType,
            config: JSON.stringify(error.config) || "No config data",
            errorDetails: JSON.stringify(error),
            date: new Date(),
            isoDate: new Date(),
        });
        //const response = errorMail.errorMail(reqID);
        try {
            errorMail.errorMail(reqId);
        } catch (mailErr) {
            console.error("Failed to send error email:", mailErr);
        }
        res.send(error);
    }
};
exports.post_new_erp_routerAmc_test = async (req, res, next) => {
    try {
        const { reqId } = req.body;
        if (!reqId) throw "Missing Credential: reqId is required";

        const quote = await RouterAmc.findOne({ reqId });
        if (!quote) throw "reqId Not Found";

        const orderDate = moment().format("DD-MMM-YYYY");
        // const poDate = moment(quote?.poDeatils?.poDate).format("DD-MMM-YY");
        //const poDate = moment(quote?.poDeatils?.poDate, "DD-MMM-YY").format("DD-MMM-YY");
        let poDate = quote?.poDeatils?.poDate
        const headersField = {
            ID: reqId,
            OPPORTUNITY_ID: 500000123456789,
            QUOTE_ID: "OSPNSE-" + reqId,
            ORDER_DATE: orderDate,
            BS_ID: null,
            CREATED_BY: "RAJESH.HARER",
            CREATED_DATE: orderDate,
            STATUS: "Y",
            ACCOUNT_NUMBER: quote.ebsAccountNo,
            ACCOUNT_MANAGER: "RAJESH.HARER",
            CURRENCY: "INR",
            PO_NO: quote?.poDeatils?.poReferenceNo,
            PO_DATE: poDate,
            NOTICE_PERIOD: "30 Days",
            CONTRACT_TYPE: "open",
            TRANSPOSE_FLAG: "Y",
            CONTRACT_PERIOD: 5,
            REMARKS: "",
            LEADBU: "DSP",
            IS_TELECOM: "true",
            IS_DC: "false",
            SITECODE: quote?.shippingAddress.shipAddress425?.siteCode,
            IS_CMS: "false",
            ORDER_TYPE: "New",
            SCQH_REC_TYPE: "OM"
        };

        const product = [];
        let activityData;

        if (quote.noOfLink === "single") {
            const quantity = quote.quantity || 1;
            for (let i = 0; i < quantity; i++) {

                const pair = quote.pairDetails[i];

                product.push({
                    LINK_ID: parseInt(pair.proposedDetails.routerlinkId),
                    /* netOtc: `${quote.totalArc}.00`,
                    installOtc: `${quote.totalArc}.00`, */
                    netOtc: Number(quote?.totalArc || 0).toFixed(2),
                    installOtc: Number(quote?.totalArc || 0).toFixed(2),
                    discountOtc: 0,
                    discountArc: 0,
                    //bandwidth: pair?.currentDetails?.bandwidth,
                    //provider: pair?.currentDetails?.provider,
                    //linkType: pair?.currentDetails?.linkType,
                    //linkSpeed: pair?.currentDetails?.linkSpeed,
                    /* discountIncludesOtc: `${quote.totalArc}.00`,
                    discountIncInstallOtc: `${quote.totalOtc}.00`, */
                    discountIncludesOtc: Number(quote?.totalArc || 0).toFixed(2),
                    discountIncInstallOtc: Number(quote?.totalOtc || 0).toFixed(2),
                    shipToAddress: quote.shippingAddress?.shipAddress425,
                    billToAddress: quote.billingAddress?.billAddress425,
                    shipSiteCode: quote.shippingAddress?.shipAddress425?.siteCode,
                    billSiteCode: quote?.billingAddress?.billAddress425?.siteCode,
                    shipGstNo: quote.shippingAddress?.shipAddress425?.gst,
                    //OPG_ATTRIBUTE41: "Point A",
                    //MULTI_LINK_ID: `L${i+1}`,
                    MULTI_LINK_ID: "L1",
                    serial_number: pair?.proposedDetails?.serial_number,
                    desccc: pair?.proposedDetails?.router_type /* === "Cisco ISR 4321" */,
                    ORG_ID: 425,
                });
            }
        } else {
            //
        }

        const itemsField = [];
        const scodId = await networkDB.collection("reqids").findOneAndUpdate(
            { id: "scod_id" },
            { $inc: { reqId: product.length * 2 } }
        );
        let SCOD_ID = scodId.reqId;
        let count = 1;
        let countDec = 1;

        for (const data of product) {
            let itemTypes = [];
            console.log("data.desccc", data.desccc)
            if (quote.quoteType === "routerAmc") {
                switch (data.desccc) {
                    case "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)":
                    case "Router (CISCO 8200 with 3 years warranty)":
                    case "Router (CISCO C8300 with 3 years warranty)":
                        itemTypes = ["LINK", "RC", /* "PRODUCT" *//* , "OT" */];
                        break;
                    case "Member last mile Link Commissioning and router installation":
                        itemTypes = ["OT"];
                        break;
                    default:
                        itemTypes = ["LINK", "RC"/* , "OT", "RC" */];
                        break;
                }
            }

            for (const type of itemTypes) {
                const itemDetails = {
                    PRODUCT: {
                        inventoryItemId:
                            data.desccc === "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                ? 160495
                                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                                    ? 830348
                                    : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                                        ? 1205466
                                        : "",
                        item:
                            data.desccc === "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                ? /* "CPROUT000824" */"NETWORK IS-B2B AMC-RC"
                                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                                    ? "BBSWIT000260"
                                    : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                                        ? "BBROUT000305"
                                        : "",
                        description:
                            data.desccc === "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                ? "ISR4321/K9 : Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                                    ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
                                    : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                                        ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                                        : "",
                        /* listPrice: data.netOtc,
                        netPrice: data.discountIncludesOtc, */
                        listPrice: "0.0",
                        netPrice: "0.0",
                        orderType: "SDSIN_TIS",
                        orderTypeId: 10314,
                        opgFormContext: "Product",
                        serviceref_linkId: null
                    },
                    LINK: {
                        description_prod:
                            data.desccc === "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                ? "ISR4321/K9 : Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)"
                                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                                    ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
                                    : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                                        ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                                        : "",

                        //inventoryItemId: 1243319,
                        inventoryItemId: 1282498,
                        item: "NETWORK IS-B2B AMC",
                        description: "Annual Maintenance Charges",
                        listPrice: "0.0",
                        netPrice: "0.0",
                        orderType: "SDSIN_TIS",
                        orderTypeId: 10314,
                        opgFormContext: "Network IS B2B AMC",
                        serviceref_linkId: null
                    },
                    RC: {
                        //inventoryItemId: 1243320,
                        inventoryItemId: 1282492,
                        item: "NETWORK IS-B2B AMC-RC",
                        description: "Annual Maintenance Charges",
                        /*  listPrice: "0.0",
                         netPrice: "0.0", */
                        listPrice: data.netOtc,
                        netPrice: data.discountIncludesOtc,
                        orderType: "SDSIN_TIS",
                        orderTypeId: 10314,
                        opgFormContext: "Not Applicable",
                        serviceref_linkId: SCOD_ID - 1,
                    },
                    OT: {
                        inventoryItemId: 10913,
                        item: "SAMSS-OT-INS",
                        description: "Installation Charges",
                        listPrice: data.discountIncInstallOtc,
                        netPrice: data.discountIncInstallOtc,
                        orderType: "SDSIN_TIS",
                        orderTypeId: 10314,
                        opgFormContext: "Details",
                        serviceref_linkId: null,
                        //linkId: data.LINK_ID,
                    },
                    /*  LINK: {
                       inventoryItemId: 1190396,
                       item: "OTHER-ISP",
                       description: "Other ISP Links",
                       listPrice: 0,
                       netPrice: 0,
                       orderType: "STLIN_TS_DOM",
                       orderTypeId: 1541,
                       opgFormContext: "Not Applicable",
                     }, */
                }[type];

                let opgValue = {};
                let opg15_valu = null;
                if (quote.quoteType === "mergeDemerge") {
                    opg15_valu = data.desccc
                }
                if (!data.desccc) {
                    opgValue = {
                        OPG_ATTRIBUTE1: type === "LINK" ? data.linkType : null,
                        OPG_ATTRIBUTE2: type === "LINK" ? data.linkSpeed : null,
                        OPG_ATTRIBUTE3: type === "LINK" ? "MBPS" : null,
                        OPG_ATTRIBUTE4: type === "LINK" ? "Leased Line" : null,
                        OPG_ATTRIBUTE5: type === "LINK" ? "EVPL" : null,
                        OPG_ATTRIBUTE8: `Open`,
                        //OPG_ATTRIBUTE32: quote?.pairDetails[0]?.proposedDetails?.linkId,
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE36: type === "OT" ? "100% against Installation" : (data.bandwidth === 'MTNL' || data.bandwidth === 'BSNL') ? "Annual in Advance" : "Quarterly in Advance",
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE40: type === "LINK" ? "New-Link" : null,
                        OPG_ATTRIBUTE41: type === "LINK" ? data.OPG_ATTRIBUTE41 : null,
                        OPG_ATTRIBUTE28: type === "LINK" ? data.bandwidth : null,
                        OPG_ATTRIBUTE47: `5 Years`,
                        OPG_ATTRIBUTE50: type === "LINK" ? "Invoice" : null,
                    };
                } else if (itemDetails.opgFormContext === "Product") {
                    opgValue = {
                        OPG_ATTRIBUTE40: "New-Link",
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE25: "Available",
                        OPG_ATTRIBUTE26: "NA",
                        OPG_ATTRIBUTE27: "Direct Sales",
                        OPG_ATTRIBUTE1: "Sale",
                        //OPG_ATTRIBUTE32: quote?.pairDetails[0]?.proposedDetails?.routerlinkId,
                        OPG_ATTRIBUTE36: "100% in Advance",
                        OPG_ATTRIBUTE50: "Invoice",
                    };
                } else if (itemDetails.opgFormContext === "Details") {
                    opgValue = {
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE36: "100% Against Installation",
                        OPG_ATTRIBUTE1: "NA",
                        OPG_ATTRIBUTE15: opg15_valu
                    };
                } else if (itemDetails.opgFormContext === "Network IS B2B AMC") {
                    opgValue = {
                        OPG_ATTRIBUTE1: "CONSNT",
                        OPG_ATTRIBUTE2: "Router",
                        OPG_ATTRIBUTE3: /* "Ea" */data.serial_number || ""/* ? data.serial_number : "FDO2338M2LT" */,
                        OPG_ATTRIBUTE15: itemDetails.description_prod,
                        OPG_ATTRIBUTE32: quote?.pairDetails[0]?.proposedDetails?.linkId,
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE36: "Single Period Subscription",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE50: "Invoice",
                    };
                } else if (itemDetails.opgFormContext === "Managed NOC") {
                    opgValue = {
                        OPG_ATTRIBUTE40: "New-Link",
                        OPG_ATTRIBUTE7: "Router",
                        OPG_ATTRIBUTE14: "Configuration and Hardware Management",
                        OPG_ATTRIBUTE11: "Yes",
                        //OPG_ATTRIBUTE32: quote?.pairDetails[0]?.proposedDetails?.routerlinkId,
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE36: "Annual in Advance",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE47: `5 Years`,
                    };
                } else if (
                    (data.desccc && itemDetails.opgFormContext === "Not Applicable") || itemDetails.item === "LASTMILE-RC") {
                    opgValue = {
                        OPG_ATTRIBUTE3: type === "RC" ? /* "DAY"  */ data.serial_number || "" /* ? data.serial_number : "FDO2338M2LT" */ : null,
                        OPG_ATTRIBUTE38: quote?.poDeatils?.poReferenceNo,
                        OPG_ATTRIBUTE39: quote?.poDeatils?.poDate,
                        OPG_ATTRIBUTE36: "Single Period Subscription",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE47: `5 Years`,
                    };
                }
                const excludedRouters = [
                    "Cisco ISR 4321 (2GE,2NIM,4G FLASH,4G DRAM,IPB)",
                    "Router (CISCO C8300 with 3 years warranty)"
                ];
                itemsField.push({
                    SCOD_ID: SCOD_ID++,
                    SCQH_ID: reqId,
                    SCLA_LINE_ID: `1.${count++}`,
                    ITEM_TYPE: type,
                    SCLA_LINE_NO: 1,
                    SCLA_LINE_DEC: countDec++,
                    BATCH_ID: reqId,
                    INVENTORY_ITEM_ID: itemDetails.inventoryItemId,
                    ITEM: itemDetails.item,
                    ITEM_DESCRIPTION: itemDetails.description,
                    QUANTITY: 1,
                    LIST_PRICE: itemDetails.listPrice,
                    DISCOUNT: "0.0",
                    NET_PRICE: itemDetails.netPrice,
                    NET_AMOUNT: itemDetails.netPrice,
                    ORDER_TYPE: itemDetails.orderType,
                    ORDER_TYPE_ID: itemDetails.orderTypeId,
                    SERVICE_REF_LINE_ID: itemDetails.serviceref_linkId,
                    CONTRACT_PERIOD: 2,
                    SHIP_SITE_CODE: data.shipSiteCode,
                    BILL_SITECODE: data.billSiteCode,
                    BILL_ADDRESS1: data.billToAddress?.address1,
                    BILL_ADDRESS2: data.billToAddress?.address2 || "-",
                    BILL_ADDRESS3: data.billToAddress?.address3 || "-",
                    BILL_CITY: data.billToAddress?.city,
                    BILL_STATE: data.billToAddress?.state,
                    BILL_REGION: "East",
                    BILL_PIN: data.billToAddress?.pinCode || data.billToAddress?.pincode,
                    BILL_TO_ID: data.billToAddress?.siteUseId,
                    SHIP_TO_ID: data.shipToAddress?.siteUseId,
                    SHIP_ADDRESS1: data.shipToAddress?.address1,
                    SHIP_ADDRESS2: data.shipToAddress?.address2 || "-",
                    SHIP_ADDRESS3: data.shipToAddress?.address3 || "-",
                    SHIP_CITY: data.shipToAddress?.city,
                    SHIP_STATE: data.shipToAddress?.state,
                    SHIP_REGION: "East",
                    SHIP_PIN: data.shipToAddress?.pincode || data.shipToAddress?.pinCode,
                    BU: "NULL",
                    BUSINESS_LINE: "CMS",
                    OPG_FORM_CONTEXT: itemDetails.opgFormContext,
                    ACTIVITY: activityData || "New-Link",
                    //LINK_ID: itemDetails.linkId,
                    OPG_CONTEXT: itemDetails.opgFormContext,
                    BILL_GST_NO: data.billToAddress?.gst,
                    SHIP_GST_NO: data.shipGstNo,
                    ORG_ID: data.ORG_ID || 425,
                    //MODEL_TYPE: "OSP-P2P",
                    MODEL_TYPE: null,
                    MULTI_LINK_ID: null,
                    PARENT_CHILD_FLAG: "C",
                    FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
                    ...opgValue,
                });
            }
        }

        /*  const erpPush = await  db.collection("erporderjsons").insertOne({
           reqId: reqId,
           product: "NSE-addRouter",
           erpJson: { HEADER: headersField, ITEMS: itemsField },
         }); */
        res.send({ HEADER: headersField, ITEMS: itemsField });
    } catch (err) {
        console.error(err);
        res.status(500).send({ error: err.message || "Internal Server Error" });
    }
};

//ui apis
exports.get_mnglink_data = async (req, res, next) => {
    const { linkId } = req.body;
    try {
        const dbConfig = {
            user: process.env.ORACAL_USERNAME,
            password: process.env.ORACAL_PASSWORD,
            connectString: process.env.ORACAL_CONNECTIONSTRING,
        };
        const oracleDb = await oracledb.getConnection(dbConfig);

        const amcQuory = `select * from APPS.sify_consol_link_inv_V@BI2APPS where link_id ='${linkId}'`;
        const outData = await oracleDb.execute(amcQuory, [], {
            outFormat: oracledb.OUT_FORMAT_OBJECT,
        });
        const oracleData = outData.rows[0];
        console.log("ormdata_Count", oracleData)
        let db_inData

        if (!oracleData) {
            return res.status(200).json({
                status: "Error",
                message: `No data found for Link ID: ${linkId}`,
            });
        }
        else if (oracleData) {

            db_inData = {
                /* reqId: reqId,
                noOfLink: "single",
                companyId: "", */
                ebsAccountNo: oracleData.CUSTOMER_CODE,
                companyName: oracleData.CUSTOMER_NAME,
                billingAddress: {
                    billToId: oracleData.BILL_TO_ID,
                    siteCode: oracleData.BILL_LOCATION,
                    address: oracleData.BILL_TO_ADDRESS,
                    address1: oracleData.BILL_ADDRESS1,
                    address2: oracleData.BILL_ADDRESS2,
                    address3: oracleData.BILL_ADDRESS3,
                    address4: oracleData.BILL_ADDRESS4,
                    city: oracleData.BILL_CITY,
                    state: oracleData.BILL_STATE,
                    pinCode: oracleData.BILL_POSTAL_CODE,
                    gst: oracleData.BILL_GSTN_NO || "UNREGISTERED",
                },
                shippingAddress: {
                    siteCode: oracleData.SITE_CODE,
                    shipToId: oracleData.SHIP_TO_ID,
                    address: oracleData.SHIP_TO_ADDRESS,
                    address1: oracleData.SHIP_ADDRESS1,
                    address2: oracleData.SHIP_ADDRESS2,
                    address3: oracleData.SHIP_ADDRESS3,
                    address4: oracleData.SHIP_ADDRESS4,
                    city: oracleData.SHIP_CITY,
                    state: oracleData.SHIP_STATE,
                    pinCode: oracleData.SHIP_POSTAL_CODE,
                    gst: oracleData.SHIP_GSTN_NO || "UNREGISTERED",
                },
                linkId: oracleData.LINK_ID,
                /* pairDetails: [
                    {
                        type: "pair1",
                        provisionType: "New-Link",
                        proposedDetails: {
                            routerlinkId: oracleData.LINK_ID,
                            router_type: data.Router_Model,
                            arc: data.RC
                        }
                    }
                ],
                isActive: true,
                totalOtc: 0,
                totalArc: arcAmount,
                totalPrice: arcAmount,
                status: "Draft",
 
                request_date: new Date(),
                createdDate: new Date(),
                quoteType: "routerAmc",
                orderType: "bulk_routerAmc", */
            }
        }
        res.status(200).json({
            status: "Success",
            data: db_inData,
        });
    } catch (error) {
        console.error('Transaction Error:', error);
        res.status(500).json({
            status: "Error",
            message: 'Failed to process bulk data',
            error: error.message,
            stack: process.env.NODE_ENV === 'dev' ? error.stack : undefined
        });
    }
}
exports.create_routerAmc = async (req, res, next) => {
    const { body } = req;
    try {
        const { refId, linkId, reqId, ebsAccountNo, companyId, companyName, createdBy, billingAddress, shippingAddress, pairDetails, pageTracker } = body;

        const serialNumbers = pairDetails
            .map(p => p?.proposedDetails?.serial_number)
            .filter(sn => sn && sn.trim() !== "");

        let exist_serial;
        if (reqId === 0 || refId === 0) {
            exist_serial = await RouterAmc.findOne({
                "pairDetails.proposedDetails.serial_number": { $in: serialNumbers }
            });
        } else {
            exist_serial = await RouterAmc.findOne({
                "pairDetails.proposedDetails.serial_number": { $in: serialNumbers },
                _id: { $ne: refId }
            });
        }

        if (exist_serial) {
            return res.status(200).send({
                status: "Error",
                message: `Serial Number ${exist_serial.pairDetails[0].proposedDetails.serial_number} already exists.`
            });
        }

        let savedData
        if (reqId === 0 || refId === 0) {

            const reqId_db = await networkDB.collection("reqids").findOneAndUpdate(
                { id: "req_id" }, { $inc: { reqId: 1 } }
            );
            //const reqId = reqId_db.reqId;
            const arcAmount = pairDetails.reduce((total, pair) => total + (pair.proposedDetails.arc || 0), 0);
            const pairDetailAdd = pairDetails.map(pair => ({
                ...pair,
                /* proposedDetails: {
                    ...pair.proposedDetails,
                    arc: pair.proposedDetails.arc || 0
                }, */
                provisionType: "New-Link"
            }))

            const new_data = {
                reqId: reqId_db.reqId,
                noOfLink: "single",
                companyId: companyId || "",
                createdBy: createdBy,
                ebsAccountNo: ebsAccountNo,
                companyName: companyName,
                billingAddress: billingAddress,
                shippingAddress: shippingAddress,
                pairDetails: pairDetailAdd,
                isActive: true,
                totalOtc: 0,
                totalArc: arcAmount,
                totalPrice: arcAmount,
                total_stl_Price: 0,
                total_sdsl_Price: arcAmount,
                status: "Draft",

                request_date: new Date(),
                createdDate: new Date(),
                quoteType: "routerAmc",
                // orderType: "bulk_routerAmc",
                pageTracker: pageTracker || "routerAmc",
            }

            const newRouterAmc = new RouterAmc(new_data);
            savedData = await newRouterAmc.save();
            console.log("new_data", new_data);
            const reqiddetailslogs = await networkDB.collection("reqiddetailslogs").insertOne({
                reqId: savedData.reqId,
                customerCode: savedData.ebsAccountNo,
                customerName: savedData.companyName,
                product: "NSE",
                sub_product: "Router AMC",
                createdAt: new Date(),
            })

        } else {
            const quoteref = await RouterAmc.findOne({ _id: refId });
            if (!quoteref) {
                return res.status(200).send({ status: "Error", message: "ReferenceId not found" });
            }
            if (["DRAFT", "Draft", "Awaiting Submission"].includes(quoteref.status)) {

                console.log("originalId", quoteref.pairDetails[0].proposedDetails.linkId)
                console.log("linkId", linkId)
                console.log("refId", refId)
                if (quoteref.pairDetails[0].proposedDetails.linkId !== linkId && quoteref._id !== refId) {
                    return res
                        .status(200)
                        .send({ status: "Error", message: "The customer's Request ID does not match the request" });
                }
                const updatedPairDetails = pairDetails.map(pair => ({
                    ...pair,
                    provisionType: "New-Link"
                }));
                const arcAmount = updatedPairDetails.reduce(
                    (total, pair) => total + (pair.proposedDetails?.arc || 0),
                    0
                );
                savedData = await RouterAmc.findOneAndUpdate(
                    { _id: refId },
                    {
                        $set: {
                            pairDetails: updatedPairDetails,
                            billingAddress: {
                                ...quoteref.billingAddress,
                                ...billingAddress
                            },
                            shippingAddress: {
                                ...quoteref.shippingAddress,
                                ...shippingAddress
                            },
                            totalOtc: 0,
                            totalArc: arcAmount,
                            totalPrice: arcAmount,
                            total_stl_Price: 0,
                            total_sdsl_Price: arcAmount
                        }
                    },
                );
            } else {
                return res.status(200).send({ status: "Error", message: "Your Order has been already Placed." });
            }
        }
        res.status(200).json({
            status: "Success",
            message: "Router AMC Created Successfully",
            reqId: savedData.reqId,
            refId: savedData._id
        });


    } catch (error) {
        console.log("error", error);
    }
}
exports.deleteQuote = async (req, res) => {
    try {
        const { refId } = req.params;
        const quoteref = await RouterAmc.findOne({ _id: refId });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quoteref;

        const result = await RouterAmc.findOneAndDelete({ reqId });

        if (!result) {
            return res.status(404).json({ message: "Record not found" });
        }

        res.status(200).json({ message: "Record deleted successfully" });
    } catch (error) {
        res.status(200).json({ message: "Server error", error });
    }
};
exports.get_quote = async (req, res, next) => {
    try {
        const { refId } = req.body;

        const quote = await RouterAmc.findOne({ _id: refId });
        if (!quote) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quote;
        res.status(200).send({
            status: "Success",
            data: quote,
            refId: quote._id,
        });

    } catch (error) {
        console.log("error1", error);
        next("The customer's Request ID does not match the request");
    }
};
async function convertImageToPDF(imageBuffer, outputPath) {
    try {
        const pdfDoc = await PDFDocument.create();

        const header = imageBuffer.slice(0, 8).toString("hex");
        let imageFormat = "png";
        if (header.startsWith("ffd8")) imageFormat = "jpeg";
        else if (header.startsWith("89504e470d0a1a0a")) imageFormat = "png";

        const image =
            imageFormat === "jpeg"
                ? await pdfDoc.embedJpg(imageBuffer)
                : await pdfDoc.embedPng(imageBuffer);

        const page = pdfDoc.addPage([image.width, image.height]);
        page.drawImage(image, {
            x: 0,
            y: 0,
            width: image.width,
            height: image.height,
        });

        const pdfBytes = await pdfDoc.save();
        fs.writeFileSync(outputPath, pdfBytes);

        console.log(`Image converted and saved as PDF → ${outputPath}`);
    } catch (error) {
        console.error("Error converting image to PDF:", error);
        throw error;
    }
}
exports.upload_documents = async (req, res, next) => {
    try {
        const { refId, type, size } = req.body;
        const file = req.file;

        if (!file) {
            return res.status(200).send({ status: "Error", message: "No file uploaded" });
        }

        const quoteref = await RouterAmc.findOne({ _id: refId });
        if (!quoteref) {
            return res.status(200).send({ status: "Error", message: "Reference ID not found" });
        }

        let uploadDirectory;
        let fileName;

        if (type === "poDoc") {
            uploadDirectory = path.resolve("uploads/po/");
            fileName = `${refId}_po.pdf`;
        } else if (type === "cafDoc") {
            uploadDirectory = path.resolve("uploads/caf/");
            fileName = `${refId}_caf.pdf`;
        } else if (type === "billing") {
            uploadDirectory = path.resolve("uploads/gst/");
            fileName = `${refId}_bill.pdf`;
        } else if (type === "shipping") {
            uploadDirectory = path.resolve("uploads/gst/");
            fileName = `${refId}_ship.pdf`;
        } else {
            return res.status(200).send({ status: "Error", message: "Invalid document type" });
        }

        if (!fs.existsSync(uploadDirectory)) {
            fs.mkdirSync(uploadDirectory, { recursive: true });
        }

        const filePath = path.join(uploadDirectory, fileName);

        const mimeType = file.mimetype.toLowerCase();
        if (mimeType.includes("image")) {
            await convertImageToPDF(file.buffer, filePath);
        } else if (mimeType.includes("pdf")) {
            fs.writeFileSync(filePath, file.buffer);
        } else {
            return res.status(200).send({ status: "Error", message: "Only image or PDF files are supported" });
        }

        if (type === "poDoc") {
            quoteref.poDeatils = {
                ...quoteref.poDeatils,
                poDocument: fileName,
                poDocumentSize: size,
                isDefault: false
            };
        }
        else if (type === "cafDoc") {
            quoteref.poDeatils = {
                ...quoteref.poDeatils,
                cafDocument: fileName,
                cafDocumentSize: size,
                isDefault: false
            };
        }
        else if (type === "shipping") {
            quoteref.shippingAddress = {
                ...quoteref.shippingAddress,
                gstDoc: fileName,
                isShippinGst: true,
                gstDoc_size: size,
            };
        } else if (type === "billing") {
            quoteref.billingAddress = {
                ...quoteref.billingAddress,
                gstDoc: fileName,
                isBillinGst: true,
                gstDoc_size: size,
            };
        }


        await quoteref.save();

        return res.status(200).send({
            status: "Success",
            fileName: fileName,
            message: `${type === "poDoc" ? "PO" : type === "cafDoc" ? "CAF" : type === "shipping" ? "Shipping GST" : "Billing GST"} document uploaded successfully`,
        });

    } catch (error) {
        console.error("Error uploading document:", error);
        next("The customer's Request ID does not match the request");
    }
};
exports.view_documents = async (req, res, next) => {
    try {
        const { refId, type } = req.params;
        const quoteref = await RouterAmc.findOne({ _id: refId });
        if (!quoteref) {
            return res.status(200).send({ status: "Error", message: "Reference ID not found" });
        }
        let uploadDirectory;
        let fileName;
        if (type === "poDoc") {
            uploadDirectory = path.resolve("uploads/po/");
            fileName = quoteref.poDeatils?.poDocument;
        }
        else if (type === "cafDoc") {
            uploadDirectory = path.resolve("uploads/caf/");
            fileName = quoteref.poDeatils?.cafDocument;
        }
        else if (type === "shipping") {
            uploadDirectory = path.resolve("uploads/gst/");
            fileName = quoteref.shippingAddress?.gstDoc;
        }
        else if (type === "billing") {
            uploadDirectory = path.resolve("uploads/gst/");
            fileName = quoteref.billingAddress?.gstDoc;
        }
        else {
            return res.status(400).send({ status: "Error", message: "Invalid document type" });
        }
        if (!fileName) {
            return res.status(404).send({ status: "Error", message: "Document not found" });
        }
        const filePath = path.join(uploadDirectory, fileName);
        if (!fs.existsSync(filePath)) {
            return res.status(404).send({ status: "Error", message: "File not found on server" });
        }

        var data = fs.readFileSync(filePath);
        res.contentType("application/pdf");
        res.send(data);
    } catch (error) {
        console.error("Error viewing document:", error);
        next("The customer's Request ID does not match the request");
    }
};
exports.delete_documents = async (req, res, next) => {
    try {
        const { refId, type } = req.params;
        const quoteref = await RouterAmc.findOne({ _id: refId });
        if (!quoteref) {
            return res.status(200).send({ status: "Error", message: "Reference ID not found" });
        }
        let uploadDirectory;
        let fileName;
        if (type === "poDoc") {
            uploadDirectory = path.resolve("uploads/po/");
            fileName = quoteref.poDeatils?.poDocument;
        }
        else if (type === "cafDoc") {
            uploadDirectory = path.resolve("uploads/caf/");
            fileName = quoteref.poDeatils?.cafDocument;
        }
        else if (type === "shipping") {
            uploadDirectory = path.resolve("uploads/gst/");
            fileName = quoteref.shippingAddress?.gstDoc;
        }
        else if (type === "billing") {
            uploadDirectory = path.resolve("uploads/gst/");
            fileName = quoteref.billingAddress?.gstDoc;
        }
        else {
            return res.status(200).send({ status: "Error", message: "Invalid document type" });
        }
        if (!fileName) {
            return res.status(200).send({ status: "Error", message: "Document not found" });
        }
        const filePath = path.join(uploadDirectory, fileName);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
        if (type === "poDoc") {
            quoteref.poDeatils = {
                ...quoteref.poDeatils,
                poDocument: null,
                poDocumentSize: null,
                isDefault: false
            };
        } else if (type === "cafDoc") {
            quoteref.poDeatils = {
                ...quoteref.poDeatils,
                cafDocument: null,
                cafDocumentSize: null,
                isDefault: false
            };
        } else if (type === "shipping") {
            quoteref.shippingAddress = {
                ...quoteref.shippingAddress,
                gstDoc: null,
                isShippinGst: null,
                gstDoc_size: null,
            };
        } else if (type === "billing") {
            quoteref.billingAddress = {
                ...quoteref.billingAddress,
                gstDoc: null,
                isBillinGst: null,
                gstDoc_size: null,
            };
        }
        await quoteref.save();
        return res.status(200).send({
            status: "Success",
            message: `${type === "poDoc" ? "PO" : type === "cafDoc" ? "CAF" : type === "shipping" ? "Shipping GST" : "Billing GST"} document deleted successfully`,
        });
    } catch (error) {
        console.error("Error deleting document:", error);
        next("The customer's Request ID does not match the request");
    }
};
/* const validGstcheck = async (reqId) => {
    const quote = await RouterAmc.findOne({ reqId });
    if (!quote) {
        return { status: "Error", message: "Quote not found" };
    }

    const gstcheck = ["UNREGISTERED", "-", "", null, undefined];
    const isInvalidGST = (gst) =>
        !gst || gstcheck.includes(gst.trim?.().toUpperCase?.() || gst);

    const { billingAddress, shippingAddress } = quote;

    if (billingAddress) {
        const billGst = billingAddress?.gst || billingAddress?.gstnNo;

        if (isInvalidGST(billGst)) {
            const hasValidBillDoc =
                billingAddress?.gstDoc && billingAddress.gstDoc.trim() !== "";

            if (!hasValidBillDoc) {
                return {
                    status: "Error",
                    message: "Please update GST No in Billing Address before proceeding.",
                };
            }
        }
    }

    if (shippingAddress) {
        const shipGst = shippingAddress?.gst || shippingAddress?.gstnNo;

        if (isInvalidGST(shipGst)) {
            const hasValidShipDoc =
                shippingAddress?.gstDoc && shippingAddress.gstDoc.trim() !== "";

            if (!hasValidShipDoc) {
                return {
                    status: "Error",
                    message: "Please update GST No in Shipping Address before proceeding.",
                };
            }
        }
    }

    return { status: "Success" };
}; */
const validGstcheck = async (reqId) => {

    const quote = await RouterAmc.findOne({ reqId });

    if (!quote) {
        return {
            status: "Error",
            message: "Quote not found",
        };
    }

    const gstcheck = ["UNREGISTERED", "-", "", null, undefined];

    const isInvalidGST = (gst) =>
        !gst || gstcheck.includes(gst?.trim?.().toUpperCase?.() || gst);

    const checkNoGstFile = (ebsAccountNo, state) => {

        const filePath = path.join(
            appRoot,
            "uploads",
            "no_gst",
            `${ebsAccountNo}-${state}`.toUpperCase() + ".pdf"
        );

        console.log("Checking file path:", filePath);

        return fs.existsSync(filePath);
    };

    const {
        billingAddress,
        shippingAddress,
    } = quote;

    if (billingAddress) {

        const billGst =
            billingAddress?.gst || billingAddress?.gstnNo;

        if (isInvalidGST(billGst)) {

            const fileExists = checkNoGstFile(quote?.ebsAccountNo, billingAddress?.state);

            if (!fileExists) {
                return { status: "Error", message: "No GST document not uploaded for Billing Address", };
            }
        }
    }

    if (shippingAddress) {

        const shipGst =
            shippingAddress?.gst || shippingAddress?.gstnNo;

        if (isInvalidGST(shipGst)) {

            const fileExists = checkNoGstFile(quote?.ebsAccountNo, shippingAddress?.state);

            if (!fileExists) {
                return { status: "Error", message: "No GST document not uploaded for Shipping Address", };
            }
        }
    }

    return {
        status: "Success",
    };
};
async function cust_ErpAddress(req, data) {
    console.log("cust address view called UI");

    const oracleDb = await oracledb.getConnection(dbConfig);

    const billingAddress = data.billingAddress;
    const shippingAddress = data.shippingAddress;

    let result425 = {
        billingFound: false,
        shippingFound: false
    };

    const siteTypes = [
        {
            key: "billingFound",
            type: "BILL_TO",
            siteCode: billingAddress.siteCode,
            siteUseId: billingAddress.billToId,
            gst: billingAddress.gst
        },
        {
            key: "shippingFound",
            type: "SHIP_TO",
            siteCode: shippingAddress.siteCode,
            siteUseId: shippingAddress.shipToId,
            gst: shippingAddress.gst
        }
    ];

    for (const site of siteTypes) {
        let query
        if (
            !site.gst ||
            ["", "UNREGISTERED", "-", null, undefined].includes(site.gst.trim().toUpperCase())
        ) {
            console.log("no gst find")
            query = `
                SELECT * 
                FROM apps.sify_cpq_cust_address_v@BI2APPS 
                WHERE account_number = '${data.ebsAccountNo}'
                AND site_use_code = '${site.type}'
                AND site_code = '${site.siteCode}'
                AND site_use_id = '${site.siteUseId}'
                AND org_id = '425'
            `;
        } else {
            console.log("with gst find")
            query = `
                SELECT * 
                FROM apps.sify_cpq_cust_address_v@BI2APPS 
                WHERE account_number = '${data.ebsAccountNo}'
                AND site_use_code = '${site.type}'
                AND site_code = '${site.siteCode}'
                AND site_use_id = '${site.siteUseId}'
                AND gst_no = '${site.gst}'
                AND org_id = '425'
            `;
        }


        print(`${site.type} Query:`, query);

        const result = await oracleDb.execute(query, [], {
            outFormat: oracledb.OUT_FORMAT_OBJECT
        });

        const row = result.rows[0];

        print(`${site.type} result:`, row);

        if (row) {
            result425[site.key] = true;
        }
    }

    await oracleDb.close();

    return {
        status: result425.billingFound || result425.shippingFound ? "Success" : "Error",
        ...result425
    };
}

exports.postPOdetails = async (req, res, next) => {
    const { refId, poDeatils, pageTracker, linkId } = req.body;

    try {
        const quoteref = await RouterAmc.findOne({ _id: refId });
        if (!quoteref) {
            return res.status(200).send({ status: "Error", message: "ReferenceId not found" });
        }

        console.log("originalId", quoteref.pairDetails[0].proposedDetails.linkId)
        console.log("linkId", linkId)
        console.log("refId", refId)
        if (quoteref.pairDetails[0].proposedDetails.linkId !== linkId && quoteref._id !== refId) {
            return res
                .status(200)
                .send({ status: "Error", message: "The customer's Request ID does not match the request" });
        }
        console.log("quoteref.status", quoteref.status)
        if (["DRAFT", "Draft", "Awaiting Submission"].includes(quoteref.status)) {
            const { reqId } = quoteref;

            const gstResult = await validGstcheck(reqId);
            if (gstResult.status === "Error") {
                return res.status(200).json(gstResult);
            }

            let isDefault /* = poDeatils?.isDefault || true; */
            let poReferenceNo;
            let poDate;
            let ISOpoDate;

            if (isDefault || !poDeatils) {
                poReferenceNo = `PO-${reqId}`;
                poDate = moment().format("DD-MMM-YY").toUpperCase();
                //ISOpoDate = new Date();
                ISOpoDate = new Date().toISOString();
                isDefault = true;
            } else {
                isDefault = false;
                poReferenceNo = poDeatils?.poReferenceNo || quoteref.poDeatils?.poReferenceNo || `PO-${reqId}`;
                poDate = poDeatils?.poDate
                    ? moment(poDeatils.poDate).format("DD-MMM-YY").toUpperCase()
                    : quoteref.poDeatils?.poDate ||
                    moment().format("DD-MMM-YY").toUpperCase();
                ISOpoDate = poDeatils?.poDate
                /*  ? new Date(poDeatils.poDate)
                 : quoteref.poDeatils?.ISOpoDate || new Date(); */
            }

            const cust_view = await cust_ErpAddress(req, quoteref);
            console.log("cust_view", cust_view);
            if (cust_view.billingFound) {
                console.log("billingFound");
                const billing = quoteref.billingAddress;
                const billVersion = {
                    address1: billing.address1,
                    address2: billing.address2,
                    address3: billing.address3,
                    city: billing.city,
                    state: billing.state,
                    pincode: billing.pinCode || billing.pincode,
                    gst: billing.gst,
                    siteUseId: billing.billToId,
                    siteCode: billing.siteCode
                };

                await RouterAmc.updateOne(
                    { _id: refId },
                    { $set: { "billingAddress.billAddress425": billVersion } }
                );
            } else {
                console.log("billing not found");
                const erpbill = await erpBillAddress(req, quoteref.billingAddress, quoteref.ebsAccountNo, quoteref._id);
                await RouterAmc.updateOne(
                    { _id: refId },
                    { $set: { "billingAddress.billAddress425": erpbill.billAddress425 } }
                );
            }

            if (cust_view.shippingFound) {
                console.log("shippingFound");
                const shipping = quoteref.shippingAddress;
                const shipVersion = {
                    address1: shipping.address1,
                    address2: shipping.address2,
                    address3: shipping.address3,
                    city: shipping.city,
                    state: shipping.state,
                    pincode: shipping.pinCode || shipping.pincode,
                    gst: shipping.gst,
                    siteUseId: shipping.shipToId,
                    siteCode: shipping.siteCode
                };

                await RouterAmc.updateOne(
                    { _id: refId },
                    { $set: { "shippingAddress.shipAddress425": shipVersion } }
                );
            } else {
                console.log("shipping not found");
                const erpship = await erpshipAddress(req, quoteref.shippingAddress, quoteref.ebsAccountNo, quoteref._id);
                await RouterAmc.updateOne(
                    { _id: refId },
                    { $set: { "shippingAddress.shipAddress425": erpship.shipAddress425 } }
                );
            }
            quoteref.poDeatils = {
                ...quoteref.poDeatils,
                poReferenceNo,
                poDate,
                ISOpoDate,
                isDefault,
            };

            quoteref.status = "Awaiting Submission",
                quoteref.pageTracker = pageTracker || "billAndShip"
            const updatedQuote = await quoteref.save();

            return res.status(200).json({
                status: "Success",
                message: "Pricing and PO details updated successfully",
                refId: updatedQuote._id,
                poDeatils: updatedQuote.poDeatils
            });

        } else {
            return res.status(200).send({ status: "Error", message: "Your Order has been already Placed." });
        }
    } catch (error) {
        console.error("error", error);

        const quote = await RouterAmc.findOne({ _id: refId });
        const { reqId } = quote;
        await NseErrLog.create({
            reqId: reqId,
            urlPath: req.path,
            message: error.message || "Unknown Error",
            stack: error.stack || "No stack trace",
            responseData: error.response?.data || "No response data",
            quoteType: quote?.quoteType,
            config: JSON.stringify(error.config) || "No config data",
            errorDetails: JSON.stringify(error),
            date: new Date(),
            isoDate: new Date(),
        });
        try {
            errorMail.errorMail(reqId);
        } catch (mailErr) {
            console.error("Failed to send error email:", mailErr);
        }
        next("The customer's Request ID does not match the request");
    }
};
exports.place_order = async (req, res, next) => {
    const { refId, linkId } = req.body;
    try {
        const quoteref = await RouterAmc.findOne({ _id: refId });
        if (!quoteref) {
            return res.status(200).send({ status: "Error", message: "ReferenceId not found" });
        }
        console.log("originalId", quoteref.pairDetails[0].proposedDetails.linkId)
        console.log("linkId", linkId)
        console.log("refId", refId)
        if (quoteref.pairDetails[0].proposedDetails.linkId !== linkId && quoteref._id !== refId) {
            return res
                .status(200)
                .send({ status: "Error", message: "The customer's Request ID does not match the request" });
        }
        console.log("quoteref.status", quoteref.status)
        if (["DRAFT", "Draft", "Awaiting Submission"].includes(quoteref.status)) {
            try {
                //await delay(5000)
                const payload = {
                    reqId: `NseRouter-SO-${quoteref.reqId}`,
                    status: "Order Signed"
                };
                const erp = await axios.post(`${process.env.APP_PATH}/onesify/nse/router_amc/change_quote_status`, payload);
                console.log("erp response", erp.data);
                if (erp.data.status === "Success") {
                    return res.status(200).json({
                        status: "Success",
                        message: "Order Placed successfully.",
                        reqId: quoteref.reqId
                    });
                } else {
                    return res.status(200).json({
                        status: "Error",
                        message: "Failed to Awaiting Submission."
                    });
                }
            } catch (error) {
                console.error("ERP Error:", error);
                return res.status(200).json({
                    status: "Error",
                    message: "Failed to Awaiting Submission."
                });
            }
        } else if (quoteref.status === "Order Submitted") {
            return res.status(200).send({ status: "Error", message: "Your Order has been Submitted." });
        }
        else {
            return res.status(200).send({ status: "Error", message: "Your Order has been already Placed." });
        }
    } catch (error) {
        console.error("error", error);
        next("The customer's Request ID does not match the request");
    }
};
exports.bulk_order_place = async (req, res, next) => {
    const { reqIds } = req.body;
    try {
        let ordersAll
        if (!reqIds || !Array.isArray(reqIds) || reqIds.length === 0) {
            ordersAll = await RouterAmc.find({ status: "Awaiting Submission" }).and({ orderType: "bulkOrders" });
        } else {
            ordersAll = await RouterAmc.find({ reqId: { $in: reqIds } }).and({ status: "Awaiting Submission" }).and({ orderType: "bulkOrders" });
        }
        print("ordersAll", ordersAll.length);
        for (const order of ordersAll) {
            try {
                const payload = {
                    reqId: `NseRouter-SO-${order.reqId}`,
                    status: "Order Signed"
                };
                print("payload", payload);
                const erp = await axios.post(`${process.env.APP_PATH}/onesify/nse/router_amc/change_quote_status`, payload);
                print("erp response", erp.data);
                if (erp.data.status === "Success") {
                    print(`Order Placed successfully for reqId ${order.reqId}`);
                    await db.collection("bulk_routeramc").updateOne(
                        { reqId: order.reqId },
                        { $set: { orderStatus: "Order Placed", order_signedDate: new Date() } }
                    );
                } else {
                    print(`Failed to place order for reqId ${order.reqId}`);
                    await db.collection("bulk_routeramc").updateOne(
                        { reqId: order.reqId },
                        { $set: { orderStatus: "Failed to place order" } }
                    );
                }
            } catch (error) {
                console.error(`ERP Error for reqId ${order.reqId}:`, error);
                await db.collection("bulk_routeramc").updateOne(
                    { reqId: order.reqId },
                    { $set: { orderStatus: "Failed to place order", reason: error.message } }
                );
            }
        }
        res.status(200).json({
            status: "Success",
            message: "Bulk order processing completed."
        });

    }
    catch (error) {
        console.error("error", error);
        next("The customer's Request ID does not match the request");
    }
}

exports.editGst = async (req, res, next) => {
    const { refId, linkId, gst, type } = req.body;

    try {
        const quoteref = await RouterAmc.findOne({ _id: refId });
        if (!quoteref) {
            return res.status(200).send({ status: "Error", message: "ReferenceId not found" });
        }

        console.log("originalId", quoteref.pairDetails[0].proposedDetails.linkId)
        console.log("linkId", linkId)
        console.log("refId", refId)
        if (quoteref.pairDetails[0].proposedDetails.linkId !== linkId && quoteref._id !== refId) {
            return res
                .status(200)
                .send({ status: "Error", message: "The customer's Request ID does not match the request" });
        }
        console.log("quoteref.status", quoteref.status)
        if (["DRAFT", "Draft", "Awaiting Submission"].includes(quoteref.status)) {
            let updateField = {};
            switch (type) {
                case "shipping":
                    updateField = {
                        "shippingAddress.gst": gst,
                    };
                    break;
                case "pointB":
                    updateField = {
                        "pairDetails.0.proposedDetails.pointB.gstnNo": gst,
                    };
                    break;
                case "billing":
                    updateField = {
                        "billingAddress.gst": gst,
                    };
                    break;
                default:
                    return res.status(200).json({
                        status: "Error",
                        message: "Invalid type. Allowed values are 'pointA', 'pointB', or 'billing'.",
                    });
            }

            const updatedDoc = await RouterAmc.findOneAndUpdate(
                { _id: refId },
                { $set: updateField, pageTracker: "billing" },
                { new: true }
            );
            res.status(200).json({
                status: "Success",
                data: updatedDoc,
                refId: updatedDoc._id,
            });
        } else {
            return res.status(200).json({
                status: "Error",
                message: "Your Order has been already Placed.",
            });
        }

    } catch (error) {
        console.error(error);
        res.status(200).json({ status: "Error", message: "Failed to update GST number." });
    }
};



