
//const newP2PQuote = require("../model/newP2PQuote");
//const nseErrLog = require("../model/nseErrLog");
const common = require("../newCommon");
const errorMail = require("./p2pQuotes");
const addRouter = require("./addRouter");
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB, closeDB } = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const mongoose = require('mongoose');

//const Quote = require("../model/newQuote");
const handlebars = require("handlebars");
//const modemcharges = require("../model/modemcharges");
//const { networkDB, db } = require("../db_config");
const logger = require("../config/winston");
const fs = require("fs");
const multer = require("multer");
const path = require("path");
//const currentDate = moment().format();
const moment = require("moment");
const Handlebars = require("handlebars");
const crypto = require("crypto");
const { Parser } = require("json2csv");
const oracledb = require("oracledb");
const axios = require("axios");
const https = require("https");
//const Terms = require("../model/termsAndCondition");
const puppeteer = require("puppeteer");
//const linkId = require("../model/linkId");
const { PDFDocument } = require("pdf-lib");
const { error } = require("console");

Handlebars.registerHelper("safeAccess", (obj, key) => {
  return obj && obj[key] ? obj[key] : "";
});
Handlebars.registerHelper("equals", function (arg1, arg2, options) {
  if (arg1 === arg2) {
    return options.fn(this);
  } else {
    return options.inverse(this);
  }
});
Handlebars.registerHelper("Or", function (provisionType, ...options) {
  const values = options.slice(0, -1);
  if (values.includes(provisionType)) {
    return "checked";
  } else {
    return "";
  }
});
Handlebars.registerHelper("Notequals", function (arg1, arg2, options) {
  if (arg1 !== arg2) {
    return options.fn(this);
  } else {
    return options.inverse(this);
  }
});
Handlebars.registerHelper("neq", function (a, b, options) {
  if (a !== b) {
    return options.fn(this);
  } else {
    return options.inverse(this);
  }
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
  const existingQuote = await NewP2PQuote.findOne({ reqId: reqID });
  console.log("existingQuote", existingQuote._id)
  let signedPdfUrl
  if (existingQuote.approvalMail === "YES") {
    signedPdfUrl = `${process.env.APP_PATH}/onesify/nse/pop/get_sign_doc/po-so-${existingQuote._id}`;
  } else {
    signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/PtoPpop-SO-${reqID}`;
  }
  console.log("signedPdfUrl", signedPdfUrl)
  const pdfPath = `${appRoot}/uploads/signedOrders/PtoPpop-SO-${reqID}.pdf`;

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
  console.log(result);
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
  const autoCode = crypto.randomBytes(4).toString("hex");
  let siteCode = city.toUpperCase() + "-" + autoCode.toUpperCase();
  return siteCode;
};
const removeQuotes = (str) => {
  return str ? str.replace(/['"]/g, "") : str;
};
const erpshipAddress = async (req, reqId, dataValue, ebsAccountNo,) => {
  console.log("dataValue.city", dataValue.city);
  let shipSiteCode = await generateSiteCode(dataValue.city);
  let shipAddress1 = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2
      ? removeQuotes(dataValue.address2)
      : "-",
    ADDRESS3: removeQuotes(dataValue.address3),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pincode || dataValue.postalCode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "425",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  console.log("shipSiteCode", shipSiteCode)
  console.log("shipAddressA", shipAddress1)
  let shipTo425;
  let result1, shipTo1, sitecode;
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

      sitecode = shipSiteCode;

      shipAddress425 = {
        address1: dataValue.address1,
        address2: dataValue.address2
          ? removeQuotes(dataValue.address2)
          : "-",
        address3: removeQuotes(dataValue.address3),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gstnNo || "UNREGISTERED",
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
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
    await NseErrLog.create({
      reqId: reqId,
      urlPath: "erpshipAddress",
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace",
      responseData: error.response?.data || "No response data",
      quoteType: quote?.quoteType,
      // config: JSON.stringify(error.config) || "No config data",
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
    throw "Temporary service outage. Please try again later.";
  }
  const quote = await NewP2PQuote.findOne({ reqId: reqId });

  const updateData = await NewP2PQuote.updateOne(
    {
      reqId: reqId,
    },
    {
      $set: {
        "pairDetails.0.currentDetails.pointA.shippingAddress.shipTo1": shipTo1,
        "pairDetails.0.currentDetails.pointA.shippingAddress.siteCode1": sitecode,
        "pairDetails.0.currentDetails.pointA.shipAddress425": shipAddress425,

        ...(quote.pairDetails.length > 1 && {
          "pairDetails.1.currentDetails.pointA.shippingAddress.shipTo1": shipTo1,
          "pairDetails.1.currentDetails.pointA.shippingAddress.siteCode1": sitecode,
          "pairDetails.1.currentDetails.pointA.shipAddress425": shipAddress425
        })
      },
    }
  );
  return { shipTo1, sitecode };
};
const erpshipAddressB = async (req, reqId, dataValue, ebsAccountNo,) => {
  console.log("dataValue.city", dataValue.city);
  let shipSiteCode = await generateSiteCode(dataValue.city);
  let shipAddress1 = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2
      ? removeQuotes(dataValue.address2)
      : "-",
    ADDRESS3: removeQuotes(dataValue.address3),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pincode || dataValue.postalCode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "425",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  console.log("shipSiteCode", shipSiteCode)
  console.log("shipAddressB", shipAddress1)
  let shipTo425;
  let result1, shipTo1, sitecode;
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

      sitecode = shipSiteCode;

      shipAddress425 = {
        address1: dataValue.address1,
        address2: dataValue.address2
          ? removeQuotes(dataValue.address2)
          : "-",
        address3: removeQuotes(dataValue.address3),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gstnNo || "UNREGISTERED",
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
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
    await NseErrLog.create({
      reqId: reqId,
      urlPath: "erpshipAddress",
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace",
      responseData: error.response?.data || "No response data",
      quoteType: quote?.quoteType,
      // config: JSON.stringify(error.config) || "No config data",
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
    throw "Temporary service outage. Please try again later.";
  }
  const updateData = await NewP2PQuote.updateOne(
    {
      reqId: reqId,
    },
    {
      $set: {
        /* "pairDetails.$[].currentDetails.pointA.shippingAddress,shishipTo1": shipTo1,
        "pairDetails.$[].currentDetails.pointA.shippingAddress.shipSiteCode": sitecode,
        "pairDetails.$[].currentDetails.pointA.shipAddress425": shipAddress425,
  
        "pairDetails.$[0].currentDetails.pointA.shippingAddress,shishipTo1": shipTo1,
        "pairDetails.$[0].currentDetails.pointA.shippingAddress.shipSiteCode": sitecode,
        "pairDetails.$[0].currentDetails.pointA.shipAddress425": shipAddress425, */
        "pairDetails.$[elem].currentDetails.pointB.shippingAddress.shipTo1": shipTo1,
        "pairDetails.$[elem].currentDetails.pointB.shippingAddress.siteCode1": sitecode,
        "pairDetails.$[elem].currentDetails.pointB.shipAddress425": shipAddress425,
      },
    },
    {
      arrayFilters: [
        { "elem": { $exists: true } }
      ]
    }
  );
  return { shipTo1, sitecode };
};
const erpBillAddress = async (req, dataValue, ebsAccountNo, reqId) => {
  console.log("erpBillAddress-called");
  let billSiteCode = await generateSiteCode(dataValue.city);
  let billAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    // SITE_CODE: dataValue.siteCode,
    SITE_CODE: billSiteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
    ADDRESS3: removeQuotes(dataValue.address3),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pincode || dataValue.postalCode,
    SITE_USE_CODE: "BILL_TO",
    ORG_ID: "425",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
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
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gstnNo || "UNREGISTERED",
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
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
    await NseErrLog.create({
      reqId: reqId,
      urlPath: "erpBillAddress",
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace",
      responseData: error.response?.data || "No response data",
      quoteType: quote?.quoteType,
      // config: JSON.stringify(error.config) || "No config data",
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
    throw "Temporary service outage. Please try again later.";
  }

  console.log("billTo1", billTo1);
  return { billToId: billTo1, billSiteCode, billAddress425, };
};

exports.postModemcharges = async (req, res) => {
  try {
    const updateFields = {};
    const numericFields = [
      "modemCharges",
      "installation_charges",
      "routerc_c200",
      "routerc_c300",
      "mergeChanges",
      "demergeChanges"
    ];

    for (let key of numericFields) {
      if (req.body[key] !== undefined) {
        updateFields[key] = Number(req.body[key]);
      }
    }

    const updatedModemCharges = await Modemcharges.findOneAndUpdate(
      {},
      { $set: updateFields },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true
      }
    );

    res.status(200).json({
      status: "Success",
      message: "Modem charges updated successfully",
      data: updatedModemCharges,
    });
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({
      status: "Error",
      message: "Internal server error",
      error: error.message,
    });
  }
};

exports.newRouter_details = async (req, res, next) => {
  let {
    companyId,
    companyName,
    ebsAccountNo,
    _id: createdBy,
    quoteType,
    quantity,
    pairDetails,
    pageTracker,
    reqId,
    refId,
    pointALinkId,
  } = req.body;

  try {
    if (!pairDetails || !Array.isArray(pairDetails)) {
      return res.status(200).json({
        status: "Error",
        message: "pairDetails is required and must be an array",
      });
    }

    const processedPairDetails = pairDetails.slice(0, quantity);
    const noOfLink = processedPairDetails.length === 1 ? "single" : "single";
    const installcharge = await Modemcharges.findOne();
    /* const priceDocs = await Modemcharges.findOne();
    console.log("priceDocs", priceDocs)
    let totalOtc = 0;
    let totalArc = 0;
    console.log("priceDocs.installation_charges", priceDocs.installation_charges)
    const postData = processedPairDetails.map((pair) => {
      const installationCharge = priceDocs.installation_charges || 0;
      const routerCharge = priceDocs.router_charges || 0;

      totalOtc += installationCharge;
      totalArc += routerCharge;

      return {
        ...pair,
        pricingDetails: {
          ...pair.pricingDetails,
          install: installationCharge,
          router: routerCharge,
        },
      };
    });
 */
    console.log("installcharge", installcharge)
    let totalOtc = 0;
    let totalArc = 0;

    const postData = await Promise.all(processedPairDetails.map(async (pair) => {
      let priceDocs;

      if (pair.proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)") {
        priceDocs = await db.collection("newprice").findOne({ desc: "Router (CISCO 8200 with 3 years warranty)" });
      } else if (pair.proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
        priceDocs = await db.collection("newprice").findOne({ desc: "Router (CISCO C8300 with 3 years warranty)" });
      } else {
        throw new Error(`Unknown router type: ${pair.proposedDetails.router_type}`);
      }

      if (!priceDocs) {
        throw new Error(`Price not found for router type: ${pair.proposedDetails.router_type}`);
      }

      const installationCharge = installcharge.installation_charges || 0;
      const routerCharge = priceDocs.otc || 0;

      totalOtc += installationCharge + routerCharge;
      totalArc += 0;

      return {
        ...pair,
        provisionType: "New-Link",
        //billingPattern :provider == "MTNL" || provider == "BSNL"? "Annual in Advance": "Quarterly in Advance",
        pricingDetails: {
          ...pair.pricingDetails,
          install: installationCharge,
          router: routerCharge,
        },
      };
    }));
    console.log("totalOtc:", totalOtc, "totalArc:", totalArc);

    const totalPrice = totalOtc + totalArc;

    if ((!reqId || reqId === 0) && (!refId || refId === 0)) {
      const reqIdDoc = await networkDB.collection("reqids").findOne({ id: "req_id" });
      if (!reqIdDoc) throw new Error("req_id document not found");

      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      reqId = updatedReqIdDoc.reqId;

      const newQuote = new NewP2PQuote({
        reqId,
        companyId,
        companyName,
        ebsAccountNo,
        quantity,
        pairDetails: postData,
        totalOtc,
        totalArc,
        totalPrice,
        total_stl_Price: 0,
        total_sdsl_Price: totalPrice,
        quoteType: quoteType || "addRouter",
        pageTracker: pageTracker || "addRouter",
        noOfLink,
        createdBy,
        createdAt: new Date(),
        request_date: new Date(),
      });

      const savedQuote = await newQuote.save();
      if (!savedQuote) throw new Error("Failed to insert data");
      const reqiddetailslogs = await networkDB.collection("reqiddetailslogs").insertOne({
        reqId: reqId,
        customerCode: ebsAccountNo,
        customerName: companyName,
        product: "NSE",
        sub_product: "Add Router",
        createdAt: new Date(),
      })

      res.status(200).json({
        status: "Success",
        data: { ...savedQuote._doc, refId: savedQuote._id },
        refId: savedQuote._id,
      });

    } else {
      const existingQuote = await NewP2PQuote.findOne({ _id: refId });
      if (!existingQuote) {
        return res.status(404).json({
          status: "Error",
          message: "ReferenceId not found",
        });
      }

      const { reqId } = existingQuote;
      const originalId = await NewP2PQuote.findOne({ _id: refId });
      if (
        originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId ||
        originalId._id.toString() !== refId
      ) {
        return res.status(200).json({
          status: "Error",
          message: "The customer's Request ID does not match the request",
        });
      }
      if (
        existingQuote.status === "DRAFT" ||
        existingQuote.status === "Draft" ||
        existingQuote.status === "Awaiting Signature"
      ) {
        const updatedQuote = await NewP2PQuote.findOneAndUpdate(
          { reqId },
          {
            quantity,
            pairDetails: postData,
            totalOtc,
            totalArc,
            totalPrice: totalOtc + totalArc,
            total_stl_Price: 0,
            total_sdsl_Price: totalOtc + totalArc,
            quoteType: quoteType || "addRouter",
            pageTracker: pageTracker || "addRouter",
            noOfLink,
            updatedAt: new Date(),
          },
          { new: true }
        );

        if (!updatedQuote) {
          throw new Error("Failed to update data");
        }

        res.status(200).json({
          status: "Success",
          data: { ...updatedQuote._doc, refId: updatedQuote._id },
          refId: updatedQuote._id,
        });
      } else {
        return res.status(200).json({
          status: "Error",
          message: "Your document has already been signed.",
        });
      }
    }
  } catch (error) {
    console.error("Error:", error);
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
    const quoteref = await NewP2PQuote.findOne({ _id: reqID });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { reqId } = quoteref;

    let docs = await NewP2PQuote.findOne({ reqId, isActive: true }).lean();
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
      if (docs.quoteType === "addRouter") {
        templateFile = fs.readFileSync(
          `${appRoot}/template/Router_CAF_DOC_single.hbs`,
          "utf-8"
        );
      } else if (docs.quoteType === "mergeDemerge") {
        templateFile = fs.readFileSync(
          `${appRoot}/template/Merge_CAF_DOC_single.hbs`,
          "utf-8"
        );
      }
      let termsValue = await Terms.findOne({
        provider: docs.pairDetails[0].currentDetails.provider,
      });
      let companyRowspan = 1;
      let router_type = docs.pairDetails[0].proposedDetails.router_type
      docs.pairDetails.forEach(pair => {
        if (pair?.proposedDetails?.router_type) {
          companyRowspan += 1;
        }
      });

      quote = {
        ...docs,
        /*  poDeatils: docs.poDeatils.p2pLinks, */
        /* poDate, */
        currentYear,
        companyRowspan,
        router_type,
        //termsAndCondition: termsValue.terms,
        serviceProvider: docs.pairDetails[0].currentDetails.provider,
        pairDetails: docs.pairDetails.map(pair => {
          const selectedPoint = pair.currentDetails.pointA.isSelected ? pair.currentDetails.pointA : pair.currentDetails.pointB;

          return {
            ...pair,
            billingAddress: `${pair.currentDetails.billingAddress.address}` +
              (pair.currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
                ? ` - GST No: ${pair.currentDetails.billingAddress.gstnNo}`
                : ""),
            shippingAddress: `${selectedPoint.shippingAddress.pointAaddress || selectedPoint.shippingAddress.pointBaddress}` +
              (selectedPoint.shippingAddress.gstnNo !== "UNREGISTERED"
                ? ` - GST No: ${selectedPoint.shippingAddress.gstnNo}`
                : "")
          };
        })
      };
      console.log('companyRowspan:', companyRowspan);
      console.log('router_type:', router_type);
    } else if (
      docs.noOfLink == "dual" &&
      docs.pairDetails[0].currentDetails.provider ===
      docs.pairDetails[1].currentDetails.provider
    ) {
      console.log("dual");
      templateFile = fs.readFileSync(
        `${appRoot}/template/Modify_CAF_DOC_dual.hbs`,
        "utf-8"
      );
      let termsValue = await Terms.findOne({
        provider: docs.pairDetails[0].currentDetails.provider,
      });

      quote = {
        ...docs,
        /*    poDeatils: docs.poDeatils.p2pLinks, */
        currentYear,
        //termsAndCondition: termsValue.terms,
        serviceProvider: docs.pairDetails[0].currentDetails.provider,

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
        provider: docs.pairDetails[0].currentDetails.provider,
      });
      let termsValue1 = await Terms.findOne({
        provider: docs.pairDetails[1].currentDetails.provider,
      });
      quote = {
        ...docs,
        /*  poDeatils: docs.poDeatils.p2pLinks, */
        currentYear,
        // termsAndCondition: termsValue.terms,
        // termsAndCondition1: termsValue1.terms,
        serviceProvider: docs.pairDetails[0].currentDetails.provider,
        serviceProvider1: docs.pairDetails[1].currentDetails.provider,
      };
    }
    const template = handlebars.compile(templateFile);
    var serialNumber = 0;
    var linkSerialNumber = 0;
    Handlebars.registerHelper('displayPairType', function (type) {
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
    handlebars.registerHelper("neq", function (a, b, options) {
      if (a !== b) {
        return options.fn(this);
      } else {
        return options.inverse(this);
      }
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
    const quoteref = await NewP2PQuote.findOne({ _id: reqID });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { reqId } = quoteref;

    let docs = await NewP2PQuote.findOne({ reqId, isActive: true }).lean();
    let poDate = docs.poDeatils?.p2pLinks?.poDate
      ? moment(docs.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YYYY")
      : moment().format("DD-MMM-YYYY");

    if (!docs) {
      throw new Error("Request ID not found");
    }

    let pairCount = docs.pairDetails.length;
    console.log(pairCount);
    let templateFile;
    let quote;
    const currentYear = new Date().getFullYear();

    if (docs.noOfLink === "single") {
      console.log("first");
      if (docs.quoteType === "addRouter") {
        templateFile = fs.readFileSync(
          `${appRoot}/template/Router_Po_Docu_single.hbs`,
          "utf-8"
        );
      } else if (docs.quoteType === "mergeDemerge") {
        templateFile = fs.readFileSync(
          `${appRoot}/template/Merge_Po_Docu_single.hbs`,
          "utf-8"
        );
      }
      let termsValue = await Terms.findOne({
        provider: docs.pairDetails[0].currentDetails.provider,
      });
      let companyRowspan = 1;
      let router_type = docs.pairDetails[0].proposedDetails.router_type
      docs.pairDetails.forEach(pair => {
        if (pair?.proposedDetails?.router_type) {
          companyRowspan += 1;
        }
      });
      quote = {
        ...docs,
        poDate,
        currentYear,
        companyRowspan,
        router_type,
        poDeatils: docs.poDeatils.p2pLinks,
        //termsAndCondition: termsValue.terms,
        serviceProvider: docs.pairDetails[0].currentDetails.provider,
        provisionType: docs.pairDetails[0].provisionType,
        //pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}-GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`,
        //pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`,
        //pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`,
        /* pairDetails: docs.pairDetails.map(pair => ({
          ...pair,
          billingAddress: `${pair.currentDetails.billingAddress.billAddress425.address}` +
            (pair.currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
              ? ` - GST No: ${pair.currentDetails.billingAddress.gstnNo}`
              : ""),
          shippingAddress: `${pair.currentDetails.pointA.shippingAddress.pointAaddress}` +
            (pair.currentDetails.pointA.shippingAddress.gstnNo !== "UNREGISTERED"
              ? ` - GST No: ${pair.currentDetails.pointA.shippingAddress.gstnNo}`
              : ""),
          pointBAddress: `${pair.currentDetails.pointB.shippingAddress.pointBaddress}` +
            (pair.currentDetails.pointB.shippingAddress.gstnNo !== "UNREGISTERED"
              ? ` - GST No: ${pair.currentDetails.pointB.shippingAddress.gstnNo}`
              : "")
        })) */
        pairDetails: docs.pairDetails.map(pair => {
          const selectedPoint = pair.currentDetails.pointA.isSelected ? pair.currentDetails.pointA : pair.currentDetails.pointB;

          return {
            ...pair,
            billingAddress: `${pair.currentDetails.billingAddress.address}` +
              (pair.currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
                ? ` - GST No: ${pair.currentDetails.billingAddress.gstnNo}`
                : ""),
            shippingAddress: `${selectedPoint.shippingAddress.pointAaddress || selectedPoint.shippingAddress.pointBaddress}` +
              (selectedPoint.shippingAddress.gstnNo !== "UNREGISTERED"
                ? ` - GST No: ${selectedPoint.shippingAddress.gstnNo}`
                : "")
          };
        })
      };
    } else if (
      docs.noOfLink == "dual" &&
      docs.pairDetails[0].currentDetails.provider ===
      docs.pairDetails[1].currentDetails.provider
    ) {
      console.log("dual");
      templateFile = fs.readFileSync(
        `${appRoot}/template/Modify_Po_Docu_dual.hbs`,
        "utf-8"
      );
      let termsValue = await Terms.findOne({
        provider: docs.pairDetails[0].currentDetails.provider,
      });

      quote = {
        ...docs,
        poDate,
        currentYear,
        poDeatils: docs.poDeatils.p2pLinks,
        //termsAndCondition: termsValue.terms,
        serviceProvider: docs.pairDetails[0].currentDetails.provider,
        provisionType: docs.pairDetails[0].provisionType,
        //pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}-GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`,
        pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}` +
          (docs.pairDetails[0].currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
            ? ` - GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`
            : ""),
        //pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`,
        pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}` +
          (docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo !== "UNREGISTERED"
            ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`
            : ""),
        //pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`,
        pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}` +
          (docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo !== "UNREGISTERED"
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
        provider: docs.pairDetails[0].currentDetails.provider,
      });

      let termsValue1 = await Terms.findOne({
        provider: docs.pairDetails[1].currentDetails.provider,
      });
      quote = {
        ...docs,
        poDate,
        currentYear,
        poDeatils: docs.poDeatils.p2pLinks,
        // termsAndCondition: termsValue.terms,
        //termsAndCondition1: termsValue1.terms,
        serviceProvider: docs.pairDetails[0].currentDetails.provider,
        serviceProvider1: docs.pairDetails[1].currentDetails.provider,
        provisionType: docs.pairDetails[0].provisionType,
        //pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}-GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`,
        //pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`,
        //pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}-GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`,
        pair1ABillingAddress: `${docs.pairDetails[0].currentDetails.billingAddress.address}` +
          (docs.pairDetails[0].currentDetails.billingAddress.gstnNo !== "UNREGISTERED"
            ? ` - GST No: ${docs.pairDetails[0].currentDetails.billingAddress.gstnNo}`
            : ""),
        pair1AshippingAddress: `${docs.pairDetails[0].currentDetails.pointA.shippingAddress.pointAaddress}` +
          (docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo !== "UNREGISTERED"
            ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo}`
            : ""),
        pair1BshippingAddress: `${docs.pairDetails[0].currentDetails.pointB.shippingAddress.pointBaddress}` +
          (docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo !== "UNREGISTERED"
            ? ` - GST No: ${docs.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo}`
            : ""),
      };
    }
    const template = handlebars.compile(templateFile);
    var serialNumber = 0;
    var linkSerialNumber = 0;
    Handlebars.registerHelper('displayPairType', function (type) {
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
    handlebars.registerHelper("isEqualOr", function () {
      const args = Array.from(arguments);
      const options = args.pop();
      const valueToCompare = args.shift();
      if (args.includes(valueToCompare)) {
        return options.fn(this);
      } else {
        return options.inverse(this);
      }
    });
    handlebars.registerHelper("neq", function (a, b, options) {
      if (a !== b) {
        return options.fn(this);
      } else {
        return options.inverse(this);
      }
    });

    console.log("quote", quote);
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
exports.shipping_address = async (req, res, next) => {
  try {
    const { refId, pointALinkId, shippingAddress } = req.body;

    if (
      !refId ||
      !shippingAddress?.address1 ||
      !shippingAddress?.state ||
      !shippingAddress?.city ||
      !shippingAddress?.pincode
    ) {
      throw new Error("refId, address1, state, city, and pincode are required.");
    }

    const quote = await NewP2PQuote.findOne({ _id: refId });
    if (!quote) {
      return res.status(404).json({ status: "Error", message: "Quote not found." });
    }

    const { reqId, quantity } = quote;

    if (
      quote.pairDetails[0].currentDetails.pointALinkId !== pointALinkId ||
      quote._id.toString() !== refId
    ) {
      return res.status(200).json({
        status: "Error",
        message: "The customer's Request ID does not match the request.",
      });
    }

    /* const addressData = {
      addressType: billingAddress.addressType,
      state: billingAddress.state,
      city: billingAddress.city,
      pincode: billingAddress.pincode,
      billGst: billingAddress.billGst || "UNREGISTERED",
      address: billingAddress.address,
      address1: billingAddress.address1,
      address2: billingAddress.address2,
      address3: billingAddress.address3,
      billTo: billingAddress.billTo,
      siteCode: billingAddress.siteCode,
    }; */

    for (let i = 0; i < quantity; i++) {
      let existingPointA = quote.pairDetails[i]?.proposedDetails?.pointA || {};

      const updatedPointA = {
        ...existingPointA,
        ...shippingAddress,
        isShippinGst: existingPointA.isShippinGst !== undefined ? existingPointA.isShippinGst : null,
        document_name: existingPointA.document_name !== undefined ? existingPointA.document_name : null,
        document_size: existingPointA.document_size !== undefined ? existingPointA.document_size : null,
      };

      const updatedDoc = await NewP2PQuote.findOneAndUpdate(
        { _id: refId },
        { $set: { [`pairDetails.${i}.proposedDetails.pointA`]: updatedPointA } },
        { new: true }
      );
      console.log("updatedDoc", updatedDoc)
    }
    const updatedQuote = await quote.save();

    if (!updatedQuote) {
      throw new Error(`No document found with reqId: ${reqId}`);
    }

    res.status(200).json({
      message: "Shipping address updated successfully",
      status: "Success",
      shippingAddress,
      refId,
    });
  } catch (error) {
    next(error);
  }
};
/* const validGstcheck = async (quote) => {
  const gstcheck = ["UNREGISTERED", "-", "", null, undefined];
  const isInvalidGST = (gst) =>
    !gst || gstcheck.includes(gst.trim?.().toUpperCase?.() || gst);

  const { billingAddress, pointA, pointB } =
    quote.pairDetails?.[0]?.currentDetails || {};
  const proposed = quote.pairDetails?.[0]?.currentDetails || {};

  if (isInvalidGST(billingAddress?.gstnNo)) {
    const hasValidBillDoc =
      billingAddress?.isBillinGst &&
      billingAddress?.document_name &&
      billingAddress.document_name.trim() !== "";

    if (!hasValidBillDoc) {
      return {
        status: "Error",
        message:
          "Please update GST No in Billing Address before proceeding.",
      };
    }
  }

  const selectedPoint =
    pointA?.isSelected === true
      ? pointA
      : pointB?.isSelected === true
        ? pointB
        : null;

  const selectedPointName =
    pointA?.isSelected === true
      ? "pointA"
      : pointB?.isSelected === true
        ? "pointB"
        : null;

  if (!selectedPoint || !selectedPointName) {
    return { status: "Error", message: "No shipping point selected." };
  }

  const shipGst = selectedPoint?.shippingAddress?.gstnNo;
  if (isInvalidGST(shipGst)) {
    const proposedPoint = proposed?.[selectedPointName].shippingAddress;
    const hasValidShipDoc =
      proposedPoint?.isShippinGst &&
      proposedPoint?.document_name &&
      proposedPoint.document_name.trim() !== "";

    if (!hasValidShipDoc) {
      return {
        status: "Error",
        message: `Please update GST No in Shipping Address before proceeding.`,
      };
    }
  }

  return { status: "Success" };
}; */
const validGstcheck = async (quote) => {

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

  const currentDetails =
    quote?.pairDetails?.[0]?.currentDetails || {};

  const {
    billingAddress,
    pointA,
    pointB,
  } = currentDetails;

  if (isInvalidGST(billingAddress?.gstnNo)) {

    const fileExists = checkNoGstFile(
      quote.ebsAccountNo,
      billingAddress?.state
    );

    if (!fileExists) {
      return { status: "Error", message: "No GST document not uploaded for Billing Address", };
    }
  }

  const selectedPoint =
    pointA?.isSelected === true
      ? pointA
      : pointB?.isSelected === true
        ? pointB
        : null;

  const selectedPointLabel =
    pointA?.isSelected === true
      ? "A"
      : pointB?.isSelected === true
        ? "B"
        : null;

  if (!selectedPoint || !selectedPointLabel) {
    return {
      status: "Error",
      message: "No shipping point selected.",
    };
  }

  const shipGst =
    selectedPoint?.shippingAddress?.gstnNo;

  if (isInvalidGST(shipGst)) {

    const fileExists = checkNoGstFile(
      quote.ebsAccountNo,
      selectedPoint?.shippingAddress?.state
    );

    if (!fileExists) {
      return { status: "Error", message: `No GST document not uploaded for Shipping ${selectedPointLabel} Address`, };
    }
  }

  return {
    status: "Success",
  };
};


exports.postPOdetails = async (req, res, next) => {
  const { refId,/* approvalMail, */ poDeatils, pointALinkId, pageTracker } = req.body;

  try {
    const quoteref = await NewP2PQuote.findOne({ _id: refId });
    if (!quoteref) {
      return res.status(200).send({ status: "Error", message: "ReferenceId not found" });
    }

    const originalId = await NewP2PQuote.findOne({ _id: refId });
    if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId) {
      return res.status(200).send({ status: "Error", message: "The customer's Request ID does not match the request" });
    }

    const existingQuote = await NewP2PQuote.findOne({ _id: refId });
    if (existingQuote.status === "DRAFT" || existingQuote.status === "Draft" || existingQuote.status === "Awaiting Signature") {
      const { reqId } = quoteref;
      const quote = await NewP2PQuote.findOne({ reqId });
      if (!quote) {
        return res.status(404).json({ message: "Quote not found" });
      }

      const gstResult = await validGstcheck(quote);
      if (gstResult.status === "Error") {
        return res.status(200).json(gstResult);
      }
      /* if (quote.status === "DRAFT") {
        await NewP2PQuote.updateOne(
          { reqId },
          { $set: { status: "Awaiting Signature" } }
        );
      } */

      let poReferenceNo = `PO-${reqId}`;
      let p2ppoReferenceNo;
      let mangedpoReferenceNo;
      let poDate = moment().format("DD-MMM-YY").toUpperCase();
      let p2pLinksPoDate;
      let managedNocPoDate;
      let p2pLinksISOPoDate;
      let managedNocISOPoDate;
      let p2pIsDefault = true;
      let nocIsDefault = true;

      if (poDeatils) {
        const { p2pLinks, managedNoc } = poDeatils;

        if (p2pLinks) {
          p2ppoReferenceNo = p2pLinks.poReferenceNo || poReferenceNo;
          p2pLinksPoDate = moment(p2pLinks.poDate, "YYYY-MM-DD").format("DD-MMM-YY").toUpperCase();
          p2pLinksISOPoDate = moment(p2pLinks.poDate, "YYYY-MM-DD").format("YYYY-MM-DD");
          p2pIsDefault = false;
        }

        /*  if (managedNoc) {
           mangedpoReferenceNo = managedNoc.poReferenceNo || poReferenceNo;
           managedNocPoDate = moment(managedNoc.poDate, "YYYY-MM-DD").format("DD-MMM-YY").toUpperCase();
           managedNocISOPoDate = moment(managedNoc.poDate, "YYYY-MM-DD").format("YYYY-MM-DD");
           nocIsDefault = false;
         } */
      }

      const existingDoc = await NewP2PQuote.findOne({ reqId });
      let existingPoDetails = existingDoc?.poDeatils || {};

      const poDetailsObj = {
        p2pLinks: {
          poReferenceNo: p2ppoReferenceNo || poReferenceNo,
          poDate: p2pLinksPoDate || poDate,
          isDefault: p2pIsDefault,
          ISOpoDate: p2pLinksISOPoDate,
          poDocument: existingPoDetails.p2pLinks?.poDocument || null,
          poDocumentSize: existingPoDetails.p2pLinks?.poDocumentSize || null,
          cafDocument: existingPoDetails.p2pLinks?.cafDocument || null,
          cafDocumentSize: existingPoDetails.p2pLinks?.cafDocumentSize || null,
        },
        /*  managedNoc: {
           poReferenceNo: mangedpoReferenceNo || poReferenceNo,
           poDate: managedNocPoDate || poDate,
           isDefault: nocIsDefault,
           ISOpoDate: managedNocISOPoDate,
           poDocument: existingPoDetails.managedNoc?.poDocument || null,
           poDocumentSize: existingPoDetails.managedNoc?.poDocumentSize || null,
           cafDocument: existingPoDetails.managedNoc?.cafDocument || null,
           cafDocumentSize: existingPoDetails.managedNoc?.cafDocumentSize || null,
         }, */
      };
      const updateObject = {
        $set: {
          poDeatils: poDetailsObj,
          //approvalMail: approvalMail,
        },
      };
      const updatedQuote = await NewP2PQuote.findOneAndUpdate(
        { reqId },
        updateObject,
        { new: true }
      );
      console.log("updatedQuote", updatedQuote)

      //  biladressFind
      const billAdressData = await billAdressFind(
        req,
        reqId,
        quote.ebsAccountNo,
        quote.pairDetails[0].currentDetails.pointALinkId
      );
      console.log("billAdressData", billAdressData)

      if (quote.status === "DRAFT") {
        await NewP2PQuote.updateOne(
          { reqId },
          { $set: { status: "Awaiting Signature", pageTracker: pageTracker } }
        );
      }

      res.status(200).json({
        message: "Pricing and PO details updated successfully",
        updateObject,
        refId: updatedQuote._id,
      });

      /* if (approvalMail === "YES") {
        try {
          const payload = {
            reqId: `PtoPpop-${reqId}`, 
            status: "Order Signed" 
          };
          //const erp = await this.change_quote_status(payload)
          const erp = await axios.post(`${process.env.APP_PATH}/onesify/nse/pop/change_quote_status`, payload);
          if (erp.status === 200) {
            console.log("change_quote_status called successfully:", erp.data);
          } else {
            console.error("Failed to change_quote_status:", erp.data);
          }
        } catch (error) {
          console.error("Error cchange_quote_status:", error.message);
        }
      }   */
    } else {
      return res.status(200).send({ status: "Error", message: "Your document has already been signed." });
    }
  } catch (error) {
    console.log(error);
    //console.log(error.response.data);
    //console.log("erpAddressb");
    const quote = await NewP2PQuote.findOne({ _id: refId });
    await NseErrLog.create({
      reqId: quote.reqId,
      urlPath: req.path,
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace",
      responseData: error.response?.data || "No response data",
      quoteType: quote?.quoteType,
      // config: JSON.stringify(error.config) || "No config data",
      errorDetails: JSON.stringify(error),
      date: new Date(),
      isoDate: new Date(),
    });
    //const response = errorMail.errorMail(reqID);
    try {
      errorMail.errorMail(quote.reqId);
    } catch (mailErr) {
      console.error("Failed to send error email:", mailErr);
    }
    res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later.",
    });
  }
};
const billAdressFind = async (req, reqId, ebsAccountNo, linkId, res) => {
  console.log("Function invoked with params:", { reqId, ebsAccountNo, linkId });
  try {
    /* const { ebsAccountNo, linkId, reqId } = req.body; */
    const quote = await NewP2PQuote.findOne({ reqId });
    const oracalDb = await oracledb.getConnection(dbConfig);

    let list = `select * from apps.sify_consol_link_inv_v@bi2apps where customer_code = ${ebsAccountNo} and parent_link_id = ${linkId}`;
    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

    const listinventory = result.rows;
    console.log("listinventory", listinventory);

    if (!listinventory || listinventory.length === 0) {
      logger.warn("listinventory is empty, calling erpAddress function");
      console.log("listinventory is empty, calling erpAddress function");

      const erpData = await erpBillAddress(
        req,
        quote.pairDetails[0].currentDetails.billingAddress,
        ebsAccountNo,
        reqId
      );
      if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
        const shiperpData = await erpshipAddress(
          req,
          reqId,
          quote.pairDetails[0].currentDetails.pointA.shippingAddress,
          ebsAccountNo
        );
        console.log("shiperpData", shiperpData);
      } else if (quote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        const shiperpData = await erpshipAddressB(
          req,
          reqId,
          quote.pairDetails[0].currentDetails.pointB.shippingAddress,
          ebsAccountNo
        );
        console.log("shiperpDataB", shiperpData);
      }
      if (!erpData) {
        return res.status(404).send({
          status: "Error",
          message: "No data found in ERP Address",
        });
      }
      console.log("erpData", erpData);
      await NewP2PQuote.updateOne(
        {
          reqId: reqId,
        },
        {
          $set: {
            "billingAddress.address1":
              quote.pairDetails[0].currentDetails.billingAddress.address1,
            "billingAddress.address2":
              quote.pairDetails[0].currentDetails.billingAddress.address2,
            "billingAddress.address3":
              quote.pairDetails[0].currentDetails.billingAddress.address3,
            "billingAddress.city":
              quote.pairDetails[0].currentDetails.billingAddress.city,
            "billingAddress.state":
              quote.pairDetails[0].currentDetails.billingAddress.state,
            "billingAddress.pinCode":
              quote.pairDetails[0].currentDetails.billingAddress.postalCode,
            "billingAddress.gst":
              quote.pairDetails[0].currentDetails.billingAddress.gstnNo,
            "billingAddress.billTo":
              quote.pairDetails[0].currentDetails.billingAddress.billToId,
            "billingAddress.siteCode":
              quote.pairDetails[0].currentDetails.billingAddress.siteCode,
            "billingAddress.billTo1": erpData.billToId,
            "billingAddress.siteCode1": erpData.billSiteCode,
            "billingAddress.billAddress425": erpData.billAddress425,
          },
        }
      );
      //return res.send({ status: "Success", data: erpData });
      return { status: "Success", data: erpData };
    } else {

      let shipAddress425
      if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
        shipAddress425 = {
          address1: listinventory[0].SHIP_ADDRESS1,
          address2: listinventory[0].SHIP_ADDRESS2,
          address3: listinventory[0].SHIP_ADDRESS3,
          city: listinventory[0].SHIP_CITY,
          state: listinventory[0].SHIP_STATE,
          pincode: listinventory[0].SHIP_POSTAL_CODE,
          gst: listinventory[0].SHIP_GSTN_NO,
          siteUseId: listinventory[0].SHIP_TO_ID,
          siteCode: listinventory[0].SITE_CODE,
        };
      } else if (quote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        const shiperpData = await erpshipAddressB(
          req,
          reqId,
          quote.pairDetails[0].currentDetails.pointB.shippingAddress,
          ebsAccountNo
        );
        console.log("shiperpData", shiperpData);
      }

      let billAddress425 = {
        address1: listinventory[0].BILL_ADDRESS1,
        address2: listinventory[0].BILL_ADDRESS2,
        address3: listinventory[0].BILL_ADDRESS3,
        city: listinventory[0].BILL_CITY,
        state: listinventory[0].BILL_STATE,
        pincode: listinventory[0].BILL_POSTAL_CODE,
        gst: listinventory[0].BILL_GSTN_NO,
        siteUseId: listinventory[0].BILL_TO_ID,
        siteCode: listinventory[0].BILL_LOCATION,
      };
      await NewP2PQuote.updateOne(
        {
          reqId: reqId,
        },
        {
          $set: {
            "billingAddress.address1":
              quote.pairDetails[0].currentDetails.billingAddress.address1,
            "billingAddress.address2":
              quote.pairDetails[0].currentDetails.billingAddress.address2,
            "billingAddress.address3":
              quote.pairDetails[0].currentDetails.billingAddress.address3,
            "billingAddress.city":
              quote.pairDetails[0].currentDetails.billingAddress.city,
            "billingAddress.state":
              quote.pairDetails[0].currentDetails.billingAddress.state,
            "billingAddress.pinCode":
              quote.pairDetails[0].currentDetails.billingAddress.postalCode,
            "billingAddress.gst":
              quote.pairDetails[0].currentDetails.billingAddress.gstnNo,
            "billingAddress.billTo":
              quote.pairDetails[0].currentDetails.billingAddress.billToId,
            "billingAddress.siteCode":
              quote.pairDetails[0].currentDetails.billingAddress.siteCode,
            "billingAddress.billTo1": listinventory[0]?.BILL_TO_ID,
            "billingAddress.siteCode1": listinventory[0]?.BILL_LOCATION,
            "billingAddress.billAddress425": billAddress425,

            /*  "pairDetails.$[].currentDetails.pointA.shipAddress425": shipAddress425, 
             "pairDetails.$[].currentDetails.pointA.shippingAddress.shipTo1": listinventory[0]?.SHIP_TO_ID,
             "pairDetails.$[].currentDetails.pointA.shippingAddress.siteCode1": listinventory[0]?.SITE_CODE, */
            "pairDetails.0.currentDetails.pointA.shippingAddress.shipTo1": listinventory[0]?.SHIP_TO_ID,
            "pairDetails.0.currentDetails.pointA.shippingAddress.shipSiteCode1": listinventory[0]?.SITE_CODE,
            "pairDetails.0.currentDetails.pointA.shipAddress425": shipAddress425,

            ...(quote.pairDetails.length > 1 && {
              "pairDetails.1.currentDetails.pointA.shippingAddress.shipTo1": listinventory[0]?.SHIP_TO_ID,
              "pairDetails.1.currentDetails.pointA.shippingAddress.shipSiteCode1": listinventory[0]?.SITE_CODE,
              "pairDetails.1.currentDetails.pointA.shipAddress425": shipAddress425
            })
          },
        }
      );
    }
    //res.send({ status: "Success", data: listinventory });
    return { status: "Success", data: listinventory };
  } catch (error) {
    console.error("Error:", error);
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
    await NseErrLog.create({
      reqId: reqId,
      urlPath: "billAdressFind",
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace",
      responseData: error.response?.data || "No response data",
      quoteType: quote?.quoteType,
      // config: JSON.stringify(error.config) || "No config data",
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
    throw ("Temporary service outage. Please try again later.");
  }
};



exports.post_new_erp_orderRouter = async (reqId, req, res, next) => {
  try {
    if (!reqId) {
      throw `Missing Credential`;
    }
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) throw "reqId Not Found";

    const orderDate = moment().format("DD-MMM-YYYY");
    // const poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    //const poDate = moment(quote?.poDeatils?.p2pLinks?.poDate, "DD-MMM-YY").format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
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
      PO_NO: quote?.poDeatils?.p2pLinks?.poReferenceNo,
      PO_DATE: poDate,
      NOTICE_PERIOD: "30 Days",
      CONTRACT_TYPE: "open",
      TRANSPOSE_FLAG: "Y",
      CONTRACT_PERIOD: 5,
      REMARKS: "",
      LEADBU: "DSP",
      IS_TELECOM: "true",
      IS_DC: "false",
      SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode : quote?.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "New",
    };

    const product = [];
    let activityData;

    if (quote.noOfLink === "single") {
      /* if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
         activityData = "Shift_A_END";

        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          installOtc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncInstallOtc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,
          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
        };
        product.push(pointA);

        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          installOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncInstallOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1); 

        const newrouter = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          installOtc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncInstallOtc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,
          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Router (CISCO 8200 with 3 years warranty)",
          ORG_ID: 425,
        };
        product.push(newrouter);
      } */
      const quantity = quote.quantity || 1;
      for (let i = 0; i < quantity; i++) {

        const pair = quote.pairDetails[i];
        const selectedPoint = pair.currentDetails.pointA.isSelected ?
          pair.currentDetails.pointA :
          pair.currentDetails.pointB;

        product.push({
          LINK_ID: parseInt(pair.currentDetails.pointALinkId),
          netOtc: `${pair?.pricingDetails?.router}.00`,
          installOtc: `${pair?.pricingDetails?.install}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: pair?.currentDetails?.bandwidth,
          provider: pair?.currentDetails?.provider,
          linkType: pair?.currentDetails?.linkType,
          linkSpeed: pair?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${pair?.pricingDetails?.router}.00`,
          discountIncInstallOtc: `${pair?.pricingDetails?.install}.00`,
          shipToAddress: selectedPoint?.shipAddress425,
          billToAddress: quote.billingAddress?.billAddress425,
          shipSiteCode: selectedPoint?.shipAddress425?.siteCode,
          billSiteCode: quote?.billingAddress?.billAddress425?.siteCode,
          shipGstNo: selectedPoint?.shipAddress425?.gst,
          OPG_ATTRIBUTE41: pair.currentDetails.pointA.isSelected ? "Point A" : "Point B",
          //MULTI_LINK_ID: `L${i+1}`,
          MULTI_LINK_ID: "L1",
          desccc: pair?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : pair?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "",
          ORG_ID: 425,
          FES_ID: pair?.proposedDetails?.feasibilityId,
        });
      }
      if (quote.quoteType === "mergeDemerge") {
        const pair1 = quote.pairDetails[0];
        const selectedPoint = pair1.currentDetails.pointA.isSelected === true
          ? pair1.currentDetails.pointA
          : pair1.currentDetails.pointB;

        product.push({
          LINK_ID: parseInt(pair1.currentDetails.pointALinkId),
          netOtc: `${pair1?.pricingDetails?.router}.00`,
          installOtc: `${pair1?.pricingDetails?.install}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: pair1?.currentDetails?.bandwidth,
          provider: pair1?.currentDetails?.provider,
          linkType: pair1?.currentDetails?.linkType,
          linkSpeed: pair1?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${pair1?.pricingDetails?.router}.00`,
          discountIncInstallOtc: `${pair1?.pricingDetails?.mergeChanges !== 0 ? pair1?.pricingDetails?.mergeChanges : pair1?.pricingDetails?.demergeChanges}.00`,
          shipToAddress: selectedPoint?.shipAddress425,
          billToAddress: quote.billingAddress?.billAddress425,
          shipSiteCode: selectedPoint?.shipAddress425?.siteCode,
          billSiteCode: quote?.billingAddress?.billAddress425?.siteCode,
          shipGstNo: selectedPoint?.shipAddress425?.gst,
          OPG_ATTRIBUTE41: pair1.currentDetails.pointA.isSelected ? "Point A" : "Point B",
          MULTI_LINK_ID: "L1",
          desccc: pair1?.proposedDetails?.merge === true
            ? "Merge"
            : pair1?.proposedDetails?.demerge === true
              ? "Demerge"
              : "",
          ORG_ID: 425,
          FES_ID: pair1?.proposedDetails?.feasibilityId,
        });
      }
    } else {
      //
    }

    const itemsField = [];
    const scodId = await networkDB.collection("reqids").findOneAndUpdate(
      { id: "scod_id" },
      { $inc: { reqId: product.length * 4 } }
    );
    let SCOD_ID = scodId.reqId;
    let count = 1;
    let countDec = 1;

    for (const data of product) {
      let itemTypes = [];
      console.log("data.desccc", data.desccc)
      if (quote.quoteType === "addRouter") {
        switch (data.desccc) {
          case "Router (CISCO 8200 with 3 years warranty)":
          case "Router (CISCO C8300 with 3 years warranty)":
            itemTypes = ["PRODUCT", "LINK", "RC", "OT"];
            break;
          case "Member last mile Link Commissioning and router installation":
            itemTypes = ["OT"];
            break;
          default:
            itemTypes = ["LINK", "RC", "OT", "RC"];
            break;
        }
      } else if (quote.quoteType === "mergeDemerge") {
        switch (data.desccc) {
          case "Router (CISCO 8200 with 3 years warranty)":
          case "Router (CISCO C8300 with 3 years warranty)":
            itemTypes = ["PRODUCT", "LINK", "RC"];
            break;
          case "Merge":
          case "Demerge":
            itemTypes = ["OT"];
            break;
        }
      }

      for (const type of itemTypes) {
        const itemDetails = {
          PRODUCT: {
            inventoryItemId:
              data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? 1205466
                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                  ? 830348
                  : "",
            item:
              data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "BBROUT000305"
                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                  ? "BBSWIT000260"
                  : "",
            description:
              data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                  ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
                  : "",
            listPrice: data.netOtc,
            netPrice: data.discountIncludesOtc,
            orderType: "SDSIN_TIS",
            orderTypeId: 10314,
            opgFormContext: "Product",
            serviceref_linkId: null
          },
          LINK: {
            inventoryItemId: 9470,
            item: "AMCXX-AMC",
            description: "Annual Maintenance Charges",
            listPrice: "0.0",
            netPrice: "0.0",
            orderType: "SDSIN_TIS",
            orderTypeId: 10314,
            opgFormContext: "AMC",
            serviceref_linkId: null
          },
          RC: {
            inventoryItemId: 10518,
            item: "AMCXX-RC-ROU",
            description: "AMC Charges - Router",
            listPrice: "0.0",
            netPrice: "0.0",
            orderType: "SDSIN_TIS",
            orderTypeId: 10314,
            opgFormContext: "Not Applicable",
            serviceref_linkId: SCOD_ID - 1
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
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36: type === "OT" ? "100% against Installation" : (data.bandwidth === 'MTNL' || data.bandwidth === 'BSNL') ? "Annual in Advance" : "Quarterly in Advance",
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40: type === "LINK" ? "New-Link" : null,
            OPG_ATTRIBUTE41: type === "LINK" ? data.OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE28: type === "LINK" ? data.bandwidth : null,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: type === "LINK" ? "Invoice" : null,
          };
        } else if (itemDetails.opgFormContext === "Product") {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE25: "Available",
            OPG_ATTRIBUTE26: "NA",
            OPG_ATTRIBUTE27: "Direct Sales",
            OPG_ATTRIBUTE1: "Sale",
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE50: "Invoice",
          };
        } else if (itemDetails.opgFormContext === "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
            OPG_ATTRIBUTE15: opg15_valu
          };
        } else if (itemDetails.opgFormContext === "AMC") {
          opgValue = {
            OPG_ATTRIBUTE1: "CONSNT",
            OPG_ATTRIBUTE2: "Router",
            OPG_ATTRIBUTE3: "na",
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE50: "Invoice",
          };
        } else if (itemDetails.opgFormContext === "Managed NOC") {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE7: "Router",
            OPG_ATTRIBUTE14: "Configuration and Hardware Management",
            OPG_ATTRIBUTE11: "Yes",
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "Annual in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE47: `5 Years`,
          };
        } else if (
          (data.desccc && itemDetails.opgFormContext === "Not Applicable") || itemDetails.item === "LASTMILE-RC") {
          opgValue = {};
        }
        const excludedRouters = [
          "Router (CISCO 8200 with 3 years warranty)",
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
          CONTRACT_PERIOD: 1,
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
          SHIP_PIN: data.shipToAddress?.pincode || data.shipToAddress?.postalCode,
          BU: "NULL",
          BUSINESS_LINE: "CMS",
          OPG_FORM_CONTEXT: itemDetails.opgFormContext,
          ACTIVITY: activityData || "New-Link",
          //LINK_ID: itemDetails.linkId,
          OPG_CONTEXT: itemDetails.opgFormContext,
          BILL_GST_NO: data.billToAddress?.gst || "UNREGISTERED",
          SHIP_GST_NO: data.shipGstNo || "UNREGISTERED",
          ORG_ID: data.ORG_ID || 82,
          //MODEL_TYPE: "OSP-P2P",
          MODEL_TYPE: quote.quoteType === "mergeDemerge" && !excludedRouters.includes(quote?.pairDetails[0]?.proposedDetails?.router_type)
            ? ""
            : "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: data.FES_ID || null,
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
      product: "NSE-addRouter",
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
      const quote = await NewP2PQuote.findOne({ reqId: reqId });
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
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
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
exports.post_new_erp_orderRouter_test1 = async (req, res, next) => {
  try {
    const { reqId } = req.body;
    if (!reqId) {
      return res.status(200).send({ error: "Missing Credential: reqId is required" });
    }

    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      return res.status(200).send({ error: "reqId Not Found" });
    }

    const orderDate = moment().format("DD-MMM-YYYY");
    //const poDate = moment(quote?.poDeatils?.p2pLinks?.poDate, "DD-MMM-YY").format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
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
      PO_NO: quote?.poDeatils?.p2pLinks?.poReferenceNo,
      PO_DATE: poDate,
      NOTICE_PERIOD: `30 Days`,
      CONTRACT_TYPE: "open",
      TRANSPOSE_FLAG: "Y",
      CONTRACT_PERIOD: 5,
      REMARKS: "",
      LEADBU: "DSP",
      IS_TELECOM: "true",
      IS_DC: "false",
      SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "ORM",
    };

    const product = [];
    const quantity = quote.quantity || 1;

    if (quote.noOfLink === "single") {
      for (let i = 0; i < quantity; i++) {
        const { pointA } = quote.pairDetails[i].currentDetails;

        product.push({
          LINK_ID: parseInt(pointA.pointALinkId),
          netOtc: `${quote.pairDetails[i]?.pricingDetails?.install}.00`,
          installOtc: `${quote.pairDetails[i]?.pricingDetails?.router}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[i]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[i]?.currentDetails?.provider,
          linkType: quote.pairDetails[i]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[i]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[i]?.pricingDetails?.install}.00`,
          discountIncInstallOtc: `${quote.pairDetails[i]?.pricingDetails?.router}.00`,
          shipToAddress: quote.pairDetails[i]?.proposedDetails?.pointA?.shipAddress425 || pointA.shipAddress425,
          billToAddress: quote.billingAddress?.billAddress425,
          shipSiteCode: quote.pairDetails[i]?.proposedDetails?.pointA?.shipAddress425?.siteCode || pointA.shipAddress425?.siteCode || "12335",
          billSiteCode: quote?.billingAddress?.billAddress425?.siteCode || "12335",
          shipGstNo: quote.pairDetails[i]?.currentDetails?.pointA?.shipAddress425?.gst || pointA.shipAddress425?.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Router (CISCO 8200 with 3 years warranty)",
          ORG_ID: 425,
        });
      }
    }

    const itemsField = [];
    let count = 1;

    const generateItem = (data, itemType, inventoryItemId, item, itemDescription, listPrice, netPrice, opgFormContext, opgContext) => {
      let opgValue = {};

      if (opgFormContext === 'Product') {
        opgValue = {
          OPG_ATTRIBUTE40: "New-Link",
          OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
          OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
          OPG_ATTRIBUTE25: "Available",
          OPG_ATTRIBUTE26: "NA",
          OPG_ATTRIBUTE27: "Direct Sales",
          OPG_ATTRIBUTE1: "Sale",
          OPG_ATTRIBUTE36: "100% in Advance",
          OPG_ATTRIBUTE50: "Invoice",
        };
      } else if (opgFormContext === 'Details') {
        opgValue = {
          OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
          OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
          OPG_ATTRIBUTE36: "100% Against Installation",
          OPG_ATTRIBUTE1: "NA",
        };
      } else if (opgFormContext === 'AMC') {
        opgValue = {
          OPG_ATTRIBUTE1: "CONSNT",
          OPG_ATTRIBUTE2: "Router",
          OPG_ATTRIBUTE3: "na",
          OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
          OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
          OPG_ATTRIBUTE36: "100% in Advance",
          OPG_ATTRIBUTE35: `30 Days`,
          OPG_ATTRIBUTE50: "Invoice",
        };
      }

      return {
        SCOD_ID: reqId + count,
        SCQH_ID: reqId,
        SCLA_LINE_ID: `1.${count}`,
        ITEM_TYPE: itemType,
        SCLA_LINE_NO: 1,
        INVENTORY_ITEM_ID: inventoryItemId,
        ITEM: item,
        ITEM_DESCRIPTION: itemDescription,
        QUANTITY: 1,
        LIST_PRICE: listPrice || 0,
        DISCOUNT: "0.0",
        NET_PRICE: netPrice || 0,
        NET_AMOUNT: netPrice || 0,
        ORDER_TYPE: "SDSIN_TIS",
        ORDER_TYPE_ID: 10314,
        SERVICE_REF_LINE_ID: null,
        CONTRACT_PERIOD: 1,
        SHIP_SITE_CODE: data.shipSiteCode,
        BILL_SITECODE: data.billSiteCode,
        BILL_ADDRESS1: data.billToAddress?.address1,
        BILL_ADDRESS2: data.billToAddress?.address2,
        BILL_ADDRESS3: data.billToAddress?.address3,
        BILL_CITY: data.billToAddress?.city,
        BILL_STATE: data.billToAddress?.state,
        BILL_REGION: "East",
        BILL_PIN: data.billToAddress?.pinCode || data.billToAddress?.pincode,
        BILL_TO_ID: data.billToAddress?.siteUseId,
        SHIP_TO_ID: data.shipToAddress?.siteUseId || data.shipToAddress?.shipToId,
        SHIP_ADDRESS1: data.shipToAddress?.address1,
        SHIP_ADDRESS2: data.shipToAddress?.address2,
        SHIP_ADDRESS3: data.shipToAddress?.address3,
        SHIP_CITY: data.shipToAddress?.city,
        SHIP_STATE: data.shipToAddress?.state,
        SHIP_REGION: "East",
        SHIP_PIN: data.shipToAddress?.pincode || data.shipToAddress?.postalCode,
        BU: "NULL",
        BUSINESS_LINE: "CMS",
        OPG_FORM_CONTEXT: opgFormContext,
        ACTIVITY: "New-Link",
        LINK_ID: data.LINK_ID,
        OPG_CONTEXT: opgContext,
        BILL_GST_NO: data.billToAddress?.gst || "UNREGISTERED",
        SHIP_GST_NO: data.shipGstNo || "UNREGISTERED",
        ORG_ID: data.ORG_ID || 425,
        MODEL_TYPE: "OSP-P2P",
        MULTI_LINK_ID: data.MULTI_LINK_ID,
        ...opgValue,
      };
    };

    /* product.forEach((data) => {
      if (data.desccc === "Router (CISCO 8200 with 3 years warranty)") {
        itemsField.push(generateItem(
          data,
          "PRODUCT",
          1205466,
          "BBROUT000305",
          "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports",
          data.netOtc,
          data.discountIncludesOtc,
          "Product",
          "Product"
        ));
        count++;

        itemsField.push(generateItem(
          data,
          "RC",
          10518,
          "AMCXX-RC-ROU",
          "AMC Charges - Router",
          data.installOtc,
          data.discountIncInstallOtc,
          "AMC",
          "AMC"
        ));
        count++;

        itemsField.push(generateItem(
          data,
          "OT",
          10913,
          "SAMSS-OT-INS",
          "Installation Charges",
          data.netOtc,
          data.discountIncludesOtc,
          "Details",
          "Details"
        ));
        count++;
      }
    }); */
    product.forEach((data) => {
      let loopCount = 0;
      let loopStart = 0;

      if (data.desccc) {
        switch (data.desccc) {
          case "Managed Services":
            loopCount = 2;
            loopStart = 0;
            break;
          case "Router (CISCO 8200 with 3 years warranty)":
            loopCount = 3;
            loopStart = -1;
            break;
          case "Member last mile Link Commissioning and router installation":
            loopCount = 3;
            loopStart = 2;
            break;
          default:
            loopCount = 0;
            loopStart = 0;
            break;
        }
      }

      for (let i = 0; i < loopCount; i++) {
        switch (i) {
          case 0:
            itemsField.push(generateItem(
              data,
              "PRODUCT",
              1205466,
              "BBROUT000305",
              "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports",
              data.netOtc,
              data.discountIncludesOtc,
              "Product",
              "Product"
            ));
            count++;
            break;

          case 1:
            itemsField.push(generateItem(
              data,
              "RC",
              10518,
              "AMCXX-RC-ROU",
              "AMC Charges - Router",
              data.installOtc,
              data.discountIncInstallOtc,
              "AMC",
              "AMC"
            ));
            count++;
            break;

          case 2:
            itemsField.push(generateItem(
              data,
              "OT",
              10913,
              "SAMSS-OT-INS",
              "Installation Charges",
              data.netOtc,
              data.discountIncludesOtc,
              "Details",
              "Details"
            ));
            count++;
            break;

          default:
            break;
        }
      }
    });

    res.send({ HEADER: headersField, ITEMS: itemsField });
  } catch (err) {
    console.error(err);
    res.status(500).send({ error: err.message || "Internal Server Error" });
  }
};
exports.post_new_erp_orderRouter_test = async (req, res, next) => {
  try {
    const { reqId } = req.body;
    if (!reqId) throw "Missing Credential: reqId is required";

    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) throw "reqId Not Found";

    const orderDate = moment().format("DD-MMM-YYYY");
    // const poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    //const poDate = moment(quote?.poDeatils?.p2pLinks?.poDate, "DD-MMM-YY").format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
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
      PO_NO: quote?.poDeatils?.p2pLinks?.poReferenceNo,
      PO_DATE: poDate,
      NOTICE_PERIOD: "30 Days",
      CONTRACT_TYPE: "open",
      TRANSPOSE_FLAG: "Y",
      CONTRACT_PERIOD: 5,
      REMARKS: "",
      LEADBU: "DSP",
      IS_TELECOM: "true",
      IS_DC: "false",
      SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode : quote?.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "New",
    };

    const product = [];
    let activityData;

    if (quote.noOfLink === "single") {
      /* if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
         activityData = "Shift_A_END";

        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          installOtc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncInstallOtc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,
          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
        };
        product.push(pointA);

        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          installOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncInstallOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1); 

        const newrouter = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          installOtc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncInstallOtc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,
          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Router (CISCO 8200 with 3 years warranty)",
          ORG_ID: 425,
        };
        product.push(newrouter);
      } */
      const quantity = quote.quantity || 1;
      for (let i = 0; i < quantity; i++) {

        /* product.push({
          LINK_ID: parseInt(quote.pairDetails[i].currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[i]?.pricingDetails?.router}.00`,
          installOtc: `${quote.pairDetails[i]?.pricingDetails?.install}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[i]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[i]?.currentDetails?.provider,
          linkType: quote.pairDetails[i]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[i]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[i]?.pricingDetails?.router}.00`,
          discountIncInstallOtc: `${quote.pairDetails[i]?.pricingDetails?.install}.00`,
          shipToAddress: quote.pairDetails[i]?.currentDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress?.billAddress425,
          shipSiteCode: quote.pairDetails[i]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote?.billingAddress?.billAddress425?.siteCode,
          shipGstNo: quote.pairDetails[i]?.currentDetails?.pointA?.shipAddress425?.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: quote.pairDetails[i]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : quote.pairDetails[i]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "Router",
          ORG_ID: 425,
        }); */
        const pair = quote.pairDetails[i];
        const selectedPoint = pair.currentDetails.pointA.isSelected ?
          pair.currentDetails.pointA :
          pair.currentDetails.pointB;

        product.push({
          LINK_ID: parseInt(pair.currentDetails.pointALinkId),
          netOtc: `${pair?.pricingDetails?.router}.00`,
          installOtc: `${pair?.pricingDetails?.install}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: pair?.currentDetails?.bandwidth,
          provider: pair?.currentDetails?.provider,
          linkType: pair?.currentDetails?.linkType,
          linkSpeed: pair?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${pair?.pricingDetails?.router}.00`,
          discountIncInstallOtc: `${pair?.pricingDetails?.install}.00`,
          shipToAddress: selectedPoint?.shipAddress425,
          billToAddress: quote.billingAddress?.billAddress425,
          shipSiteCode: selectedPoint?.shipAddress425?.siteCode,
          billSiteCode: quote?.billingAddress?.billAddress425?.siteCode,
          shipGstNo: selectedPoint?.shipAddress425?.gst,
          OPG_ATTRIBUTE41: pair.currentDetails.pointA.isSelected ? "Point A" : "Point B",
          //MULTI_LINK_ID: `L${i+1}`,
          MULTI_LINK_ID: "L1",
          desccc: pair?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : pair?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "",
          ORG_ID: 425,
          FES_ID: pair?.proposedDetails?.feasibilityId,
        });
      }
      if (quote.quoteType === "mergeDemerge") {
        const pair1 = quote.pairDetails[0];
        const selectedPoint = pair1.currentDetails.pointA.isSelected === true
          ? pair1.currentDetails.pointA
          : pair1.currentDetails.pointB;

        product.push({
          LINK_ID: parseInt(pair1.currentDetails.pointALinkId),
          netOtc: `${pair1?.pricingDetails?.router}.00`,
          installOtc: `${pair1?.pricingDetails?.install}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: pair1?.currentDetails?.bandwidth,
          provider: pair1?.currentDetails?.provider,
          linkType: pair1?.currentDetails?.linkType,
          linkSpeed: pair1?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${pair1?.pricingDetails?.router}.00`,
          discountIncInstallOtc: `${pair1?.pricingDetails?.mergeChanges !== 0 ? pair1?.pricingDetails?.mergeChanges : pair1?.pricingDetails?.demergeChanges}.00`,
          shipToAddress: selectedPoint?.shipAddress425,
          billToAddress: quote.billingAddress?.billAddress425,
          shipSiteCode: selectedPoint?.shipAddress425?.siteCode,
          billSiteCode: quote?.billingAddress?.billAddress425?.siteCode,
          shipGstNo: selectedPoint?.shipAddress425?.gst,
          OPG_ATTRIBUTE41: pair1.currentDetails.pointA.isSelected ? "Point A" : "Point B",
          MULTI_LINK_ID: "L1",
          desccc: pair1?.proposedDetails?.merge === true
            ? "Merge"
            : pair1?.proposedDetails?.demerge === true
              ? "Demerge"
              : "",
          ORG_ID: 425,
          FES_ID: pair1?.proposedDetails?.feasibilityId,
        });
      }
    } else {
      //
    }

    const itemsField = [];
    const scodId = await networkDB.collection("reqids").findOneAndUpdate(
      { id: "scod_id" },
      { $inc: { reqId: product.length * 4 } }
    );
    let SCOD_ID = scodId.reqId;
    let count = 1;
    let countDec = 1;


    for (const data of product) {
      let itemTypes = [];
      console.log("data.desccc", data.desccc)
      if (quote.quoteType === "addRouter") {
        switch (data.desccc) {
          case "Router (CISCO 8200 with 3 years warranty)":
          case "Router (CISCO C8300 with 3 years warranty)":
            itemTypes = ["PRODUCT", "LINK", "RC", "OT"];
            break;
          case "Member last mile Link Commissioning and router installation":
            itemTypes = ["OT"];
            break;
          default:
            itemTypes = ["LINK", "RC", "OT", "RC"];
            break;
        }
      } else if (quote.quoteType === "mergeDemerge") {
        switch (data.desccc) {
          case "Router (CISCO 8200 with 3 years warranty)":
          case "Router (CISCO C8300 with 3 years warranty)":
            itemTypes = ["PRODUCT", "LINK", "RC"];
            break;
          case "Merge":
          case "Demerge":
            itemTypes = ["OT"];
            break;
        }
      }

      for (const type of itemTypes) {
        const itemDetails = {
          PRODUCT: {
            inventoryItemId:
              data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? 1205466
                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                  ? 830348
                  : "",
            item:
              data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "BBROUT000305"
                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                  ? "BBSWIT000260"
                  : "",
            description:
              data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                  ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
                  : "",
            listPrice: data.netOtc,
            netPrice: data.discountIncludesOtc,
            orderType: "SDSIN_TIS",
            orderTypeId: 10314,
            opgFormContext: "Product",
            serviceref_linkId: null
          },
          LINK: {
            inventoryItemId: 9470,
            item: "AMCXX-AMC",
            description: "Annual Maintenance Charges",
            listPrice: "0.0",
            netPrice: "0.0",
            orderType: "SDSIN_TIS",
            orderTypeId: 10314,
            opgFormContext: "AMC",
            serviceref_linkId: null
          },
          RC: {
            inventoryItemId: 10518,
            item: "AMCXX-RC-ROU",
            description: "AMC Charges - Router",
            listPrice: "0.0",
            netPrice: "0.0",
            orderType: "SDSIN_TIS",
            orderTypeId: 10314,
            opgFormContext: "Not Applicable",
            serviceref_linkId: SCOD_ID - 1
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
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36: type === "OT" ? "100% against Installation" : (data.bandwidth === 'MTNL' || data.bandwidth === 'BSNL') ? "Annual in Advance" : "Quarterly in Advance",
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40: type === "LINK" ? "New-Link" : null,
            OPG_ATTRIBUTE41: type === "LINK" ? data.OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE28: type === "LINK" ? data.bandwidth : null,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: type === "LINK" ? "Invoice" : null,
          };
        } else if (itemDetails.opgFormContext === "Product") {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE25: "Available",
            OPG_ATTRIBUTE26: "NA",
            OPG_ATTRIBUTE27: "Direct Sales",
            OPG_ATTRIBUTE1: "Sale",
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE50: "Invoice",
          };
        } else if (itemDetails.opgFormContext === "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
            OPG_ATTRIBUTE15: opg15_valu
          };
        } else if (itemDetails.opgFormContext === "AMC") {
          opgValue = {
            OPG_ATTRIBUTE1: "CONSNT",
            OPG_ATTRIBUTE2: "Router",
            OPG_ATTRIBUTE3: "na",
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE50: "Invoice",
          };
        } else if (itemDetails.opgFormContext === "Managed NOC") {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE7: "Router",
            OPG_ATTRIBUTE14: "Configuration and Hardware Management",
            OPG_ATTRIBUTE11: "Yes",
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "Annual in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE47: `5 Years`,
          };
        } else if (
          (data.desccc && itemDetails.opgFormContext === "Not Applicable") || itemDetails.item === "LASTMILE-RC") {
          opgValue = {};
        }
        const excludedRouters = [
          "Router (CISCO 8200 with 3 years warranty)",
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
          CONTRACT_PERIOD: 1,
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
          SHIP_PIN: data.shipToAddress?.pincode || data.shipToAddress?.postalCode,
          BU: "NULL",
          BUSINESS_LINE: "CMS",
          OPG_FORM_CONTEXT: itemDetails.opgFormContext,
          ACTIVITY: activityData || "New-Link",
          //LINK_ID: itemDetails.linkId,
          OPG_CONTEXT: itemDetails.opgFormContext,
          BILL_GST_NO: data.billToAddress?.gst || "UNREGISTERED",
          SHIP_GST_NO: data.shipGstNo || "UNREGISTERED",
          ORG_ID: data.ORG_ID || 82,
          //MODEL_TYPE: "OSP-P2P",
          MODEL_TYPE: quote.quoteType === "mergeDemerge" && !excludedRouters.includes(quote?.pairDetails[0]?.proposedDetails?.router_type)
            ? ""
            : "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: data.FES_ID || null,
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


exports.mergeDemerge_details = async (req, res, next) => {
  let {
    companyId,
    companyName,
    ebsAccountNo,
    _id: createdBy,
    quoteType,
    quantity,
    pairDetails,
    pageTracker,
    reqId,
    refId,
    pointALinkId,
  } = req.body;

  try {
    if (!pairDetails || !Array.isArray(pairDetails)) {
      return res.status(200).json({
        status: "Error",
        message: "pairDetails is required and must be an array",
      });
    }

    const processedPairDetails = pairDetails.slice(0, quantity);
    const noOfLink = processedPairDetails.length === 1 ? "single" : "single";
    const installcharge = await Modemcharges.findOne();
    /* const priceDocs = await Modemcharges.findOne();
    console.log("priceDocs", priceDocs)
    let totalOtc = 0;
    let totalArc = 0;
    console.log("priceDocs.installation_charges", priceDocs.installation_charges)
    const postData = processedPairDetails.map((pair) => {
      const installationCharge = priceDocs.installation_charges || 0;
      const routerCharge = priceDocs.router_charges || 0;
 
      totalOtc += installationCharge;
      totalArc += routerCharge;
 
      return {
        ...pair,
        pricingDetails: {
          ...pair.pricingDetails,
          install: installationCharge,
          router: routerCharge,
        },
      };
    });
 */
    console.log("installcharge", installcharge)
    let totalOtc = 0;
    let totalArc = 0;

    const postData = await Promise.all(processedPairDetails.map(async (pair, index) => {
      let priceDocs;

      if (pair.proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)") {
        priceDocs = await db.collection("newprice").findOne({ desc: "Router (CISCO 8200 with 3 years warranty)" });
      } else if (pair.proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
        priceDocs = await db.collection("newprice").findOne({ desc: "Router (CISCO C8300 with 3 years warranty)" });
      }

      let mergeChanges = 0;
      let demergeChanges = 0;
      if (index === 0) {
        if (pair.proposedDetails.merge === true) {
          mergeChanges = installcharge.mergeChanges
        } else if (pair.proposedDetails.demerge === true) {
          demergeChanges = installcharge.demergeChanges
        }
      }

      const installationCharge = /* installcharge?.installation_charges || */ 0;
      const routerCharge = priceDocs?.otc || 0;


      console.log("323132132", installationCharge, routerCharge, mergeChanges, demergeChanges)

      totalOtc += installationCharge + routerCharge + mergeChanges + demergeChanges;
      totalArc += 0;

      return {
        ...pair,
        provisionType: "New-Link",
        /* proposedDetails: {
            ...pair.proposedDetails,
            pointA:pair.currentDetails.pointA.shippingAddress
        }, */
        //billingPattern :provider == "MTNL" || provider == "BSNL"? "Annual in Advance": "Quarterly in Advance",
        pricingDetails: {
          ...pair.pricingDetails,
          install: installationCharge,
          router: routerCharge,
          mergeChanges: mergeChanges,
          demergeChanges: demergeChanges
        },
      };
    }));
    console.log("totalOtc:", totalOtc, "totalArc:", totalArc);

    const totalPrice = totalOtc + totalArc;

    if ((!reqId || reqId === 0) && (!refId || refId === 0)) {
      const reqIdDoc = await networkDB.collection("reqids").findOne({ id: "req_id" });
      if (!reqIdDoc) throw new Error("req_id document not found");

      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      reqId = updatedReqIdDoc.reqId;

      const newQuote = new NewP2PQuote({
        reqId,
        companyId,
        companyName,
        ebsAccountNo,
        quantity,
        pairDetails: postData,
        totalOtc,
        totalArc,
        totalPrice,
        total_stl_Price: 0,
        total_sdsl_Price: totalOtc + totalArc,
        quoteType: quoteType || "mergeDemerge",
        pageTracker: pageTracker || "mergeDemerge",
        noOfLink,
        createdBy,
        createdAt: new Date(),
        request_date: new Date(),
      });

      const savedQuote = await newQuote.save();
      if (!savedQuote) throw new Error("Failed to insert data");
      const reqiddetailslogs = await networkDB.collection("reqiddetailslogs").insertOne({
        reqId: reqId,
        customerCode: ebsAccountNo,
        customerName: companyName,
        product: "NSE",
        sub_product: "Merge Demerge",
        createdAt: new Date(),
      })

      res.status(200).json({
        status: "Success",
        data: { ...savedQuote._doc, refId: savedQuote._id },
        refId: savedQuote._id,
      });

    } else {
      const existingQuote = await NewP2PQuote.findOne({ _id: refId });
      if (!existingQuote) {
        return res.status(404).json({
          status: "Error",
          message: "ReferenceId not found",
        });
      }

      const { reqId } = existingQuote;
      const originalId = await NewP2PQuote.findOne({ _id: refId });
      if (
        originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId ||
        originalId._id.toString() !== refId
      ) {
        return res.status(200).json({
          status: "Error",
          message: "The customer's Request ID does not match the request",
        });
      }
      if (
        existingQuote.status === "DRAFT" ||
        existingQuote.status === "Draft" ||
        existingQuote.status === "Awaiting Signature"
      ) {
        const updatedPairDetails = postData.map((newPair, index) => {
          const existingPair = existingQuote.pairDetails[index] || {};
          const oldPointA = existingPair.proposedDetails?.pointA;
          const shouldKeepPointA = oldPointA && Object.keys(oldPointA).length > 0;

          const oldGstnNo = existingPair.currentDetails?.pointA?.shippingAddress?.gstnNo;
          const newGstnNo = newPair.currentDetails?.pointA?.shippingAddress?.gstnNo;

          const finalGstnNo = newGstnNo && newGstnNo.trim() !== "" && newGstnNo !== "-"
            ? newGstnNo
            : oldGstnNo;

          const newCurrentDetails = {
            ...newPair.currentDetails,
            pointA: {
              ...newPair.currentDetails.pointA,
              shippingAddress: {
                ...newPair.currentDetails.pointA.shippingAddress,
                gstnNo: finalGstnNo
              }
            }
          };
          return {
            ...existingPair,
            ...newPair,
            proposedDetails: {
              ...newPair.proposedDetails,
              ...(shouldKeepPointA ? { pointA: oldPointA } : {})
            },
            currentDetails: newCurrentDetails

          };
        });
        const updatedQuote = await NewP2PQuote.findOneAndUpdate(
          { reqId },
          {
            quantity,
            pairDetails: updatedPairDetails /* postData */,
            totalOtc,
            totalArc,
            totalPrice: totalOtc + totalArc,
            total_stl_Price: 0,
            total_sdsl_Price: totalOtc + totalArc,
            quoteType: quoteType || "mergeDemerge",
            pageTracker: pageTracker || "mergeDemerge",
            noOfLink,
            updatedAt: new Date(),
          },
          { new: true }
        );

        if (!updatedQuote) {
          throw new Error("Failed to update data");
        }

        res.status(200).json({
          status: "Success",
          data: { ...updatedQuote._doc, refId: updatedQuote._id },
          refId: updatedQuote._id,
        });
      } else {
        return res.status(200).json({
          status: "Error",
          message: "Your document has already been signed.",
        });
      }
    }
  } catch (error) {
    console.error("Error:", error);
    next(error);
  }
};

