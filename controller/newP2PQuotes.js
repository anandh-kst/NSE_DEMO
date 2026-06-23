//const newP2PQuote = require("../model/newP2PQuote");
//const nseErrLog = require("../model/nseErrLog");
const common = require("../newCommon");
const errorMail = require("./p2pQuotes");
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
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


const downloadAndSavePDF = async (reqID) => {
  const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/PtoPModify-SO-${reqID}`;
  const pdfPath = `${appRoot}/uploads/signedOrders/PtoPModify-SO-${reqID}.pdf`;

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
  console.log("newReqId", newReqId);

  const bindParams = {
    FILE_ID: newReqId.reqId,
    CREATE_ON: new Date().toISOString().slice(0, 23).replace("T", " "),
    FILE_CONTENT: pdfData,
    BS_ID: reqId,
    FILE_NAME: `${fileType}-${newReqId.reqId}`,
    FILE_EXTENSION: "pdf",
    FILE_CONTENT_TYPE: "application/pdf",
  };
  console.log("bindParams", bindParams);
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

const generateSiteCode = async (city) => {
  const autoCode = crypto.randomBytes(4).toString("hex");
  let siteCode = city.toUpperCase() + "-" + autoCode.toUpperCase();
  return siteCode;
};

const removeQuotes = (str) => {
  return str ? str.replace(/['"]/g, "") : str;
};
const billingSubmit = async (reqId, dataValue, ebsAccountNo, routerCount) => {
  let SITE_USE_ID,
    SITE_USE_ID_1 = 0;
  const billSiteCode = await generateSiteCode(dataValue.city);
  const billAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: dataValue.siteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
    ADDRESS3: dataValue.address3 ? removeQuotes(dataValue.address3) : "-",
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pinCode || dataValue.postalCode,
    SITE_USE_CODE: "BILL_TO",
    ORG_ID: "82",
    GST_NO: dataValue.gst || dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };

  const billAddress1 = { ...billAddress, ORG_ID: "425" };

  try {
    if (routerCount === "new") {
      const [billTo, billTo1] = await Promise.all([
        apiCall(billAddress),
        apiCall(billAddress1),
      ]);

      SITE_USE_ID =
        billTo.data.SITE_USE_ID || billTo.data.MATCHING[0].SITE_USE_ID;
      SITE_USE_ID_1 =
        billTo1.data.SITE_USE_ID || billTo1.data.MATCHING[0].SITE_USE_ID;

      await NewP2PQuote.updateOne(
        { reqId },
        {
          $set: {
            "billingAddress.siteCode": billSiteCode,
            "billingAddress.billTo": SITE_USE_ID,
            "billingAddress.billTo1": SITE_USE_ID_1,
          },
        }
      );
    } else if (routerCount === "sdls") {
      const billTo1 = await apiCall(billAddress1);
      SITE_USE_ID_1 =
        billTo1.data.SITE_USE_ID || billTo1.data.MATCHING[0].SITE_USE_ID;

      await NewP2PQuote.updateOne(
        { reqId },
        {
          $set: {
            "billingAddress.siteCode": billSiteCode,
            "billingAddress.billTo1": SITE_USE_ID_1,
          },
        }
      );
    } else {
      const billTo = await apiCall(billAddress);
      SITE_USE_ID =
        billTo.data.SITE_USE_ID || billTo.data.MATCHING[0].SITE_USE_ID;

      await NewP2PQuote.updateOne(
        { reqId },
        {
          $set: {
            "billingAddress.siteCode": billSiteCode,
            "billingAddress.billTo1": SITE_USE_ID,
          },
        }
      );
    }
  } catch (error) {
    console.log(error, routerCount === "new" ? "3" : "2");
  }

  return true;
};

const shippingSubmit = async (req, reqId, dataValue, ebsAccountNo, routerCount) => {
  let shipSiteCode =
    /*  dataValue.shipSiteCode?dataValue.shipSiteCode: */ await generateSiteCode(
    dataValue.city
  );
  let shipAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    //SITE_CODE: dataValue.siteCode,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
    ADDRESS3: dataValue.address3 ? removeQuotes(dataValue.address3) : "-",
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pinCode || dataValue.postalCode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "425",
    GST_NO: dataValue.gst || dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  console.log("shipAddress", shipAddress)
  let shipTo;
  let SITE_USE_ID;
  let result;
  let shipAddress425;
  let shipAddress82 = {
    address1: dataValue.address1,
    address2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
    address3: dataValue.address3,
    city: dataValue.city,
    state: dataValue.state,
    pincode: dataValue.pincode || dataValue.postalCode,
    gst: dataValue.gst || dataValue.gstnNo || "UNREGISTERED",
    siteUseId: dataValue.shipToId,
    siteCode: dataValue.siteCode,
  };
  try {
    shipTo = await apiCall(shipAddress);
    result = shipTo.data;

    if (result.STATUS === "S") {
      SITE_USE_ID = shipTo.data.SITE_USE_ID
        ? shipTo.data.SITE_USE_ID
        : shipTo.data.MATCHING[0].SITE_USE_ID;
      shipAddress425 = {
        address1: dataValue.address1,
        address2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
        address3: dataValue.address3,
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gst || dataValue.gstnNo || "UNREGISTERED",
        siteUseId: shipTo.data.SITE_USE_ID,
        siteCode: shipSiteCode,
      };
    } else if (result.STATUS === "E" && result.MATCHING) {
      SITE_USE_ID = shipTo.data.SITE_USE_ID
        ? shipTo.data.SITE_USE_ID
        : shipTo.data.MATCHING[0].SITE_USE_ID;

      shipAddress425 = {
        address1: shipTo.data.MATCHING[0].ADDRESS1,
        address2: shipTo.data.MATCHING[0].ADDRESS2,
        address3: shipTo.data.MATCHING[0].ADDRESS3,
        city: shipTo.data.MATCHING[0].CITY,
        state: shipTo.data.MATCHING[0].STATE,
        pincode: shipTo.data.MATCHING[0].POSTAL_CODE,
        gst: shipTo.data.MATCHING[0].GST_NO,
        siteUseId: shipTo.data.MATCHING[0].SITE_USE_ID,
        siteCode: shipTo.data.MATCHING[0].SITE_CODE,
      };
    }
  } catch (error) {
    console.log(error);
    console.log(error.response.data);
    console.log("shippingSubmit");
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
    await NseErrLog.create({
      reqId: reqId,
      message: error.message || "Unknown Error",
      urlPath: "shippingSubmit",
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

  console.log(SITE_USE_ID, "dsdhfsdvh");
  const updateData = await NewP2PQuote.updateOne(
    {
      reqId: reqId,
    },
    {
      $set: {
        "pairDetails.$[].currentDetails.pointA.shippingAddress.shipTo1":
          SITE_USE_ID,
        "pairDetails.$[].currentDetails.pointA.shippingAddress.siteCode1":
          shipSiteCode,
        "pairDetails.$[].currentDetails.pointA.shipAddress82": shipAddress82,
        "pairDetails.$[].currentDetails.pointA.shipAddress425": shipAddress425,
      },
    }
  );
  return result;
};
const shippingSubmitB = async (reqId, dataValue, ebsAccountNo, routerCount) => {
  let shipSiteCode = await generateSiteCode(dataValue.city);
  let shipAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
    ADDRESS3: removeQuotes(dataValue.address3),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pinCode || dataValue.postalCode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "425",
    GST_NO: dataValue.gst || dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };

  let shipTo;
  let SITE_USE_ID;
  let result;
  let shipAddress425;
  let shipAddress82 = {
    address1: dataValue.address1,
    address2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
    address3: dataValue.address3,
    city: dataValue.city,
    state: dataValue.state,
    pincode: dataValue.pincode || dataValue.postalCode,
    gst: dataValue.gst || dataValue.gstnNo || "UNREGISTERED",
    siteUseId: dataValue.shipToId,
    siteCode: dataValue.siteCode,
  };
  try {
    shipTo = await apiCall(shipAddress);
    result = shipTo.data;
    if (result.STATUS === "S") {
      SITE_USE_ID = shipTo.data.SITE_USE_ID
        ? shipTo.data.SITE_USE_ID
        : shipTo.data.MATCHING[0].SITE_USE_ID;
      shipAddress425 = {
        address1: dataValue.address1,
        address2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
        address3: dataValue.address3,
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gst || dataValue.gstnNo || "UNREGISTERED",
        siteUseId: shipTo.data.SITE_USE_ID,
        siteCode: shipSiteCode,
      };
    } else if (result.STATUS === "E" && result.MATCHING) {
      SITE_USE_ID = shipTo.data.SITE_USE_ID
        ? shipTo.data.SITE_USE_ID
        : shipTo.data.MATCHING[0].SITE_USE_ID;

      shipAddress425 = {
        address1: shipTo.data.MATCHING[0].ADDRESS1,
        address2: shipTo.data.MATCHING[0].ADDRESS2,
        address3: shipTo.data.MATCHING[0].ADDRESS3,
        city: shipTo.data.MATCHING[0].CITY,
        state: shipTo.data.MATCHING[0].STATE,
        pincode: shipTo.data.MATCHING[0].POSTAL_CODE,
        gst: shipTo.data.MATCHING[0].GST_NO,
        siteUseId: shipTo.data.MATCHING[0].SITE_USE_ID,
        siteCode: shipTo.data.MATCHING[0].SITE_CODE,
      };
    }
  } catch (error) {
    console.log(error.response.data);
    console.log(shipTo, "error in 1B");
  }

  const updateData = await NewP2PQuote.updateOne(
    {
      reqId: reqId,
    },
    {
      $set: {
        "pairDetails.$[].currentDetails.pointB.shipAddress82": shipAddress82,
        "pairDetails.$[].currentDetails.pointB.shipAddress425": shipAddress425,
      },
    }
  );
  return result;
};

const erpAddress = async (req, dataValue, ebsAccountNo, reqId) => {
  console.log("erpAddress", dataValue);
  let shipSiteCode =
    /*  dataValue.shipSiteCode?dataValue.shipSiteCode: */ await generateSiteCode(
    dataValue.city
  );
  let shipAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.firstLineofAdddress),
    ADDRESS2: dataValue.secondLineofAdddress ? removeQuotes(dataValue.secondLineofAdddress) : "-",
    ADDRESS3: dataValue.thirdLineofAdddress ? removeQuotes(dataValue.thirdLineofAdddress) : "-",
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pincode || dataValue.postalCode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "82",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  let shipAddress1 = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.firstLineofAdddress),
    ADDRESS2: dataValue.secondLineofAdddress
      ? removeQuotes(dataValue.secondLineofAdddress)
      : "-",
    ADDRESS3: removeQuotes(dataValue.thirdLineofAdddress),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pincode || dataValue.postalCode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "425",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  let shipTo82;
  let shipTo425;
  let result, result1, shipTo, shipTo1, sitecode;
  let shipAddress82;
  let shipAddress425;
  try {
    shipTo82 = await apiCall(shipAddress);
    shipTo425 = await apiCall(shipAddress1);
    result = shipTo82.data;
    result1 = shipTo425.data;

    console.log("result", result);
    console.log("result1", result1);
    console.log("shipSiteCode", shipSiteCode);

    if (result.STATUS === "S" || result1.STATUS === "S") {
      shipTo = shipTo82.data.SITE_USE_ID
        ? shipTo82.data.SITE_USE_ID
        : shipTo82.data.MATCHING[0].SITE_USE_ID;

      shipTo1 = shipTo425.data.SITE_USE_ID
        ? shipTo425.data.SITE_USE_ID
        : shipTo425.data.MATCHING[0].SITE_USE_ID;

      sitecode = shipSiteCode;
      shipAddress82 = {
        address1: dataValue.firstLineofAdddress,
        address2: dataValue.secondLineofAdddress
          ? removeQuotes(dataValue.secondLineofAdddress)
          : "-",
        address3: removeQuotes(dataValue.thirdLineofAdddress),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gstnNo || "UNREGISTERED",
        siteUseId: shipTo82.data.SITE_USE_ID,
        siteCode: shipSiteCode,
      };
      shipAddress425 = {
        address1: dataValue.firstLineofAdddress,
        address2: dataValue.secondLineofAdddress
          ? removeQuotes(dataValue.secondLineofAdddress)
          : "-",
        address3: removeQuotes(dataValue.thirdLineofAdddress),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gstnNo || "UNREGISTERED",
        siteUseId: shipTo425.data.SITE_USE_ID,
        siteCode: shipSiteCode,
      };
    } else if (
      (result.STATUS === "E" && result.MATCHING) ||
      (result1.STATUS === "E" && result1.MATCHING)
    ) {
      shipTo = shipTo82.data.SITE_USE_ID
        ? shipTo82.data.SITE_USE_ID
        : shipTo82.data.MATCHING[0].SITE_USE_ID;
      shipTo1 = shipTo425.data.SITE_USE_ID
        ? shipTo425.data.SITE_USE_ID
        : shipTo425.data.MATCHING[0].SITE_USE_ID;
      sitecode = shipTo82.data.MATCHING[0].SITE_CODE;
      shipAddress82 = {
        address1: shipTo82.data.MATCHING[0].ADDRESS1,
        address2: shipTo82.data.MATCHING[0].ADDRESS2,
        address3: shipTo82.data.MATCHING[0].ADDRESS3,
        city: shipTo82.data.MATCHING[0].CITY,
        state: shipTo82.data.MATCHING[0].STATE,
        pincode: shipTo82.data.MATCHING[0].POSTAL_CODE,
        gst: shipTo82.data.MATCHING[0].GST_NO,
        siteUseId: shipTo82.data.MATCHING[0].SITE_USE_ID,
        siteCode: shipTo82.data.MATCHING[0].SITE_CODE,
      };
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
    console.log("erpAddress");
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
    await NseErrLog.create({
      reqId: reqId,
      urlPath: "erpAddress",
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
        "pairDetails.$[].proposedDetails.pointA.shipToId": shipTo,
        "pairDetails.$[].proposedDetails.pointA.shipTo1": shipTo1,
        "pairDetails.$[].proposedDetails.pointA.shipSiteCode": sitecode,
        "pairDetails.$[].proposedDetails.pointA.shipAddress82": shipAddress82,
        "pairDetails.$[].proposedDetails.pointA.shipAddress425": shipAddress425,
      },
    }
  );
  return { shipToId: shipTo, shipTo1, sitecode };
};
const erpAddressb = async (req, dataValue, ebsAccountNo, reqId) => {
  let shipSiteCode =
    /*  dataValue.shipSiteCode?dataValue.shipSiteCode: */ await generateSiteCode(
    dataValue.city
  );
  let shipAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.firstLineofAdddress),
    ADDRESS2: dataValue.secondLineofAdddress
      ? removeQuotes(dataValue.secondLineofAdddress)
      : "-",
    ADDRESS3: removeQuotes(dataValue.thirdLineofAdddress),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pincode || dataValue.postalCode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "82",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  console.log("shipAddress", shipAddress)
  console.log("shipSiteCode", shipSiteCode)
  let shipAddress1 = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.firstLineofAdddress),
    ADDRESS2: dataValue.secondLineofAdddress
      ? removeQuotes(dataValue.secondLineofAdddress)
      : "-",
    ADDRESS3: removeQuotes(dataValue.thirdLineofAdddress),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pincode || dataValue.postalCode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "425",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  let shipTo82;
  let shipTo425;
  let result, result1, shipTo, shipTo1, sitecode;
  let shipAddress82;
  let shipAddress425;
  try {
    shipTo82 = await apiCall(shipAddress);
    shipTo425 = await apiCall(shipAddress1);
    result = shipTo82.data;
    result1 = shipTo425.data;

    console.log("result", result);
    console.log("result1", result1);
    console.log("shipSiteCode", shipSiteCode);

    if (result.STATUS === "S" || result1.STATUS === "S") {
      shipTo = shipTo82.data.SITE_USE_ID
        ? shipTo82.data.SITE_USE_ID
        : shipTo82.data.MATCHING[0].SITE_USE_ID;

      shipTo1 = shipTo425.data.SITE_USE_ID
        ? shipTo425.data.SITE_USE_ID
        : shipTo425.data.MATCHING[0].SITE_USE_ID;

      sitecode = shipSiteCode;
      shipAddress82 = {
        address1: dataValue.firstLineofAdddress,
        address2: dataValue.secondLineofAdddress
          ? removeQuotes(dataValue.secondLineofAdddress)
          : "-",
        address3: removeQuotes(dataValue.thirdLineofAdddress),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gstnNo || "UNREGISTERED",
        siteUseId: shipTo82.data.SITE_USE_ID,
        siteCode: shipSiteCode,
      };
      shipAddress425 = {
        address1: dataValue.firstLineofAdddress,
        address2: dataValue.secondLineofAdddress
          ? removeQuotes(dataValue.secondLineofAdddress)
          : "-",
        address3: removeQuotes(dataValue.thirdLineofAdddress),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pincode || dataValue.postalCode,
        gst: dataValue.gstnNo || "UNREGISTERED",
        siteUseId: shipTo425.data.SITE_USE_ID,
        siteCode: shipSiteCode,
      };
    } else if (
      (result.STATUS === "E" && result.MATCHING) ||
      (result1.STATUS === "E" && result1.MATCHING)
    ) {
      shipTo = shipTo82.data.SITE_USE_ID
        ? shipTo82.data.SITE_USE_ID
        : shipTo82.data.MATCHING[0].SITE_USE_ID;
      shipTo1 = shipTo425.data.SITE_USE_ID
        ? shipTo425.data.SITE_USE_ID
        : shipTo425.data.MATCHING[0].SITE_USE_ID;
      sitecode = shipTo82.data.MATCHING[0].SITE_CODE;
      shipAddress82 = {
        address1: shipTo82.data.MATCHING[0].ADDRESS1,
        address2: shipTo82.data.MATCHING[0].ADDRESS2,
        address3: shipTo82.data.MATCHING[0].ADDRESS3,
        city: shipTo82.data.MATCHING[0].CITY,
        state: shipTo82.data.MATCHING[0].STATE,
        pincode: shipTo82.data.MATCHING[0].POSTAL_CODE,
        gst: shipTo82.data.MATCHING[0].GST_NO,
        siteUseId: shipTo82.data.MATCHING[0].SITE_USE_ID,
        siteCode: shipTo82.data.MATCHING[0].SITE_CODE,
      };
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
    console.log(error.response.data);
    console.log("erpAddressb");
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
    await NseErrLog.create({
      reqId: reqId,
      urlPath: "erpAddressb",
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
        "pairDetails.$[].proposedDetails.pointB.shipToId": shipTo,
        "pairDetails.$[].proposedDetails.pointB.shipTo1": shipTo1,
        "pairDetails.$[].proposedDetails.pointB.shipSiteCode": sitecode,
        "pairDetails.$[].proposedDetails.pointB.shipAddress82": shipAddress82,
        "pairDetails.$[].proposedDetails.pointB.shipAddress425": shipAddress425,
      },
    }
  );
  return { shipToId: shipTo, shipTo1, sitecode };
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
  console.log("billAddress", billAddress)
  let billTo425;
  let result, billTo1;
  let billAddress425;
  let billAddress82 = {
    address1: dataValue.address1,
    address2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
    address3: dataValue.address3,
    city: dataValue.city,
    state: dataValue.state,
    pincode: dataValue.pincode || dataValue.postalCode,
    gst: dataValue.gstnNo || "UNREGISTERED",
    siteUseId: dataValue.billToId,
    siteCode: dataValue.siteCode,
  };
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
  return { billToId: billTo1, billSiteCode, billAddress425, billAddress82 };
};

const oracledb = require("oracledb");
const axios = require("axios");
const https = require("https");
//const Terms = require("../model/termsAndCondition");
const puppeteer = require("puppeteer");
//const linkId = require("../model/linkId");
const { PDFDocument } = require("pdf-lib");
const { error } = require("console");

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

const uploadDirectory = path.resolve("uploads/");
if (!fs.existsSync(uploadDirectory)) {
  fs.mkdirSync(uploadDirectory, { recursive: true });
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDirectory);
  },
  filename: function (req, file, cb) {
    const refId = req.params.refId || "unknown";
    const fileExtension = path.extname(file.originalname);

    let modifiedFileName = "";
    switch (file.fieldname) {
      case "P2PLinksPODocument":
        modifiedFileName = `${refId}-p2pPO${fileExtension}`;
        break;
      case "P2PLinksCAFDocument":
        modifiedFileName = `${refId}-p2pCAF${fileExtension}`;
        break;
      case "ManagedNOC_PODocument":
        modifiedFileName = `${refId}-mngPO${fileExtension}`;
        break;
      case "ManagedNOC_CAFDocument":
        modifiedFileName = `${refId}-mngCAF${fileExtension}`;
        break;
      default:
        modifiedFileName = `${refId}-${file.originalname}`;
    }

    cb(null, modifiedFileName);
  },
});
/* const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDirectory);
  },
  filename: function (req, file, cb) {
    const refId = req.body.refId || "unknown"; 
    const modifiedFileName = `${refId}-${file.originalname}`;
    cb(null, modifiedFileName);
  },
}); */


async function convertImageToPDF(imageBuffer, outputPath) {
  try {
    const pdfDoc = await PDFDocument.create();

    let imageFormat;
    if (imageBuffer.slice(0, 2).toString("hex") === "ffd8") {
      imageFormat = "jpeg";
    } else if (imageBuffer.slice(0, 8).toString("hex") === "89504e470d0a1a0a") {
      imageFormat = "png";
    } else {
      imageFormat = "png";
    }

    let image;
    if (imageFormat === "jpeg") {
      image = await pdfDoc.embedJpg(imageBuffer);
    } else if (imageFormat === "png") {
      image = await pdfDoc.embedPng(imageBuffer);
    }
    const page = pdfDoc.addPage([image.width, image.height]);
    page.drawImage(image, {
      x: 0,
      y: 0,
      width: image.width,
      height: image.height,
    });
    const pdfBytes = await pdfDoc.save();
    fs.writeFileSync(outputPath, pdfBytes);

    console.log(`Image converted to PDF and saved to ${outputPath}`);
  } catch (error) {
    console.error("Error converting image to PDF:", error);
  }
}

function combinePoints(data) {
  const combinedPoints = new Map();

  data.forEach((item) => {
    const { PARENT_LINK_ID, HUB_SPOKE_POINT, ...rest } = item;

    if (HUB_SPOKE_POINT === "Point A" || HUB_SPOKE_POINT === "Point B") {
      if (!combinedPoints.has(PARENT_LINK_ID)) {
        combinedPoints.set(PARENT_LINK_ID, {
          PARENT_LINK_ID,
          points: {
            "Point A": null,
            "Point B": null,
          },
        });
      }

      combinedPoints.get(PARENT_LINK_ID).points[HUB_SPOKE_POINT] = {
        ...combinedPoints.get(PARENT_LINK_ID).points[HUB_SPOKE_POINT],
        ...rest,
      };
    }
  });

  return Array.from(combinedPoints.values()).map((item) => ({
    PARENT_LINK_ID: item.PARENT_LINK_ID,
    PointA: item.points["Point A"],
    PointB: item.points["Point B"],
  }));
}

const upload = multer({ storage: storage });

exports.uploadDocuments = [
  upload.fields([
    { name: "P2PLinksPODocument", maxCount: 1 },
    { name: "P2PLinksCAFDocument", maxCount: 1 },
    { name: "ManagedNOC_PODocument", maxCount: 1 },
    { name: "ManagedNOC_CAFDocument", maxCount: 1 },
  ]),
  async function (req, res) {
    try {
      const refId = req.params.refId;
      const {
        //refId,
        P2PLinksPODocumentSize,
        P2PLinksCAFDocumentSize,
        ManagedNOC_PODocumentSize,
        ManagedNOC_CAFDocumentSize,
      } = req.body;

      const quoteref = await NewP2PQuote.findOne({ _id: refId });
      if (!quoteref) {
        return res.status(200).send({
          status: "Error",
          message: "ReferenceId not found",
        });
      }
      const { reqId } = quoteref;

      if (!reqId) {
        return res.status(200).json({ error: "Request ID is required." });
      }

      let documentEntry = await NewP2PQuote.findOne({ reqId });
      if (!documentEntry) {
        documentEntry = new NewP2PQuote({ reqId });
      }

      let updatedPoDeatils = documentEntry.poDeatils || {};

      for (const [key, value] of Object.entries(req.files)) {
        if (value && value[0]) {
          const fileName = value[0].filename;

          switch (key) {
            case "P2PLinksPODocument":
              if (!updatedPoDeatils.p2pLinks) updatedPoDeatils.p2pLinks = {};
              updatedPoDeatils.p2pLinks.poDocument = fileName;
              updatedPoDeatils.p2pLinks.poDocumentSize = P2PLinksPODocumentSize;
              break;
            case "P2PLinksCAFDocument":
              if (!updatedPoDeatils.p2pLinks) updatedPoDeatils.p2pLinks = {};
              updatedPoDeatils.p2pLinks.cafDocument = fileName;
              updatedPoDeatils.p2pLinks.cafDocumentSize = P2PLinksCAFDocumentSize;
              break;
            case "ManagedNOC_PODocument":
              if (!updatedPoDeatils.managedNoc) updatedPoDeatils.managedNoc = {};
              updatedPoDeatils.managedNoc.poDocument = fileName;
              updatedPoDeatils.managedNoc.poDocumentSize = ManagedNOC_PODocumentSize;
              break;
            case "ManagedNOC_CAFDocument":
              if (!updatedPoDeatils.managedNoc) updatedPoDeatils.managedNoc = {};
              updatedPoDeatils.managedNoc.cafDocument = fileName;
              updatedPoDeatils.managedNoc.cafDocumentSize = ManagedNOC_CAFDocumentSize;
              break;
            default:
              break;
          }
        }
      }

      documentEntry.poDeatils = updatedPoDeatils;
      await documentEntry.save();

      res.status(200).json({
        message: "Files uploaded and paths saved successfully.",
        poDeatils: updatedPoDeatils,
      });
    } catch (err) {
      res.status(200).json({ error: err.message });
    }/* finally {
      await closeDB();
    } */
  },
];

exports.getDocuments = function (req, res, next) {
  try {
    const { documentName } = req.params;
    if (!documentName) {
      return res.status(200).json({ error: "Document name is required" });
    }

    const filePath = path.resolve(uploadDirectory, documentName);
    console.log("Resolved file path:", filePath);
    fs.access(filePath, fs.constants.F_OK, (err) => {
      if (err) {
        console.error("File does not exist:", filePath);
        return res.status(404).json({ error: "Document not found" });
      }

      res.status(200).sendFile(filePath, (err) => {
        if (err) {
          console.error("Error sending file:", err);
          res.status(200).json({ error: "Error sending file" });
        }
      });
    });
  } catch (error) {
    next(error);
  }
};

exports.deleteDocument = async (req, res) => {
  try {
    const { refId, documentCategory } = req.body;
    if (!refId || !documentCategory) {
      return res.status(200).json({ error: "Request ID and document category are required." });
    }

    let documentEntry = await NewP2PQuote.findOne({ _id: refId });

    if (!documentEntry) {
      return res.status(404).json({ error: "Document entry not found." });
    }

    let updatedFields = {};
    let poFilePathToDelete = null;
    let cafFilePathToDelete = null;

    switch (documentCategory) {
      case "P2PLinkspo":
        if (documentEntry.poDeatils?.p2pLinks?.poDocument) {
          poFilePathToDelete = documentEntry.poDeatils.p2pLinks.poDocument;
          updatedFields["poDeatils.p2pLinks.poDocument"] = "";
          updatedFields["poDeatils.p2pLinks.poDocumentSize"] = "";
        }
        break;

      case "P2PLinkscaf":
        if (documentEntry.poDeatils?.p2pLinks?.cafDocument) {
          cafFilePathToDelete = documentEntry.poDeatils.p2pLinks.cafDocument;
          updatedFields["poDeatils.p2pLinks.cafDocument"] = "";
          updatedFields["poDeatils.p2pLinks.cafDocumentSize"] = "";
        }
        break;

      case "ManagedNOCpo":
        if (documentEntry.poDeatils?.managedNoc?.poDocument) {
          poFilePathToDelete = documentEntry.poDeatils.managedNoc.poDocument;
          updatedFields["poDeatils.managedNoc.poDocument"] = "";
          updatedFields["poDeatils.managedNoc.poDocumentSize"] = "";
        }
        break;

      case "ManagedNOCcaf":
        if (documentEntry.poDeatils?.managedNoc?.cafDocument) {
          cafFilePathToDelete = documentEntry.poDeatils.managedNoc.cafDocument;
          updatedFields["poDeatils.managedNoc.cafDocument"] = "";
          updatedFields["poDeatils.managedNoc.cafDocumentSize"] = "";
        }
        break;

      default:
        return res.status(200).json({ error: "Invalid document category." });
    }

    await NewP2PQuote.updateOne({ _id: refId }, { $unset: updatedFields });

    const deleteFile = (filePath) => {
      if (filePath) {
        const fullPath = path.join(__dirname, "../uploads", path.basename(filePath));
        console.log("Attempting to delete:", fullPath);
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
          console.log("Deleted successfully:", fullPath);
        } else {
          console.log("File not found:", fullPath);
        }
      }
    };

    deleteFile(poFilePathToDelete);
    deleteFile(cafFilePathToDelete);

    res.status(200).json({
      message: "Document fields deleted successfully.",
    });
  } catch (err) {
    console.error("Error:", err.message);
    res.status(200).json({ error: err.message });
  }
};

exports.post_modifyBandwidth_details = async (req, res, next) => {
  let {
    companyId,
    companyName,
    ebsAccountNo,
    _id: createdBy,
    quoteType,
    pairDetails,
    pageTracker,
    reqId,
    refId,
    pointALinkId
  } = req.body;

  try {

    if (!pairDetails) {
      return res.status(200).json({
        status: "Error",
        message: "pairDetails is required",
      });
    }
    const noOfLink = pairDetails.length === 1 ? "single" : "dual";

    if ((!reqId || reqId === 0) && (!refId || refId === 0)) {
      const reqIdDoc = await networkDB
        .collection("reqids")
        .findOne({ id: "req_id" });
      if (!reqIdDoc) throw new Error("req_id document not found");

      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      reqId = updatedReqIdDoc.reqId;

      const { totalOtc, totalArc, postData, structuredBandwidthDetails } =
        await calculatePricing(req, pairDetails, ebsAccountNo);

      console.log(postData);
      // const date = new Date();
      const newQuote = new NewP2PQuote({
        reqId,
        companyId,
        companyName,
        ebsAccountNo,
        pairDetails: postData,
        totalOtc,
        totalArc,
        totalPrice: totalOtc + totalArc,
        quoteType: quoteType || "modifyBandwidth",
        pageTracker: pageTracker || "bandwidthDetails",
        noOfLink: noOfLink,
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
        sub_product: "Modify Bandwidth",
        createdAt: new Date(),
      })

      res.status(200).json({
        status: "Success",
        data: { ...savedQuote, refId: savedQuote._id },
        refId: savedQuote._id,
      });

      /*  //biladressFind
      const billAdressData = await billAdressFind(
        req,
        reqId,
        ebsAccountNo,
        postData[0].currentDetails.pointALinkId
      );  */
      /* shippingSubmit(
        reqId,
        postData[0].currentDetails.pointA.shippingAddress,
        ebsAccountNo,
        (routerCount = 1)
      ); 

      console.log("ebsAccountNo", ebsAccountNo);
      console.log("reqId", reqId);
      console.log("postData", postData);*/
    } else {
      const existingQuote = await NewP2PQuote.findOne({ _id: refId });
      if (!existingQuote) {
        return res
          .status(200)
          .send({ status: "Error", message: "ReferenceId not found" });
      }
      const { reqId } = existingQuote;

      const originalId = await NewP2PQuote.findOne({ _id: refId });
      console.log("originalId", originalId.pairDetails[0].currentDetails.pointALinkId, originalId._id)
      console.log("pointALinkId", pointALinkId)
      console.log("refId", refId)
      if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId) {
        return res
          .status(200)
          .send({ status: "Error", message: "The customer's Request ID does not match the request" });
      }
      else {
        if (
          existingQuote.status === "DRAFT" ||
          existingQuote.status === "Draft" ||
          existingQuote.status === "Awaiting Signature"
        ) {
          const { totalOtc, totalArc, postData, structuredBandwidthDetails } =
            await calculatePricing(req, pairDetails, ebsAccountNo);

          const updatedQuote = await NewP2PQuote.findOneAndUpdate(
            { reqId },
            {
              /*  companyId,
               companyName,
               ebsAccountNo, */
              pairDetails: postData,
              totalOtc,
              totalArc,
              totalPrice: totalOtc + totalArc,
              quoteType: quoteType || "modifyBandwidth",
              pageTracker: pageTracker || "bandwidthDetails",
              noOfLink: noOfLink,
              updatedAt: new Date(),
            },
            { new: true }
          );

          if (!updatedQuote) {
            throw "Failed to update data";
          }

          res.status(200).json({
            status: "Success",
            data: { ...updatedQuote, refId: updatedQuote._id },
            refId: updatedQuote._id,
          });

          /* //  biladressFind
          const billAdressData = await  billAdressFind(
            req,
            reqId,
            ebsAccountNo,
            postData[0].currentDetails.pointALinkId
          ); */
        } else {
          return res
            .status(200)
            .send({ status: "Error", message: "Your document has already been signed." });
        }
      }
    }
  } catch (error) {
    console.error("Error:", error);
    next(error);
  }
};

function filterEmptyPairs(pairs) {
  const filteredPairs = {};
  for (const [key, value] of Object.entries(pairs)) {
    if (value?.proposedDetails && value?.currentDetails) {
      filteredPairs[key] = value;
    }
  }
  return filteredPairs;
}

async function calculatePricing(req, pairDetails, ebsAccountNo) {
  const priceDetails = {};
  const postData = [];
  let totalOtc = 0;
  let totalArc = 0;

  for (const pair of pairDetails) {
    const { proposedDetails, currentDetails, type } = pair;
    const provider = proposedDetails?.provider;
    const currentBandwidth = currentDetails?.bandwidth;
    const requiredBandwidth = proposedDetails?.requiredBandwidth;
    const distance = proposedDetails?.distance;
    const capexCharge = proposedDetails?.capexCharge || 0;
    const opexCharge = proposedDetails?.opexCharge || 0;

    let provisionType = "";
    if (requiredBandwidth > currentBandwidth) {
      provisionType = "Upgrade";
    } else if (requiredBandwidth < currentBandwidth) {
      provisionType = "Downgrade";
    } else {
      provisionType = "No Change";
    }
    if (proposedDetails && provider && requiredBandwidth && distance) {
      const priceDocs = await db
        .collection("newprice")
        .find({
          provider,
          bandwidth: requiredBandwidth,
          distanceFrom: { $lte: distance },
          distanceTo: { $gte: distance },
        })
        .toArray();

      const modemChargesDoc = await Modemcharges.findOne();
      console.log("modemChargesDoc", modemChargesDoc)

      // const modemCharges = modemChargesDoc?.modemCharges || 4000;

      // let pairOtc = 0;
      // let pairArc = 0;
      // let bwmodemotcArc = 0;

      // priceDocs.forEach((doc) => {
      //   /* pairOtc += */ doc.otc || 0;
      //   pairArc += doc.arc || 0;
      //   bwmodemotcArc += doc.modemCharges || 0;
      // });
      ///start
      let pairOtc = 0;
      let pairArc = 0;
      let bwmodemotcArc = 0;
      let modemCharges = 0
      let capexCharge = 0
      let opexCharge = 0
      let router = 0
      if (ebsAccountNo === "647190") {
        priceDocs.forEach((doc) => {
          /* pairOtc += */ doc.otc || 0;
          pairArc /* +=  doc.arc */ = 2;
          /* bwmodemotcArc += */ doc.modemCharges || 0;
        });
        /* modemChargesDoc?. */modemCharges = 0;
         /* proposedDetails?. */capexCharge = 0;
         /* proposedDetails?. */opexCharge = 0;
        router = 0
      }
      else {
        priceDocs.forEach((doc) => {
          /* pairOtc += */ doc.otc || 0;
          pairArc += doc.arc || 0;
          bwmodemotcArc += doc.modemCharges || 0;
        });
        if (proposedDetails?.router_type) {
          let routerData
          if (proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)") {
            routerData = await db.collection("newprice").findOne({ desc: "Router (CISCO 8200 with 3 years warranty)" });
          } else if (proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)") {
            routerData = await db.collection("newprice").findOne({ desc: "Router (CISCO C8300 with 3 years warranty)" });
          } else {
            console.log(`Unknown router type: ${proposedDetails?.router_type}`);
          }
          router = routerData.otc
        }
        modemCharges = modemChargesDoc?.modemCharges || 4000;
        capexCharge = proposedDetails?.capexCharge || 0;
        opexCharge = proposedDetails?.opexCharge || 0;
      }
      ///end
      let billingPattern =
        provider == "MTNL" || provider == "BSNL"
          ? "Annual in Advance"
          : "Quarterly in Advance";

      const totalPairOtc = pairOtc + capexCharge + modemCharges + router;
      const totalPairArc = pairArc + opexCharge + bwmodemotcArc;

      totalOtc += totalPairOtc;
      totalArc += totalPairArc;

      postData.push({
        ...pair,
        billingPattern,
        provisionType,
        pricingDetails: {
          totalOTC: totalPairOtc,
          totalARC: totalPairArc,
          Router_otc: modemCharges,
          Router_arc: 0,
          modemCharges,
          router: router,
          pointA: {
            otc: pairOtc / 2 + capexCharge / 2,
            arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
          pointB: {
            otc: pairOtc / 2 + capexCharge / 2,
            arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
        },
      });

      /* priceDetails[type] = {
        Router_otc: totalPairOtc,
        Router_arc: totalPairArc,
        modemCharges,
        install,
        router:router,
        pointA: {
          otc: pairOtc / 2 + capexCharge / 2,
          arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
          capexCharge: capexCharge / 2,
          opexCharge: opexCharge / 2,
        },
        pointB: {
          otc: pairOtc / 2 + capexCharge / 2,
          arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
          capexCharge: capexCharge / 2,
          opexCharge: opexCharge / 2,
        },
      }; */
    }
  }

  /*  const structuredBandwidthDetails = Object.keys(priceDetails).map((type) => ({
    type,
    pricingDetails: priceDetails[type],
  }));  */

  return { totalOtc, totalArc, postData, /* structuredBandwidthDetails */ };
}
exports.deleteQuote = async (req, res) => {
  try {
    const { refId } = req.params;
    const quoteref = await NewP2PQuote.findOne({ _id: refId });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { reqId } = quoteref;

    const result = await NewP2PQuote.findOneAndDelete({ reqId });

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
    const { refId, pointALinkId } = req.body;

    const quote = await NewP2PQuote.findOne({ _id: refId });
    if (!quote) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { reqId } = quote;

    if (quote.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && quote._id !== refId) {
      return res.status(200).send({ status: "Error", message: "The customer's Request ID does not match the request" });
    }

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

exports.postupdate_BillingAddress = async (req, res, next) => {
  try {
    const {
      reqId,
      addressType,
      state,
      city,
      pincode,
      billGst,
      address1,
      address2,
      address3,
    } = req.body;

    if (!reqId || !address1 || !state || !city || !pincode) {
      throw new Error(
        "reqId, address1, state, city, and pincode are required."
      );
    }

    const address = {
      addressType,
      state,
      city,
      pincode,
      billGst: billGst || "UNREGISTERED",
      address1,
      address2,
      address3,
    };

    const updatedQuote = await NewP2PQuote.findOneAndUpdate(
      { reqId },
      { $set: { billingDetails: address } },
      { new: true }
    );

    if (!updatedQuote) {
      throw new Error(`No document found with reqId: ${reqId}`);
    }

    res.status(200).json({
      message: "Billing address updated successfully",
      status: "Success",
    });
  } catch (error) {
    next(error);
  }
};

exports.updateBillingAddress = async (req, res, next) => {
  const {
    reqId,
    addressType,
    state,
    city,
    pincode,
    billGst,
    address1,
    address2,
    address3,
    isShippinGst,
    shippingGstNo,
    isShippinGstB,
    isShippinGstB1,
    shippingGstNoB,
    shippingGstNoB1,
    pageTracker,
  } = req.body;

  try {
    if (address1.length < 10 && !address2) throw "Address2 is required";

    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) throw "ReqId not found";

    const billingAddress = {
      addressType,
      state,
      city,
      pincode,
      billGst: billGst || "UNREGISTERED",
      address1,
      address2,
      address3,
    };

    const updateData = await NewP2PQuote.updateOne(
      { reqId },
      {
        $set: {
          pageTracker,
          isShippinGst,
          billingDetails: billingAddress,
          "pointDetails.$[].pointA.$[].shipping.gst":
            shippingGstNo || "UNREGISTERED",
        },
      }
    );

    let shippingPointB = await NewP2PQuote
      .findOne({ reqId })
      .select({ pointDetails: 1, _id: 0 });
    if (!shippingPointB) throw "Unable to fetch shipping point B details";

    let valuePointB = shippingPointB.pointDetails[0].pointB;
    let gstDataPointB = valuePointB.map((dataValue, i) => {
      let gst = i === 0 ? shippingGstNoB : shippingGstNoB1;
      return {
        ...dataValue,
        gst: gst || "UNREGISTERED",
      };
    });

    const assignGstValue = await NewP2PQuote.findOneAndUpdate(
      { reqId },
      {
        $set: {
          "pointDetails.0.pointB": gstDataPointB,
          isShippinGstB,
          isShippinGstB1,
        },
      },
      { new: true }
    );

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: assignGstValue });
  } catch (error) {
    next(error);
  }
};

/* exports.post_PricingPODetails = async (req, res, next) => {
  try {
    const {
      reqId,
      pair1LeasedLinePricingDetails,
      pair2LeasedLinePricingDetails,
      poDetails, // Corrected from 'poDeatils' to 'poDetails'
    } = req.body;

    if (!reqId) {
      return res.status(200).json({ message: "Request ID is required" });
    }

    // Fetch the document to check its current status
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      return res.status(404).json({ message: "Quote not found" });
    }

    // Check and update the status if it's 'draft'
    if (quote.status === "DRAFT") {
      await NewP2PQuote.updateOne(
        { reqId },
        { $set: { status: "Awaiting Signature" } }
      );
    }

    // Destructure p2pLinks and managedNoc from poDetails if they exist
    const { p2pLinks, managedNoc } = poDetails || {};

    // Prepare the PO details object conditionally
    const poDetailsObj = {
      ...(p2pLinks && {
        p2pLinks: {
          poReferenceNo: p2pLinks.poReferenceNo,
          poDate: p2pLinks.poDate,
        },
      }),
      ...(managedNoc && {
        managedNoc: {
          poReferenceNo: managedNoc.poReferenceNo,
          poDate: managedNoc.poDate,
        },
      }),
    };

    // Prepare the update object based on the availability of pair details
    const updateObject = {
      $set: {
        poDetails: poDetailsObj,
      },
    };

    // Add or remove pair1LeasedLinePricingDetails
    if (pair1LeasedLinePricingDetails) {
      updateObject.$set[
        "pairDetails.$[pair1].pricingDetails.leasedLinePricingDetails"
      ] = pair1LeasedLinePricingDetails;
    } else {
      updateObject.$unset = {
        "pairDetails.$[pair1].pricingDetails.leasedLinePricingDetails": "",
      };
    }

    // Add or remove pair2LeasedLinePricingDetails
    if (pair2LeasedLinePricingDetails) {
      updateObject.$set[
        "pairDetails.$[pair2].pricingDetails.leasedLinePricingDetails"
      ] = pair2LeasedLinePricingDetails;
    } else {
      updateObject.$unset = {
        ...updateObject.$unset,
        "pairDetails.$[pair2].pricingDetails.leasedLinePricingDetails": "",
      };
    }

    // Prepare arrayFilters for both pairs
    const arrayFilters = [{ "pair1.type": "pair1" }, { "pair2.type": "pair2" }];

    // Update the document with the constructed updateObject
    const updatedQuote = await NewP2PQuote.findOneAndUpdate(
      { reqId },
      updateObject,
      {
        new: true,
        upsert: true,
        arrayFilters,
      }
    );

    res.status(200).json({
      message: "Pricing and PO details updated successfully",
      updatedQuote,
    });
  } catch (error) {
    res.status(200).json({
      message: "Error processing the request",
      error: error.message,
    });
  }
}; */

// exports.post_PricingPODetails = async (req, res, next) => {
//   try {
//     const {
//       refId,
//       pair1LeasedLinePricingDetails,
//       pair2LeasedLinePricingDetails,
//       poDeatils,
//       pointALinkId,
//     } = req.body;


//     //const { refId } = req.body;
//     const quoteref = await NewP2PQuote.findOne({ _id: refId });
//     if (!quoteref) {
//       return res
//       .status(200)
//       .send({ status: "Error", message: "ReferenceId not found" });
//     }

//     const originalId = await NewP2PQuote.findOne({ _id: refId });
//     console.log("originalId",originalId.pairDetails[0].currentDetails.pointALinkId,originalId._id)
//     console.log("pointALinkId",pointALinkId)
//     console.log("refId",refId) 
//     if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId){
//       throw "The customer's Request ID does not match the request."
//     }

//     const { reqId } = quoteref;

//     const quote = await NewP2PQuote.findOne({ reqId });
//     if (!quote) {
//       return res.status(404).json({ message: "Quote not found" });
//     }

//     // Update status if it's 'DRAFT'
//     //console.log("Provider Name"+ quote.pairDetails[0].currentDetails.provider);

//     //let billPattern=(quote.pairDetails[0].currentDetails.provider == "MTNL" || quote.pairDetails[0].currentDetails.provider == "BSNL") ? "Annual in Advance" : "Quarterly in Advance";
//     if (quote.status === "DRAFT") {
//       await NewP2PQuote.updateOne(
//         { reqId },
//         {
//           $set: {
//             status: "Awaiting Signature",
//             // billingPattern: billPattern
//           },
//         }
//       );
//     }

//     let poReferenceNo = `PO-${reqId}`;
//     let poDate = moment().format("DD-MMM-YY").toUpperCase();
//     let p2pIsDefault = true;
//     let nocIsDefault = true;

//     if (poDeatils) {
//       const { p2pLinks, managedNoc } = poDeatils;

//       if (p2pLinks) {
//         poReferenceNo = p2pLinks.poReferenceNo || poReferenceNo;
//         poDate = p2pLinks.poDate
//           ? moment(p2pLinks.poDate).format("DD-MMM-YY").toUpperCase()
//           : poDate;
//         p2pIsDefault = false;
//       }

//       if (managedNoc) {
//         poReferenceNo = managedNoc.poReferenceNo || poReferenceNo;
//         poDate = managedNoc.poDate
//           ? moment(managedNoc.poDate).format("DD-MMM-YY").toUpperCase()
//           : poDate;
//         nocIsDefault = false;
//       }
//     }

//     const poDetailsObj = {
//       p2pLinks: {
//         poReferenceNo,
//         poDate,
//         isDefault: p2pIsDefault,
//       },
//       managedNoc: {
//         poReferenceNo,
//         poDate,
//         isDefault: nocIsDefault,
//       },
//     };

//     const updateObject = {
//       $set: {
//         poDeatils: poDetailsObj,
//       },
//     };

//     if (pair1LeasedLinePricingDetails) {
//       updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
//         pair1LeasedLinePricingDetails.routerConfigurationCharges;

//       updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.otc"] =
//         pair1LeasedLinePricingDetails.oneTimeCharges / 2;
//       updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.otc"] =
//         pair1LeasedLinePricingDetails.oneTimeCharges / 2;

//       /* updateObject.$set[
//         "pairDetails.$[pair1].pricingDetails.pointB.arc"
//       ] = pair1LeasedLinePricingDetails.pointARecurringCharges /2

//       updateObject.$set[
//         "pairDetails.$[pair1].pricingDetails.pointB.arc"
//       ] = pair1LeasedLinePricingDetails.pointBRecurringCharges /2 */
//       updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.arc"] =
//         pair1LeasedLinePricingDetails.pointARecurringCharges;

//       updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.arc"] =
//         pair1LeasedLinePricingDetails.pointBRecurringCharges;

//       updateObject.$set["totalArc"] =
//         pair1LeasedLinePricingDetails.pointARecurringCharges +
//         pair1LeasedLinePricingDetails.pointBRecurringCharges;
//       updateObject.$set["totalOtc"] =
//         pair1LeasedLinePricingDetails.routerConfigurationCharges +
//         pair1LeasedLinePricingDetails.oneTimeCharges;
//     }
//     if (pair2LeasedLinePricingDetails) {
//       updateObject.$set["pairDetails.$[pair2].pricingDetails.Router_otc"] =
//         pair2LeasedLinePricingDetails.routerConfigurationCharges;

//       updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.otc"] =
//         pair1LeasedLinePricingDetails.oneTimeCharges / 2;
//       updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.otc"] =
//         pair1LeasedLinePricingDetails.oneTimeCharges / 2;

//       /*   updateObject.$set[
//           "pairDetails.$[pair2].pricingDetails.pointA.otc"
//         ] = pair2LeasedLinePricingDetails.pointARecurringCharges * 0.5; 

//         updateObject.$set[
//           "pairDetails.$[pair2].pricingDetails.pointB.otc"
//         ] = pair2LeasedLinePricingDetails.pointBRecurringCharges * 0.5; 
//    */
//       updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.arc"] =
//         pair2LeasedLinePricingDetails.pointARecurringCharges;

//       updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.arc"] =
//         pair2LeasedLinePricingDetails.pointBRecurringCharges;
//     }

//     const arrayFilters = [];
//     if (pair1LeasedLinePricingDetails) {
//       arrayFilters.push({ "pair1.type": "pair1" });
//     }
//     if (pair2LeasedLinePricingDetails) {
//       arrayFilters.push({ "pair2.type": "pair2" });
//     }

//     const updatedQuote = await NewP2PQuote.findOneAndUpdate(
//       { reqId },
//       updateObject,
//       {
//         new: true,
//         ...(arrayFilters.length && { arrayFilters }),
//       }
//     );
//     /* 
//     if (
//       !quote.pairDetails[0].currentDetails.pointA.shippingAddress.shipTo1 ||
//       !quote.pairDetails[0].currentDetails.pointB.shippingAddress.shipTo1
//     ) {
//       let billPushAddress = await billingSubmit(reqId, quote.billingAddress, quote.ebsAccountNo, quote.billingAddress.addressType)
//       const pushAddress = await shippingSubmit(reqId, quote.pairDetails[0].currentDetails.pointA.shippingAddress, quote.ebsAccountNo, routerCount = 1);
//       const pushAddressPointB = await shippingSubmitB(reqId, quote.pairDetails[0].currentDetails.pointB.shippingAddress, quote.ebsAccountNo, routerCount);
//     } */

//     res.status(200).json({
//       message: "Pricing and PO details updated successfully",
//       updatedQuote,
//     });
//   } catch (error) {
//     res.status(200).json({
//       message: "Error processing the request",
//       error: error,
//     });
//   }
// };
/* const validGstcheck = async (quote) => {
  const gstcheck = ["UNREGISTERED", "-", "", null, undefined];
  const isInvalidGST = (gst) =>
    !gst || gstcheck.includes(gst.trim?.().toUpperCase?.() || gst);

  if (quote.quoteType === "modifyBandwidth") {
    const { billingAddress, pointA, pointB } =
      quote.pairDetails?.[0]?.currentDetails || {};

    if (isInvalidGST(billingAddress?.gstnNo)) {
      if (!billingAddress?.isBillinGst || !billingAddress?.document_name?.trim()) {
        return {
          status: "Error",
          message: "Please update GST No in Billing Address before proceeding.",
        };
      }
    }

    if (
      isInvalidGST(pointA?.shippingAddress?.gstnNo)
    ) {
      if (!pointA?.shippingAddress?.isShippinGst || !pointA?.shippingAddress?.document_name?.trim()) {
        return {
          status: "Error",
          message: "Please update GST No in Shipping Address before proceeding.",
        };
      }
    }
    if (
      isInvalidGST(pointB?.shippingAddress?.gstnNo)
    ) {
      if (!pointB?.shippingAddress?.isShippinGst || !pointB?.shippingAddress?.document_name?.trim()) {
        return {
          status: "Error",
          message: "Please update GST No in Shipping Address before proceeding.",
        };
      }
    }

    return { status: "Success" };
  }

  if (quote.quoteType === "modifyAddress" || quote.quoteType === "modifyBoth") {
    const { billingAddress } = quote.pairDetails?.[0]?.currentDetails || {};
    const { pointA, pointB } = quote.pairDetails?.[0]?.proposedDetails || {};

    if (isInvalidGST(billingAddress?.gstnNo)) {
      if (!billingAddress?.isBillinGst || !billingAddress?.document_name?.trim()) {
        return {
          status: "Error",
          message: "Please update GST No in Billing Address before proceeding.",
        };
      }
    }

    const isShippingInvalid = (point) => {
      if (!point) return false;
      if (!isInvalidGST(point.gstnNo)) return false;

      const invalidValues = [null, undefined, "", "-", false];
      const isInvalidFlag = invalidValues.includes(point.isShippinGst);
      const isInvalidDoc =
        invalidValues.includes(point.document_name?.trim?.()) ||
        point.document_name?.trim?.() === "";
      if (isInvalidFlag || isInvalidDoc) return true;

      return false;
    };

    if (isShippingInvalid(pointA) || isShippingInvalid(pointB)) {
      return {
        status: "Error",
        message: "Please update GST No in Shipping Address before proceeding.",
      };
    }
    return { status: "Success" };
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


  if (quote.quoteType === "modifyBandwidth") {

    const {
      billingAddress,
      pointA,
      pointB,
    } = quote?.pairDetails?.[0]?.currentDetails || {};

    if (isInvalidGST(billingAddress?.gstnNo)) {

      const fileExists = checkNoGstFile(
        quote?.ebsAccountNo,
        billingAddress?.state
      );

      if (!fileExists) {
        return { status: "Error", message: "No GST document not uploaded for Billing Address", };
      }
    }

    if (isInvalidGST(pointA?.shippingAddress?.gstnNo)) {

      const fileExists = checkNoGstFile(
        quote?.ebsAccountNo,
        pointA?.shippingAddress?.state
      );

      if (!fileExists) {
        return { status: "Error", message: "No GST document not uploaded for Shipping A Address", };
      }
    }

    if (isInvalidGST(pointB?.shippingAddress?.gstnNo)) {

      const fileExists = checkNoGstFile(
        quote?.ebsAccountNo,
        pointB?.shippingAddress?.state
      );

      if (!fileExists) {
        return { status: "Error", message: "No GST document not uploaded for Shipping B Address", };
      }
    }

    return {
      status: "Success",
    };
  }


  if (
    quote.quoteType === "modifyAddress" ||
    quote.quoteType === "modifyBoth"
  ) {

    const { billingAddress } =
      quote?.pairDetails?.[0]?.currentDetails || {};

    const { pointA, pointB } =
      quote?.pairDetails?.[0]?.proposedDetails || {};

    if (isInvalidGST(billingAddress?.gstnNo)) {

      const fileExists = checkNoGstFile(quote?.ebsAccountNo, billingAddress?.state);

      if (!fileExists) {
        return { status: "Error", message: "No GST document not uploaded for Billing Address", };
      }
    }

    const checkShipping = (point, label) => {

      if (!point) return null;

      if (!isInvalidGST(point?.gstnNo)) return null;

      const fileExists = checkNoGstFile(
        quote?.ebsAccountNo,
        point?.state
      );

      if (!fileExists) {
        return { status: "Error", message: `No GST document not uploaded for Shipping ${label} Address`, };
      }

      return null;
    };

    const pointAResult = checkShipping(pointA, "A");

    if (pointAResult) {
      return pointAResult;
    }

    const pointBResult = checkShipping(pointB, "B");

    if (pointBResult) {
      return pointBResult;
    }

    return {
      status: "Success",
    };
  }

  return {
    status: "Success",
  };
};
exports.post_PricingPODetails = async (req, res, next) => {
  const {
    refId,
    pair1LeasedLinePricingDetails,
    pair2LeasedLinePricingDetails,
    poDeatils,
    pointALinkId
  } = req.body;
  try {
    const quoteref = await NewP2PQuote.findOne({ _id: refId });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }

    const originalId = await NewP2PQuote.findOne({ _id: refId });
    console.log("originalId", originalId.pairDetails[0].currentDetails.pointALinkId, originalId._id)
    console.log("pointALinkId", pointALinkId)
    console.log("refId", refId)
    if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId) {
      return res
        .status(200)
        .send({ status: "Error", message: "The customer's Request ID does not match the request" });
    }
    else {
      const existingQuote = await NewP2PQuote.findOne({ _id: refId });
      if (
        existingQuote.status === "DRAFT" ||
        existingQuote.status === "Draft" ||
        existingQuote.status === "Awaiting Signature"
      ) {
        const { reqId } = quoteref;

        if (!reqId) {
          return res.status(200).json({ message: "Request ID is required" });
        }

        const quote = await NewP2PQuote.findOne({ reqId });
        if (!quote) {
          return res.status(404).json({ message: "Quote not found" });
        }

        const gstResult = await validGstcheck(quote);
        if (gstResult.status === "Error") {
          return res.status(200).json(gstResult);
        }
        // Update status if it's 'DRAFT'
        //console.log("Provider Name"+ quote.pairDetails[0].currentDetails.provider);

        //let billPattern=(quote.pairDetails[0].currentDetails.provider == "MTNL" || quote.pairDetails[0].currentDetails.provider == "BSNL") ? "Annual in Advance" : "Quarterly in Advance";
        /* if (quote.status === "DRAFT") {
          await NewP2PQuote.updateOne(
            { reqId },
            {
              $set: {
                status: "Awaiting Signature",
                // billingPattern: billPattern
              },
            }
          );
        } */

        let poReferenceNo = `PO-${reqId}`;
        let p2ppoReferenceNo
        let mangedpoReferenceNo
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
            p2pLinksPoDate = moment(p2pLinks.poDate)
              .format("DD-MMM-YY")
              .toUpperCase();
            p2pLinksISOPoDate = p2pLinks.poDate;
            p2pIsDefault = false;
          }

          if (managedNoc) {
            mangedpoReferenceNo = managedNoc.poReferenceNo || poReferenceNo;
            managedNocPoDate = moment(managedNoc.poDate)
              .format("DD-MMM-YY")
              .toUpperCase();
            managedNocISOPoDate = managedNoc.poDate;
            nocIsDefault = false;
          }
          console.log("p2pIsDefault", nocIsDefault, p2pIsDefault)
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
          managedNoc: {
            poReferenceNo: mangedpoReferenceNo || poReferenceNo,
            poDate: managedNocPoDate || poDate,
            isDefault: nocIsDefault,
            ISOpoDate: managedNocISOPoDate,

            poDocument: existingPoDetails.managedNoc?.poDocument || null,
            poDocumentSize: existingPoDetails.managedNoc?.poDocumentSize || null,
            cafDocument: existingPoDetails.managedNoc?.cafDocument || null,
            cafDocumentSize: existingPoDetails.managedNoc?.cafDocumentSize || null,
          },
        };
        console.log("poDetailsObj", poDetailsObj)
        const updateObject = {
          $set: { poDeatils: poDetailsObj },
        };
        if (quote.ebsAccountNo === "647190") {
          if (pair1LeasedLinePricingDetails) {
            updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
              pair1LeasedLinePricingDetails.routerConfigurationCharges = 0;

            updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.otc"] =
              pair1LeasedLinePricingDetails.oneTimeCharges /* / 2 */ = 0;
            updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.otc"] =
              pair1LeasedLinePricingDetails.oneTimeCharges/*  / 2 */ = 0;

            /* updateObject.$set[
              "pairDetails.$[pair1].pricingDetails.pointB.arc"
            ] = pair1LeasedLinePricingDetails.pointARecurringCharges /2
      
            updateObject.$set[
              "pairDetails.$[pair1].pricingDetails.pointB.arc"
            ] = pair1LeasedLinePricingDetails.pointBRecurringCharges /2 */
            updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.arc"] =
              pair1LeasedLinePricingDetails.pointARecurringCharges = 1;

            updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.arc"] =
              pair1LeasedLinePricingDetails.pointBRecurringCharges = 1;

            updateObject.$set["totalArc"] =
              pair1LeasedLinePricingDetails.pointARecurringCharges +
              pair1LeasedLinePricingDetails.pointBRecurringCharges;
            updateObject.$set["totalOtc"] =
              pair1LeasedLinePricingDetails.routerConfigurationCharges +
              pair1LeasedLinePricingDetails.oneTimeCharges;
            updateObject.$set["totalPrice"] =
              pair1LeasedLinePricingDetails.pointARecurringCharges +
              pair1LeasedLinePricingDetails.pointBRecurringCharges +
              pair1LeasedLinePricingDetails.routerConfigurationCharges +
              pair1LeasedLinePricingDetails.oneTimeCharges;
          }
          if (pair2LeasedLinePricingDetails) {
            updateObject.$set["pairDetails.$[pair2].pricingDetails.Router_otc"] =
              pair2LeasedLinePricingDetails.routerConfigurationCharges = 0;

            updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.otc"] =
              pair1LeasedLinePricingDetails.oneTimeCharges /* / 2 */ = 0;
            updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.otc"] =
              pair1LeasedLinePricingDetails.oneTimeCharges/*  / 2 */ = 0;

            /*   updateObject.$set[
                "pairDetails.$[pair2].pricingDetails.pointA.otc"
              ] = pair2LeasedLinePricingDetails.pointARecurringCharges * 0.5; 
        
              updateObject.$set[
                "pairDetails.$[pair2].pricingDetails.pointB.otc"
              ] = pair2LeasedLinePricingDetails.pointBRecurringCharges * 0.5; 
         */
            updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.arc"] =
              pair2LeasedLinePricingDetails.pointARecurringCharges = 1;

            updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.arc"] =
              pair2LeasedLinePricingDetails.pointBRecurringCharges = 1;
            updateObject.$set["totalPrice"] =
              pair2LeasedLinePricingDetails.pointARecurringCharges +
              pair2LeasedLinePricingDetails.pointBRecurringCharges +
              pair2LeasedLinePricingDetails.routerConfigurationCharges +
              pair2LeasedLinePricingDetails.oneTimeCharges;
          }
        }
        else {
          if (pair1LeasedLinePricingDetails && (pair1LeasedLinePricingDetails.pointARecurringCharges === 0 || pair1LeasedLinePricingDetails.pointBRecurringCharges === 0)) {
            return res.status(200).json({
              status: "Error",
              message: "Product ARC Price value should not be null or 0",
            });
          }
          if (quote.quoteType === "modifyBandwidth") {
            if (pair1LeasedLinePricingDetails) {
              //updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
              updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
                pair1LeasedLinePricingDetails.routerConfigurationCharges;
              updateObject.$set["pairDetails.$[pair1].pricingDetails.modemCharges"] =
                pair1LeasedLinePricingDetails.routerConfigurationCharges;

              //pair1LeasedLinePricingDetails.routerConfigurationCharges;

              updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.otc"] =
                pair1LeasedLinePricingDetails.oneTimeCharges / 2;
              updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.otc"] =
                pair1LeasedLinePricingDetails.oneTimeCharges / 2;

              /* updateObject.$set[
                "pairDetails.$[pair1].pricingDetails.pointB.arc"
              ] = pair1LeasedLinePricingDetails.pointARecurringCharges /2
        
              updateObject.$set[
                "pairDetails.$[pair1].pricingDetails.pointB.arc"
              ] = pair1LeasedLinePricingDetails.pointBRecurringCharges /2 */
              updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.arc"] =
                pair1LeasedLinePricingDetails.pointARecurringCharges;

              updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.arc"] =
                pair1LeasedLinePricingDetails.pointBRecurringCharges;

              updateObject.$set["totalArc"] =
                pair1LeasedLinePricingDetails.pointARecurringCharges +
                pair1LeasedLinePricingDetails.pointBRecurringCharges;
              updateObject.$set["totalOtc"] =
                pair1LeasedLinePricingDetails.routerConfigurationCharges +
                pair1LeasedLinePricingDetails.oneTimeCharges + (existingDoc?.pairDetails[0]?.pricingDetails?.router ?? 0);
              updateObject.$set["totalPrice"] =
                pair1LeasedLinePricingDetails.pointARecurringCharges +
                pair1LeasedLinePricingDetails.pointBRecurringCharges +
                pair1LeasedLinePricingDetails.routerConfigurationCharges +
                pair1LeasedLinePricingDetails.oneTimeCharges;

              updateObject.$set["total_sdsl_Price"] = (pair1LeasedLinePricingDetails.oneTimeCharges) || 0;
              updateObject.$set["total_stl_Price"] =
                pair1LeasedLinePricingDetails.pointARecurringCharges +
                pair1LeasedLinePricingDetails.pointBRecurringCharges +
                pair1LeasedLinePricingDetails.routerConfigurationCharges;
            }
            if (pair2LeasedLinePricingDetails) {
              /* updateObject.$set["pairDetails.$[pair2].pricingDetails.Router_otc"] =
                pair2LeasedLinePricingDetails.routerConfigurationCharges; */
              updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
                pair1LeasedLinePricingDetails.routerConfigurationCharges;
              updateObject.$set["pairDetails.$[pair1].pricingDetails.modemCharges"] =
                pair1LeasedLinePricingDetails.routerConfigurationCharges;



              updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.otc"] =
                pair1LeasedLinePricingDetails.oneTimeCharges / 2;
              updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.otc"] =
                pair1LeasedLinePricingDetails.oneTimeCharges / 2;

              /*   updateObject.$set[
                  "pairDetails.$[pair2].pricingDetails.pointA.otc"
                ] = pair2LeasedLinePricingDetails.pointARecurringCharges * 0.5; 
          
                updateObject.$set[
                  "pairDetails.$[pair2].pricingDetails.pointB.otc"
                ] = pair2LeasedLinePricingDetails.pointBRecurringCharges * 0.5; 
           */
              updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.arc"] =
                pair2LeasedLinePricingDetails.pointARecurringCharges;

              updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.arc"] =
                pair2LeasedLinePricingDetails.pointBRecurringCharges;
              updateObject.$set["totalPrice"] =
                pair2LeasedLinePricingDetails.pointARecurringCharges +
                pair2LeasedLinePricingDetails.pointBRecurringCharges +
                pair2LeasedLinePricingDetails.routerConfigurationCharges +
                pair2LeasedLinePricingDetails.oneTimeCharges;
            }
          }
          if (quote.quoteType === "modifyAddress" || quote.quoteType === "modifyBoth") {
            if (pair1LeasedLinePricingDetails) {
              if (
                quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
                quote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
                /*  updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
               pair1LeasedLinePricingDetails.routerConfigurationCharges; */
                updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges;
                updateObject.$set["pairDetails.$[pair1].pricingDetails.modemCharges"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.otc"] =
                  pair1LeasedLinePricingDetails.oneTimeCharges / 2;
                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.otc"] =
                  pair1LeasedLinePricingDetails.oneTimeCharges / 2;

                /* updateObject.$set[
                  "pairDetails.$[pair1].pricingDetails.pointB.arc"
                ] = pair1LeasedLinePricingDetails.pointARecurringCharges /2
          
                updateObject.$set[
                  "pairDetails.$[pair1].pricingDetails.pointB.arc"
                ] = pair1LeasedLinePricingDetails.pointBRecurringCharges /2 */
                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.arc"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.arc"] =
                  pair1LeasedLinePricingDetails.pointBRecurringCharges;

                updateObject.$set["totalArc"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges;
                updateObject.$set["totalOtc"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges + (existingDoc?.pairDetails[0]?.pricingDetails?.router ?? 0);
                updateObject.$set["totalPrice"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges;

                updateObject.$set["total_sdsl_Price"] = (pair1LeasedLinePricingDetails.oneTimeCharges) || 0;
                updateObject.$set["total_stl_Price"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.totalOTC"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges + (existingDoc?.pairDetails[0]?.pricingDetails?.router ?? 0);
                updateObject.$set["pairDetails.$[pair1].pricingDetails.totalARC"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges;
              } else if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
                /* updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
                pair1LeasedLinePricingDetails.routerConfigurationCharges; */
                updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges;
                updateObject.$set["pairDetails.$[pair1].pricingDetails.modemCharges"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.otc"] =
                  pair1LeasedLinePricingDetails.oneTimeCharges /* / 2 */;
                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.otc"] =
              /* pair1LeasedLinePricingDetails.oneTimeCharges =  */0;

                /* updateObject.$set[
                  "pairDetails.$[pair1].pricingDetails.pointB.arc"
                ] = pair1LeasedLinePricingDetails.pointARecurringCharges /2
          
                updateObject.$set[
                  "pairDetails.$[pair1].pricingDetails.pointB.arc"
                ] = pair1LeasedLinePricingDetails.pointBRecurringCharges /2 */
                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.arc"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.arc"] =
                  pair1LeasedLinePricingDetails.pointBRecurringCharges;

                updateObject.$set["totalArc"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges;
                updateObject.$set["totalOtc"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges + (existingDoc?.pairDetails[0]?.pricingDetails?.router ?? 0)
                updateObject.$set["totalPrice"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges;

                updateObject.$set["total_sdsl_Price"] = (pair1LeasedLinePricingDetails.oneTimeCharges) || 0;
                updateObject.$set["total_stl_Price"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.totalOTC"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges + (existingDoc?.pairDetails[0]?.pricingDetails?.router ?? 0);
                updateObject.$set["pairDetails.$[pair1].pricingDetails.totalARC"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges;
              } else if (quote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
                updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges;
                updateObject.$set["pairDetails.$[pair1].pricingDetails.modemCharges"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.otc"] =
                  pair1LeasedLinePricingDetails.oneTimeCharges /* / 2 */;
                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.otc"] =
             /*  pair1LeasedLinePricingDetails.oneTimeCharges = */0;
                /* updateObject.$set[
                  "pairDetails.$[pair1].pricingDetails.pointB.arc"
                ] = pair1LeasedLinePricingDetails.pointARecurringCharges /2
          
                updateObject.$set[
                  "pairDetails.$[pair1].pricingDetails.pointB.arc"
                ] = pair1LeasedLinePricingDetails.pointBRecurringCharges /2 */
                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.arc"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.arc"] =
                  pair1LeasedLinePricingDetails.pointBRecurringCharges;

                updateObject.$set["totalArc"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges;
                updateObject.$set["totalOtc"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges + (existingDoc?.pairDetails[0]?.pricingDetails?.router ?? 0);
                updateObject.$set["totalPrice"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges;

                updateObject.$set["total_sdsl_Price"] = existingDoc?.pairDetails[0]?.pricingDetails?.router +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges || 0;
                updateObject.$set["total_stl_Price"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges;

                updateObject.$set["pairDetails.$[pair1].pricingDetails.totalOTC"] =
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges + (existingDoc?.pairDetails[0]?.pricingDetails?.router ?? 0);
                updateObject.$set["pairDetails.$[pair1].pricingDetails.totalARC"] =
                  pair1LeasedLinePricingDetails.pointARecurringCharges +
                  pair1LeasedLinePricingDetails.pointBRecurringCharges +
                  pair1LeasedLinePricingDetails.routerConfigurationCharges +
                  pair1LeasedLinePricingDetails.oneTimeCharges;

              }
            }
            if (pair2LeasedLinePricingDetails) {
              updateObject.$set["pairDetails.$[pair2].pricingDetails.Router_otc"] =
                pair2LeasedLinePricingDetails.routerConfigurationCharges;

              updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.otc"] =
                pair1LeasedLinePricingDetails.oneTimeCharges / 2;
              updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.otc"] =
                pair1LeasedLinePricingDetails.oneTimeCharges / 2;

              /*   updateObject.$set[
                  "pairDetails.$[pair2].pricingDetails.pointA.otc"
                ] = pair2LeasedLinePricingDetails.pointARecurringCharges * 0.5; 
          
                updateObject.$set[
                  "pairDetails.$[pair2].pricingDetails.pointB.otc"
                ] = pair2LeasedLinePricingDetails.pointBRecurringCharges * 0.5; 
           */
              updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.arc"] =
                pair2LeasedLinePricingDetails.pointARecurringCharges;

              updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.arc"] =
                pair2LeasedLinePricingDetails.pointBRecurringCharges;
            }
          }
        }

        //   if (pair1LeasedLinePricingDetails) {
        //     updateObject.$set["pairDetails.$[pair1].pricingDetails.Router_otc"] =
        //       pair1LeasedLinePricingDetails.routerConfigurationCharges;

        //     updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.otc"] =
        //       pair1LeasedLinePricingDetails.oneTimeCharges / 2;
        //     updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.otc"] =
        //       pair1LeasedLinePricingDetails.oneTimeCharges / 2;

        //     /* updateObject.$set[
        //       "pairDetails.$[pair1].pricingDetails.pointB.arc"
        //     ] = pair1LeasedLinePricingDetails.pointARecurringCharges /2

        //     updateObject.$set[
        //       "pairDetails.$[pair1].pricingDetails.pointB.arc"
        //     ] = pair1LeasedLinePricingDetails.pointBRecurringCharges /2 */
        //     updateObject.$set["pairDetails.$[pair1].pricingDetails.pointA.arc"] =
        //       pair1LeasedLinePricingDetails.pointARecurringCharges;

        //     updateObject.$set["pairDetails.$[pair1].pricingDetails.pointB.arc"] =
        //       pair1LeasedLinePricingDetails.pointBRecurringCharges;

        //     updateObject.$set["totalArc"] =
        //       pair1LeasedLinePricingDetails.pointARecurringCharges +
        //       pair1LeasedLinePricingDetails.pointBRecurringCharges;
        //     updateObject.$set["totalOtc"] =
        //       pair1LeasedLinePricingDetails.routerConfigurationCharges +
        //       pair1LeasedLinePricingDetails.oneTimeCharges;
        //   }
        //   if (pair2LeasedLinePricingDetails) {
        //     updateObject.$set["pairDetails.$[pair2].pricingDetails.Router_otc"] =
        //       pair2LeasedLinePricingDetails.routerConfigurationCharges;

        //     updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.otc"] =
        //       pair1LeasedLinePricingDetails.oneTimeCharges / 2;
        //     updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.otc"] =
        //       pair1LeasedLinePricingDetails.oneTimeCharges / 2;

        //     /*   updateObject.$set[
        //         "pairDetails.$[pair2].pricingDetails.pointA.otc"
        //       ] = pair2LeasedLinePricingDetails.pointARecurringCharges * 0.5; 

        //       updateObject.$set[
        //         "pairDetails.$[pair2].pricingDetails.pointB.otc"
        //       ] = pair2LeasedLinePricingDetails.pointBRecurringCharges * 0.5; 
        //  */
        //     updateObject.$set["pairDetails.$[pair2].pricingDetails.pointA.arc"] =
        //       pair2LeasedLinePricingDetails.pointARecurringCharges;

        //     updateObject.$set["pairDetails.$[pair2].pricingDetails.pointB.arc"] =
        //       pair2LeasedLinePricingDetails.pointBRecurringCharges;
        //   }

        const arrayFilters = [];
        if (pair1LeasedLinePricingDetails) {
          arrayFilters.push({ "pair1.type": "pair1" });
        }
        if (pair2LeasedLinePricingDetails) {
          arrayFilters.push({ "pair2.type": "pair2" });
        }

        console.log("Update Payload:", JSON.stringify(updateObject, null, 2));

        const updatedQuote = await NewP2PQuote.findOneAndUpdate(
          { reqId },
          updateObject,
          {
            new: true,
            ...(arrayFilters.length && { arrayFilters }),
          }
        );
        console.log("updatedQuote", updatedQuote)
        /* 
        if (
          !quote.pairDetails[0].currentDetails.pointA.shippingAddress.shipTo1 ||
          !quote.pairDetails[0].currentDetails.pointB.shippingAddress.shipTo1
        ) {
          let billPushAddress = await billingSubmit(reqId, quote.billingAddress, quote.ebsAccountNo, quote.billingAddress.addressType)
          const pushAddress = await shippingSubmit(reqId, quote.pairDetails[0].currentDetails.pointA.shippingAddress, quote.ebsAccountNo, routerCount = 1);
          const pushAddressPointB = await shippingSubmitB(reqId, quote.pairDetails[0].currentDetails.pointB.shippingAddress, quote.ebsAccountNo, routerCount);
        } */
        if (quote.quoteType === "modifyAddress" || quote.quoteType === "modifyBoth") {
          if (
            quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
            quote?.pairDetails[0].currentDetails.pointB.isSelected === true
          ) {
            const data = await erpAddress(
              req,
              quote.pairDetails[0].proposedDetails.pointA,
              quote.ebsAccountNo,
              reqId
            );
            const data1 = await erpAddressb(
              req,
              quote.pairDetails[0].proposedDetails.pointB,
              quote.ebsAccountNo,
              reqId
            );
          } else if (
            quote?.pairDetails[0].currentDetails.pointA.isSelected === true
          ) {
            const data = await erpAddress(
              req,
              quote.pairDetails[0].proposedDetails.pointA,
              quote.ebsAccountNo,
              reqId
            );
          } else if (
            quote?.pairDetails[0].currentDetails.pointB.isSelected === true
          ) {
            const data1 = await erpAddressb(
              req,
              quote.pairDetails[0].proposedDetails.pointB,
              quote.ebsAccountNo,
              reqId
            );
          }
        }
        //  biladressFind
        const billAdressData = await billAdressFind(
          req,
          reqId,
          quote.ebsAccountNo,
          quote.pairDetails[0].currentDetails.pointALinkId
        );
        if (quote.status === "DRAFT") {
          await NewP2PQuote.updateOne(
            { reqId },
            {
              $set: {
                status: "Awaiting Signature",
                // billingPattern: billPattern
              },
            }
          );
        }

        res.status(200).json({
          message: "Pricing and PO details updated successfully",
          updatedQuote,
          refId: updatedQuote._id,
        });
      } else {
        return res
          .status(200)
          .send({ status: "Error", message: "Your document has already been signed." });
      }
    }
  } catch (error) {
    console.log("error", error);
    res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later.",
    });
  }
};
///start
exports.p2pLinks_currentDetails_quiryfind1 = async (req, res, next) => {
  const { ebsAccountNo, linkId } = req.body;
  try {
    const oracalDb = await oracledb.getConnection(dbConfig);
    /* let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP' and LINK_ID=${linkId}`; */
    let list = `select uv.*, anu.link_id As Pointblinkid, anu.ship_to_id As pointBship_to_id, anu.ship_to_address As pointBshippingaddress from (
      select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code,contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id  from  APPS.sify_consol_link_inv_V@BI2APPS a
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code = ${ebsAccountNo} and link_id = '${linkId}') uv inner join
      (select distinct link_id, ship_to_id, ship_to_address, corresponding_hub_point_id  from  APPS.sify_consol_link_inv_V@BI2APPS
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code = ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id order by uv.link_id`;

    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        conectionType: item.PRODUCT_TYPE,
        provider: "-",
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        tmcode: "-",
        scenario: "-",
        sacId: "-",
        tapIp: "-",
        bsoCircuitId: "-",
        pointAsiteCode: item.SITE_CODE,
        pointBsiteCode: "-",
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointBaddress: item.POINTBSHIPPINGADDRESS,
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
      };
    });

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: data });
  } catch (error) {
    next(error);
  }
};
exports.p2pLinks_inventory_quiryfind1 = async (req, res, next) => {
  const { limit, page, searchKeyword, ebsAccountNo } = req.body;
  const { fromDate, toDate } = req.body.filters;
  try {
    const searchKeywordFilter = () => {
      if (searchKeyword) {
        return `AND (LINK_ID LIKE '%${searchKeyword}%' OR UPPER(HO_MINOR) LIKE '%${searchKeyword.toUpperCase()}%')`;
      }
      return "";
    };
    const endDateFilter = () => {
      if (fromDate && toDate) {
        let formattedFromDate = new Date(fromDate);
        let formattedToDate = new Date(toDate);

        formattedFromDate.setUTCHours(0, 0, 0, 0);
        formattedToDate.setUTCHours(23, 59, 59, 999);

        function formatDateToDDMMYY(date) {
          const day = ("0" + date.getDate()).slice(-2);
          const month = ("0" + (date.getMonth() + 1)).slice(-2);
          const year = date.getFullYear().toString().slice(-2);

          return `${day}-${month}-${year}`;
        }

        let formattedFromDateString = formatDateToDDMMYY(formattedFromDate);
        let formattedToDateString = formatDateToDDMMYY(formattedToDate);

        console.log(
          `AND (CONTRACT_END_DATE BETWEEN '${formattedFromDateString}' AND '${formattedToDateString}')`
        );
        return `AND CONTRACT_END_DATE BETWEEN TO_DATE('${formattedFromDateString}', 'DD-MM-YY') AND TO_DATE('${formattedToDateString}', 'DD-MM-YY')`;
      }
      return "";
    };
    let offset = (page - 1) * limit;
    const oracalDb = await oracledb.getConnection(dbConfig);
    // let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo}
    // and opg_context = 'Other ISP' and LAST_MILE_TYPE='Leased Line' and HUB_SPOKE_POINT='Point A'

    /* let list = `SELECT link_id, opg_attribute41, opg_attribute42, opg_attribute2,
     opg_attribute3, opg_attribute28, ship_to_address, ship_to_location, 
     (select distinct LINK_ID from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) 
     ANOTHER_ENDLINK_ID, (select Distinct OPG_ATTRIBUTE41 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) LINK_END, (select distinct OPG_ATTRIBUTE42 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) LINK_END_LINK, (select distinct Ship_to_location from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Ship_location, (select distinct Ship_to_address from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Ship_Address, (select distinct opg_attribute28 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Service_provide FROM sify_orm_line_fun_view_mv_tst@bi2apps a WHERE opg_context = 'Other ISP' AND customer_name LIKE '%NSE%' AND account_number = '418083'  */

    /* let list = `select * FROM sify_orm_line_fun_view_mv_tst@bi2apps a WHERE opg_context = 'Other ISP' AND customer_name LIKE '%NSE%' AND account_number = '418083' */

    let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP' 

   
  ${endDateFilter()}
${searchKeywordFilter()}`;
    if (!searchKeyword) {
      list += ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    }
    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const totalCountQuery =
      /*  `select COUNT(*) AS total from (
      select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code,contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id  from  APPS.sify_consol_link_inv_V@BI2APPS a
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code = ${ebsAccountNo}) uv inner join
      (select distinct link_id, ship_to_id, ship_to_address, corresponding_hub_point_id  from  APPS.sify_consol_link_inv_V@BI2APPS
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code = ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id 
          */
      `select COUNT(*) AS total from APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} and opg_context = 'Other ISP' 
     
        ${searchKeywordFilter()}`;

    const totalCountResult = await oracalDb.execute(totalCountQuery);
    const total = totalCountResult.rows[0][0];

    /* const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointAsitecode: item.SITE_CODE,
        pointBpop: item.POINTBSHIPPINGADDRESS,
        serviceProvider: '-',
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
        expiredOn: item.CONTRACT_END_DATE,
      };
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        conectionType: item.PRODUCT_TYPE,
        serviceProvider:  '-'',
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        tmcode: "-",
        scenario: "-",
        sacId: "-",
        tapIp: "-",
        bsoCircuitId: "-",
      };
    });  */

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({
      status: "Success",
      /*  page, limit, total, */ data: listinventory,
    });
  } catch (error) {
    next(error);
  }
};
exports.p2pLinks_inventory_quiryfind2 = async (req, res, next) => {
  const { limit, page, searchKeyword, ebsAccountNo } = req.body;
  const { fromDate, toDate } = req.body.filters;
  try {
    const searchKeywordFilter = () => {
      if (searchKeyword) {
        return `AND (LINK_ID LIKE '%${searchKeyword}%' OR UPPER(HO_MINOR) LIKE '%${searchKeyword.toUpperCase()}%')`;
      }
      return "";
    };
    const endDateFilter = () => {
      if (fromDate && toDate) {
        let formattedFromDate = new Date(fromDate);
        let formattedToDate = new Date(toDate);

        formattedFromDate.setUTCHours(0, 0, 0, 0);
        formattedToDate.setUTCHours(23, 59, 59, 999);

        function formatDateToDDMMYY(date) {
          const day = ("0" + date.getDate()).slice(-2);
          const month = ("0" + (date.getMonth() + 1)).slice(-2);
          const year = date.getFullYear().toString().slice(-2);

          return `${day}-${month}-${year}`;
        }

        let formattedFromDateString = formatDateToDDMMYY(formattedFromDate);
        let formattedToDateString = formatDateToDDMMYY(formattedToDate);

        console.log(
          `AND (CONTRACT_END_DATE BETWEEN '${formattedFromDateString}' AND '${formattedToDateString}')`
        );
        return `AND CONTRACT_END_DATE BETWEEN TO_DATE('${formattedFromDateString}', 'DD-MM-YY') AND TO_DATE('${formattedToDateString}', 'DD-MM-YY')`;
      }
      return "";
    };
    let offset = (page - 1) * limit;
    const oracalDb = await oracledb.getConnection(dbConfig);
    // let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo}
    // and opg_context = 'Other ISP' and LAST_MILE_TYPE='Leased Line' and HUB_SPOKE_POINT='Point A'

    /* let list = `SELECT link_id, opg_attribute41, opg_attribute42, opg_attribute2,
     opg_attribute3, opg_attribute28, ship_to_address, ship_to_location, 
     (select distinct LINK_ID from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) 
     ANOTHER_ENDLINK_ID, (select Distinct OPG_ATTRIBUTE41 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) LINK_END, (select distinct OPG_ATTRIBUTE42 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) LINK_END_LINK, (select distinct Ship_to_location from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Ship_location, (select distinct Ship_to_address from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Ship_Address, (select distinct opg_attribute28 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Service_provide FROM sify_orm_line_fun_view_mv_tst@bi2apps a WHERE opg_context = 'Other ISP' AND customer_name LIKE '%NSE%' AND account_number = '418083'  */

    /* let list = `select * FROM sify_orm_line_fun_view_mv_tst@bi2apps a WHERE opg_context = 'Other ISP' AND customer_name LIKE '%NSE%' AND account_number = '418083' */

    let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and ORG_ID = '425' 
  ${endDateFilter()}
  ${searchKeywordFilter()}`;
    if (!searchKeyword) {
      list += ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    }
    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const totalCountQuery =
      /*  `select COUNT(*) AS total from (
      select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code,contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id  from  APPS.sify_consol_link_inv_V@BI2APPS a
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code = ${ebsAccountNo}) uv inner join
      (select distinct link_id, ship_to_id, ship_to_address, corresponding_hub_point_id  from  APPS.sify_consol_link_inv_V@BI2APPS
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code = ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id 
          */
      `select COUNT(*) AS total from APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} and opg_context = 'Other ISP' 
     
        ${searchKeywordFilter()}`;

    const totalCountResult = await oracalDb.execute(totalCountQuery);
    const total = totalCountResult.rows[0][0];

    /* const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointAsitecode: item.SITE_CODE,
        pointBpop: item.POINTBSHIPPINGADDRESS,
        serviceProvider: '-',
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
        expiredOn: item.CONTRACT_END_DATE,
      };
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        conectionType: item.PRODUCT_TYPE,
        serviceProvider:  '-'',
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        tmcode: "-",
        scenario: "-",
        sacId: "-",
        tapIp: "-",
        bsoCircuitId: "-",
      };
    });  */

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({
      status: "Success",
      /*  page, limit, total, */ data: listinventory,
    });
  } catch (error) {
    next(error);
  }
};
exports.p2pLinks_inventory_quiryfind = async (req, res, next) => {
  const { limit, page, searchKeyword, ebsAccountNo } = req.body;
  const { fromDate, toDate } = req.body.filters;
  try {
    const searchKeywordFilter = () => {
      if (searchKeyword) {
        return `AND (LINK_ID LIKE '%${searchKeyword}%' OR UPPER(HO_MINOR) LIKE '%${searchKeyword.toUpperCase()}%')`;
      }
      return "";
    };
    const endDateFilter = () => {
      if (fromDate && toDate) {
        let formattedFromDate = new Date(fromDate);
        let formattedToDate = new Date(toDate);

        formattedFromDate.setUTCHours(0, 0, 0, 0);
        formattedToDate.setUTCHours(23, 59, 59, 999);

        function formatDateToDDMMYY(date) {
          const day = ("0" + date.getDate()).slice(-2);
          const month = ("0" + (date.getMonth() + 1)).slice(-2);
          const year = date.getFullYear().toString().slice(-2);

          return `${day}-${month}-${year}`;
        }

        let formattedFromDateString = formatDateToDDMMYY(formattedFromDate);
        let formattedToDateString = formatDateToDDMMYY(formattedToDate);

        console.log(
          `AND (CONTRACT_END_DATE BETWEEN '${formattedFromDateString}' AND '${formattedToDateString}')`
        );
        return `AND CONTRACT_END_DATE BETWEEN TO_DATE('${formattedFromDateString}', 'DD-MM-YY') AND TO_DATE('${formattedToDateString}', 'DD-MM-YY')`;
      }
      return "";
    };
    let offset = (page - 1) * limit;
    const oracalDb = await oracledb.getConnection(dbConfig);
    // let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo}
    // and opg_context = 'Other ISP' and LAST_MILE_TYPE='Leased Line' and HUB_SPOKE_POINT='Point A'

    /* let list = `SELECT link_id, opg_attribute41, opg_attribute42, opg_attribute2,
     opg_attribute3, opg_attribute28, ship_to_address, ship_to_location, 
     (select distinct LINK_ID from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) 
     ANOTHER_ENDLINK_ID, (select Distinct OPG_ATTRIBUTE41 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) LINK_END, (select distinct OPG_ATTRIBUTE42 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) LINK_END_LINK, (select distinct Ship_to_location from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Ship_location, (select distinct Ship_to_address from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Ship_Address, (select distinct opg_attribute28 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Service_provide FROM sify_orm_line_fun_view_mv_tst@bi2apps a WHERE opg_context = 'Other ISP' AND customer_name LIKE '%NSE%' AND account_number = '418083'  */

    /* let list = `select * FROM sify_orm_line_fun_view_mv_tst@bi2apps a WHERE opg_context = 'Other ISP' AND customer_name LIKE '%NSE%' AND account_number = '418083' */

    /*  let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP'  */

    let list = `select uv.*, anu.link_id As Pointblink_id, 
    anu.ship_to_id as pointBship_to_id, anu.ship_to_address as pointBship_to_address, anu.ship_address1 as pointBship_address1,
    anu.ship_address2 as pointBship_address2, anu.ship_address3 as pointBship_address3, anu.ship_city as pointBship_city, 
    anu.ship_state as pointBship_state, anu.ship_postal_code as pointBship_postal_code, anu.ship_gstn_no as pointBship_gstn_no,
    anu.site_code as pointBsite_code from (
select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, contract_end_date, ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no, corresponding_hub_point_id, parent_link_id, customer_code, customer_name, product_description, ordered_code, customer_description, sify_billing_location, site_code, currency, arc, line_amount, ir_date,
contract_start_date, po_ref, po_date, billing_cycle, contract_header_status, contract_line_status, bill_location, bill_to_address, bill_address1, bill_address2, bill_address3, bill_address4, bill_city, bill_state, bill_postal_code, bill_gstn_no from APPS.sify_consol_link_inv_V@BI2APPS a
where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code =  ${ebsAccountNo}) uv inner join
(select distinct link_id, site_code,ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no,corresponding_hub_point_id from APPS.sify_consol_link_inv_V@BI2APPS
where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code =  ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id order by uv.link_id         
  ${endDateFilter()}
${searchKeywordFilter()}`;
    if (!searchKeyword) {
      list += ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    }
    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const totalCountQuery =
      /* `select COUNT(*) AS total from APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} and opg_context = 'Other ISP' */
      `select COUNT(*) AS total from (
select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code,contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id  from  APPS.sify_consol_link_inv_V@BI2APPS a
where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code = ${ebsAccountNo}) uv inner join
(select distinct link_id, ship_to_id, ship_to_address, corresponding_hub_point_id  from  APPS.sify_consol_link_inv_V@BI2APPS
where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code = ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id 
     
        ${searchKeywordFilter()}`;

    const totalCountResult = await oracalDb.execute(totalCountQuery);
    const total = totalCountResult.rows[0][0];

    /* const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointAsitecode: item.SITE_CODE,
        pointBpop: item.POINTBSHIPPINGADDRESS,
        serviceProvider: '-',
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
        expiredOn: item.CONTRACT_END_DATE,
      };
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        conectionType: item.PRODUCT_TYPE,
        serviceProvider:  '-'',
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        tmcode: "-",
        scenario: "-",
        sacId: "-",
        tapIp: "-",
        bsoCircuitId: "-",
      };
    });  */

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({
      status: "Success",
      /*  page, limit, total, */ data: listinventory,
    });
  } catch (error) {
    next(error);
  }
};
exports.p2pLinks_currentDetails_quiryfind = async (req, res, next) => {
  const { ebsAccountNo, linkId } = req.body;
  try {
    const oracalDb = await oracledb.getConnection(dbConfig);
    /* let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP' and LINK_ID=${linkId}`; */
    let list = `select uv.*, anu.link_id As Pointblink_id, 
    anu.ship_to_id as pointBship_to_id, anu.ship_to_address as pointBship_to_address, anu.ship_address1 as pointBship_address1,
    anu.ship_address2 as pointBship_address2, anu.ship_address3 as pointBship_address3, anu.ship_city as pointBship_city, 
    anu.ship_state as pointBship_state, anu.ship_postal_code as pointBship_postal_code, anu.ship_gstn_no as pointBship_gstn_no,
    anu.site_code as pointBsite_code from (
select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, contract_end_date, ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no, corresponding_hub_point_id, parent_link_id, customer_code, customer_name, product_description, ordered_code, customer_description, sify_billing_location, site_code, currency, arc, line_amount, ir_date,
contract_start_date, po_ref, po_date, billing_cycle, contract_header_status, contract_line_status, bill_location, bill_to_address, bill_address1, bill_address2, bill_address3, bill_address4, bill_city, bill_state, bill_postal_code, bill_gstn_no from APPS.sify_consol_link_inv_V@BI2APPS a
where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code =  ${ebsAccountNo} and link_id = ${linkId}) uv inner join
(select distinct link_id, site_code,ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no,corresponding_hub_point_id from APPS.sify_consol_link_inv_V@BI2APPS
where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code =  ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id order by uv.link_id`;

    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

    const listinventory = result.rows;

    const data = listinventory.map((item) => {
      return {
        currentDetails: {
          tmcode: "-",
          scenario: "-",
          sacId: "-",
          tapIp: "-",
          bsoCircuitId: "-",
          pointALinkId: item.LINK_ID,
          pointBLinkId: item.POINTBLINK_ID,
          conectionType: item.PRODUCT_TYPE,
          provider: "-",
          linkType: item.LINK_TYPE,
          linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
          lastmiletype: item.LAST_MILE_TYPE,
          //existingArc: item.ARC,
          existingArc: item.LINE_AMOUNT,
          contractStartDate: item.CONTRACT_START_DATE,
          bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
          poRef: item.PO_REF,
          poDate: item.PO_DATE,
          billingAddress: {
            address: item.BILL_TO_ADDRESS,
            address1: item.BILL_ADDRESS1,
            address2: item.BILL_ADDRESS2,
            address3: item.BILL_ADDRESS3,
            address4: item.BILL_ADDRESS4,
            city: item.BILL_CITY,
            state: item.BILL_STATE,
            postalCode: item.BILL_POSTAL_CODE,
            gstnNo: item.BILL_GSTN_NO,
            locationStatus: item.BILL_LOCATION,
            contractStatus: item.CONTRACT_HEADER_STATUS,
          },
          pointA: {
            shippingAddress: {
              pointAaddress: item.SHIP_TO_ADDRESS,
              shipToId: item.SHIP_TO_ID,
              address1: item.SHIP_ADDRESS1,
              address2: item.SHIP_ADDRESS2,
              address3: item.SHIP_ADDRESS3 || "-",
              siteCode: item.SITE_CODE,
              city: item.SHIP_CITY,
              state: item.SHIP_STATE,
              postalCode: item.SHIP_POSTAL_CODE,
              gstnNo: item.SHIP_GSTN_NO,
            },
          },
          pointB: {
            shippingAddress: {
              pointBaddress: item.POINTBSHIP_TO_ADDRESS,
              shipToId: item.POINTBSHIP_TO_ID,
              address1: item.POINTBSHIP_ADDRESS1,
              address2: item.POINTBSHIP_ADDRESS2,
              address3: item.POINTBSHIP_ADDRESS3 || "-",
              city: item.POINTBSHIP_CITY,
              siteCode: item.POINTBSITE_CODE,
              state: item.POINTBSHIP_STATE,
              postalCode: item.POINTBSHIP_POSTAL_CODE,
              gstnNo: item.POINTBSHIP_GSTN_NO,
            },
          },
        },
      };
    });

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: data });
  } catch (error) {
    next(error);
  }
};
exports.p2pLinks_inventoryRoute = async (req, res, next) => {
  const { limit, page, searchKeyword, ebsAccountNo } = req.body;
  const { fromDate, toDate } = req.body.filters;
  try {
    const searchKeywordFilter = () => {
      if (searchKeyword) {
        return `AND (LINK_ID LIKE '%${searchKeyword}%' OR UPPER(HO_MINOR) LIKE '%${searchKeyword.toUpperCase()}%')`;
      }
      return "";
    };

    const endDateFilter = () => {
      if (fromDate && toDate) {
        let formattedFromDate = new Date(fromDate);
        let formattedToDate = new Date(toDate);

        formattedFromDate.setUTCHours(0, 0, 0, 0);
        formattedToDate.setUTCHours(23, 59, 59, 999);

        function formatDateToDDMMYY(date) {
          const day = ("0" + date.getDate()).slice(-2);
          const month = ("0" + (date.getMonth() + 1)).slice(-2);
          const year = date.getFullYear().toString().slice(-2);

          return `${day}-${month}-${year}`;
        }

        let formattedFromDateString = formatDateToDDMMYY(formattedFromDate);
        let formattedToDateString = formatDateToDDMMYY(formattedToDate);

        return `AND CONTRACT_END_DATE BETWEEN TO_DATE('${formattedFromDateString}', 'DD-MM-YY') AND TO_DATE('${formattedToDateString}', 'DD-MM-YY')`;
      }
      return "";
    };

    let offset = (page - 1) * limit;
    const oracalDb = await oracledb.getConnection(dbConfig);

    let list = `
          SELECT uv.*, anu.link_id AS Pointblinkid, anu.ship_to_id AS pointBship_to_id, anu.ship_to_address AS pointBshippingaddress
          FROM (
              SELECT DISTINCT link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code, contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS a
              WHERE product_type = 'OTHER-ISP' AND hub_spoke_point = 'Point A' AND customer_code = ${ebsAccountNo}
              ${endDateFilter()}
              ${searchKeywordFilter()}
          ) uv
          INNER JOIN (
              SELECT DISTINCT link_id, ship_to_id, ship_to_address, corresponding_hub_point_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS
              WHERE product_type = 'OTHER-ISP' AND hub_spoke_point = 'Point B' AND customer_code = ${ebsAccountNo}
          ) anu ON uv.corresponding_hub_point_id = anu.link_id
          ORDER BY uv.link_id
      `;

    if (!searchKeyword) {
      list += ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    }

    console.log("Executing SQL Query:", list);

    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const totalCountQuery = `
          SELECT COUNT(*) AS total
          FROM (
              SELECT DISTINCT link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code, contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS a
              WHERE product_type = 'OTHER-ISP' AND hub_spoke_point = 'Point A' AND customer_code = ${ebsAccountNo}
              ${endDateFilter()}
              ${searchKeywordFilter()}
          ) uv
          INNER JOIN (
              SELECT DISTINCT link_id, ship_to_id, ship_to_address, corresponding_hub_point_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS
              WHERE product_type = 'OTHER-ISP' AND hub_spoke_point = 'Point B' AND customer_code = ${ebsAccountNo}
          ) anu ON uv.corresponding_hub_point_id = anu.link_id
      `;

    console.log("Executing Total Count Query:", totalCountQuery);

    const totalCountResult = await oracalDb.execute(totalCountQuery);
    const total = totalCountResult.rows[0][0];

    /* const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointAsitecode: item.SITE_CODE,
        pointBpop: item.POINTBSHIPPINGADDRESS,
        provider: "-",
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
        expiredOn: item.CONTRACT_END_DATE,
      };
    });
 */
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", page, limit, total, data: listinventory });
  } catch (error) {
    console.error("Error in API:", error);
    next(error);
  }
};
exports.p2pLinks_inventoryRoute1 = async (req, res, next) => {
  const { limit, page, searchKeyword, ebsAccountNo } = req.body;
  const { fromDate, toDate } = req.body.filters;
  try {
    const searchKeywordFilter = () => {
      if (searchKeyword) {
        return `AND (LINK_ID LIKE '%${searchKeyword}%' OR UPPER(HO_MINOR) LIKE '%${searchKeyword.toUpperCase()}%')`;
      }
      return "";
    };
    const endDateFilter = () => {
      if (fromDate && toDate) {
        let formattedFromDate = new Date(fromDate);
        let formattedToDate = new Date(toDate);

        formattedFromDate.setUTCHours(0, 0, 0, 0);
        formattedToDate.setUTCHours(23, 59, 59, 999);

        function formatDateToDDMMYY(date) {
          const day = ("0" + date.getDate()).slice(-2);
          const month = ("0" + (date.getMonth() + 1)).slice(-2);
          const year = date.getFullYear().toString().slice(-2);

          return `${day}-${month}-${year}`;
        }

        let formattedFromDateString = formatDateToDDMMYY(formattedFromDate);
        let formattedToDateString = formatDateToDDMMYY(formattedToDate);

        console.log(
          `AND (CONTRACT_END_DATE BETWEEN '${formattedFromDateString}' AND '${formattedToDateString}')`
        );
        return `AND CONTRACT_END_DATE BETWEEN TO_DATE('${formattedFromDateString}', 'DD-MM-YY') AND TO_DATE('${formattedToDateString}', 'DD-MM-YY')`;
      }
      return "";
    };
    let offset = (page - 1) * limit;
    const oracalDb = await oracledb.getConnection(dbConfig);
    // let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo}
    // and opg_context = 'Other ISP' and LAST_MILE_TYPE='Leased Line' and HUB_SPOKE_POINT='Point A'

    /* let list = `SELECT link_id, opg_attribute41, opg_attribute42, opg_attribute2,
     opg_attribute3, opg_attribute28, ship_to_address, ship_to_location, 
     (select distinct LINK_ID from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) 
     ANOTHER_ENDLINK_ID, (select Distinct OPG_ATTRIBUTE41 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) LINK_END, (select distinct OPG_ATTRIBUTE42 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) LINK_END_LINK, (select distinct Ship_to_location from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Ship_location, (select distinct Ship_to_address from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Ship_Address, (select distinct opg_attribute28 from sify_orm_line_fun_view_mv_tst@bi2apps b where a.link_id = b.OPG_ATTRIBUTE42 and a.account_number = b.account_number) Service_provide FROM sify_orm_line_fun_view_mv_tst@bi2apps a WHERE opg_context = 'Other ISP' AND customer_name LIKE '%NSE%' AND account_number = '418083'  */

    /* let list = `select * FROM sify_orm_line_fun_view_mv_tst@bi2apps a WHERE opg_context = 'Other ISP' AND customer_name LIKE '%NSE%' AND account_number = '418083' */

    let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
  and  PARENT_LINK_ID='2019035165'
   
  ${endDateFilter()}
${searchKeywordFilter()}`;
    if (!searchKeyword) {
      list += ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    }
    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const totalCountQuery =
      /*  `select COUNT(*) AS total from (
      select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code,contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id  from  APPS.sify_consol_link_inv_V@BI2APPS a
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code = ${ebsAccountNo}) uv inner join
      (select distinct link_id, ship_to_id, ship_to_address, corresponding_hub_point_id  from  APPS.sify_consol_link_inv_V@BI2APPS
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code = ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id 
          */
      `select COUNT(*) AS total from APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} and opg_context = 'Other ISP' 
     
        ${searchKeywordFilter()}`;

    const totalCountResult = await oracalDb.execute(totalCountQuery);
    const total = totalCountResult.rows[0][0];

    /* const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointAsitecode: item.SITE_CODE,
        pointBpop: item.POINTBSHIPPINGADDRESS,
        serviceProvider: '-',
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
        expiredOn: item.CONTRACT_END_DATE,
      };
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        conectionType: item.PRODUCT_TYPE,
        serviceProvider:  '-'',
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        tmcode: "-",
        scenario: "-",
        sacId: "-",
        tapIp: "-",
        bsoCircuitId: "-",
      };
    });  */

    logger.info(`${req.path} -- ${req.method} -- Success`);

    const json2csvParser = new Parser();
    const csv = json2csvParser.parse(listinventory);
    res.header("Content-Type", "text/csv");

    res.send(csv)({
      status: "Success",
      /*  page, limit, total, */ data: listinventory,
    });

    /*     // Convert data to CSV
        const json2csvParser = new Parser();
        const csv = json2csvParser.parse(listinventory);
    
        // Set CSV response headers
        res.header('Content-Type', 'text/csv');
        res.attachment('inventory_data.csv');
    
        // Send CSV response
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send(csv); */
  } catch (error) {
    next(error);
  }
};
///end

exports.p2pLinks_inventory = async (req, res, next) => {
  const { limit, page, searchKeyword, ebsAccountNo } = req.body;
  const { fromDate, toDate } = req.body.filters;
  try {
    const searchKeywordFilter = () => {
      if (searchKeyword) {
        return `AND (LINK_ID LIKE '%${searchKeyword}%' OR UPPER(HO_MINOR) LIKE '%${searchKeyword.toUpperCase()}%')`;
      }
      return "";
    };

    const endDateFilter = () => {
      if (fromDate && toDate) {
        let formattedFromDate = new Date(fromDate);
        let formattedToDate = new Date(toDate);

        formattedFromDate.setUTCHours(0, 0, 0, 0);
        formattedToDate.setUTCHours(23, 59, 59, 999);

        function formatDateToDDMMYY(date) {
          const day = ("0" + date.getDate()).slice(-2);
          const month = ("0" + (date.getMonth() + 1)).slice(-2);
          const year = date.getFullYear().toString().slice(-2);

          return `${day}-${month}-${year}`;
        }

        let formattedFromDateString = formatDateToDDMMYY(formattedFromDate);
        let formattedToDateString = formatDateToDDMMYY(formattedToDate);

        return `AND CONTRACT_END_DATE BETWEEN TO_DATE('${formattedFromDateString}', 'DD-MM-YY') AND TO_DATE('${formattedToDateString}', 'DD-MM-YY')`;
      }
      return "";
    };

    let offset = (page - 1) * limit;
    const oracalDb = await oracledb.getConnection(dbConfig);

    let list = `
          SELECT uv.*, anu.link_id AS Pointblinkid, anu.ship_to_id AS pointBship_to_id, anu.ship_to_address AS pointBshippingaddress
          FROM (
              SELECT DISTINCT link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code, contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS a
              WHERE product_type = 'OTHER-ISP' AND ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point A' AND customer_code = ${ebsAccountNo}
              ${endDateFilter()}
              ${searchKeywordFilter()}
          ) uv
          INNER JOIN (
              SELECT DISTINCT link_id, ship_to_id, ship_to_address, corresponding_hub_point_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS
              WHERE product_type = 'OTHER-ISP' AND ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point B' AND customer_code = ${ebsAccountNo}
          ) anu ON uv.corresponding_hub_point_id = anu.link_id
          ORDER BY uv.link_id
      `;
    console.log("listquiry", list)

    if (!searchKeyword) {
      list += ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    }

    console.log("Executing SQL Query:", list);

    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const totalCountQuery = `
          SELECT COUNT(*) AS total
          FROM (
              SELECT DISTINCT link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code, contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS a
              WHERE product_type = 'OTHER-ISP' AND ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point A' AND customer_code = ${ebsAccountNo}
              ${endDateFilter()}
              ${searchKeywordFilter()}
          ) uv
          INNER JOIN (
              SELECT DISTINCT link_id, ship_to_id, ship_to_address, corresponding_hub_point_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS
              WHERE product_type = 'OTHER-ISP' AND ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point B' AND customer_code = ${ebsAccountNo}
          ) anu ON uv.corresponding_hub_point_id = anu.link_id
      `;

    console.log("Executing Total Count Query:", totalCountQuery);

    const totalCountResult = await oracalDb.execute(totalCountQuery);
    const total = totalCountResult.rows[0][0];

    const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointAsitecode: item.SITE_CODE,
        pointBpop: item.POINTBSHIPPINGADDRESS,
        provider: "-",
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
        expiredOn: item.CONTRACT_END_DATE,
      };
    });

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", page, limit, total, data: data });
  } catch (error) {
    console.error("Error in API:", error);
    next(error);
  }
};

exports.p2pLinks_currentDetailsold = async (req, res, next) => {
  const { ebsAccountNo, linkId } = req.body;
  try {
    const oracalDb = await oracledb.getConnection(dbConfig);
    /* let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP' and LINK_ID=${linkId}`; */
    let list = `select uv.*, anu.link_id As Pointblinkid, anu.ship_to_id As pointBship_to_id, anu.ship_to_address As pointBshippingaddress from (
      select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code,contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id  from  APPS.sify_consol_link_inv_V@BI2APPS a
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code = ${ebsAccountNo} and link_id = '${linkId}') uv inner join
      (select distinct link_id, ship_to_id, ship_to_address, corresponding_hub_point_id  from  APPS.sify_consol_link_inv_V@BI2APPS
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code = ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id order by uv.link_id`;

    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        conectionType: item.PRODUCT_TYPE,
        provider: "-",
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        tmcode: "-",
        scenario: "-",
        sacId: "-",
        tapIp: "-",
        bsoCircuitId: "-",
        pointAsiteCode: item.SITE_CODE,
        pointBsiteCode: "-",
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointBaddress: item.POINTBSHIPPINGADDRESS,
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
      };
    });

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: data });
  } catch (error) {
    next(error);
  }
};
// exports.p2pLinks_currentDetailsBulk = async (req, res, next) => {
//   const { ebsAccountNo, linkId } = req.body;
//   console.log("req.body",  req.body);
//   try {
//     const oracalDb = await oracledb.getConnection(dbConfig);
//     let list = `select uv.*, anu.link_id As Pointblink_id, 
//     anu.ship_to_id as pointBship_to_id, anu.ship_to_address as pointBship_to_address, anu.ship_address1 as pointBship_address1,
//     anu.ship_address2 as pointBship_address2, anu.ship_address3 as pointBship_address3, anu.ship_city as pointBship_city, 
//     anu.ship_state as pointBship_state, anu.ship_postal_code as pointBship_postal_code, anu.ship_gstn_no as pointBship_gstn_no,
//     anu.site_code as pointBsite_code from (
// select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, contract_end_date, ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no, corresponding_hub_point_id, parent_link_id, customer_code, customer_name, product_description, ordered_code, customer_description, sify_billing_location, site_code, currency, arc, line_amount, ir_date,
// contract_start_date, po_ref, po_date, billing_cycle, contract_header_status, contract_line_status, bill_location, bill_to_address, bill_address1, bill_address2, bill_address3, bill_address4, bill_city, bill_to_id, bill_state, bill_postal_code, bill_gstn_no,org_id from APPS.sify_consol_link_inv_V@BI2APPS a
// where product_type = 'OTHER-ISP' and ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point A' and customer_code =  ${ebsAccountNo} and link_id = ${linkId}) uv inner join
// (select distinct link_id, site_code,ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no,corresponding_hub_point_id,org_id from APPS.sify_consol_link_inv_V@BI2APPS
// where product_type = 'OTHER-ISP' and ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point B' and customer_code =  ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id and uv.org_id = anu.org_id 
//     where anu.org_id=82 order by uv.link_id`;

//     const result = await oracalDb.execute(list, [], {
//       outFormat: oracledb.OUT_FORMAT_OBJECT,
//     });

//     const listinventory = result.rows;
//     const data = [];
//     for await (const item of listinventory) {
//       data.push({
//         currentDetails: {
//           tmcode: "-",
//           scenario: "-",
//           sacId: "-",
//           tapIp: "-",
//           bsoCircuitId: "-",
//           pointALinkId: item.LINK_ID,
//           pointBLinkId: item.POINTBLINK_ID,
//           conectionType: item.PRODUCT_TYPE,
//           provider: "-",
//           linkType: item.LINK_TYPE,
//           linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
//           lastmiletype: item.LAST_MILE_TYPE,
//           existingArc: item.ARC,

//           contractStartDate: item.CONTRACT_START_DATE,
//           bandwidth: item.BANDWIDTH,
//           poRef: item.PO_REF,
//           poDate: item.PO_DATE,
//           billingAddress: {
//             address: item.BILL_TO_ADDRESS,
//             address1: item.BILL_ADDRESS1,
//             address2: item.BILL_ADDRESS2,
//             address3: item.BILL_ADDRESS3,
//             address4: item.BILL_ADDRESS4,
//             city: item.BILL_CITY,
//             billToId: item.BILL_TO_ID,
//             siteCode: item.BILL_LOCATION,
//             state: item.BILL_STATE,
//             postalCode: item.BILL_POSTAL_CODE,
//             gstnNo: item.BILL_GSTN_NO,
//             locationStatus: item.BILL_LOCATION,
//             contractStatus: item.CONTRACT_HEADER_STATUS,
//           },
//           pointA: {
//             shippingAddress: {
//               pointAaddress: item.SHIP_TO_ADDRESS,
//               shipToId: item.SHIP_TO_ID,
//               address1: item.SHIP_ADDRESS1,
//               address2: item.SHIP_ADDRESS2,
//               address3: item.SHIP_ADDRESS3 || "-",
//               siteCode: item.SITE_CODE,
//               city: item.SHIP_CITY,
//               state: item.SHIP_STATE,
//               postalCode: item.SHIP_POSTAL_CODE,
//               gstnNo: item.SHIP_GSTN_NO,
//             },
//           },
//           pointB: {
//             shippingAddress: {
//               pointBaddress: item.POINTBSHIP_TO_ADDRESS,
//               shipToId: item.POINTBSHIP_TO_ID,
//               address1: item.POINTBSHIP_ADDRESS1,
//               address2: item.POINTBSHIP_ADDRESS2,
//               address3: item.POINTBSHIP_ADDRESS3 || "-",
//               city: item.POINTBSHIP_CITY,
//               siteCode: item.POINTBSITE_CODE,
//               state: item.POINTBSHIP_STATE,
//               postalCode: item.POINTBSHIP_POSTAL_CODE,
//               gstnNo: item.POINTBSHIP_GSTN_NO,
//             },
//           },
//         },
//       });
//     }
//     console.log("data",data);
//     logger.info(`${req.path} -- ${req.method} -- Success`);
//     return { status: "Success", data: data };
//   } catch (error) {
//     if (typeof next === 'function') {
//       next(error);
//     } else {
//       console.error('Error in p2pLinks_currentDetails:', error);
//       throw error; // Re-throw the error to be caught by the calling function
//     }
//   }
// };
exports.p2pLinks_currentDetails = async (req, res, next) => {
  const { ebsAccountNo, linkId } = req.body;
  try {
    const oracalDb = await oracledb.getConnection(dbConfig);
    /* let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP' and LINK_ID=${linkId}`; */
    let list = `select uv.*, anu.link_id As Pointblink_id, 
    anu.ship_to_id as pointBship_to_id, anu.ship_to_address as pointBship_to_address, anu.ship_address1 as pointBship_address1,
    anu.ship_address2 as pointBship_address2, anu.ship_address3 as pointBship_address3, anu.ship_city as pointBship_city, 
    anu.ship_state as pointBship_state, anu.ship_postal_code as pointBship_postal_code, anu.ship_gstn_no as pointBship_gstn_no,
    anu.site_code as pointBsite_code from (
    select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, contract_end_date, ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no, corresponding_hub_point_id, parent_link_id, customer_code, customer_name, product_description, ordered_code, customer_description, sify_billing_location, site_code, 
    currency, arc,
    (select arc from APPS.sify_consol_link_inv_V@BI2APPS a
        WHERE product_type = 'OTHER-ISP'
            AND ORDERED_CODE = 'OTHER-ISP-RC'
            AND hub_spoke_point = 'Point B'
            AND customer_code = ${ebsAccountNo}   
            AND corresponding_hub_point_id = ${linkId})as b_arc, 
    line_amount, ir_date,
    contract_start_date, po_ref, po_date, billing_cycle, contract_header_status, contract_line_status, bill_location, bill_to_address, bill_address1, bill_address2, bill_address3, bill_address4, bill_city, bill_to_id, bill_state, bill_postal_code, bill_gstn_no,org_id from APPS.sify_consol_link_inv_V@BI2APPS a
    where product_type = 'OTHER-ISP' and ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point A' and customer_code =  ${ebsAccountNo} and link_id = ${linkId}) uv inner join
    (select distinct link_id, site_code,ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no,corresponding_hub_point_id,org_id from APPS.sify_consol_link_inv_V@BI2APPS
    where product_type = 'OTHER-ISP' and ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point B' and customer_code =  ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id and uv.org_id = anu.org_id 
        where anu.org_id=82 order by uv.link_id`;

    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

    const listinventory = result.rows;
    const data = [];
    for await (const item of listinventory) {
      /*  let tmcode = "-";
       let scenario = "-";
       let sacId = "-";
       let tapIp = "-";
       let provider = "-";
       const quotes = await   db.collection("quotes").findOne({
         $or: [{ pointALinkId: item.LINK_ID }],
       });
       if (quotes) {
         tmcode = quotes.technicalDetails.tmCode;
         scenario = quotes.technicalDetails.scenario;
         tapIp = quotes.technicalDetails.tapIp;
         provider = quotes.bandwidthDetails.serviceProvider;
       } else {
         const details = await   db.collection("newquotes").findOne({
           $or: [{ linkIdA_1: item.LINK_ID }, { linkIdA_2: item.LINK_ID }],
         });
         console.log(details);
 
         if (details) {
           if (details.linkIdA_1 === item.LINK_ID) {
             const { serviceProvider, scenario, sacId, tapId, tmCode } =
               details.bandwidthDetails[0];
             tmcode = tmCode;
             scenario = scenario;
             sacId = sacId;
             tapIp = tapId;
             provider = serviceProvider;
           } else {
             const { serviceProvider, scenario, sacId, tapId, tmCode } =
               details.bandwidthDetails[1];
             tmcode = tmCode;
             scenario = scenario;
             sacId = sacId;
             tapIp = tapId;
             provider = serviceProvider;
           }
         }
       } */
      data.push({
        currentDetails: {
          tmcode: "-",
          scenario: "-",
          sacId: "-",
          tapIp: "-",
          bsoCircuitId: "-",
          pointALinkId: item.LINK_ID,
          pointBLinkId: item.POINTBLINK_ID,
          conectionType: item.PRODUCT_TYPE,
          provider: "-",
          linkType: item.LINK_TYPE,
          linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
          lastmiletype: item.LAST_MILE_TYPE,
          existingArc: item.ARC,
          existing_BArc: item.B_ARC,
          existingLineAmount: item.LINE_AMOUNT,
          contractStartDate: item.CONTRACT_START_DATE,
          bandwidth: item.BANDWIDTH,
          poRef: item.PO_REF,
          poDate: item.PO_DATE,
          billingAddress: {
            address: item.BILL_TO_ADDRESS,
            address1: item.BILL_ADDRESS1,
            address2: item.BILL_ADDRESS2,
            address3: item.BILL_ADDRESS3,
            address4: item.BILL_ADDRESS4,
            city: item.BILL_CITY,
            billToId: item.BILL_TO_ID,
            siteCode: item.BILL_LOCATION,
            state: item.BILL_STATE,
            postalCode: item.BILL_POSTAL_CODE,
            gstnNo: item.BILL_GSTN_NO || "UNREGISTERED",
            locationStatus: item.BILL_LOCATION,
            contractStatus: item.CONTRACT_HEADER_STATUS,
          },
          pointA: {
            shippingAddress: {
              pointAaddress: item.SHIP_TO_ADDRESS,
              //shipToid: item.SHIP_TO_ID,
              shipToId: item.SHIP_TO_ID,
              address1: item.SHIP_ADDRESS1,
              address2: item.SHIP_ADDRESS2,
              address3: item.SHIP_ADDRESS3 || "-",
              siteCode: item.SITE_CODE,
              city: item.SHIP_CITY,
              state: item.SHIP_STATE,
              postalCode: item.SHIP_POSTAL_CODE,
              gstnNo: item.SHIP_GSTN_NO || "UNREGISTERED",
            },
          },
          pointB: {
            shippingAddress: {
              pointBaddress: item.POINTBSHIP_TO_ADDRESS,
              shipToId: item.POINTBSHIP_TO_ID,
              address1: item.POINTBSHIP_ADDRESS1,
              address2: item.POINTBSHIP_ADDRESS2,
              address3: item.POINTBSHIP_ADDRESS3 || "-",
              city: item.POINTBSHIP_CITY,
              siteCode: item.POINTBSITE_CODE,
              state: item.POINTBSHIP_STATE,
              postalCode: item.POINTBSHIP_POSTAL_CODE,
              gstnNo: item.POINTBSHIP_GSTN_NO || "UNREGISTERED"
            },
          },
        },
      });
    }

    /*  try {
       const response = await axios.post('https://nsedev.sifytechnologies.com/onesify/nse/new_connection/currentDetails', {
         ebsAccountNo,
         linkId
       });
 
       console.log('Current Details Response:', response.data);
     //  currentDetailsPayload.externalApiData = response.data; 
     } catch (apiError) {
       console.error('Error calling currentDetails API:', apiError);
     } */

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: data });
  } catch (error) {
    next(error);
  }
};
exports.p2pLinks_currentDetails_forbulk = async (req, res, next) => {
  try {
    const data = await db
      .collection("bulk_popData_failed")
      .find()
      .toArray();

    for (const item of data) {
      const ebsAccountNo = item.ebsAccountNo;
      const linkId_A = item.pointALinkId;
      const linkId_B = item.pointBLinkId;

      if (item.reason === "Bill GST Invalid") {
        const existdata = await axios.post(
          `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/p2pLinks_currentDetails`,
          {
            ebsAccountNo: ebsAccountNo?.trim(),
            linkId: linkId_A?.trim(),
          }
        );

        if (existdata?.data?.data?.length > 0) {
          await db.collection("bulk_popData_failed").updateOne(
            { _id: item._id },
            {
              $set: {
                billing_address:
                  existdata?.data?.data?.[0]?.currentDetails?.billingAddress,
              },
            }
          );
        }
      }

      else if (item.reason === "Current details undefined") {
        const oracalDb = await oracledb.getConnection(dbConfig);

        const query = `
          select customer_code, customer_name, hub_spoke_point, corresponding_hub_point_id 
          from APPS.sify_consol_link_inv_V@BI2APPS 
          where customer_code='${ebsAccountNo}' 
          and link_id in ('${linkId_A}','${linkId_B}')
        `;

        const result = await oracalDb.execute(query, [], {
          outFormat: oracledb.OUT_FORMAT_OBJECT,
        });

        await oracalDb.close();

        const listinventory = result.rows;

        if (!listinventory || listinventory.length === 0) {
          await db.collection("bulk_popData_failed").updateOne(
            { _id: item._id },
            { $set: { sub_reason: "Customer code or linkId mismatch" } }
          );
          continue;
        }

        let pointALink = null;
        let pointBLink = null;

        listinventory.forEach((row) => {
          if (row.HUB_SPOKE_POINT === "Point B") {
            pointALink = row.CORRESPONDING_HUB_POINT_ID;
          } else if (row.HUB_SPOKE_POINT === "Point A") {
            pointBLink = row.CORRESPONDING_HUB_POINT_ID;
          }
        });

        if (!pointALink || !pointBLink) {
          await db.collection("bulk_popData_failed").updateOne(
            { _id: item._id },
            { $set: { sub_reason: "Link not tagged Point A / Point B" } }
          );
          continue;
        }

        if (pointALink !== linkId_A || pointBLink !== linkId_B) {
          await db.collection("bulk_popData_failed").updateOne(
            { _id: item._id },
            { $set: { sub_reason: "Point A / Point B tag mismatch" } }
          );
          continue;
        }

        await db.collection("bulk_popData_failed").updateOne(
          { _id: item._id },
          { $set: { sub_reason: "Tagging OK" } }
        );
      }
      else {
        console.log("No action needed for this record:", item._id);
      }
    }

    res.status(200).send({
      status: "Success",
      message: "All bulk records processed successfully",
    });

  } catch (error) {
    next(error);
  }
};


const p2pLinks_currentDetailsData1 = async (ebsAccountNo, pointALinkId) => {
  try {
    console.log("ebsAccountNo:", ebsAccountNo, "pointALinkId:", pointALinkId);

    const oracalDb = await oracledb.getConnection(dbConfig);

    let list = `SELECT uv.*, 
    anu.link_id AS Pointblink_id, anu.ship_to_id AS pointBship_to_id, anu.ship_to_address AS pointBship_to_address, 
    anu.ship_address1 AS pointBship_address1, anu.ship_address2 AS pointBship_address2, anu.ship_address3 AS pointBship_address3, 
    anu.ship_city AS pointBship_city, anu.ship_state AS pointBship_state, anu.ship_postal_code AS pointBship_postal_code, 
    anu.ship_gstn_no AS pointBship_gstn_no, anu.site_code AS pointBsite_code 
    FROM (
      SELECT DISTINCT link_id, link_type, product_type, bandwidth, uom, last_mile_type, contract_end_date, 
      ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, 
      ship_postal_code, ship_gstn_no, corresponding_hub_point_id, parent_link_id, customer_code, customer_name, 
      product_description, ordered_code, customer_description, sify_billing_location, site_code, currency, arc, 
      line_amount, ir_date, contract_start_date, po_ref, po_date, billing_cycle, contract_header_status, 
      contract_line_status, bill_location, bill_to_address, bill_address1, bill_address2, bill_address3, 
      bill_address4, bill_city, bill_to_id, bill_state, bill_postal_code, bill_gstn_no, org_id 
      FROM APPS.sify_consol_link_inv_V@BI2APPS 
      WHERE product_type = 'OTHER-ISP' 
      AND ORDERED_CODE='OTHER-ISP-RC' 
      AND hub_spoke_point = 'Point A' 
      AND customer_code = ${ebsAccountNo} 
      AND link_id = ${pointALinkId}
    ) uv 
    INNER JOIN (
      SELECT DISTINCT link_id, site_code, ship_to_id, ship_to_address, ship_address1, ship_address2, 
      ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no, corresponding_hub_point_id, org_id 
      FROM APPS.sify_consol_link_inv_V@BI2APPS 
      WHERE product_type = 'OTHER-ISP' 
      AND ORDERED_CODE='OTHER-ISP-RC' 
      AND hub_spoke_point = 'Point B' 
      AND customer_code = ${ebsAccountNo}
    ) anu 
    ON uv.corresponding_hub_point_id = anu.link_id 
    AND uv.org_id = anu.org_id 
    WHERE anu.org_id = 82 
    ORDER BY uv.link_id`;

    const result = await oracalDb.execute(list, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });

    if (!result.rows.length) {
      return { success: false, message: "No data found" };
    }

    const data = result.rows.map(item => ({
      currentDetails: {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINK_ID,
        conectionType: item.PRODUCT_TYPE,
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        existingArc: item.ARC,
        contractStartDate: item.CONTRACT_START_DATE,
        billingAddress: {
          address: item.BILL_TO_ADDRESS,
          city: item.BILL_CITY,
          state: item.BILL_STATE,
          postalCode: item.BILL_POSTAL_CODE,
        },
      },
    }));

    return { success: true, data };
  } catch (error) {
    console.error("Error fetching data:", error);
    return { success: false, message: "The customer's Request ID does not match the request" };
  }
};
exports.p2pLinks_currentDetailsData = async (req, res, next) => {
  try {
    const { ebsAccountNo, linkId } = req.body;

    console.log("ebsAccountNo:", ebsAccountNo, "linkId:", linkId);

    const oracalDb = await oracledb.getConnection(dbConfig);

    let list = `SELECT uv.*, 
    anu.link_id AS Pointblink_id, anu.ship_to_id AS pointBship_to_id, anu.ship_to_address AS pointBship_to_address, 
    anu.ship_address1 AS pointBship_address1, anu.ship_address2 AS pointBship_address2, anu.ship_address3 AS pointBship_address3, 
    anu.ship_city AS pointBship_city, anu.ship_state AS pointBship_state, anu.ship_postal_code AS pointBship_postal_code, 
    anu.ship_gstn_no AS pointBship_gstn_no, anu.site_code AS pointBsite_code 
    FROM (
      SELECT DISTINCT link_id, link_type, product_type, bandwidth, uom, last_mile_type, contract_end_date, 
      ship_to_id, ship_to_address, ship_address1, ship_address2, ship_address3, ship_city, ship_state, 
      ship_postal_code, ship_gstn_no, corresponding_hub_point_id, parent_link_id, customer_code, customer_name, 
      product_description, ordered_code, customer_description, sify_billing_location, site_code, currency, arc, 
      line_amount, ir_date, contract_start_date, po_ref, po_date, billing_cycle, contract_header_status, 
      contract_line_status, bill_location, bill_to_address, bill_address1, bill_address2, bill_address3, 
      bill_address4, bill_city, bill_to_id, bill_state, bill_postal_code, bill_gstn_no, org_id 
      FROM APPS.sify_consol_link_inv_V@BI2APPS 
      WHERE product_type = 'OTHER-ISP' 
      AND ORDERED_CODE='OTHER-ISP-RC' 
      AND hub_spoke_point = 'Point A' 
      AND customer_code = ${ebsAccountNo} 
      AND link_id = ${linkId}
    ) uv 
    INNER JOIN (
      SELECT DISTINCT link_id, site_code, ship_to_id, ship_to_address, ship_address1, ship_address2, 
      ship_address3, ship_city, ship_state, ship_postal_code, ship_gstn_no, corresponding_hub_point_id, org_id 
      FROM APPS.sify_consol_link_inv_V@BI2APPS 
      WHERE product_type = 'OTHER-ISP' 
      AND ORDERED_CODE='OTHER-ISP-RC' 
      AND hub_spoke_point = 'Point B' 
      AND customer_code = ${ebsAccountNo}
    ) anu 
    ON uv.corresponding_hub_point_id = anu.link_id 
    AND uv.org_id = anu.org_id 
    WHERE anu.org_id = 82 
    ORDER BY uv.link_id`;

    const result = await oracalDb.execute(list, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });

    if (result.rows.length === 0) {
      return res.status(200).json({ status: "Error", message: "The customer's Request ID does not match the request" });
    }

    return res.status(200).json({ status: "Success", /* data: result.rows  */ });

  } catch (error) {
    console.error("Error fetching data:", error);
    return res.status(200).json({ status: "Error", message: "The customer's Request ID does not match the request" });
  }
};

exports.p2pLinks_425orgAddress = async (req, res, next) => {
  const { ebsAccountNo, linkId /* reqId */ } = req.body;
  try {
    const oracalDb = await oracledb.getConnection(dbConfig);
    /* let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP' and LINK_ID=${linkId}`; */
    let list = `select * from apps.sify_consol_link_inv_v@bi2apps where customer_code = ${ebsAccountNo} and parent_link_id = ${linkId}`;
    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });

    const listinventory = result.rows;
    const data = [];
    /*  for await (const item of listinventory) {
    }
    const updateData = await NewP2PQuote.updateOne(
      {
        reqId: reqId,
      },
      {
        $set: {
          "billingAddress.billTo": listinventory.BILL_TO_ID,
          "billingAddress.siteCode": listinventory.BILL_LOCATION,
        },
      }
    ); */
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: listinventory });
  } catch (error) {
    next(error);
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

    if (!listinventory || listinventory.length === 0) {
      logger.warn("listinventory is empty, calling erpAddress function");
      console.log("listinventory is empty, calling erpAddress function");
      const erpData = await erpBillAddress(
        req,
        quote.pairDetails[0].currentDetails.billingAddress,
        ebsAccountNo,
        reqId
      );
      if (quote.quoteType === "modifyBandwidth") {
        const shiperpData = await shippingSubmit(
          req,
          reqId,
          quote.pairDetails[0].currentDetails.pointA.shippingAddress,
          ebsAccountNo
        );
        console.log("shiperpData", shiperpData);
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
            "billingAddress.billAddress82": erpData.billAddress82,
            "billingAddress.billAddress425": erpData.billAddress425,
          },
        }
      );
      //return res.send({ status: "Success", data: erpData });
      return { status: "Success", data: erpData };
    }
    console.log("listinventory", listinventory);
    let shipAddress425 = {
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
    let shipAddress82 = {
      address1:
        quote.pairDetails[0].currentDetails.pointA.shippingAddress.address1,
      address2:
        quote.pairDetails[0].currentDetails.pointA.shippingAddress.address2,
      address3:
        quote.pairDetails[0].currentDetails.pointA.shippingAddress.address3,
      city: quote.pairDetails[0].currentDetails.pointA.shippingAddress.city,
      state: quote.pairDetails[0].currentDetails.pointA.shippingAddress.state,
      pincode:
        quote.pairDetails[0].currentDetails.pointA.shippingAddress.postalCode,
      gst: quote.pairDetails[0].currentDetails.pointA.shippingAddress.gstnNo,
      siteUseId:
        quote.pairDetails[0].currentDetails.pointA.shippingAddress.shipToId,
      siteCode:
        quote.pairDetails[0].currentDetails.pointA.shippingAddress.siteCode,
    };
    let billAddress82 = {
      address1: quote.pairDetails[0].currentDetails.billingAddress.address1,
      address2: quote.pairDetails[0].currentDetails.billingAddress.address2,
      address3: quote.pairDetails[0].currentDetails.billingAddress.address3,
      city: quote.pairDetails[0].currentDetails.billingAddress.city,
      state: quote.pairDetails[0].currentDetails.billingAddress.state,
      pincode: quote.pairDetails[0].currentDetails.billingAddress.postalCode,
      gst: quote.pairDetails[0].currentDetails.billingAddress.gstnNo,
      siteUseId: quote.pairDetails[0].currentDetails.billingAddress.billToId,
      siteCode: quote.pairDetails[0].currentDetails.billingAddress.siteCode,
    };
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
          "billingAddress.billAddress82": billAddress82,
          "pairDetails.$[].currentDetails.pointA.shipAddress425":
            shipAddress425,
          "pairDetails.$[].currentDetails.pointA.shipAddress82": shipAddress82,

          "pairDetails.$[].currentDetails.pointA.shippingAddress.shipTo1":
            listinventory[0]?.SHIP_TO_ID,
          "pairDetails.$[].currentDetails.pointA.shippingAddress.siteCode1":
            listinventory[0]?.SITE_CODE,
        },
      }
    );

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
    throw "Temporary service outage. Please try again later.";
  }
};

exports.get_billingAddress = async (req, res, next) => {
  let { ebsAccountNo, type } = req.body;
  type = type == "stl" ? 82 : 425;
  const headers = {
    username: process.env.TO_GET_ERP_ADDRESS_USERNAME,
    password: process.env.TO_GET_ERP_ADDRESS_PASSWORD,
    apikey: process.env.POSTERP_KEY,
  };
  const getShipToStates = async () => {
    const shipTo = await axios.get(
      `${process.env.GET_STATE}n_customer_no=${ebsAccountNo}&v_site_use_code=BILL_TO&n_org_id=${type}`,
      { headers },
      { httpsAgent }
    );
    console.log(shipTo);
    console.log(shipTo.data);
    if (shipTo.data.STATUS !== "S") {
      throw new Error("Third party API error");
    }
    const stateList = shipTo.data.n_address.map((address) => {
      const { SERVICES, PRIMARY_FLAG, ...state } = address;
      return state;
    });
    return stateList;
  };
  try {
    const stateList = await getShipToStates();
    const list = stateList.map((item) => {
      return item.STATE;
    });
    res.send({
      status: "Success",
      state_list: list,
    });
  } catch (err) {
    next(err);
  }
};
exports.get_BillAddress_list = async (req, res, next) => {
  let { stateName, ebsaccountNo, type } = req.body;
  type = type == "stl" ? 82 : 425;
  try {
    if (!stateName && !ebsaccountNo) {
      throw "Missing credentials";
    }
    const headers = {
      username: process.env.TO_GET_ERP_ADDRESS_USERNAME,
      password: process.env.TO_GET_ERP_ADDRESS_PASSWORD,
      apikey: process.env.POSTERP_KEY,
    };
    let bill_to = await axios.get(
      `${process.env.GET_ADDRESS}n_customer_no=${ebsaccountNo}&v_site_use_code=BILL_TO&n_org_id=${type}&v_state=${stateName}`,
      {
        headers: headers,
      },
      { httpsAgent }
    );
    if (bill_to.data.STATUS == "S") {
      bill_to.data.n_address.forEach((e) => {
        delete e.SERVICES;
        delete e.PRIMARY_FLAG;
      });
    }
    console.log(bill_to);
    bill_to_list = bill_to.data.n_address;
    res.send({
      status: "Success",
      bill_to: bill_to_list,
    });
  } catch (err) {
    next(err);
  }
};
exports.post_BillingAddress = async (req, res, next) => {
  const { reqId, billingAddress } = req.body;

  try {
    if (billingAddress.address1.length < 10 && !billingAddress.address2)
      throw new Error("Address2 is required");

    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) throw new Error("ReqId not found");

    // Construct the billingDetails object
    // const updatedBillingDetails = {
    //   billingDetails,
    //   addressType,
    //   address1: billingAddress.address1,
    //   address2: billingAddress.address2,
    //   address3: billingAddress.address3,
    //   city: billingAddress.city,
    //   state: billingAddress.state,
    //   pinCode: billingAddress.pinCode || "",
    //   latitude: billingAddress.latitude || "",
    //   longitude: billingAddress.longitude || "",
    //   gst: billingAddress.gst || "UNREGISTERED",
    //   shipTo: billingAddress.shipTo || "",
    //   shipTo1: billingAddress.shipTo1 || "",
    //   siteCode: billingAddress.siteCode || "",
    // };

    await NewP2PQuote.updateOne(
      { reqId },
      {
        $set: {
          pageTracker: "billAndShip",
          billingAddress,
        },
      }
    );

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success" });
  } catch (error) {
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
      templateFile = fs.readFileSync(
        `${appRoot}/template/Modify_Po_Docu_single.hbs`,
        "utf-8"
      );
      let termsValue = await Terms.findOne({
        provider: docs.pairDetails[0].proposedDetails.provider,
      });

      let terms = termsValue?.terms || [];
      if (docs.quoteType === "modifyAddress" && docs.pairDetails[0].currentDetails.pointA.isSelected === false && terms.length > 0) {
        terms = terms.slice(0, -1);
      }
      quote = {
        ...docs,
        poDate,
        currentYear,
        poDeatils: docs.poDeatils.p2pLinks,
        isRouteUpdate: docs?.pairDetails[0]?.proposedDetails?.isRouteUpdate,
        termsAndCondition: terms,
        serviceProvider: docs.pairDetails[0].proposedDetails.provider,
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
            : "")
      };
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
    handlebars.registerHelper("incSerial", function () {
      return ++serialNumber;
    });
    Handlebars.registerHelper('displayPairType', function (type) {
      if (type === 'pair1') return 'Pair 1';
      if (type === 'pair2') return 'Pair 2';
      return type;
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
    console.log(error)
    console.error("Error generating pricing document:", error);
    //next("Product ARC Price value should not be null or 0");
    next(error)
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

      templateFile = fs.readFileSync(
        `${appRoot}/template/Modify_CAF_DOC_single.hbs`,
        "utf-8"
      );
      let termsValue = await Terms.findOne({
        provider: docs.pairDetails[0].proposedDetails.provider,
      });

      let terms = termsValue?.terms || [];
      if (docs.quoteType === "modifyAddress" && docs.pairDetails[0].currentDetails.pointA.isSelected === false && terms.length > 0) {
        terms = terms.slice(0, -1);
      }
      quote = {
        ...docs,
        /*  poDeatils: docs.poDeatils.p2pLinks, */
        /* poDate, */
        currentYear,
        termsAndCondition: terms,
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
    Handlebars.registerHelper('displayPairType', function (type) {
      if (type === 'pair1') return 'Pair 1';
      if (type === 'pair2') return 'Pair 2';
      return type;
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

exports.p2pLinks_Address = async (req, res, next) => {
  const { ebsAccountNo, linkId } = req.body;
  try {
    const oracalDb = await oracledb.getConnection(dbConfig);
    /* let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP' and LINK_ID=${linkId}`; */
    let list = `select uv.*, anu.link_id As Pointblinkid, anu.ship_to_id As pointBship_to_id, anu.ship_to_address As pointBshippingaddress from (
      select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code,contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id  from  APPS.sify_consol_link_inv_V@BI2APPS a
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code = ${ebsAccountNo} and link_id = '${linkId}') uv inner join
      (select distinct link_id, ship_to_id, ship_to_address, corresponding_hub_point_id  from  APPS.sify_consol_link_inv_V@BI2APPS
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code = ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id order by uv.link_id`;

    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        conectionType: item.PRODUCT_TYPE,
        provider: "-",
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        tmcode: "-",
        scenario: "-",
        sacId: "-",
        tapIp: "-",
        bsoCircuitId: "-",
        pointAsiteCode: item.SITE_CODE,
        pointBsiteCode: "-",
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointBaddress: item.POINTBSHIPPINGADDRESS,
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
      };
    });

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: data });
  } catch (error) {
    next(error);
  }
};
exports.p2pLinks_AddressPair2 = async (req, res, next) => {
  const { ebsAccountNo, linkId } = req.body;
  try {
    const oracalDb = await oracledb.getConnection(dbConfig);
    /* let list = `select * from   APPS.sify_consol_link_inv_V@BI2APPS where customer_code = ${ebsAccountNo} 
    and opg_context = 'Other ISP' and LINK_ID=${linkId}`; */
    let list = `select uv.*, anu.link_id As Pointblinkid, anu.ship_to_id As pointBship_to_id, anu.ship_to_address As pointBshippingaddress from (
      select distinct link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code,contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id  from  APPS.sify_consol_link_inv_V@BI2APPS a
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point A' and customer_code = ${ebsAccountNo} and link_id = '${linkId}') uv inner join
      (select distinct link_id, ship_to_id, ship_to_address, corresponding_hub_point_id  from  APPS.sify_consol_link_inv_V@BI2APPS
      where product_type = 'OTHER-ISP' and hub_spoke_point = 'Point B' and customer_code = ${ebsAccountNo}) anu on uv.corresponding_hub_point_id = anu.link_id order by uv.link_id`;

    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const data = listinventory.map((item) => {
      return {
        pointALinkId: item.LINK_ID,
        pointBLinkId: item.POINTBLINKID,
        conectionType: item.PRODUCT_TYPE,
        provider: "-",
        linkType: item.LINK_TYPE,
        linkSpeed: `${item.BANDWIDTH} ${item.UOM}`,
        lastmiletype: item.LAST_MILE_TYPE,
        tmcode: "-",
        scenario: "-",
        sacId: "-",
        tapIp: "-",
        bsoCircuitId: "-",
        pointAsiteCode: item.SITE_CODE,
        pointBsiteCode: "-",
        pointAaddress: item.SHIP_TO_ADDRESS,
        pointBaddress: item.POINTBSHIPPINGADDRESS,
        bandwidth: `${item.BANDWIDTH} ${item.UOM}`,
      };
    });

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: data });
  } catch (error) {
    next(error);
  }
};

exports.modify_address = async (req, res, next) => {
  try {
    const {
      companyId,
      companyName,
      ebsAccountNo,
      _id: createdBy,
      quoteType,
      pairDetails,
      pageTracker,
      status,
      isActive,
    } = req.body;

    if (!pairDetails) {
      return res.status(200).json({
        status: "Error",
        message: "pairDetails is required",
      });
    }

    const reqIdDoc = await networkDB
      .collection("reqids")
      .findOne({ id: "req_id" });
    if (!reqIdDoc) throw new Error("req_id document not found");

    const updatedReqIdDoc = await networkDB
      .collection("reqids")
      .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
    const reqId = updatedReqIdDoc.reqId;

    const structuredAddressDetails = {
      pair1: {
        proposedDetails: {
          pointA: pairDetails.pair1.proposedDetails.pointA,
          pointB: pairDetails.pair1.proposedDetails.pointB,
        },
        currentDetails: {
          pointA: pairDetails.pair1.currentDetails.pointA,
          pointB: pairDetails.pair1.currentDetails.pointB,
        },
      },
      pair2: {
        proposedDetails: {
          pointA: pairDetails.pair2.proposedDetails.pointA,
          pointB: pairDetails.pair2.proposedDetails.pointB,
        },
        currentDetails: {
          pointA: pairDetails.pair2.currentDetails.pointA,
          pointB: pairDetails.pair2.currentDetails.pointB,
        },
      },
    };

    const finalStatus = status || "DRAFT";
    const finalIsActive = isActive !== undefined ? isActive : true;
    const finalPageTracker = pageTracker || "modify";

    const newLink = new NewP2PQuote({
      reqId,
      companyId,
      companyName,
      ebsAccountNo,
      pairDetails: structuredAddressDetails,
      quoteType,
      pageTracker: finalPageTracker,
      status: finalStatus,
      isActive: finalIsActive,
      createdBy,
      createdAt: new Date(),
      request_date: new Date(),
    });

    await newLink.save();
    const reqiddetailslogs = await networkDB.collection("reqiddetailslogs").insertOne({
      reqId: reqId,
      customerCode: ebsAccountNo,
      customerName: companyName,
      product: "NSE",
      sub_product: "Shift",
      createdAt: new Date(),
    })

    return res
      .status(200)
      .json({ status: "Success", newLink, refId: newLink._id });
  } catch (error) {
    next(error);
  }
};

exports.postAddressPricingDetails = async (req, res, next) => {
  try {
    const { reqId, pricingDetails } = req.body;
    const existingQuote = await NewP2PQuote.findOne({ reqId });

    const pairs = ["pair1", "pair2"];
    let totalOtc = 0;
    let totalArc = 0;
    const structuredPricingDetails = {};

    let distanceMap = {};
    if (existingQuote) {
      distanceMap = {
        pair1:
          existingQuote.pairDetails.pair1.proposedDetails.pointB
            ?.distenceAtoB || 0,
        pair2:
          existingQuote.pairDetails.pair2.proposedDetails.pointB
            ?.distenceAtoB || 0,
      };
    }

    for (const pair of pairs) {
      const proposedDetails = pricingDetails[pair]?.proposedDetails || {};
      const currentDetails = pricingDetails[pair]?.currentDetails || {};
      const provider = currentDetails?.provider;
      const requiredBandwidth = currentDetails?.linkSpeed || 0;
      const distance = distanceMap[pair] || 0;
      const capexCharge = proposedDetails?.capexCharge || 0;
      const opexCharge = proposedDetails?.opexCharge || 0;

      if (provider && requiredBandwidth && distance) {
        const priceDocs = await db
          .collection("newprice")
          .find({
            provider,
            bandwidth: requiredBandwidth,
            distanceFrom: { $lte: distance },
            distanceTo: { $gte: distance },
          })
          .toArray();

        console.log("Price Docs:", priceDocs);

        const modemChargesDoc = await Modemcharges.findOne();

        const modemCharges = modemChargesDoc?.modemCharges || 4000;
        console.log("Modem Charges:", modemCharges);

        let pairOtc = 0;
        let pairArc = 0;

        priceDocs.forEach((doc) => {
          pairOtc += doc.otc || 0;
          pairArc += doc.arc || 0;
        });

        const totalPairOtc = pairOtc + capexCharge + modemCharges;
        const totalPairArc = pairArc + opexCharge;

        totalOtc += totalPairOtc;
        totalArc += totalPairArc;

        structuredPricingDetails[pair] = {
          //pricingDetails: {
          Router_otc: totalPairOtc,
          Router_arc: totalPairArc,
          modemCharges,
          pointA: {
            otc: pairOtc / 2,
            arc: pairArc / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
          pointB: {
            otc: pairOtc / 2,
            arc: pairArc / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
          currentDetails,
          proposedDetails,
          //},
        };
      } else {
        structuredPricingDetails[pair] = {
          message: "Incomplete pricing details or provider not found.",
        };
      }
    }

    const totalPrice = totalOtc + totalArc;

    let savedLink;

    if (existingQuote) {
      existingQuote.pricingDetails = structuredPricingDetails;
      existingQuote.totalOtc = totalOtc;
      existingQuote.totalArc = totalArc;
      existingQuote.totalPrice = totalPrice;

      savedLink = await existingQuote.save();
    } else {
      const newLink = new NewP2PQuote({
        reqId,
        pricingDetails: structuredPricingDetails,
        totalOtc,
        totalArc,
        totalPrice,
      });

      savedLink = await newLink.save();
    }

    if (!savedLink) throw new Error("Failed to insert or update data");

    console.log(`${req.path} -- ${req.method} -- Success`);
    return res.status(200).json({ status: "Success" });
  } catch (error) {
    console.error("Error in createOrUpdatePricingDetails:", error);
    next(error);
  }
};

/* exports.post_modifyAddress_details = async (req, res, next) => {
  try {
    let {
      companyId,
      companyName,
      ebsAccountNo,
      _id: createdBy,
      quoteType,
      pairDetails,
      pageTracker,
      reqId,
    } = req.body;

    if (!pairDetails) {
      return res.status(200).json({
        status: "Error",
        message: "pairDetails is required",
      });
    }

    const noOfLink = pairDetails.length === 1 ? "single" : "dual";

    pairDetails = pairDetails.map((pair) => {
      if (pair) {
        if (pair.modifyBandwidth === undefined) {
          pair.modifyBandwidth = false;
        }
        if (pair.currentDetails) {
          const { pointA, pointB } = pair.currentDetails;

          // Initialize selected status if not already present
          if (pointA && pointA.isSelected === undefined) {
            pointA.isSelected = false;
          }
          if (pointB && pointB.isSelected === undefined) {
            pointB.isSelected = false;
          }

          if (pointA && pointA.isSelected) {
            // Perform updates specific to pointA if needed
            // e.g., pointA.newField = 'newValue';
          }
          if (pointB && pointB.isSelected) {
            // Perform updates specific to pointB if needed
            // e.g., pointB.newField = 'newValue';
          }
        }
      }
      return pair;
    });
    // Determine quoteType based on modifyBandwidth value
    const finalQuoteType = pairDetails.some((pair) => pair.modifyBandwidth)
      ? "modifyBoth"
      : quoteType || "modifyAddress";

    if (!reqId || reqId === 0) {
      const reqIdDoc = await networkDB
        .collection("reqids")
        .findOne({ id: "req_id" });
      if (!reqIdDoc) throw new Error("req_id document not found");

      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate(
          { id: "req_id" },
          { $inc: { reqId: 1 } },
          { returnDocument: "after" }
        );
      reqId = updatedReqIdDoc.reqId;

      const newQuote = new NewP2PQuote({
        reqId,
        companyId,
        companyName,
        ebsAccountNo,
        pairDetails,
        quoteType: finalQuoteType,
        //quoteType: quoteType || "modifyAddress",
        pageTracker: pageTracker || "addressSelection",
        createdBy,
        noOfLink: noOfLink,
        createdAt: new Date(),
      });

      const savedQuote = await newQuote.save();
      if (!savedQuote) throw new Error("Failed to insert data");

      return res.status(200).json({ status: "Success", savedQuote });
    } else {
      const existingQuote = await NewP2PQuote.findOne({ reqId });
      if (!existingQuote) {
        throw "reqid not found";
      }

      const updatedQuote = await NewP2PQuote.findOneAndUpdate(
        { reqId },
        {
          companyId,
          companyName,
          ebsAccountNo,
          pairDetails,
          quoteType: finalQuoteType,
          //quoteType: quoteType || "modifyAddress",
          pageTracker: pageTracker || "addressSelection",
          updatedAt: new Date(),
        }
      );

      if (!updatedQuote) {
        throw "Failed to update data";
      }

      return res.status(200).json({
        status: "Success",
        updatedQuote,
      });
    }
  } catch (error) {
    next(error);
  }
}; */ // always update pairedetils poinA only means pointb is remove  like that

exports.post_modifyAddress_details = async (req, res, next) => {

  try {
    let {
      companyId,
      companyName,
      ebsAccountNo,
      _id: createdBy,
      quoteType,
      pairDetails,
      pageTracker,
      reqId,
      refId,
    } = req.body;

    if (!pairDetails) {
      return res.status(200).json({
        status: "Error",
        message: "pairDetails is required",
      });
    }

    const noOfLink = pairDetails.length === 1 ? "single" : "dual";

    pairDetails = pairDetails.map((pair) => {
      if (pair) {
        pair.modifyBandwidth =
          pair.modifyBandwidth !== undefined ? pair.modifyBandwidth : false;

        if (pair.currentDetails) {
          const { pointA, pointB, ...restCurrentDetails } = pair.currentDetails;

          if (pointA && pointA.isSelected) {
            pair.currentDetails.pointA = {
              ...pointA,
            };
          }

          if (pointB && pointB.isSelected) {
            pair.currentDetails.pointB = {
              ...pointB,
            };
          }

          pair.currentDetails = {
            ...restCurrentDetails,
            ...pair.currentDetails,
          };
        }
        return pair;
      }
      return pair;
    });
    const actualQuoteType = pairDetails[0]?.modifyBandwidth === true
      ? "modifyBoth"
      : quoteType || "modifyAddress";

    if ((!reqId || reqId === 0) && (!refId || refId === 0)) {
      const reqIdDoc = await networkDB
        .collection("reqids")
        .findOne({ id: "req_id" });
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
        pairDetails,
        quoteType: actualQuoteType || "modifyAddress",
        pageTracker: pageTracker || "addressSelection",
        createdBy,
        noOfLink: noOfLink,
        createdAt: new Date(),
      });

      const savedQuote = await newQuote.save();
      if (!savedQuote) throw new Error("Failed to insert data");
      const reqiddetailslogs = await networkDB.collection("reqiddetailslogs").insertOne({
        reqId: reqId,
        customerCode: ebsAccountNo,
        customerName: companyName,
        product: "NSE",
        sub_product: "Shift",
        createdAt: new Date(),
      })

      return res
        .status(200)
        .json({
          status: "Success",
          savedQuote: { ...savedQuote, refId: savedQuote._id },
          refId: savedQuote._id,
        });
    } else {
      const existingQuote = await NewP2PQuote.findOne({ _id: refId });
      if (!existingQuote) {
        return res
          .status(200)
          .send({ status: "Error", message: "ReferenceId not found" });
      }
      // const { refId } = req.body;
      /* const quoteref = await NewP2PQuote.findOne({ _id: refId });
      if (!quoteref) {
        return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
      } */
      const { reqId } = existingQuote;
      const originalId = await NewP2PQuote.findOne({ _id: refId });
      console.log("originalId", originalId.pairDetails[0].currentDetails.pointALinkId, originalId._id)
      console.log("pointALinkId", originalId.pairDetails[0].currentDetails.pointALinkId)
      console.log("refId", refId)
      if (originalId.pairDetails[0].currentDetails.pointALinkId !== pairDetails[0].currentDetails.pointALinkId && originalId._id !== refId) {
        return res
          .status(200)
          .send({ status: "Error", message: "The customer's Request ID does not match the request" });
      }
      else {
        if (
          existingQuote.status === "DRAFT" ||
          existingQuote.status === "Draft" ||
          existingQuote.status === "Awaiting Signature"
        ) {
          /*  const updatedPairDetails = existingQuote.pairDetails.map(
            (existingPair, index) => {
              const updatedPair = pairDetails[index];
  
              if (updatedPair) {
                if (
                  updatedPair.currentDetails.pointA &&
                  updatedPair.currentDetails.pointA
                ) {
                  existingPair.currentDetails.pointA = {
                    ...existingPair.currentDetails.pointA,
                    ...updatedPair.currentDetails.pointA,
                  };
                } else if (!existingPair.currentDetails.pointA) {
                  existingPair.currentDetails.pointA = {
                    ...updatedPair.currentDetails.pointA,
                  };
                }
  
                if (
                  updatedPair.currentDetails.pointB &&
                  updatedPair.currentDetails.pointB
                ) {
                  existingPair.currentDetails.pointB = {
                    ...existingPair.currentDetails.pointB,
                    ...updatedPair.currentDetails.pointB,
                  };
                } else if (!existingPair.currentDetails.pointB) {
                  existingPair.currentDetails.pointB = {
                    ...updatedPair.currentDetails.pointB,
                  };
                }
              }
  
              return existingPair;
            }
          ); */
          // const updatedQuote = await NewP2PQuote.findOneAndUpdate(
          //   { reqId },
          //   {
          //     companyId,
          //     companyName,
          //     ebsAccountNo,
          //     pairDetails/* : updatedPairDetails */,
          //     quoteType: quoteType || "modifyAddress",
          //     pageTracker: pageTracker || "addressSelection",
          //     updatedAt: new Date(),
          //   }
          // );
          const updatedPairDetails = existingQuote.pairDetails.map((existingPair, index) => {
            const updatedPair = pairDetails[index];

            if (updatedPair) {
              const isPointASelectedNow = updatedPair.currentDetails.pointA?.isSelected === true;
              const isPointBSelectedNow = updatedPair.currentDetails.pointB?.isSelected === true;

              // Merge entire currentDetails including billingAddress and others
              existingPair.currentDetails = {
                ...existingPair.currentDetails,
                ...updatedPair.currentDetails,
                pointA: {
                  ...existingPair.currentDetails.pointA,
                  ...updatedPair.currentDetails.pointA
                },
                pointB: {
                  ...existingPair.currentDetails.pointB,
                  ...updatedPair.currentDetails.pointB
                }
              };

              // Proposed details cleanup
              if (isPointASelectedNow && isPointBSelectedNow) {
                existingPair.proposedDetails = null;
              } else if (isPointASelectedNow && !isPointBSelectedNow) {
                if (existingPair.proposedDetails?.pointB) {
                  delete existingPair.proposedDetails.pointB;
                }
              } else if (isPointBSelectedNow && !isPointASelectedNow) {
                if (existingPair.proposedDetails?.pointA) {
                  delete existingPair.proposedDetails.pointA;
                }
              }
              if (
                existingPair.proposedDetails &&
                !existingPair.proposedDetails.pointA &&
                !existingPair.proposedDetails.pointB
              ) {
                existingPair.proposedDetails = null;
              }
            }
            return existingPair;
          });


          const updatedQuote = await NewP2PQuote.findOneAndUpdate(
            { reqId },
            {
              companyId,
              companyName,
              ebsAccountNo,
              pairDetails: updatedPairDetails,
              quoteType: actualQuoteType || "modifyAddress",
              pageTracker: pageTracker || "addressSelection",
              updatedAt: new Date(),
            }
          );
          if (!updatedQuote) {
            throw "Failed to update data";
          }

          return res.status(200).json({
            status: "Success",
            updatedQuote: { ...updatedQuote, refId: updatedQuote._id },
            refId: updatedQuote._id,
          });
        } else {
          return res
            .status(200)
            .send({ status: "Error", message: "Your document has already been signed." });
        }
      }
    }
  } catch (error) {
    next(error);
  }
};

exports.addressPricing = async (req, res, next) => {

  try {
    const { refId, pair1, pair2, billingPattern, provisionType, pageTracker, pointALinkId } =
      req.body;

    // const { refId } = req.body;
    const quoteref = await NewP2PQuote.findOne({ _id: refId });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const originalId = await NewP2PQuote.findOne({ _id: refId });
    console.log("originalId", originalId.pairDetails[0].currentDetails.pointALinkId, originalId._id)
    console.log("pointALinkId", pointALinkId)
    console.log("refId", refId)
    if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId) {
      return res
        .status(200)
        .send({ status: "Error", message: "The customer's Request ID does not match the request" });
    } else {
      const quote = await NewP2PQuote.findOne({ _id: refId });
      if (
        quote.status === "DRAFT" ||
        quote.status === "Draft" ||
        quote.status === "Awaiting Signature"
      ) {
        const { reqId } = quoteref;
        const newPairDetails = [];

        /* const hasPair1 = !!pair1; // Check if pair1 is provided
        const hasPair2 = !!pair2; // Check if pair2 is provided */

        if (pair1) {
          newPairDetails.push({
            type: "pair1",
            billingPattern,
            provisionType,
            proposedDetails: { ...pair1.proposedDetails },
          });
        }
        if (pair2) {
          newPairDetails.push({
            type: "pair2",
            billingPattern,
            provisionType,
            proposedDetails: { ...pair2.proposedDetails },
          });
        }

        const existingQuote = await NewP2PQuote.findOne({ reqId });
        if (!existingQuote) {
          return res.status(200).json({
            status: "Error",
            message: "reqId not found",
          });
        }

        const { totalOtc, totalArc, postData } = await calculatePricingAddress(
          req,
          newPairDetails,
          reqId,
          quoteref.ebsAccountNo
        );

        // Function to remove null fields from an object
        /* const removeNullFields = (obj) => {
          return Object.fromEntries(Object.entries(obj).filter(([_, value]) => value !== null));
        }; */

        const updatedPairDetails = existingQuote.pairDetails.map((existingPair) => {
          const newPair = postData.find((pair) => pair.type === existingPair.type);

          if (newPair) {
            return {
              ...existingPair,
              billingPattern: newPair.billingPattern || existingPair.billingPattern,
              provisionType: newPair.provisionType || existingPair.provisionType,
              proposedDetails: {
                ...existingPair.proposedDetails,
                ...newPair.proposedDetails,
              },
              pricingDetails: newPair.pricingDetails || {},
            };
          }
          /* else {
          // If the pair is not included in the request, selectively remove specific fields
          if (existingPair.type === "pair1" && !hasPair1) {
            return {
              ...existingPair,
              proposedDetails: removeNullFields({
                ...existingPair.proposedDetails,
                sacId: null, // Ensure these fields are checked
                capexCharge: null,
                opexCharge: null,
                feasibilityId: null,
              }),
            };
          }
  
          if (existingPair.type === "pair2" && !hasPair2) {
            return {
              ...existingPair,
              proposedDetails: removeNullFields({
                ...existingPair.proposedDetails,
                sacId: null,
                capexCharge: null,
                opexCharge: null,
                feasibilityId: null,
              }),
            };
          }  
      } */
          //return existingPair; // Keep the pair as-is if no new data for this pair
          return {
            ...existingPair,
            pricingDetails: {},
          };
        });

        const updatedQuote = await NewP2PQuote.findOneAndUpdate(
          { reqId },
          {
            pairDetails: updatedPairDetails,
            totalOtc,
            totalArc,
            totalPrice: totalArc + totalOtc,
            pageTracker: pageTracker || "addressPricing",
            updatedAt: new Date(),
          },
          { new: true }
        );

        if (!updatedQuote) {
          throw new Error("Failed to update data");
        }

        console.log("existingQuote", existingQuote);

        /* if (
          existingQuote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
          existingQuote?.pairDetails[0].currentDetails.pointB.isSelected === true
        ) {
          const data = await erpAddress(
            req,
            existingQuote.pairDetails[0].proposedDetails.pointA,
            existingQuote.ebsAccountNo,
            reqId
          );
          const data1 = await erpAddressb(
            req,
            existingQuote.pairDetails[0].proposedDetails.pointB,
            existingQuote.ebsAccountNo,
            reqId
          );
        } else if (
          existingQuote?.pairDetails[0].currentDetails.pointA.isSelected === true
        ) {
          const data = await erpAddress(
            req,
            existingQuote.pairDetails[0].proposedDetails.pointA,
            existingQuote.ebsAccountNo,
            reqId
          );
        } else if (
          existingQuote?.pairDetails[0].currentDetails.pointB.isSelected === true
        ) {
          const data1 = await erpAddressb(
            req,
            existingQuote.pairDetails[0].proposedDetails.pointB,
            existingQuote.ebsAccountNo,
            reqId
          );
        }
        //quote = await NewP2PQuote.findOne({reqId:reqId})
        await billAdressFind(
          req,
          reqId,
          existingQuote.ebsAccountNo,
          existingQuote.pairDetails[0].currentDetails.pointALinkId
        ); */

        return res.status(200).json({
          status: "Success",
          data: updatedQuote,
          refId: updatedQuote._id,
        });
      } else {
        return res
          .status(200)
          .send({ status: "Error", message: "Your document has already been signed." });
      }
    }
  } catch (error) {
    //await closeDB();
    next(error);
  }
};

async function calculatePricingAddress(req, pairDetails, reqId, ebsAccountNo) {
  const priceDetails = {};
  const postData = [];
  let totalOtc = 0;
  let totalArc = 0;

  const currentQuote = await NewP2PQuote.findOne({ reqId });
  if (!currentQuote) {
    throw new Error("Quote not found with provided reqId");
  }

  for (const pair of pairDetails) {
    const { proposedDetails, type } = pair;
    const currentPair = currentQuote.pairDetails.find((p) => p.type === type);

    const provider = proposedDetails?.provider;
    //const requiredBandwidth = currentPair?.currentDetails?.bandwidth;
    let requiredBandwidth
    if (currentQuote.quoteType === "modifyBoth") {
      requiredBandwidth = currentPair?.proposedDetails?.requiredBandwidth;
    } else {
      requiredBandwidth = currentPair?.currentDetails?.bandwidth;
    }
    console.log('requiredBandwidth', requiredBandwidth)
    const currentBandwidth = currentPair?.currentDetails?.bandwidth;

    const distance = currentPair?.proposedDetails?.distance;
    const capexCharge = proposedDetails?.capexCharge || 0;
    const opexCharge = proposedDetails?.opexCharge || 0;

    let provisionType
    /* if (requiredBandwidth > currentBandwidth) {
      provisionType = "Shift-Upgrade";
    } else if (requiredBandwidth < currentBandwidth) {
      provisionType = "Shift-Downgrade";
    } else {
      provisionType = "No Change"; // If the bandwidth remains the same
    }  */
    if (currentQuote.quoteType === "modifyBoth") {
      if (requiredBandwidth > currentBandwidth) {
        provisionType = "Shift-Upgrade";
      } else if (requiredBandwidth < currentBandwidth) {
        provisionType = "Shift-Downgrade";
      } else {
        provisionType = "No Change";
      }
    } else {
      provisionType = "Shifting";
    }
    console.log("pricedata", provider, requiredBandwidth, distance)
    if (provider && requiredBandwidth && distance) {
      const priceDocs = await db
        .collection("newprice")
        .find({
          provider,
          bandwidth: requiredBandwidth,
          distanceFrom: { $lte: distance },
          distanceTo: { $gte: distance },
        })
        .toArray();
      console.log("priceDocs", priceDocs)
      const modemChargesDoc = await Modemcharges.findOne();
      /* const modemCharges = modemChargesDoc?.modemCharges || 4000;

      let pairOtc = 0;
      let pairArc = 0;
      let bwmodemotcArc = 0;

      priceDocs.forEach((doc) => {
        pairOtc += doc.otc || 0;
        pairArc += doc.arc || 0;
        bwmodemotcArc += doc.modemCharges || 0;
      }); */
      ///start
      let pairOtc = 0;
      let pairArc = 0;
      let bwmodemotcArc = 0;
      let modemCharges = 0
      let capexCharge = 0
      let opexCharge = 0
      if (ebsAccountNo === "647190") {
        priceDocs.forEach((doc) => {
          pairOtc /*+=  doc.otc ||*/ = 0;
          pairArc /* +=  doc.arc */ = 2;
          /* bwmodemotcArc += */ doc.modemCharges || 0;
        });
        /* modemChargesDoc?. */modemCharges = 0;
         /* proposedDetails?. */capexCharge = 0;
         /* proposedDetails?. */opexCharge = 0;
      }
      else {
        priceDocs.forEach((doc) => {
          pairOtc += doc.otc || 0;
          pairArc += doc.arc || 0;
          bwmodemotcArc += doc.modemCharges || 0;
        });
        modemCharges = modemChargesDoc?.modemCharges || 4000;
        capexCharge = proposedDetails?.capexCharge || 0;
        opexCharge = proposedDetails?.opexCharge || 0;
      }
      ///end
      let billingPattern =
        provider == "MTNL" || provider == "BSNL"
          ? "Annual in Advance"
          : "Quarterly in Advance";

      const totalPairOtc = pairOtc + capexCharge + modemCharges;
      const totalPairArc = pairArc + opexCharge + bwmodemotcArc;

      totalOtc += totalPairOtc;
      totalArc += totalPairArc;
      if (
        currentQuote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        currentQuote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        postData.push({
          ...pair,
          billingPattern,
          provisionType,
          pricingDetails: {
            totalOTC: totalPairOtc,
            totalARC: totalPairArc,
            Router_otc: modemCharges,
            Router_arc: 0,
            modemCharges,
            pointA: {
              otc: pairOtc / 2 + capexCharge / 2,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge: capexCharge / 2,
              opexCharge: opexCharge / 2,
            },
            pointB: {
              otc: pairOtc / 2 + capexCharge / 2,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge: capexCharge / 2,
              opexCharge: opexCharge / 2,
            },
          },
        });
        console.log(postData);

        // priceDetails[type] = {
        //   totalOTC: totalPairOtc,
        //   totalARC: totalPairArc,
        //   Router_otc: modemCharges,
        //   Router_arc: 0,
        //   modemCharges,
        //   pointA: {
        //     otc: pairOtc  / 2  + capexCharge  / 2 ,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: capexCharge  / 2 ,
        //     opexCharge: opexCharge / 2,
        //   },
        //   pointB: {
        //     otc:  pairOtc / 2 + capexCharge / 2 ,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge:  capexCharge / 2 ,
        //     opexCharge: opexCharge / 2,
        //   },
        // };
      } else if (currentQuote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
        postData.push({
          ...pair,
          billingPattern,
          provisionType,
          pricingDetails: {
            totalOTC: totalPairOtc,
            totalARC: totalPairArc,
            Router_otc: modemCharges,
            Router_arc: 0,
            modemCharges,
            pointA: {
              otc: pairOtc /* / 2 */ + capexCharge /* / 2 */,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge: capexCharge /* / 2 */,
              opexCharge: opexCharge / 2,
            },
            pointB: {
              otc: /* pairOtc / 2 + capexCharge / 2 */ 0,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge:/*  capexCharge / 2 */ 0,
              opexCharge: opexCharge / 2,
            },
          },
        });
        console.log(postData);

        // priceDetails[type] = {
        //   totalOTC: totalPairOtc,
        //   totalARC: totalPairArc,
        //   Router_otc: modemCharges,
        //   Router_arc: 0,
        //   modemCharges,
        //   pointA: {
        //     otc: pairOtc /* / 2 */ + capexCharge/*  / 2 */,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: capexCharge /* / 2 */,
        //     opexCharge: opexCharge / 2,
        //   },
        //   pointB: {
        //     otc: /* pairOtc / 2 + capexCharge / 2 */0,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: /* capexCharge / 2 */0,
        //     opexCharge: opexCharge / 2,
        //   },
        // };
      } else if (currentQuote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        postData.push({
          ...pair,
          billingPattern,
          provisionType,
          pricingDetails: {
            totalOTC: totalPairOtc,
            totalARC: totalPairArc,
            Router_otc: modemCharges,
            Router_arc: 0,
            modemCharges,
            pointA: {
              otc: /* pairOtc / 2 + capexCharge / 2 */0,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge:/*  capexCharge / 2 */0,
              opexCharge: opexCharge / 2,
            },
            pointB: {
              otc: pairOtc /* / 2 */ + capexCharge /* / 2 */,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge: capexCharge /* / 2 */,
              opexCharge: opexCharge / 2,
            },
          },
        });
        console.log(postData);

        // priceDetails[type] = {
        //   totalOTC: totalPairOtc,
        //   totalARC: totalPairArc,
        //   Router_otc: modemCharges,
        //   Router_arc: 0,
        //   modemCharges,
        //   pointA: {
        //     otc: /* pairOtc / 2 + capexCharge / 2 */0,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: /* capexCharge / 2 */0,
        //     opexCharge: opexCharge / 2,
        //   },
        //   pointB: {
        //     otc: pairOtc/*  / 2 */ + capexCharge /* / 2 */,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: capexCharge /* / 2 */,
        //     opexCharge: opexCharge / 2,
        //   },
        // };
      }
      /* postData.push({
        ...pair,
        billingPattern,
        provisionType,
        pricingDetails: {
          totalOTC: totalPairOtc,
          totalARC: totalPairArc,
          Router_otc: modemCharges,
          Router_arc: 0,
          modemCharges,
          pointA: {
            otc: pairOtc / 2 + capexCharge / 2,
            arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
          pointB: {
            otc: pairOtc / 2 + capexCharge / 2,
            arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
        },
      });
      console.log(postData);
    
      priceDetails[type] = {
        totalOTC: totalPairOtc,
        totalARC: totalPairArc,
        Router_otc: modemCharges,
        Router_arc: 0,
        modemCharges,
        pointA: {
          otc: pairOtc / 2 + capexCharge / 2,
          arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
          capexCharge: capexCharge / 2,
          opexCharge: opexCharge / 2,
        },
        pointB: {
          otc: pairOtc / 2 + capexCharge / 2,
          arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
          capexCharge: capexCharge / 2,
          opexCharge: opexCharge / 2,
        },
      }; */
    }
  }
  return { totalOtc, totalArc, postData };
}
exports.postModifyAddress = async (req, res) => {
  const { refId, pageTracker, pair1, pair2, pointALinkId } = req.body;

  try {
    //const { refId } = req.body;
    const quoteref = await NewP2PQuote.findOne({ _id: refId });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { reqId } = quoteref;
    const originalId = await NewP2PQuote.findOne({ _id: refId });
    console.log("originalId", originalId.pairDetails[0].currentDetails.pointALinkId, originalId._id)
    console.log("pointALinkId", pointALinkId)
    console.log("refId", refId)
    if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId) {
      return res
        .status(200)
        .send({ status: "Error", message: "The customer's Request ID does not match the request" });
    } else {
      const existingQuote = await NewP2PQuote.findOne({ _id: refId });
      if (
        existingQuote.status === "DRAFT" ||
        existingQuote.status === "Draft" ||
        existingQuote.status === "Awaiting Signature"
      ) {
        let request = await NewP2PQuote.findOne({ reqId });

        if (request) {
          let pair1Found = false;
          let pair2Found = false;

          // Update existing pair details
          /*  request.pairDetails = request.pairDetails.map((detail) => {
            if (detail.type === "pair1") {
              if (pair1) {
                pair1Found = true;
                return {
                  ...detail,
                  proposedDetails: {
                    ...detail.proposedDetails, 
                    ...pair1?.proposedDetails, 
                    pointA: {
                      ...detail.proposedDetails?.pointA, 
                      ...pair1?.proposedDetails?.pointA,
                    },
                    pointB: {
                      ...detail.proposedDetails?.pointB, 
                      ...pair1?.proposedDetails?.pointB, 
                    },
                  },
                };
              }
              return detail; // No change if pair1 not provided
            } else if (detail.type === "pair2") {
              if (pair2) {
                pair2Found = true;
                return {
                  ...detail,
                  proposedDetails: {
                    ...detail.proposedDetails, 
                    ...pair2?.proposedDetails, 
                    pointA: {
                      ...detail.proposedDetails?.pointA, 
                      ...pair2?.proposedDetails?.pointA,
                    },
                    pointB: {
                      ...detail.proposedDetails?.pointB,
                      ...pair2?.proposedDetails?.pointB, 
                    },
                  },
                };
              }
              return detail; // No change if pair2 not provided
            }
            return detail; // No change for unrelated pairs
          });  */
          request.pairDetails = request.pairDetails.map((detail) => {
            if (detail.type === "pair1") {
              if (pair1) {
                pair1Found = true;

                const updatedDetails = {
                  ...detail.proposedDetails,
                  ...pair1?.proposedDetails,
                };

                if (pair1?.proposedDetails?.pointA) {
                  updatedDetails.pointA = {
                    ...detail.proposedDetails?.pointA,
                    ...pair1.proposedDetails.pointA,
                  };
                }

                if (pair1?.proposedDetails?.pointB) {
                  updatedDetails.pointB = {
                    ...detail.proposedDetails?.pointB,
                    ...pair1.proposedDetails.pointB,
                    gstnNo:
                      detail?.currentDetails?.pointB?.shippingAddress?.gstnNo ??
                      updatedDetails.pointB?.gstnNo,
                  };
                }

                return {
                  ...detail,
                  proposedDetails: updatedDetails,
                };
              }
              return detail;
            } else if (detail.type === "pair2") {
              if (pair2) {
                pair2Found = true;

                const updatedDetails = {
                  ...detail.proposedDetails,
                  ...pair2?.proposedDetails,
                };

                if (pair2?.proposedDetails?.pointA) {
                  updatedDetails.pointA = {
                    ...detail.proposedDetails?.pointA,
                    ...pair2.proposedDetails.pointA,
                  };
                }

                if (pair2?.proposedDetails?.pointB) {
                  updatedDetails.pointB = {
                    ...detail.proposedDetails?.pointB,
                    ...pair2.proposedDetails.pointB,
                    gstnNo:
                      detail?.currentDetails?.pointB?.shippingAddress?.gstnNo ??
                      updatedDetails.pointB?.gstnNo,
                  };
                }

                return {
                  ...detail,
                  proposedDetails: updatedDetails,
                };
              }
              return detail;
            }
            return detail;
          });

          if (pair1 && !pair1Found) {
            request.pairDetails.push({
              type: "pair1",
              proposedDetails: {
                ...pair1?.proposedDetails,
              },
            });
          }

          if (pair2 && !pair2Found) {
            request.pairDetails.push({
              type: "pair2",
              proposedDetails: {
                ...pair2?.proposedDetails,
              },
            });
          }

          request.pageTracker = pageTracker || "modifyAddress";
          await request.save();
          res
            .status(200)
            .json({
              status: "Success",
              message: "Request updated successfully",
              data: request,
              refId: request._id,
            });
        } else {
          request = new NewP2PQuote({
            reqId,
            //pageTracker: pageTracker || "modifyAddress",
            pairDetails: [
              pair1 ? { type: "pair1", ...pair1 } : null,
              pair2 ? { type: "pair2", ...pair2 } : null,
            ].filter(Boolean),
          });

          await request.save();
          res
            .status(201)
            .json({
              status: "Success",
              message: "Request created successfully",
              data: request,
              refId: request._id,
            });
        }
      } else {
        return res
          .status(200)
          .send({ status: "Error", message: "Your document has already been signed." });
      }

    }

  } catch (error) {
    console.error("Error processing request:", error);
    res.status(200).json({
      message: "Error processing request",
      error: error.message || error,
    });
  }
};

exports.modifyShare_and_sign = async (req, res, next) => {
  console.log("first");
  try {
    const reqId = req.params.reqId;
    const name = req.params.name;
    const mail = req.params.mail;
    //const { refId } = req.body;
    const quoteref = await NewP2PQuote.findOne({ reqId });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { _id: refId } = quoteref;

    const docuSignPayload = {
      name: name,
      email: mail,
      filePath: `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/get_sign_doc/po-so-${refId}`,
      service: "NSE-MIGRATE",
    };
    console.log("fdefdefasdfdfsdv");

    const docuSignApi = await axios.post(
      `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/get-jwt-token/PtoPModify-SO-${reqId}`,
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

// exports.modifyShare_and_sign = async (req, res, next) => {
//   // let oracalDb;
//   // const dbConfig = {
//   //   user: process.env.ORACAL_USERNAME,
//   //   password: process.env.ORACAL_PASSWORD,
//   //   connectString: process.env.ORACAL_CONNECTIONSTRING,
//   // };
//   console.log("first");
//   try {
//     const reqId = req.params.reqId;
//     const name = req.params.name;
//     const mail = req.params.mail;
//     // oracalDb = await oracledb.getConnection(dbConfig);
//     // const quote = await NewP2PQuote.findOne({ reqId: reqId })
//     // let linkIdList = [
//     //   `'${quote.pairDetails[0]?.currentDetails.pointALinkId}'`,
//     //   `'${quote.pairDetails[0]?.currentDetails.pointBLinkId}'`
//     // ]
//     // console.log(`SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdList}) AND CONTRACT_STATUS='ACTIVE'`)
//     // const dataCount = `SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdList}) AND CONTRACT_STATUS='ACTIVE'`;
//     // const hasData = await oracalDb.execute(dataCount, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
//     // const data = hasData.rows[0];

//     // if (data.DATACOUNT > 1) {

//       const docuSignPayload = {
//         name: name,
//         email: mail,
//         filePath: `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/get_sign_doc/po-so-${reqId}`,
//         service: "NSE-MIGRATE",
//       };
//       console.log("fdefdefasdfdfsdv");

//       const docuSignApi = await axios.post(
//         `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/get-jwt-token/PtoPModify-SO-${reqId}`,
//         docuSignPayload,
//         { httpsAgent }
//       );

//       console.log(docuSignApi);
//       const docuSignUrl = docuSignApi.data.data;

//       res.redirect(docuSignUrl);
// //     } else {
// //       const currentYear = moment().format("YYYY");
// //       const htmlContent = `
// //     <!DOCTYPE html>
// // <html>
// // <head>
// // <meta charset="utf-8">
// // <meta name="viewport" content="width=device-width, initial-scale=1">
// // <link rel="stylesheet" href="https://maxcdn.bootstrapcdn.com/bootstrap/3.4.1/css/bootstrap.min.css">
// // <link href='https://fonts.googleapis.com/css?family=Roboto' rel='stylesheet'>
// // <!-- <link href="http://fonts.cdnfonts.com/css/myriad-pro" rel="stylesheet"> -->
// // <script src="https://ajax.googleapis.com/ajax/libs/jquery/3.4.1/jquery.min.js"></script>
// // <script src="https://maxcdn.bootstrapcdn.com/bootstrap/3.4.1/js/bootstrap.min.js"></script>
// // <title>One Sify Docusign</title>
// // <style>
// // body {
// //   font-family: 'Roboto';
// // }
// // img {
// //   /* margin-left:50px; */
// //   margin-top: 20px;
// //   margin-bottom: 20px;
// // }
// // h1 {
// //   color: #0A2134;
// //   text-align: center;
// //   font-size: 22px;
// //   margin-bottom: 35px;
// // }
// // hr {
// //   margin-left: 0px;
// //   margin-top: 15px;
// //   border-color: #8c9297;
// //   margin-bottom: 10px;
// //   margin-right: 25px;
// //   width: 100%;
// // }
// // .mail-footer img {
// //   margin-left: 0px;
// //   margin-bottom: 0px;
// //   margin-top: -5px;
// //   margin-right: 1px;
// // }
// // .mail-footer p {
// //   font-size: 12px;
// //   color: #6A737C;
// //   margin-right: 50px;
// // }
// // .mail-footer h6 {
// //   color: #0A2134;
// //   font-size: 12px;
// //   font-weight: 200;
// //   margin: 10px 0px;
// // }
// // table {
// //   width: 100%;
// //   margin-top: 20px;
// // }
// // .sify-logo {
// //   text-align: center;
// // }
// // a {
// //   font-size: 12px;
// // }
// // .loa {
// //   color: #707070;
// //   font-size: 14px;
// //   font-weight: 400;
// // }
// // .topSpacing {
// //   margin-top: 15px;
// // }
// // .row {
// //   margin-top: 10px;
// // }
// // .btn {
// //   min-width: 100px;
// //   margin-left: 30px;
// //   margin-bottom: 50px;
// // }
// // .btnn {
// //   background-color: #0E3346;
// //   color: #FFFFFF;
// // }
// // .page-footer {
// //   margin-top: 50px;
// // }
// // th {
// //   padding: 5px;
// //   font-weight: 100;
// //   width: 25%;
// // }
// // .contact-info {
// //   text-align: center;
// //   margin-top: 25px;
// //   font-size: 12px;
// // }
// // p {
// //   color: #474747;
// //   line-height: 1.4;
// //   margin-left: 0px;
// //   font-size: 15px;
// //   margin-right: 50px;
// // }
// // .request {
// //   margin-bottom: 3px;
// // }
// // .container{
// // margin-top:30px;
// // margin-bottom:30px;
// // width:50%;
// // padding:40px;
// // background:#f0f0f0;
// // }
// // .card {
// // background:white;
// //   border-color: #fff;
// // }
// // .headtext{
// // font-size:25px;
// // font-weight:bold;
// // text-align:center;
// // margin-top:20px;
// // }
// // .btext{
// // font-size:24px;
// // font-weight:bold;
// // margin-bottom:20px;
// // }
// // .btext1{
// // font-size:16px;
// // font-weight:normal;
// // margin-bottom:5px;
// // padding:10px;
// // }
// // button{
// // background: #0b617a;
// // height: 50px;
// // color: white;
// // width: 250px;
// // text-align: center;
// // margin-top: 30px;
// // margin-bottom: 20px;
// // border: none;
// // border-radius: 5px;
// // font-weight: normal;
// // }
// // </style>
// // </head>
// // <body>
// // <div class="container">
// // <div class="card">
// // <div class="text-center"><img style='width:200px' src="https://onesifyqc.sifytechnologies.com/assets/images/onesify-logo2.svg" /></div>
// // <div class="text-center btext">Unable to Proceed</div>
// // <div class="text-center btext1">Link Id(s) are not available or have an inactive/expired contract, hence you cannot place the order.</div>
// // <div class="text-center btext"><img style='width:150px; height: 150px;' src="https://media.istockphoto.com/id/1009333356/vector/warning-sign-icon-vector-simple.jpg?s=612x612&w=0&k=20&c=fWnxkX-H-ZwJsXoYhENQmHe9PlYvrd1fj6u1Op7sE6o="></img></div>
// // </div>
// // <table style="width: 100%;">
// //       <tr style="border: none;  height: 40px; color:#6A737C; padding-bottom: 20px;">
// //           <td height="40px" style="width: 100%; text-align:center;">
// //           <p><img
// //               src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMiIgaGVpZ2h0PSIxMiIgdmlld0JveD0iMCAwIDEyIDEyIj4KICA8cGF0aCBpZD0iSWNvbl9tYXRlcmlhbC1jb3B5cmlnaHQiIGRhdGEtbmFtZT0iSWNvbiBtYXRlcmlhbC1jb3B5cmlnaHQiIGQ9Ik03Ljg0OCw4LjMxNmExLjUzNCwxLjUzNCwwLDAsMSwuMTgtLjUyMiwxLjA1LDEuMDUsMCwwLDEsLjM1NC0uMzcyLDEuMDY1LDEuMDY1LDAsMCwxLC41NDYtLjEzOCwxLjA4OCwxLjA4OCwwLDAsMSwuMzc4LjA3OC45NjcuOTY3LDAsMCwxLC4zMTIuMjE2LDEuMTU1LDEuMTU1LDAsMCwxLC4yLjMxOCwxLjA1MSwxLjA1MSwwLDAsMSwuMDg0LjM4NEgxMC45OGEyLjE0OCwyLjE0OCwwLDAsMC0uMTY4LS43NzQsMS44LDEuOCwwLDAsMC0uNDItLjYwNiwxLjk2LDEuOTYsMCwwLDAtLjY0OC0uNCwyLjMxOCwyLjMxOCwwLDAsMC0uODM0LS4xMzgsMi4zNDUsMi4zNDUsMCwwLDAtMS4wMi4yLDIuMDYzLDIuMDYzLDAsMCwwLS43Mi41NTIsMi4yNTUsMi4yNTUsMCwwLDAtLjQyNi44MTYsMy41MTQsMy41MTQsMCwwLDAtLjE0NC45ODR2LjE2MmEzLjUxMywzLjUxMywwLDAsMCwuMTM4Ljk4NCwyLjE4MSwyLjE4MSwwLDAsMCwuNDI2LjgxLDIuMDQ4LDIuMDQ4LDAsMCwwLC43Mi41NDYsMi40MzUsMi40MzUsMCwwLDAsMS4wMi4yQTIuMjg5LDIuMjg5LDAsMCwwLDkuNywxMS40OWEyLjA0NywyLjA0NywwLDAsMCwuNjQ4LS4zNzgsMS44MzEsMS44MzEsMCwwLDAsLjQ0NC0uNTY0LDEuNjE1LDEuNjE1LDAsMCwwLC4xOC0uNjlIOS44OTRhLjg1NC44NTQsMCwwLDEtLjA5LjM0OC44ODMuODgzLDAsMCwxLS4yMTYuMjc2Ljk0NS45NDUsMCwwLDEtLjMxMi4xOCwxLjE5MSwxLjE5MSwwLDAsMS0uMzYuMDYsMS4wMTksMS4wMTksMCwwLDEtLjUzNC0uMTM4LDEuMDUsMS4wNSwwLDAsMS0uMzU0LS4zNzIsMS41NjgsMS41NjgsMCwwLDEtLjE4LS41MjgsNC4wNDQsNC4wNDQsMCwwLDEtLjA0OC0uNlY4LjkyMmE0LDQsMCwwLDEsLjA0OC0uNjA2Wk05LDNhNiw2LDAsMSwwLDYsNkE2LDYsMCwwLDAsOSwzWk05LDEzLjhBNC44LDQuOCwwLDEsMSwxMy44LDksNC44MDYsNC44MDYsMCwwLDEsOSwxMy44WiIgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoLTMgLTMpIiBmaWxsPSIjNmE3MzdjIi8+Cjwvc3ZnPgo=">
// //                ${currentYear} Sify Technologies Ltd, All Rights Reserved.</p>
// //           </td>
// //       </tr>
// //   </table>
// // </div>
// // </body>
// // </html>
// //   `;
// //       res.send(htmlContent);
// //       return true;
// //     }
//   } catch (error) {
//     next(error);
//   }
//   // } finally {
//   //   if (oracalDb) {
//   //     await oracalDb.close();
//   //   }
//   // }
// };

// exports.change_quote_status = async (req, res, next) => {
//   const { reqId, status } = req.body;
//   try {
//     if (!reqId) {
//       throw "Missing Parameter";
//     }
//     const dbConfig = {
//       user: process.env.ORACAL_USERNAME,
//       password: process.env.ORACAL_PASSWORD,
//       connectString: process.env.ORACAL_CONNECTIONSTRING,
//     };

//     const oracalDb = await oracledb.getConnection(dbConfig);
//     const reqID = reqId.match(/\d+/g).join("");
//     let updateData = { status };

//     if (status === "Order Signed") {
//       const erpPush = await this.post_new_erp_orders(reqID);
//       console.log(erpPush, "fbhvdfvdfvgdfv");
//       if (erpPush.STATUS == "S") {
//         // const pdfData = await downloadAndSavePDF(reqID);
//         // console.log(pdfData, "!");
//         // const insertData = await insertFileAttachment(
//         //   oracalDb,
//         //   reqID,
//         //   pdfData,
//         //   "PtoPNew-SO"
//         // );
//         // console.log(insertData, "!!");
//         // const quoteCAF = await Quote.findOne({ reqId: reqID });
//         // console.log(quoteCAF);
//         // if (quoteCAF.poDetails.isPoDetails == true) {
//         //   const uploadFile = async (filePath, fileType) => {
//         //     const pdfData = await increasePdfSize(filePath);
//         //     const upload = await insertFileAttachment(
//         //       oracalDb,
//         //       reqID,
//         //       pdfData,
//         //       fileType
//         //     );
//         //     console.log(upload);
//         //   };
//         //   await uploadFile(
//         //     `${appRootPath}/uploads/po/${reqID}.pdf`,
//         //     "PtoPNew-PO"
//         //   );
//         //   await uploadFile(
//         //     `${appRootPath}/uploads/caf/${reqID}.pdf`,
//         //     "PtoPNew-CAF"
//         //   );
//         // }
//         updateData.pageTracker = "docuSign";
//         updateData.status = "Order Placed";
//         const quoteStatus = await NewP2PQuote.findOneAndUpdate(
//           { reqId: reqID, isActive: true },
//           updateData
//         );
//       }
//     }
//     const quoteStatus = await NewP2PQuote.findOneAndUpdate(
//       {
//         reqId: reqID,
//         isActive: true,
//         status: { $nin: ["Order Placed", "Order Completed"] },
//       },
//       updateData,
//       { new: true }
//     );

//     console.log(quoteStatus, "Update Order Signed");

//     // if (!quoteStatus) {
//     //   throw new Error("Document not found");
//     // }

//     res.send({ status: "Success" });
//   } catch (err) {
//     next(err);
//   }
// };

exports.change_quote_status1 = async (req, res, next) => {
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

    //const refID = reqId.match(/demo-PtoPModify-SO-(\w+)/)[1];
    /* const refID = reqId.slice(-24); 

    console.log("refID",refID)
    //const { refId } = req.body;
    const quoteref = await NewP2PQuote.findOne({ _id: refID });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const reqID = quoteref.reqId;
    console.log("reqID", reqID); */
    const reqID = reqId.match(/\d+/g).join("");
    let updateData = { status };

    //const getStatus = await NewP2PQuote.findOne({ reqId: reqID });

    const quote = await NewP2PQuote.findOne({ reqId: reqID, isActive: true });
    if (!quote) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const date = new Date();
    await NewP2PQuote.findOneAndUpdate(
      { reqId: reqID, status: { $nin: ["Order Placed", "Provisioning in Progress", "Order Implemented", "Order Completed"] } },
      { $set: { order_signedDate: date, status: "Order Signed" } },
      { new: true }
    );

    const linkIdList = [quote.pairDetails[0].currentDetails.pointALinkId, quote.pairDetails[0].currentDetails.pointBLinkId].filter(id => id && String(id).trim() !== '');
    const validationResult = await this.orm_view_validation1(linkIdList);
    console.log("validationResult", validationResult)
    if (validationResult.status === "Error") {
      return res.status(200).json(validationResult);
    }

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

      const pdfData = await downloadAndSavePDF(reqID);
      console.log(pdfData, "!");
      
      let insertData;
      if (process.env.NODE_ENV === "prod") {
         insertData = await insertFileAttachment(
          oracalDbTest,
          reqID,
          pdfData,
          "PtoPModify-SO"
        );
      }
      //console.log(insertData, "!!");
      console.log("Insert result !!:", insertData);

      if (insertData?.rowsAffected === 1 || process.env.NODE_ENV === "dev") {
        try {
          let erpPush;
          if (quote.quoteType === "modifyBandwidth") {
            erpPush = await this.post_new_erp_orders(reqID, req);
          } else if (quote.quoteType === "modifyAddress") {
            erpPush = await this.post_new_erp_ordersAddress(reqID, req);
          } else if (quote.quoteType === "modifyBoth") {
            erpPush = await this.post_new_erp_ordersAddressBoth(reqID, req);
          }
          console.log(erpPush, "fbhvdfvdfvgdfv");

          if (erpPush.STATUS == "S") {
            updateData.pageTracker = "docuSign";
            updateData.status = "Order Placed";
            const quoteStatus = await NewP2PQuote.findOneAndUpdate(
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
          const updatedQuote = await NewP2PQuote.findOne({
            reqId: reqID,
            isActive: true,
          });

          //signed doc download and sent to mail
          const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/PtoPModify-SO-${reqID}`;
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
          const pdfFilePath = path.join(docsDir, `PtoPModify-SO-${reqID}.pdf`);
          const writer = fs.createWriteStream(pdfFilePath);
          await response.data.pipe(writer);
          await new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
          });
          console.log('PDF downloaded successfully:', pdfFilePath);

          if (
            updatedQuote.quoteType === "modifyBandwidth" &&
            updatedQuote.status === "Order Placed"
          ) {
            try {
              /* let toArray = ["ajayarama9@gmail.com"];
             let ccArray = ["ajayaram694@gmail.com", "ajayaram69@gmail.com"]; */
              let toArray = toArrays;
              let ccArray = ccArrays;

              const subject = `NSE - Order Signed Successfully Request ID:${reqID}`;
              const html = `
                <html>
                  <head>
                    <title>NSE-MODIFY</title>
                    <style>
                      table { width: 100%; border-collapse: collapse; }
                      thead tr, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                      tbody th, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                      th { color: white; font-weight: bold; }
                    </style>
                  </head>
                  <body>
                    <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747; font-family: 'Myriad Pro', sans-serif;">
                      <br/>
                      <table>
                        <thead>
                          <tr>
                            <td colspan="2" style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                              NSE MODIFY BANDWIDTH
                            </td>
                          </tr>
                        </thead>
                      </table>
                      <table style="width: 100%; border-spacing: 10px 5px;">
                        <tr>
                          <td style="font-weight: bold;">SCQH_ID:</td>
                          <td>${quote?.reqId}</td>
                        </tr>
                        <tr>
                          <td style="width: 40%; font-weight: bold;">Customer Code:</td>
                          <td>${quote?.ebsAccountNo}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Customer Name:</td>
                          <td>${quote?.companyName}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Order signed date:</td>
                          <td>${currentDate}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Order Type:</td>
                          <td>${quote?.pairDetails[0]?.provisionType}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Service Provider:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.provider}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Existing Bandwidth:</td>
                          <td>${quote?.pairDetails[0]?.currentDetails?.linkSpeed}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Proposed Bandwidth:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.requiredBandwidth} Mbps</td>
                        </tr>
                        ${quote?.pairDetails[0]?.proposedDetails?.router_type ? `
                          <tr>
                           <td style="font-weight: bold;">Router Pair1:</td>
                           <td>${quote?.pairDetails[0]?.proposedDetails?.router_type}</td>
                          </tr>
                         ` : ''}
                      </table>
                      <br/>
                      <p style="font-size:16px; line-height:18px; color:#0A2134; text-align:center;">   ${currentYear} Sify Technologies Limited. All Rights Reserved.</p>
                      <br/>
                    </div>
                  </body>
                </html>
              `;
              const delay = (ms) =>
                new Promise((resolve) => setTimeout(resolve, ms));
              const sendEmailWithRetry = async (to, cc, subject, html, attachment, retries = 10, delayMs = 5000) => {
                let attempt = 0;
                let emailSent = false;
                while (attempt < retries && !emailSent) {
                  attempt++;
                  console.log(`Attempt ${attempt} to send email...`);
                  try {
                    const response = await common.send_mail(
                      to, cc, subject, html, attachment
                    );
                    if (response?.success) {
                      console.log("Email sent successfully on attempt:", attempt);
                      emailSent = true;
                      return response;
                    } else {
                      console.error(`Email failed on attempt ${attempt}:`, response?.error || "No error info");
                    }
                  } catch (error) {
                    console.error(`Critical error on attempt ${attempt}:`, error.message);
                  }
                  if (!emailSent && attempt < retries) {
                    const nextDelay = delayMs * Math.pow(2, attempt - 1);
                    console.log(`Waiting for ${nextDelay}ms before the next attempt...`);
                    await delay(nextDelay);
                  }
                }
                if (!emailSent) {
                  throw new Error("All attempts to send email failed");
                }
              };
              sendEmailWithRetry(
                toArray, ccArray, subject, html, null
                /* {
                  filename: `signed_document${reqID}.pdf`, 
                  path: pdfFilePath, 
                } */, 10, 5000
              )
                .then((response) => {
                  console.log('Email sent successfully' /* with PDF attachment' */, response);
                  //fs.unlinkSync(pdfFilePath);
                  //console.log('Temporary PDF file deleted:', pdfFilePath);
                })
                .catch((error) => {
                  console.error("Error sending email:", error.message);
                });
            } catch (error) {
              console.log("Error sending mail:", error);
            }
          }
          if ((updatedQuote.quoteType === "modifyAddress" || updatedQuote.quoteType === "modifyBoth") &&
            updatedQuote.status === "Order Placed"
          ) {
            try {
              /* let toArray = ["ajayarama9@gmail.com"];
                let ccArray = ["ajayaram694@gmail.com", "ajayaram69@gmail.com"]; */
              let toArray = toArrays;
              let ccArray = ccArrays;

              const subject = `NSE - Order Signed Successfully Request ID:${reqID}`;
              const html = `
                   <html>
                    <head>
                      <title>NSE-MODIFY</title>
                      <style>
                      table {
                        width: 100%;
                        border-collapse: collapse;
                      }

                      thead tr,
                      td {
                        border: 2px solid #302f2f;
                        padding: 8px;
                        text-align: left;
                      }

                      tbody th,
                      td {
                        border: 2px solid #302f2f;
                        padding: 8px;
                        text-align: left;
                      }

                      th {
                        color: white;
                        font-weight: bold;
                      }
                        
                        /* Style the first column (key names) */
                        td.key-name {
                        width: 30%;
                        /* Adjust this percentage as needed */
                          font-weight: bold;
                        }
                  
                        /* Style the second column (values) */
                        td.value {
                        width: 70%;
                        /* Adjust this percentage as needed */
                        }
                      </style>
                    </head>
                    <body>
                    <div
                      style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747; font-family: 'Myriad Pro', sans-serif;">
                      <br />
                        <table>
                          <thead>
                          ${quote?.quoteType === "modifyBoth" ? `
                            <tr>
                            <td colspan="2"
                              style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                              NSE MODIFY ADDRESS WITH BANDWIDTH
                              </td>
                            </tr>
                          ` : `<tr>
                            <td colspan="2"
                              style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                              NSE MODIFY ADDRESS
                            </td>
                          </tr>`}
                          </thead>
                        </table>
                        <table style="width: 100%; border-spacing: 10px 5px;">
                          <tr>
                            <td class="key-name">SCQH_ID:</td>
                            <td class="value">${quote?.reqId}</td>
                          </tr>
                          <tr>
                            <td class="key-name">Customer Code:</td>
                            <td class="value">${quote?.ebsAccountNo}</td>
                          </tr>
                          <tr>
                            <td class="key-name">Customer Name:</td>
                            <td class="value">${quote?.companyName}</td>
                          </tr>
                          <tr>
                            <td class="key-name">Order signed date:</td>
                            <td class="value">${currentDate}</td>
                          </tr>
                          <tr>
                            <td class="key-name">Order Type:</td>
                            <td class="value">${quote?.pairDetails[0]?.provisionType}</td>
                          </tr>
                          <tr>
                            <td class="key-name">Service Provider:</td>
                            <td class="value">${quote?.pairDetails[0]?.proposedDetails?.provider
                }</td>
                          </tr>
                        ${quote?.quoteType === "modifyBoth" ? `
                        <tr>
                          <td style="font-weight: bold;">Existing Bandwidth:</td>
                          <td>${quote?.pairDetails[0]?.currentDetails?.linkSpeed}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Proposed Bandwidth:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.requiredBandwidth} Mbps</td>
                        </tr>
                        ` : ''}
                          <tr>
                            <td class="key-name">Existing Address:</td>
                            <td class="value">
                              ${
                /* Object.values( quote?.pairDetails[0]?.proposedDetails?.pointA
                  ? Object.values(quote?.pairDetails[0]?.currentDetails?.pointA?.shippingAddress?.pointAaddress || {})
                  : Object.values(quote?.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.pointBaddress || {})
            )
                  .filter(value => value)
                  .join(', ') */
                quote?.pairDetails[0]?.currentDetails?.pointA.isSelected === true
                  ? quote?.pairDetails[0]?.currentDetails?.pointA?.shippingAddress?.pointAaddress
                  : quote?.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.pointBaddress
                }
                            </td>
                          </tr>
                          <tr>
                            <td class="key-name">Proposed Address:</td>
                            <td class="value">
                              ${
                /* Object.values(quote?.pairDetails[0]?.proposedDetails?.pointA?.address ||
                                  quote?.pairDetails[0]?.proposedDetails?.pointB?.address || {})
                      .filter(value => value)
                      .join(', ') */
                quote?.pairDetails[0]?.currentDetails?.pointA.isSelected === true
                  ? quote?.pairDetails[0]?.proposedDetails?.pointA?.address
                  : quote?.pairDetails[0]?.proposedDetails?.pointB?.address
                }
                            </td>
                          </tr>
                        </table>
                      <br />
                      <p style="font-size:16px; line-height:18px; color:#0A2134; text-align:center;"> ${currentYear} Sify Technologies
                        Limited. All Rights Reserved.</p>
                      <br />
                      </div>
                    </body>

                  </html>
                                   `;
              const delay = (ms) =>
                new Promise((resolve) => setTimeout(resolve, ms));

              const sendEmailWithRetry = async (to, cc, subject, html, attachment, retries = 10, delayMs = 5000) => {
                let attempt = 0;
                let emailSent = false;
                while (attempt < retries && !emailSent) {
                  attempt++;
                  console.log(`Attempt ${attempt} to send email...`);
                  try {
                    const response = await common.send_mail(to, cc, subject, html, attachment);
                    if (response?.success) {
                      console.log("Email sent successfully on attempt:", attempt);
                      emailSent = true;
                      return response;
                    } else {
                      console.error(`Email failed on attempt ${attempt}:`, response?.error || "No error info");
                    }
                  } catch (error) {
                    console.error(`Critical error on attempt ${attempt}:`, error.message);
                  }
                  if (!emailSent && attempt < retries) {
                    const nextDelay = delayMs * Math.pow(2, attempt - 1);
                    console.log(`Waiting for ${nextDelay}ms before the next attempt...`);
                    await delay(nextDelay);
                  }
                }
                if (!emailSent) {
                  throw new Error("All attempts to send email failed");
                }
              };

              sendEmailWithRetry(toArray, ccArray, subject, html, null
                /* {
                  filename: `signed_document${reqID}.pdf`, 
                  path: pdfFilePath, 
                } */, 10, 5000
              )
                .then((response) => {
                  console.log('Email sent successfully' /* with PDF attachment' */, response);
                  //fs.unlinkSync(pdfFilePath);
                  //console.log('Temporary PDF file deleted:', pdfFilePath);
                })
                .catch((error) => {
                  console.error("Error sending email:", error.message);
                });
            } catch (error) {
              console.log("Error sending mail:", error);
            }
          }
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
        }
      }
      // } else {
      //   console.log("ERROR ON COUNT");
      // }
    }
    const quoteStatus = await NewP2PQuote.findOne(
      {
        reqId: reqID,
        isActive: true,
      },
    );
    console.log(quoteStatus.status, "Update Order Signed");
    res.send({ status: "Success" });
  } catch (error) {
    //next(err);
    console.error("API Error:", error.message);
    const reqID = reqId.match(/\d+/g).join("");
    const quote = await NewP2PQuote.findOne({ reqId: reqID });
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

    //const refID = reqId.match(/demo-PtoPModify-SO-(\w+)/)[1];
    /*  const refID = reqId.slice(-24); 

    console.log("refID",refID)
    //const { refId } = req.body;
    const quoteref = await NewP2PQuote.findOne({ _id: refID });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const reqID = quoteref.reqId;
    console.log("reqID", reqID);  */
    const reqID = reqId.match(/\d+/g).join("");
    let updateData = { status };

    const getStatus = await NewP2PQuote.findOne({ reqId: reqID })

    if (!["Awaiting Signature", "Order Signed"].includes(getStatus.status)) {
      res.send({ status: "Success" });
      return;
    }

    const quote = await NewP2PQuote.findOne({ reqId: reqID, isActive: true });
    if (!quote) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const date = new Date();
    await NewP2PQuote.findOneAndUpdate(
      { reqId: reqID, status: { $nin: ["Order Placed", "Provisioning in Progress", "Order Implemented", "Order Completed"] } },
      { $set: { order_signedDate: date, status: "Order Signed" } },
      { new: true }
    );

    const linkIdList = [quote.pairDetails[0].currentDetails.pointALinkId, quote.pairDetails[0].currentDetails.pointBLinkId].filter(id => id && String(id).trim() !== '');
    const validationResult = await this.orm_view_validation1(linkIdList);
    console.log("validationResult", validationResult)
    if (validationResult.status === "Error") {
      return res.status(200).json(validationResult);
    }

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

      let insertData
      const pdfData = await downloadAndSavePDF(reqID);
      console.log(pdfData, "!");
      if (process.env.NODE_ENV === "prod") {
         insertData = await insertFileAttachment(
          oracalDbTest,
          reqID,
          pdfData,
          "PtoPModify-SO"
        );
      }
      //console.log(insertData, "!!");
      console.log("Insert result !!:", insertData);

      if (insertData?.rowsAffected === 1 || process.env.NODE_ENV === "dev") {
        try {
          let erpPush;
          if (quote.quoteType === "modifyBandwidth") {
            erpPush = await this.post_new_erp_orders(reqID, req);
          } else if (quote.quoteType === "modifyAddress") {
            erpPush = await this.post_new_erp_ordersAddress(reqID, req);
          } else if (quote.quoteType === "modifyBoth") {
            erpPush = await this.post_new_erp_ordersAddressBoth(reqID, req);
          }
          console.log(erpPush, "fbhvdfvdfvgdfv");

          if (erpPush.STATUS == "S") {
            updateData.pageTracker = "docuSign";
            updateData.status = "Order Placed";
            const quoteStatus = await NewP2PQuote.findOneAndUpdate(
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
          const updatedQuote = await NewP2PQuote.findOne({
            reqId: reqID,
            isActive: true,
          });

          //signed doc download and sent to mail
          const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/PtoPModify-SO-${reqID}`;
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
          const pdfFilePath = path.join(docsDir, `PtoPModify-SO-${reqID}.pdf`);
          const writer = fs.createWriteStream(pdfFilePath);
          await response.data.pipe(writer);
          await new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
          });
          console.log('PDF downloaded successfully:', pdfFilePath);

          if (
            updatedQuote.quoteType === "modifyBandwidth" &&
            updatedQuote.status === "Order Placed"
          ) {
            try {
              /* let toArray = ["ajayarama9@gmail.com"];
             let ccArray = ["ajayaram694@gmail.com", "ajayaram69@gmail.com"]; */
              let toArray = toArrays;
              let ccArray = ccArrays;

              const subject = `NSE - Order Signed Successfully Request ID:${reqID}`;
              const html = `
                <html>
                  <head>
                    <title>NSE-MODIFY</title>
                    <style>
                      table { width: 100%; border-collapse: collapse; }
                      thead tr, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                      tbody th, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                      th { color: white; font-weight: bold; }
                    </style>
                  </head>
                  <body>
                    <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747; font-family: 'Myriad Pro', sans-serif;">
                      <br/>
                      <table>
                        <thead>
                          <tr>
                            <td colspan="2" style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                              NSE MODIFY BANDWIDTH
                            </td>
                          </tr>
                        </thead>
                      </table>
                      <table style="width: 100%; border-spacing: 10px 5px;">
                        <tr>
                          <td style="font-weight: bold;">SCQH_ID:</td>
                          <td>${quote?.reqId}</td>
                        </tr>
                        <tr>
                          <td style="width: 40%; font-weight: bold;">Customer Code:</td>
                          <td>${quote?.ebsAccountNo}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Customer Name:</td>
                          <td>${quote?.companyName}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Order signed date:</td>
                          <td>${currentDate}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Order Type:</td>
                          <td>${quote?.pairDetails[0]?.provisionType}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Service Provider:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.provider}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Existing Bandwidth:</td>
                          <td>${quote?.pairDetails[0]?.currentDetails?.linkSpeed}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Proposed Bandwidth:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.requiredBandwidth} Mbps</td>
                        </tr>
                         ${quote?.pairDetails[0]?.proposedDetails?.router_type ? `
                         <tr>
                          <td style="font-weight: bold;">Router Pair1:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.router_type}</td>
                         </tr>
                        ` : ''}
                      </table>
                      <br/>
                      <p style="font-size:16px; line-height:18px; color:#0A2134; text-align:center;">   ${currentYear} Sify Technologies Limited. All Rights Reserved.</p>
                      <br/>
                    </div>
                  </body>
                </html>
              `;

              const delay = (ms) =>
                new Promise((resolve) => setTimeout(resolve, ms));
              const sendEmailWithRetry = async (to, cc, subject, html, attachment, retries = 10, delayMs = 5000) => {
                let attempt = 0;
                let emailSent = false;
                while (attempt < retries && !emailSent) {
                  attempt++;
                  console.log(`Attempt ${attempt} to send email...`);
                  try {
                    const response = await common.send_mail(
                      to, cc, subject, html, attachment
                    );
                    if (response?.success) {
                      console.log("Email sent successfully on attempt:", attempt);
                      emailSent = true;
                      return response;
                    } else {
                      console.error(`Email failed on attempt ${attempt}:`, response?.error || "No error info");
                    }
                  } catch (error) {
                    console.error(`Critical error on attempt ${attempt}:`, error.message);
                  }
                  if (!emailSent && attempt < retries) {
                    const nextDelay = delayMs * Math.pow(2, attempt - 1);
                    console.log(`Waiting for ${nextDelay}ms before the next attempt...`);
                    await delay(nextDelay);
                  }
                }
                if (!emailSent) {
                  throw new Error("All attempts to send email failed");
                }
              };
              sendEmailWithRetry(
                toArray, ccArray, subject, html, null
                /* {
                  filename: `signed_document${reqID}.pdf`, 
                  path: pdfFilePath, 
                } */, 10, 5000
              )
                .then((response) => {
                  console.log('Email sent successfully' /* with PDF attachment' */, response);
                  //fs.unlinkSync(pdfFilePath);
                  //console.log('Temporary PDF file deleted:', pdfFilePath);
                })
                .catch((error) => {
                  console.error("Error sending email:", error.message);
                });
            } catch (error) {
              console.log("Error sending mail:", error);
            }
          }
          if ((updatedQuote.quoteType === "modifyAddress" || updatedQuote.quoteType === "modifyBoth") &&
            updatedQuote.status === "Order Placed"
          ) {
            try {
              /* let toArray = ["ajayarama9@gmail.com"];
                let ccArray = ["ajayaram694@gmail.com", "ajayaram69@gmail.com"]; */
              let toArray = toArrays;
              let ccArray = ccArrays;

              const subject = `NSE - Order Signed Successfully Request ID:${reqID}`;
              const html = `
                  <html>
                  <head>
                    <title>NSE-MODIFY</title>
                    <style>
                      table {
                        width: 100%;
                        border-collapse: collapse;
                      }

                      thead tr,
                      td {
                        border: 2px solid #302f2f;
                        padding: 8px;
                        text-align: left;
                      }

                      tbody th,
                      td {
                        border: 2px solid #302f2f;
                        padding: 8px;
                        text-align: left;
                      }

                      th {
                        color: white;
                        font-weight: bold;
                      }

                      /* Style the first column (key names) */
                      td.key-name {
                        width: 30%;
                        /* Adjust this percentage as needed */
                        font-weight: bold;
                      }

                      /* Style the second column (values) */
                      td.value {
                        width: 70%;
                        /* Adjust this percentage as needed */
                      }
                    </style>
                  </head>
                  <body>
                    <div
                      style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747; font-family: 'Myriad Pro', sans-serif;">
                      <br />
                      <table>
                        <thead>
                          ${quote?.quoteType === "modifyBoth" ? `
                          <tr>
                            <td colspan="2"
                              style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                              NSE MODIFY ADDRESS WITH BANDWIDTH
                            </td>
                          </tr>
                          ` : `<tr>
                            <td colspan="2"
                              style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                              NSE MODIFY ADDRESS
                            </td>
                          </tr>`}
                        </thead>
                      </table>
                      <table style="width: 100%; border-spacing: 10px 5px;">
                        <tr>
                          <td class="key-name">SCQH_ID:</td>
                          <td class="value">${quote?.reqId}</td>
                        </tr>
                        <tr>
                          <td class="key-name">Customer Code:</td>
                          <td class="value">${quote?.ebsAccountNo}</td>
                        </tr>
                        <tr>
                          <td class="key-name">Customer Name:</td>
                          <td class="value">${quote?.companyName}</td>
                        </tr>
                        <tr>
                          <td class="key-name">Order signed date:</td>
                          <td class="value">${currentDate}</td>
                        </tr>
                        <tr>
                          <td class="key-name">Order Type:</td>
                          <td class="value">${quote?.pairDetails[0]?.provisionType}</td>
                        </tr>
                        <tr>
                          <td class="key-name">Service Provider:</td>
                          <td class="value">${quote?.pairDetails[0]?.proposedDetails?.provider
                }</td>
                        </tr>
                        ${quote?.quoteType === "modifyBoth" ? `
                        <tr>
                          <td style="font-weight: bold;">Existing Bandwidth:</td>
                          <td>${quote?.pairDetails[0]?.currentDetails?.linkSpeed}</td>
                        </tr>
                        <tr>
                          <td style="font-weight: bold;">Proposed Bandwidth:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.requiredBandwidth} Mbps</td>
                        </tr>
                        ` : ''}
                        <tr>
                          <td class="key-name">Existing Address:</td>
                          <td class="value">
                            ${
                /* Object.values( quote?.pairDetails[0]?.proposedDetails?.pointA
                ? Object.values(quote?.pairDetails[0]?.currentDetails?.pointA?.shippingAddress?.pointAaddress || {})
                : Object.values(quote?.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.pointBaddress || {})
                )
                .filter(value => value)
                .join(', ') */
                quote?.pairDetails[0]?.currentDetails?.pointA.isSelected === true
                  ? quote?.pairDetails[0]?.currentDetails?.pointA?.shippingAddress?.pointAaddress
                  : quote?.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.pointBaddress
                }
                          </td>
                        </tr>
                        <tr>
                          <td class="key-name">Proposed Address:</td>
                          <td class="value">
                            ${
                /* Object.values(quote?.pairDetails[0]?.proposedDetails?.pointA?.address ||
                quote?.pairDetails[0]?.proposedDetails?.pointB?.address || {})
                .filter(value => value)
                .join(', ') */
                quote?.pairDetails[0]?.currentDetails?.pointA.isSelected === true
                  ? quote?.pairDetails[0]?.proposedDetails?.pointA?.address
                  : quote?.pairDetails[0]?.proposedDetails?.pointB?.address
                }
                          </td>
                        </tr>
                      </table>
                      <br />
                      <p style="font-size:16px; line-height:18px; color:#0A2134; text-align:center;"> ${currentYear} Sify Technologies
                        Limited. All Rights Reserved.</p>
                      <br />
                    </div>
                  </body>

                  </html>
                 `;
              const delay = (ms) =>
                new Promise((resolve) => setTimeout(resolve, ms));

              const sendEmailWithRetry = async (to, cc, subject, html, attachment, retries = 10, delayMs = 5000) => {
                let attempt = 0;
                let emailSent = false;
                while (attempt < retries && !emailSent) {
                  attempt++;
                  console.log(`Attempt ${attempt} to send email...`);
                  try {
                    const response = await common.send_mail(to, cc, subject, html, attachment);
                    if (response?.success) {
                      console.log("Email sent successfully on attempt:", attempt);
                      emailSent = true;
                      return response;
                    } else {
                      console.error(`Email failed on attempt ${attempt}:`, response?.error || "No error info");
                    }
                  } catch (error) {
                    console.error(`Critical error on attempt ${attempt}:`, error.message);
                  }
                  if (!emailSent && attempt < retries) {
                    const nextDelay = delayMs * Math.pow(2, attempt - 1);
                    console.log(`Waiting for ${nextDelay}ms before the next attempt...`);
                    await delay(nextDelay);
                  }
                }
                if (!emailSent) {
                  throw new Error("All attempts to send email failed");
                }
              };

              sendEmailWithRetry(
                toArray, ccArray, subject, html, null
                /* {
                  filename: `signed_document${reqID}.pdf`, 
                  path: pdfFilePath, 
                } */, 10, 5000
              )
                .then((response) => {
                  console.log('Email sent successfully' /* with PDF attachment' */, response);
                  //fs.unlinkSync(pdfFilePath);
                  //console.log('Temporary PDF file deleted:', pdfFilePath);
                })
                .catch((error) => {
                  console.error("Error sending email:", error.message);
                });
            } catch (error) {
              console.log("Error sending mail:", error);
            }
          }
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
    const quoteStatus = await NewP2PQuote.findOne(
      {
        reqId: reqID,
        isActive: true,
      },
    );
    console.log(quoteStatus.status, "Update Order Signed");
    res.send({ status: "Success" });
  } catch (error) {
    //next(err);
    console.error("API Error:", error.message);
    const reqID = reqId.match(/\d+/g).join("");
    const quote = await NewP2PQuote.findOne({ reqId: reqID });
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

exports.send_mail_to_sign = async (req, res, next) => {
  console.log("first");
  const { to = [], cc = [], refId, pointALinkId } = req.body;
  console.log("req.body", req.body);
  console.log("req.body.firstName", req.body.firstName)
  console.log("req.firstName", req.firstName)
  console.log("req.body.name", req.body.name)
  //const { refId } = req.body;

  const quoteref = await NewP2PQuote.findOne({ _id: refId });
  if (!quoteref) {
    return res
      .status(200)
      .send({ status: "Error", message: "ReferenceId not found" });
  }
  const { reqId } = quoteref;

  const originalId = await NewP2PQuote.findOne({ _id: refId });
  console.log("originalId", originalId.pairDetails[0].currentDetails.pointALinkId, originalId._id)
  console.log("pointALinkId", pointALinkId)
  console.log("refId", refId)
  if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId) {
    return res
      .status(200)
      .send({ status: "Error", message: "The customer's Request ID does not match the request" });
  }
  const date = new Date();

  try {
    const existingQuote = await NewP2PQuote.findOne({ _id: refId });
    if (
      existingQuote.status === "Awaiting Signature"
    ) {
      if (to.length === 0) {
        throw new Error("Error: Missing 'to' field data");
      }

      if (!reqId) {
        throw new Error("Error: Missing reqId");
      }

      const quote = await NewP2PQuote.findOne({ reqId });
      console.log("Quote:", quote);

      const quoteStatus = await NewP2PQuote.findOneAndUpdate(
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
      const docuSignUrl = `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/modifyShare_and_sign/${reqId}/${to[0].name}/${to[0].mail}`;
      const docuSignUrlForCc = `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/get_sign_doc/po-so-${refId}`;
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

        const update = await NewP2PQuote.findOneAndUpdate(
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
        .send({ status: "Error", message: "Your document has already been signed." });
    }
  } catch (error) {
    console.error("Error in send_mail_to_sign:", error);
    next(error);
  }
};

exports.get_gst_doc = async (req, res, next) => {
  const { refId } = req.params;
  const { document_size } = req.body
  try {
    const refID = refId.slice(0, 24);
    const existingQuote = await NewP2PQuote.findOne({ _id: refID });
    if (
      existingQuote.status === "DRAFT" ||
      existingQuote.status === "Draft" ||
      existingQuote.status === "Awaiting Signature"
    ) {
      const fileBuffer = req.file.buffer;
      const fileExtension = req.file.originalname.split(".").pop().toLowerCase();
      const filePath = path.join(__dirname, `../uploads/gst/${refId}.pdf`);
      const refID = refId.split('-')[0];
      console.log("refID", refID);

      const quoteref = await NewP2PQuote.findOne({ _id: refID });
      if (!quoteref) {
        return res.status(404).json({ status: "error", message: "Quote not found" });
      }

      const reqId = quoteref.reqId;

      let updateField = {};
      const modify = ["addRouter", "modifyBandwidth", "mergeDemerge"]
      if (refId.includes('-pointA')) {
        if (modify.includes(quoteref.quoteType)) {
          updateField = {
            "pairDetails.0.currentDetails.pointA.shippingAddress.isShippinGst": true,
            "pairDetails.0.currentDetails.pointA.shippingAddress.document_size": document_size,
            "pairDetails.0.currentDetails.pointA.shippingAddress.document_name": refId,
            "pairDetails.0.currentDetails.pointA.shippingAddress.gstnNo": null
          }
        } else {
          updateField = {
            "pairDetails.0.proposedDetails.pointA.isShippinGst": true,
            "pairDetails.0.proposedDetails.pointA.document_size": document_size,
            "pairDetails.0.proposedDetails.pointA.document_name": refId,
            "pairDetails.0.proposedDetails.pointA.gstnNo": null
          }
        }


      }
      if (refId.includes('-pointB')) {
        if (modify.includes(quoteref.quoteType)) {
          updateField = {
            "pairDetails.0.currentDetails.pointB.shippingAddress.isShippinGst": true,
            "pairDetails.0.currentDetails.pointB.shippingAddress.document_size": document_size,
            "pairDetails.0.currentDetails.pointB.shippingAddress.document_name": refId,
            "pairDetails.0.currentDetails.pointB.shippingAddress.gstnNo": null
          }
        } else {
          updateField = {
            "pairDetails.0.proposedDetails.pointB.isShippinGst": true,
            "pairDetails.0.proposedDetails.pointB.document_size": document_size,
            "pairDetails.0.proposedDetails.pointB.document_name": refId,
            "pairDetails.0.proposedDetails.pointB.gstnNo": null
          }
        }
      }
      if (refId.includes('-billing')) {
        updateField = {
          "pairDetails.0.currentDetails.billingAddress.isBillinGst": true,
          "pairDetails.0.currentDetails.billingAddress.document_size": document_size,
          "pairDetails.0.currentDetails.billingAddress.document_name": refId,
          "pairDetails.0.currentDetails.billingAddress.gstnNo": null
        };
      }

      const result = await NewP2PQuote.findOneAndUpdate(
        { reqId },
        { $set: updateField },
        { new: true, upsert: true }
      );
      console.log("Updated Document:", result);

      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }

      let outputPath;
      if (fileExtension === "pdf") {
        const pdfDoc = await PDFDocument.load(fileBuffer);
        outputPath = path.join(__dirname, `../uploads/gst/${refId}.pdf`);
        const pdfBytes = await pdfDoc.save();
        fs.writeFileSync(outputPath, pdfBytes);
      } else if (["png", "jpeg", "jpg"].includes(fileExtension)) {
        outputPath = path.join(__dirname, `../uploads/gst/${refId}.pdf`);
        convertImageToPDF(fileBuffer, outputPath);
      } else {
        throw new Error("Unsupported file type");
      }

      res.status(200).json({ status: "success", data: "File saved successfully" });

    } else {
      return res
        .status(200)
        .send({ status: "Error", message: "Your document has already been signed." });
    }

  } catch (error) {
    console.error("Error saving file:", error);
    res.status(200).json({ status: "error", message: "Failed to save file" });
  }
};

exports.view_gst_doc = async (req, res, next) => {
  const fileName = req.params.refId;
  try {
    if (!fileName) {
      throw "Missing Parameter";
    }
    const gstFile = `${appRoot}/uploads/gst/${fileName}.pdf`;
    const noGstFile = `${appRoot}/uploads/no_gst/${fileName}.pdf`;

    let filePath = null;

    if (fs.existsSync(gstFile)) {
      filePath = gstFile;
    } else if (fs.existsSync(noGstFile)) {
      filePath = noGstFile;
    } else {
      throw `File not found for refId: ${fileName}`;
    }

    const data = fs.readFileSync(filePath);
    res.contentType("application/pdf");
    res.send(data);
  } catch (err) {
    next(err);
  }
};
exports.remove_gst_doc = async (req, res, next) => {
  const { refId } = req.params;
  try {
    const filePath = path.join(__dirname, `../uploads/gst/${refId}.pdf`);
    const refID = refId.split('-')[0];

    console.log("refID:", refID);

    const quoteref = await NewP2PQuote.findOne({ _id: refID });
    if (!quoteref) {
      return res.status(404).json({ status: "error", message: "Quote not found" });
    }

    const reqId = quoteref.reqId;
    console.log("Updating for reqId:", reqId);

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);

      let updateField = {};
      const modify = ["addRouter", "modifyBandwidth", "mergeDemerge"]
      if (refId.includes('-pointA')) {
        if (modify.includes(quoteref.quoteType)) {
          updateField = {
            "pairDetails.0.currentDetails.pointA.shippingAddress.isShippinGst": false,
            "pairDetails.0.currentDetails.pointA.shippingAddress.document_size": null,
            "pairDetails.0.currentDetails.pointA.shippingAddress.document_name": null,
          }
        } else {
          updateField = {
            "pairDetails.0.proposedDetails.pointA.isShippinGst": false,
            "pairDetails.0.proposedDetails.pointA.document_size": null,
            "pairDetails.0.proposedDetails.pointA.document_name": null
          }
        }
      } else if (refId.includes('-pointB')) {
        if (modify.includes(quoteref.quoteType)) {
          updateField = {
            "pairDetails.0.currentDetails.pointB.shippingAddress.isShippinGst": false,
            "pairDetails.0.currentDetails.pointB.shippingAddress.document_size": null,
            "pairDetails.0.currentDetails.pointB.shippingAddress.document_name": null,
          }
        } else {
          updateField = {
            "pairDetails.0.proposedDetails.pointB.isShippinGst": false,
            "pairDetails.0.proposedDetails.pointB.document_size": null,
            "pairDetails.0.proposedDetails.pointB.document_name": null
          }
        }
      }
      else if (refId.includes('-billing')) {
        updateField = {
          "pairDetails.0.currentDetails.billingAddress.isBillinGst": false,
          "pairDetails.0.currentDetails.billingAddress.document_size": null,
          "pairDetails.0.currentDetails.billingAddress.document_name": null
        };
      }/* else if (refId.includes('-PointB2')) {
              updateField = { isShippinGstB1: false };
          } else {
              updateField = { "pointDetails.$[].pointA.billing.isBillinGst": false };
          } */

      // Perform update
      const updatedDoc = await NewP2PQuote.findOneAndUpdate(
        { reqId },
        { $set: updateField },
        { new: true, upsert: true }
      );

      console.log("Updated Document:", updatedDoc);

      return res.status(200).json({ status: "success", message: "File deleted and record updated successfully" });
    } else {
      return res.status(200).json({ status: "error", message: "File not found" });
    }
  } catch (error) {
    console.error("Error deleting file:", error);
    return res.status(500).json({ status: "error", message: "Internal server error" });
  }
};

exports.createOrUpdate_Quote5 = async (req, res, next) => {
  try {
    const { reqId, pair1, pair2, pageTracker } = req.body;

    if (!reqId || reqId === 0) {
      return res.status(200).json({
        status: "Error",
        message: "reqId is required for updating an existing quote",
      });
    }

    const newPairDetails = [];
    if (pair1) {
      newPairDetails.push({
        type: "pair1",
        ...pair1,
      });
    }
    if (pair2) {
      newPairDetails.push({
        type: "pair2",
        ...pair2,
      });
    }

    const existingQuote = await NewP2PQuote.findOne({ reqId });
    if (!existingQuote) {
      return res.status(404).json({
        status: "Error",
        message: "reqId not found",
      });
    }

    const { totalOtc, totalArc, postData } = await calculatePricing5(
      newPairDetails,
      reqId
    );

    const updatedPairDetails = existingQuote.pairDetails.map((existingPair) => {
      const newPair = postData.find((pair) => pair.type === existingPair.type);

      if (newPair) {
        return {
          ...existingPair,
          pricingDetails: newPair.pricingDetails || {},
        };
      } else {
        const { pricingDetails, ...restOfPair } = existingPair;
        return restOfPair;
      }
    });

    const updatedQuote = await NewP2PQuote.findOneAndUpdate(
      { reqId },
      {
        pairDetails: updatedPairDetails,
        totalOtc,
        totalArc,
        totalPrice: totalArc + totalOtc,
        pageTracker: pageTracker || "modifyBand",
        updatedAt: new Date(),
      },
      { new: true }
    );

    if (!updatedQuote) {
      throw new Error("Failed to update data");
    }

    return res.status(200).json({
      status: "Success",
      data: updatedQuote,
    });
  } catch (error) {
    next(error);
  }
};
async function calculatePricing5(pairDetails, reqId) {
  const priceDetails = {};
  const postData = [];
  let totalOtc = 0;
  let totalArc = 0;

  const currentQuote = await NewP2PQuote.findOne({ reqId });
  if (!currentQuote) {
    throw new Error("Quote not found with provided reqId");
  }

  for (const pair of pairDetails) {
    const { pricingDeatils, type } = pair;
    const currentPair = currentQuote.pairDetails.find((p) => p.type === type);

    const provider = currentPair?.currentDetails?.provider;
    const requiredBandwidth = currentPair?.currentDetails?.bandwidth;

    const distance = currentPair?.proposedDetails?.distance;
    const capexCharge = pricingDeatils?.capexCharge || 0;
    const opexCharge = pricingDeatils?.opexCharge || 0;

    if (provider && requiredBandwidth && distance) {
      const priceDocs = await db
        .collection("newprice")
        .find({
          provider,
          bandwidth: requiredBandwidth,
          distanceFrom: { $lte: distance },
          distanceTo: { $gte: distance },
        })
        .toArray();

      const modemChargesDoc = await Modemcharges.findOne();
      const modemCharges = modemChargesDoc?.modemCharges || 4000;

      let pairOtc = 0;
      let pairArc = 0;

      priceDocs.forEach((doc) => {
        pairOtc += doc.otc || 0;
        pairArc += doc.arc || 0;
      });

      const totalPairOtc = pairOtc + capexCharge + modemCharges;
      const totalPairArc = pairArc + opexCharge;

      totalOtc += totalPairOtc;
      totalArc += totalPairArc;

      postData.push({
        ...pair,
        pricingDetails: {
          totalOTC: totalPairOtc,
          totalARC: totalPairArc,
          Router_otc: modemCharges,
          Router_arc: 0,
          modemCharges,
          pointA: {
            otc: pairOtc / 2 + capexCharge / 2,
            arc: pairArc / 2 + opexCharge / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
          pointB: {
            otc: pairOtc / 2 + capexCharge / 2,
            arc: pairArc / 2 + opexCharge / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
        },
      });

      priceDetails[type] = {
        totalOTC: totalPairOtc,
        totalARC: totalPairArc,
        Router_otc: modemCharges,
        Router_arc: 0,
        modemCharges,
        pointA: {
          otc: pairOtc / 2 + capexCharge / 2,
          arc: pairArc / 2 + opexCharge / 2,
          capexCharge: capexCharge / 2,
          opexCharge: opexCharge / 2,
        },
        pointB: {
          otc: pairOtc / 2 + capexCharge / 2,
          arc: pairArc / 2 + opexCharge / 2,
          capexCharge: capexCharge / 2,
          opexCharge: opexCharge / 2,
        },
      };
    }
  }

  return { totalOtc, totalArc, postData };
}

exports.addressPricingBoth = async (req, res, next) => {
  try {
    const {
      //reqId,
      refId,
      pair1,
      pair2,
      pageTracker,
      quoteType,
      provisionType,
      billingPattern,
      pointALinkId,
    } = req.body;

    // const { refId } = req.body;
    const quoteref = await NewP2PQuote.findOne({ _id: refId });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const originalId = await NewP2PQuote.findOne({ _id: refId });
    console.log("originalId", originalId.pairDetails[0].currentDetails.pointALinkId, originalId._id)
    console.log("pointALinkId", pointALinkId)
    console.log("refId", refId)
    if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId) {
      return res
        .status(200)
        .send({ status: "Error", message: "The customer's Request ID does not match the request" });
    } else {
      const quote = await NewP2PQuote.findOne({ _id: refId });
      if (
        quote.status === "DRAFT" ||
        quote.status === "Draft" ||
        quote.status === "Awaiting Signature"
      ) {
        const { reqId } = quoteref;
        const existingQuote = await NewP2PQuote.findOne({ reqId });
        if (!existingQuote) {
          return res.status(404).json({
            status: "Error",
            message: "reqId not found",
          });
        }
        const newPairDetails = [];
        if (pair1) {
          newPairDetails.push({
            type: "pair1",
            provisionType,
            billingPattern,
            proposedDetails: pair1.proposedDetails,
            pricingDetails: pair1.pricingDetails,
          });
        }
        if (pair2) {
          newPairDetails.push({
            type: "pair2",
            provisionType,
            billingPattern,
            proposedDetails: pair2.proposedDetails,
            pricingDetails: pair2.pricingDetails,
          });
        }

        const { totalOtc, totalArc, postData } = await calculatePricingBoth(
          newPairDetails,
          reqId,
          existingQuote.ebsAccountNo
        );

        const updatedPairDetails = existingQuote.pairDetails.map((existingPair) => {
          const newPair = postData.find((pair) => pair.type === existingPair.type);

          if (newPair) {
            return {
              ...existingPair,
              billingPattern: newPair.billingPattern || existingPair.billingPattern,
              provisionType: newPair.provisionType || existingPair.provisionType,
              proposedDetails: {
                ...existingPair.proposedDetails,
                ...newPair.proposedDetails,
              },
              pricingDetails: newPair.pricingDetails || {},
            };
          }
          return existingPair;
        });

        const updatedQuote = await NewP2PQuote.findOneAndUpdate(
          { reqId },
          {
            pairDetails: updatedPairDetails,
            totalOtc,
            totalArc,
            totalPrice: totalArc + totalOtc,
            pageTracker: pageTracker || "addressPricingBoth",
            quoteType: quoteType || "modifyBoth",
            updatedAt: new Date(),
          },
          { new: true }
        );

        if (!updatedQuote) {
          throw new Error("Failed to update data");
        }
        /* if (
          existingQuote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
          existingQuote?.pairDetails[0].currentDetails.pointB.isSelected === true
        ) {
          const data = await erpAddress(
            req,
            existingQuote.pairDetails[0].proposedDetails.pointA,
            existingQuote.ebsAccountNo,
            reqId
          );
          const data1 = await erpAddressb(
            req,
            existingQuote.pairDetails[0].proposedDetails.pointB,
            existingQuote.ebsAccountNo,
            reqId
          );
        } else if (
          existingQuote?.pairDetails[0].currentDetails.pointA.isSelected === true
        ) {
          const data = await erpAddress(
            req,
            existingQuote.pairDetails[0].proposedDetails.pointA,
            existingQuote.ebsAccountNo,
            reqId
          );
        } else if (
          existingQuote?.pairDetails[0].currentDetails.pointB.isSelected === true
        ) {
          const data1 = await erpAddressb(
            req,
            existingQuote.pairDetails[0].proposedDetails.pointB,
            existingQuote.ebsAccountNo,
            reqId
          );
        }
        //quote = await NewP2PQuote.findOne({reqId:reqId})
        await billAdressFind(
          req,
          reqId,
          existingQuote.ebsAccountNo,
          existingQuote.pairDetails[0].currentDetails.pointALinkId
        ); */

        return res.status(200).json({
          status: "Success",
          data: updatedQuote,
        });
      } else {
        return res
          .status(200)
          .send({ status: "Error", message: "Your document has already been signed." });
      }
    }
  } catch (error) {
    console.error("Error updating quote:", error);
    next(error);
  }
};

async function calculatePricingBoth(pairDetails, reqId, ebsAccountNo) {
  const priceDetails = {};
  const postData = [];
  let totalOtc = 0;
  let totalArc = 0;

  const currentQuote = await NewP2PQuote.findOne({ reqId });
  if (!currentQuote) {
    throw new Error("Quote not found with provided reqId");
  }

  for (const pair of pairDetails) {
    const { proposedDetails, currentDetails, type } = pair;
    const currentPair = currentQuote.pairDetails.find((p) => p.type === type);

    const provider = proposedDetails?.provider;
    const currentBandwidth = currentPair?.currentDetails?.bandwidth;
    const requiredBandwidth = proposedDetails?.requiredBandwidth;
    const distance = currentPair?.proposedDetails?.distance;
    const capexCharge = proposedDetails?.capexCharge || 0;
    const opexCharge = proposedDetails?.opexCharge || 0;

    //const requiredBandwidth = currentPair?.currentDetails?.bandwidth;

    console.log("bandwidth current", currentBandwidth);
    console.log("bandwidth reqqired", requiredBandwidth);

    let provisionType = "";
    if (requiredBandwidth > currentBandwidth) {
      provisionType = "Shift-Upgrade";
    } else if (requiredBandwidth < currentBandwidth) {
      provisionType = "Shift-Downgrade";
    } else {
      provisionType = "No Change";
    }

    console.log("pricedata", provider, requiredBandwidth, distance)
    if (provider && requiredBandwidth && distance) {
      const priceDocs = await db
        .collection("newprice")
        .find({
          provider,
          bandwidth: requiredBandwidth,
          distanceFrom: { $lte: distance },
          distanceTo: { $gte: distance },
        })
        .toArray();
      console.log("priceDocs", priceDocs)
      const modemChargesDoc = await Modemcharges.findOne();
      /* const modemCharges = modemChargesDoc?.modemCharges || 4000;

      let pairOtc = 0;
      let pairArc = 0;
      let bwmodemotcArc = 0;

      priceDocs.forEach((doc) => {
        pairOtc += doc.otc || 0;
        pairArc += doc.arc || 0;
        bwmodemotcArc += doc.modemCharges || 0;
      }); */
      ///start
      let pairOtc = 0;
      let pairArc = 0;
      let bwmodemotcArc = 0;
      let modemCharges = 0
      let capexCharge = 0
      let opexCharge = 0
      let router = 0
      if (ebsAccountNo === "647190") {
        priceDocs.forEach((doc) => {
          pairOtc /*+=  doc.otc ||*/ = 0;
          pairArc /* +=  doc.arc */ = 2;
          /* bwmodemotcArc += */ doc.modemCharges || 0;
        });
        /* modemChargesDoc?. */modemCharges = 0;
         /* proposedDetails?. */capexCharge = 0;
         /* proposedDetails?. */opexCharge = 0;
        router = 0
      }
      else {
        priceDocs.forEach((doc) => {
          pairOtc += doc.otc || 0;
          pairArc += doc.arc || 0;
          bwmodemotcArc += doc.modemCharges || 0;
        });
        if (proposedDetails?.router_type) {
          let routerData
          if (proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)") {
            routerData = await db.collection("newprice").findOne({ desc: "Router (CISCO 8200 with 3 years warranty)" });
          } else if (proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)") {
            routerData = await db.collection("newprice").findOne({ desc: "Router (CISCO C8300 with 3 years warranty)" });
          } else {
            console.log(`Unknown router type: ${proposedDetails?.router_type}`);
          }
          router = routerData.otc
        }
        modemCharges = modemChargesDoc?.modemCharges || 4000;
        capexCharge = proposedDetails?.capexCharge || 0;
        opexCharge = proposedDetails?.opexCharge || 0;
      }
      ///end
      let billingPattern =
        provider == "MTNL" || provider == "BSNL"
          ? "Annual in Advance"
          : "Quarterly in Advance";

      const totalPairOtc = pairOtc + capexCharge + modemCharges + router;
      const totalPairArc = pairArc + opexCharge + bwmodemotcArc;

      totalOtc += totalPairOtc;
      totalArc += totalPairArc;
      if (
        currentQuote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        currentQuote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        postData.push({
          ...pair,
          billingPattern,
          provisionType,
          pricingDetails: {
            totalOTC: totalPairOtc,
            totalARC: totalPairArc,
            Router_otc: modemCharges,
            Router_arc: 0,
            modemCharges,
            router: router,
            pointA: {
              otc: pairOtc / 2 + capexCharge / 2,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge: capexCharge / 2,
              opexCharge: opexCharge / 2,
            },
            pointB: {
              otc: pairOtc / 2 + capexCharge / 2,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge: capexCharge / 2,
              opexCharge: opexCharge / 2,
            },
          },
        });
        console.log(postData);

        // priceDetails[type] = {
        //   totalOTC: totalPairOtc,
        //   totalARC: totalPairArc,
        //   Router_otc: modemCharges,
        //   Router_arc: 0,
        //   modemCharges,
        //   pointA: {
        //     otc: pairOtc  / 2  + capexCharge  / 2 ,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: capexCharge  / 2 ,
        //     opexCharge: opexCharge / 2,
        //   },
        //   pointB: {
        //     otc:  pairOtc / 2 + capexCharge / 2 ,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge:  capexCharge / 2 ,
        //     opexCharge: opexCharge / 2,
        //   },
        // };
      } else if (currentQuote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
        postData.push({
          ...pair,
          billingPattern,
          provisionType,
          pricingDetails: {
            totalOTC: totalPairOtc,
            totalARC: totalPairArc,
            Router_otc: modemCharges,
            Router_arc: 0,
            modemCharges,
            router: router,
            pointA: {
              otc: pairOtc /* / 2 */ + capexCharge /* / 2 */,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge: capexCharge /* / 2 */,
              opexCharge: opexCharge / 2,
            },
            pointB: {
              otc: /* pairOtc / 2 + capexCharge / 2 */ 0,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge:/*  capexCharge / 2 */ 0,
              opexCharge: opexCharge / 2,
            },
          },
        });
        console.log(postData);

        // priceDetails[type] = {
        //   totalOTC: totalPairOtc,
        //   totalARC: totalPairArc,
        //   Router_otc: modemCharges,
        //   Router_arc: 0,
        //   modemCharges,
        //   pointA: {
        //     otc: pairOtc /* / 2 */ + capexCharge/*  / 2 */,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: capexCharge /* / 2 */,
        //     opexCharge: opexCharge / 2,
        //   },
        //   pointB: {
        //     otc: /* pairOtc / 2 + capexCharge / 2 */0,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: /* capexCharge / 2 */0,
        //     opexCharge: opexCharge / 2,
        //   },
        // };
      } else if (currentQuote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        postData.push({
          ...pair,
          billingPattern,
          provisionType,
          pricingDetails: {
            totalOTC: totalPairOtc,
            totalARC: totalPairArc,
            Router_otc: modemCharges,
            Router_arc: 0,
            modemCharges,
            router: router,
            pointA: {
              otc: /* pairOtc / 2 + capexCharge / 2 */0,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge:/*  capexCharge / 2 */0,
              opexCharge: opexCharge / 2,
            },
            pointB: {
              otc: pairOtc /* / 2 */ + capexCharge /* / 2 */,
              arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
              capexCharge: capexCharge /* / 2 */,
              opexCharge: opexCharge / 2,
            },
          },
        });
        console.log(postData);

        // priceDetails[type] = {
        //   totalOTC: totalPairOtc,
        //   totalARC: totalPairArc,
        //   Router_otc: modemCharges,
        //   Router_arc: 0,
        //   modemCharges,
        //   pointA: {
        //     otc: /* pairOtc / 2 + capexCharge / 2 */0,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: /* capexCharge / 2 */0,
        //     opexCharge: opexCharge / 2,
        //   },
        //   pointB: {
        //     otc: pairOtc/*  / 2 */ + capexCharge /* / 2 */,
        //     arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
        //     capexCharge: capexCharge /* / 2 */,
        //     opexCharge: opexCharge / 2,
        //   },
        // };
      }
      /* postData.push({
        ...pair,
        billingPattern,
        provisionType,
        pricingDetails: {
          totalOTC: totalPairOtc,
          totalARC: totalPairArc,
          Router_otc: modemCharges,
          Router_arc: 0,
          modemCharges,
          pointA: {
            otc: pairOtc / 2 + capexCharge / 2,
            arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
          pointB: {
            otc: pairOtc / 2 + capexCharge / 2,
            arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
            capexCharge: capexCharge / 2,
            opexCharge: opexCharge / 2,
          },
        },
      });
      console.log(postData);
    
      priceDetails[type] = {
        totalOTC: totalPairOtc,
        totalARC: totalPairArc,
        Router_otc: modemCharges,
        Router_arc: 0,
        modemCharges,
        pointA: {
          otc: pairOtc / 2 + capexCharge / 2,
          arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
          capexCharge: capexCharge / 2,
          opexCharge: opexCharge / 2,
        },
        pointB: {
          otc: pairOtc / 2 + capexCharge / 2,
          arc: pairArc / 2 + opexCharge / 2 + bwmodemotcArc / 2,
          capexCharge: capexCharge / 2,
          opexCharge: opexCharge / 2,
        },
      }; */
    }
  }

  return { totalOtc, totalArc, postData };
}

exports.post_new_erp_orders = async (reqId, req, res, next) => {
  try {
    if (!reqId) {
      throw `Missing Credential`;
    }

    let headersField;
    let headersField_router;
    let itemsField = [];
    let itemsField_router = [];
    let router_reqId;

    let orderDate = moment().format("DD-MMM-YYYY");
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      throw `reqId Not Found`;
    }

    let vasOtc1;
    let vasArc1;
    let vasOtc2;
    let vasArc2;
    // if (quote.routerCount !== 0) {
    //     let vasDetails = quote.vas_link[0].getVas;

    //     if (quote.routerCount == 1) {
    //         vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
    //     } else {
    //         let vasDetails1 = quote.vas_link[1].getVas;
    //         vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
    //         vasOtc2 = vasDetails1.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc2 = vasDetails1.map(item => item.arc).reduce((a, b) => a + b, 0);
    //     }
    // }

    //let poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
    headersField = {
      ID: reqId,
      OPPORTUNITY_ID: 500000123456789,
      QUOTE_ID: "OSPNSE-" + reqId,
      // ORDER_TYPE: "Change",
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
      SITECODE:
        quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "ORM",
    };
    if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      router_reqId = updatedReqIdDoc.reqId;
      const router_quote = await NewP2PQuote.findOneAndUpdate(
        { reqId },
        { $set: { router_reqId: router_reqId } },
        { new: true }
      );
      headersField_router = {
        ID: router_reqId,
        OPPORTUNITY_ID: 500000123456789,
        QUOTE_ID: "OSPNSE-" + reqId + "-H",
        // ORDER_TYPE: "Change",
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
        ORDER_TYPE: "New",
      };
      console.log("headersField_router", headersField_router);
    }
    let service_ref_line_id;

    let product = [];
    let product_router = [];
    if (quote.noOfLink == "single") {
      // Initialize bandwidth based on quoteType
      let bandwidth;

      if (quote.quoteType === "modifyBandwidth") {
        bandwidth = quote.pairDetails[0]?.proposedDetails?.requiredBandwidth;
      } else if (quote.quoteType === "modifyAddress") {
        bandwidth = quote.pairDetails[0]?.currentDetails?.bandwidth;
      }
      const pointA = {
        LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
        netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
        netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
        discountOtc: 0,
        discountArc: 0,
        bandwidth,
        linkType: quote.pairDetails[0]?.currentDetails?.linkType,
        linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
        discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
        discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
        shipToAddress:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,
        billToAddress: quote.billingAddress.billAddress82,
        shipSiteCode:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82.siteCode,
        billSiteCode: quote.billingAddress.billAddress82.siteCode,
        shipGstNo:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        OPG_ATTRIBUTE42: parseInt(
          quote.pairDetails[0]?.currentDetails.pointBLinkId
        ),
      };
      product.push(pointA);
      const pointB = {
        LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
        netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
        netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
        discountOtc: 0,
        discountArc: 0,
        bandwidth,
        linkType: quote.pairDetails[0]?.currentDetails?.linkType,
        linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
        discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
        discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
        shipToAddress:
          quote.pairDetails[0]?.currentDetails.pointB?.shippingAddress,
        billToAddress: quote.billingAddress.billAddress82,
        shipSiteCode:
          quote.pairDetails[0]?.currentDetails.pointB?.shippingAddress.siteCode,
        billSiteCode: quote.billingAddress.billAddress82.siteCode,
        shipGstNo:
          quote.pairDetails[0]?.currentDetails.pointA?.shippingAddress.gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        OPG_ATTRIBUTE42: parseInt(
          quote.pairDetails[0]?.currentDetails.pointALinkId
        ),
      };
      product.push(pointB);
      const router = {
        LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
        netOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
        netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
        discountOtc: 0,
        discountArc: 0,
        bandwidth,
        provider: quote.pairDetails[0]?.proposedDetails?.provider,
        linkType: quote.pairDetails[0]?.currentDetails?.linkType,
        linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
        discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
        discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
        shipToAddress:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,
        billToAddress: quote.billingAddress.billAddress425,
        shipSiteCode:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425.siteCode,
        billSiteCode: quote.billingAddress.billAddress425.siteCode,
        shipGstNo:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        desccc: quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
          ? "Router (CISCO 8200 with 3 years warranty)"
          : quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
            ? "Router (CISCO C8300 with 3 years warranty)"
            : "Router",
        ORG_ID: 425,
      };
      product.push(router), product_router.push(router);
      console.log("product_router", product_router);
      // router configuration charges
      const router_1 = {
        LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
        netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
        netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
        discountOtc: 0,
        discountArc: 0,
        bandwidth,
        linkType: quote.pairDetails[0]?.currentDetails?.linkType,
        linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
        discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
        discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
        shipToAddress:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,
        billToAddress: quote.billingAddress.billAddress425,
        shipSiteCode:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425.siteCode,
        billSiteCode: quote.billingAddress.billAddress425.siteCode,
        shipGstNo:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        desccc: "Member last mile Link Commissioning and router installation",
      };
      product.push(router_1);
    } else {
      const pointA = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink1,
        netArc: quote.bandwidthPriceValue.arcPointALink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_1)
      };
      product.push(pointA);
      const pointB = {
        // LINK_ID: parseInt(linkIdB_1),
        netOtc: quote.bandwidthPriceValue.otcPointBLink1,
        netArc: quote.bandwidthPriceValue.arcPointBLink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
        shipToAddress: quote.pointDetails[0].pointB[0],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[0].gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB);
      const pointA1 = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink2,
        netArc: quote.bandwidthPriceValue.arcPointALink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_2)
      };
      product.push(pointA1);
      const pointB1 = {
        // LINK_ID: parseInt(linkIdB_2),
        netOtc: quote.bandwidthPriceValue.otcPointBLink2,
        netArc: quote.bandwidthPriceValue.arcPointBLink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
        shipToAddress: quote.pointDetails[0].pointB[1],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[1].gst,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB1);

      if (quote.routerCount !== 0) {
        if (quote.routerCount == 1) {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[0].reqBandwidth
                    : quote.bandwidthDetails[0].serviceProvider
                  : quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[1].reqBandwidth
                    : quote.bandwidthDetails[1].serviceProvider,
              linkType:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkType,
              linkSpeed:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41:
                quote.routerPosition == 1 ? "Point A" : "Point B",
              MULTI_LINK_ID: quote.routerPosition == 1 ? "L1" : "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        } else {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[0].reqBandwidth
                  : quote.bandwidthDetails[0].serviceProvider,
              linkType: quote.bandwidthDetails[0].linkType,
              linkSpeed: quote.bandwidthDetails[0].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point A",
              MULTI_LINK_ID: "L1",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
          for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[1].reqBandwidth
                  : quote.bandwidthDetails[1].serviceProvider,
              linkType: quote.bandwidthDetails[1].linkType,
              linkSpeed: quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point B",
              MULTI_LINK_ID: "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        }
      }
    }
    console.log("product", product);
    console.log("product_router", product_router);
    let result1 = 0;
    let result2 = 0;

    product.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    product_router.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    let finalNumber = result1 + result2;
    const scodId = await networkDB
      .collection("reqids")
      .findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });
    // product = groupAndAlignByMultiLinkId(product)
    let SCOD_ID = scodId.reqId;
    let count = 1;
    for (const [i, data] of product.entries()) {
      /* let routerItemIdOt = data.desccc
                ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 1205466
                    : data.desccc === "Member last mile Link Commissioning and router installation"
                        ? 10913
                        : ""
                : ""; */
      let routerItemIdOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? 1205466
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? 830348
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? 10913
              : ""
        : "";

      /* let routerItemIdArc = data.desccc
          ? data.desccc === "Managed Services"
              ? 813282
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? 10518
                  : ""
          : ""; */
      let routerItemIdArc = data.desccc
        ? data.desccc === "Managed Services"
          ? 813282
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 10518
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 10518 // Assuming same AMC item ID for C8300 as C8200
              : ""
        : "";
      /*  let routerItemIdLink = data.desccc
           ? data.desccc === "Managed Services"
               ? 813289
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? 9470
                   : ""
           : ""; */
      let routerItemIdLink = data.desccc
        ? data.desccc === "Managed Services"
          ? 813289
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 9470
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 9470 // Assuming same link item ID for C8300 as C8200
              : ""
        : "";
      /* let routerItemNameOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "BBROUT000305"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "SAMSS-OT-INS"
                  : ""
          : ""; */
      let routerItemNameOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "BBROUT000305"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "BBSWIT000260"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "SAMSS-OT-INS"
              : ""
        : "";
      /*  let routerItemNameArc = data.desccc
           ? data.desccc === "Managed Services"
               ? "MANAGED NOC-RC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "AMCXX-RC-ROU"
                   : ""
           : ""; */
      let routerItemNameArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC-RC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-RC-ROU"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMCXX-RC-ROU"
              : ""
        : "";
      /* let routerItemNameLink = data.desccc
          ? data.desccc === "Managed Services"
              ? "MANAGED NOC"
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? "AMCXX-AMC"
                  : ""
          : ""; */
      let routerItemNameLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-AMC"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMCXX-AMC"
              : ""
        : "";

      /*  let routerItemDescLink = data.desccc
           ? data.desccc === "Managed Services"
               ? "Managed NOC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "Annual Maintenance Charges"
                   : ""
           : ""; */
      let routerItemDescLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Annual Maintenance Charges"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "Annual Maintenance Charges"
              : ""
        : "";

      /* let routerItemDescOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "Installation Charges"
                  : ""
          : ""; */
      let routerItemDescOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "Installation Charges"
              : ""
        : "";
      /*  let routerItemDescArc = data.desccc
           ? data.desccc === "Managed Services"
               ? "Recurring Charges for Managed NOC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "AMC Charges - Router"
                   : ""
           : ""; */
      let routerItemDescArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "Recurring Charges for Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC Charges - Router"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMC Charges - Router"
              : ""
        : "";

      /* let opgContextLink = data.desccc
          ? data.desccc === "Managed Services"
              ? "Managed NOC"
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? "AMC"
                  : ""
          : ""; */
      let opgContextLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMC"
              : ""
        : "";

      /* let opgContextOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "Product"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "Details"
                  : ""
          : ""; */
      let opgContextOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "Product"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "Product"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "Details"
              : ""
        : "";

      let orderType =
        data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
      let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
      let opgValue;

      // let loopCount = data.desccc ? 3 : 4;
      // let loopStart = data.desccc ? 1 : 0;
      let loopCount = 4;
      let loopStart = 0;
      if (data.desccc) {
        switch (data.desccc) {
          case "Member last mile Link Commissioning and router installation":
            loopCount = 3;
            loopStart = 2;
            break;
          /* case "Router (CISCO 8200 with 3 years warranty)":
          case "Router (CISCO C8300 with 3 years warranty)":
            loopCount = 2;
            loopStart = -1;
            break; */
          default:
            // Optional: handle cases where data.desccc does not match any case
            loopCount = 0;
            loopStart = 0;
            break;
        }
      }
      let LINK_ID = null
      for (let j = loopStart; j < loopCount; j++) {
        let billTo = data.billToAddress.siteUseId;
        let shipTo =
          data.shipToAddress.siteUseId || data.shipToAddress.shipToId;

        if (j == -1) {
          sPoint = i * 2 + 2;
          link = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)") ? "PRODUCT" : "OT";
          service_ref_line_id = null;
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            LINK_ID = parseInt(data.LINK_ID)
          } else {
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            LINK_ID = parseInt(data.LINK_ID)
          }
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.netOtc
              : 0;
          DISCOUNT =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountOtc
              : "0.0";
          NET_PRICE =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountIncludesOtc
              : 0;
          NET_AMOUNT =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountIncludesOtc
              : 0;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.postalCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          //(LINK_ID = parseInt(data.LINK_ID));
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 0) {
          sPoint = i * 2 + 1;
          link = "LINK";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
          // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
          ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescLink
            : "Other ISP Links";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = "0.0";
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          //OPG_FORM_CONTEXT = "Not Applicable";
          //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "AMC";
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            OPG_FORM_CONTEXT = "AMC";
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            LINK_ID = parseInt(data.LINK_ID)
          } else {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            LINK_ID = parseInt(data.LINK_ID)
          }
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst),
            (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
          //LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 1) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = SCOD_ID - 1;
          tempRef = SCOD_ID - 1;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
          // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
          ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
          ACTIVITY = quote.pairDetails[0]?.provisionType;
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescArc
            : "Other ISP Links-Recurring charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = data.netArc;
          DISCOUNT = data.discountArc;
          NET_PRICE = data.discountIncludesArc;
          NET_AMOUNT = data.discountIncludesArc;
          //OPG_FORM_CONTEXT = "Not Applicable";
          //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            OPG_FORM_CONTEXT = "Other ISP";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          } else {
            OPG_FORM_CONTEXT = "Other ISP";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          }
          SCLA_LINE_ID = `${sPoint}.1.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 2) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "LINK"
              : "OT";
          service_ref_line_id = null;
          ACTIVITY = quote.pairDetails[0]?.provisionType,
            BUSINESS_LINE = "Telecom";
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
          ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Other ISP Links-One Time charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.netOtc;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "0.0"
              : data.discountOtc;
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 3) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = tempRef;
          ACTIVITY = quote.pairDetails[0]?.provisionType;
          BUSINESS_LINE = "Telecom";
          INVENTORY_ITEM_ID = 813272;
          ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
          ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = 0;
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.2`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        const opg15_valu = quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" ? "Router (CISCO 8200 with 3 years warranty)" : quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)" ? "Router (CISCO C8300 with 3 years warranty)" : null
        if (!data.desccc) {
          opgValue = {
            OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
            OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
            OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
            OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
            OPG_ATTRIBUTE8: `Open`,
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36: j == 2 ? quote.billingPattern : null,
            // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40: j == 1 ? quote.pairDetails[0]?.provisionType : null,
            OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
            OPG_ATTRIBUTE28: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
            OPG_ATTRIBUTE15: opg15_valu
          };

        }
        if (OPG_FORM_CONTEXT == 'Product') {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE25: "Available",
            OPG_ATTRIBUTE26: "NA",
            OPG_ATTRIBUTE27: "Direct Sales",
            OPG_ATTRIBUTE1: "Sale",
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE50: "Invoice",
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (OPG_FORM_CONTEXT == "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        if (OPG_FORM_CONTEXT == 'AMC') {
          opgValue = {
            OPG_ATTRIBUTE1: "CONSNT",
            OPG_ATTRIBUTE2: "Router",
            OPG_ATTRIBUTE3: "na",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE50: "Invoice",
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (OPG_FORM_CONTEXT == 'Managed NOC') {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE7: "Router",
            OPG_ATTRIBUTE14: "Configuration and Hardware Management",
            OPG_ATTRIBUTE11: "Yes",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "Annual in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Other ISP") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        itemsField.push({
          SCOD_ID: SCOD_ID++,
          //SCQH_ID: reqId,
          ...(link === "RC" && (data.desccc === "Router (CISCO 8200 with 3 years warranty)" || data.desccc === "Router (CISCO C8300 with 3 years warranty)")
            ? { SCQH_ID: `${reqId}-H` }
            : { SCQH_ID: reqId }
          ),
          SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
          ITEM_TYPE: link,
          SCLA_LINE_NO: 1,
          SCLA_LINE_DEC: count,
          BATCH_ID: reqId,
          INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
          ITEM: ITEM,
          ITEM_DESCRIPTION: ITEM_DESCRIPTION,
          QUANTITY: 1,
          LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
          DISCOUNT: "0.0",
          NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
          NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
          ORDER_TYPE: orderType,
          ORDER_TYPE_ID: ORDER_TYPE_ID,
          SERVICE_REF_LINE_ID: service_ref_line_id,
          CONTRACT_PERIOD: 1,
          SHIP_SITE_CODE: SHIP_SITE_CODE,
          BILL_SITECODE: BILL_SITECODE,
          BILL_ADDRESS1: BILL_ADDRESS1,
          BILL_ADDRESS2: BILL_ADDRESS2,
          BILL_ADDRESS3: BILL_ADDRESS3,
          BILL_CITY: BILL_CITY,
          BILL_STATE: BILL_STATE,
          BILL_REGION: "East",
          BILL_PIN: BILL_PIN,
          BILL_TO_ID: billTo,
          SHIP_TO_ID: shipTo,
          SHIP_ADDRESS1: SHIP_ADDRESS1,
          SHIP_ADDRESS2: SHIP_ADDRESS2,
          SHIP_ADDRESS3: SHIP_ADDRESS3,
          SHIP_CITY: SHIP_CITY,
          SHIP_STATE: SHIP_STATE,
          SHIP_REGION: "East",
          SHIP_PIN: SHIP_PIN,
          BU: "NULL",
          BUSINESS_LINE: BUSINESS_LINE,
          OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
          // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
          ACTIVITY: ACTIVITY,
          ...(LINK_ID && { LINK_ID: LINK_ID }),
          // LINK_ID: LINK_ID,
          OPG_CONTEXT: OPG_FORM_CONTEXT,
          BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
          SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
          ORG_ID: ORG_ID,
          MODEL_TYPE: "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
          ...opgValue,
        });
        count++;
      }
    }
    if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
      console.log("product_router1111")
      let count = 1;
      for (const [i, data] of product_router.entries()) {
        /* let routerItemIdOt = data.desccc
                  ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                      ? 1205466
                      : data.desccc === "Member last mile Link Commissioning and router installation"
                          ? 10913
                          : ""
                  : ""; */
        let routerItemIdOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 1205466
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 830348
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? 10913
                : ""
          : "";

        /* let routerItemIdArc = data.desccc
            ? data.desccc === "Managed Services"
                ? 813282
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 10518
                    : ""
            : ""; */
        let routerItemIdArc = data.desccc
          ? data.desccc === "Managed Services"
            ? 813282
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? 10518
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? 10518 // Assuming same AMC item ID for C8300 as C8200
                : ""
          : "";
        /*  let routerItemIdLink = data.desccc
            ? data.desccc === "Managed Services"
                ? 813289
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 9470
                    : ""
            : ""; */
        let routerItemIdLink = data.desccc
          ? data.desccc === "Managed Services"
            ? 813289
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? 9470
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? 9470 // Assuming same link item ID for C8300 as C8200
                : ""
          : "";
        /* let routerItemNameOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "BBROUT000305"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "SAMSS-OT-INS"
                    : ""
            : ""; */
        let routerItemNameOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "BBROUT000305"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "BBSWIT000260"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "SAMSS-OT-INS"
                : ""
          : "";
        /*  let routerItemNameArc = data.desccc
            ? data.desccc === "Managed Services"
                ? "MANAGED NOC-RC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMCXX-RC-ROU"
                    : ""
            : ""; */
        let routerItemNameArc = data.desccc
          ? data.desccc === "Managed Services"
            ? "MANAGED NOC-RC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMCXX-RC-ROU"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMCXX-RC-ROU"
                : ""
          : "";
        /* let routerItemNameLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "MANAGED NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMCXX-AMC"
                    : ""
            : ""; */
        let routerItemNameLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "MANAGED NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMCXX-AMC"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMCXX-AMC"
                : ""
          : "";

        /*  let routerItemDescLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "Annual Maintenance Charges"
                    : ""
            : ""; */
        let routerItemDescLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "Annual Maintenance Charges"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "Annual Maintenance Charges"
                : ""
          : "";

        /* let routerItemDescOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "Installation Charges"
                    : ""
            : ""; */
        let routerItemDescOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "Installation Charges"
                : ""
          : "";
        /*  let routerItemDescArc = data.desccc
            ? data.desccc === "Managed Services"
                ? "Recurring Charges for Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMC Charges - Router"
                    : ""
            : ""; */
        let routerItemDescArc = data.desccc
          ? data.desccc === "Managed Services"
            ? "Recurring Charges for Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMC Charges - Router"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMC Charges - Router"
                : ""
          : "";

        /* let opgContextLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMC"
                    : ""
            : ""; */
        let opgContextLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMC"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMC"
                : ""
          : "";

        /* let opgContextOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "Product"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "Details"
                    : ""
            : ""; */
        let opgContextOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Product"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "Product"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "Details"
                : ""
          : "";

        let orderType =
          data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
        let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
        let opgValue;

        // let loopCount = data.desccc ? 3 : 4;
        // let loopStart = data.desccc ? 1 : 0;
        let loopCount = 1;
        let loopStart = 0;
        if (data.desccc) {
          switch (data.desccc) {
            case "Router (CISCO 8200 with 3 years warranty)":
            case "Router (CISCO C8300 with 3 years warranty)":
              loopCount = 2;
              loopStart = -1;
              break;
          }
        }
        let LINK_ID = null
        for (let j = loopStart; j < loopCount; j++) {
          let billTo = data.billToAddress.siteUseId;
          let shipTo =
            data.shipToAddress.siteUseId || data.shipToAddress.shipToId;

          if (j == -1) {
            sPoint = i * 2 + 2;
            link = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)") ? "PRODUCT" : "OT";
            service_ref_line_id = null;
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
              LINK_ID = parseInt(data.LINK_ID)
            } else {
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
              LINK_ID = parseInt(data.LINK_ID)
            }
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
            ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescOt
              : "Onetime Charges for Point To Point";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.netOtc
                : 0;
            DISCOUNT =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountOtc
                : "0.0";
            NET_PRICE =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountIncludesOtc
                : 0;
            NET_AMOUNT =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountIncludesOtc
                : 0;
            OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.postalCode || data.shipToAddress.pincode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            //(LINK_ID = parseInt(data.LINK_ID));
            // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 0) {
            sPoint = i * 2 + 1;
            link = "LINK";
            service_ref_line_id = null;
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
            // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
            ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescLink
              : "Other ISP Links";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = 0;
            DISCOUNT = "0.0";
            NET_PRICE = 0;
            NET_AMOUNT = 0;
            //OPG_FORM_CONTEXT = "Not Applicable";
            //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "AMC";
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              OPG_FORM_CONTEXT = "AMC";
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
              LINK_ID = parseInt(data.LINK_ID)
            } else {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
              LINK_ID = parseInt(data.LINK_ID)
            }
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst),
              (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
            //LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 1) {
            sPoint = i * 2 + 1;
            link = "RC";
            service_ref_line_id = SCOD_ID - 1;
            tempRef = SCOD_ID - 1;
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
            // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
            ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescArc
              : "Other ISP Links-Recurring charges";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = data.netArc;
            DISCOUNT = data.discountArc;
            NET_PRICE = data.discountIncludesArc;
            NET_AMOUNT = data.discountIncludesArc;
            //OPG_FORM_CONTEXT = "Not Applicable";
            //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              OPG_FORM_CONTEXT = "Other ISP";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            } else {
              OPG_FORM_CONTEXT = "Other ISP";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            }
            SCLA_LINE_ID = `${sPoint}.1.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 2) {
            sPoint = i * 2 + 2;
            link =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? "LINK"
                : "OT";
            service_ref_line_id = null;
            ACTIVITY = quote.pairDetails[0]?.provisionType,
              BUSINESS_LINE = "Telecom";
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
            // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
            ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescOt
              : "Other ISP Links-One Time charges";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.netOtc;
            DISCOUNT =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? "0.0"
                : data.discountOtc;
            NET_PRICE =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.discountIncludesOtc;
            NET_AMOUNT =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.discountIncludesOtc;
            OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 3) {
            sPoint = i * 2 + 1;
            link = "RC";
            service_ref_line_id = tempRef;
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            INVENTORY_ITEM_ID = 813272;
            ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
            ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = 0;
            DISCOUNT = 0;
            NET_PRICE = 0;
            NET_AMOUNT = 0;
            OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
            SCLA_LINE_ID = `${sPoint}.1.2`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          const opg15_valu = quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" ? "Router (CISCO 8200 with 3 years warranty)" : quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)" ? "Router (CISCO C8300 with 3 years warranty)" : null
          if (!data.desccc) {
            opgValue = {
              OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
              OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
              OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
              OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
              OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
              OPG_ATTRIBUTE8: `Open`,
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE36: j == 2 ? quote.billingPattern : null,
              // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
              OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE40:
                j == 1 ? quote.pairDetails[0]?.provisionType : null,
              OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
              OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
              OPG_ATTRIBUTE28: j == 1 ? data.bandwidth : null,
              OPG_ATTRIBUTE47: `5 Years`,
              OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
              OPG_ATTRIBUTE15: opg15_valu
            };

          }
          if (OPG_FORM_CONTEXT == 'Product') {
            opgValue = {
              OPG_ATTRIBUTE40: "New-Link",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE25: "Available",
              OPG_ATTRIBUTE26: "NA",
              OPG_ATTRIBUTE27: "Direct Sales",
              OPG_ATTRIBUTE1: "Sale",
              OPG_ATTRIBUTE36: "100% in Advance",
              OPG_ATTRIBUTE50: "Invoice",
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (OPG_FORM_CONTEXT == "Details") {
            opgValue = {
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "100% Against Installation",
              OPG_ATTRIBUTE1: "NA",
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          if (OPG_FORM_CONTEXT == 'AMC') {
            opgValue = {
              OPG_ATTRIBUTE1: "CONSNT",
              OPG_ATTRIBUTE2: "Router",
              OPG_ATTRIBUTE3: "na",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "100% in Advance",
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE50: "Invoice",
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (OPG_FORM_CONTEXT == 'Managed NOC') {
            opgValue = {
              OPG_ATTRIBUTE40: "New-Link",
              OPG_ATTRIBUTE7: "Router",
              OPG_ATTRIBUTE14: "Configuration and Hardware Management",
              OPG_ATTRIBUTE11: "Yes",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "Annual in Advance",
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE47: `5 Years`,
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (
            (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
            ITEM == "LASTMILE-RC"
          ) {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          if (
            (data.desccc && OPG_FORM_CONTEXT == "Other ISP") ||
            ITEM == "LASTMILE-RC"
          ) {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          itemsField_router.push({
            SCOD_ID: SCOD_ID++,
            //SCQH_ID: reqId,
            ...(link === "RC" && (data.desccc === "Router (CISCO 8200 with 3 years warranty)" || data.desccc === "Router (CISCO C8300 with 3 years warranty)")
              ? { SCQH_ID: `${router_reqId}-H` }
              : { SCQH_ID: router_reqId }
            ),
            SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
            ITEM_TYPE: link,
            SCLA_LINE_NO: 1,
            SCLA_LINE_DEC: count,
            BATCH_ID: router_reqId,
            INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
            ITEM: ITEM,
            ITEM_DESCRIPTION: ITEM_DESCRIPTION,
            QUANTITY: 1,
            LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
            DISCOUNT: "0.0",
            NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
            NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
            ORDER_TYPE: orderType,
            ORDER_TYPE_ID: ORDER_TYPE_ID,
            SERVICE_REF_LINE_ID: service_ref_line_id,
            CONTRACT_PERIOD: 1,
            SHIP_SITE_CODE: SHIP_SITE_CODE,
            BILL_SITECODE: BILL_SITECODE,
            BILL_ADDRESS1: BILL_ADDRESS1,
            BILL_ADDRESS2: BILL_ADDRESS2,
            BILL_ADDRESS3: BILL_ADDRESS3,
            BILL_CITY: BILL_CITY,
            BILL_STATE: BILL_STATE,
            BILL_REGION: "East",
            BILL_PIN: BILL_PIN,
            BILL_TO_ID: billTo,
            SHIP_TO_ID: shipTo,
            SHIP_ADDRESS1: SHIP_ADDRESS1,
            SHIP_ADDRESS2: SHIP_ADDRESS2,
            SHIP_ADDRESS3: SHIP_ADDRESS3,
            SHIP_CITY: SHIP_CITY,
            SHIP_STATE: SHIP_STATE,
            SHIP_REGION: "East",
            SHIP_PIN: SHIP_PIN,
            BU: "NULL",
            BUSINESS_LINE: BUSINESS_LINE,
            OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
            // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
            ACTIVITY: ACTIVITY,
            ...(LINK_ID && { LINK_ID: LINK_ID }),
            // LINK_ID: LINK_ID,
            OPG_CONTEXT: OPG_FORM_CONTEXT,
            BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
            SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
            ORG_ID: ORG_ID,
            MODEL_TYPE: "OSP-P2P",
            MULTI_LINK_ID: data.MULTI_LINK_ID,
            FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
            ...opgValue,
          });
          count++;
        }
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
      product: "NSE-modifyBandwidth",
      erpJson: { HEADER: headersField, ITEMS: itemsField },
    });
    console.log("erpPush", erpPush);
    try {
      const postERP = await axios.post(
        process.env.POSTERP_URL,
        { HEADER: headersField, ITEMS: itemsField },
        configDatas,
        { httpsAgent }
      );
      console.log(postERP, "postERP");
      console.log({ HEADER: headersField, ITEMS: itemsField });
      console.log("postERP.data?.STATUS", postERP.data?.STATUS);
      if (postERP.data?.STATUS === "S") {
        if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
          const erpPush_router = await db.collection("erporderjsons").insertOne({
            reqId: router_reqId,
            product: "NSE-modifyBandwidth",
            erpJson: { HEADER: headersField_router, ITEMS: itemsField_router },
          });
          console.log("erpPush_router", erpPush_router);
          const postERP_router = await axios.post(
            process.env.POSTERP_URL,
            { HEADER: headersField_router, ITEMS: itemsField_router },
            configDatas,
            { httpsAgent }
          )
          console.log(postERP_router, "postERP_router");
          console.log({ HEADER: headersField_router, ITEMS: itemsField_router });
          return postERP_router.data;
        }
      }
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

exports.blob = async (req, res, next) => {
  const { reqId } = req.body;
  try {
    const quote = await NewP2PQuote.findOne({ reqId: reqId });
    const dbConfig = {
      user: process.env.ORACAL_USERNAME,
      password: process.env.ORACAL_PASSWORD,
      connectString: process.env.ORACAL_CONNECTIONSTRING,
    };
    const oracalDb = await oracledb.getConnection(dbConfig);
    // const pdfPath = `${appRoot}/uploads/po/1000.pdf`
    // const data1 = await increasePdfSize(pdfPath, 5000);
    // console.log(oracalDb,
    //   reqID,
    //   pdfPath,
    //   "PtoPModify-SO")
    // const insertData = await insertFileAttachment(
    //   oracalDb,
    //   reqID,
    //   data1,
    //   "PtoPModify-SO"
    // );
    // console.log(insertData, "!!");
    let linkIdList = [
      `'${quote.pairDetails[0]?.currentDetails.pointALinkId}'`,
      `'${quote.pairDetails[0]?.currentDetails.pointBLinkId}'`,
    ];
    // let linkIdList = [`'123'`, `'${quote.pairDetails[0]?.currentDetails.pointBLinkId}'`]
    console.log(linkIdList);
    console.log(
      `SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdList}) AND CONTRACT_STATUS='ACTIVE'`
    );
    const dataCount = `SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdList}) AND CONTRACT_STATUS='ACTIVE'`;
    const hasData = await oracalDb.execute(dataCount, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const data = hasData.rows[0];
    console.log(data);
    if (data.DATACOUNT > 2) {
      console.log("first");
    } else {
      console.log("second");
    }
    res.send({ status: "Success", data: data.DATACOUNT });
  } catch (error) {
    next(error);
  }
};

exports.post_new_erp_orders_testing = async (req, res, next) => {
  try {
    let { reqId } = req.body;
    if (!reqId) {
      throw `Missing Credential`;
    }

    let headersField;
    let headersField_router;
    let itemsField = [];
    let itemsField_router = [];
    let router_reqId;

    let orderDate = moment().format("DD-MMM-YYYY");
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      throw `reqId Not Found`;
    }

    let vasOtc1;
    let vasArc1;
    let vasOtc2;
    let vasArc2;
    // if (quote.routerCount !== 0) {
    //     let vasDetails = quote.vas_link[0].getVas;

    //     if (quote.routerCount == 1) {
    //         vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
    //     } else {
    //         let vasDetails1 = quote.vas_link[1].getVas;
    //         vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
    //         vasOtc2 = vasDetails1.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc2 = vasDetails1.map(item => item.arc).reduce((a, b) => a + b, 0);
    //     }
    // }

    //let poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
    headersField = {
      ID: reqId,
      OPPORTUNITY_ID: 500000123456789,
      QUOTE_ID: "OSPNSE-" + reqId,
      // ORDER_TYPE: "Change",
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
      SITECODE:
        quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "ORM",
    };
    if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      router_reqId = updatedReqIdDoc.reqId;
      const router_quote = await NewP2PQuote.findOneAndUpdate(
        { reqId },
        { $set: { router_reqId: router_reqId } },
        { new: true }
      );
      headersField_router = {
        ID: router_reqId,
        OPPORTUNITY_ID: 500000123456789,
        QUOTE_ID: "OSPNSE-" + reqId + "-H",
        // ORDER_TYPE: "Change",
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
        ORDER_TYPE: "New",
      };
      console.log("headersField_router", headersField_router);
    }
    let service_ref_line_id;

    let product = [];
    let product_router = [];
    if (quote.noOfLink == "single") {
      // Initialize bandwidth based on quoteType
      let bandwidth;

      if (quote.quoteType === "modifyBandwidth") {
        bandwidth = quote.pairDetails[0]?.proposedDetails?.requiredBandwidth;
      } else if (quote.quoteType === "modifyAddress") {
        bandwidth = quote.pairDetails[0]?.currentDetails?.bandwidth;
      }
      const pointA = {
        LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
        netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
        netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
        discountOtc: 0,
        discountArc: 0,
        bandwidth,
        linkType: quote.pairDetails[0]?.currentDetails?.linkType,
        linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
        serviceProvider: quote.pairDetails[0]?.proposedDetails?.provider,
        discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
        discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
        shipToAddress:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,
        billToAddress: quote.billingAddress.billAddress82,
        shipSiteCode:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82.siteCode,
        billSiteCode: quote.billingAddress.billAddress82.siteCode,
        shipGstNo:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        OPG_ATTRIBUTE42: parseInt(
          quote.pairDetails[0]?.currentDetails.pointBLinkId
        ),
      };
      product.push(pointA);
      const pointB = {
        LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
        netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
        netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
        discountOtc: 0,
        discountArc: 0,
        bandwidth,
        linkType: quote.pairDetails[0]?.currentDetails?.linkType,
        linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
        serviceProvider: quote.pairDetails[0]?.proposedDetails?.provider,
        discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
        discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
        shipToAddress:
          quote.pairDetails[0]?.currentDetails.pointB?.shippingAddress,
        billToAddress: quote.billingAddress.billAddress82,
        shipSiteCode:
          quote.pairDetails[0]?.currentDetails.pointB?.shippingAddress.siteCode,
        billSiteCode: quote.billingAddress.billAddress82.siteCode,
        shipGstNo:
          quote.pairDetails[0]?.currentDetails.pointA?.shippingAddress.gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        OPG_ATTRIBUTE42: parseInt(
          quote.pairDetails[0]?.currentDetails.pointALinkId
        ),
      };
      product.push(pointB);
      const router = {
        LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
        netOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
        netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
        discountOtc: 0,
        discountArc: 0,
        bandwidth,
        provider: quote.pairDetails[0]?.proposedDetails?.provider,
        linkType: quote.pairDetails[0]?.currentDetails?.linkType,
        linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
        //serviceProvider: quote.pairDetails[0]?.proposedDetails?.provider,
        discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
        discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
        shipToAddress:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,
        billToAddress: quote.billingAddress.billAddress425,
        shipSiteCode:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425.siteCode,
        billSiteCode: quote.billingAddress.billAddress425.siteCode,
        shipGstNo:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        desccc: quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
          ? "Router (CISCO 8200 with 3 years warranty)"
          : quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
            ? "Router (CISCO C8300 with 3 years warranty)"
            : "Router",
        ORG_ID: 425,
      };
      product.push(router), product_router.push(router);
      console.log("product_router", product_router);
      // router configuration charges
      const router_1 = {
        LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
        netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
        netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
        discountOtc: 0,
        discountArc: 0,
        bandwidth,
        linkType: quote.pairDetails[0]?.currentDetails?.linkType,
        linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
        //serviceProvider: quote.pairDetails[0]?.proposedDetails?.provider,
        discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
        discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
        shipToAddress:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,
        billToAddress: quote.billingAddress.billAddress425,
        shipSiteCode:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425.siteCode,
        billSiteCode: quote.billingAddress.billAddress425.siteCode,
        shipGstNo:
          quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        desccc: "Member last mile Link Commissioning and router installation",
      };
      product.push(router_1);
    } else {
      const pointA = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink1,
        netArc: quote.bandwidthPriceValue.arcPointALink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_1)
      };
      product.push(pointA);
      const pointB = {
        // LINK_ID: parseInt(linkIdB_1),
        netOtc: quote.bandwidthPriceValue.otcPointBLink1,
        netArc: quote.bandwidthPriceValue.arcPointBLink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
        shipToAddress: quote.pointDetails[0].pointB[0],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[0].gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB);
      const pointA1 = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink2,
        netArc: quote.bandwidthPriceValue.arcPointALink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_2)
      };
      product.push(pointA1);
      const pointB1 = {
        // LINK_ID: parseInt(linkIdB_2),
        netOtc: quote.bandwidthPriceValue.otcPointBLink2,
        netArc: quote.bandwidthPriceValue.arcPointBLink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
        shipToAddress: quote.pointDetails[0].pointB[1],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[1].gst,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB1);

      if (quote.routerCount !== 0) {
        if (quote.routerCount == 1) {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[0].reqBandwidth
                    : quote.bandwidthDetails[0].serviceProvider
                  : quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[1].reqBandwidth
                    : quote.bandwidthDetails[1].serviceProvider,
              linkType:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkType,
              linkSpeed:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41:
                quote.routerPosition == 1 ? "Point A" : "Point B",
              MULTI_LINK_ID: quote.routerPosition == 1 ? "L1" : "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        } else {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[0].reqBandwidth
                  : quote.bandwidthDetails[0].serviceProvider,
              linkType: quote.bandwidthDetails[0].linkType,
              linkSpeed: quote.bandwidthDetails[0].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point A",
              MULTI_LINK_ID: "L1",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
          for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[1].reqBandwidth
                  : quote.bandwidthDetails[1].serviceProvider,
              linkType: quote.bandwidthDetails[1].linkType,
              linkSpeed: quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point B",
              MULTI_LINK_ID: "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        }
      }
    }
    console.log("product", product);
    console.log("product_router", product_router);
    let result1 = 0;
    let result2 = 0;

    product.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    product_router.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    let finalNumber = result1 + result2;
    const scodId = await networkDB
      .collection("reqids")
      .findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });
    // product = groupAndAlignByMultiLinkId(product)
    let SCOD_ID = scodId.reqId;
    let count = 1;
    for (const [i, data] of product.entries()) {
      /* let routerItemIdOt = data.desccc
                ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 1205466
                    : data.desccc === "Member last mile Link Commissioning and router installation"
                        ? 10913
                        : ""
                : ""; */
      let routerItemIdOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? 1205466
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? 830348
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? 10913
              : ""
        : "";

      /* let routerItemIdArc = data.desccc
          ? data.desccc === "Managed Services"
              ? 813282
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? 10518
                  : ""
          : ""; */
      let routerItemIdArc = data.desccc
        ? data.desccc === "Managed Services"
          ? 813282
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 10518
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 10518 // Assuming same AMC item ID for C8300 as C8200
              : ""
        : "";
      /*  let routerItemIdLink = data.desccc
           ? data.desccc === "Managed Services"
               ? 813289
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? 9470
                   : ""
           : ""; */
      let routerItemIdLink = data.desccc
        ? data.desccc === "Managed Services"
          ? 813289
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 9470
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 9470 // Assuming same link item ID for C8300 as C8200
              : ""
        : "";
      /* let routerItemNameOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "BBROUT000305"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "SAMSS-OT-INS"
                  : ""
          : ""; */
      let routerItemNameOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "BBROUT000305"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "BBSWIT000260"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "SAMSS-OT-INS"
              : ""
        : "";
      /*  let routerItemNameArc = data.desccc
           ? data.desccc === "Managed Services"
               ? "MANAGED NOC-RC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "AMCXX-RC-ROU"
                   : ""
           : ""; */
      let routerItemNameArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC-RC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-RC-ROU"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMCXX-RC-ROU"
              : ""
        : "";
      /* let routerItemNameLink = data.desccc
          ? data.desccc === "Managed Services"
              ? "MANAGED NOC"
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? "AMCXX-AMC"
                  : ""
          : ""; */
      let routerItemNameLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-AMC"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMCXX-AMC"
              : ""
        : "";

      /*  let routerItemDescLink = data.desccc
           ? data.desccc === "Managed Services"
               ? "Managed NOC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "Annual Maintenance Charges"
                   : ""
           : ""; */
      let routerItemDescLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Annual Maintenance Charges"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "Annual Maintenance Charges"
              : ""
        : "";

      /* let routerItemDescOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "Installation Charges"
                  : ""
          : ""; */
      let routerItemDescOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "Installation Charges"
              : ""
        : "";
      /*  let routerItemDescArc = data.desccc
           ? data.desccc === "Managed Services"
               ? "Recurring Charges for Managed NOC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "AMC Charges - Router"
                   : ""
           : ""; */
      let routerItemDescArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "Recurring Charges for Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC Charges - Router"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMC Charges - Router"
              : ""
        : "";

      /* let opgContextLink = data.desccc
          ? data.desccc === "Managed Services"
              ? "Managed NOC"
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? "AMC"
                  : ""
          : ""; */
      let opgContextLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMC"
              : ""
        : "";

      /* let opgContextOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "Product"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "Details"
                  : ""
          : ""; */
      let opgContextOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "Product"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "Product"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "Details"
              : ""
        : "";

      let orderType =
        data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
      let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
      let opgValue;

      // let loopCount = data.desccc ? 3 : 4;
      // let loopStart = data.desccc ? 1 : 0;
      let loopCount = 4;
      let loopStart = 0;
      if (data.desccc) {
        switch (data.desccc) {
          case "Member last mile Link Commissioning and router installation":
            loopCount = 3;
            loopStart = 2;
            break;
          /* case "Router (CISCO 8200 with 3 years warranty)":
          case "Router (CISCO C8300 with 3 years warranty)":
            loopCount = 2;
            loopStart = -1;
            break; */
          default:
            // Optional: handle cases where data.desccc does not match any case
            loopCount = 0;
            loopStart = 0;
            break;
        }
      }
      let LINK_ID = null
      for (let j = loopStart; j < loopCount; j++) {
        let billTo = data.billToAddress.siteUseId;
        let shipTo =
          data.shipToAddress.siteUseId || data.shipToAddress.shipToId;

        const isSifyFiber = data.serviceProvider === "SIFY-FIBER"
        if (j == -1) {
          sPoint = i * 2 + 2;
          link = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)") ? "PRODUCT" : "OT";
          service_ref_line_id = null;
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            LINK_ID = parseInt(data.LINK_ID)
          } else {
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            LINK_ID = parseInt(data.LINK_ID)
          }
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.netOtc
              : 0;
          DISCOUNT =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountOtc
              : "0.0";
          NET_PRICE =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountIncludesOtc
              : 0;
          NET_AMOUNT =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountIncludesOtc
              : 0;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.postalCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          //(LINK_ID = parseInt(data.LINK_ID));
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 0) {
          sPoint = i * 2 + 1;
          link = "LINK";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
          // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
          INVENTORY_ITEM_ID = isSifyFiber ? 931359 : data.desccc ? routerItemIdLink : 1190396; //doubt
          ITEM = isSifyFiber ? "POINT2POINT" : data.desccc ? routerItemNameLink : "OTHER-ISP";
          ITEM_DESCRIPTION = isSifyFiber ? "POINT2POINT" : data.desccc
            ? routerItemDescLink
            : "Other ISP Links";
          UOM = isSifyFiber ? "Each" : null;
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = "0.0";
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          //OPG_FORM_CONTEXT = "Not Applicable";
          //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "AMC";
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            OPG_FORM_CONTEXT = "AMC";
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            LINK_ID = parseInt(data.LINK_ID)
          } else {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            LINK_ID = parseInt(data.LINK_ID)
          }
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst),
            (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
          //LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 1) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = SCOD_ID - 1;
          tempRef = SCOD_ID - 1;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
          // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
          INVENTORY_ITEM_ID = isSifyFiber ? 813294 : data.desccc ? routerItemIdArc : 1190397;
          ITEM = isSifyFiber ? "POINT2POINT-RC" : data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
          ACTIVITY = quote.pairDetails[0]?.provisionType;
          ITEM_DESCRIPTION = isSifyFiber ? "Recurring Charges for Point To Point" : data.desccc
            ? routerItemDescArc
            : "Other ISP Links-Recurring charges";
          UOM = isSifyFiber ? "Days" : null;
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = data.netArc;
          DISCOUNT = data.discountArc;
          NET_PRICE = data.discountIncludesArc;
          NET_AMOUNT = data.discountIncludesArc;
          //OPG_FORM_CONTEXT = "Not Applicable";
          //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            OPG_FORM_CONTEXT = "Other ISP";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          } else {
            OPG_FORM_CONTEXT = isSifyFiber ? "Site Connect MPLS Layer 2" : "Other ISP";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          }
          SCLA_LINE_ID = `${sPoint}.1.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 2) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "LINK"
              : "OT";
          service_ref_line_id = null;
          ACTIVITY = quote.pairDetails[0]?.provisionType,
            BUSINESS_LINE = "Telecom";
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
          INVENTORY_ITEM_ID = isSifyFiber ? 813283 : data.desccc ? routerItemIdOt : 1190398;
          ITEM = isSifyFiber ? "POINT2POINT-OT" : data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
          ITEM_DESCRIPTION = isSifyFiber ? "Onetime Charges for Point To Point" : data.desccc
            ? routerItemDescOt
            : "Other ISP Links-One Time charges";
          UOM = isSifyFiber ? "Each" : null;
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.netOtc;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "0.0"
              : data.discountOtc;
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 3) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = tempRef;
          ACTIVITY = quote.pairDetails[0]?.provisionType;
          BUSINESS_LINE = "Telecom";
          INVENTORY_ITEM_ID = isSifyFiber ? 813294 : 813272;
          ITEM = isSifyFiber ? "POINT2POINT-RC" : data.desccc ? data.desccc : "LASTMILE-RC";
          ITEM_DESCRIPTION = isSifyFiber ? "Recurring Charges for Point To Point" : "Onetime Charges for Point To Point";
          UOM = isSifyFiber ? "Days" : null;
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = 0;
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = isSifyFiber ? "Site Connect MPLS Layer 2" : data.desccc ? "Onetime" : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.2`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2
              ? data.shipToAddress.address2
              : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3
              ? data.shipToAddress.address3
              : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        const opg15_valu = quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" ? "Router (CISCO 8200 with 3 years warranty)" : quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)" ? "Router (CISCO C8300 with 3 years warranty)" : null
        if (!data.desccc) {
          opgValue = {
            OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
            OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
            OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
            OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
            OPG_ATTRIBUTE8: `Open`,
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36: j == 2 ? quote.billingPattern : null,
            // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40: j == 1 ? quote.pairDetails[0]?.provisionType : null,
            OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
            OPG_ATTRIBUTE28: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
            OPG_ATTRIBUTE15: opg15_valu
          };

        }
        if (OPG_FORM_CONTEXT == 'Product') {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE25: "Available",
            OPG_ATTRIBUTE26: "NA",
            OPG_ATTRIBUTE27: "Direct Sales",
            OPG_ATTRIBUTE1: "Sale",
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE50: "Invoice",
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (OPG_FORM_CONTEXT == "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        if (OPG_FORM_CONTEXT == 'AMC') {
          opgValue = {
            OPG_ATTRIBUTE1: "CONSNT",
            OPG_ATTRIBUTE2: "Router",
            OPG_ATTRIBUTE3: "na",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE50: "Invoice",
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (OPG_FORM_CONTEXT == 'Managed NOC') {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE7: "Router",
            OPG_ATTRIBUTE14: "Configuration and Hardware Management",
            OPG_ATTRIBUTE11: "Yes",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "Annual in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Other ISP") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        itemsField.push({
          SCOD_ID: SCOD_ID++,
          //SCQH_ID: reqId,
          ...(link === "RC" && (data.desccc === "Router (CISCO 8200 with 3 years warranty)" || data.desccc === "Router (CISCO C8300 with 3 years warranty)")
            ? { SCQH_ID: `${reqId}-H` }
            : { SCQH_ID: reqId }
          ),
          SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
          ITEM_TYPE: link,
          SCLA_LINE_NO: 1,
          SCLA_LINE_DEC: count,
          BATCH_ID: reqId,
          INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
          ITEM: ITEM,
          ITEM_DESCRIPTION: ITEM_DESCRIPTION,
          ...UOM && { UOM: UOM.toString() },
          QUANTITY: 1,
          LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
          DISCOUNT: "0.0",
          NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
          NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
          ORDER_TYPE: orderType,
          ORDER_TYPE_ID: ORDER_TYPE_ID,
          SERVICE_REF_LINE_ID: service_ref_line_id,
          CONTRACT_PERIOD: 1,
          SHIP_SITE_CODE: SHIP_SITE_CODE,
          BILL_SITECODE: BILL_SITECODE,
          BILL_ADDRESS1: BILL_ADDRESS1,
          BILL_ADDRESS2: BILL_ADDRESS2,
          BILL_ADDRESS3: BILL_ADDRESS3,
          BILL_CITY: BILL_CITY,
          BILL_STATE: BILL_STATE,
          BILL_REGION: "East",
          BILL_PIN: BILL_PIN,
          BILL_TO_ID: billTo,
          SHIP_TO_ID: shipTo,
          SHIP_ADDRESS1: SHIP_ADDRESS1,
          SHIP_ADDRESS2: SHIP_ADDRESS2,
          SHIP_ADDRESS3: SHIP_ADDRESS3,
          SHIP_CITY: SHIP_CITY,
          SHIP_STATE: SHIP_STATE,
          SHIP_REGION: "East",
          SHIP_PIN: SHIP_PIN,
          BU: "NULL",
          BUSINESS_LINE: BUSINESS_LINE,
          OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
          // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
          ACTIVITY: ACTIVITY,
          ...(LINK_ID && { LINK_ID: LINK_ID }),
          // LINK_ID: LINK_ID,
          OPG_CONTEXT: OPG_FORM_CONTEXT,
          BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
          SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
          ORG_ID: ORG_ID,
          MODEL_TYPE: "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
          ...opgValue,
        });
        count++;
      }
    }
    if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
      console.log("product_router1111")
      let count = 1;
      for (const [i, data] of product_router.entries()) {
        /* let routerItemIdOt = data.desccc
                  ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                      ? 1205466
                      : data.desccc === "Member last mile Link Commissioning and router installation"
                          ? 10913
                          : ""
                  : ""; */
        let routerItemIdOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 1205466
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 830348
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? 10913
                : ""
          : "";

        /* let routerItemIdArc = data.desccc
            ? data.desccc === "Managed Services"
                ? 813282
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 10518
                    : ""
            : ""; */
        let routerItemIdArc = data.desccc
          ? data.desccc === "Managed Services"
            ? 813282
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? 10518
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? 10518 // Assuming same AMC item ID for C8300 as C8200
                : ""
          : "";
        /*  let routerItemIdLink = data.desccc
            ? data.desccc === "Managed Services"
                ? 813289
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 9470
                    : ""
            : ""; */
        let routerItemIdLink = data.desccc
          ? data.desccc === "Managed Services"
            ? 813289
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? 9470
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? 9470 // Assuming same link item ID for C8300 as C8200
                : ""
          : "";
        /* let routerItemNameOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "BBROUT000305"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "SAMSS-OT-INS"
                    : ""
            : ""; */
        let routerItemNameOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "BBROUT000305"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "BBSWIT000260"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "SAMSS-OT-INS"
                : ""
          : "";
        /*  let routerItemNameArc = data.desccc
            ? data.desccc === "Managed Services"
                ? "MANAGED NOC-RC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMCXX-RC-ROU"
                    : ""
            : ""; */
        let routerItemNameArc = data.desccc
          ? data.desccc === "Managed Services"
            ? "MANAGED NOC-RC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMCXX-RC-ROU"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMCXX-RC-ROU"
                : ""
          : "";
        /* let routerItemNameLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "MANAGED NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMCXX-AMC"
                    : ""
            : ""; */
        let routerItemNameLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "MANAGED NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMCXX-AMC"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMCXX-AMC"
                : ""
          : "";

        /*  let routerItemDescLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "Annual Maintenance Charges"
                    : ""
            : ""; */
        let routerItemDescLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "Annual Maintenance Charges"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "Annual Maintenance Charges"
                : ""
          : "";

        /* let routerItemDescOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "Installation Charges"
                    : ""
            : ""; */
        let routerItemDescOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "Installation Charges"
                : ""
          : "";
        /*  let routerItemDescArc = data.desccc
            ? data.desccc === "Managed Services"
                ? "Recurring Charges for Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMC Charges - Router"
                    : ""
            : ""; */
        let routerItemDescArc = data.desccc
          ? data.desccc === "Managed Services"
            ? "Recurring Charges for Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMC Charges - Router"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMC Charges - Router"
                : ""
          : "";

        /* let opgContextLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMC"
                    : ""
            : ""; */
        let opgContextLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMC"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMC"
                : ""
          : "";

        /* let opgContextOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "Product"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "Details"
                    : ""
            : ""; */
        let opgContextOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Product"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "Product"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "Details"
                : ""
          : "";

        let orderType =
          data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
        let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
        let opgValue;

        // let loopCount = data.desccc ? 3 : 4;
        // let loopStart = data.desccc ? 1 : 0;
        let loopCount = 1;
        let loopStart = 0;
        if (data.desccc) {
          switch (data.desccc) {
            case "Router (CISCO 8200 with 3 years warranty)":
            case "Router (CISCO C8300 with 3 years warranty)":
              loopCount = 2;
              loopStart = -1;
              break;
          }
        }
        let LINK_ID = null
        for (let j = loopStart; j < loopCount; j++) {
          let billTo = data.billToAddress.siteUseId;
          let shipTo =
            data.shipToAddress.siteUseId || data.shipToAddress.shipToId;

          if (j == -1) {
            sPoint = i * 2 + 2;
            link = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)") ? "PRODUCT" : "OT";
            service_ref_line_id = null;
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
              LINK_ID = parseInt(data.LINK_ID)
            } else {
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
              LINK_ID = parseInt(data.LINK_ID)
            }
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
            ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescOt
              : "Onetime Charges for Point To Point";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.netOtc
                : 0;
            DISCOUNT =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountOtc
                : "0.0";
            NET_PRICE =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountIncludesOtc
                : 0;
            NET_AMOUNT =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountIncludesOtc
                : 0;
            OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.postalCode || data.shipToAddress.pincode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            //(LINK_ID = parseInt(data.LINK_ID));
            // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 0) {
            sPoint = i * 2 + 1;
            link = "LINK";
            service_ref_line_id = null;
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
            // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
            ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescLink
              : "Other ISP Links";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = 0;
            DISCOUNT = "0.0";
            NET_PRICE = 0;
            NET_AMOUNT = 0;
            //OPG_FORM_CONTEXT = "Not Applicable";
            //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "AMC";
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              OPG_FORM_CONTEXT = "AMC";
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
              LINK_ID = parseInt(data.LINK_ID)
            } else {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
              LINK_ID = parseInt(data.LINK_ID)
            }
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst),
              (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
            //LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 1) {
            sPoint = i * 2 + 1;
            link = "RC";
            service_ref_line_id = SCOD_ID - 1;
            tempRef = SCOD_ID - 1;
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
            // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
            ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescArc
              : "Other ISP Links-Recurring charges";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = data.netArc;
            DISCOUNT = data.discountArc;
            NET_PRICE = data.discountIncludesArc;
            NET_AMOUNT = data.discountIncludesArc;
            //OPG_FORM_CONTEXT = "Not Applicable";
            //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              OPG_FORM_CONTEXT = "Other ISP";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            } else {
              OPG_FORM_CONTEXT = "Other ISP";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            }
            SCLA_LINE_ID = `${sPoint}.1.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 2) {
            sPoint = i * 2 + 2;
            link =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? "LINK"
                : "OT";
            service_ref_line_id = null;
            ACTIVITY = quote.pairDetails[0]?.provisionType,
              BUSINESS_LINE = "Telecom";
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
            // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
            ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescOt
              : "Other ISP Links-One Time charges";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.netOtc;
            DISCOUNT =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? "0.0"
                : data.discountOtc;
            NET_PRICE =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.discountIncludesOtc;
            NET_AMOUNT =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.discountIncludesOtc;
            OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 3) {
            sPoint = i * 2 + 1;
            link = "RC";
            service_ref_line_id = tempRef;
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            INVENTORY_ITEM_ID = 813272;
            ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
            ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = 0;
            DISCOUNT = 0;
            NET_PRICE = 0;
            NET_AMOUNT = 0;
            OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
            SCLA_LINE_ID = `${sPoint}.1.2`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 = data.shipToAddress.address1),
              (SHIP_ADDRESS2 = data.shipToAddress.address2
                ? data.shipToAddress.address2
                : "-"),
              (SHIP_ADDRESS3 = data.shipToAddress.address3
                ? data.shipToAddress.address3
                : "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          const opg15_valu = quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" ? "Router (CISCO 8200 with 3 years warranty)" : quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)" ? "Router (CISCO C8300 with 3 years warranty)" : null
          if (!data.desccc) {
            opgValue = {
              OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
              OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
              OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
              OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
              OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
              OPG_ATTRIBUTE8: `Open`,
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE36: j == 2 ? quote.billingPattern : null,
              // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
              OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE40:
                j == 1 ? quote.pairDetails[0]?.provisionType : null,
              OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
              OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
              OPG_ATTRIBUTE28: j == 1 ? data.bandwidth : null,
              OPG_ATTRIBUTE47: `5 Years`,
              OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
              OPG_ATTRIBUTE15: opg15_valu
            };

          }
          if (OPG_FORM_CONTEXT == 'Product') {
            opgValue = {
              OPG_ATTRIBUTE40: "New-Link",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE25: "Available",
              OPG_ATTRIBUTE26: "NA",
              OPG_ATTRIBUTE27: "Direct Sales",
              OPG_ATTRIBUTE1: "Sale",
              OPG_ATTRIBUTE36: "100% in Advance",
              OPG_ATTRIBUTE50: "Invoice",
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (OPG_FORM_CONTEXT == "Details") {
            opgValue = {
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "100% Against Installation",
              OPG_ATTRIBUTE1: "NA",
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          if (OPG_FORM_CONTEXT == 'AMC') {
            opgValue = {
              OPG_ATTRIBUTE1: "CONSNT",
              OPG_ATTRIBUTE2: "Router",
              OPG_ATTRIBUTE3: "na",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "100% in Advance",
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE50: "Invoice",
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (OPG_FORM_CONTEXT == 'Managed NOC') {
            opgValue = {
              OPG_ATTRIBUTE40: "New-Link",
              OPG_ATTRIBUTE7: "Router",
              OPG_ATTRIBUTE14: "Configuration and Hardware Management",
              OPG_ATTRIBUTE11: "Yes",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "Annual in Advance",
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE47: `5 Years`,
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (
            (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
            ITEM == "LASTMILE-RC"
          ) {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          if (
            (data.desccc && OPG_FORM_CONTEXT == "Other ISP") ||
            ITEM == "LASTMILE-RC"
          ) {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          itemsField_router.push({
            SCOD_ID: SCOD_ID++,
            //SCQH_ID: reqId,
            ...(link === "RC" && (data.desccc === "Router (CISCO 8200 with 3 years warranty)" || data.desccc === "Router (CISCO C8300 with 3 years warranty)")
              ? { SCQH_ID: `${router_reqId}-H` }
              : { SCQH_ID: router_reqId }
            ),
            SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
            ITEM_TYPE: link,
            SCLA_LINE_NO: 1,
            SCLA_LINE_DEC: count,
            BATCH_ID: router_reqId,
            INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
            ITEM: ITEM,
            ITEM_DESCRIPTION: ITEM_DESCRIPTION,
            QUANTITY: 1,
            LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
            DISCOUNT: "0.0",
            NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
            NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
            ORDER_TYPE: orderType,
            ORDER_TYPE_ID: ORDER_TYPE_ID,
            SERVICE_REF_LINE_ID: service_ref_line_id,
            CONTRACT_PERIOD: 1,
            SHIP_SITE_CODE: SHIP_SITE_CODE,
            BILL_SITECODE: BILL_SITECODE,
            BILL_ADDRESS1: BILL_ADDRESS1,
            BILL_ADDRESS2: BILL_ADDRESS2,
            BILL_ADDRESS3: BILL_ADDRESS3,
            BILL_CITY: BILL_CITY,
            BILL_STATE: BILL_STATE,
            BILL_REGION: "East",
            BILL_PIN: BILL_PIN,
            BILL_TO_ID: billTo,
            SHIP_TO_ID: shipTo,
            SHIP_ADDRESS1: SHIP_ADDRESS1,
            SHIP_ADDRESS2: SHIP_ADDRESS2,
            SHIP_ADDRESS3: SHIP_ADDRESS3,
            SHIP_CITY: SHIP_CITY,
            SHIP_STATE: SHIP_STATE,
            SHIP_REGION: "East",
            SHIP_PIN: SHIP_PIN,
            BU: "NULL",
            BUSINESS_LINE: BUSINESS_LINE,
            OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
            // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
            ACTIVITY: ACTIVITY,
            ...(LINK_ID && { LINK_ID: LINK_ID }),
            // LINK_ID: LINK_ID,
            OPG_CONTEXT: OPG_FORM_CONTEXT,
            BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
            SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
            ORG_ID: ORG_ID,
            MODEL_TYPE: "OSP-P2P",
            MULTI_LINK_ID: data.MULTI_LINK_ID,
            FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
            ...opgValue,
          });
          count++;
        }
      }
    }
    console.log("first");
    res.send({
      primaryOrder: { HEADER: headersField, ITEMS: itemsField },
      routerOrder: { HEADER: headersField_router, ITEMS: itemsField_router }
    });
  } catch (err) {
    console.log(err);
    res.send(err);
  }
};

exports.post_new_erp_ordersAddress = async (reqId, req, res, next) => {
  try {
    let headersField;
    let itemsField = [];

    let orderDate = moment().format("DD-MMM-YYYY");
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      throw `reqId Not Found`;
    }

    let vasOtc1;
    let vasArc1;
    let vasOtc2;
    let vasArc2;
    // if (quote.routerCount !== 0) {
    //     let vasDetails = quote.vas_link[0].getVas;

    //     if (quote.routerCount == 1) {
    //         vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
    //     } else {
    //         let vasDetails1 = quote.vas_link[1].getVas;
    //         vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
    //         vasOtc2 = vasDetails1.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc2 = vasDetails1.map(item => item.arc).reduce((a, b) => a + b, 0);
    //     }
    // }

    //let poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
    headersField = {
      ID: reqId,
      OPPORTUNITY_ID: 500000123456789,
      QUOTE_ID: "OSPNSE-" + reqId,
      // ORDER_TYPE: "Change",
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
      //SITECODE:quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
      SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode : quote?.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "ORM",
    };
    let service_ref_line_id;

    let product = [];

    let activityData;
    if (quote.noOfLink == "single") {
      if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = "Shift";
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true
      ) {
        activityData = "Shift_A_END";
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = "Shift_B_END";
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
    /* if (quote.noOfLink == "single") {
      if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82
                ?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
      }
      if (quote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82
                ?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress
                ?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
      }
      if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ?.shipSiteCode
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425
                ?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
      if (quote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        // if (quote.pairDetails[0]?.proposedDetails?.pointB) {
        //   await shippingSubmitB(reqId, quote.pairDetails[0].currentDetails.pointB.shippingAddress, quote.ebsAccountNo);
        // }
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ?.shipSiteCode
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425
                ?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
      if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425
                .siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
    } */} else {
      const pointA = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink1,
        netArc: quote.bandwidthPriceValue.arcPointALink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gstnNo,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_1)
      };
      product.push(pointA);
      const pointB = {
        // LINK_ID: parseInt(linkIdB_1),
        netOtc: quote.bandwidthPriceValue.otcPointBLink1,
        netArc: quote.bandwidthPriceValue.arcPointBLink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
        shipToAddress: quote.pointDetails[0].pointB[0],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[0].gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB);
      const pointA1 = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink2,
        netArc: quote.bandwidthPriceValue.arcPointALink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_2)
      };
      product.push(pointA1);
      const pointB1 = {
        // LINK_ID: parseInt(linkIdB_2),
        netOtc: quote.bandwidthPriceValue.otcPointBLink2,
        netArc: quote.bandwidthPriceValue.arcPointBLink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
        shipToAddress: quote.pointDetails[0].pointB[1],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[1].gst,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB1);

      if (quote.routerCount !== 0) {
        if (quote.routerCount == 1) {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[0].reqBandwidth
                    : quote.bandwidthDetails[0].serviceProvider
                  : quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[1].reqBandwidth
                    : quote.bandwidthDetails[1].serviceProvider,
              linkType:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkType,
              linkSpeed:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41:
                quote.routerPosition == 1 ? "Point A" : "Point B",
              MULTI_LINK_ID: quote.routerPosition == 1 ? "L1" : "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        } else {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[0].reqBandwidth
                  : quote.bandwidthDetails[0].serviceProvider,
              linkType: quote.bandwidthDetails[0].linkType,
              linkSpeed: quote.bandwidthDetails[0].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point A",
              MULTI_LINK_ID: "L1",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
          for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[1].reqBandwidth
                  : quote.bandwidthDetails[1].serviceProvider,
              linkType: quote.bandwidthDetails[1].linkType,
              linkSpeed: quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point B",
              MULTI_LINK_ID: "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        }
      }
    }
    console.log("product", product);
    let result1 = 0;
    let result2 = 0;

    product.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    let finalNumber = result1 + result2;
    const scodId = await networkDB
      .collection("reqids")
      .findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });
    // product = groupAndAlignByMultiLinkId(product)
    let SCOD_ID = scodId.reqId;
    let count = 1;
    for (const [i, data] of product.entries()) {
      //console.log("data",data)
      let routerItemIdOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? 1205466
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? 10913
            : ""
        : "";
      let routerItemIdArc = data.desccc
        ? data.desccc === "Managed Services"
          ? 813282
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 10518
            : ""
        : "";
      let routerItemIdLink = data.desccc
        ? data.desccc === "Managed Services"
          ? 813289
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 9470
            : ""
        : "";
      let routerItemNameOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "BBROUT000305"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "SAMSS-OT-INS"
            : ""
        : "";
      let routerItemNameArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC-RC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-RC-ROU"
            : ""
        : "";
      let routerItemNameLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-AMC"
            : ""
        : "";

      let routerItemDescLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Annual Maintenance Charges"
            : ""
        : "";

      let routerItemDescOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "Installation Charges"
            : ""
        : "";
      let routerItemDescArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "Recurring Charges for Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC Charges - Router"
            : ""
        : "";

      let opgContextLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC"
            : ""
        : "";

      let opgContextOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "Product"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "Details"
            : ""
        : "";

      let orderType =
        data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
      let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
      let opgValue;

      // let loopCount = data.desccc ? 3 : 4;
      // let loopStart = data.desccc ? 1 : 0;
      let loopCount = 4;
      let loopStart = 0;
      if (data.desccc) {
        switch (data.desccc) {
          case "Member last mile Link Commissioning and router installation":
            loopCount = 3;
            loopStart = 2;
            break;
          default:
            // Optional: handle cases where data.desccc does not match any case
            loopCount = 0;
            loopStart = 0;
            break;
        }
      }
      for (let j = loopStart; j < loopCount; j++) {
        let billTo = data.billToAddress.siteUseId;
        let shipTo =
          data.shipToAddress.siteUseId || data.shipToAddress.shipToId;
        if (j == -1) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "PRODUCT"
              : "OT";
          service_ref_line_id = null;
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.netOtc
              : 0;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountOtc
              : "0.0";
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountIncludesOtc
              : 0;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountIncludesOtc
              : 0;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 = data.shipToAddress.address3 || data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.postalCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          // (LINK_ID = parseInt(data.LINK_ID));
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
          ORG_ID = data.desccc ? 425 : 82;
        }
        // console.log("data",data)
        /*  console.log("data.shipToAddress",data.shipToAddress)
               console.log("data.shipToAddress.address1",data.shipToAddress.firstLineofAdddress||data.shipToAddress.address1)
               console.log("data.shipToAddress.address2",data.shipToAddress.secondLineofAdddress||data.shipToAddress.address2)
               console.log("data.shipToAddress.address3",data.shipToAddress.thirdLineofAdddress||data.shipToAddress.address3)
              */ if (j == 0) {
          sPoint = i * 2 + 1;
          link = "LINK";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
          // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
          ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescLink
            : "Other ISP Links";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = "0.0";
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = "Not Applicable";
          // OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst),
            (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 1) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = SCOD_ID - 1;
          tempRef = SCOD_ID - 1;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
          // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
          ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescArc
            : "Other ISP Links-Recurring charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = data.netArc;
          DISCOUNT = data.discountArc;
          NET_PRICE = data.discountIncludesArc;
          NET_AMOUNT = data.discountIncludesArc;
          // OPG_FORM_CONTEXT = "Not Applicable";
          OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 2) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "LINK"
              : "OT";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
          ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Other ISP Links-One Time charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.netOtc;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "0.0"
              : data.discountOtc;
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          SHIP_SITE_CODE = data.shipSiteCode;
          BILL_SITECODE = data.billSiteCode;
          (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 3) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = tempRef;
          INVENTORY_ITEM_ID = 813272;
          ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
          ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = 0;
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.2`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (!data.desccc) {
          opgValue = {
            OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
            OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
            OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
            OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
            OPG_ATTRIBUTE8: `Open`,
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36: j == 1 ? quote.pairDetails[0].billingPattern : null,
            // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40:
              j == 1 ? quote.pairDetails[0]?.provisionType : null,
            OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
            OPG_ATTRIBUTE28: j == 1 ? data.provider : null,
            OPG_ATTRIBUTE46: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
          };
        }
        if (OPG_FORM_CONTEXT == "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote?.poDeatils?.managedNoc?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
          };
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {};
        }

        itemsField.push({
          SCOD_ID: SCOD_ID++,
          SCQH_ID: reqId,
          SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
          ITEM_TYPE: link,
          SCLA_LINE_NO: 1,
          SCLA_LINE_DEC: count,
          BATCH_ID: reqId,
          INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
          ITEM: ITEM,
          ITEM_DESCRIPTION: ITEM_DESCRIPTION,
          QUANTITY: 1,
          LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
          DISCOUNT: "0.0",
          NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
          NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
          ORDER_TYPE: orderType,
          ORDER_TYPE_ID: ORDER_TYPE_ID,
          SERVICE_REF_LINE_ID: service_ref_line_id,
          CONTRACT_PERIOD: 1,
          SHIP_SITE_CODE: SHIP_SITE_CODE,
          BILL_SITECODE: BILL_SITECODE,
          BILL_ADDRESS1: BILL_ADDRESS1,
          BILL_ADDRESS2: BILL_ADDRESS2,
          BILL_ADDRESS3: BILL_ADDRESS3,
          BILL_CITY: BILL_CITY,
          BILL_STATE: BILL_STATE,
          BILL_REGION: "East",
          BILL_PIN: BILL_PIN,
          BILL_TO_ID: billTo,
          SHIP_TO_ID: shipTo,
          SHIP_ADDRESS1: SHIP_ADDRESS1,
          SHIP_ADDRESS2: SHIP_ADDRESS2,
          SHIP_ADDRESS3: SHIP_ADDRESS3,
          SHIP_CITY: SHIP_CITY,
          SHIP_STATE: SHIP_STATE,
          SHIP_REGION: "East",
          SHIP_PIN: SHIP_PIN,
          BU: "NULL",
          BUSINESS_LINE: "Telecom",
          OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
          // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
          ACTIVITY: activityData,
          LINK_ID: data.LINK_ID,
          OPG_CONTEXT: OPG_FORM_CONTEXT,
          BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
          SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
          ORG_ID: ORG_ID,
          MODEL_TYPE: "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
          ...opgValue,
        });
        count++;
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
      product: "NSE-modifyAddress",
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
      try {
        errorMail.errorMail(reqId);
      } catch (mailErr) {
        console.error("Failed to send error email:", mailErr);
      }
      return "Order not placed";
    }

    // res.send({ HEADER: headersField, ITEMS: itemsField })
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
    return error;
  }
};

exports.post_new_erp_ordersAddress_test = async (req, res, next) => {
  try {
    let { reqId } = req.body;
    if (!reqId) {
      throw `Missing Credential`;
    }

    let headersField;
    let itemsField = [];

    let orderDate = moment().format("DD-MMM-YYYY");
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      throw `reqId Not Found`;
    }

    let vasOtc1;
    let vasArc1;
    let vasOtc2;
    let vasArc2;
    // if (quote.routerCount !== 0) {
    //     let vasDetails = quote.vas_link[0].getVas;

    //     if (quote.routerCount == 1) {
    //         vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
    //     } else {
    //         let vasDetails1 = quote.vas_link[1].getVas;
    //         vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
    //         vasOtc2 = vasDetails1.map(item => item.otc).reduce((a, b) => a + b, 0);
    //         vasArc2 = vasDetails1.map(item => item.arc).reduce((a, b) => a + b, 0);
    //     }
    // }

    //let poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
    headersField = {
      ID: reqId,
      OPPORTUNITY_ID: 500000123456789,
      QUOTE_ID: "OSPNSE-" + reqId,
      // ORDER_TYPE: "Change",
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
      //SITECODE:quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
      SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode : quote?.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "ORM",
    };
    let service_ref_line_id;

    let product = [];

    let activityData;
    if (quote.noOfLink == "single") {
      if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = "Shift";
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          serviceProvider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          serviceProvider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true
      ) {
        activityData = "Shift_A_END";
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          serviceProvider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = "Shift_B_END";
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          serviceProvider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          //bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
    /* if (quote.noOfLink == "single") {
      if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82
                ?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
      }
      if (quote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82
                ?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress
                ?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
      }
      if (quote?.pairDetails[0].currentDetails.pointA.isSelected === true) {
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ?.shipSiteCode
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425
                ?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
      if (quote?.pairDetails[0].currentDetails.pointB.isSelected === true) {
        // if (quote.pairDetails[0]?.proposedDetails?.pointB) {
        //   await shippingSubmitB(reqId, quote.pairDetails[0].currentDetails.pointB.shippingAddress, quote.ebsAccountNo);
        // }
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ?.shipSiteCode
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425
                ?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
      if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425
                .siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425
                ?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
    } */} else {
      const pointA = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink1,
        netArc: quote.bandwidthPriceValue.arcPointALink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gstnNo,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_1)
      };
      product.push(pointA);
      const pointB = {
        // LINK_ID: parseInt(linkIdB_1),
        netOtc: quote.bandwidthPriceValue.otcPointBLink1,
        netArc: quote.bandwidthPriceValue.arcPointBLink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
        shipToAddress: quote.pointDetails[0].pointB[0],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[0].gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB);
      const pointA1 = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink2,
        netArc: quote.bandwidthPriceValue.arcPointALink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_2)
      };
      product.push(pointA1);
      const pointB1 = {
        // LINK_ID: parseInt(linkIdB_2),
        netOtc: quote.bandwidthPriceValue.otcPointBLink2,
        netArc: quote.bandwidthPriceValue.arcPointBLink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
        shipToAddress: quote.pointDetails[0].pointB[1],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[1].gst,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB1);

      if (quote.routerCount !== 0) {
        if (quote.routerCount == 1) {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[0].reqBandwidth
                    : quote.bandwidthDetails[0].serviceProvider
                  : quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[1].reqBandwidth
                    : quote.bandwidthDetails[1].serviceProvider,
              linkType:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkType,
              linkSpeed:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41:
                quote.routerPosition == 1 ? "Point A" : "Point B",
              MULTI_LINK_ID: quote.routerPosition == 1 ? "L1" : "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        } else {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[0].reqBandwidth
                  : quote.bandwidthDetails[0].serviceProvider,
              linkType: quote.bandwidthDetails[0].linkType,
              linkSpeed: quote.bandwidthDetails[0].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point A",
              MULTI_LINK_ID: "L1",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
          for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[1].reqBandwidth
                  : quote.bandwidthDetails[1].serviceProvider,
              linkType: quote.bandwidthDetails[1].linkType,
              linkSpeed: quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point B",
              MULTI_LINK_ID: "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        }
      }
    }
    console.log("product", product);
    let result1 = 0;
    let result2 = 0;

    product.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    let finalNumber = result1 + result2;
    const scodId = await networkDB
      .collection("reqids")
      .findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });
    // product = groupAndAlignByMultiLinkId(product)
    let SCOD_ID = scodId.reqId;
    let count = 1;
    for (const [i, data] of product.entries()) {
      //console.log("data",data)
      let routerItemIdOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? 1205466
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? 10913
            : ""
        : "";
      let routerItemIdArc = data.desccc
        ? data.desccc === "Managed Services"
          ? 813282
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 10518
            : ""
        : "";
      let routerItemIdLink = data.desccc
        ? data.desccc === "Managed Services"
          ? 813289
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 9470
            : ""
        : "";
      let routerItemNameOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "BBROUT000305"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "SAMSS-OT-INS"
            : ""
        : "";
      let routerItemNameArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC-RC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-RC-ROU"
            : ""
        : "";
      let routerItemNameLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-AMC"
            : ""
        : "";

      let routerItemDescLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Annual Maintenance Charges"
            : ""
        : "";

      let routerItemDescOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "Installation Charges"
            : ""
        : "";
      let routerItemDescArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "Recurring Charges for Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC Charges - Router"
            : ""
        : "";

      let opgContextLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC"
            : ""
        : "";

      let opgContextOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "Product"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "Details"
            : ""
        : "";

      let orderType =
        data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
      let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
      let opgValue;

      // let loopCount = data.desccc ? 3 : 4;
      // let loopStart = data.desccc ? 1 : 0;
      let loopCount = 4;
      let loopStart = 0;
      if (data.desccc) {
        switch (data.desccc) {
          case "Member last mile Link Commissioning and router installation":
            loopCount = 3;
            loopStart = 2;
            break;
          default:
            // Optional: handle cases where data.desccc does not match any case
            loopCount = 0;
            loopStart = 0;
            break;
        }
      }
      for (let j = loopStart; j < loopCount; j++) {
        let billTo = data.billToAddress.siteUseId;
        let shipTo =
          data.shipToAddress.siteUseId || data.shipToAddress.shipToId;

        const isSifyFiber = data.serviceProvider === "SIFY-FIBER";
        if (j == -1) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "PRODUCT"
              : "OT";
          service_ref_line_id = null;
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.netOtc
              : 0;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountOtc
              : "0.0";
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountIncludesOtc
              : 0;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountIncludesOtc
              : 0;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.postalCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          // (LINK_ID = parseInt(data.LINK_ID));
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
          ORG_ID = data.desccc ? 425 : 82;
        }
        // console.log("data",data)
        /*  console.log("data.shipToAddress",data.shipToAddress)
               console.log("data.shipToAddress.address1",data.shipToAddress.firstLineofAdddress||data.shipToAddress.address1)
               console.log("data.shipToAddress.address2",data.shipToAddress.secondLineofAdddress||data.shipToAddress.address2)
               console.log("data.shipToAddress.address3",data.shipToAddress.thirdLineofAdddress||data.shipToAddress.address3)
              */ if (j == 0) {
          sPoint = i * 2 + 1;
          link = "LINK";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
          // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
          INVENTORY_ITEM_ID = isSifyFiber ? 931359 : data.desccc ? routerItemIdLink : 1190396; //doubt
          ITEM = isSifyFiber ? "POINT2POINT" : data.desccc ? routerItemNameLink : "OTHER-ISP";
          ITEM_DESCRIPTION = isSifyFiber ? "POINT2POINT" : data.desccc
            ? routerItemDescLink
            : "Other ISP Links";
          UOM = isSifyFiber ? "Each" : null;
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = "0.0";
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = "Not Applicable";
          // OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst),
            (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 1) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = SCOD_ID - 1;
          tempRef = SCOD_ID - 1;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
          // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
          INVENTORY_ITEM_ID = isSifyFiber ? 813294 : data.desccc ? routerItemIdArc : 1190397;
          ITEM = isSifyFiber ? "POINT2POINT-RC" : data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
          ITEM_DESCRIPTION = isSifyFiber ? "Recurring Charges for Point To Point" : data.desccc
            ? routerItemDescArc
            : "Other ISP Links-Recurring charges";
          UOM = isSifyFiber ? "Days" : null;
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = data.netArc;
          DISCOUNT = data.discountArc;
          NET_PRICE = data.discountIncludesArc;
          NET_AMOUNT = data.discountIncludesArc;
          // OPG_FORM_CONTEXT = "Not Applicable";
          OPG_FORM_CONTEXT = isSifyFiber ? "Site Connect MPLS Layer 2" : data.desccc ? opgContextLink : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 2) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "LINK"
              : "OT";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
          INVENTORY_ITEM_ID = isSifyFiber ? 813283 : data.desccc ? routerItemIdOt : 1190398;
          ITEM = isSifyFiber ? "POINT2POINT-OT" : data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
          ITEM_DESCRIPTION = isSifyFiber ? "Onetime Charges for Point To Point" : data.desccc
            ? routerItemDescOt
            : "Other ISP Links-One Time charges";
          UOM = isSifyFiber ? "Each" : null;
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.netOtc;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "0.0"
              : data.discountOtc;
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          SHIP_SITE_CODE = data.shipSiteCode;
          BILL_SITECODE = data.billSiteCode;
          (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 3) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = tempRef;
          INVENTORY_ITEM_ID = isSifyFiber ? 813294 : 813272;
          ITEM = isSifyFiber ? "POINT2POINT-RC" : data.desccc ? data.desccc : "LASTMILE-RC";
          ITEM_DESCRIPTION = isSifyFiber ? "Recurring Charges for Point To Point" : "Onetime Charges for Point To Point";
          UOM = isSifyFiber ? "Days" : null;
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = 0;
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = isSifyFiber ? "Site Connect MPLS Layer 2" : data.desccc ? "Onetime" : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.2`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (!data.desccc) {
          opgValue = {
            OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
            OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
            OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
            OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
            OPG_ATTRIBUTE8: `Open`,
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36: j == 1 ? quote.pairDetails[0].billingPattern : null,
            // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40:
              j == 1 ? quote.pairDetails[0]?.provisionType : null,
            OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
            OPG_ATTRIBUTE28: j == 1 ? data.provider : null,
            OPG_ATTRIBUTE46: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
          };
        }
        if (OPG_FORM_CONTEXT == "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote?.poDeatils?.managedNoc?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
          };
        }

        if (
          (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {};
        }

        itemsField.push({
          SCOD_ID: SCOD_ID++,
          SCQH_ID: reqId,
          SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
          ITEM_TYPE: link,
          SCLA_LINE_NO: 1,
          SCLA_LINE_DEC: count,
          BATCH_ID: reqId,
          INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
          ITEM: ITEM,
          ITEM_DESCRIPTION: ITEM_DESCRIPTION,
          ...UOM && { UOM: UOM.toString() },
          QUANTITY: 1,
          LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
          DISCOUNT: "0.0",
          NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
          NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
          ORDER_TYPE: orderType,
          ORDER_TYPE_ID: ORDER_TYPE_ID,
          SERVICE_REF_LINE_ID: service_ref_line_id,
          CONTRACT_PERIOD: 1,
          SHIP_SITE_CODE: SHIP_SITE_CODE,
          BILL_SITECODE: BILL_SITECODE,
          BILL_ADDRESS1: BILL_ADDRESS1,
          BILL_ADDRESS2: BILL_ADDRESS2,
          BILL_ADDRESS3: BILL_ADDRESS3,
          BILL_CITY: BILL_CITY,
          BILL_STATE: BILL_STATE,
          BILL_REGION: "East",
          BILL_PIN: BILL_PIN,
          BILL_TO_ID: billTo,
          SHIP_TO_ID: shipTo,
          SHIP_ADDRESS1: SHIP_ADDRESS1,
          SHIP_ADDRESS2: SHIP_ADDRESS2,
          SHIP_ADDRESS3: SHIP_ADDRESS3,
          SHIP_CITY: SHIP_CITY,
          SHIP_STATE: SHIP_STATE,
          SHIP_REGION: "East",
          SHIP_PIN: SHIP_PIN,
          BU: "NULL",
          BUSINESS_LINE: "Telecom",
          OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
          // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
          ACTIVITY: activityData,
          LINK_ID: data.LINK_ID,
          OPG_CONTEXT: OPG_FORM_CONTEXT,
          BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
          SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
          ORG_ID: ORG_ID,
          MODEL_TYPE: "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
          ...opgValue,
        });
        count++;
      }
    }

    res.send({ HEADER: headersField, ITEMS: itemsField });
  } catch (err) {
    console.log(err);
    return err;
  }
};

//shiftboth A and B   1 and banwidth
exports.post_new_erp_ordersAddressBoth = async (reqId, req, res, next) => {
  try {
    let headersField;
    let headersField_router;
    let itemsField = [];
    let itemsField_router = [];
    let router_reqId;

    let orderDate = moment().format("DD-MMM-YYYY");
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      throw `reqId Not Found`;
    }

    let vasOtc1;
    let vasArc1;
    let vasOtc2;
    let vasArc2;

    //let poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
    headersField = {
      ID: reqId,
      OPPORTUNITY_ID: 500000123456789,
      QUOTE_ID: "OSPNSE-" + reqId,
      // ORDER_TYPE: "Change",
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
      //SITECODE:quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
      SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode : quote?.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "ORM",
    };

    if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      router_reqId = updatedReqIdDoc.reqId;
      const router_quote = await NewP2PQuote.findOneAndUpdate(
        { reqId },
        { $set: { router_reqId: router_reqId } },
        { new: true }
      );
      headersField_router = {
        ID: router_reqId,
        OPPORTUNITY_ID: 500000123456789,
        QUOTE_ID: "OSPNSE-" + reqId + "-H",
        // ORDER_TYPE: "Change",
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
        //SITECODE:quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
        SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode : quote?.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode,
        IS_CMS: "false",
        ORDER_TYPE: "New",
      };
    }

    let service_ref_line_id;

    let product = [];
    let product_router = [];

    let activityData;
    if (quote.noOfLink == "single") {
      let bandwidth;

      if (quote.quoteType === "modifyBoth") {
        bandwidth = quote.pairDetails[0]?.proposedDetails?.requiredBandwidth;
      } else if (quote.quoteType === "modifyAddress") {
        bandwidth = quote.pairDetails[0]?.currentDetails?.bandwidth;
      }
      if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          ? "Shift_Upgrade" : "Shift_Downgrade";
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          shipToAddress:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          shipSiteCode:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "Router",
          ORG_ID: 425,
        };
        product.push(router), product_router.push(router);
        // router configuration charges
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          //? "Shift_A_END_Upgrade" : "Shift_A_END_Downgrade";
          ? "Shift_Upgrade" : "Shift_Downgrade"
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const router = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          shipToAddress:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          shipSiteCode:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "Router",
          ORG_ID: 425,
        };
        product.push(router), product_router.push(router);
        // router configuration charges
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          //? "Shift_B_END_Upgrade" : "Shift_B_END_Downgrade";
          ? "Shift_Upgrade" : "Shift_Downgrade"
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          shipToAddress:
            quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          shipSiteCode:
            quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo:
            quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425.gst,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "Router",
          ORG_ID: 425,
        };
        product.push(router), product_router.push(router);
        // router configuration charges
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
    } else {
      const pointA = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink1,
        netArc: quote.bandwidthPriceValue.arcPointALink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gstnNo,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_1)
      };
      product.push(pointA);
      const pointB = {
        // LINK_ID: parseInt(linkIdB_1),
        netOtc: quote.bandwidthPriceValue.otcPointBLink1,
        netArc: quote.bandwidthPriceValue.arcPointBLink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
        shipToAddress: quote.pointDetails[0].pointB[0],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[0].gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB);
      const pointA1 = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink2,
        netArc: quote.bandwidthPriceValue.arcPointALink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_2)
      };
      product.push(pointA1);
      const pointB1 = {
        // LINK_ID: parseInt(linkIdB_2),
        netOtc: quote.bandwidthPriceValue.otcPointBLink2,
        netArc: quote.bandwidthPriceValue.arcPointBLink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
        shipToAddress: quote.pointDetails[0].pointB[1],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[1].gst,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB1);

      if (quote.routerCount !== 0) {
        if (quote.routerCount == 1) {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[0].reqBandwidth
                    : quote.bandwidthDetails[0].serviceProvider
                  : quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[1].reqBandwidth
                    : quote.bandwidthDetails[1].serviceProvider,
              linkType:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkType,
              linkSpeed:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41:
                quote.routerPosition == 1 ? "Point A" : "Point B",
              MULTI_LINK_ID: quote.routerPosition == 1 ? "L1" : "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        } else {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[0].reqBandwidth
                  : quote.bandwidthDetails[0].serviceProvider,
              linkType: quote.bandwidthDetails[0].linkType,
              linkSpeed: quote.bandwidthDetails[0].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point A",
              MULTI_LINK_ID: "L1",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
          for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[1].reqBandwidth
                  : quote.bandwidthDetails[1].serviceProvider,
              linkType: quote.bandwidthDetails[1].linkType,
              linkSpeed: quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point B",
              MULTI_LINK_ID: "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        }
      }
    }
    console.log("product", product);
    console.log("product_router", product_router);
    let result1 = 0;
    let result2 = 0;

    product.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    product_router.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    let finalNumber = result1 + result2;
    const scodId = await networkDB
      .collection("reqids")
      .findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });
    // product = groupAndAlignByMultiLinkId(product)
    let SCOD_ID = scodId.reqId;
    let count = 1;
    for (const [i, data] of product.entries()) {
      /* let routerItemIdOt = data.desccc
                ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 1205466
                    : data.desccc === "Member last mile Link Commissioning and router installation"
                        ? 10913
                        : ""
                : ""; */
      let routerItemIdOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? 1205466
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? 830348
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? 10913
              : ""
        : "";

      /* let routerItemIdArc = data.desccc
          ? data.desccc === "Managed Services"
              ? 813282
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? 10518
                  : ""
          : ""; */
      let routerItemIdArc = data.desccc
        ? data.desccc === "Managed Services"
          ? 813282
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 10518
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 10518 // Assuming same AMC item ID for C8300 as C8200
              : ""
        : "";
      /*  let routerItemIdLink = data.desccc
           ? data.desccc === "Managed Services"
               ? 813289
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? 9470
                   : ""
           : ""; */
      let routerItemIdLink = data.desccc
        ? data.desccc === "Managed Services"
          ? 813289
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 9470
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 9470 // Assuming same link item ID for C8300 as C8200
              : ""
        : "";
      /* let routerItemNameOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "BBROUT000305"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "SAMSS-OT-INS"
                  : ""
          : ""; */
      let routerItemNameOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "BBROUT000305"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "BBSWIT000260"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "SAMSS-OT-INS"
              : ""
        : "";
      /*  let routerItemNameArc = data.desccc
           ? data.desccc === "Managed Services"
               ? "MANAGED NOC-RC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "AMCXX-RC-ROU"
                   : ""
           : ""; */
      let routerItemNameArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC-RC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-RC-ROU"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMCXX-RC-ROU"
              : ""
        : "";
      /* let routerItemNameLink = data.desccc
          ? data.desccc === "Managed Services"
              ? "MANAGED NOC"
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? "AMCXX-AMC"
                  : ""
          : ""; */
      let routerItemNameLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-AMC"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMCXX-AMC"
              : ""
        : "";

      /*  let routerItemDescLink = data.desccc
           ? data.desccc === "Managed Services"
               ? "Managed NOC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "Annual Maintenance Charges"
                   : ""
           : ""; */
      let routerItemDescLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Annual Maintenance Charges"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "Annual Maintenance Charges"
              : ""
        : "";

      /* let routerItemDescOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "Installation Charges"
                  : ""
          : ""; */
      let routerItemDescOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "Installation Charges"
              : ""
        : "";
      /*  let routerItemDescArc = data.desccc
           ? data.desccc === "Managed Services"
               ? "Recurring Charges for Managed NOC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "AMC Charges - Router"
                   : ""
           : ""; */
      let routerItemDescArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "Recurring Charges for Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC Charges - Router"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMC Charges - Router"
              : ""
        : "";

      /* let opgContextLink = data.desccc
          ? data.desccc === "Managed Services"
              ? "Managed NOC"
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? "AMC"
                  : ""
          : ""; */
      let opgContextLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMC"
              : ""
        : "";

      /* let opgContextOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "Product"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "Details"
                  : ""
          : ""; */
      let opgContextOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "Product"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "Product"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "Details"
              : ""
        : "";

      let orderType =
        data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
      let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
      let opgValue;

      // let loopCount = data.desccc ? 3 : 4;
      // let loopStart = data.desccc ? 1 : 0;
      let loopCount = 4;
      let loopStart = 0;
      if (data.desccc) {
        switch (data.desccc) {
          case "Member last mile Link Commissioning and router installation":
            loopCount = 3;
            loopStart = 2;
            break;
          /* case "Router (CISCO 8200 with 3 years warranty)":
          case "Router (CISCO C8300 with 3 years warranty)":
            loopCount = 2;
            loopStart = 0;
            break; */
          default:
            // Optional: handle cases where data.desccc does not match any case
            loopCount = 0;
            loopStart = 0;
            break;
        }
      }
      let LINK_ID = null
      for (let j = loopStart; j < loopCount; j++) {
        let billTo = data.billToAddress.siteUseId;
        let shipTo =
          data.shipToAddress.siteUseId || data.shipToAddress.shipToId;
        const is_linkId_required = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)")
        if (j == -1) {
          sPoint = i * 2 + 2;
          link = is_linkId_required ? "PRODUCT" : "OT";
          service_ref_line_id = null;
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          } else {
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          }
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.netOtc
              : 0;
          DISCOUNT =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountOtc
              : "0.0";
          NET_PRICE =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountIncludesOtc
              : 0;
          NET_AMOUNT =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountIncludesOtc
              : 0;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.postalCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = is_linkId_required ? null : parseInt(data.LINK_ID);
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
          ORG_ID = data.desccc ? 425 : 82;
        }
        // console.log("data",data)
        /*  console.log("data.shipToAddress",data.shipToAddress)
               console.log("data.shipToAddress.address1",data.shipToAddress.firstLineofAdddress||data.shipToAddress.address1)
               console.log("data.shipToAddress.address2",data.shipToAddress.secondLineofAdddress||data.shipToAddress.address2)
               console.log("data.shipToAddress.address3",data.shipToAddress.thirdLineofAdddress||data.shipToAddress.address3)
              */
        if (j == 0) {
          sPoint = i * 2 + 1;
          link = "LINK";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
          // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
          ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescLink
            : "Other ISP Links";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = "0.0";
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          //OPG_FORM_CONTEXT = "Not Applicable";
          //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "AMC";
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            OPG_FORM_CONTEXT = "AMC";
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          } else {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          }
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst),
            (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
          LINK_ID = is_linkId_required ? null : parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 1) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = SCOD_ID - 1;
          tempRef = SCOD_ID - 1;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
          // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
          ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
          ACTIVITY = quote.pairDetails[0]?.provisionType;
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescArc
            : "Other ISP Links-Recurring charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = data.netArc;
          DISCOUNT = data.discountArc;
          NET_PRICE = data.discountIncludesArc;
          NET_AMOUNT = data.discountIncludesArc;
          //OPG_FORM_CONTEXT = "Not Applicable";
          //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            OPG_FORM_CONTEXT = "Other ISP";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          } else {
            OPG_FORM_CONTEXT = "Other ISP";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          }
          SCLA_LINE_ID = `${sPoint}.1.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 2) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "LINK"
              : "OT";
          service_ref_line_id = null;
          ACTIVITY = quote.pairDetails[0]?.provisionType,
            BUSINESS_LINE = "Telecom";
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
          ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Other ISP Links-One Time charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.netOtc;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "0.0"
              : data.discountOtc;
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          //LINK_ID = data.desccc == "Router (CISCO 8200 with 3 years warranty)"? null : parseInt(data.LINK_ID);
          LINK_ID = is_linkId_required ? null : parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 3) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = tempRef;
          ACTIVITY = quote.pairDetails[0]?.provisionType;
          BUSINESS_LINE = "Telecom";
          INVENTORY_ITEM_ID = 813272;
          ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
          ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = 0;
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.2`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        const opg15_valu = quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" ? "Router (CISCO 8200 with 3 years warranty)" : quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)" ? "Router (CISCO C8300 with 3 years warranty)" : null
        if (!data.desccc) {
          opgValue = {
            OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
            OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
            OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
            OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
            OPG_ATTRIBUTE8: `Open`,
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36: j == 1 ? quote.pairDetails[0].billingPattern : null,
            // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40:
              j == 1 ? quote.pairDetails[0]?.provisionType : null,
            OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
            OPG_ATTRIBUTE28: j == 1 ? data.provider : null,
            OPG_ATTRIBUTE46: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
            OPG_ATTRIBUTE15: opg15_valu
          };

        }
        if (OPG_FORM_CONTEXT == 'Product') {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE25: "Available",
            OPG_ATTRIBUTE26: "NA",
            OPG_ATTRIBUTE27: "Direct Sales",
            OPG_ATTRIBUTE1: "Sale",
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE50: "Invoice",
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (OPG_FORM_CONTEXT == "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        if (OPG_FORM_CONTEXT == 'AMC') {
          opgValue = {
            OPG_ATTRIBUTE1: "CONSNT",
            OPG_ATTRIBUTE2: "Router",
            OPG_ATTRIBUTE3: "na",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE50: "Invoice",
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (OPG_FORM_CONTEXT == 'Managed NOC') {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE7: "Router",
            OPG_ATTRIBUTE14: "Configuration and Hardware Management",
            OPG_ATTRIBUTE11: "Yes",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "Annual in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Other ISP") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        console.log("jai", data.desccc, link, LINK_ID);
        itemsField.push({
          SCOD_ID: SCOD_ID++,
          //SCQH_ID: reqId,
          ...(link === "RC" && (data.desccc === "Router (CISCO 8200 with 3 years warranty)" || data.desccc === "Router (CISCO C8300 with 3 years warranty)")
            ? { SCQH_ID: `${reqId}-H` }
            : { SCQH_ID: reqId }
          ),
          SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
          ITEM_TYPE: link,
          SCLA_LINE_NO: 1,
          SCLA_LINE_DEC: count,
          BATCH_ID: reqId,
          INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
          ITEM: ITEM,
          ITEM_DESCRIPTION: ITEM_DESCRIPTION,
          QUANTITY: 1,
          LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
          DISCOUNT: "0.0",
          NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
          NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
          ORDER_TYPE: orderType,
          ORDER_TYPE_ID: ORDER_TYPE_ID,
          SERVICE_REF_LINE_ID: service_ref_line_id,
          CONTRACT_PERIOD: 1,
          SHIP_SITE_CODE: SHIP_SITE_CODE,
          BILL_SITECODE: BILL_SITECODE,
          BILL_ADDRESS1: BILL_ADDRESS1,
          BILL_ADDRESS2: BILL_ADDRESS2,
          BILL_ADDRESS3: BILL_ADDRESS3,
          BILL_CITY: BILL_CITY,
          BILL_STATE: BILL_STATE,
          BILL_REGION: "East",
          BILL_PIN: BILL_PIN,
          BILL_TO_ID: billTo,
          SHIP_TO_ID: shipTo,
          SHIP_ADDRESS1: SHIP_ADDRESS1,
          SHIP_ADDRESS2: SHIP_ADDRESS2,
          SHIP_ADDRESS3: SHIP_ADDRESS3,
          SHIP_CITY: SHIP_CITY,
          SHIP_STATE: SHIP_STATE,
          SHIP_REGION: "East",
          SHIP_PIN: SHIP_PIN,
          BU: "NULL",
          BUSINESS_LINE: BUSINESS_LINE,
          OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
          // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
          ACTIVITY: ACTIVITY,
          ...(LINK_ID && { LINK_ID: LINK_ID }),
          // LINK_ID: LINK_ID,
          OPG_CONTEXT: OPG_FORM_CONTEXT,
          BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
          SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
          ORG_ID: ORG_ID,
          MODEL_TYPE: "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
          ...opgValue,
        });
        count++;
      }
    }
    if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
      let count = 1;
      for (const [i, data] of product_router.entries()) {
        /* let routerItemIdOt = data.desccc
                  ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                      ? 1205466
                      : data.desccc === "Member last mile Link Commissioning and router installation"
                          ? 10913
                          : ""
                  : ""; */
        let routerItemIdOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 1205466
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 830348
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? 10913
                : ""
          : "";

        /* let routerItemIdArc = data.desccc
            ? data.desccc === "Managed Services"
                ? 813282
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 10518
                    : ""
            : ""; */
        let routerItemIdArc = data.desccc
          ? data.desccc === "Managed Services"
            ? 813282
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? 10518
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? 10518 // Assuming same AMC item ID for C8300 as C8200
                : ""
          : "";
        /*  let routerItemIdLink = data.desccc
            ? data.desccc === "Managed Services"
                ? 813289
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 9470
                    : ""
            : ""; */
        let routerItemIdLink = data.desccc
          ? data.desccc === "Managed Services"
            ? 813289
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? 9470
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? 9470 // Assuming same link item ID for C8300 as C8200
                : ""
          : "";
        /* let routerItemNameOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "BBROUT000305"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "SAMSS-OT-INS"
                    : ""
            : ""; */
        let routerItemNameOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "BBROUT000305"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "BBSWIT000260"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "SAMSS-OT-INS"
                : ""
          : "";
        /*  let routerItemNameArc = data.desccc
            ? data.desccc === "Managed Services"
                ? "MANAGED NOC-RC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMCXX-RC-ROU"
                    : ""
            : ""; */
        let routerItemNameArc = data.desccc
          ? data.desccc === "Managed Services"
            ? "MANAGED NOC-RC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMCXX-RC-ROU"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMCXX-RC-ROU"
                : ""
          : "";
        /* let routerItemNameLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "MANAGED NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMCXX-AMC"
                    : ""
            : ""; */
        let routerItemNameLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "MANAGED NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMCXX-AMC"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMCXX-AMC"
                : ""
          : "";

        /*  let routerItemDescLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "Annual Maintenance Charges"
                    : ""
            : ""; */
        let routerItemDescLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "Annual Maintenance Charges"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "Annual Maintenance Charges"
                : ""
          : "";

        /* let routerItemDescOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "Installation Charges"
                    : ""
            : ""; */
        let routerItemDescOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "Installation Charges"
                : ""
          : "";
        /*  let routerItemDescArc = data.desccc
            ? data.desccc === "Managed Services"
                ? "Recurring Charges for Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMC Charges - Router"
                    : ""
            : ""; */
        let routerItemDescArc = data.desccc
          ? data.desccc === "Managed Services"
            ? "Recurring Charges for Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMC Charges - Router"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMC Charges - Router"
                : ""
          : "";

        /* let opgContextLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMC"
                    : ""
            : ""; */
        let opgContextLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMC"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMC"
                : ""
          : "";

        /* let opgContextOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "Product"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "Details"
                    : ""
            : ""; */
        let opgContextOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Product"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "Product"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "Details"
                : ""
          : "";

        let orderType =
          data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
        let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
        let opgValue;

        // let loopCount = data.desccc ? 3 : 4;
        // let loopStart = data.desccc ? 1 : 0;
        let loopCount = 1;
        let loopStart = 0;
        if (data.desccc) {
          switch (data.desccc) {
            case "Router (CISCO 8200 with 3 years warranty)":
            case "Router (CISCO C8300 with 3 years warranty)":
              loopCount = 2;
              loopStart = -1;
              break;
          }
        }
        let LINK_ID = null
        for (let j = loopStart; j < loopCount; j++) {
          let billTo = data.billToAddress.siteUseId;
          let shipTo =
            data.shipToAddress.siteUseId || data.shipToAddress.shipToId;
          const is_linkId_required = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)")
          if (j == -1) {
            sPoint = i * 2 + 2;
            link = is_linkId_required ? "PRODUCT" : "OT";
            service_ref_line_id = null;
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            } else {
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            }
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
            ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescOt
              : "Onetime Charges for Point To Point";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.netOtc
                : 0;
            DISCOUNT =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountOtc
                : "0.0";
            NET_PRICE =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountIncludesOtc
                : 0;
            NET_AMOUNT =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountIncludesOtc
                : 0;
            OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.postalCode || data.shipToAddress.pincode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
            ORG_ID = data.desccc ? 425 : 82;
          }
          // console.log("data",data)
          /*  console.log("data.shipToAddress",data.shipToAddress)
                console.log("data.shipToAddress.address1",data.shipToAddress.firstLineofAdddress||data.shipToAddress.address1)
                console.log("data.shipToAddress.address2",data.shipToAddress.secondLineofAdddress||data.shipToAddress.address2)
                console.log("data.shipToAddress.address3",data.shipToAddress.thirdLineofAdddress||data.shipToAddress.address3)
                */
          if (j == 0) {
            sPoint = i * 2 + 1;
            link = "LINK";
            service_ref_line_id = null;
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
            // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
            ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescLink
              : "Other ISP Links";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = 0;
            DISCOUNT = "0.0";
            NET_PRICE = 0;
            NET_AMOUNT = 0;
            //OPG_FORM_CONTEXT = "Not Applicable";
            //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "AMC";
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              OPG_FORM_CONTEXT = "AMC";
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            } else {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            }
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst),
              (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 1) {
            sPoint = i * 2 + 1;
            link = "RC";
            service_ref_line_id = SCOD_ID - 1;
            tempRef = SCOD_ID - 1;
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
            // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
            ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescArc
              : "Other ISP Links-Recurring charges";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = data.netArc;
            DISCOUNT = data.discountArc;
            NET_PRICE = data.discountIncludesArc;
            NET_AMOUNT = data.discountIncludesArc;
            //OPG_FORM_CONTEXT = "Not Applicable";
            //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              OPG_FORM_CONTEXT = "Other ISP";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            } else {
              OPG_FORM_CONTEXT = "Other ISP";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            }
            SCLA_LINE_ID = `${sPoint}.1.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 2) {
            sPoint = i * 2 + 2;
            link =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? "LINK"
                : "OT";
            service_ref_line_id = null;
            ACTIVITY = quote.pairDetails[0]?.provisionType,
              BUSINESS_LINE = "Telecom";
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
            // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
            ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescOt
              : "Other ISP Links-One Time charges";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.netOtc;
            DISCOUNT =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? "0.0"
                : data.discountOtc;
            NET_PRICE =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.discountIncludesOtc;
            NET_AMOUNT =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.discountIncludesOtc;
            OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            //LINK_ID = data.desccc == "Router (CISCO 8200 with 3 years warranty)"? null : parseInt(data.LINK_ID);
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 3) {
            sPoint = i * 2 + 1;
            link = "RC";
            service_ref_line_id = tempRef;
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            INVENTORY_ITEM_ID = 813272;
            ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
            ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = 0;
            DISCOUNT = 0;
            NET_PRICE = 0;
            NET_AMOUNT = 0;
            OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
            SCLA_LINE_ID = `${sPoint}.1.2`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          const opg15_valu = quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" ? "Router (CISCO 8200 with 3 years warranty)" : quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)" ? "Router (CISCO C8300 with 3 years warranty)" : null
          if (!data.desccc) {
            opgValue = {
              OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
              OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
              OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
              OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
              OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
              OPG_ATTRIBUTE8: `Open`,
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE36: j == 1 ? quote.pairDetails[0].billingPattern : null,
              // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
              OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE40:
                j == 1 ? quote.pairDetails[0]?.provisionType : null,
              OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
              OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
              OPG_ATTRIBUTE28: j == 1 ? data.provider : null,
              OPG_ATTRIBUTE46: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE47: `5 Years`,
              OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
              OPG_ATTRIBUTE15: opg15_valu
            };

          }
          if (OPG_FORM_CONTEXT == 'Product') {
            opgValue = {
              OPG_ATTRIBUTE40: "New-Link",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE25: "Available",
              OPG_ATTRIBUTE26: "NA",
              OPG_ATTRIBUTE27: "Direct Sales",
              OPG_ATTRIBUTE1: "Sale",
              OPG_ATTRIBUTE36: "100% in Advance",
              OPG_ATTRIBUTE50: "Invoice",
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (OPG_FORM_CONTEXT == "Details") {
            opgValue = {
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "100% Against Installation",
              OPG_ATTRIBUTE1: "NA",
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          if (OPG_FORM_CONTEXT == 'AMC') {
            opgValue = {
              OPG_ATTRIBUTE1: "CONSNT",
              OPG_ATTRIBUTE2: "Router",
              OPG_ATTRIBUTE3: "na",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "100% in Advance",
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE50: "Invoice",
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (OPG_FORM_CONTEXT == 'Managed NOC') {
            opgValue = {
              OPG_ATTRIBUTE40: "New-Link",
              OPG_ATTRIBUTE7: "Router",
              OPG_ATTRIBUTE14: "Configuration and Hardware Management",
              OPG_ATTRIBUTE11: "Yes",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "Annual in Advance",
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE47: `5 Years`,
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (
            (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
            ITEM == "LASTMILE-RC"
          ) {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          if (
            (data.desccc && OPG_FORM_CONTEXT == "Other ISP") ||
            ITEM == "LASTMILE-RC"
          ) {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          console.log("jai", data.desccc, link, LINK_ID);
          itemsField_router.push({
            SCOD_ID: SCOD_ID++,
            //SCQH_ID: reqId,
            ...(link === "RC" && (data.desccc === "Router (CISCO 8200 with 3 years warranty)" || data.desccc === "Router (CISCO C8300 with 3 years warranty)")
              ? { SCQH_ID: `${router_reqId}-H` }
              : { SCQH_ID: router_reqId }
            ),
            SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
            ITEM_TYPE: link,
            SCLA_LINE_NO: 1,
            SCLA_LINE_DEC: count,
            BATCH_ID: router_reqId,
            INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
            ITEM: ITEM,
            ITEM_DESCRIPTION: ITEM_DESCRIPTION,
            QUANTITY: 1,
            LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
            DISCOUNT: "0.0",
            NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
            NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
            ORDER_TYPE: orderType,
            ORDER_TYPE_ID: ORDER_TYPE_ID,
            SERVICE_REF_LINE_ID: service_ref_line_id,
            CONTRACT_PERIOD: 1,
            SHIP_SITE_CODE: SHIP_SITE_CODE,
            BILL_SITECODE: BILL_SITECODE,
            BILL_ADDRESS1: BILL_ADDRESS1,
            BILL_ADDRESS2: BILL_ADDRESS2,
            BILL_ADDRESS3: BILL_ADDRESS3,
            BILL_CITY: BILL_CITY,
            BILL_STATE: BILL_STATE,
            BILL_REGION: "East",
            BILL_PIN: BILL_PIN,
            BILL_TO_ID: billTo,
            SHIP_TO_ID: shipTo,
            SHIP_ADDRESS1: SHIP_ADDRESS1,
            SHIP_ADDRESS2: SHIP_ADDRESS2,
            SHIP_ADDRESS3: SHIP_ADDRESS3,
            SHIP_CITY: SHIP_CITY,
            SHIP_STATE: SHIP_STATE,
            SHIP_REGION: "East",
            SHIP_PIN: SHIP_PIN,
            BU: "NULL",
            BUSINESS_LINE: BUSINESS_LINE,
            OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
            // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
            ACTIVITY: ACTIVITY,
            ...(LINK_ID && { LINK_ID: LINK_ID }),
            // LINK_ID: LINK_ID,
            OPG_CONTEXT: OPG_FORM_CONTEXT,
            BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
            SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
            ORG_ID: ORG_ID,
            MODEL_TYPE: "OSP-P2P",
            MULTI_LINK_ID: data.MULTI_LINK_ID,
            FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
            ...opgValue,
          });
          count++;
        }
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
      product: "NSE-modifyBoth",
      erpJson: { HEADER: headersField, ITEMS: itemsField },
    });
    console.log("erpPush", erpPush);
    try {
      const postERP = await axios.post(
        process.env.POSTERP_URL,
        { HEADER: headersField, ITEMS: itemsField },
        configDatas,
        { httpsAgent }
      );
      console.log(postERP, "postERP");
      console.log({ HEADER: headersField, ITEMS: itemsField });
      console.log("postERP.data?.STATUS", postERP.data?.STATUS);
      if (postERP.data?.STATUS === "S") {
        if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
          const erpPush_router = await db.collection("erporderjsons").insertOne({
            reqId: router_reqId,
            product: "NSE-modifyBoth",
            erpJson: { HEADER: headersField_router, ITEMS: itemsField_router },
          });
          console.log("erpPush_router", erpPush_router);
          const postERP_router = await axios.post(
            process.env.POSTERP_URL,
            { HEADER: headersField_router, ITEMS: itemsField_router },
            configDatas,
            { httpsAgent }
          )
          console.log(postERP_router, "postERP_router");
          console.log({ HEADER: headersField_router, ITEMS: itemsField_router });
          return postERP_router.data;
        }
      }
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
      try {
        errorMail.errorMail(reqId);
      } catch (mailErr) {
        console.error("Failed to send error email:", mailErr);
      }
      return "Order not placed";
    }

    // res.send({ HEADER: headersField, ITEMS: itemsField })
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
    return error;
  }
}
exports.post_new_erp_ordersAddressBoth_test1 = async (req, res, next) => {
  try {
    let { reqId } = req.body;
    if (!reqId) {
      throw `Missing Credential`;
    }

    let headersField;
    let itemsField = [];

    let orderDate = moment().format("DD-MMM-YYYY");
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      throw `reqId Not Found`;
    }

    let vasOtc1;
    let vasArc1;
    let vasOtc2;
    let vasArc2;

    //let poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
    headersField = {
      ID: reqId,
      OPPORTUNITY_ID: 500000123456789,
      QUOTE_ID: "OSPNSE-" + reqId,
      // ORDER_TYPE: "Change",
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
      //SITECODE:quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
      SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode : quote?.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "ORM",
    };
    let service_ref_line_id;

    let product = [];

    let activityData;
    if (quote.noOfLink == "single") {
      if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          ? "Shift_Upgrade" : "Shift_Downgrade";
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          //? "Shift_A_END_Upgrade" : "Shift_A_END_Downgrade";
          ? "Shift_Upgrade" : "Shift_Downgrade"
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          //? "Shift_B_END_Upgrade" : "Shift_B_END_Downgrade";
          ? "Shift_Upgrade" : "Shift_Downgrade"
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
    } else {
      const pointA = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink1,
        netArc: quote.bandwidthPriceValue.arcPointALink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gstnNo,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_1)
      };
      product.push(pointA);
      const pointB = {
        // LINK_ID: parseInt(linkIdB_1),
        netOtc: quote.bandwidthPriceValue.otcPointBLink1,
        netArc: quote.bandwidthPriceValue.arcPointBLink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
        shipToAddress: quote.pointDetails[0].pointB[0],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[0].gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB);
      const pointA1 = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink2,
        netArc: quote.bandwidthPriceValue.arcPointALink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_2)
      };
      product.push(pointA1);
      const pointB1 = {
        // LINK_ID: parseInt(linkIdB_2),
        netOtc: quote.bandwidthPriceValue.otcPointBLink2,
        netArc: quote.bandwidthPriceValue.arcPointBLink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
        shipToAddress: quote.pointDetails[0].pointB[1],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[1].gst,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB1);

      if (quote.routerCount !== 0) {
        if (quote.routerCount == 1) {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[0].reqBandwidth
                    : quote.bandwidthDetails[0].serviceProvider
                  : quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[1].reqBandwidth
                    : quote.bandwidthDetails[1].serviceProvider,
              linkType:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkType,
              linkSpeed:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41:
                quote.routerPosition == 1 ? "Point A" : "Point B",
              MULTI_LINK_ID: quote.routerPosition == 1 ? "L1" : "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        } else {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[0].reqBandwidth
                  : quote.bandwidthDetails[0].serviceProvider,
              linkType: quote.bandwidthDetails[0].linkType,
              linkSpeed: quote.bandwidthDetails[0].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point A",
              MULTI_LINK_ID: "L1",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
          for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[1].reqBandwidth
                  : quote.bandwidthDetails[1].serviceProvider,
              linkType: quote.bandwidthDetails[1].linkType,
              linkSpeed: quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point B",
              MULTI_LINK_ID: "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        }
      }
    }
    console.log("product", product);
    let result1 = 0;
    let result2 = 0;

    product.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    let finalNumber = result1 + result2;
    const scodId = await networkDB
      .collection("reqids")
      .findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });
    // product = groupAndAlignByMultiLinkId(product)
    let SCOD_ID = scodId.reqId;
    let count = 1;
    for (const [i, data] of product.entries()) {
      //console.log("data",data)
      let routerItemIdOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? 1205466
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? 10913
            : ""
        : "";
      let routerItemIdArc = data.desccc
        ? data.desccc === "Managed Services"
          ? 813282
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 10518
            : ""
        : "";
      let routerItemIdLink = data.desccc
        ? data.desccc === "Managed Services"
          ? 813289
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 9470
            : ""
        : "";
      let routerItemNameOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "BBROUT000305"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "SAMSS-OT-INS"
            : ""
        : "";
      let routerItemNameArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC-RC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-RC-ROU"
            : ""
        : "";
      let routerItemNameLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-AMC"
            : ""
        : "";

      let routerItemDescLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Annual Maintenance Charges"
            : ""
        : "";

      let routerItemDescOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "Installation Charges"
            : ""
        : "";
      let routerItemDescArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "Recurring Charges for Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC Charges - Router"
            : ""
        : "";

      let opgContextLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC"
            : ""
        : "";

      let opgContextOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "Product"
          : data.desccc ===
            "Member last mile Link Commissioning and router installation"
            ? "Details"
            : ""
        : "";

      let orderType =
        data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
      let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
      let opgValue;

      // let loopCount = data.desccc ? 3 : 4;
      // let loopStart = data.desccc ? 1 : 0;
      let loopCount = 4;
      let loopStart = 0;
      if (data.desccc) {
        switch (data.desccc) {
          case "Member last mile Link Commissioning and router installation":
            loopCount = 3;
            loopStart = 2;
            break;
          default:
            // Optional: handle cases where data.desccc does not match any case
            loopCount = 0;
            loopStart = 0;
            break;
        }
      }
      for (let j = loopStart; j < loopCount; j++) {
        let billTo = data.billToAddress.siteUseId;
        let shipTo =
          data.shipToAddress.siteUseId || data.shipToAddress.shipToId;
        if (j == -1) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "PRODUCT"
              : "OT";
          service_ref_line_id = null;
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.netOtc
              : 0;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountOtc
              : "0.0";
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountIncludesOtc
              : 0;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? data.discountIncludesOtc
              : 0;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.postalCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          // (LINK_ID = parseInt(data.LINK_ID));
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
          ORG_ID = data.desccc ? 425 : 82;
        }
        // console.log("data",data)
        /*  console.log("data.shipToAddress",data.shipToAddress)
               console.log("data.shipToAddress.address1",data.shipToAddress.firstLineofAdddress||data.shipToAddress.address1)
               console.log("data.shipToAddress.address2",data.shipToAddress.secondLineofAdddress||data.shipToAddress.address2)
               console.log("data.shipToAddress.address3",data.shipToAddress.thirdLineofAdddress||data.shipToAddress.address3)
              */ if (j == 0) {
          sPoint = i * 2 + 1;
          link = "LINK";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
          // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
          ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescLink
            : "Other ISP Links";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = "0.0";
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = "Not Applicable";
          // OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst),
            (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 1) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = SCOD_ID - 1;
          tempRef = SCOD_ID - 1;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
          // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
          ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescArc
            : "Other ISP Links-Recurring charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = data.netArc;
          DISCOUNT = data.discountArc;
          NET_PRICE = data.discountIncludesArc;
          NET_AMOUNT = data.discountIncludesArc;
          // OPG_FORM_CONTEXT = "Not Applicable";
          OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 2) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "LINK"
              : "OT";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
          ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Other ISP Links-One Time charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.netOtc;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "0.0"
              : data.discountOtc;
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          SHIP_SITE_CODE = data.shipSiteCode;
          BILL_SITECODE = data.billSiteCode;
          (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 3) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = tempRef;
          INVENTORY_ITEM_ID = 813272;
          ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
          ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = 0;
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.2`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (!data.desccc) {
          opgValue = {
            OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
            OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
            OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
            OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
            OPG_ATTRIBUTE8: `Open`,
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36:
              j == 1 ? quote.pairDetails[0].billingPattern : null,
            // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40:
              j == 1 ? quote.pairDetails[0]?.provisionType : null,
            OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
            OPG_ATTRIBUTE28: j == 1 ? data.provider : null,
            OPG_ATTRIBUTE46: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
          };
        }
        if (OPG_FORM_CONTEXT == "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote?.poDeatils?.managedNoc?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
          };
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {};
        }

        itemsField.push({
          SCOD_ID: SCOD_ID++,
          SCQH_ID: reqId,
          SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
          ITEM_TYPE: link,
          SCLA_LINE_NO: 1,
          SCLA_LINE_DEC: count,
          BATCH_ID: reqId,
          INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
          ITEM: ITEM,
          ITEM_DESCRIPTION: ITEM_DESCRIPTION,
          QUANTITY: 1,
          LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
          DISCOUNT: "0.0",
          NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
          NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
          ORDER_TYPE: orderType,
          ORDER_TYPE_ID: ORDER_TYPE_ID,
          SERVICE_REF_LINE_ID: service_ref_line_id,
          CONTRACT_PERIOD: 1,
          SHIP_SITE_CODE: SHIP_SITE_CODE,
          BILL_SITECODE: BILL_SITECODE,
          BILL_ADDRESS1: BILL_ADDRESS1,
          BILL_ADDRESS2: BILL_ADDRESS2,
          BILL_ADDRESS3: BILL_ADDRESS3,
          BILL_CITY: BILL_CITY,
          BILL_STATE: BILL_STATE,
          BILL_REGION: "East",
          BILL_PIN: BILL_PIN,
          BILL_TO_ID: billTo,
          SHIP_TO_ID: shipTo,
          SHIP_ADDRESS1: SHIP_ADDRESS1,
          SHIP_ADDRESS2: SHIP_ADDRESS2,
          SHIP_ADDRESS3: SHIP_ADDRESS3,
          SHIP_CITY: SHIP_CITY,
          SHIP_STATE: SHIP_STATE,
          SHIP_REGION: "East",
          SHIP_PIN: SHIP_PIN,
          BU: "NULL",
          BUSINESS_LINE: "Telecom",
          OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
          ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
          //ACTIVITY: activityData,
          LINK_ID: data.LINK_ID,
          OPG_CONTEXT: OPG_FORM_CONTEXT,
          BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
          SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
          ORG_ID: ORG_ID,
          MODEL_TYPE: "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
          ...opgValue,
        });
        count++;
      }
    }
    /* console.log("first");
    // res.send({ HEADER: headersField, ITEMS: itemsField })
    let apikeys = process.env.POSTERP_KEY;
    let configDatas = {
      headers: {
        apikey: apikeys,
      },
    };
    const erpPush = await  req.  networkDB.collection("erporderjsons").insertOne({
      reqId: reqId,
      product: "NSE-Modify",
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
      return "Order not placed";
    }
 */
    res.send({ HEADER: headersField, ITEMS: itemsField });
  } catch (err) {
    console.log(err);
    return err;
  }
};
exports.post_new_erp_ordersAddressBoth_test = async (req, res, next) => {
  try {
    let { reqId } = req.body;
    if (!reqId) {
      throw `Missing Credential`;
    }

    let headersField;
    let headersField_router;
    let itemsField = [];
    let itemsField_router = [];

    let orderDate = moment().format("DD-MMM-YYYY");
    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      throw `reqId Not Found`;
    }

    let vasOtc1;
    let vasArc1;
    let vasOtc2;
    let vasArc2;

    //let poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY");
    let poDate = quote?.poDeatils?.p2pLinks?.poDate
    headersField = {
      ID: reqId,
      OPPORTUNITY_ID: 500000123456789,
      QUOTE_ID: "OSPNSE-" + reqId,
      // ORDER_TYPE: "Change",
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
      //SITECODE:quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
      SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode : quote?.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode,
      IS_CMS: "false",
      ORDER_TYPE: "ORM",
    };

    if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
      const updatedReqIdDoc = await networkDB
        .collection("reqids")
        .findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      router_reqId = updatedReqIdDoc.reqId;
      const router_quote = await NewP2PQuote.findOneAndUpdate(
        { reqId },
        { $set: { router_reqId: router_reqId } },
        { new: true }
      );

      headersField_router = {
        ID: router_reqId,
        OPPORTUNITY_ID: 500000123456789,
        QUOTE_ID: "OSPNSE-" + reqId + "-H",
        // ORDER_TYPE: "Change",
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
        //SITECODE:quote?.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
        SITECODE: quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected ? quote?.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode : quote?.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode,
        IS_CMS: "false",
        ORDER_TYPE: "New",
      };
    }

    let service_ref_line_id;

    let product = [];
    let product_router = [];

    let activityData;
    if (quote.noOfLink == "single") {
      let bandwidth;

      if (quote.quoteType === "modifyBoth") {
        bandwidth = quote.pairDetails[0]?.proposedDetails?.requiredBandwidth;
      } else if (quote.quoteType === "modifyAddress") {
        bandwidth = quote.pairDetails[0]?.currentDetails?.bandwidth;
      }
      if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true &&
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          ? "Shift_Upgrade" : "Shift_Downgrade";
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          shipToAddress:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          shipSiteCode:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "Router",
          ORG_ID: 425,
        };
        product.push(router), product_router.push(router);
        // router configuration charges
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointA.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          //? "Shift_A_END_Upgrade" : "Shift_A_END_Downgrade";
          ? "Shift_Upgrade" : "Shift_Downgrade"
        const pointA = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointA.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointA.arc,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.gst,

          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointBLinkId
          ),
        };
        product.push(pointA);
        const router = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          shipToAddress:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          shipSiteCode:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo:
            quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425.gst,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "Router",
          ORG_ID: 425,
        };
        product.push(router), product_router.push(router);
        // router configuration charges
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointALinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425,

          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress425.gst
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point A",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);

      } else if (
        quote?.pairDetails[0].currentDetails.pointB.isSelected === true
      ) {
        activityData = quote.pairDetails[0]?.currentDetails?.bandwidth < quote.pairDetails[0]?.proposedDetails?.requiredBandwidth
          //? "Shift_B_END_Upgrade" : "Shift_B_END_Downgrade";
          ? "Shift_Upgrade" : "Shift_Downgrade"
        const pointB = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          netArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: quote.pairDetails[0]?.pricingDetails?.pointB.otc,
          discountIncludesArc: quote.pairDetails[0]?.pricingDetails?.pointB.arc,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails.pointB,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress,

          billToAddress: quote.billingAddress.billAddress82,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress82?.gst
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress82?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.gstnNo,

          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          OPG_ATTRIBUTE42: parseInt(
            quote.pairDetails[0]?.currentDetails.pointALinkId
          ),
        };
        product.push(pointB);
        const router = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          bandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.router}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          shipToAddress:
            quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          shipSiteCode:
            quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo:
            quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425.gst,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO 8200 with 3 years warranty)"
            ? "Router (CISCO 8200 with 3 years warranty)"
            : quote.pairDetails[0]?.proposedDetails?.router_type === "Router (CISCO C8300 with 3 years warranty)"
              ? "Router (CISCO C8300 with 3 years warranty)"
              : "Router",
          ORG_ID: 425,
        };
        product.push(router), product_router.push(router);
        // router configuration charges
        const router_1 = {
          LINK_ID: parseInt(quote.pairDetails[0]?.currentDetails.pointBLinkId),
          netOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          netArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          discountOtc: 0,
          discountArc: 0,
          //bandwidth: quote.pairDetails[0]?.currentDetails?.bandwidth,
          bandwidth: quote.pairDetails[0]?.proposedDetails?.requiredBandwidth,
          provider: quote.pairDetails[0]?.proposedDetails?.provider,
          linkType: quote.pairDetails[0]?.currentDetails?.linkType,
          linkSpeed: quote.pairDetails[0]?.currentDetails?.linkSpeed,
          discountIncludesOtc: `${quote.pairDetails[0]?.pricingDetails?.Router_otc}.00`,
          discountIncludesArc: `${quote.pairDetails[0]?.pricingDetails?.Router_arc}.00`,
          //shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointA,
          shipToAddress: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425,
          billToAddress: quote.billingAddress.billAddress425,
          //shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA.shipSiteCode,
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB?.shipAddress425?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.siteCode,
          billSiteCode: quote.billingAddress.billAddress425.siteCode,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointB
            ? quote.pairDetails[0]?.proposedDetails?.pointB.shipAddress425?.gst
            : quote.pairDetails[0]?.currentDetails?.pointB?.shipAddress425?.gst,
          //shipGstNo,
          OPG_ATTRIBUTE41: "Point B",
          MULTI_LINK_ID: "L1",
          desccc: "Member last mile Link Commissioning and router installation",
        };
        product.push(router_1);
      }
    } else {
      const pointA = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink1,
        netArc: quote.bandwidthPriceValue.arcPointALink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gstnNo,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_1)
      };
      product.push(pointA);
      const pointB = {
        // LINK_ID: parseInt(linkIdB_1),
        netOtc: quote.bandwidthPriceValue.otcPointBLink1,
        netArc: quote.bandwidthPriceValue.arcPointBLink1,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[0].reqBandwidth
            : quote.bandwidthDetails[0].serviceProvider,
        linkType: quote.bandwidthDetails[0].linkType,
        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
        shipToAddress: quote.pointDetails[0].pointB[0],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[0].gstnNo,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L1",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB);
      const pointA1 = {
        // LINK_ID: parseInt(linkIdA),
        netOtc: quote.bandwidthPriceValue.otcPointALink2,
        netArc: quote.bandwidthPriceValue.arcPointALink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
        OPG_ATTRIBUTE41: "Point A",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdB_2)
      };
      product.push(pointA1);
      const pointB1 = {
        // LINK_ID: parseInt(linkIdB_2),
        netOtc: quote.bandwidthPriceValue.otcPointBLink2,
        netArc: quote.bandwidthPriceValue.arcPointBLink2,
        discountOtc: 0,
        discountArc: 0,
        bandwidth:
          quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
            ? quote.bandwidthDetails[1].reqBandwidth
            : quote.bandwidthDetails[1].serviceProvider,
        linkType: quote.bandwidthDetails[1].linkType,
        linkSpeed: quote.bandwidthDetails[1].linkSpeed,
        discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
        discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
        shipToAddress: quote.pointDetails[0].pointB[1],
        billToAddress: quote.pointDetails[0].pointA[0].billing,
        shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
        shipGstNo: quote.pointDetails[0].pointB[1].gst,
        OPG_ATTRIBUTE41: "Point B",
        MULTI_LINK_ID: "L2",
        // OPG_ATTRIBUTE42: parseInt(linkIdA)
      };
      product.push(pointB1);

      if (quote.routerCount !== 0) {
        if (quote.routerCount == 1) {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[0].reqBandwidth
                    : quote.bandwidthDetails[0].serviceProvider
                  : quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                    ? quote.bandwidthDetails[1].reqBandwidth
                    : quote.bandwidthDetails[1].serviceProvider,
              linkType:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkType,
              linkSpeed:
                quote.routerPosition == 1
                  ? quote.bandwidthDetails[0].linkType
                  : quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41:
                quote.routerPosition == 1 ? "Point A" : "Point B",
              MULTI_LINK_ID: quote.routerPosition == 1 ? "L1" : "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        } else {
          for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[0].reqBandwidth
                  : quote.bandwidthDetails[0].serviceProvider,
              linkType: quote.bandwidthDetails[0].linkType,
              linkSpeed: quote.bandwidthDetails[0].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point A",
              MULTI_LINK_ID: "L1",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
          for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
            const router_1 = {
              netOtc: `${dataValue.otc}.00`,
              netArc: `${dataValue.arc}.00`,
              discountOtc: 0,
              discountArc: 0,
              bandwidth:
                quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                  ? quote.bandwidthDetails[1].reqBandwidth
                  : quote.bandwidthDetails[1].serviceProvider,
              linkType: quote.bandwidthDetails[1].linkType,
              linkSpeed: quote.bandwidthDetails[1].linkSpeed,
              discountIncludesOtc: `${dataValue.otc}.00`,
              discountIncludesArc: `${dataValue.arc}.00`,
              shipToAddress: quote.pointDetails[0].pointA[0].shipping,
              billToAddress: quote.pointDetails[0].pointA[0].billing,
              shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
              billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
              shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
              OPG_ATTRIBUTE41: "Point B",
              MULTI_LINK_ID: "L2",
              desccc: dataValue.desc,
            };
            product.push(router_1);
          }
        }
      }
    }
    console.log("product", product);
    console.log("product_router", product_router);
    let result1 = 0;
    let result2 = 0;

    product.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    product_router.forEach((item) => {
      if (!item.desccc) {
        result1 += 4;
      } else {
        result2 += 2;
      }
    });
    let finalNumber = result1 + result2;
    const scodId = await networkDB
      .collection("reqids")
      .findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });
    // product = groupAndAlignByMultiLinkId(product)
    let SCOD_ID = scodId.reqId;
    let count = 1;
    for (const [i, data] of product.entries()) {
      /* let routerItemIdOt = data.desccc
                ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 1205466
                    : data.desccc === "Member last mile Link Commissioning and router installation"
                        ? 10913
                        : ""
                : ""; */
      let routerItemIdOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? 1205466
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? 830348
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? 10913
              : ""
        : "";

      /* let routerItemIdArc = data.desccc
          ? data.desccc === "Managed Services"
              ? 813282
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? 10518
                  : ""
          : ""; */
      let routerItemIdArc = data.desccc
        ? data.desccc === "Managed Services"
          ? 813282
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 10518
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 10518 // Assuming same AMC item ID for C8300 as C8200
              : ""
        : "";
      /*  let routerItemIdLink = data.desccc
           ? data.desccc === "Managed Services"
               ? 813289
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? 9470
                   : ""
           : ""; */
      let routerItemIdLink = data.desccc
        ? data.desccc === "Managed Services"
          ? 813289
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 9470
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 9470 // Assuming same link item ID for C8300 as C8200
              : ""
        : "";
      /* let routerItemNameOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "BBROUT000305"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "SAMSS-OT-INS"
                  : ""
          : ""; */
      let routerItemNameOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "BBROUT000305"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "BBSWIT000260"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "SAMSS-OT-INS"
              : ""
        : "";
      /*  let routerItemNameArc = data.desccc
           ? data.desccc === "Managed Services"
               ? "MANAGED NOC-RC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "AMCXX-RC-ROU"
                   : ""
           : ""; */
      let routerItemNameArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC-RC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-RC-ROU"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMCXX-RC-ROU"
              : ""
        : "";
      /* let routerItemNameLink = data.desccc
          ? data.desccc === "Managed Services"
              ? "MANAGED NOC"
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? "AMCXX-AMC"
                  : ""
          : ""; */
      let routerItemNameLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "MANAGED NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMCXX-AMC"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMCXX-AMC"
              : ""
        : "";

      /*  let routerItemDescLink = data.desccc
           ? data.desccc === "Managed Services"
               ? "Managed NOC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "Annual Maintenance Charges"
                   : ""
           : ""; */
      let routerItemDescLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Annual Maintenance Charges"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "Annual Maintenance Charges"
              : ""
        : "";

      /* let routerItemDescOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "Installation Charges"
                  : ""
          : ""; */
      let routerItemDescOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "Installation Charges"
              : ""
        : "";
      /*  let routerItemDescArc = data.desccc
           ? data.desccc === "Managed Services"
               ? "Recurring Charges for Managed NOC"
               : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                   ? "AMC Charges - Router"
                   : ""
           : ""; */
      let routerItemDescArc = data.desccc
        ? data.desccc === "Managed Services"
          ? "Recurring Charges for Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC Charges - Router"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMC Charges - Router"
              : ""
        : "";

      /* let opgContextLink = data.desccc
          ? data.desccc === "Managed Services"
              ? "Managed NOC"
              : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                  ? "AMC"
                  : ""
          : ""; */
      let opgContextLink = data.desccc
        ? data.desccc === "Managed Services"
          ? "Managed NOC"
          : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "AMC"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "AMC"
              : ""
        : "";

      /* let opgContextOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "Product"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                  ? "Details"
                  : ""
          : ""; */
      let opgContextOt = data.desccc
        ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
          ? "Product"
          : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ? "Product"
            : data.desccc === "Member last mile Link Commissioning and router installation"
              ? "Details"
              : ""
        : "";

      let orderType =
        data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
      let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
      let opgValue;

      // let loopCount = data.desccc ? 3 : 4;
      // let loopStart = data.desccc ? 1 : 0;
      let loopCount = 4;
      let loopStart = 0;
      if (data.desccc) {
        switch (data.desccc) {
          case "Member last mile Link Commissioning and router installation":
            loopCount = 3;
            loopStart = 2;
            break;
          /* case "Router (CISCO 8200 with 3 years warranty)":
          case "Router (CISCO C8300 with 3 years warranty)":
            loopCount = 2;
            loopStart = 0;
            break; */
          default:
            // Optional: handle cases where data.desccc does not match any case
            loopCount = 0;
            loopStart = 0;
            break;
        }
      }
      let LINK_ID = null
      for (let j = loopStart; j < loopCount; j++) {
        let billTo = data.billToAddress.siteUseId;
        let shipTo =
          data.shipToAddress.siteUseId || data.shipToAddress.shipToId;
        const is_linkId_required = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)")
        if (j == -1) {
          sPoint = i * 2 + 2;
          link = is_linkId_required ? "PRODUCT" : "OT";
          service_ref_line_id = null;
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          } else {
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          }
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.netOtc
              : 0;
          DISCOUNT =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountOtc
              : "0.0";
          NET_PRICE =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountIncludesOtc
              : 0;
          NET_AMOUNT =
            (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc == "Router (CISCO C8300 with 3 years warranty)")
              ? data.discountIncludesOtc
              : 0;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.postalCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = is_linkId_required ? null : parseInt(data.LINK_ID);
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
          ORG_ID = data.desccc ? 425 : 82;
        }
        // console.log("data",data)
        /*  console.log("data.shipToAddress",data.shipToAddress)
               console.log("data.shipToAddress.address1",data.shipToAddress.firstLineofAdddress||data.shipToAddress.address1)
               console.log("data.shipToAddress.address2",data.shipToAddress.secondLineofAdddress||data.shipToAddress.address2)
               console.log("data.shipToAddress.address3",data.shipToAddress.thirdLineofAdddress||data.shipToAddress.address3)
              */
        if (j == 0) {
          sPoint = i * 2 + 1;
          link = "LINK";
          service_ref_line_id = null;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
          // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
          ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescLink
            : "Other ISP Links";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = "0.0";
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          //OPG_FORM_CONTEXT = "Not Applicable";
          //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "AMC";
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            OPG_FORM_CONTEXT = "AMC";
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          } else {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          }
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst),
            (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
          LINK_ID = is_linkId_required ? null : parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 1) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = SCOD_ID - 1;
          tempRef = SCOD_ID - 1;
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
          // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
          ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
          ACTIVITY = quote.pairDetails[0]?.provisionType;
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescArc
            : "Other ISP Links-Recurring charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = data.netArc;
          DISCOUNT = data.discountArc;
          NET_PRICE = data.discountIncludesArc;
          NET_AMOUNT = data.discountIncludesArc;
          //OPG_FORM_CONTEXT = "Not Applicable";
          //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
          if (
            data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
            data.desccc === "Router (CISCO C8300 with 3 years warranty)"
          ) {
            OPG_FORM_CONTEXT = "Not Applicable";
            ACTIVITY = "New-Link";
            BUSINESS_LINE = "CMS";
          } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
            OPG_FORM_CONTEXT = "Other ISP";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          } else {
            OPG_FORM_CONTEXT = "Other ISP";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
          }
          SCLA_LINE_ID = `${sPoint}.1.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 2) {
          sPoint = i * 2 + 2;
          link =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "LINK"
              : "OT";
          service_ref_line_id = null;
          ACTIVITY = quote.pairDetails[0]?.provisionType,
            BUSINESS_LINE = "Telecom";
          // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
          // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
          // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
          INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
          ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
          ITEM_DESCRIPTION = data.desccc
            ? routerItemDescOt
            : "Other ISP Links-One Time charges";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.netOtc;
          DISCOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? "0.0"
              : data.discountOtc;
          NET_PRICE =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          NET_AMOUNT =
            data.desccc == "Router (CISCO 8200 with 3 years warranty)"
              ? 0
              : data.discountIncludesOtc;
          OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
          SCLA_LINE_ID = `${sPoint}.1`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          //LINK_ID = data.desccc == "Router (CISCO 8200 with 3 years warranty)"? null : parseInt(data.LINK_ID);
          LINK_ID = is_linkId_required ? null : parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        if (j == 3) {
          sPoint = i * 2 + 1;
          link = "RC";
          service_ref_line_id = tempRef;
          ACTIVITY = quote.pairDetails[0]?.provisionType;
          BUSINESS_LINE = "Telecom";
          INVENTORY_ITEM_ID = 813272;
          ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
          ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
          orderType = data.desccc ? orderType : "STLIN_TS_DOM";
          ORDER_TYPE_ID = data.desccc ? orderId : 1541;
          LIST_PRICE = 0;
          DISCOUNT = 0;
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
          SCLA_LINE_ID = `${sPoint}.1.2`;
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2
              ? data.billToAddress.address2
              : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3
              ? data.billToAddress.address3
              : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN =
              data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 =
              data.shipToAddress.address1 ||
              data.shipToAddress.firstLineofAdddress),
            (SHIP_ADDRESS2 =
              data.shipToAddress.address2 ||
              data.shipToAddress.secondLineofAdddress),
            (SHIP_ADDRESS3 =
              data.shipToAddress.address3 ||
              data.shipToAddress.thirdLineofAdddress || "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN =
              data.shipToAddress.pincode || data.shipToAddress.postalCode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gst);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          LINK_ID = parseInt(data.LINK_ID);
          OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
          ORG_ID = data.desccc ? 425 : 82;
        }
        const opg15_valu = quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" ? "Router (CISCO 8200 with 3 years warranty)" : quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)" ? "Router (CISCO C8300 with 3 years warranty)" : null
        if (!data.desccc) {
          opgValue = {
            OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
            OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
            OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
            OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
            OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
            OPG_ATTRIBUTE8: `Open`,
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE36: j == 1 ? quote.pairDetails[0].billingPattern : null,
            // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
            OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE40:
              j == 1 ? quote.pairDetails[0]?.provisionType : null,
            OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
            OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
            OPG_ATTRIBUTE28: j == 1 ? data.provider : null,
            OPG_ATTRIBUTE46: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
            OPG_ATTRIBUTE15: opg15_valu
          };

        }
        if (OPG_FORM_CONTEXT == 'Product') {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE25: "Available",
            OPG_ATTRIBUTE26: "NA",
            OPG_ATTRIBUTE27: "Direct Sales",
            OPG_ATTRIBUTE1: "Sale",
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE50: "Invoice",
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (OPG_FORM_CONTEXT == "Details") {
          opgValue = {
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% Against Installation",
            OPG_ATTRIBUTE1: "NA",
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        if (OPG_FORM_CONTEXT == 'AMC') {
          opgValue = {
            OPG_ATTRIBUTE1: "CONSNT",
            OPG_ATTRIBUTE2: "Router",
            OPG_ATTRIBUTE3: "na",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "100% in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE50: "Invoice",
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (OPG_FORM_CONTEXT == 'Managed NOC') {
          opgValue = {
            OPG_ATTRIBUTE40: "New-Link",
            OPG_ATTRIBUTE7: "Router",
            OPG_ATTRIBUTE14: "Configuration and Hardware Management",
            OPG_ATTRIBUTE11: "Yes",
            OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
            OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
            OPG_ATTRIBUTE36: "Annual in Advance",
            OPG_ATTRIBUTE35: `30 Days`,
            OPG_ATTRIBUTE47: `5 Years`,
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          }
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        if (
          (data.desccc && OPG_FORM_CONTEXT == "Other ISP") ||
          ITEM == "LASTMILE-RC"
        ) {
          opgValue = {
            OPG_ATTRIBUTE15: opg15_valu
          };
        }
        console.log("jai", data.desccc, link, LINK_ID);
        itemsField.push({
          SCOD_ID: SCOD_ID++,
          //SCQH_ID: reqId,
          ...(link === "RC" && (data.desccc === "Router (CISCO 8200 with 3 years warranty)" || data.desccc === "Router (CISCO C8300 with 3 years warranty)")
            ? { SCQH_ID: `${reqId}-H` }
            : { SCQH_ID: reqId }
          ),
          SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
          ITEM_TYPE: link,
          SCLA_LINE_NO: 1,
          SCLA_LINE_DEC: count,
          BATCH_ID: reqId,
          INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
          ITEM: ITEM,
          ITEM_DESCRIPTION: ITEM_DESCRIPTION,
          QUANTITY: 1,
          LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
          DISCOUNT: "0.0",
          NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
          NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
          ORDER_TYPE: orderType,
          ORDER_TYPE_ID: ORDER_TYPE_ID,
          SERVICE_REF_LINE_ID: service_ref_line_id,
          CONTRACT_PERIOD: 1,
          SHIP_SITE_CODE: SHIP_SITE_CODE,
          BILL_SITECODE: BILL_SITECODE,
          BILL_ADDRESS1: BILL_ADDRESS1,
          BILL_ADDRESS2: BILL_ADDRESS2,
          BILL_ADDRESS3: BILL_ADDRESS3,
          BILL_CITY: BILL_CITY,
          BILL_STATE: BILL_STATE,
          BILL_REGION: "East",
          BILL_PIN: BILL_PIN,
          BILL_TO_ID: billTo,
          SHIP_TO_ID: shipTo,
          SHIP_ADDRESS1: SHIP_ADDRESS1,
          SHIP_ADDRESS2: SHIP_ADDRESS2,
          SHIP_ADDRESS3: SHIP_ADDRESS3,
          SHIP_CITY: SHIP_CITY,
          SHIP_STATE: SHIP_STATE,
          SHIP_REGION: "East",
          SHIP_PIN: SHIP_PIN,
          BU: "NULL",
          BUSINESS_LINE: BUSINESS_LINE,
          OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
          // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
          ACTIVITY: ACTIVITY,
          ...(LINK_ID && { LINK_ID: LINK_ID }),
          // LINK_ID: LINK_ID,
          OPG_CONTEXT: OPG_FORM_CONTEXT,
          BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
          SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
          ORG_ID: ORG_ID,
          MODEL_TYPE: "OSP-P2P",
          MULTI_LINK_ID: data.MULTI_LINK_ID,
          FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
          ...opgValue,
        });
        count++;
      }
    }
    //header
    if (quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" || quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)") {
      let count = 1;
      for (const [i, data] of product_router.entries()) {
        /* let routerItemIdOt = data.desccc
                  ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                      ? 1205466
                      : data.desccc === "Member last mile Link Commissioning and router installation"
                          ? 10913
                          : ""
                  : ""; */
        let routerItemIdOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? 1205466
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? 830348
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? 10913
                : ""
          : "";

        /* let routerItemIdArc = data.desccc
            ? data.desccc === "Managed Services"
                ? 813282
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 10518
                    : ""
            : ""; */
        let routerItemIdArc = data.desccc
          ? data.desccc === "Managed Services"
            ? 813282
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? 10518
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? 10518 // Assuming same AMC item ID for C8300 as C8200
                : ""
          : "";
        /*  let routerItemIdLink = data.desccc
            ? data.desccc === "Managed Services"
                ? 813289
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? 9470
                    : ""
            : ""; */
        let routerItemIdLink = data.desccc
          ? data.desccc === "Managed Services"
            ? 813289
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? 9470
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? 9470 // Assuming same link item ID for C8300 as C8200
                : ""
          : "";
        /* let routerItemNameOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "BBROUT000305"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "SAMSS-OT-INS"
                    : ""
            : ""; */
        let routerItemNameOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "BBROUT000305"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "BBSWIT000260"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "SAMSS-OT-INS"
                : ""
          : "";
        /*  let routerItemNameArc = data.desccc
            ? data.desccc === "Managed Services"
                ? "MANAGED NOC-RC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMCXX-RC-ROU"
                    : ""
            : ""; */
        let routerItemNameArc = data.desccc
          ? data.desccc === "Managed Services"
            ? "MANAGED NOC-RC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMCXX-RC-ROU"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMCXX-RC-ROU"
                : ""
          : "";
        /* let routerItemNameLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "MANAGED NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMCXX-AMC"
                    : ""
            : ""; */
        let routerItemNameLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "MANAGED NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMCXX-AMC"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMCXX-AMC"
                : ""
          : "";

        /*  let routerItemDescLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "Annual Maintenance Charges"
                    : ""
            : ""; */
        let routerItemDescLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "Annual Maintenance Charges"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "Annual Maintenance Charges"
                : ""
          : "";

        /* let routerItemDescOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "Installation Charges"
                    : ""
            : ""; */
        let routerItemDescOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "C8200L-1N-4T : Cisco Catalyst 8200L with 1-NIM slot and 4x1G WAN ports"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "C8300-1N1S-6T : Cisco Catalyst C8300-1N1S-6T Router"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "Installation Charges"
                : ""
          : "";
        /*  let routerItemDescArc = data.desccc
            ? data.desccc === "Managed Services"
                ? "Recurring Charges for Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMC Charges - Router"
                    : ""
            : ""; */
        let routerItemDescArc = data.desccc
          ? data.desccc === "Managed Services"
            ? "Recurring Charges for Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMC Charges - Router"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMC Charges - Router"
                : ""
          : "";

        /* let opgContextLink = data.desccc
            ? data.desccc === "Managed Services"
                ? "Managed NOC"
                : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                    ? "AMC"
                    : ""
            : ""; */
        let opgContextLink = data.desccc
          ? data.desccc === "Managed Services"
            ? "Managed NOC"
            : data.desccc === "Router (CISCO 8200 with 3 years warranty)"
              ? "AMC"
              : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
                ? "AMC"
                : ""
          : "";

        /* let opgContextOt = data.desccc
            ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
                ? "Product"
                : data.desccc === "Member last mile Link Commissioning and router installation"
                    ? "Details"
                    : ""
            : ""; */
        let opgContextOt = data.desccc
          ? data.desccc === "Router (CISCO 8200 with 3 years warranty)"
            ? "Product"
            : data.desccc === "Router (CISCO C8300 with 3 years warranty)"
              ? "Product"
              : data.desccc === "Member last mile Link Commissioning and router installation"
                ? "Details"
                : ""
          : "";

        let orderType =
          data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
        let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
        let opgValue;

        // let loopCount = data.desccc ? 3 : 4;
        // let loopStart = data.desccc ? 1 : 0;
        let loopCount = 1;
        let loopStart = 0;
        if (data.desccc) {
          switch (data.desccc) {
            case "Router (CISCO 8200 with 3 years warranty)":
            case "Router (CISCO C8300 with 3 years warranty)":
              loopCount = 2;
              loopStart = -1;
              break;
          }
        }
        let LINK_ID = null
        for (let j = loopStart; j < loopCount; j++) {
          let billTo = data.billToAddress.siteUseId;
          let shipTo =
            data.shipToAddress.siteUseId || data.shipToAddress.shipToId;
          const is_linkId_required = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)")
          if (j == -1) {
            sPoint = i * 2 + 2;
            link = is_linkId_required ? "PRODUCT" : "OT";
            service_ref_line_id = null;
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            } else {
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            }
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
            ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescOt
              : "Onetime Charges for Point To Point";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.netOtc
                : 0;
            DISCOUNT =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountOtc
                : "0.0";
            NET_PRICE =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountIncludesOtc
                : 0;
            NET_AMOUNT =
              (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                ? data.discountIncludesOtc
                : 0;
            OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.postalCode || data.shipToAddress.pincode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
            ORG_ID = data.desccc ? 425 : 82;
          }
          // console.log("data",data)
          /*  console.log("data.shipToAddress",data.shipToAddress)
                console.log("data.shipToAddress.address1",data.shipToAddress.firstLineofAdddress||data.shipToAddress.address1)
                console.log("data.shipToAddress.address2",data.shipToAddress.secondLineofAdddress||data.shipToAddress.address2)
                console.log("data.shipToAddress.address3",data.shipToAddress.thirdLineofAdddress||data.shipToAddress.address3)
                */
          if (j == 0) {
            sPoint = i * 2 + 1;
            link = "LINK";
            service_ref_line_id = null;
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
            // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 1190396; //doubt
            ITEM = data.desccc ? routerItemNameLink : "OTHER-ISP";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescLink
              : "Other ISP Links";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = 0;
            DISCOUNT = "0.0";
            NET_PRICE = 0;
            NET_AMOUNT = 0;
            //OPG_FORM_CONTEXT = "Not Applicable";
            //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "AMC";
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              OPG_FORM_CONTEXT = "AMC";
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            } else {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            }
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst),
              (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 1) {
            sPoint = i * 2 + 1;
            link = "RC";
            service_ref_line_id = SCOD_ID - 1;
            tempRef = SCOD_ID - 1;
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
            // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 1190397;
            ITEM = data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescArc
              : "Other ISP Links-Recurring charges";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = data.netArc;
            DISCOUNT = data.discountArc;
            NET_PRICE = data.discountIncludesArc;
            NET_AMOUNT = data.discountIncludesArc;
            //OPG_FORM_CONTEXT = "Not Applicable";
            //OPG_FORM_CONTEXT = data.desccc ? opgContextLink : "Other ISP";
            if (
              data.desccc === "Router (CISCO 8200 with 3 years warranty)" ||
              data.desccc === "Router (CISCO C8300 with 3 years warranty)"
            ) {
              OPG_FORM_CONTEXT = "Not Applicable";
              ACTIVITY = "New-Link";
              BUSINESS_LINE = "CMS";
            } else if (data.desccc === "Member last mile Link Commissioning and router installation") {
              OPG_FORM_CONTEXT = "Other ISP";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            } else {
              OPG_FORM_CONTEXT = "Other ISP";
              ACTIVITY = quote.pairDetails[0]?.provisionType;
              BUSINESS_LINE = "Telecom";
            }
            SCLA_LINE_ID = `${sPoint}.1.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 2) {
            sPoint = i * 2 + 2;
            link =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? "LINK"
                : "OT";
            service_ref_line_id = null;
            ACTIVITY = quote.pairDetails[0]?.provisionType,
              BUSINESS_LINE = "Telecom";
            // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
            // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
            // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
            INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 1190398;
            ITEM = data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
            ITEM_DESCRIPTION = data.desccc
              ? routerItemDescOt
              : "Other ISP Links-One Time charges";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.netOtc;
            DISCOUNT =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? "0.0"
                : data.discountOtc;
            NET_PRICE =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.discountIncludesOtc;
            NET_AMOUNT =
              data.desccc == "Router (CISCO 8200 with 3 years warranty)"
                ? 0
                : data.discountIncludesOtc;
            OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
            SCLA_LINE_ID = `${sPoint}.1`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            //LINK_ID = data.desccc == "Router (CISCO 8200 with 3 years warranty)"? null : parseInt(data.LINK_ID);
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          if (j == 3) {
            sPoint = i * 2 + 1;
            link = "RC";
            service_ref_line_id = tempRef;
            ACTIVITY = quote.pairDetails[0]?.provisionType;
            BUSINESS_LINE = "Telecom";
            INVENTORY_ITEM_ID = 813272;
            ITEM = data.desccc ? data.desccc : "LASTMILE-RC";
            ITEM_DESCRIPTION = "Onetime Charges for Point To Point";
            orderType = data.desccc ? orderType : "STLIN_TS_DOM";
            ORDER_TYPE_ID = data.desccc ? orderId : 1541;
            LIST_PRICE = 0;
            DISCOUNT = 0;
            NET_PRICE = 0;
            NET_AMOUNT = 0;
            OPG_FORM_CONTEXT = data.desccc ? "Onetime" : "Other ISP";
            SCLA_LINE_ID = `${sPoint}.1.2`;
            (SHIP_SITE_CODE = data.shipSiteCode),
              (BILL_SITECODE = data.billSiteCode),
              (BILL_ADDRESS1 = data.billToAddress.address1),
              (BILL_ADDRESS2 = data.billToAddress.address2
                ? data.billToAddress.address2
                : "-"),
              (BILL_ADDRESS3 = data.billToAddress.address3
                ? data.billToAddress.address3
                : "-"),
              (BILL_CITY = data.billToAddress.city),
              (BILL_STATE = data.billToAddress.state),
              (BILL_PIN =
                data.billToAddress.pinCode || data.billToAddress.pincode),
              (SHIP_ADDRESS1 =
                data.shipToAddress.address1 ||
                data.shipToAddress.firstLineofAdddress),
              (SHIP_ADDRESS2 =
                data.shipToAddress.address2 ||
                data.shipToAddress.secondLineofAdddress),
              (SHIP_ADDRESS3 =
                data.shipToAddress.address3 ||
                data.shipToAddress.thirdLineofAdddress || "-"),
              (SHIP_CITY = data.shipToAddress.city),
              (SHIP_STATE = data.shipToAddress.state),
              (SHIP_PIN =
                data.shipToAddress.pincode || data.shipToAddress.postalCode),
              (SHIP_GST_NO = data.shipGstNo),
              (BILL_GST_NO = data.billToAddress.gst);
            OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
            LINK_ID = parseInt(data.LINK_ID);
            OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42;
            ORG_ID = data.desccc ? 425 : 82;
          }
          const opg15_valu = quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO 8200 with 3 years warranty)" ? "Router (CISCO 8200 with 3 years warranty)" : quote.pairDetails[0].proposedDetails.router_type === "Router (CISCO C8300 with 3 years warranty)" ? "Router (CISCO C8300 with 3 years warranty)" : null
          if (!data.desccc) {
            opgValue = {
              OPG_ATTRIBUTE1: j == 1 ? data.linkType : null,
              OPG_ATTRIBUTE2: j == 1 ? data.bandwidth : null,
              OPG_ATTRIBUTE3: j == 1 ? "Mbps" : null,
              OPG_ATTRIBUTE4: j == 1 ? "Leased Line" : null,
              OPG_ATTRIBUTE5: j == 1 ? "EVPL" : null,
              OPG_ATTRIBUTE8: `Open`,
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE36: j == 1 ? quote.pairDetails[0].billingPattern : null,
              // OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poRefNo,
              OPG_ATTRIBUTE38: quote?.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE40:
                j == 1 ? quote.pairDetails[0]?.provisionType : null,
              OPG_ATTRIBUTE41: j == 1 ? OPG_ATTRIBUTE41 : null,
              OPG_ATTRIBUTE42: j == 1 ? OPG_ATTRIBUTE42 : null,
              OPG_ATTRIBUTE28: j == 1 ? data.provider : null,
              OPG_ATTRIBUTE46: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE47: `5 Years`,
              OPG_ATTRIBUTE50: j == 1 ? "Invoice" : null,
              OPG_ATTRIBUTE15: opg15_valu
            };

          }
          if (OPG_FORM_CONTEXT == 'Product') {
            opgValue = {
              OPG_ATTRIBUTE40: "New-Link",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE25: "Available",
              OPG_ATTRIBUTE26: "NA",
              OPG_ATTRIBUTE27: "Direct Sales",
              OPG_ATTRIBUTE1: "Sale",
              OPG_ATTRIBUTE36: "100% in Advance",
              OPG_ATTRIBUTE50: "Invoice",
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (OPG_FORM_CONTEXT == "Details") {
            opgValue = {
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "100% Against Installation",
              OPG_ATTRIBUTE1: "NA",
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          if (OPG_FORM_CONTEXT == 'AMC') {
            opgValue = {
              OPG_ATTRIBUTE1: "CONSNT",
              OPG_ATTRIBUTE2: "Router",
              OPG_ATTRIBUTE3: "na",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "100% in Advance",
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE50: "Invoice",
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (OPG_FORM_CONTEXT == 'Managed NOC') {
            opgValue = {
              OPG_ATTRIBUTE40: "New-Link",
              OPG_ATTRIBUTE7: "Router",
              OPG_ATTRIBUTE14: "Configuration and Hardware Management",
              OPG_ATTRIBUTE11: "Yes",
              OPG_ATTRIBUTE38: quote.poDeatils?.p2pLinks?.poReferenceNo,
              OPG_ATTRIBUTE39: quote?.poDeatils?.p2pLinks?.poDate,
              OPG_ATTRIBUTE36: "Annual in Advance",
              OPG_ATTRIBUTE35: `30 Days`,
              OPG_ATTRIBUTE47: `5 Years`,
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            }
          }
          if (
            (data.desccc && OPG_FORM_CONTEXT == "Not Applicable") ||
            ITEM == "LASTMILE-RC"
          ) {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          if (
            (data.desccc && OPG_FORM_CONTEXT == "Other ISP") ||
            ITEM == "LASTMILE-RC"
          ) {
            opgValue = {
              OPG_ATTRIBUTE15: opg15_valu
            };
          }
          console.log("jai", data.desccc, link, LINK_ID);
          itemsField_router.push({
            SCOD_ID: SCOD_ID++,
            //SCQH_ID: reqId,
            ...(link === "RC" && (data.desccc === "Router (CISCO 8200 with 3 years warranty)" || data.desccc === "Router (CISCO C8300 with 3 years warranty)")
              ? { SCQH_ID: `${router_reqId}-H` }
              : { SCQH_ID: router_reqId }
            ),
            SCLA_LINE_ID: (1).toString() + "." + count.toString(), //SCLA_LINE_ID
            ITEM_TYPE: link,
            SCLA_LINE_NO: 1,
            SCLA_LINE_DEC: count,
            BATCH_ID: router_reqId,
            INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
            ITEM: ITEM,
            ITEM_DESCRIPTION: ITEM_DESCRIPTION,
            QUANTITY: 1,
            LIST_PRICE: LIST_PRICE ? `${LIST_PRICE}` : `${LIST_PRICE}.0`,
            DISCOUNT: "0.0",
            NET_PRICE: NET_PRICE ? `${NET_PRICE}` : `${NET_PRICE}.0`,
            NET_AMOUNT: NET_AMOUNT ? `${NET_AMOUNT}` : `${NET_AMOUNT}.0`,
            ORDER_TYPE: orderType,
            ORDER_TYPE_ID: ORDER_TYPE_ID,
            SERVICE_REF_LINE_ID: service_ref_line_id,
            CONTRACT_PERIOD: 1,
            SHIP_SITE_CODE: SHIP_SITE_CODE,
            BILL_SITECODE: BILL_SITECODE,
            BILL_ADDRESS1: BILL_ADDRESS1,
            BILL_ADDRESS2: BILL_ADDRESS2,
            BILL_ADDRESS3: BILL_ADDRESS3,
            BILL_CITY: BILL_CITY,
            BILL_STATE: BILL_STATE,
            BILL_REGION: "East",
            BILL_PIN: BILL_PIN,
            BILL_TO_ID: billTo,
            SHIP_TO_ID: shipTo,
            SHIP_ADDRESS1: SHIP_ADDRESS1,
            SHIP_ADDRESS2: SHIP_ADDRESS2,
            SHIP_ADDRESS3: SHIP_ADDRESS3,
            SHIP_CITY: SHIP_CITY,
            SHIP_STATE: SHIP_STATE,
            SHIP_REGION: "East",
            SHIP_PIN: SHIP_PIN,
            BU: "NULL",
            BUSINESS_LINE: BUSINESS_LINE,
            OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
            // ACTIVITY: quote.pairDetails[0]?.provisionType,//Change
            ACTIVITY: ACTIVITY,
            ...(LINK_ID && { LINK_ID: LINK_ID }),
            // LINK_ID: LINK_ID,
            OPG_CONTEXT: OPG_FORM_CONTEXT,
            BILL_GST_NO: BILL_GST_NO || "UNREGISTERED",
            SHIP_GST_NO: SHIP_GST_NO || "UNREGISTERED",
            ORG_ID: ORG_ID,
            MODEL_TYPE: "OSP-P2P",
            MULTI_LINK_ID: data.MULTI_LINK_ID,
            FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
            ...opgValue,
          });
          count++;
        }
      }
    }
    /* console.log("first");
    // res.send({ HEADER: headersField, ITEMS: itemsField })
    let apikeys = process.env.POSTERP_KEY;
    let configDatas = {
      headers: {
        apikey: apikeys,
      },
    };
    const erpPush = await  req.  networkDB.collection("erporderjsons").insertOne({
      reqId: reqId,
      product: "NSE-Modify",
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
      return "Order not placed";
    }
 */
    res.send({
      primaryOrder: { HEADER: headersField, ITEMS: itemsField },
      routerOrder: { HEADER: headersField_router, ITEMS: itemsField_router }
    });
  } catch (err) {
    console.log(err);
    return err;
  }
};

/* exports.updateBillTo1Shipto1 = async (req, res, next) => {
  try {
    const { reqId } = req.body;

    if (!reqId) {
      return res.status(400).json({ message: "Request ID is required" });
    }

    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      return res.status(404).json({ message: "Quote not found" });
    }

  
      await billingSubmit(reqId, quote.billingAddress, quote.ebsAccountNo, quote.billingAddress.addressType);
      await shippingSubmit(reqId, quote.pairDetails[0].currentDetails.pointA.shippingAddress, quote.ebsAccountNo);
      // If needed in the future, uncomment the line below
      // await shippingSubmitB(reqId, quote.pairDetails[0].currentDetails.pointB.shippingAddress, quote.ebsAccountNo, routerCount);
    
    res.status(200).json({
      message: "Pricing and PO details updated successfully",
      updatedQuote: quote,
    });
  } catch (error) {
    console.error("Error in post_PricingPODetails:", error);
    res.status(500).json({
      message: "Error processing the request",
      error: error.message, 
    });
  }
}; */

exports.orm_view_validationTest = async (req, res) => {
  try {
    const { linkIdList } = req.body;

    if (!Array.isArray(linkIdList) || linkIdList.length < 2) {
      return res.status(200).json({
        error: "Invalid linkIdList. It must contain at least two link IDs.",
      });
    }

    // Extract first and second elements as pointALinkId and pointBLinkId
    const pointALinkId = linkIdList[0];
    const pointBLinkId = linkIdList[1];

    //const { pointALinkId, pointBLinkId } = req.body;

    if (!pointALinkId || !pointBLinkId) {
      return res.status(200).json({
        error: "pointALinkId and pointBLinkId are required",
      });
    }

    const records = await NewP2PQuote.find({
      $or: [
        { "pairDetails.currentDetails.pointALinkId": pointALinkId },
        { "pairDetails.currentDetails.pointBLinkId": pointBLinkId },
      ],
    });

    console.log("Matching Records:", records);

    if (records.length === 0) {

      // await  this.orm_view_validation1(linkIdList);
      return res.status(200).json({
        status: "Success",
        message: "Both Link IDs are available for implementation.",
      });
    }

    const isPointACompleted = records.some((record) =>
      record.pairDetails?.some(
        (pair) =>
          pair.currentDetails?.pointALinkId === pointALinkId &&
          record.status === "Provisioning in Progress"
      )
    );

    const isPointBCompleted = records.some((record) =>
      record.pairDetails?.some(
        (pair) =>
          pair.currentDetails?.pointBLinkId === pointBLinkId &&
          record.status === "Provisioning in Progress"
      )
    );

    const doesPointAExist = records.some((record) =>
      record.pairDetails?.some(
        (pair) => pair.currentDetails?.pointALinkId === pointALinkId
      )
    );

    const doesPointBExist = records.some((record) =>
      record.pairDetails?.some(
        (pair) => pair.currentDetails?.pointBLinkId === pointBLinkId
      )
    );

    if (isPointACompleted && isPointBCompleted) {

      //await  this.orm_view_validation1(linkIdList);
      return res.status(200).json({
        status: "Success",
        message:
          "Both Link IDs have completed orders. Available for implementation.",
      });
    }

    if (
      (isPointACompleted && !doesPointBExist) ||
      (isPointBCompleted && !doesPointAExist)
    ) {

      //await  this.orm_view_validation1(linkIdList);
      return res.status(200).json({
        status: "Success",
        message:
          "One Link ID is completed, and the other does not exist. Available for implementation.",
      });
    }

    if (
      (doesPointAExist && !isPointACompleted) ||
      (doesPointBExist && !isPointBCompleted)
    ) {
      return res.status(200).json({
        status: "Error",
        message:
          "One or both Link IDs exist but are not completed. Cannot proceed until all are completed.",
      });
    }

    if (doesPointAExist && doesPointBExist) {
      return res.status(200).json({
        status: "Error",
        message:
          "Both Link IDs are already under implementation. Cannot place additional orders.",
      });
    }
    // await  this.orm_view_validation1(linkIdList);
    return res.status(200).json({
      status: "Success",
      message: "Both Link IDs are available for implementation.",
    });
  } catch (error) {
    console.error("Error while checking links:", error);
    res.status(200).json({ error: "Internal server error" });
  }
};
// exports.orm_view_validationBulk = async (linkIdList) => {
//   try {
//     if (!Array.isArray(linkIdList) || linkIdList.length < 2) {
//       return {
//         status: "Error",
//         error: "Invalid linkIdList. It must contain at least two link IDs.",
//       };
//     }

//     const [pointALinkId, pointBLinkId] = linkIdList;

//     if (!pointALinkId || !pointBLinkId) {
//       return {
//         status: "Error",
//         error: "pointALinkId and pointBLinkId are required",
//       };
//     }

//     const records = await NewP2PQuote.find({
//       $or: [
//         { "pairDetails.currentDetails.pointALinkId": { $in: linkIdList } },
//         { "pairDetails.currentDetails.pointBLinkId": { $in: linkIdList } },
//       ],
//     });

//     //console.log("Matching Records:", records);

//     if (records.length === 0) {
//       const validationResult = await  this.orm_view_validation1(linkIdList);
//       return validationResult;
//     }

//     const hasIncompleteOrder = records.some(record => 
//       !["Provisioning in Progress", "Order Implemented", "Order Completed"].includes(record.status)
//     );
//    /*  if (hasIncompleteOrder) {
//       return {
//         status: "Error",
//         message: "The selected Link(s) are not available for Amendment operations because its in implementation stage."
//       };
//     }   */ 

//     const validationResult = await  this.orm_view_validation1(linkIdList);
//     return validationResult;
//     //return {status: "Success"};

//   } catch (error) {
//     console.error("Error:", error);
//     return {
//       status: "Error",
//       message: "Temporary service outage. Please try again later.", 
//     };
//   }
// };
exports.orm_view_validation = async (req, res) => {
  try {
    const { linkIdList } = req.body;
    if (!Array.isArray(linkIdList) || linkIdList.length < 2) {
      return res.status(200).json({
        status: "Error",
        error: "Invalid linkIdList. It must contain at least two link IDs.",
      });
    }

    const [pointALinkId, pointBLinkId] = linkIdList;

    if (!pointALinkId || !pointBLinkId) {
      return res.status(200).json({
        status: "Error",
        error: "pointALinkId and pointBLinkId are required",
      });
    }

    const records = await NewP2PQuote.find({
      $or: [
        { "pairDetails.currentDetails.pointALinkId": { $in: linkIdList } },
        { "pairDetails.currentDetails.pointBLinkId": { $in: linkIdList } },
      ],
      isActive: true
    });

    console.log("Matching Records:", records);

    if (records.length === 0) {
      const validationResult = await this.orm_view_validation1(linkIdList);
      return res.status(200).json(validationResult);
    }

    const allowedStatuses = [
      "Provisioning in Progress",
      "Order Implemented",
      "Order Completed"
    ];

    const hasIncompleteOrder = records.some(
      (record) => !allowedStatuses.includes(record.status)
    );

    console.log("hasIncompleteOrder", hasIncompleteOrder);

    if (hasIncompleteOrder && process.env.NODE_ENV === "prod") {
      return res.status(200).json({
        status: "Error",
        message: "The selected Link(s) are not available for Amendment operations because its in implementation stage."
      });

    }

    const validationResult = await this.orm_view_validation1(linkIdList);
    return res.status(200).json(validationResult);

  } catch (error) {
    console.error("Error:", error);
    res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later.",
    });
  }
};

exports.orm_view_validation1 = async (linkIdList, req, res, next) => {
  let oracleDb;
  try {
    const dbConfig = {
      user: process.env.ORACAL_USERNAME,
      password: process.env.ORACAL_PASSWORD,
      connectString: process.env.ORACAL_CONNECTIONSTRING,
    };
    oracleDb = await oracledb.getConnection(dbConfig);
    console.log(linkIdList);
    const linkIdListStr = linkIdList.map((id) => `'${id}'`).join(", ");
    //console.log(`SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdListStr}) AND CONTRACT_STATUS='ACTIVE'`);
    console.log(
      `SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdListStr}) AND CONTRACT_STATUS<>'EXPIRED' and SERVICE_ITEM='OTHER-ISP-RC'`
    );

    const dataCount = `SELECT COUNT(*) AS DATACOUNT FROM ${process.env.ORACAL_INSTANCE_BW} WHERE link_id IN (${linkIdListStr}) AND CONTRACT_STATUS<>'EXPIRED' and SERVICE_ITEM='OTHER-ISP-RC'`;
    const hasData = await oracleDb.execute(dataCount, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const data = hasData.rows[0];

    console.log("ormdata_Count", data.DATACOUNT)
    if (data.DATACOUNT < 2 && process.env.NODE_ENV === "prod") {
      return {
        status: "Error",
        message: "Link Id(s) are not available or have an inactive/expired contract, hence you cannot place the order.",
      };
    }

    return {
      status: "Success",
      message: "Link Id(s) are available for implementation.",
    };
  } catch (error) {
    return res.status(200).json({ status: "Error", message: "Temporary service outage. Please try again later", });
  } finally {
    if (oracleDb) {
      await oracleDb.close();
    }
  }
};
exports.orm_view_validation_check = async (req, res) => {
  try {
    const { linkIdList } = req.body;
    if (!Array.isArray(linkIdList) || linkIdList.length < 2) {
      return res.status(200).json({
        status: "Error",
        error: "Invalid linkIdList. It must contain at least two link IDs.",
      });
    }

    const [pointALinkId, pointBLinkId] = linkIdList;

    if (!pointALinkId || !pointBLinkId) {
      return res.status(200).json({
        status: "Error",
        error: "pointALinkId and pointBLinkId are required",
      });
    }

    const records = await NewP2PQuote.find({
      $or: [
        { "pairDetails.currentDetails.pointALinkId": { $in: linkIdList } },
        { "pairDetails.currentDetails.pointBLinkId": { $in: linkIdList } },
      ],
      isActive: true
    });

    console.log("Matching Records:", records);

    if (records.length > 1) {
      print("records.length > 1", records.length);

      const allowedStatuses = [
        "Provisioning in Progress",
        "Order Implemented",
        "Order Completed"
      ];

      const validRecords = records.filter(
        r => !allowedStatuses.includes(r.status)
      );

      if (validRecords.length === 0) {
        return res.status(200).json({
          status: "ok",
          message: "Records are in allowed statuses, skipping ORM update."
        });
      }

      if (validRecords.length === 1) {
        const validationResult = await this.orm_view_validation1(linkIdList);
        return res.status(200).json(validationResult);
      }

      const validationResult = await this.orm_view_validation1(linkIdList);
      if (validationResult.status === "Error") {
        return res.status(200).json(validationResult);
      }

      let pickOne = validRecords.find(r => r.status === "Order Signed" || r.status === "Order Placed");

      if (!pickOne) {
        pickOne = validRecords.find(r => r.ormAllow === true);
      }

      if (!pickOne) {
        pickOne = validRecords[0];
      }


      await db.collection("newp2pquotes").updateOne(
        { _id: pickOne._id },
        {
          $set: {
            ormAllow: true,
            isOrm: true
          },
          $rename: {
            "billingAddress.billAddress82.pincode123":
              "billingAddress.billAddress82.pincode"
          }
        }
      );

      const otherIds = validRecords
        .filter(r => r._id.toString() !== pickOne._id.toString())
        .map(r => r._id);

      await db.collection("newp2pquotes").updateMany(
        { _id: { $in: otherIds } },
        {
          $set: { isOrm: false },
          $rename: {
            "billingAddress.billAddress82.pincode":
              "billingAddress.billAddress82.pincode123"
          }
        }
      );

      return res.status(200).json({ status: "ok" });
    }

    /*  const allowedStatuses = [
       "Provisioning in Progress",
       "Order Implemented",
       "Order Completed"
     ];
 
 
     const hasIncompleteOrder = records.some(
       (record) => !allowedStatuses.includes(record.status)
     );
 
     console.log("hasIncompleteOrder", hasIncompleteOrder);
 
     if (hasIncompleteOrder) {
       return res.status(200).json({
         status: "Error",
         message: "The selected Link(s) are not available for Amendment operations because its in implementation stage."
       });
     } */

    const validationResult = await this.orm_view_validation1(linkIdList);
    return res.status(200).json(validationResult);

  } catch (error) {
    console.error("Error:", error);
    res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later.",
    });
  }
};

exports.error_log = async (req, res, next) => {
  // const db = await connectDB();
  try {
    const data = await db
      .collection("issuedetails")
      .find({ isActive: true })
      .toArray();
    res.send({ status: "Success", data });
  } catch (error) {
    next(error);
  }
};

/*

 ${
    quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected===true &&
    quote?.pairDetails[0]?.currentDetails?.pointB?.isSelected===true
  ? [
      ...Object.values(quote?.pairDetails[0]?.currentDetails?.pointA?.shippingAddress?.pointAaddress || {}),
      ...Object.values(quote?.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.pointBaddress || {})
    ]
      .filter(value => value)
      .join(", ")
  : quote?.pairDetails[0]?.currentDetails?.pointA?.isSelected===true
  ? Object.values(quote?.pairDetails[0]?.currentDetails?.pointA?.shippingAddress?.pointAaddress || {})
      .filter(value => value)
      .join(", ")
  : quote?.pairDetails[0]?.currentDetails?.pointB?.isSelected===true
  ? Object.values(quote?.pairDetails[0]?.currentDetails?.pointB?.shippingAddress?.pointBaddress || {})
      .filter(value => value)
      .join(", ")
  : "No Address Available"
  }
  
if ((quote.ebsAccountNo === ebsAccountNo && quote._id !== refId) || 
    (quote.ebsAccountNo !== ebsAccountNo && quote._id === refId) ||
    (quote.ebsAccountNo !== ebsAccountNo && quote._id !== refId)) {
  throw "Either one of the values (Account Number or Request ID) does not match the request, or both do not match.";
}


const uploadDirectory = path.resolve("uploads/");
if (!fs.existsSync(uploadDirectory)) {
  fs.mkdirSync(uploadDirectory, { recursive: true });
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDirectory);  // Destination folder for uploads
  },
  filename: function (req, file, cb) {
    const refId = req.body.refId;  // Access refId from the request body
    const originalName = file.originalname;
    const fileExtension = path.extname(originalName); // Get the file extension
    const baseName = path.basename(originalName, fileExtension); // Remove the file extension

    // Combine refId and original filename (without extension)
    const newFileName = `${baseName}_${refId}${fileExtension}`;
    cb(null, newFileName); // Save the file with the new name
  },
});
 */