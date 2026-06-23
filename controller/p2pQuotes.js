//const nseErrLog = require("../model/nseErrLog");
const fs = require("fs");
const multer = require("multer");
const moment = require('moment');
const path = require("path");
const common = require("../newCommon");
const newp2pquotes = require("../controller/newP2PQuotes");
const popAddress = require("../controller/popAddress");
const router_amc = require("../controller/routerAmc");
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
const { PDFDocument } = require("pdf-lib");


const dbConfig = {
  user: process.env.ORACAL_USERNAME,
  password: process.env.ORACAL_PASSWORD,
  connectString: process.env.ORACAL_CONNECTIONSTRING,
};

// bulk order apis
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
const generateSiteCode = async (city) => {
  const autoCode = crypto.randomBytes(4).toString("hex");
  let siteCode = city.toUpperCase() + "-" + autoCode.toUpperCase();
  return siteCode;
};
const removeQuotes = (str) => {
  return str ? str.replace(/['"]/g, "") : str;
};
const erpAddressb = async (req, dataValue, ebsAccountNo, reqId) => {
  let shipSiteCode =
    /*  dataValue.shipSiteCode?dataValue.shipSiteCode: */ await generateSiteCode(
    dataValue.city
  );
  let shipAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2
      ? removeQuotes(dataValue.address2)
      : "-",
    ADDRESS3: removeQuotes(dataValue.address3),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pinCode || dataValue.postalCode || dataValue.pincode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "82",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  console.log("shipAddress", shipAddress)
  console.log("shipSiteCode", shipSiteCode)

  let shipTo82;
  let result, shipTo, sitecode;
  let shipAddress82;
  try {
    shipTo82 = await apiCall(shipAddress);
    result = shipTo82.data;

    console.log("result", result);
    console.log("shipSiteCode", shipSiteCode);

    if (result.STATUS === "S") {
      shipTo = shipTo82.data.SITE_USE_ID
        ? shipTo82.data.SITE_USE_ID
        : shipTo82.data.MATCHING[0].SITE_USE_ID;
      sitecode = shipSiteCode;
      shipAddress82 = {
        address: dataValue.address,
        address1: dataValue.address1,
        address2: dataValue.address2
          ? removeQuotes(dataValue.address2)
          : "-",
        address3: removeQuotes(dataValue.address3),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pinCode || dataValue.postalCode || dataValue.pincode,
        gst: dataValue.gstnNo || "UNREGISTERED",
        siteUseId: shipTo82.data.SITE_USE_ID,
        siteCode: shipSiteCode,
      };
    } else if (
      (result.STATUS === "E" && result.MATCHING)
    ) {
      shipTo = shipTo82.data.SITE_USE_ID
        ? shipTo82.data.SITE_USE_ID
        : shipTo82.data.MATCHING[0].SITE_USE_ID;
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
      request: {
        url: error.config?.url,
        method: error.config?.method,
        data: error.config?.data
      },
      quoteType: quote?.quoteType,
      // config: JSON.stringify(error.config) || "No config data",
      errorDetails: JSON.stringify(error),
      date: new Date(),
      isoDate: new Date(),
    });
    //const response = errorMail.errorMail(reqID);
    try {
      this.errorMail(reqId);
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
        "isOrderSuccess": true,
        "status": "Awaiting Signature",
        "pairDetails.$[].proposedDetails.pointB.shipAddress82": shipAddress82,
      },
    }
  );
  return { shipToId: shipTo, sitecode };
};
const erpAddressb1 = async (req, _id, dataValue, ebsAccountNo, reqId) => {
  let shipSiteCode =
    /*  dataValue.shipSiteCode?dataValue.shipSiteCode: */ await generateSiteCode(
    dataValue.city
  );
  let shipAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: shipSiteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2
      ? removeQuotes(dataValue.address2)
      : "-",
    ADDRESS3: removeQuotes(dataValue.address3),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pinCode || dataValue.postalCode || dataValue.pincode,
    SITE_USE_CODE: "SHIP_TO",
    ORG_ID: "82",
    GST_NO: dataValue.gstnNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  console.log("shipAddress", shipAddress)
  console.log("shipSiteCode", shipSiteCode)

  let shipTo82;
  let result, shipTo, sitecode;
  let shipAddress82;
  try {
    shipTo82 = await apiCall(shipAddress);
    result = shipTo82.data;

    console.log("result", result);
    console.log("shipSiteCode", shipSiteCode);

    if (result.STATUS === "S") {
      shipTo = shipTo82.data.SITE_USE_ID
        ? shipTo82.data.SITE_USE_ID
        : shipTo82.data.MATCHING[0].SITE_USE_ID;
      sitecode = shipSiteCode;
      shipAddress82 = {
        address: dataValue.address,
        address1: dataValue.address1,
        address2: dataValue.address2
          ? removeQuotes(dataValue.address2)
          : "-",
        address3: removeQuotes(dataValue.address3),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pinCode || dataValue.postalCode || dataValue.pincode,
        gst: dataValue.gstnNo || "UNREGISTERED",
        siteUseId: shipTo82.data.SITE_USE_ID,
        siteCode: shipSiteCode,
      };
    } else if (
      (result.STATUS === "E" && result.MATCHING)
    ) {
      shipTo = shipTo82.data.SITE_USE_ID
        ? shipTo82.data.SITE_USE_ID
        : shipTo82.data.MATCHING[0].SITE_USE_ID;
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
      request: {
        url: error.config?.url,
        method: error.config?.method,
        data: error.config?.data
      },
      quoteType: "bulkOrder-" + _id,
      // config: JSON.stringify(error.config) || "No config data",
      errorDetails: JSON.stringify(error),
      date: new Date(),
      isoDate: new Date(),
    });
    //const response = errorMail.errorMail(reqID);
    try {
      this.errorMail(reqId);
    } catch (mailErr) {
      console.error("Failed to send error email:", mailErr);
    }
    await db.collection("bulk_popData").updateOne(
      { _id: _id },
      { $set: { isOrderSuccess: false, reason: "ERP orgId 82 Address insert failed", updatedDate: new Date() } }
    );
    throw "Temporary service outage. Please try again later.";
  }

  return {
    quiry: {
      "isOrderSuccess": true,
      "status": "Awaiting Signature",
      "pairDetails.$[].proposedDetails.pointB.shipAddress82": shipAddress82,
    }
  };
};
const erpBillAddress = async (req, _id, dataValue, ebsAccountNo, reqId) => {
  let billSiteCode =
    /*  dataValue.shipSiteCode?dataValue.shipSiteCode: */ await generateSiteCode(
    dataValue.city
  );
  let billAddress = {
    ACCOUNT_NUMBER: ebsAccountNo,
    SITE_CODE: billSiteCode,
    ADDRESS1: removeQuotes(dataValue.address1),
    ADDRESS2: dataValue.address2
      ? removeQuotes(dataValue.address2)
      : "-",
    ADDRESS3: removeQuotes(dataValue.address3),
    CITY: dataValue.city,
    STATE: dataValue.state,
    POSTAL_CODE: dataValue.pinCode || dataValue.pincode,
    SITE_USE_CODE: "BILL_TO",
    ORG_ID: "82",
    GST_NO: dataValue.gst || dataValue.gstnNo,
    COUNTRY_CODE: "IN",
  };
  console.log("billAddress", billAddress)
  console.log("billSiteCode", billSiteCode)

  let billTo82;
  let result, billTo, sitecode;
  let billAddress82;
  try {
    billTo82 = await apiCall(billAddress);
    result = billTo82.data;

    console.log("result", result);
    console.log("billSiteCode", billSiteCode);

    if (result.STATUS === "S") {
      billTo = billTo82.data.SITE_USE_ID
        ? billTo82.data.SITE_USE_ID
        : billTo82.data.MATCHING[0].SITE_USE_ID;
      sitecode = billSiteCode;
      billAddress82 = {
        address: dataValue.address,
        address1: dataValue.address1,
        address2: dataValue.address2
          ? removeQuotes(dataValue.address2)
          : "-",
        address3: removeQuotes(dataValue.address3),
        city: dataValue.city,
        state: dataValue.state,
        pincode: dataValue.pinCode || dataValue.pincode,
        gst: dataValue.gstnNo || dataValue.gst,
        siteUseId: billTo82.data.SITE_USE_ID,
        siteCode: billSiteCode,
      };
    } else if (
      (result.STATUS === "E" && result.MATCHING)
    ) {
      billTo = billTo82.data.SITE_USE_ID
        ? billTo82.data.SITE_USE_ID
        : billTo82.data.MATCHING[0].SITE_USE_ID;
      sitecode = billTo82.data.MATCHING[0].SITE_CODE;
      billAddress82 = {
        address1: billTo82.data.MATCHING[0].ADDRESS1,
        address2: billTo82.data.MATCHING[0].ADDRESS2,
        address3: billTo82.data.MATCHING[0].ADDRESS3,
        city: billTo82.data.MATCHING[0].CITY,
        state: billTo82.data.MATCHING[0].STATE,
        pincode: billTo82.data.MATCHING[0].POSTAL_CODE,
        gst: billTo82.data.MATCHING[0].GST_NO,
        siteUseId: billTo82.data.MATCHING[0].SITE_USE_ID,
        siteCode: billTo82.data.MATCHING[0].SITE_CODE,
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
      request: {
        url: error.config?.url,
        method: error.config?.method,
        data: error.config?.data
      },
      quoteType: "bulkOrder-" + _id,
      // config: JSON.stringify(error.config) || "No config data",
      errorDetails: JSON.stringify(error),
      date: new Date(),
      isoDate: new Date(),
    });
    //const response = errorMail.errorMail(reqID);
    try {
      this.errorMail(reqId);
    } catch (mailErr) {
      console.error("Failed to send error email:", mailErr);
    }
    await db.collection("bulk_popData").updateOne(
      { _id: _id },
      { $set: { isOrderSuccess: false, reason: "ERP orgId 82 Address insert failed", updatedDate: new Date() } }
    );
    throw "Temporary service outage. Please try again later.";
  }

  return {
    billAddress82
  };
};