exports.onetime_service_connection = async (req, res, next) => {
  let {
    companyId,
    companyName,
    ebsAccountNo,
    _id: createdBy,
    quoteType,
    quantity,
    pairDetails,
    pageTracker,
    reqId,
    refId,
    pointALinkId,
  } = req.body;

  try {
    if (!pairDetails || !Array.isArray(pairDetails)) {
      return res.status(200).json({
        status: "Error",
        message: "pairDetails is required and must be an array",
      });
    }

    const processedPairDetails = pairDetails.slice(0, quantity);
    const noOfLink = processedPairDetails.length === 1 ? "single" : "single";
    const installcharge = await Modemcharges.findOne();

    console.log("installcharge", installcharge)
    let totalOtc = 0;
    let totalArc = 0;

    const postData = await Promise.all(processedPairDetails.map(async (pair, index) => {

      totalOtc += pair.proposedDetails?.otc || 0;
      totalArc += 0;

      return {
        ...pair,
        provisionType: "New-Link",
        pricingDetails: {
          ...pair.pricingDetails,
          otc: pair.proposedDetails?.otc,
        },
      };
    }));
    console.log("totalOtc:", totalOtc, "totalArc:", totalArc);

    const totalPrice = totalOtc + totalArc;

    if ((!reqId || reqId === 0) && (!refId || refId === 0)) {
      const reqIdDoc = await networkDB.collection("reqids").findOne({ id: "req_id" });
      if (!reqIdDoc) throw new Error("req_id document not found");

      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      reqId = updatedReqIdDoc.reqId;

      const newQuote = new NewP2PQuote({
        reqId,
        companyId,
        companyName,
        ebsAccountNo,
        quantity,
        pairDetails: postData,
        totalOtc,
        totalArc,
        totalPrice,
        total_stl_Price: 0,
        total_sdsl_Price: totalOtc + totalArc,
        quoteType: quoteType || "onetime_service",
        pageTracker: pageTracker || "onetime_service",
        noOfLink,
        createdBy,
        createdAt: new Date(),
        request_date: new Date(),
      });

      const savedQuote = await newQuote.save();
      if (!savedQuote) throw new Error("Failed to insert data");
      const reqiddetailslogs = await networkDB.collection("reqiddetailslogs").insertOne({
        reqId: reqId,
        customerCode: ebsAccountNo,
        customerName: companyName,
        product: "NSE",
        sub_product: "Onetime Service",
        createdAt: new Date(),
      })

      res.status(200).json({
        status: "Success",
        data: { ...savedQuote._doc, refId: savedQuote._id },
        refId: savedQuote._id,
      });

    } else {
      const existingQuote = await NewP2PQuote.findOne({ _id: refId });
      if (!existingQuote) {
        return res.status(404).json({
          status: "Error",
          message: "ReferenceId not found",
        });
      }

      const { reqId } = existingQuote;
      const originalId = await NewP2PQuote.findOne({ _id: refId });
      if (
        originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId ||
        originalId._id.toString() !== refId
      ) {
        return res.status(200).json({
          status: "Error",
          message: "The customer's Request ID does not match the request",
        });
      }
      if (
        existingQuote.status === "DRAFT" ||
        existingQuote.status === "Draft" ||
        existingQuote.status === "Awaiting Signature"
      ) {
        const updatedPairDetails = postData.map((newPair, index) => {
          const existingPair = existingQuote.pairDetails[index] || {};
          const oldPointA = existingPair.proposedDetails?.pointA;
          const shouldKeepPointA = oldPointA && Object.keys(oldPointA).length > 0;

          const oldGstnNo = existingPair.currentDetails?.pointA?.shippingAddress?.gstnNo;
          const newGstnNo = newPair.currentDetails?.pointA?.shippingAddress?.gstnNo;

          const finalGstnNo = newGstnNo && newGstnNo.trim() !== "" && newGstnNo !== "-"
            ? newGstnNo
            : oldGstnNo;

          const newCurrentDetails = {
            ...newPair.currentDetails,
            pointA: {
              ...newPair.currentDetails.pointA,
              shippingAddress: {
                ...newPair.currentDetails.pointA.shippingAddress,
                gstnNo: finalGstnNo
              }
            }
          };
          return {
            ...existingPair,
            ...newPair,
            proposedDetails: {
              ...newPair.proposedDetails,
              ...(shouldKeepPointA ? { pointA: oldPointA } : {})
            },
            currentDetails: newCurrentDetails

          };
        });
        const updatedQuote = await NewP2PQuote.findOneAndUpdate(
          { reqId },
          {
            quantity,
            pairDetails: updatedPairDetails /* postData */,
            totalOtc,
            totalArc,
            totalPrice: totalOtc + totalArc,
            total_stl_Price: 0,
            total_sdsl_Price: totalOtc + totalArc,
            quoteType: quoteType || "onetime_service",
            pageTracker: pageTracker || "onetime_service",
            noOfLink,
            updatedAt: new Date(),
          },
          { new: true }
        );

        if (!updatedQuote) {
          throw new Error("Failed to update data");
        }

        res.status(200).json({
          status: "Success",
          data: { ...updatedQuote._doc, refId: updatedQuote._id },
          refId: updatedQuote._id,
        });
      } else {
        return res.status(200).json({
          status: "Error",
          message: "Your document has already been signed.",
        });
      }
    }
  } catch (error) {
    console.error("Error:", error);
    next(error);
  }
};