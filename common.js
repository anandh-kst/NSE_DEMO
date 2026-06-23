//const Quote = require("./model/quote");
const moment = require("moment");
const axios = require("axios");
//const { networkDB } = require("./db_config");
//const linkId = require("./model/linkId");
const errorMail = require("./controller/p2pQuotes");
const https = require("https");

//const { connectDBAll, closeDBAll, dbNames } = require("./db_configMulty");
//const { mainDb, connectDB,closeDB} = require('./db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const httpsAgent = new https.Agent({
  rejectUnauthorized: false,
});

exports.post_erp_order = async (reqId, next) => {
  try {
    if (!reqId) {
      throw `Missing Credential`;
    }
    let headersField;
    let itemsField = [];
    const scodId = await networkDB.collection("reqids").findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: 6 } });
    let SCOD_ID = scodId.reqId;

    let orderDate = moment().format("DD-MMM-YYYY");
    const quote = await Quote.findOne({ reqId })
    if (!quote) {
      throw `reqId Not Found`;
    }
    let poData = moment(quote.poDetails.poDate).format("DD-MMM-YY").toUpperCase();

    headersField = {
      ID: reqId,
      OPPORTUNITY_ID: 500000123456789,
      QUOTE_ID: "OSPNSE-" + reqId,
      ORDER_TYPE: "Change",
      ORDER_DATE: orderDate,
      BS_ID: null,
      CREATED_BY: "RAJESH.HARER",//"gomathi.sitaram",
      CREATED_DATE: orderDate,
      STATUS: "Y",
      ACCOUNT_NUMBER: quote.ebsAccountNo,
      ACCOUNT_MANAGER: "RAJESH.HARER",
      CURRENCY: "INR",
      PO_NO: quote.poDetails.poRefNo,
      PO_DATE: poData,
      NOTICE_PERIOD: `30 Days`,
      CONTRACT_TYPE: "open",
      TRANSPOSE_FLAG: "Y",
      CONTRACT_PERIOD: 5,
      REMARKS: "",
      LEADBU: "DSP",
      IS_TELECOM: "true",
      IS_DC: "false",
      SITECODE: quote.newConnectionA.siteCode,
      IS_CMS: "false",
    };

    let service_ref_line_id;

    const config = {
      headers: {
        apikey: `${process.env.POSTERP_KEY}`,
      },
    };

    // const linkData = async () => await
    //   axios.get("https://interface.sify.net/api/dc-colo/link/sequence", config)
    //     .then(async(response) => {
    //       if (response.data.STATUS == "S") {
    //         const linkID=new LinkId({reqId:reqId,linkId:response.data.SEQUENCE.LINK_ID})
    //         const updatedLink=await linkID.save()
    //         return response.data.SEQUENCE.LINK_ID;
    //       }
    //     })
    //     .catch((error) => {
    //       res.send({ Status: error, message: "Cannot get sequence API" });
    //     });

    // let linkIdA = await linkData();
    // let linkIdB = await linkData();
    // const updateLinkId = await Quote.findOneAndUpdate({ reqId }, { pointALinkId: linkIdA, pointBLinkId: linkIdB })


    const pointA = {
      // LINK_ID: parseInt(linkIdA),
      netOtc: quote.newConnectionA.state.toUpperCase() == quote.newConnectionB.state.toUpperCase() ? quote.poDetails.otc : quote.poDetails.otc / 2,
      netArc: quote.poDetails.arc / 2,
      discountOtc: 0,
      discountArc: 0,
      discountIncludesOtc: quote.newConnectionA.state.toUpperCase() == quote.newConnectionB.state.toUpperCase() ? quote.poDetails.otc : quote.poDetails.otc / 2,
      discountIncludesArc: quote.poDetails.arc / 2,
      shipToAddress: quote.newConnectionA,
      billToAddress: quote.billingAddressA,
      shipSiteCode: quote.newConnectionA.siteCode,
      billSiteCode: quote.billingAddressA.siteCode,
      shipGstNo: quote.newConnectionA.gstNo,
      OPG_ATTRIBUTE41: 'Point A',
      // OPG_ATTRIBUTE42: parseInt(linkIdB)
    };
    console.log(pointA)
    const pointB = {
      // LINK_ID: parseInt(linkIdB),
      netOtc: quote.newConnectionA.state.toUpperCase() == quote.newConnectionB.state.toUpperCase() ? 0 : quote.poDetails.otc / 2,
      netArc: quote.poDetails.arc / 2,
      discountOtc: 0,
      discountArc: 0,
      discountIncludesOtc: quote.newConnectionA.state.toUpperCase() == quote.newConnectionB.state.toUpperCase() ? 0 : quote.poDetails.otc / 2,
      discountIncludesArc: quote.poDetails.arc / 2,
      shipToAddress: quote.newConnectionB,
      billToAddress: quote.billingAddressB,
      shipSiteCode: quote.newConnectionB.siteCode,
      billSiteCode: quote.billingAddressB.siteCode,
      shipGstNo: quote.newConnectionB.gstNo,
      OPG_ATTRIBUTE41: 'Point B',
      // OPG_ATTRIBUTE42: parseInt(linkIdA)
    };
    let product = [pointA, pointB];
    let count = 1
    for (const [i, data] of product.entries()) {
      for (let j = 0; j < 3; j++) {
        let billTo = data.billToAddress.billTo
        let shipTo = data.shipToAddress.shipTo
        let OPG_ATTRIBUTE1 = "Primary";
        let OPG_ATTRIBUTE2 = quote.bandwidthDetails.linkSpeed;
        let OPG_ATTRIBUTE38 = quote.poDetails.poRefNo;
        let OPG_ATTRIBUTE39 = poData;
        let OPG_ATTRIBUTE41 = null;
        // let OPG_ATTRIBUTE42;
        console.log(data)
        if (j == 0) {
          link = "LINK";
          service_ref_line_id = null;
          INVENTORY_ITEM_ID = 1190396;
          ITEM = "OTHER-ISP";
          ITEM_DESCRIPTION = "Other ISP Links";
          LIST_PRICE = 0;
          DISCOUNT = "0.0";
          NET_PRICE = 0;
          NET_AMOUNT = 0;
          OPG_FORM_CONTEXT = "Other ISP";
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2 ? data.billToAddress.address2 : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3 ? data.billToAddress.address3 : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN = data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2 ? data.shipToAddress.address2 : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3 ? data.shipToAddress.address3 : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN = data.shipToAddress.pinCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gstNo),
            (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
          // (LINK_ID = parseInt(data.LINK_ID));
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
        }
        if (j == 1) {
          link = "RC";
          service_ref_line_id = SCOD_ID - 1;
          INVENTORY_ITEM_ID = 1190397;
          ITEM = "OTHER-ISP-RC";
          ITEM_DESCRIPTION = "Other ISP Links-Recurring charges";
          LIST_PRICE = data.netArc;
          DISCOUNT = data.discountArc;
          NET_PRICE = data.discountIncludesArc;
          NET_AMOUNT = data.discountIncludesArc;
          OPG_FORM_CONTEXT = "Not Applicable";
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2 ? data.billToAddress.address2 : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3 ? data.billToAddress.address3 : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN = data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2 ? data.shipToAddress.address2 : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3 ? data.shipToAddress.address3 : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN = data.shipToAddress.pinCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gstNo);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          // (LINK_ID = parseInt(data.LINK_ID));
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
        }
        if (j == 2) {
          link = "OT";
          service_ref_line_id = null;
          INVENTORY_ITEM_ID = 1190398;
          ITEM = "OTHER-ISP-OT";
          ITEM_DESCRIPTION = "Other ISP Links-One Time charges";
          LIST_PRICE = data.netOtc;
          DISCOUNT = data.discountOtc;
          NET_PRICE = data.discountIncludesOtc;
          NET_AMOUNT = data.discountIncludesOtc;
          OPG_FORM_CONTEXT = "Onetime";
          (SHIP_SITE_CODE = data.shipSiteCode),
            (BILL_SITECODE = data.billSiteCode),
            (BILL_ADDRESS1 = data.billToAddress.address1),
            (BILL_ADDRESS2 = data.billToAddress.address2 ? data.billToAddress.address2 : "-"),
            (BILL_ADDRESS3 = data.billToAddress.address3 ? data.billToAddress.address3 : "-"),
            (BILL_CITY = data.billToAddress.city),
            (BILL_STATE = data.billToAddress.state),
            (BILL_PIN = data.billToAddress.pinCode || data.billToAddress.pincode),
            (SHIP_ADDRESS1 = data.shipToAddress.address1),
            (SHIP_ADDRESS2 = data.shipToAddress.address2 ? data.shipToAddress.address2 : "-"),
            (SHIP_ADDRESS3 = data.shipToAddress.address3 ? data.shipToAddress.address3 : "-"),
            (SHIP_CITY = data.shipToAddress.city),
            (SHIP_STATE = data.shipToAddress.state),
            (SHIP_PIN = data.shipToAddress.pinCode || data.shipToAddress.pincode),
            (SHIP_GST_NO = data.shipGstNo),
            (BILL_GST_NO = data.billToAddress.gstNo);
          OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
          // (LINK_ID = parseInt(data.LINK_ID));
          // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
        }
        itemsField.push({
          SCOD_ID: SCOD_ID++,
          SCQH_ID: reqId,
          SCLA_LINE_ID: parseFloat((1).toString() + "." + (count).toString()),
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
          ORDER_TYPE: "STLIN_TS_DOM",
          ORDER_TYPE_ID: 1541,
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
          BUSINESS_LINE: "CMS",
          OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
          ACTIVITY: "New-Link",
          // LINK_ID,
          OPG_CONTEXT: OPG_FORM_CONTEXT,
          BILL_GST_NO: BILL_GST_NO ? BILL_GST_NO : "UNREGISTERED",
          SHIP_GST_NO: SHIP_GST_NO ? SHIP_GST_NO : "UNREGISTERED",
          ORG_ID: 82,
          MODEL_TYPE: "OSP-P2P",
          OPG_ATTRIBUTE1: j == 0 ? OPG_ATTRIBUTE1 : null,
          OPG_ATTRIBUTE2: j == 0 ? OPG_ATTRIBUTE2 : null,
          OPG_ATTRIBUTE3: j == 0 ? "Mbps" : null,
          OPG_ATTRIBUTE4: j == 0 ? "Leased Line" : null,
          OPG_ATTRIBUTE5: j == 0 ? "EVPL" : null,
          OPG_ATTRIBUTE8: `Open`,
          OPG_ATTRIBUTE35: `30 Days`,
          OPG_ATTRIBUTE36: j == 2 ? "100% against Installation" : (quote.bandwidthDetails.serviceProvider === 'MTNL' || quote.bandwidthDetails.serviceProvider === 'BSNL') ? "Annual in Advance" : "Quarterly in Advance",
          OPG_ATTRIBUTE38: OPG_ATTRIBUTE38,
          OPG_ATTRIBUTE39: OPG_ATTRIBUTE39,
          OPG_ATTRIBUTE32: j == 0 ? quote.linkId : null,
          OPG_ATTRIBUTE40: j == 0 ? "New-Link" : null,
          OPG_ATTRIBUTE41: j == 0 ? OPG_ATTRIBUTE41 : null,
          // OPG_ATTRIBUTE42: j == 0 ? OPG_ATTRIBUTE42 : null,
          OPG_ATTRIBUTE28: j == 0 ? quote.bandwidthDetails.serviceProvider : null,
          OPG_ATTRIBUTE47: `5 Years`,
          OPG_ATTRIBUTE50: j == 0 ? "Invoice" : null,
        });
        count++
      }
    }
    return ({ HEADER: headersField, ITEMS: itemsField });
  } catch (error) {
    console.log(error, "error order")
    const quote = await Quote.findOne({ reqId: reqId });
    await NseErrLog.create({
      reqId: reqId,
      urlPath: req.path,
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace",
      responseData: error.response?.data || "No response data",
      quoteType: quote?.quoteType || "migrate",
      config: JSON.stringify(error.config) || "No config data",
      errorDetails: JSON.stringify(error),
      date: new Date(),
      isoDate: new Date(),
    });
    //const response = errorMail.errorMail(reqID);
    try {
      errorMail.errorMail(reqId);
    }
    catch (mailErr) {
      console.error("Failed to send error email:", mailErr);
    }
  }
};