exports.xlDatato_quote = async (req, res) => {
  try {
    const filePath = path.join(__dirname, '../public/pop_BulkOrder_data (4).xlsx');
    const workbook = XLSX.readFile(filePath);
    const sheetName = 'pop_POdoc_orders';

    if (!workbook.SheetNames.includes(sheetName)) {
      return res.status(200).json({
        success: false,
        message: `Sheet "${sheetName}" not found`
      });
    }

    const worksheet = workbook.Sheets[sheetName];
    const headers = [];
    const range = XLSX.utils.decode_range(worksheet['!ref']);

    for (let C = range.s.c; C <= range.e.c; ++C) {
      const cell = worksheet[XLSX.utils.encode_cell({ c: C, r: 0 })];
      headers.push(cell ? cell.v : `COLUMN_${C}`);
    }

    const jsonData = XLSX.utils.sheet_to_json(worksheet, {
      defval: null,
      header: headers,
      range: 1 // skip header row
    });

    console.log("Parsed Excel Data:", jsonData);
    const transformedData = await Promise.all(jsonData.map(async (row) => {
      const updatedReqIdDoc = await networkDB.collection("reqids").findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      const reqId = updatedReqIdDoc.reqId;

      const poDate = row['poDate'] ? row['poDate'] : new Date(row['poDate']);
      const poReferenceNo = row['poReferenceNo'] ? row['poReferenceNo'] : `PO-${reqId}`;
      const arcAmount = 55988;
      const arcSplit = arcAmount / 2;

      return {
        reqId: reqId,
        companyId: row['companyId'] || "",
        companyName: row['companyName'] || "",
        ebsAccountNo: row['ebsAccountNo'] || "-",
        noOfLink: row['noOfLink'] || "single",
        pairDetails: [{
          type: "pair1",
          currentDetails: {
            pointALinkId: String(row['pointALinkId'] || "-"),
            pointBLinkId: String(row['pointBLinkId'] || "-"),
            provider: row['providerEX'] || "-",//pend
            linkSpeed: row['linkSpeed'] || "-",
            bandwidth: row['bandwidth'] || "-",

            tmcode: row['tmcode'] || "-",
            sacId: row['sacId'] || "-",
            scenario: row['scenario'] || "-",
            tapIp: row['tapIp'] || "-",
            bsoCircuitId: row['bsoCircuitId'] || "-",

            existingArc: row['existingArc'] || "", //pend
            conectionType: row['conectionType'] || "OTHER-ISP",//             
            linkType: row['linkType'] || "Primary",//             
            lastmiletype: row['lastmiletype'] || "Leased Line",//             
            billingAddress: {
              address: [
                row['Bill_address1'] || "",
                row['Bill_address2'] || "",
                row['Bill_address3'] || "",
                row['Bill_city'] || "",
                row['Bill_state'] || "",
                row['Bill_pincode'] ? `-${row['Bill_pincode']}` : ""
              ].filter(Boolean).join(","),
              address1: row['Bill_address1'] || "-",
              address2: row['Bill_address2'] || "-",
              address3: row['Bill_address3'] || "-",
              city: row['Bill_city'] || "-",
              state: row['Bill_state'] || "-",
              postalCode: row['Bill_pincode'] || "-",
              gstnNo: row['Bill_gst'] || "-",
            },
            pointA: {
              isSelected: false,
              shippingAddress: {
                pointBaddress: [
                  row['ShipA_address1'] || "",
                  row['ShipA_address2'] || "",
                  row['ShipA_address3'] || "",
                  row['ShipA_city'] || "",
                  row['ShipA_state'] || "",
                  row['ShipA_pincode'] ? `-${row['ShipA_pincode']}` : ""
                ].filter(Boolean).join(","),
                address1: row['ShipA_address1', "ShipA_address2", "ShipA_city"] || "-",
                address2: row['ShipA_address2'] || "-",
                address3: row['ShipA_address3'] || "-",
                city: row['ShipA_city'] || "-",
                state: row['ShipA_state'] || "-",
                postalCode: row['ShipA_pincode'] || "-",
                gstnNo: row['ShipA_gst'] || "-",
              }
            },
            pointB: {
              isSelected: true,
              shippingAddress: {
                pointBaddress: [
                  row['ShipB_address1'] || "",
                  row['ShipB_address2'] || "",
                  row['ShipB_address3'] || "",
                  row['ShipB_city'] || "",
                  row['ShipB_state'] || "",
                  row['ShipB_pincode'] ? `-${row['ShipB_pincode']}` : ""
                ].filter(Boolean).join(","),
                address1: row['ShipB_address1'] || "-",
                address2: row['ShipB_address2'] || "-",
                address3: row['ShipB_address3'] || "-",
                city: row['ShipB_city'] || "-",
                state: row['ShipB_state'] || "-",
                postalCode: row['ShipB_pincode'] || "-",
                gstnNo: row['ShipB_gst'] || "-",
              }
            }
          },
          proposedDetails: {
            provider: row['provider'] || "-",
            distance: row['distance'] || "-",
            pointB: {
              address: row['address'] || "-",//pend
              address1: row['ShipB_New_address1'] || "-",
              address2: row['ShipB_New_address2'] || "-",
              address3: row['ShipB_New_address3'] || "-",
              city: row['ShipB_New_city'] || "-",
              state: row['ShipB_New_state'] || "-",
              pinCode: row['ShipB_New_pincode'] || "-",
              gstnNo: row['ShipB_New_gst'] || "-",
            }
          },
          billingPattern: row['provider'] === "MTNL" || row['provider'] === "BSNL"
            ? "Annual in Advance"
            : "Quarterly in Advance",
          provisionType: "Shifting",
          pricingDetails: {
            pointA: {
              otc: 0,
              arc: arcSplit
            },
            pointB: {
              otc: 0,
              arc: arcSplit
            }
          }
        }],
        isActive: true,
        totalOtc: 0,
        totalArc: arcAmount,
        totalPrice: arcAmount + 0,
        status: "Draft",
        request_date: new Date(),
        createdDate: new Date(),
        updated_at: new Date(),
        quoteType: "popAddress",
        orderType: "bulkOrders",
        approvalMail: "NO",
        poDeatils: {
          p2pLinks: {
            poReferenceNo: poReferenceNo,
            poDate: poDate,
          }
        }
      };

    }));

    const result = await NewP2PQuote.insertMany(transformedData);
    res.json({
      success: true,
      message: 'Data imported successfully',
      count: result.insertedCount,
      sampleDocument: transformedData[0]
    });

  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to import data',
      error: error.message
    });
  }
};
/* exports.postBulk_popAddress = async (req, res) => {
  try {
    const bulkData = await db.collection("bulk_popData").find({}).toArray();
    
    if (!bulkData || bulkData.length === 0) {
      return res.status(200).json({
        success: false,
        message: 'No data found in bulk_popData collection'
      });
    }

    let successCount = 0;
    let errorCount = 0;
    const errors = [];
    const skippedRecords = [];
    const processedIds = []; 

    for (const data of bulkData) {
      try {
        processedIds.push(data._id); // Track this record for deletion regardless of outcome
        
        const linkIdList = [data.pointALinkId, data.pointBLinkId].filter(id => id && String(id).trim() !== '');
        if (linkIdList.length === 0) {
          await db.collection("bulk_popissue").insertOne({
            data,
            reason: "No valid link IDs provided",
            createdDate: new Date()
          });
          skippedRecords.push({ data, reason: "No valid link IDs" });
          errorCount++;
          continue;
        }

        console.log("Processing record with linkIdList:", linkIdList);

        const validationResponse = await newp2pquotes.orm_view_validationBulk(linkIdList);
        console.log("Validation response:", validationResponse);

        if (validationResponse.status === 'Error') {
          await db.collection("bulk_popissue").insertOne({
            data,
            reason: "linkIds already exists or data count 0",
            createdDate: new Date()
          });
          skippedRecords.push({ data, reason: "Invalid validation response" });
          errorCount++;
          continue;
        } else if (validationResponse.status === 'Success') {
          // Proceed with successful validation
          const updatedReqIdDoc = await networkDB.collection("reqids").findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
          const reqId = updatedReqIdDoc.reqId;

          const poDate = data.poDate ? new Date(data.poDate) : new Date();
          const poReferenceNo = data.poReferenceNo || `PO-${reqId}`;
          const arcAmount = 55988;
          const arcSplit = arcAmount / 2;
          
          // Prepare the record to be saved
          const transformedRecord = {
            reqId: reqId,
            companyId: data.companyId || "",
            companyName: data.companyName || "",
            ebsAccountNo: data.ebsAccountNo || "-",
            noOfLink: data.noOfLink || "single",
            pairDetails: [{
              type: "pair1",
              currentDetails: {
                pointALinkId: String(data.pointALinkId || "-"),
                pointBLinkId: String(data.pointBLinkId || "-"),
                provider: data.providerEX || "-",
                linkSpeed: data.linkSpeed || "-",
                bandwidth: data.bandwidth || "-",
                tmcode: data.tmcode || "-",
                sacId: data.sacId || "-",
                scenario: data.scenario || "-",
                tapIp: data.tapIp || "-",
                bsoCircuitId: data.bsoCircuitId || "-",
                existingArc: data.existingArc || "",
                conectionType: data.conectionType || "OTHER-ISP",
                linkType: data.linkType || "Primary",
                lastmiletype: data.lastmiletype || "Leased Line",
                billingAddress: {
                  address: [
                    data.Bill_address1 || "",
                    data.Bill_address2 || "",
                    data.Bill_address3 || "",
                    data.Bill_city || "",
                    data.Bill_state || "",
                    data.Bill_pincode ? `-${data.Bill_pincode}` : ""
                  ].filter(Boolean).join(","),
                  address1: data.Bill_address1 || "-",
                  address2: data.Bill_address2 || "-",
                  address3: data.Bill_address3 || "-",
                  city: data.Bill_city || "-",
                  state: data.Bill_state || "-",
                  postalCode: data.Bill_pincode || "-",
                  gstnNo: data.Bill_gst || "-",
                },
                pointA: {
                  isSelected: false,
                  shippingAddress: {
                    pointBaddress: [
                      data.ShipA_address1 || "",
                      data.ShipA_address2 || "",
                      data.ShipA_address3 || "",
                      data.ShipA_city || "",
                      data.ShipA_state || "",
                      data.ShipA_pincode ? `-${data.ShipA_pincode}` : ""
                    ].filter(Boolean).join(","),
                    address1: data.ShipA_address1 || "-",
                    address2: data.ShipA_address2 || "-",
                    address3: data.ShipA_address3 || "-",
                    city: data.ShipA_city || "-",
                    state: data.ShipA_state || "-",
                    postalCode: data.ShipA_pincode || "-",
                    gstnNo: data.ShipA_gst || "-",
                  }
                },
                pointB: {
                  isSelected: true,
                  shippingAddress: {
                    pointBaddress: [
                      data.ShipB_address1 || "",
                      data.ShipB_address2 || "",
                      data.ShipB_address3 || "",
                      data.ShipB_city || "",
                      data.ShipB_state || "",
                      data.ShipB_pincode ? `-${data.ShipB_pincode}` : ""
                    ].filter(Boolean).join(","),
                    address1: data.ShipB_address1 || "-",
                    address2: data.ShipB_address2 || "-",
                    address3: data.ShipB_address3 || "-",
                    city: data.ShipB_city || "-",
                    state: data.ShipB_state || "-",
                    postalCode: data.ShipB_pincode || "-",
                    gstnNo: data.ShipB_gst || "-",
                  }
                }
              },
              proposedDetails: {
                provider: data.provider || "-",
                distance: data.distance || "-",
                pointB: {
                  address: data.address || "-",
                  address1: data.ShipB_New_address1 || "-",
                  address2: data.ShipB_New_address2 || "-",
                  address3: data.ShipB_New_address3 || "-",
                  city: data.ShipB_New_city || "-",
                  state: data.ShipB_New_state || "-",
                  pinCode: data.ShipB_New_pincode || "-",
                  gstnNo: data.ShipB_New_gst || "-",
                }
              },
              billingPattern: data.provider === "MTNL" || data.provider === "BSNL" 
                ? "Annual in Advance" 
                : "Quarterly in Advance",
              provisionType: "Shifting",
              pricingDetails: {
                pointA: {
                  otc: 0,
                  arc: arcSplit
                },
                pointB: {
                  otc: 0,
                  arc: arcSplit
                }
              }
            }],
            isActive: true,
            totalOtc: 0,
            totalArc: arcAmount,
            totalPrice: arcAmount,
            status: "Draft",
            request_date: new Date(),
            createdDate: new Date(),
            updated_at: new Date(),
            quoteType: "popAddress",
            orderType: "bulkOrders",
            approvalMail: "NO",
            poDeatils: {
              p2pLinks: {
                poReferenceNo: poReferenceNo,
                poDate: poDate,
              }
            }
          };

          const savedRecord = new NewP2PQuote(transformedRecord);
          await savedRecord.save();
          console.log(`Successfully saved record with reqId: ${reqId}`);
          successCount++;
        }
      } catch (error) {
        console.error(`Error processing record: ${error.message}`);
      }
    }

    if (processedIds.length > 0) {
      await db.collection("bulk_popData").deleteMany({ 
        _id: { $in: processedIds } 
      });
      console.log(`Deleted ${processedIds.length} processed records from bulk_popData`);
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
      skippedRecords: skippedRecords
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
}; */
const get_gst = async (state, panNo) => {
  console.log("==== get_gst called ====");

  //let shipToGST = "UNREGISTERED";
  let shipToGSTs = [];

  try {
    const stateCodeDetails = await axios.post(
      `${process.env.APP_PATH_URL}/onesify/auth/api/v1/get-city`,
      { state },
      { httpsAgent }
    );

    const stateCode = stateCodeDetails?.data?.stateCode;
    console.log("stateCodeDetails:", stateCodeDetails.data);

    if (!stateCode) {
      console.warn("State code not found, skipping GST lookup.");
      return "UNREGISTERED";
    }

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
async function processNoGstDocument(ebs) {
  const folderPath = path.join(__dirname, "../uploads/no_gst");

  const extensions = ["pdf", "jpg", "jpeg", "png"];
  let sourceFile = null;
  let sourceExt = null;

  for (const ext of extensions) {
    const fullPath = path.join(folderPath, `${ebs}.${ext}`);
    if (fs.existsSync(fullPath)) {
      sourceFile = fullPath;
      sourceExt = ext;
      break;
    }
  }

  if (!sourceFile) {
    console.log(`No file found for ${ebs}`);
    return null;
  }

  const finalFileName = `${ebs}.pdf`;
  const finalPDFPath = path.join(folderPath, finalFileName);

  if (sourceExt === "pdf") {
    console.log(`PDF already exists: ${finalFileName}`);
    return finalFileName;
  }

  const imageBuffer = fs.readFileSync(sourceFile);

  const pdfDoc = await PDFDocument.create();

  const header = imageBuffer.slice(0, 8).toString("hex");
  let imageFormat = "png";
  if (header.startsWith("ffd8")) imageFormat = "jpeg";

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
  fs.writeFileSync(finalPDFPath, pdfBytes);

  console.log(`Converted ${ebs}.${sourceExt} → ${finalFileName}`);

  return finalFileName;
}
function getNoGstFileNames() {
  const folderPath = path.join(__dirname, "../uploads/no_gst");
  try {
    const files = fs.readdirSync(folderPath);
    return files.map(file => path.parse(file).name);
  } catch (error) {
    console.error("Error reading folder:", error);
    return [];
  }
}

exports.postBulk_popAddress = async (req, res) => {
  try {
    const bulkData = await db.collection("bulk_popData").find({
      isOrderSuccess: { $ne: true },
      isActive: true
    }).toArray();
    console.log("bulkData.length", bulkData.length)

    if (!bulkData || bulkData.length === 0) {
      return res.status(200).json({
        success: false,
        message: 'No unprocessed data found in bulk_popData collection'
      });
    }

    let successCount = 0;
    let errorCount = 0;
    const skippedRecords = [];
    const errors = [];
    const successReqIds = [];

    for (const data of bulkData) {
      try {
        const requiredFields = {
          ebsAccountNo: data.ebsAccountNo,
          companyName: data.companyName,
          provider: data.provider,
          ShipB_New_address1: data.ShipB_New_address1,
          ShipB_New_city: data.ShipB_New_city,
          ShipB_New_state: data.ShipB_New_state,
          ShipB_New_pincode: data.ShipB_New_pincode,
          pointALinkId: data.pointALinkId,
          pointBLinkId: data.pointBLinkId,
          name: data.name,
          email: data.email,
          shipGst: data.ShipB_New_gst,
          //billGst: data.Bill_gst
        };

        const missingFields = Object.entries(requiredFields)
          .filter(([key, value]) => !value || String(value).trim() === '')
          .map(([key]) => key);

        if (missingFields.length > 0) {
          await db.collection("bulk_popData").updateOne(
            { _id: data._id }, { $set: { isOrderSuccess: false, reason: `Missing fields`, updatedDate: new Date() } }
          );
          skippedRecords.push({ _id: data._id, reason: `Missing fields: ${missingFields.join(', ')}` });
          errorCount++;
          continue;
        }
        let isNoDeclaration = false;
        let noGstFilePath = null;
        if (data.ShipB_New_gst) {
          const gstOrPan = data.ShipB_New_gst.trim().toUpperCase();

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
          console.log("isValid", data.ebsAccountNo, "==", isValid)
          if (!isValid) {
            const ebs = data.ebsAccountNo
            const noGstileNames = await getNoGstFileNames()
            console.log("noGstileNames", noGstileNames)

            if (ebs && noGstileNames.includes(ebs)) {
              isNoDeclaration = true;
              noGstFilePath = await processNoGstDocument(ebs);
              console.log("noGstFilePath:", noGstFilePath);
            } else {
              await db.collection("bulk_popData").updateOne(
                { _id: data._id },
                { $set: { isOrderSuccess: false, reason: "Ship GST Invalid", updatedDate: new Date() } }
              );
              skippedRecords.push({ _id: data._id, reason: "Ship GST Invalid" });
              errorCount++;
              continue;
            }
          }
          console.log("isNoDeclaration", data.ebsAccountNo, "==", isNoDeclaration)
          if (!isNoDeclaration) {
            const gstValidate = await get_gst(requiredFields.ShipB_New_state, panNo);
            console.log("gstValidate==", gstValidate);

            const norm = (val) => (val || "").toString().trim().toUpperCase();
            if (
              !gstValidate ||
              gstValidate === "UNREGISTERED" ||
              (Array.isArray(gstValidate) && gstValidate.length === 0)
            ) {
              console.log("Ship GST Invalid called");
              await db.collection("bulk_popData").updateOne(
                { _id: data._id },
                { $set: { isOrderSuccess: false, reason: "Ship GST Invalid", updatedDate: new Date() } }
              );
              skippedRecords.push({ _id: data._id, reason: "Ship GST Invalid" });
              errorCount++;
              continue;
            }
            const gstArray = Array.isArray(gstValidate) ? gstValidate : [gstValidate];
            console.log("gstArray==", gstArray);
            const matchFound = gstArray.some(
              (gst) => norm(gst) === norm(requiredFields.shipGst)
            );
            console.log("matchFound==", matchFound);

            if (!matchFound) {
              console.log("Ship GST Mismatch called");
              await db.collection("bulk_popData").updateOne(
                { _id: data._id },
                { $set: { isOrderSuccess: false, reason: "Ship GST Mismatch", updatedDate: new Date() } }
              );
              skippedRecords.push({ _id: data._id, reason: "Ship GST Mismatch" });
              errorCount++;
              continue;
            }
          }
        }

        const linkIdList = [data.pointALinkId.trim(), data.pointBLinkId.trim()].filter(id => id && String(id).trim() !== '');
        if (linkIdList.length !== 2) {
          await db.collection("bulk_popData").updateOne(
            { _id: data._id }, { $set: { isOrderSuccess: false, reason: "Link IDs Missing", updatedDate: new Date() } }
          );
          skippedRecords.push({
            _id: data._id,
            reason: "Link IDs Missing"
          });
          errorCount++;
          continue;
        }

        console.log("Processing record:", data._id, "with linkIdList:", linkIdList);

        //const validationResponse = await newp2pquotes.orm_view_validationBulk(linkIdList);
        const validationResponse = await axios.post(`${process.env.APP_PATH}/onesify/nse/new_p2pLinks/orm_view_validation`, { linkIdList });
        console.log("Validation response:", validationResponse.data);

        if (validationResponse.data.status === 'Error') {
          await db.collection("bulk_popData").updateOne(
            { _id: data._id },
            { $set: { isOrderSuccess: false, reason: "ORM validation failed", updatedDate: new Date() } }
          );
          skippedRecords.push({
            _id: data._id,
            reason: "ORM validation failed"
          });
          errorCount++;
          continue;
        }

        /* const existdata = await newp2pquotes.p2pLinks_currentDetailsBulk({ 
          body: { 
            ebsAccountNo: data.ebsAccountNo, 
            linkId: data.pointALinkId 
          } 
        }); */
        const existdata = await axios.post(
          `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/p2pLinks_currentDetails`,
          {
            ebsAccountNo: data.ebsAccountNo.trim(),
            linkId: data.pointALinkId.trim(),
          }
        );

        console.log("Exist data response:", existdata);
        console.log("Exist data response data:", existdata?.data);
        console.log("Exist data currentDetails:", existdata?.data?.data?.[0]?.currentDetails);

        if (!existdata?.data?.data?.[0]?.currentDetails) {
          await db.collection("bulk_popData").updateOne(
            { _id: data._id },
            {
              $set: { isOrderSuccess: false, reason: "Current details undefined", updatedDate: new Date() }
            }
          );
          skippedRecords.push({ _id: data._id, reason: "Current details undefined" });
          errorCount++;
          continue;
        }
        const currentDetails = existdata?.data?.data?.[0]?.currentDetails;
        if (currentDetails.pointALinkId !== data.pointALinkId.trim() ||
          currentDetails.pointBLinkId !== data.pointBLinkId.trim()) {
          await db.collection("bulk_popData").updateOne(
            { _id: data._id },
            {
              $set: { isOrderSuccess: false, reason: "Link IDs Mismatch", updatedDate: new Date() }
            }
          );
          skippedRecords.push({ _id: data._id, reason: "Link IDs Mismatch" });
          errorCount++;
          continue;
        }

        const requiredFields_current = [
          "state", "city", "postalCode", "billToId", "siteCode"
        ];
        const gstval = ["UNREGISTERED", null, undefined, "", "-"];
        const gstval1 = [null, undefined, "", "-"];
        const billing = existdata?.data?.data?.[0]?.currentDetails?.billingAddress;
        /*  if (gstval.includes(existdata?.data?.data?.[0]?.currentDetails.billingAddress.gstnNo)) {
           await db.collection("bulk_popData").updateOne(
             { _id: data._id },
             {
               $set: { isOrderSuccess: false, reason: "Bill GST Invalid", updatedDate: new Date() }
             }
           );
           skippedRecords.push({ _id: data._id, reason: "Bill GST Invalid" });
           errorCount++;
           continue;
         } */
        let isBillGstValid = false;
        let billpanNo = null;

        if (data.Bill_gst) {
          console.log("Validating Bill GST:", data.Bill_gst);
          const gstOrPan = data.Bill_gst.trim().toUpperCase();

          const gstRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
          const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

          if (gstRegex.test(gstOrPan)) {
            isBillGstValid = true;
            billpanNo = gstOrPan.substring(2, 12);
          }
          else if (panRegex.test(gstOrPan)) {
            isBillGstValid = true;
            billpanNo = gstOrPan;
          }
        }

        let billgstvalid = null;
        console.log("isBillGstValid =>", isBillGstValid, "billpanNo:", billpanNo);

        if (isBillGstValid && billpanNo) {
          const gstValidate = await get_gst(billing.state, billpanNo);
          console.log("Bill GST gstValidate==", gstValidate);
          const norm = (val) => (val || "").toString().trim().toUpperCase();
          if (
            !gstValidate ||
            gstValidate === "UNREGISTERED" ||
            (Array.isArray(gstValidate) && gstValidate.length === 0)
          ) {
            billgstvalid = false;
            await db.collection("bulk_popData").updateOne(
              { _id: data._id },
              { $set: { isOrderSuccess: false, reason: "Bill GST Invalid", updatedDate: new Date() } }
            );
            skippedRecords.push({ _id: data._id, reason: "Bill GST Invalid" });
            errorCount++;
            continue;
          }

          const gstArray = Array.isArray(gstValidate) ? gstValidate : [gstValidate];

          const matchFound = gstArray.some(gst => norm(gst) === norm(data.Bill_gst));
          console.log("Bill GST matchFound==", matchFound);

          if (matchFound) {
            billgstvalid = true;
          }

          if (!matchFound) {
            billgstvalid = false;
            await db.collection("bulk_popData").updateOne(
              { _id: data._id },
              { $set: { isOrderSuccess: false, reason: "Bill GST Mismatch", updatedDate: new Date() } }
            );
            skippedRecords.push({ _id: data._id, reason: "Bill GST Mismatch" });
            errorCount++;
            continue;
          }
        }

        const missingFields_current = requiredFields_current.filter(field => {
          const value = billing?.[field];
          return gstval1.includes(value);
        });

        const shipState = (data.ShipB_New_state || "").trim().toLowerCase();
        const billState = (billing?.state || "").trim().toLowerCase();
        const noDeclarationMissing = !isNoDeclaration;
        const stateMismatch = isNoDeclaration && shipState !== billState;

        const erpGstInvalid = gstval.includes(billing?.gstnNo);
        console.log("billgstvalid first:", billgstvalid);
        const excelGstInvalid = !billgstvalid;
        console.log("billgstvalid second:", excelGstInvalid);


        console.log("shipState", shipState);
        console.log("billState", billState);
        console.log("noDeclarationMissing", noDeclarationMissing);
        console.log("stateMismatch", stateMismatch);

        let isNoDeclaration_bill = false;
        let noGstFilePath_bill = null;

        if ((erpGstInvalid && excelGstInvalid && (noDeclarationMissing || stateMismatch)) || missingFields_current.length > 0) {
          //if (gstval.includes(billing?.gstnNo) && (noDeclarationMissing || stateMismatch)) {
          if (erpGstInvalid && excelGstInvalid && (noDeclarationMissing || stateMismatch)) {
            console.log("Checking for No GST Declaration document for billing address");
            const ebs = String(data.ebsAccountNo || "").trim();
            const billState = (billing?.state || "").trim().toLowerCase();

            const noGstFileNames = await getNoGstFileNames();
            console.log("noGstFileNames", noGstFileNames);

            const matchedFile = noGstFileNames.find(name =>
              name.toLowerCase().startsWith(String(ebs).toLowerCase()) &&
              name.toLowerCase().includes(billState)
            );
            const hasNoGstFile = Boolean(matchedFile);

            console.log("billState", billState)
            console.log("ebs ", ebs)
            console.log("hasNoGstFile_bill", hasNoGstFile)
            if (hasNoGstFile) {
              console.log("billing No declaration found", matchedFile);
              isNoDeclaration_bill = true;
              noGstFilePath_bill = await processNoGstDocument(matchedFile);
              console.log("noGstFilePath_bill:", noGstFilePath_bill);
            } else {
              await db.collection("bulk_popData").updateOne(
                { _id: data._id },
                {
                  $set: {
                    isOrderSuccess: false,
                    reason: "Bill GST Invalid",
                    updatedDate: new Date()
                  }
                }
              );
              skippedRecords.push({ _id: data._id, reason: "Bill GST Invalid" });
              errorCount++;
              continue;
            }
          }
          else if (missingFields_current.length > 0) {
            console.log("Missing mandatory billing fields");
            let reason = "";

            /* if (gstval.includes(billing?.gstnNo)) reason = "Bill GST Invalid";
            else */ reason = `Missing mandatory billing fields: ${missingFields_current.join(", ")}`;

            await db.collection("bulk_popData").updateOne(
              { _id: data._id },
              {
                $set: { isOrderSuccess: false, reason, updatedDate: new Date() }
              }
            );

            skippedRecords.push({ _id: data._id, reason });
            errorCount++;
            continue;
          }
        }

        const arcAmount = existdata?.data?.data?.[0]?.currentDetails.existingArc;
        const BarcAmount = existdata?.data?.data?.[0]?.currentDetails.existing_BArc;
        const arcSplit = arcAmount / 2;

        if (arcAmount !== BarcAmount) {
          console.log("Point A & B price mismatch");
          let reason = "";

          if (BarcAmount === 0 || BarcAmount === null || BarcAmount === undefined) {
            reason = `point B price is missing: B-${BarcAmount}`;
          } else if (BarcAmount !== arcAmount) {
            reason = `Point A & B price mismatch: A-${arcAmount}, B-${BarcAmount}`;
          }

          await db.collection("bulk_popData").updateOne(
            { _id: data._id },
            {
              $set: { isOrderSuccess: false, reason, updatedDate: new Date() }
            }
          );

          skippedRecords.push({ _id: data._id, reason });
          errorCount++;
          continue;
        }

        const updatedReqIdDoc = await networkDB.collection("reqids").findOneAndUpdate(
          { id: "req_id" }, { $inc: { reqId: 1 } }
        );
        const reqId = updatedReqIdDoc.reqId;

        const poDate = data.poDate || moment().format("DD-MMM-YY").toUpperCase();
        const poReferenceNo = data.poReferenceNo || `PO-${reqId}`;

        let xlbill_gst = "NO";
        console.log("erpGstInvalid:", erpGstInvalid, "excelGstInvalid:", excelGstInvalid, "isNoDeclaration_bill:", isNoDeclaration_bill);
        if (!excelGstInvalid && erpGstInvalid) {
          console.log("Updating billing GST from Excel:", data.Bill_gst);

          if (!existdata.data.data[0].currentDetails.billingAddress) {
            existdata.data.data[0].currentDetails.billingAddress = {};
          }

          existdata.data.data[0].currentDetails.billingAddress.gstnNo = data.Bill_gst;
          xlbill_gst = "YES";
        }

        if (isNoDeclaration_bill && noGstFilePath_bill) {
          if (!existdata?.data?.data?.[0]?.currentDetails?.billingAddress) {
            existdata.data.data[0].currentDetails.billingAddress = {};
          }
          existdata.data.data[0].currentDetails.billingAddress.document_name = noGstFilePath_bill;
          existdata.data.data[0].currentDetails.billingAddress.isBillinGst = true;
        }

        //const erp82 = this.insertErpAddress(existdata?.data?.data?.[0]?.currentDetails)
        const transformedRecord = {
          reqId: reqId,
          companyId: data.companyId || "",
          companyName: data.companyName,
          ebsAccountNo: data.ebsAccountNo,
          noOfLink: "single",
          pairDetails: [{
            type: "pair1",
            currentDetails: existdata?.data?.data?.[0]?.currentDetails,
            proposedDetails: {
              provider: data.provider.toUpperCase(),
              distance: data.distance || "-",
              pointB: {
                address: [data.ShipB_New_address1, data.ShipB_New_address2, data.ShipB_New_address3, data.ShipB_New_city, data.ShipB_New_state, data.ShipB_New_pincode]
                  .filter(Boolean)
                  .join(", "),
                address1: data.ShipB_New_address1,
                address2: data.ShipB_New_address2 || "-",
                address3: data.ShipB_New_address3 || "-",
                city: data.ShipB_New_city,
                state: data.ShipB_New_state,
                pinCode: data.ShipB_New_pincode,
                gstnNo: data.ShipB_New_gst,
                ...(isNoDeclaration && {
                  document_name: noGstFilePath,
                  isShippinGst: true
                })
              }
            },
            billingPattern: data.provider === "MTNL" || data.provider === "BSNL"
              ? "Annual in Advance"
              : "Quarterly in Advance",
            provisionType: "Shifting",
            pricingDetails: {
              pointA: {
                otc: 0,
                arc: arcAmount
              },
              pointB: {
                otc: 0,
                arc: arcAmount
              }
            }
          }],
          isActive: true,
          totalOtc: 0,
          totalArc: arcAmount * 2,
          totalPrice: arcAmount * 2,
          total_stl_Price: arcAmount * 2,
          /*   arc: BarcAmount
             }
           }
         }],
         isActive: true,
         totalOtc: 0,
         totalArc: arcAmount + BarcAmount,
         totalPrice: arcAmount + BarcAmount,
         total_stl_Price: arcAmount + BarcAmount, */
          total_sdsl_Price: 0,
          status: "Draft",
          request_date: new Date(),
          createdDate: new Date(),
          updated_at: new Date(),
          quoteType: "popAddress",
          orderType: "bulkOrders",
          approvalMail: "NO",
          poDeatils: {
            p2pLinks: {
              poReferenceNo: poReferenceNo,
              poDate: poDate,
              //ISOpoDate: poDate.toISOString(),
              isDefault: true
            }
          },
          billingAddress: "-",
          name: data.name,
          email: data.email
        };

        const erp82 = await billAdressFind(xlbill_gst, transformedRecord, data._id, req, stateMismatch, isNoDeclaration_bill)
        console.log("erp82", erp82)
        if (erp82.status === "Error") {
          await db.collection("bulk_popData").updateOne(
            { _id: data._id },
            {
              $set: { isOrderSuccess: false, reason: "Bill GST Invalid", updatedDate: new Date() }
            }
          );
          skippedRecords.push({ _id: data._id, reason: "Bill GST Invalid" });
          errorCount++;
          continue;
        }

        /* transformedRecord.billingAddress = {
          address1: erp82.billingAddress['billingAddress.address1'],
          address2: erp82.billingAddress['billingAddress.address2'],
          address3: erp82.billingAddress['billingAddress.address3'],
          city: erp82.billingAddress['billingAddress.city'],
          state: erp82.billingAddress['billingAddress.state'],
          pinCode: erp82.billingAddress['billingAddress.pinCode'],
          gst: erp82.billingAddress['billingAddress.gst'],
          billTo: erp82.billingAddress['billingAddress.billTo'],
          siteCode: erp82.billingAddress['billingAddress.siteCode'],
          billAddress82: erp82.billingAddress['billingAddress.billAddress82']
        }; */
        transformedRecord.billingAddress = ["address1", "address2", "address3", "city", "state", "pinCode", "gst", "billTo", "siteCode", "billAddress82"]
          .reduce((obj, k) => ({ ...obj, [k]: erp82.billingAddress[`billingAddress.${k}`] }), {});

        transformedRecord.pairDetails[0].proposedDetails.pointB.shipAddress82 =
          erp82.shipData.quiry['pairDetails.$[].proposedDetails.pointB.shipAddress82'];

        const savedRecord = new NewP2PQuote(transformedRecord);
        await savedRecord.save();
        await NewP2PQuote.findOneAndUpdate(
          { reqId: savedRecord.reqId },
          {
            $set: {
              "pairDetails.$[].currentDetails.pointA.isSelected": false,
              "pairDetails.$[].currentDetails.pointB.isSelected": true,
              "isOrderSuccess": true,
              "status": "Awaiting Signature",
            }
          }
        );
        await db.collection("bulk_popData").updateOne(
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
          sub_product: "Shift POP",
          orderType: "bulkOrders",
          createdAt: new Date(),
        })

        console.log(`Successfully processed record ${data._id} with reqId: ${reqId}`);
        successCount++;
        successReqIds.push(reqId);

      } catch (error) {
        console.error(`Error processing record ${data._id}:`, error.message);
        errors.push({
          _id: data._id,
          error: error.message
        });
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
      successReqIds,
      skippedRecords,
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
exports.postBulk_linkId_validation = async (req, res) => {
  try {
    const bulkData = await db.collection("bulk_popData").find({
      isOrderSuccess: true,
      isActive: true
    }).toArray();

    console.log("bulkData.length", bulkData.length);

    if (!bulkData || bulkData.length === 0) {
      return res.status(200).json({
        success: false,
        message: 'No unprocessed data found in bulk_popData collection'
      });
    }

    let successCount = 0;
    let errorCount = 0;
    const skippedRecords = [];
    const errors = [];
    const successReqIds = [];

    for (const data of bulkData) {
      try {
        const existdata = await axios.post(
          `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/p2pLinks_currentDetails`,
          {
            ebsAccountNo: data.ebsAccountNo.trim(),
            linkId: data.pointALinkId.trim(),
          }
        );

        const currentDetails = existdata?.data?.data?.[0]?.currentDetails;

        if (!currentDetails) {
          await db.collection("bulk_popData").updateOne(
            { _id: data._id },
            {
              $set: {
                reason_linkid: "Current details undefined",
                updatedDate: new Date()
              }
            }
          );

          skippedRecords.push({
            _id: data.reqId ? data.reqId : data._id,
            reason_linkid: "Current details undefined"
          });

          errorCount++;
          continue;
        }

        if (
          currentDetails.pointALinkId !== data.pointALinkId.trim() ||
          currentDetails.pointBLinkId !== data.pointBLinkId.trim()
        ) {
          await db.collection("bulk_popData").updateOne(
            { _id: data._id },
            {
              $set: {
                reason_linkid: "Link IDs Mismatch",
                updatedDate: new Date()
              }
            }
          );

          skippedRecords.push({
            _id: data.reqId ? data.reqId : data._id,
            reason_linkid: "Link IDs Mismatch"
          });

          errorCount++;
          continue;
        }

        successCount++;
        successReqIds.push(data.reqId ? data.reqId : data._id);

        await db.collection("bulk_popData").updateOne(
          { _id: data._id },
          {
            $set: {
              reason_linkid: "Validation OK",
              updatedDate: new Date()
            }
          }
        );

      } catch (error) {
        console.error(`Error processing record ${data._id}:`, error.message);

        errors.push({
          _id: data.reqId ? data.reqId : data._id,
          error: error.message
        });

        errorCount++;
      }
    }

    res.status(200).json({
      success: true,
      message: "Bulk processing completed",
      stats: {
        totalRecords: bulkData.length,
        processedSuccessfully: successCount,
        failed: errorCount,
        skippedRecords: skippedRecords.length,
      },
      successReqIds,
      skippedRecords,
      errors: errors.length > 0 ? errors : undefined
    });

  } catch (error) {
    console.error("Transaction Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to process bulk data",
      error: error.message,
    });
  }
};
exports.postBulk_update = async (req, res, next) => {
  try {
    const { payload, type } = req.body;
    const records = Array.isArray(payload) ? payload : [payload];

    let insertedCount = 0;
    let updatedCount = 0;

    if (type === "pop") {
      for (const record of records) {
        const { _id, ...rest } = record;

        if (_id) {
          console.log("Updating POP record with _id:", _id);

          const queryId = mongoose.Types.ObjectId.isValid(_id)
            ? new mongoose.Types.ObjectId(_id)
            : _id;

          const result = await db.collection("bulk_popData").updateOne(
            { _id: queryId },
            { $set: rest }
          );

          if (result.modifiedCount > 0) updatedCount++;
        } else {
          await db.collection("bulk_popData").insertOne(rest);
          insertedCount++;
        }
      }
    }

    else if (type === "router") {
      for (const record of records) {
        const { _id, ...rest } = record;

        if (_id) {
          console.log("Updating ROUTER record with _id:", _id);

          const queryId = mongoose.Types.ObjectId.isValid(_id)
            ? new mongoose.Types.ObjectId(_id)
            : _id;

          const result = await db.collection("bulk_routeramc").updateOne(
            { _id: queryId },
            { $set: rest }
          );

          if (result.modifiedCount > 0) updatedCount++;
        } else {
          await db.collection("bulk_routeramc").insertOne(rest);
          insertedCount++;
        }
      }
    }

    res.status(200).send({
      status: "Success",
      message: `${records.length} record(s) processed`,
      inserted: insertedCount,
      updated: updatedCount
    });

  } catch (error) {
    console.error("Error in postBulk_update:", error);
    next("The customer's Request ID does not match the request");
  }
};
exports.deActivate = async (req, res, next) => {
  const { reqIds } = req.body;

  try {
    if (!Array.isArray(reqIds) || reqIds.length === 0) {
      return res.status(400).json({
        status: "Failed",
        message: "reqIds array is required"
      });
    }

    const [p2pResult, routerResult, newQuoteResult] = await Promise.all([
      NewP2PQuote.updateMany(
        { reqId: { $in: reqIds } },
        { $set: { isActive: false } }
      ),
      RouterAmc.updateMany(
        { reqId: { $in: reqIds } },
        { $set: { isActive: false } }
      ),
      NewQuote.updateMany(
        { reqId: { $in: reqIds } },
        { $set: { isActive: false } }
      )
    ]);

    const totalUpdated =
      p2pResult.modifiedCount +
      routerResult.modifiedCount +
      newQuoteResult.modifiedCount;

    res.status(200).json({
      status: "Success",
      message: "Inactive update completed",
      data: {
        reqIdsProcessed: reqIds.length,
        updatedCounts: {
          newP2PQuote: p2pResult.modifiedCount,
          routerAmc: routerResult.modifiedCount,
          newQuote: newQuoteResult.modifiedCount
        },
        totalUpdated
      }
    });

  } catch (error) {
    console.error("Error in inActive API:", error);
    next(error);
  }
};

exports.ormfaild_check = async (req, res) => {
  try {
    const bulkData = await db.collection("newp2pquotes").find({
      orderType: "bulkOrders",
      $or: [
        { status: "Awaiting Signature" },
        { status: "Order Signed" }
      ]
    }).toArray();

    const skippedRecords = [];
    let errorCount = 0;

    for (const data of bulkData) {
      try {
        const linkIdList = [];

        if (data.pairDetails && Array.isArray(data.pairDetails)) {
          data.pairDetails.forEach(pair => {
            if (pair.currentDetails) {
              if (pair.currentDetails.pointALinkId && pair.currentDetails.pointALinkId !== "-") {
                linkIdList.push(pair.currentDetails.pointALinkId);
              }
              if (pair.currentDetails.pointBLinkId && pair.currentDetails.pointBLinkId !== "-") {
                linkIdList.push(pair.currentDetails.pointBLinkId);
              }
            }
          });
        }

        console.log(`Processing reqId: ${data.reqId}, Link IDs:`, linkIdList);


        const validationResponse = await axios.post(
          `${process.env.APP_PATH}/onesify/nse/p2pQuotes/orm_view_validation_check`,
          { linkIdList }
        );

        console.log(`Validation response for reqId ${data.reqId}:`, validationResponse.data);

        if (validationResponse.data.status === 'Error') {
          await db.collection("newp2pquotes").updateOne(
            { reqId: data.reqId },
            {
              $rename: { "billingAddress.billAddress82.pincode": "billingAddress.billAddress82.pincode123" },
              $set: {
                isOrm: false,
              }
            }
          );

          skippedRecords.push({
            _id: data._id,
            reqId: data.reqId,
            reason: "ORM validation failed",
            error: validationResponse.data.message
          });
          errorCount++;
        } else if (validationResponse.data.status === 'Success') {
          await db.collection("newp2pquotes").updateOne(
            { reqId: data.reqId },
            {
              $rename: { "billingAddress.billAddress82.pincode123": "billingAddress.billAddress82.pincode" },
              $set: {
                isOrm: true,
              }
            }
          );
          console.log(`ORM validation passed for reqId: ${data.reqId}`);
        }

      } catch (error) {
        console.error(`Error processing reqId ${data.reqId}:`, error.message);

        await db.collection("bulk_popData").updateOne(
          { _id: data._id },
          {
            $set: {
              isOrderSuccess: false,
              reason: "Processing error",
              error: error.message,
              updatedDate: new Date()
            }
          }
        );

        skippedRecords.push({
          _id: data._id,
          reqId: data.reqId,
          reason: "Processing error",
          error: error.message
        });
        errorCount++;
      }
    }

    res.status(200).json({
      success: true,
      message: 'Bulk data processing completed',
      processed: bulkData.length,
      errors: errorCount,
      skippedRecords: skippedRecords,
      summary: {
        total: bulkData.length,
        success: bulkData.length - errorCount,
        failed: errorCount
      }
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
exports.ormfaild_check_all = async (req, res) => {
  try {
    const quoteType = ["popAddress", "modifyAddress", "modifyBandwidth"];
    const bulkData = await db.collection("newp2pquotes").find({
      quoteType: { $in: quoteType },
      $or: [
        { status: "Awaiting Signature" },
        { status: "Order Signed" }
      ]
    }).toArray();

    const skippedRecords = [];
    let errorCount = 0;

    for (const data of bulkData) {
      try {
        const linkIdList = [];

        if (data.pairDetails && Array.isArray(data.pairDetails)) {
          data.pairDetails.forEach(pair => {
            if (pair.currentDetails) {
              if (pair.currentDetails.pointALinkId && pair.currentDetails.pointALinkId !== "-") {
                linkIdList.push(pair.currentDetails.pointALinkId);
              }
              if (pair.currentDetails.pointBLinkId && pair.currentDetails.pointBLinkId !== "-") {
                linkIdList.push(pair.currentDetails.pointBLinkId);
              }
            }
          });
        }

        console.log(`Processing reqId: ${data.reqId}, Link IDs:`, linkIdList);


        const validationResponse = await axios.post(
          `${process.env.APP_PATH}/onesify/nse/p2pQuotes/orm_view_validation_check`,
          { linkIdList }
        );

        console.log(`Validation response for reqId ${data.reqId}:`, validationResponse.data);

        if (validationResponse.data.status === 'Error') {
          await db.collection("newp2pquotes").updateOne(
            { reqId: data.reqId },
            {
              $rename: { "billingAddress.billAddress82.pincode": "billingAddress.billAddress82.pincode123" },
              $set: {
                isOrm: false,
              }
            }
          );

          skippedRecords.push({
            _id: data._id,
            reqId: data.reqId,
            reason: "ORM validation failed",
            error: validationResponse.data.message
          });
          errorCount++;
        } else if (validationResponse.data.status === 'Success') {
          await db.collection("newp2pquotes").updateOne(
            { reqId: data.reqId },
            {
              $rename: { "billingAddress.billAddress82.pincode123": "billingAddress.billAddress82.pincode" },
              $set: {
                isOrm: true,
              }
            }
          );
          console.log(`ORM validation passed for reqId: ${data.reqId}`);
        } else if (validationResponse.data.status == "ok") {
          skippedRecords.push({
            _id: data._id,
            reqId: data.reqId,
            reason: "ORM validation failed",
            error: validationResponse.data.message
          });
          errorCount++;
        }

      } catch (error) {
        console.error(`Error processing reqId ${data.reqId}:`, error.message);

        await db.collection("bulk_popData").updateOne(
          { _id: data._id },
          {
            $set: {
              isOrderSuccess: false,
              reason: "Processing error",
              error: error.message,
              updatedDate: new Date()
            }
          }
        );

        skippedRecords.push({
          _id: data._id,
          reqId: data.reqId,
          reason: "Processing error",
          error: error.message
        });
        errorCount++;
      }
    }

    res.status(200).json({
      success: true,
      message: 'Bulk data processing completed',
      processed: bulkData.length,
      errors: errorCount,
      skippedRecords: skippedRecords,
      summary: {
        total: bulkData.length,
        success: bulkData.length - errorCount,
        failed: errorCount
      }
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

exports.insertErpAddress = async (req, res) => {
  try {
    const allQuotes = await NewP2PQuote.find({
      orderType: "bulkOrders",
      quoteType: "popAddress",
      isOrderSuccess: { $nin: [true] }
    });

    let processedCount = 0;
    let errorCount = 0;
    const errorReports = [];

    for (const quote of allQuotes) {
      const { reqId } = quote;

      try {
        console.log(`Processing record ${processedCount + 1} of ${allQuotes.length}, reqId: ${reqId}`);

        const shipData = await erpAddressb(
          req,
          quote.pairDetails[0].proposedDetails.pointB,
          quote.ebsAccountNo,
          reqId
        );
        console.log("shiperpData", shipData);

        let billAddress82 = {
          address: quote.pairDetails[0].currentDetails.billingAddress.address,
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

        await NewP2PQuote.updateOne(
          { reqId: reqId },
          {
            $set: {
              "billingAddress.address1": quote.pairDetails[0].currentDetails.billingAddress.address1,
              "billingAddress.address2": quote.pairDetails[0].currentDetails.billingAddress.address2,
              "billingAddress.address3": quote.pairDetails[0].currentDetails.billingAddress.address3,
              "billingAddress.city": quote.pairDetails[0].currentDetails.billingAddress.city,
              "billingAddress.state": quote.pairDetails[0].currentDetails.billingAddress.state,
              "billingAddress.pinCode": quote.pairDetails[0].currentDetails.billingAddress.postalCode,
              "billingAddress.gst": quote.pairDetails[0].currentDetails.billingAddress.gstnNo,
              "billingAddress.billTo": quote.pairDetails[0].currentDetails.billingAddress.billToId,
              "billingAddress.siteCode": quote.pairDetails[0].currentDetails.billingAddress.siteCode,
              "billingAddress.billAddress82": billAddress82,
            },
          }
        );

        processedCount++;

        await new Promise(resolve => setTimeout(resolve, 50));

      } catch (error) {
        errorCount++;
        console.error(`Error processing reqId ${reqId}:`, error.message);

        errorReports.push({
          reqId,
          error: error.message
        });
        continue;
      }
    }

    return res.status(200).json({
      status: "Success",
      totalRecords: allQuotes.length,
      processedCount,
      errorCount,
      errorReports: errorCount > 0 ? errorReports : undefined,
      message: `Processed ${processedCount} of ${allQuotes.length} records successfully`
    });

  } catch (error) {
    console.error("Global error:", error);
    return res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later.",
      error: error.message
    });
  }
};
const billAdressFind = async (xlbill_gst, data, _id, req, stateMismatch, isNoDeclaration_bill) => {
  try {
    //const allQuotes = Array.isArray(data) ? data : [data];
    //console.log("allQuotes",allQuotes)
    /* const { ebsAccountNo, linkId, reqId } = req.body; */
    const quote = data;
    const shipData = await erpAddressb1(
      req,
      _id,
      quote.pairDetails[0].proposedDetails.pointB,
      quote.ebsAccountNo,
      quote.reqId
    );
    console.log("shiperpData", shipData);

    let billAddress82 = {
      address: quote.pairDetails[0].currentDetails.billingAddress.address,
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

    const oracleDb = await oracledb.getConnection(dbConfig);
    const addressQuiry = `
     SELECT * 
        FROM apps.sify_cpq_cust_address_v@BI2APPS 
        WHERE account_number = '${quote.ebsAccountNo}'
          AND site_use_code = 'BILL_TO'
          AND site_code = '${billAddress82.siteCode}'
          AND site_use_id = '${billAddress82.siteUseId}'
          AND org_id = '82'
    `;
    console.log("addressQuiry", addressQuiry)
    const addressData = await oracleDb.execute(addressQuiry, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const address = addressData.rows[0];
    console.log("address===", address)
    let erpValid = true
    console.log("billAddress82--", billAddress82)
    console.log("billAddress82.gst--", billAddress82.gst)
    let billData

    console.log("xlbill_gst firtst", xlbill_gst)
    const xlgst = xlbill_gst === "YES"
    console.log("xlbill_gst second", xlgst)

    if (xlgst || !address) {
      console.log("No sitecode or siteuseId")
      erpValid = false
      billData = await erpBillAddress(
        req,
        _id,
        billAddress82,
        quote.ebsAccountNo,
        quote.reqId
      );
      console.log("billerpData", billData);
    } else if (stateMismatch === true && isNoDeclaration_bill === false) {
      if (
        !address.GST_NO ||
        address.GST_NO.trim().toUpperCase() !== billAddress82.gst.trim().toUpperCase() ||
        ["", "UNREGISTERED", "-", null, undefined].includes(address.GST_NO.trim().toUpperCase())
      ) {
        console.log("gstnot matched")
        return {
          status: "Error",
          message: "Bill GST Invalid",
        };
      }
    }
    let billingQuery
    if (erpValid === true) {
      billingQuery = {
        "billingAddress.address1": quote.pairDetails[0].currentDetails.billingAddress.address1,
        "billingAddress.address2": quote.pairDetails[0].currentDetails.billingAddress.address2,
        "billingAddress.address3": quote.pairDetails[0].currentDetails.billingAddress.address3,
        "billingAddress.city": quote.pairDetails[0].currentDetails.billingAddress.city,
        "billingAddress.state": quote.pairDetails[0].currentDetails.billingAddress.state,
        "billingAddress.pinCode": quote.pairDetails[0].currentDetails.billingAddress.postalCode,
        "billingAddress.gst": quote.pairDetails[0].currentDetails.billingAddress.gstnNo,
        "billingAddress.billTo": quote.pairDetails[0].currentDetails.billingAddress.billToId,
        "billingAddress.siteCode": quote.pairDetails[0].currentDetails.billingAddress.siteCode,
        "billingAddress.billAddress82": billAddress82,
      }
    } else {
      billingQuery = {
        "billingAddress.address1": quote.pairDetails[0].currentDetails.billingAddress.address1,
        "billingAddress.address2": quote.pairDetails[0].currentDetails.billingAddress.address2,
        "billingAddress.address3": quote.pairDetails[0].currentDetails.billingAddress.address3,
        "billingAddress.city": quote.pairDetails[0].currentDetails.billingAddress.city,
        "billingAddress.state": quote.pairDetails[0].currentDetails.billingAddress.state,
        "billingAddress.pinCode": quote.pairDetails[0].currentDetails.billingAddress.postalCode,
        "billingAddress.gst": quote.pairDetails[0].currentDetails.billingAddress.gstnNo,
        "billingAddress.billTo": quote.pairDetails[0].currentDetails.billingAddress.billToId,
        "billingAddress.siteCode": quote.pairDetails[0].currentDetails.billingAddress.siteCode,
        "billingAddress.billAddress82": billData.billAddress82,
      }
    }
    return {
      status: "Success",
      billingAddress: billingQuery,
      shipData: shipData
    };
  } catch (error) {
    console.error("Error:", error);
    const quote = await NewP2PQuote.findOne({ reqId: data.reqId });
    await NseErrLog.create({
      reqId: quote.reqId,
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
      errorMail.errorMail(quote.reqId);
    } catch (mailErr) {
      console.error("Failed to send error email:", mailErr);
    }
    throw "Temporary service outage. Please try again later.";
  }
};

exports.share_orders = async (req, res, next) => {
  console.log("Processing all awaiting bulk orders");
  const { type } = req.body

  try {
    let ordersToProcess
    let collection
    if (type === "pop") {
      ordersToProcess = await NewP2PQuote.find({
        status: "Awaiting Signature",
        orderType: "bulkOrders",
        sentMail: { $ne: true }
      }).lean();
      collection = NewP2PQuote
    } else if (type === "router") {
      ordersToProcess = await RouterAmc.find({
        status: "Awaiting Signature",
        orderType: "bulkOrders",
        sentMail: { $ne: true }
      }).lean();
      collection = RouterAmc
    }

    console.log(`Found ${ordersToProcess.length} orders to process`);

    const processingResults = [];
    const date = new Date();

    const BATCH_SIZE = 100;

    for (let i = 0; i < ordersToProcess.length; i += BATCH_SIZE) {
      const currentBatch = ordersToProcess.slice(i, i + BATCH_SIZE);

      const batchPromises = currentBatch.map(async (order) => {
        try {
          const { _id: refId, email, name } = order;
          const to = [{ name, email }];
          const cc = [];
          const linkId = order.pairDetails?.[0]?.proposedDetails?.linkId;

          let result
          if (type === "pop") {
            const pointALinkId = order.pairDetails?.[0]?.currentDetails?.pointALinkId;
            result = await popAddress.send_mail_to_signBulk(
              refId,
              name,
              email,
              to,
              cc,
              pointALinkId,
            );
          } else if (type === "router") {
            result = await router_amc.send_mail_to_routeramc(
              refId,
              name,
              email,
              to,
              cc,
              linkId
            );
          }

          console.log("result123", result);

          if (result.status === "Success") {
            await collection.updateOne(
              { _id: refId },
              {
                $set: {
                  sentMail: true,
                  order_sharedDate: date
                }
              }
            );
          }

          return {
            orderId: refId,
            status: "Success",
            result
          };
        } catch (error) {
          console.error(`Failed to process order ${order._id}:`, error);
          return {
            orderId: order._id,
            status: "Failed",
            error: error.message
          };
        }
      });

      const batchResults = await Promise.all(batchPromises);
      processingResults.push(...batchResults);
    }

    return res.status(200).json({
      status: "Completed",
      processedCount: processingResults.length,
      successCount: processingResults.filter(r => r.status === "Success").length,
      failureCount: processingResults.filter(r => r.status === "Failed").length,
      results: processingResults
    });

  } catch (error) {
    console.error("Error in share_orders:", error);
    next(error);
  }
};
/* exports.share_orders_reqids = async (req, res, next) => {
  const { reqIds } = req.body
  console.log('req.body ', req.body)
  try {
    const ordersToProcess = await NewP2PQuote.find({
      status: "Awaiting Signature",
      orderType: "bulkOrders",
      sentMail: { $ne: true },
      reqId: { $in: reqIds }
    }).lean();
 
    console.log(`Found ${ordersToProcess.length} orders to process`);
 
    const processingResults = [];
    const date = new Date();
 
    const BATCH_SIZE = 100;
 
    for (let i = 0; i < ordersToProcess.length; i += BATCH_SIZE) {
      const currentBatch = ordersToProcess.slice(i, i + BATCH_SIZE);
 
      const batchPromises = currentBatch.map(async (order) => {
        try {
          const { _id: refId, email, name } = order;
          const to = [{ name, email }];
          const cc = [];
          const pointALinkId = order.pairDetails?.[0]?.currentDetails?.pointALinkId;
 
          const result = await popAddress.send_mail_to_signBulk(
            refId,
            name,
            email,
            to,
            cc,
            pointALinkId
          );
          console.log("result123", result);
 
          if (result.status === "Success") {
            await NewP2PQuote.updateOne(
              { _id: refId },
              {
                $set: {
                  sentMail: true,
                  order_sharedDate: date
                }
              }
            );
          }
 
          return {
            orderId: refId,
            status: "Success",
            result
          };
        } catch (error) {
          console.error(`Failed to process order ${order._id}:`, error);
          return {
            orderId: order._id,
            status: "Failed",
            error: error.message
          };
        }
      });
 
      const batchResults = await Promise.all(batchPromises);
      processingResults.push(...batchResults);
    }
 
    return res.status(200).json({
      status: "Completed",
      processedCount: processingResults.length,
      successCount: processingResults.filter(r => r.status === "Success").length,
      failureCount: processingResults.filter(r => r.status === "Failed").length,
      results: processingResults
    });
 
  } catch (error) {
    console.error("Error in share_orders:", error);
    next(error);
  }
}; */
exports.share_orders_reqids = async (req, res, next) => {
  const { reqIds, type } = req.body
  console.log('req.body ', req.body)
  try {
    let ordersToProcess
    let collection
    if (type === "pop") {
      ordersToProcess = await NewP2PQuote.find({
        status: "Awaiting Signature",
        orderType: "bulkOrders",
        /*  sentMail: { $ne: true }, */
        reqId: { $in: reqIds }
      }).lean();
      collection = NewP2PQuote
    } else if (type === "router") {
      ordersToProcess = await RouterAmc.find({
        status: "Awaiting Signature",
        orderType: "bulkOrders",
        /*  sentMail: { $ne: true } */
        reqId: { $in: reqIds }
      }).lean();
      collection = RouterAmc
    }



    console.log(`Found ${ordersToProcess.length} orders to process`);

    const processingResults = [];
    const date = new Date();

    const BATCH_SIZE = 100;

    for (let i = 0; i < ordersToProcess.length; i += BATCH_SIZE) {
      const currentBatch = ordersToProcess.slice(i, i + BATCH_SIZE);

      const batchPromises = currentBatch.map(async (order) => {
        try {
          const { _id: refId, email, name } = order;
          const to = [{ name, email }];
          const cc = [];
          const linkId = order.pairDetails?.[0]?.proposedDetails?.linkId;

          /*const pointALinkId = order.pairDetails?.[0]?.currentDetails?.pointALinkId;
           const result = await popAddress.send_mail_to_signBulk(
            refId,
            name,
            email,
            to,
            cc,
            pointALinkId
          );
          console.log("result123", result); */

          let result
          if (type === "pop") {
            const pointALinkId = order.pairDetails?.[0]?.currentDetails?.pointALinkId;
            result = await popAddress.send_mail_to_signBulk(
              refId,
              name,
              email,
              to,
              cc,
              pointALinkId,
            );
          } else if (type === "router") {
            result = await router_amc.send_mail_to_routeramc(
              refId,
              name,
              email,
              to,
              cc,
              linkId,
            );
          }
          console.log("result123", result);

          if (result.status === "Success") {
            await NewP2PQuote.updateOne(
              { _id: refId },
              {
                $set: {
                  sentMail: true,
                  order_sharedDate: date
                }
              }
            );
          }

          return {
            orderId: refId,
            status: "Success",
            result
          };
        } catch (error) {
          console.error(`Failed to process order ${order._id}:`, error);
          return {
            orderId: order._id,
            status: "Failed",
            error: error.message
          };
        }
      });

      const batchResults = await Promise.all(batchPromises);
      processingResults.push(...batchResults);
    }

    return res.status(200).json({
      status: "Completed",
      processedCount: processingResults.length,
      successCount: processingResults.filter(r => r.status === "Success").length,
      failureCount: processingResults.filter(r => r.status === "Failed").length,
      results: processingResults
    });

  } catch (error) {
    console.error("Error in share_orders:", error);
    next(error);
  }
};

//other apis
exports.post_new_erp_ordersAddress_test = async (req, res, next) => {
  try {
    const { reqId } = req.body;
    if (!reqId) {
      return res.status(400).send({ error: "Missing Credential: reqId is required" });
    }

    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      return res.status(404).send({ error: "reqId Not Found" });
    }

    // Generate headers
    const orderDate = moment().format("DD-MMM-YYYY");
    const poDate = moment(quote?.poDeatils?.p2pLinks?.poDate, "DD-MMM-YY").format("DD-MMM-YY");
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

    // Generate product details
    const product = [];
    const quantity = quote.quantity || 1;

    if (quote.noOfLink === "single") {
      for (let i = 0; i < quantity; i++) {
        const { pointA, pointB } = quote.pairDetails[i].currentDetails;

        if (pointB.isSelected === true) {
          // Point B details
          product.push({
            LINK_ID: parseInt(pointB.pointBLinkId),
            netOtc: quote.pairDetails[i]?.pricingDetails?.install || 0,
            netArc: quote.pairDetails[i]?.pricingDetails?.router || 0,
            discountOtc: 0,
            discountArc: 0,
            bandwidth: quote.pairDetails[i]?.currentDetails?.bandwidth,
            provider: quote.pairDetails[i]?.currentDetails?.provider,
            linkType: quote.pairDetails[i]?.currentDetails?.linkType,
            linkSpeed: quote.pairDetails[i]?.currentDetails?.linkSpeed,
            discountIncludesOtc: quote.pairDetails[i]?.pricingDetails?.install || 0,
            discountIncludesArc: quote.pairDetails[i]?.pricingDetails?.router || 0,
            shipToAddress: quote.pairDetails[i]?.currentDetails?.pointB?.shippingAddress || pointB.shippingAddress,
            billToAddress: quote.billingAddress,
            shipSiteCode: quote.pairDetails[i]?.currentDetails?.pointB?.shippingAddress?.siteCode || pointB.shippingAddress?.siteCode || "12335",
            billSiteCode: quote?.billingAddress?.siteCode || "125335",
            shipGstNo: quote.pairDetails[i]?.currentDetails?.pointB?.shippingAddress?.gst || pointB.shippingAddress?.gst,
            OPG_ATTRIBUTE41: "Point B",
            MULTI_LINK_ID: "L1",
            OPG_ATTRIBUTE42: parseInt(pointA.pointALinkId),
          });

          // Router details (Point A)
          product.push({
            LINK_ID: parseInt(pointA.pointALinkId),
            netOtc: `${quote.pairDetails[i]?.pricingDetails?.router}.00`,
            netArc: `${quote.pairDetails[i]?.pricingDetails?.router}.00`,
            discountOtc: 0,
            discountArc: 0,
            bandwidth: quote.pairDetails[i]?.currentDetails?.bandwidth,
            provider: quote.pairDetails[i]?.currentDetails?.provider,
            linkType: quote.pairDetails[i]?.currentDetails?.linkType,
            linkSpeed: quote.pairDetails[i]?.currentDetails?.linkSpeed,
            discountIncludesOtc: `${quote.pairDetails[i]?.pricingDetails?.router}.00`,
            discountIncludesArc: `${quote.pairDetails[i]?.pricingDetails?.router}.00`,
            shipToAddress: quote.pairDetails[i]?.currentDetails?.pointA?.shippingAddress || pointA.shippingAddress,
            billToAddress: quote.billingAddress,
            shipSiteCode: quote.pairDetails[i]?.currentDetails?.pointA?.shippingAddress?.siteCode || pointA.shippingAddress?.siteCode || "12335",
            billSiteCode: quote?.billingAddress?.siteCode || "12335",
            shipGstNo: quote.pairDetails[i]?.currentDetails?.pointA?.shippingAddress?.gst || pointA.shippingAddress?.gst,
            OPG_ATTRIBUTE41: "Point A",
            MULTI_LINK_ID: "L1",
            desccc: "Router (CISCO 8200 with 3 years warranty)",
            ORG_ID: 425,
          });
        }
      }
    }

    // Generate items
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
        SHIP_SITE_CODE: data.shipSiteCode || "DEFAULT_SHIP_SITE_CODE",
        BILL_SITECODE: data.billSiteCode || "DEFAULT_BILL_SITE_CODE",
        BILL_ADDRESS1: data.billToAddress?.address1 || "DEFAULT_ADDRESS1",
        BILL_ADDRESS2: data.billToAddress?.address2 || "-",
        BILL_ADDRESS3: data.billToAddress?.address3 || "-",
        BILL_CITY: data.billToAddress?.city || "DEFAULT_CITY",
        BILL_STATE: data.billToAddress?.state || "DEFAULT_STATE",
        BILL_REGION: "East",
        BILL_PIN: data.billToAddress?.pinCode || data.billToAddress?.pincode || "DEFAULT_PINCODE",
        BILL_TO_ID: data.billToAddress?.siteUseId || "DEFAULT_SITE_USE_ID",
        SHIP_TO_ID: data.shipToAddress?.siteUseId || data.shipToAddress?.shipToId || "DEFAULT_SHIP_TO_ID",
        SHIP_ADDRESS1: data.shipToAddress?.address1 || "DEFAULT_ADDRESS1",
        SHIP_ADDRESS2: data.shipToAddress?.address2 || "DEFAULT_ADDRESS2",
        SHIP_ADDRESS3: data.shipToAddress?.address3 || "DEFAULT_ADDRESS3",
        SHIP_CITY: data.shipToAddress?.city || "DEFAULT_CITY",
        SHIP_STATE: data.shipToAddress?.state || "DEFAULT_STATE",
        SHIP_REGION: "East",
        SHIP_PIN: data.shipToAddress?.pincode || data.shipToAddress?.postalCode || "DEFAULT_PINCODE",
        BU: "NULL",
        BUSINESS_LINE: "Telecom",
        OPG_FORM_CONTEXT: opgFormContext,
        ACTIVITY: "New-Link",
        LINK_ID: data.LINK_ID || "DEFAULT_LINK_ID",
        OPG_CONTEXT: opgContext,
        BILL_GST_NO: data.billToAddress?.gst || "UNREGISTERED",
        SHIP_GST_NO: data.shipGstNo || "UNREGISTERED",
        ORG_ID: data.ORG_ID || 425,
        MODEL_TYPE: "OSP-P2P",
        MULTI_LINK_ID: data.MULTI_LINK_ID || "DEFAULT_MULTI_LINK_ID",
        FES_ID: quote?.pairDetails[0]?.proposedDetails?.feasibilityId || null,
        ...opgValue, // Spread OPG attributes here
      };
    };

    product.forEach((data) => {
      if (data.desccc === "Router (CISCO 8200 with 3 years warranty)") {
        // Generate PRODUCT object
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

        // Generate RC object
        itemsField.push(generateItem(
          data,
          "RC",
          10518,
          "AMCXX-RC-ROU",
          "AMC Charges - Router",
          data.netArc,
          data.discountIncludesArc,
          "AMC",
          "AMC"
        ));
        count++;

        // Generate OT object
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
    });

    res.send({ HEADER: headersField, ITEMS: itemsField });
  } catch (err) {
    console.error(err);
    res.status(500).send({ error: err.message || "Internal Server Error" });
  }
};
exports.readOnly = async (req, res) => {
  try {
    const { dbName, collectionName, operation, query = {}, pipeline = [], options = {} } = req.body;

    if (!dbName || !collectionName || !operation) {
      return res.status(400).json({
        status: "Error",
        message: "dbName, collectionName, and operation are required in the request body.",
      });
    }

    const allowedOperations = ['find', 'findone', 'count', 'aggregate'];
    const op = operation.toLowerCase();

    if (!allowedOperations.includes(op)) {
      return res.status(403).json({
        status: "Error",
        message: "Write operations are not permitted. Only read operations are allowed.",
        allowedOperations
      });
    }

    const db = mongoose.connection.useDb(dbName);
    const collection = db.collection(collectionName);

    let result;
    let count = 0;

    switch (op) {
      case 'find':
        count = await collection.countDocuments(query);
        result = await collection.find(query, options).toArray();
        break;

      case 'findone':
        result = await collection.findOne(query, options);
        count = result ? 1 : 0;
        break;

      case 'count':
        count = await collection.countDocuments(query);
        result = count;
        break;

      case 'aggregate':
        if (!Array.isArray(pipeline)) {
          return res.status(400).json({
            status: "Error",
            message: "pipeline (as an array) is required for aggregate operation.",
          });
        }
        result = await collection.aggregate(pipeline, options).toArray();
        count = result.length;
        break;

      default:
        return res.status(400).json({
          status: "Error",
          message: "Invalid operation.",
        });
    }
    if (op === 'findone' && !result) {
      return res.status(404).json({
        status: "Error",
        message: "No document matched the query.",
        count
      });
    }
    res.status(200).json({
      status: "Success",
      message: `Operation ${operation} completed successfully.`,
      count,
      result
    });

  } catch (error) {
    res.status(500).json({
      status: "Error",
      message: `Failed to perform ${operation} operation.`,
      error: error.message,
    });
  }
};
exports.getError_logs = async (req, res) => {
  try {
    let { reqId, date } = req.body;
    if (!reqId) {
      return res.status(200).json({ success: false, message: "reqId is required" });
    }

    reqId = Number(reqId);
    if (isNaN(reqId)) {
      return res.status(200).json({ success: false, message: "Invalid reqId, must be a number" });
    }

    let filter = { reqId };

    if (date) {
      console.log("Filtering with date:", date);

      const startOfDay = new Date(`${date}T00:00:00.000Z`);
      const endOfDay = new Date(`${date}T23:59:59.999Z`);

      filter.date = { $gte: startOfDay, $lte: endOfDay };
    }

    console.log("Filter Query:", JSON.stringify(filter, null, 2));

    const logs = await NseErrLog.find(filter);

    if (!logs.length) {
      return res.status(404).json({ success: false, message: "No logs found" });
    }

    res.status(200).json({ success: true, count: logs.length, data: logs });
  } catch (error) {
    console.error("Error fetching logs:", error);
    res.status(200).json({ success: false, message: "Internal Server Error" });
  }
};
exports.errorMail = async (reqID) => {
  try {
    const errquote = await NseErrLog.findOne({ reqId: reqID }).sort({ date: -1 });
    if (!errquote) {
      console.error("Error log not found for reqID:", reqID);
      return { success: false, message: "Error log not found" };
    }

    const toArray = ['jayaramkstinfotech@gmail.com' /* , 'anusuya@kstinfotech.com' */];
    const ccArray = [];

    const subject = process.env.NODE_ENV === "prod"
      ? `NSE error Prod - ${reqID}`
      : `NSE error Demo - ${reqID}`;

    const html = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>NSE-MODIFY</title>
          <style>
              body {
                  font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                  background-color: #f0f8f0; /* Light green background */
                  margin: 0;
                  padding: 20px;
              }
              .container {
                  background-color: #ffffff;
                  padding: 25px;
                  border-radius: 12px;
                  box-shadow: 0px 4px 15px rgba(0, 0, 0, 0.1);
                  max-width: 900px;
                  margin: 0 auto;
              }
              h2 {
                  text-align: center;
                  color:rgb(211, 65, 46); /* Dark green */
                  margin-bottom: 20px;
                  font-size: 28px;
              }
              table {
                  width: 100%;
                  border-collapse: collapse;
                  margin-top: 20px;
              }
              th, td {
                  border: 1px solid #e0e0e0;
                  padding: 12px;
                  text-align: left;
              }
              th {
                  background-color: #4caf50; /* Green */
                  color: white;
                  font-weight: bold;
                  text-transform: uppercase;
                  font-size: 14px;
              }
              td {
                  background-color: #f9f9f9;
                  color: #333;
              }
              pre {
                  white-space: pre-wrap;
                  word-wrap: break-word;
                  margin: 0;
                  font-family: 'Courier New', Courier, monospace;
                  font-size: 13px;
                  color: #555;
              }
              .footer {
                  font-size: 14px;
                  text-align: center;
                  color: #666;
                  margin-top: 25px;
                  padding-top: 15px;
                  border-top: 1px solid #e0e0e0;
              }
              .highlight {
                  color: #d32f2f; /* Red for highlighting errors */
                  font-weight: bold;
              }
              .section-title {
                  font-size: 18px;
                  color: #2e7d32; /* Dark green */
                  margin-top: 20px;
                  margin-bottom: 10px;
                  font-weight: bold;
              }
          </style>
      </head>
      <body>
          <div class="container">
              <h2>NSE ERROR LOG</h2>
              <table>
                  <tr>
                      <th>Field</th>
                      <th>Details</th>
                  </tr>
                  <tr>
                      <td><strong>Request ID</strong></td>
                      <td>${errquote?.reqId || "N/A"}</td>
                  </tr>
                  <tr>
                      <td><strong>Message</strong></td>
                      <td>${errquote?.message || "No message"}</td>
                  </tr>
                  <tr>
                      <td><strong>Date</strong></td>
                      <td>${errquote?.isoDate || "N/A"}</td>
                  </tr>
                  <tr>
                      <td><strong>Response Data</strong></td>
                      <td>
                          <strong>STATUS:</strong> ${errquote?.responseData?.STATUS || "Unknown"}<br/>
                          <strong>MESSAGE:</strong> ${errquote?.responseData?.MESSAGE || "No response data"}
                      </td>
                  </tr>
                  <tr>
                    <td><strong>Request Data</strong></td> <!-- changed here -->
                    <td>
                      <strong>URL:</strong> ${errquote?.request?.url || "Unknown"}<br/>
                      <strong>DATA:</strong> ${errquote?.request?.data.substring(0, 405) + '...' || "No request data"}
                    </td>
                  </tr>
                  <tr>
                      <td><strong>Status</strong></td>
                      <td>${errquote?.status || "N/A"}</td>
                  </tr>
                  <tr>
                      <td><strong>Quote Type</strong></td>
                      <td>${errquote?.quoteType || "N/A"}</td>
                  </tr>
                  <tr>
                      <td><strong>Quote Status</strong></td>
                      <td>${errquote?.status || "N/A"}</td>
                  </tr>
                  <tr>
                      <td><strong>URL Path</strong></td>
                      <td>${errquote?.urlPath || "N/A"}</td>
                  </tr>
                  <tr>
                      <td><strong>Stack Trace</strong></td>
                      <td>
                          <pre>${errquote?.stack ? errquote.stack.substring(0, 405) + '...' : "No stack trace available"}</pre>
                      </td>
                  </tr>
                  <tr>
                      <td><strong>Error Details</strong></td>
                      <td>
                          <pre>${errquote?.errorDetails ? JSON.stringify(errquote.errorDetails).substring(0, 405) + '...' : "No error details available"}</pre>
                      </td>
                  </tr>
              </table>
              <p class="footer">© 2025 Sify Technologies Limited. All Rights Reserved.</p>
          </div>
      </body>
      </html>`;

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const sendEmailWithRetry = async (to, cc, subject, html, attachment, retries, delayMs) => {
      let attempt = 0;

      while (attempt < retries) {
        try {
          console.log(`Attempt ${attempt + 1} to send email...`);
          const response = await common.send_mail(to, cc, subject, html, attachment);
          if (response && response.success) {
            console.log("Email sent successfully on attempt:", attempt + 1);
            return response;
          }
          console.error(`Email failed on attempt ${attempt + 1}:`, response?.error || "No error info");
        } catch (error) {
          console.error(`Critical error on attempt ${attempt + 1}:`, error.message);
        }
        attempt++;
        await delay(delayMs * Math.pow(2, attempt - 1));
      }
      throw new Error("All attempts to send email failed");
    };

    try {
      const response = await sendEmailWithRetry(toArray, ccArray, subject, html, null, 10, 5000);
      console.log("Email sent successfully");
      return { success: true, message: "Email sent successfully", response };
    } catch (error) {
      console.error("Error sending email:", error.message);
      return { success: false, message: "Error sending email", error: error.message };
    }
  } catch (error) {
    console.error("Error in email API:", error.message);
    return { success: false, message: "Error in email API", error: error.message };
  }
};










