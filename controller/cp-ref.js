const moment = require("moment");
const axios = require("axios");
const { default: mongoose } = require("mongoose");
const { ObjectId } = require("mongodb");
const REQUEST_TIMEOUT_MS = 60000;
const NOTIFY_DEDUPE_TTL_MS = 5 * 60 * 1000;
const NOTIFY_DEDUPE_MAX_ENTRIES = 1000;
const sentDeveloperNotifications = new Map();

function pruneDeveloperNotifications() {
  const now = Date.now();

  for (const [key, timestamp] of sentDeveloperNotifications.entries()) {
    if (now - timestamp > NOTIFY_DEDUPE_TTL_MS) {
      sentDeveloperNotifications.delete(key);
    }
  }

  if (sentDeveloperNotifications.size > NOTIFY_DEDUPE_MAX_ENTRIES) {
    const excess = sentDeveloperNotifications.size - NOTIFY_DEDUPE_MAX_ENTRIES;
    let removed = 0;
    for (const key of sentDeveloperNotifications.keys()) {
      sentDeveloperNotifications.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

async function getTierDetails(location, db) {
  if (!location) {
    throw new Error("Location is required");
  }

  let locationData;

  // Check if location is an ObjectId (MongoDB id) or a name
  if (/^[0-9a-fA-F]{24}$/.test(location)) {
    // If location is a valid ObjectId
    locationData = await db.collection("locations").findOne({ _id: location });
  } else {
    // If location is a locationName
    locationData = await db.collection("locations").findOne({ locationName: location });
  }

  const tier = locationData.tier; // Get the tier from the database (locationData.tier)

  // Determine contract periods based on the tier
  let contractPeriods;
  switch (tier) {
    case "One-Tier":
      contractPeriods = ["1 Year", "2 Years", "3 Years", "4 Years", "5 Years"];
      break;
    case "Two-Tier":
      contractPeriods = ["1 Year", "2 Years", "3 Years", "4 Years", "5 Years", "6 Years", "7 Years", "8 Years", "9 Years", "10 Years"];
      break;
    default:
      throw new Error("Invalid tier found for the location");
  }

  return {
    location,
    tier,
    contractPeriods,
  };
}
const getquoteDetails = async (requestId, db) => {
  console.log(requestId);
  let addons = {};
  let results = {};
  let billingAddress = {};
  // Get Colocation Details

  let coloDocs = await db
    .collection("colocations")
    .aggregate([
      { $match: { _id: new ObjectId(requestId) } },
      {
        $lookup: {
          from: "locations",
          localField: "location",
          foreignField: "_id",
          as: "locationData",
        },
      },
      { $unwind: "$locationData" },
      {
        $lookup: {
          from: "costingmodels",
          localField: "costingModel",
          foreignField: "_id",
          as: "modelData",
        },
      },
      { $unwind: "$modelData" },
      {
        $project: {
          _id: 1,
          status: 1,
          reqId: 1,
          scodId: { $ifNull: ["$scodId", 0] },
          createdDate: 1,
          createdBy: 1,
          orderTrack: 1,
          contractPeriod: 1,
          ebsaccountNo: 1,
          location: "$locationData.locationName",
          model: "$modelData.name",
          rsOtc: 1,
          rsArc: 1,
          apOtc: 1,
          apArc: 1,
          Addonsotc: 1,
          Addonsarc: 1,
          selected: 1,
        },
      },
    ])
    .toArray();

  // Get Rackspace Details
  let rackspaceDocs = await db
    .collection("rackselections")
    .aggregate([
      {
        $match: {
          reqId: new mongoose.Types.ObjectId(requestId),
          isActive: true,
          selected: true,
        },
      },
      {
        $lookup: {
          from: "racks",
          localField: "rack",
          foreignField: "_id",
          as: "rackData",
        },
      },
      { $unwind: "$rackData" },
      {
        $lookup: {
          from: "costingmodels",
          localField: "costingModel",
          foreignField: "_id",
          as: "costingmodelData",
        },
      },
      { $unwind: "$costingmodelData" },
      {
        $project: {
          txnId: "$_id",
          priceId: 1,
          arc: 1,
          otc: 1,
          selected: 1,
          quantity: 1,
          power: { $toString: "$powerRating" },
          OPG_ATTRIBUTE11: { $toString: "$powerRating" },
          model: {
            $switch: {
              branches: [
                { case: { $eq: ["$model", "Half"] }, then: "Half Rack" },
                { case: { $eq: ["$model", "1U"] }, then: "U" },
              ],
              default: "Rack",
            },
          },
          OPG_ATTRIBUTE14: {
            $cond: {
              if: { $eq: ["$costingmodelData.serviceErp", 2] },
              then: "KW",
              else: "KVA",
            },
          },
          rackName: "$rackData.rackName",
          OPG_ATTRIBUTE48: {
            $switch: {
              branches: [
                {
                  case: {
                    $eq: ["$rackData.rackName", "600 * 1200 mm Standard Server Rack 42 U"],
                  },
                  then: "600 * 1200 Standard Server Rack 42",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "600 * 1200 mm Standard Server Rack 45 U"],
                  },
                  then: "600 * 1200 Standard Server Rack 45",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "600 * 1200 mm Standard Server Rack 48 U"],
                  },
                  then: "600 * 1200 Standard Server Rack 48",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "600 * 1200 mm Standard Server Rack 52 U"],
                  },
                  then: "600 * 1200 Standard Server Rack 52",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "800 * 1200 mm Standard Network Rack 42 U"],
                  },
                  then: "800 * 1200 Standard Network Rack 42",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "800 * 1200 mm Standard Network Rack 45 U"],
                  },
                  then: "800 * 1200 Standard Network Rack 45",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "800 * 1200 mm Standard Network Rack 48 U"],
                  },
                  then: "800 * 1200 Standard Network Rack 48",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "800 * 1200 mm Standard Network Rack 52 U"],
                  },
                  then: "800 * 1200 Standard Network Rack 52",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "800 * 1000 mm Network Rack 45 U"],
                  },
                  then: "800 * 1000 Standard Network Rack 45",
                },
                {
                  case: {
                    $eq: ["$rackData.rackName", "800 * 1000 mm Network Rack 42 U"],
                  },
                  then: "800 * 1000 Standard Network Rack 42",
                },
              ],
              default: "600 * 1200 Standard Server Rack 42",
            },
          },
          OPG_ATTRIBUTE49: "$costingmodelData.name",
          erpId: "$costingmodelData.serviceErp",
          powerName: { $concat: [{ $toString: "$powerRating" }] },
        },
      },
    ])
    .toArray();
  // Use the tier check function to get details
  const tierDetails = await getTierDetails(coloDocs[0].location, db);
  let tier = tierDetails.tier;

  console.log("tier", tier);
  // Get Additional Power Details
  let addpowerDocs = await db
    .collection("powerselections")
    .aggregate([
      {
        $match: {
          reqId: new mongoose.Types.ObjectId(requestId),
          isActive: true,
          selected: true,
        },
      },
      {
        $project: {
          txnId: "$_id",
          arc: 1,
          otc: 1,
          power: "$powerRating",
          quantity: 1,
          totalarc: { $multiply: ["$arc", "$quantity"] },
          model: 1,
          dcPlan: 1,
          OPG_ATTRIBUTE1: {
            $cond: {
              if: { $strcasecmp: ["dcPlan", "Rated"] },
              then: { $concat: ["Additional power subscription per ", { $toString: "$powerRating" }, " KVA"] },
              else: { $concat: ["Additional power subscription per ", { $toString: "$powerRating" }, " KW"] },
            },
          },
          erpId: {
            $cond: {
              if: { $eq: [tier, "One-Tier"] },
              then: 4,
              else: 11,
            },
          },
          OPG_ATTRIBUTE11: { $toString: "$powerRating" },
          OPG_ATTRIBUTE14: {
            $cond: {
              if: { $strcasecmp: ["dcPlan", "Rated"] },
              then: "KVA",
              else: "KW",
            },
          },
          totalotc: { $multiply: ["$otc", "$quantity"] },
          totalPower: {
            $concat: [{ $toString: { $multiply: ["$powerRating", "$quantity"] } }],
          },
        },
      },
    ])
    .toArray();

  // Get Addons Details
  addons = await db
    .collection("addonselections")
    .aggregate([
      {
        $match: {
          reqId: new mongoose.Types.ObjectId(requestId),
          selected: true,
          isActive: true,
        },
      },
      {
        $lookup: {
          from: "addons",
          localField: "priceId",
          foreignField: "_id",
          as: "AddsonData",
        },
      },
      { $unwind: "$AddsonData" },
      {
        $lookup: {
          from: "addonscategories",
          localField: "AddsonData.category",
          foreignField: "_id",
          as: "categoryData",
        },
      },
      { $unwind: "$categoryData" },
      {
        $lookup: {
          from: "addonstypes",
          localField: "AddsonData.type",
          foreignField: "_id",
          as: "typeData",
        },
      },
      { $unwind: "$typeData" },
      {
        $project: {
          _id: 1,
          arc: 1,
          otc: 1,
          addonsId: "$AddsonData._id",
          erpId: "$AddsonData.serviceErp",
          OPG_ATTRIBUTE1: "$typeData.attribute",
          quantity: 1,
          OPG_ATTRIBUTE48: "$AddonsData.partCode",
          totalArc: { $sum: "$addonTypes.totalArc" },
          totalOtc: { $sum: "$addonTypes.totalOtc" },
        },
      },
      { $sort: { sortData: 1, _id: 1 } },
    ])
    .toArray();

  // Shipping Address

  const dcAddress = await db
    .collection("locations")
    .aggregate([
      { $match: { locationName: coloDocs[0].location } },
      {
        $project: {
          _id: 0,
          locationName: 1,
          company: 1,
          address: 1,
          address1: 1,
          address2: 1,
          address3: 1,
          city: 1,
          state: 1,
          pincode: 1,
        },
      },
    ])
    .toArray();

  let shippingAddress = {
    location: dcAddress[0].locationName,
    company: dcAddress[0].company,
    address: dcAddress[0].address,
    address1: dcAddress[0].address1,
    address2: dcAddress[0].address2,
    address3: dcAddress[0].address3,
    city: dcAddress[0].city,
    state: dcAddress[0].state,
    pincode: dcAddress[0].pincode,
  };

  // Billing Address

  const billAddress = await db
    .collection("addresses")
    .aggregate([
      {
        $match: {
          reqId: new mongoose.Types.ObjectId(requestId),
          selected: true,
          siteuseCode: "BILL_TO",
        },
      },
      {
        $project: {
          _id: 1,
          siteCode: 1,
          siteuseId: 1,
          partyId: 1,
          partysiteNo: 1,
          address1: 1,
          address2: 1,
          address3: 1,
          city: 1,
          state: 1,
          postalCode: 1,
          gstNo: 1,
        },
      },
    ])
    .toArray();
  // console.log(billAddress);
  if (Array.isArray(billAddress) && billAddress.length) {
    billingAddress = {
      siteCode: billAddress[0].siteCode,
      siteuseId: billAddress[0].siteuseId,
      partyId: billAddress[0].partyId,
      partysiteNo: billAddress[0].partysiteNo,
      address1: billAddress[0].address1,
      address2: billAddress[0].address2,
      address3: billAddress[0].address3,
      city: billAddress[0].city,
      state: billAddress[0].state,
      pincode: billAddress[0].postalCode,
      gstNo: billAddress[0].gstNo,
    };
  }

  if (coloDocs[0].rsArc) {
    coloDocs[0].rsArc;
  } else {
    coloDocs[0].rsArc = 0;
  }
  if (coloDocs[0].rsOtc) {
    coloDocs[0].rsOtc;
  } else {
    coloDocs[0].rsOtc = 0;
  }
  if (coloDocs[0].apArc) {
    coloDocs[0].apArc;
  } else {
    coloDocs[0].apArc = 0;
  }
  if (coloDocs[0].apOtc) {
    coloDocs[0].apOtc;
  } else {
    coloDocs[0].apOtc = 0;
  }
  if (coloDocs[0].Addonsarc) {
    coloDocs[0].Addonsarc;
  } else {
    coloDocs[0].Addonsarc = 0;
  }
  if (coloDocs[0].Addonsotc) {
    coloDocs[0].Addonsotc;
  } else {
    coloDocs[0].Addonsotc = 0;
  }
  const newData = await axios.get(`${process.env.APP_PATH}/onesify/auth/api/v1/get-username/${coloDocs[0].createdBy}`);
  let contractYr = coloDocs[0].contractPeriod.charAt(0);
  let contractDy = parseInt(contractYr) * 365;
  // Reults
  results.refId = coloDocs[0].reqId;
  results.location = coloDocs[0].location;
  results.model = coloDocs[0].model;
  results.scodId = coloDocs[0].scodId;
  results.status = coloDocs[0].status;
  results.contractPeriod = coloDocs[0].contractPeriod;
  results.ebsaccountNo = coloDocs[0].ebsaccountNo;
  results.contractYear = parseInt(contractYr);
  results.contractDay = contractDy;
  results.orderTrack = coloDocs[0].orderTrack;
  (results.arc = coloDocs[0].rsArc + coloDocs[0].apArc + coloDocs[0].Addonsarc), (results.otc = coloDocs[0].rsOtc + coloDocs[0].apOtc + coloDocs[0].Addonsotc), (results.total = (coloDocs[0].rsArc + coloDocs[0].apArc + coloDocs[0].Addonsarc + coloDocs[0].rsOtc + coloDocs[0].apOtc + coloDocs[0].Addonsotc).toFixed(2));
  results.createdBy = coloDocs[0].createdBy;
  results.createdName = newData.data[0].Name;
  results.designation = newData.data[0].designation;
  results.orderDate = coloDocs[0].createdDate;
  results.email = newData.data[0].email;
  results.companyName = newData.data[0].companyName;
  results.address = newData.data[0].address + ", " + newData.data[0].city + ", " + newData.data[0].state + ", " + newData.data[0].pinCode;
  results = {
    ...results,
    shippingAddress: shippingAddress,
    billingAddress,
    noofRacks: rackspaceDocs.length,
    rackspaceDocs,
    addpowerDocs,
    addons,
  };
  // console.log(results);
  return results;
};
const erpOrders = async (refId, qDocs, db) => {
  let quoteData = [...qDocs.rackspaceDocs, ...qDocs.addpowerDocs, ...qDocs.addons];

  const value = quoteData.length * 3;
  const coll = networkDB.collection("reqids");
  const scodId = await coll.findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: value } });
  const shipData = await db.collection("colocations").findOne(
    { _id: new ObjectId(refId) },
    { existingData: 1, quoteType: 1, ebsaccountNo: 1, email: 1 } // Projection should specify fields to include (1) or exclude (0)
  );
  // pushing ship address to erp API to get ship to id for new connection
  let SHIP_TO_ID;
  let SHIP_SITE_CODE;

  if (shipData.quoteType === "New") {
    const shipSiteCode = qDocs.shippingAddress.city;
    const shipDataA = {
      ACCOUNT_NUMBER: shipData.ebsaccountNo,
      SITE_CODE: shipSiteCode,
      ADDRESS1: qDocs.shippingAddress.address1,
      ADDRESS2: qDocs.shippingAddress.address2,
      ADDRESS3: qDocs.shippingAddress.address3,
      CITY: qDocs.shippingAddress.city,
      STATE: qDocs.shippingAddress.state,
      POSTAL_CODE: qDocs.shippingAddress.pincode,
      SITE_USE_CODE: "SHIP_TO",
      ORG_ID: "424",
      GST_NO: qDocs.billingAddress.gstNo,
      COUNTRY_CODE: "IN",
    };

    SHIP_TO_ID = "12345";

    SHIP_SITE_CODE = "shipSiteCode"; //shipSiteCode;
  } else {
    SHIP_TO_ID = shipData.existingData.shipTo;
    SHIP_SITE_CODE = shipData.existingData.shipToLocation;
  }
  try {
    let items_field = [];
    let SCOD_ID = scodId.reqId;
    let requestId = qDocs.refId;
    let service_ref_line_id = null;
    let BILL_SITECODE = shipData.quoteType === "New" ? qDocs.billingAddress.siteCode : shipData.existingData.billToLocation;
    let BILL_ADDRESS1 = shipData.quoteType === "New" ? qDocs.billingAddress.address1 : shipData.existingData.BILL_ADDRESS1;
    let BILL_ADDRESS2 = shipData.quoteType === "New" ? qDocs.billingAddress.address2 : shipData.existingData.BILL_ADDRESS2;
    let BILL_ADDRESS3 = shipData.quoteType === "New" ? qDocs.billingAddress.address3 : shipData.existingData.BILL_ADDRESS3;
    let BILL_CITY = shipData.quoteType === "New" ? qDocs.billingAddress.city : shipData.existingData.BILL_CITY;
    let BILL_STATE = shipData.quoteType === "New" ? qDocs.billingAddress.state : shipData.existingData.BILL_STATE;
    let BILL_REGION = "WEST";
    let BILL_PIN = shipData.quoteType === "New" ? qDocs.billingAddress.pincode : shipData.existingData.BILL_POSTAL_CODE;
    let BILL_TO_ID = shipData.quoteType === "New" ? qDocs.billingAddress.siteuseId : shipData.existingData.billTo;
    let SHIP_ADDRESS1 = shipData.quoteType === "New" ? qDocs.shippingAddress.address1 : shipData.existingData.SHIP_ADDRESS1;
    let SHIP_ADDRESS2 = shipData.quoteType === "New" ? qDocs.shippingAddress.address2 : shipData.existingData.SHIP_ADDRESS2;
    let SHIP_ADDRESS3 = shipData.quoteType === "New" ? qDocs.shippingAddress.address3 : shipData.existingData.SHIP_ADDRESS3;
    let SHIP_CITY = shipData.quoteType === "New" ? qDocs.shippingAddress.city : shipData.existingData.SHIP_CITY;
    let SHIP_STATE = shipData.quoteType === "New" ? qDocs.shippingAddress.state : shipData.existingData.SHIP_STATE;
    let SHIP_REGION = "west";
    let SHIP_PIN = shipData.quoteType === "New" ? qDocs.shippingAddress.pincode : shipData.existingData.SHIP_POSTAL_CODE;

    let contractYear = qDocs.contractYear;
    let days = qDocs.contractDay.toString();
    // headers_field = {
    //   ID: requestId,
    //   OPPORTUNITY_ID: "300000622710974",
    //   QUOTE_ID: "OSPCOLO-" + requestId,
    //   ORDER_TYPE: "Change",
    //   ORDER_DATE: orderDate,
    //   BS_ID: "",
    //   CREATED_BY: "gomathi.sitaram",
    //   CREATED_DATE: orderDate,
    //   STATUS: "Y",
    //   ACCOUNT_NUMBER: ebsaccountNo,
    //   ACCOUNT_MANAGER: "GOMATHI.SITARAM",
    //   CURRENCY: "INR",
    //   PO_NO: requestId.toString(),
    //   PO_DATE: orderDate,
    //   NOTICE_PERIOD: qDocs.contractPeriod,
    //   CONTRACT_TYPE: "open",
    //   TRANSPOSE_FLAG: "N",
    //   CONTRACT_PERIOD: contractYear,
    //   REMARKS: "",
    //   LEADBU: "DSP",
    //   IS_TELECOM: "false",
    //   IS_DC: "true",
    //   SITECODE: SHIP_SITE_CODE,
    //   IS_CMS: "false",
    // };

    for (i = 0; i < quoteData.length; i++) {
      for (let j = 0; j < 1; j++) {
        //  console.log("heloo",quoteData[i].erpId)
        let erpDocs = await db
          .collection("erpitems")
          .aggregate([{ $match: { serviceErp: quoteData[i].erpId, linkScale: j + 1 } }, { $project: { _id: 0 } }])
          .toArray();
        //  console.log('erpDocs:', erpDocs);
        let INVENTORY_ITEM_ID;
        let ITEM;
        let ITEM_DESCRIPTION;
        let OPG_ATTRIBUTE43;

        if (erpDocs.length == 0) {
          INVENTORY_ITEM_ID = 123456;
          ITEM = "addons";
          ITEM_DESCRIPTION = "addons";
          OPG_ATTRIBUTE43 = "customer";
        } else {
          INVENTORY_ITEM_ID = erpDocs[0].inventoryItem;
          ITEM = erpDocs[0].itemCode;
          ITEM_DESCRIPTION = erpDocs[0].itemDesc;
          OPG_ATTRIBUTE43 = "Customer";
        }
        let activity = "";
        let OPG_ATTRIBUTE3 = quoteData[i].model;
        let OPG_ATTRIBUTE15 = "";

        // Quantity
        let OPG_ATTRIBUTE2 = quoteData[i].quantity;
        // Item Description
        let OPG_ATTRIBUTE48 = quoteData[i].OPG_ATTRIBUTE48;
        let OPG_ATTRIBUTE49 = quoteData[i].OPG_ATTRIBUTE49;
        // Power Capacity and UOM
        let OPG_ATTRIBUTE11 = quoteData[i].OPG_ATTRIBUTE11;
        let OPG_ATTRIBUTE14 = quoteData[i].OPG_ATTRIBUTE14;
        // Addons Attribute
        let OPG_ATTRIBUTE1 = quoteData[i].OPG_ATTRIBUTE1;

        if (j == 0) {
          link = "LINK";
          service_ref_line_id = null;
          INVENTORY_ITEM_ID = INVENTORY_ITEM_ID;
          ITEM = ITEM;
          ITEM_DESCRIPTION = ITEM_DESCRIPTION;
          QUANTITY = quoteData[i].quantity;
          if (quoteData[i].model === "U") {
            totalArcLIST_PRICE = quoteData[i].arc / quoteData[i].quantity;
            totalARC = quoteData[i].arc;
          } else {
            totalArcLIST_PRICE = quoteData[i].arc;
            totalARC = quoteData[i].arc;
          }
          if (quoteData[i].model === "U") {
            totalOtcLIST_PRICE = quoteData[i].arc / quoteData[i].quantity;
            totalOTC = quoteData[i].otc;
          } else {
            totalOtcLIST_PRICE = quoteData[i].otc;
            totalOTC = `${quoteData[i].otc * quoteData[i].quantity}`;
          }
          OPG_FORM_CONTEXT = erpDocs[0].opgContext;
          activity = "New-Link";
          paymentTerms = "Quarterly in Advance";
        }

        if (j === 0) {
          items_field.push({
            ITEM_TYPE: link,
            INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
            ITEM: ITEM,
            ITEM_DESCRIPTION: ITEM_DESCRIPTION,
            QUANTITY: QUANTITY,
            totalARC: totalARC,
            totalOTC: totalOTC,
            totalArcLIST_PRICE: totalArcLIST_PRICE,
            totalOtcLIST_PRICE: totalOtcLIST_PRICE,
            CONTRACT_PERIOD: contractYear,
            BILL_ADDRESS1: BILL_ADDRESS1,
            BILL_ADDRESS2: BILL_ADDRESS2,
            BILL_ADDRESS3: BILL_ADDRESS3,
            BILL_CITY: BILL_CITY,
            BILL_STATE: BILL_STATE,
            BILL_REGION: BILL_REGION,
            BILL_PIN: BILL_PIN,

            SHIP_ADDRESS1: SHIP_ADDRESS1,
            SHIP_ADDRESS2: SHIP_ADDRESS2,
            SHIP_ADDRESS3: SHIP_ADDRESS3,
            SHIP_CITY: SHIP_CITY,
            SHIP_STATE: SHIP_STATE,
            SHIP_REGION: SHIP_REGION,
            SHIP_PIN: SHIP_PIN,

            OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
            ACTIVITY: "New-Link",
            // LINK_ID: parseInt(linkId),
            OPG_CONTEXT: OPG_FORM_CONTEXT,

            OPG_ATTRIBUTE40: activity,
            OPG_ATTRIBUTE1: OPG_ATTRIBUTE1,
            OPG_ATTRIBUTE2: OPG_ATTRIBUTE2,

            OPG_ATTRIBUTE36: paymentTerms,
            OPG_ATTRIBUTE46: "",
            OPG_ATTRIBUTE47: qDocs.contractPeriod,
            OPG_ATTRIBUTE35: days + " Days",
            OPG_ATTRIBUTE15: OPG_ATTRIBUTE15,
            OPG_ATTRIBUTE3: OPG_ATTRIBUTE3,
            OPG_ATTRIBUTE43: OPG_ATTRIBUTE43,
            OPG_ATTRIBUTE48: OPG_ATTRIBUTE48,
            OPG_ATTRIBUTE49: OPG_ATTRIBUTE49,
            OPG_ATTRIBUTE11: OPG_ATTRIBUTE11,
            OPG_ATTRIBUTE14: OPG_ATTRIBUTE14,
          });
        } else {
          items_field.push({
            SCOD_ID: SCOD_ID++,
            SCQH_ID: requestId,
            SCLA_LINE_ID: parseFloat((i + 1).toString() + "." + (j + 1).toString()),
            ITEM_TYPE: link,
            SCLA_LINE_NO: i + 1,
            SCLA_LINE_DEC: j + 1,
            BATCH_ID: requestId,
            INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
            ITEM: ITEM,
            ITEM_DESCRIPTION: ITEM_DESCRIPTION,
            QUANTITY: QUANTITY,
            LIST_PRICE: LIST_PRICE,
            DISCOUNT: DISCOUNT,
            NET_PRICE: NET_PRICE,
            NET_AMOUNT: NET_AMOUNT,
            totalARC: totalARC,
            totalOTC: totalOTC,
            totalArcLIST_PRICE: totalArcLIST_PRICE,
            totalOtcLIST_PRICE: totalOtcLIST_PRICE,
            SERVICE_REF_LINE_ID: service_ref_line_id,
            CONTRACT_PERIOD: contractYear,
            SHIP_SITE_CODE: SHIP_SITE_CODE,
            BILL_SITECODE: BILL_SITECODE,
            BILL_ADDRESS1: BILL_ADDRESS1,
            BILL_ADDRESS2: BILL_ADDRESS2,
            BILL_ADDRESS3: BILL_ADDRESS3,
            BILL_CITY: BILL_CITY,
            BILL_STATE: BILL_STATE,
            BILL_REGION: BILL_REGION,
            BILL_PIN: BILL_PIN,
            SHIP_ADDRESS1: SHIP_ADDRESS1,
            SHIP_ADDRESS2: SHIP_ADDRESS2,
            SHIP_ADDRESS3: SHIP_ADDRESS3,
            SHIP_CITY: SHIP_CITY,
            SHIP_STATE: SHIP_STATE,
            SHIP_REGION: SHIP_REGION,
            SHIP_PIN: SHIP_PIN,
            OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
            ACTIVITY: "New-Link",
            OPG_CONTEXT: OPG_FORM_CONTEXT,
            OPG_ATTRIBUTE47: qDocs.contractPeriod,
            OPG_ATTRIBUTE36: paymentTerms,
            OPG_ATTRIBUTE35: days + " Days",
          });
        }
      }
    }

    return { ITEMS: items_field };
  } catch (e) {
    console.log(e);
  }
};

const calculateDIAPricingForOpportunity = async (quote, options = {}) => {
  try {
    const { parentRole = "Customer", oscProductDetailsCollection, networkDB: db } = options;
    const { locationDetails = [], hasRateCard, quoteType = "New" } = quote;
    const childRevenueItems = [];
    const productTypeMap = {
      ills: "ExpressConnect",
    };
    const productNames = productTypeMap.ills;

    let isCxm = parentRole === "CXM + Customer";
    let isNew = quoteType === "New";

    for await (const [i, data] of locationDetails.entries()) {

      try {
        const { provisionType, contractPeriod = 1, reqBandwidth, connectionType, classofService } = data;
        const hasOtc = provisionType !== "Downgrade" && provisionType !== "Upgrade";
        const selectedConnectionType = connectionType === "Other ISP" ? "Fiber" : connectionType;

        console.log(`DIA pricing location[${i}]`, {
          provisionType,
          contractPeriod,
          reqBandwidth,
          connectionType,
          selectedConnectionType,
          classofService,
          hasRateCard,
          quoteType,
          isNew,
          isCxm,
          existingTotalArc: data?.existingPlanDetails?.totalArc,
        });

        console.log("RAW DATA CLASS", data.classofService);

        console.log("RAW DATA", data);

        let plan = {};
        let discount = { arc: 0, otc: 0 };
        let connectionTypePrice = { arc: 0, otc: 0 };
        let additionalPrice = {};

        // Fetch pricing data based on hasRateCard flag
        if (hasRateCard) {
          // Rate Card pricing logic
          const discountData = await db
            .collection("baseyearprice")
            .find({ Part_code: /EXPRESSCONNECT/ })
            .toArray();

          discount = discountData.reduce((acc, value) => {
            const partCode = value.Part_code || value.Part_Code;
            if (partCode?.includes("RC")) acc.arc = value[`Year${contractPeriod}`] || acc.arc;
            if (partCode?.includes("OT")) acc.otc = value[`Year${contractPeriod}`] || acc.otc;
            return acc;
          }, { arc: 0, otc: 0 });

          const query = {
            Model_Name: "SiteConnect",
            bandwidth: reqBandwidth,
            Price_Sheet: quote.rateCode ? quote.rateCode : "BASE",
            ...(classofService ? { Condition3: `serviceVariant=${classofService}` } : {}),
          };
          const dbCollection = db.collection("ratecardprices");
          const baseprice = await dbCollection.find(query).toArray();

          if (baseprice.length === 0) {
            console.warn(`No rate card pricing found for bandwidth: ${reqBandwidth}`);
            continue;
          }

          // Handle tower/mast pricing if wireless connection
          if (connectionType === "Wireless" && parseInt(data.mastHeight) !== 0 && !data.cxmConformation) {
            const tower = await dbCollection
              .find({
                Model_Name: "Tower",
                bandwidth: parseInt(data.mastHeight),
                Price_Sheet: quote.rateCode ? quote.rateCode : "BASE",
              })
              .toArray();

            additionalPrice = {
              mastARC: 0,
              mastOTC: isCxm || hasOtc ? (tower[0]?.Price || tower[0]?.otc || 0) : 0,
              actualMastOTC: isCxm || hasOtc ? (tower[0]?.Price || tower[0]?.otc || 0) : 0,
              unit: tower[0]?.unit || "Meter",
            };
          } else if (data.cxmConformation) {
            additionalPrice = data.basePrices || {};
          }

          for await (const value of baseprice) {
            const partCode = value.Part_code || value.Part_Code;
            if (partCode === "EXPRESSCONNECT-RC") {
              plan.arc = value.Price;
            } else if (partCode === "EXPRESSCONNECT-OT") {
              plan.otc = hasOtc ? value.Price : 0;
            }

            if (
              (value.Condition1 === "ncs_accessType_lm=SifyFiber" && selectedConnectionType === "Fiber") ||
              (value.Condition1 === "ncs_accessType_lm=SifyRF" && selectedConnectionType === "Wireless")
            ) {
              if (value.Price_Type === "ARC" || value.Price_Type === "AccessARC") {
                connectionTypePrice.arc = value.Price;
              } else if (value.Price_Type === "OTC" || value.Price_Type === "AccessOTC") {
                connectionTypePrice.otc = hasOtc ? value.Price : 0;
              }
            }

            if (value.Condition3 && typeof value.Condition3 === "string") {
              if (value.Condition3.includes("typeOfQoS_SiteConnect=Bronze")) {
                plan.planType = "Bronze";
              } else if (value.Condition3.includes("typeOfQoS_SiteConnect=Gold")) {
                plan.planType = "Gold";
              } else if (value.Condition3.includes("typeOfQoS_SiteConnect=Diamond")) {
                plan.planType = "Diamond";
              }
            }
          }

          const calculateValue = (markupPrice, planType, property) => {
            if (property === "otc" && !isCxm && !hasOtc) return 0;
            const isFiberConnection = selectedConnectionType === "Fiber";
            const baseValue = (planType[property] || 0) - ((planType[property] || 0) * discount[property]) / 100 + connectionTypePrice[property];

            if (isFiberConnection) {
              if (!markupPrice) {
                return Math.round(baseValue);
              }
              return Math.round((planType[property] || 0) - ((planType[property] || 0) * discount[property]) / 100 + markupPrice);
            }
            return Math.round(baseValue);
          };

          let opex = data.opex || 0;
          let capex = data.capex || 0;
          if (connectionType === "Other ISP") {
            opex = data.otherIspOtc || 0;
            capex = data.otherIspArc || 0;
          }

          let arc = calculateValue(opex, plan, "arc");
          let otc = calculateValue(capex, plan, "otc");
          const mastARC = additionalPrice?.mastARC || 0;
          const mastOTC = additionalPrice?.mastOTC || 0;
          plan.totalARC = arc + mastARC;
          plan.totalOTC = otc + mastOTC;
        } else {
          // CP pricing (common pricing) logic
          const query = {
            product: "DIA",
            type: /bw/,
            bandwidth: reqBandwidth,
            connectionType: selectedConnectionType,
            ...(classofService ? { plan: classofService } : {}),
          };

          const dbCollection = db.collection("cpprices");
          const baseprice = await dbCollection.find(query).toArray();

          console.log(`DIA CP pricing query location[${i}]`, { query, basepriceLength: baseprice.length, baseprice });

          if (baseprice.length === 0) {
            console.warn(`No CP pricing found for bandwidth: ${reqBandwidth}, connectionType: ${selectedConnectionType}`);
            continue;
          }

          if (connectionType === "Wireless" && parseInt(data.mastHeight) !== 0 && !data.cxmConformation) {
            const tower = await dbCollection
              .find({
                type: "tower",
                bandwidth: parseInt(data.mastHeight),
              })
              .toArray();

            additionalPrice = {
              mastARC: 0,
              mastOTC: isCxm || hasOtc ? (tower[0]?.Price || tower[0]?.otc || 0) : 0,
              actualMastOTC: isCxm || hasOtc ? (tower[0]?.Price || tower[0]?.otc || 0) : 0,
              unit: tower[0]?.unit || "Meter",
            };
          } else if (data.cxmConformation) {
            additionalPrice = data.basePrices || {};
          }

          for await (const value of baseprice) {
            connectionTypePrice.arc = value.lastMileArc || 0;
            connectionTypePrice.otc = 0;
            plan.planType = value.plan || classofService;
            plan.arc = value.arc || 0;
            plan.otc = hasOtc ? value.otc || 0 : 0;
            plan.msp = value.msp || 0;
          }

          const calculateValue = (markupPrice, planType, property) => {
            if (property === "otc" && !isCxm && !hasOtc) return 0;
            const isFiberConnection = selectedConnectionType === "Fiber";
            const baseValue = (planType[property] || 0) + connectionTypePrice[property];

            if (!isFiberConnection) {
              return Math.round(baseValue);
            }

            if (property === "arc") {
              const calculatedPrice = Math.round((planType[property] || 0) + markupPrice);
              return calculatedPrice < (planType.msp || 0) ? (planType.msp || 0) : Math.round((planType.msp || 0) + markupPrice);
            }

            return Math.round((planType[property] || 0) + markupPrice);
          };

          let opex = data.opex || 0;
          let capex = data.capex || 0;
          if (connectionType === "Other ISP") {
            opex = data.otherIspOtc || 0;
            capex = data.otherIspArc || 0;
          }

          let arc = calculateValue(opex, plan, "arc");
          let otc = calculateValue(capex, plan, "otc");
          const mastARC = additionalPrice?.mastARC || 0;
          const mastOTC = additionalPrice?.mastOTC || 0;
          plan.totalARC = arc + mastARC;
          plan.totalOTC = otc + mastOTC;

          console.log(`DIA plan totals location[${i}]`, {
            plan,
            discount,
            connectionTypePrice,
            additionalPrice,
            opex,
            capex,
            arc,
            otc,
            mastARC,
            mastOTC,
          });
        }

        // Calculate effective pricing for new vs existing quotes
        const existedTotalARC = isNew ? 0 : parseInt(data?.existingPlanDetails?.totalArc) || 0;
        const totalARC = plan.totalARC || 0;
        const totalOTC = plan.totalOTC || 0;
        const difference = Math.max(totalARC - existedTotalARC, 0);
        const effectiveArc = isNew ? totalARC : difference;
        const unitPrice = effectiveArc + totalOTC;
        const tcv = totalOTC + effectiveArc * (contractPeriod || 1);

        console.log(`DIA effective pricing location[${i}]`, {
          existedTotalARC,
          totalARC,
          totalOTC,
          difference,
          effectiveArc,
          unitPrice,
          tcv,
          quoteType,
          provisionType,
        });

        // Get product group ID from OSC collection
        const ProdGroupDoc = await oscProductDetailsCollection.findOne({
          product: productNames,
          // subProduct: plan.planType,
        });

        if (!ProdGroupDoc) {
          console.warn(`No product group found for ${productNames}, subProduct: ${plan.planType}`);
          continue;
        }

        const ProdGroupId = ProdGroupDoc.productNo;

        // Handle value-added services if present
        const revenueItemMap = new Map();
        revenueItemMap.set(ProdGroupId, {
          ProdGroupId,
          UnitPrice: unitPrice,
          TCV_c: tcv,
          Quantity: 1
        });

        // Process value-added services
        if (data.valueAddedService?.length > 0) {
          let ipTotalArc = 0;
          let ipTotalOtc = 0;
          let bundledArc = 0;
          let bundledOtc = 0;

          for (const vasItem of data.valueAddedService) {
            if (vasItem.serviceType === "ip") {
              ipTotalArc += vasItem.arc || 0;
              ipTotalOtc += vasItem.otc || 0;
            } else if (vasItem.serviceType === "bundled" || vasItem.serviceType === "managed") {
              bundledArc += vasItem.arc || 0;
              bundledOtc += vasItem.otc || 0;
            }
          }

          // Add IP service pricing to main item
          if (ipTotalArc > 0 || ipTotalOtc > 0) {
            const existing = revenueItemMap.get(ProdGroupId);
            existing.UnitPrice += ipTotalArc + ipTotalOtc;
            existing.TCV_c += ipTotalOtc + ipTotalArc * (contractPeriod || 1);
          }

          // Add bundled services if present
          if (bundledArc > 0 || bundledOtc > 0) {
            const vasGroupDoc = await oscProductDetailsCollection.findOne({
              product: "MCPE",
            });

            if (vasGroupDoc) {
              const vasProdGroupId = vasGroupDoc.productNo;
              const vasUnitPrice = bundledArc + bundledOtc;
              const vasTcv = bundledOtc + bundledArc * contractPeriod;

              revenueItemMap.set(vasProdGroupId, {
                ProdGroupId: vasProdGroupId,
                UnitPrice: vasUnitPrice,
                TCV_c: vasTcv,
                Quantity: 1,
                
              });
            }
          }

          // Add DDoS or other services
          for (const vasItem of data.valueAddedService) {
            if (vasItem.serviceType === "ddos") {
              const ddosDoc = await oscProductDetailsCollection.findOne({
                product: "DDoS",
              });

              if (ddosDoc) {
                const ddosProdGroupId = ddosDoc.productNo;
                const ddosArc = vasItem.arc || 0;
                const ddosOtc = vasItem.otc || 0;
                const ddosUnitPrice = ddosArc + ddosOtc;
                const ddosTcv = ddosOtc + ddosArc * contractPeriod;

                if (revenueItemMap.has(ddosProdGroupId)) {
                  const existing = revenueItemMap.get(ddosProdGroupId);
                  existing.UnitPrice += ddosUnitPrice;
                  existing.TCV_c += ddosTcv;
                } else {
                  revenueItemMap.set(ddosProdGroupId, {
                    ProdGroupId: ddosProdGroupId,
                    UnitPrice: ddosUnitPrice,
                    TCV_c: ddosTcv,
                    Quantity: 1,
                  });
                }
              }
            }
          }
        }

        // Add revenue items from this location to the overall items
        for (const item of revenueItemMap.values()) {
          childRevenueItems.push(item);
        }
      } catch (locationError) {
        console.error(`Error processing DIA pricing for location ${i}:`, locationError.message);
        continue;
      }
    }

    return childRevenueItems;
  } catch (error) {
    console.error("Error in calculateDIAPricingForOpportunity:", error);
    throw error;
  }
};

const calculateMPLSPricingForOpportunity = async (quote, options = {}) => {
  try {
    const { parentRole = "Customer", oscProductDetailsCollection, networkDB: db } = options;
    const { locationDetails = [], hasRateCard, quoteType = "New" } = quote;
    const childRevenueItems = [];
    const productTypeMap = {
      mpls: "SiteConnect",
    };
    const productNames = productTypeMap.mpls;

    let isCxm = parentRole === "CXM + Customer";
    let isNew = quoteType === "New";

    for await (const [i, data] of locationDetails.entries()) {

      try {
        const { provisionType } = data;
        const hasOtc = provisionType !== "Downgrade" && provisionType !== "Upgrade";
        const { contractPeriod = 1, reqBandwidth, connectionType } = data;

        let plan = {};
        let discount = { arc: 0, otc: 0 };
        let connectionTypePrice = { arc: 0, otc: 0 };
        let additionalPrice = {};

        // Fetch pricing data based on hasRateCard flag
        if (hasRateCard) {
          // Rate Card pricing logic for MPLS
          const discountData = await db
            .collection("baseyearprice")
            .find({ Part_code: /MPLS/ })
            .toArray();

          for await (const value of discountData) {
            if (value.Part_code && value.Part_code.includes("RC")) {
              discount.arc = value[`Year${contractPeriod || 1}`] || 0;
            } else if (value.Part_code && value.Part_code.includes("OT")) {
              discount.otc = value[`Year${contractPeriod || 1}`] || 0;
            }
          }

          const query = {
            Model_Name: "SiteConnect",
            bandwidth: reqBandwidth,
            Price_Sheet: quote.rateCode ? quote.rateCode : "BASE",
          };
          const dbCollection = db.collection("ratecardprices");
          const baseprice = await dbCollection.find(query).toArray();

          if (baseprice.length === 0) {
            console.warn(`No rate card pricing found for bandwidth: ${reqBandwidth}`);
            continue;
          }

          // Handle tower/mast pricing if wireless connection
          if (data.connectionType === "Wireless" && parseInt(data.mastHeight) !== 0 && !data.cxmConformation) {
            const tower = await dbCollection
              .find({
                Model_Name: "Tower",
                bandwidth: parseInt(data.mastHeight),
                Price_Sheet: quote.rateCode ? quote.rateCode : "BASE",
              })
              .toArray();

            additionalPrice = {
              mastARC: 0,
              mastOTC: isCxm || hasOtc ? (tower[0]?.Price || tower[0]?.otc || 0) : 0,
              actualMastOTC: isCxm || hasOtc ? (tower[0]?.Price || tower[0]?.otc || 0) : 0,
              unit: tower[0]?.unit || "Meter",
            };
          } else if (data.cxmConformation) {
            additionalPrice = data.basePrices || {};
          }

          // Extract pricing based on Condition3 (QoS type: Bronze/Gold/Diamond)
          for await (const value of baseprice) {
            if (value.Condition3 && value.Condition3.includes("typeOfQoS_SiteConnect=Bronze")) {
              if (value.Price_Type === "PortARC") {
                plan.planType = "Bronze";
                plan.arc = value.Price;
              } else if (value.Price_Type === "PortOTC") {
                plan.otc = hasOtc ? value.Price : 0;
              }
            } else if (value.Condition3 && value.Condition3.includes("typeOfQoS_SiteConnect=Gold")) {
              if (value.Price_Type === "PortARC") {
                plan.planType = "Gold";
                plan.arc = value.Price;
              } else if (value.Price_Type === "PortOTC") {
                plan.otc = hasOtc ? value.Price : 0;
              }
            } else if (value.Condition3 && value.Condition3.includes("typeOfQoS_SiteConnect=Diamond")) {
              if (value.Price_Type === "PortARC") {
                plan.planType = "Diamond";
                plan.arc = value.Price;
              } else if (value.Price_Type === "PortOTC") {
                plan.otc = hasOtc ? value.Price : 0;
              }
            }

            // Extract connection type pricing (access pricing)
            if (
              (value.Condition1 === "ncs_accessType_lm=SifyFiber" && (data.connectionType === "Fiber" || data.connectionType === "Other ISP")) ||
              (value.Condition1 === "ncs_accessType_lm=SifyRF" && data.connectionType === "Wireless")
            ) {
              if (value.Price_Type === "ARC" || value.Price_Type === "AccessARC") {
                connectionTypePrice.arc = value.Price;
              } else if (value.Price_Type === "OTC" || value.Price_Type === "AccessOTC") {
                connectionTypePrice.otc = hasOtc ? value.Price : 0;
              }
            }
          }

          const calculateValue = (markupPrice, planType, property) => {
            if (property === "otc" && !isCxm && !hasOtc) return 0;
            const isFiberConnection = data.connectionType === "Fiber" || data.connectionType === "Other ISP";
            const baseValue = (planType[property] || 0) - ((planType[property] || 0) * discount[property]) / 100 + connectionTypePrice[property];

            if (isFiberConnection) {
              if (!markupPrice) {
                return Math.round(baseValue);
              } else {
                return Math.round((planType[property] || 0) - ((planType[property] || 0) * discount[property]) / 100 + markupPrice);
              }
            } else {
              return Math.round(baseValue);
            }
          };

          let opex = data.opex || 0;
          let capex = data.capex || 0;

          if (data.connectionType === "Other ISP") {
            opex = data.otherIspOtc || 0;
            capex = data.otherIspArc || 0;
          }

          let arc = calculateValue(opex, plan, "arc");
          let otc = calculateValue(capex, plan, "otc");

          const mastARC = additionalPrice?.mastARC || 0;
          const mastOTC = additionalPrice?.mastOTC || 0;

          plan.totalARC = arc + mastARC;
          plan.totalOTC = otc + mastOTC;
        } else {
          // CP pricing (common pricing) logic for MPLS
          const selectedConnectionType = connectionType === "Other ISP" ? "Fiber" : connectionType;
          const query = {
            product: "MPLS",
            type: /bw/,
            bandwidth: reqBandwidth,
            connectionType: selectedConnectionType,
          };

          const dbCollection = db.collection("cpprices");
          const baseprice = await dbCollection.find(query).toArray();

          if (baseprice.length === 0) {
            console.warn(`No CP pricing found for bandwidth: ${reqBandwidth}, connectionType: ${selectedConnectionType}`);
            continue;
          }

          // Handle tower/mast pricing if wireless connection
          if (data.connectionType === "Wireless" && parseInt(data.mastHeight) !== 0 && !data.cxmConformation) {
            const tower = await dbCollection
              .find({
                type: "tower",
                bandwidth: parseInt(data.mastHeight),
              })
              .toArray();

            additionalPrice = {
              mastARC: 0,
              mastOTC: isCxm || hasOtc ? (tower[0]?.Price || tower[0]?.otc || 0) : 0,
              actualMastOTC: isCxm || hasOtc ? (tower[0]?.Price || tower[0]?.otc || 0) : 0,
              unit: tower[0]?.unit || "Meter",
            };
          } else if (data.cxmConformation) {
            additionalPrice = data.basePrices || {};
          }

          // Extract pricing from baseprice (plan types: Bronze/Gold/Diamond)
          for await (const value of baseprice) {
            connectionTypePrice.otc = hasOtc ? (value.otc || 0) : 0;
            connectionTypePrice.arc = value.lastMileArc || 0;
            if (value.plan === "Bronze") {
              plan.planType = "Bronze";
              plan.otc = hasOtc ? value.otc : 0;
              plan.arc = value.arc;
              plan.msp = value.msp;
            } else if (value.plan === "Gold") {
              plan.planType = "Gold";
              plan.otc = hasOtc ? value.otc : 0;
              plan.arc = value.arc;
              plan.msp = value.msp;
            } else if (value.plan === "Diamond") {
              plan.planType = "Diamond";
              plan.otc = hasOtc ? value.otc : 0;
              plan.arc = value.arc;
              plan.msp = value.msp;
            }
          }

          const calculateValue = (markupPrice, planType, property) => {
            if (property === "otc" && !isCxm && !hasOtc) return 0;

            const isFiberConnection = data.connectionType === "Fiber" || data.connectionType === "Other ISP";
            const baseValue = (planType[property] || 0) + connectionTypePrice[property];

            if (!isFiberConnection) {
              return Math.round(baseValue);
            }

            if (property === "arc") {
              const calculatedPrice = Math.round((planType[property] || 0) + markupPrice);
              return calculatedPrice < (planType.msp || 0) ? (planType.msp || 0) : Math.round((planType.msp || 0) + markupPrice);
            }

            return Math.round((planType[property] || 0) + markupPrice);
          };

          let opex = data.opex || 0;
          let capex = data.capex || 0;

          if (data.connectionType === "Other ISP") {
            opex = data.otherIspOtc || 0;
            capex = data.otherIspArc || 0;
          }

          let arc = calculateValue(opex, plan, "arc");
          let otc = calculateValue(capex, plan, "otc");

          const mastARC = additionalPrice?.mastARC || 0;
          const mastOTC = additionalPrice?.mastOTC || 0;

          plan.totalARC = arc + mastARC;
          plan.totalOTC = otc + mastOTC;
        }

        // Calculate effective pricing for new vs existing quotes
        const existedTotalARC = isNew ? 0 : parseInt(data?.existingPlanDetails?.totalArc) || 0;
        const totalARC = plan.totalARC || 0;
        const totalOTC = plan.totalOTC || 0;
        const difference = Math.max(totalARC - existedTotalARC, 0);
        const effectiveArc = isNew ? totalARC : difference;
        const unitPrice = effectiveArc + totalOTC;
        const tcv = totalOTC + effectiveArc * (contractPeriod || 1);

        // Get product group ID from OSC collection
        const ProdGroupDoc = await oscProductDetailsCollection.findOne({
          product: productNames,
          // subProduct: plan.planType,
        });

        if (!ProdGroupDoc) {
          console.warn(`No product group found for ${productNames}, subProduct: ${plan.planType}`);
          continue;
        }

        const ProdGroupId = ProdGroupDoc.productNo;

        // Handle value-added services if present
        const revenueItemMap = new Map();
        revenueItemMap.set(ProdGroupId, {
          ProdGroupId,
          UnitPrice: unitPrice,
          TCV_c: tcv,
          Quantity: 1,
        });

        // Process value-added services for MPLS (IP services, bundled services, etc.)
        if (data.valueAddedService?.length > 0) {
          let ipTotalArc = 0;
          let ipTotalOtc = 0;
          let bundledArc = 0;
          let bundledOtc = 0;

          for (const vasItem of data.valueAddedService) {
            if (vasItem.serviceType === "ip") {
              ipTotalArc += vasItem.arc || 0;
              ipTotalOtc += vasItem.otc || 0;
            } else if (vasItem.serviceType === "bundled" || vasItem.serviceType === "managed") {
              bundledArc += vasItem.arc || 0;
              bundledOtc += vasItem.otc || 0;
            }
          }

          // Add IP service pricing to main item
          if (ipTotalArc > 0 || ipTotalOtc > 0) {
            const existing = revenueItemMap.get(ProdGroupId);
            existing.UnitPrice += ipTotalArc + ipTotalOtc;
            existing.TCV_c += ipTotalOtc + ipTotalArc * (contractPeriod || 1);
          }

          // Add bundled services if present
          if (bundledArc > 0 || bundledOtc > 0) {
            const vasGroupDoc = await oscProductDetailsCollection.findOne({
              product: "MCPE",
            });

            if (vasGroupDoc) {
              const vasProdGroupId = vasGroupDoc.productNo;
              const vasUnitPrice = bundledArc + bundledOtc;
              const vasTcv = bundledOtc + bundledArc * contractPeriod;

              revenueItemMap.set(vasProdGroupId, {
                ProdGroupId: vasProdGroupId,
                UnitPrice: vasUnitPrice,
                TCV_c: vasTcv,
                Quantity: 1,
                
              });
            }
          }

          // Add DDoS or other services
          for (const vasItem of data.valueAddedService) {
            if (vasItem.serviceType === "ddos") {
              const ddosDoc = await oscProductDetailsCollection.findOne({
                product: "DDoS",
              });

              if (ddosDoc) {
                const ddosProdGroupId = ddosDoc.productNo;
                const ddosArc = vasItem.arc || 0;
                const ddosOtc = vasItem.otc || 0;
                const ddosUnitPrice = ddosArc + ddosOtc;
                const ddosTcv = ddosOtc + ddosArc * contractPeriod;

                if (revenueItemMap.has(ddosProdGroupId)) {
                  const existing = revenueItemMap.get(ddosProdGroupId);
                  existing.UnitPrice += ddosUnitPrice;
                  existing.TCV_c += ddosTcv;
                } else {
                  revenueItemMap.set(ddosProdGroupId, {
                    ProdGroupId: ddosProdGroupId,
                    UnitPrice: ddosUnitPrice,
                    TCV_c: ddosTcv,
                    Quantity: 1,
                   
                  });
                }
              }
            }
          }
        }

        // Add revenue items from this location to the overall items
        for (const item of revenueItemMap.values()) {
          childRevenueItems.push(item);
        }
      } catch (locationError) {
        console.error(`Error processing MPLS pricing for location ${i}:`, locationError.message);
        continue;
      }
    }

    return childRevenueItems;
  } catch (error) {
    console.error("Error in calculateMPLSPricingForOpportunity:", error);
    throw error;
  }
};

exports.createOpportunity = async (req, res, next) => {
  try {
    const { reqId, product, ebsAccountNo, userType } = req.body;
    console.log(" req.body", req.body)
    let collectionName, db;

    switch (product) {
      case "ccds":
        collectionName = "quoteccds";
        db = networkDB;
        break;
      case "cloud":
        collectionName = "quotes";
        db = cloudDB;
        break;
      case "ills":
        collectionName = "quoteills";
        db = networkDB;
        break;
      case "mpls":
        collectionName = "quotempls";
        db = networkDB;
        break;
      case "gccs":
        collectionName = "quotegccs";
        db = networkDB;
        break;
      case "p2ps":
        collectionName = "quotep2ps";
        db = networkDB;
        break;
      case "cis":
        collectionName = "quotes";
        db = cloudDB;
        break;
      case "colo":
        collectionName = "colocations";
        db = colocationDB;
        break;
      default:
        return res.status(400).send({
          status: "Error",
          message: "Invalid product type provided",
        });
    }

    const collection = db?.collection(collectionName);
    const opportunityTrue = await collection.findOne({
      $or: [{ reqid: reqId }, { reqId: reqId }],
    });

    if (!opportunityTrue) {
      return res.status(404).send({
        status: "Error",
        message: `No record found for reqId: ${reqId} in collection ${collectionName}`,
      });
    }
    console.log("reqid", opportunityTrue);

    const username = process.env.OPP_USERNAME;
    const password = process.env.OPP_PASSWORD;
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    const config1 = {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
      },
      timeout: REQUEST_TIMEOUT_MS,
    };
    console.log("Request Headers:", config1.headers);

    let opportunityId = opportunityTrue.opportunityId;
    console.log("opportunity Id", opportunityId);
    console.log("opportunityTrue.quoteType", opportunityTrue?.quoteType);
    if (!opportunityId) {
      console.log(`Opportunity ID not found for reqId: ${reqId}. Generating new opportunity.`);
      const currentDate = moment().format("DDMMYY");

      const coll = networkDB.collection("reqids");
      const reqIds = await coll.findOneAndUpdate({ id: "opp_id" }, { $inc: { reqId: 1 } });
      let nameId = reqIds.reqId;

      // salesMethodId , salesStagesId
      const opportunityData = await networkDB.collection("opportunitydatas").findOne({
        salesStages: "01 - Qualified Lead",
        salesMethodName: userType === "prospect" ? "Online Sales Process" : "Online Sales Process Expansion",
      });

      console.log("Opportunity Payload:", opportunityData);

      if (!opportunityData) {
        return res.status(500).send({
          status: "Error",
          message: "Sales Method and Stage data not found",
        });
      }

      let targetPartyId/*  = "300000001718016"; */
      let oscpartyNo /* = "71725"; */
      let companyDetails

      try {

        if (userType === "prospect") {
          companyDetails = await loginDB.collection("companies").findOne({
            partyId: ebsAccountNo,
          });
        } else {
          companyDetails = await loginDB.collection("companies").findOne({
            ebsaccountNo: ebsAccountNo,
          });
        }


        console.log("companyDetails", companyDetails);

        if (companyDetails?.oscpartyNo) {
          oscpartyNo = companyDetails.oscpartyNo;
          console.log(`oscpartyNo: ${oscpartyNo}`);
        } else {
          console.log("Company details not found or oscpartyNo missing. Using default oscpartyNo.");
        }

        const oracleApiUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/accounts/${oscpartyNo}/child/AccountTeam?onlyData=true&fields=ResourceId,ResourceEmailAddress,ResourceName,ResourceRoleName,OwnerFlag`;

        const auth = {
          username: /* "onesify@sifycorp.com" */ username,
          password: /* "Onesify@123" */password,
        };

        console.log("Before Oracle API", { url: oracleApiUrl, payload: null });
        let oracleApiResponse;
        try {
          oracleApiResponse = await axios.get(oracleApiUrl, { auth, timeout: REQUEST_TIMEOUT_MS });
          console.log("Oracle API Success", { status: oracleApiResponse.status, data: oracleApiResponse.data });
        } catch (error) {
          console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
          try {
            await notifyDeveloper("Oracle API failed (AccountTeam)", error, { url: oracleApiUrl, opportunityNo: oscpartyNo, payload: null });
          } catch (ndErr) {
            console.error("notifyDeveloper error:", ndErr);
          }
          throw error;
        }

        const accountTeamData = oracleApiResponse.data.items;
        console.log("Account Team Data:", accountTeamData);

        //  targetPartyId
        const ownerResource = accountTeamData.find((member) => member.OwnerFlag === "true");

        if (ownerResource) {
          targetPartyId = ownerResource.ResourceId;
          console.log(`Target Party ID dynamically set to: ${targetPartyId}`);
        } else {
          console.log("Owner resource not found in Account Team data. Using default targetPartyId.");
        }
      } catch (error) {
        console.log("Error during Oracle API fetch or data processing:", error);
        console.log("Using default targetPartyId due to an error.");
      }

      if (!targetPartyId) {
        return res.status(500).send({
          status: "Error",
          message: "Failed to fetch Target Party ID dynamically and default value is unavailable.",
        });
      }

      console.log(`Final Target Party ID: ${targetPartyId}`);

      // gtm no
      const companyName = "Sify Technologes Limited"; // Match the exact name as in the database
      const oscProductDetailsCollection = networkDB.collection("oscproductdetails");
      const productDetails = await oscProductDetailsCollection.findOne({
        company: companyName,
      });

      if (!productDetails) {
        return res.status(500).send({
          status: "Error",
          message: "No product details found for the specified company",
        });
      }

      const gtmNo = productDetails.gtmNo;
      console.log(`GTN Number: ${gtmNo}`);

      let ownerResourcePartyId /* = "100000000572704"; */
      console.log("ebsAccountNo:", ebsAccountNo, "userType:", userType);
      try {
        const companiesCollection = loginDB.collection("companies");

        //if (userType === "company" || userType === "prospect") {
        console.log("companyDetails for company:", companyDetails);

        if (companyDetails && companyDetails.oscpartyId) {
          ownerResourcePartyId = companyDetails.oscpartyId;
          console.log(`Owner Resource Party ID dynamically set to company oscpartyId: ${ownerResourcePartyId}`);
        } else {
          console.error("oscpartyId not found for companyDetails. Using default value.");
        }
        /* }  else if (userType === "prospect") {
           const companyDetails = await companiesCollection.findOne({
             ebsAccountNo: ebsAccountNo,
           });
 
           console.log("companyDetails for prospect:", companyDetails);
 
           if (companyDetails && companyDetails.oscpartyId) {
             ownerResourcePartyId = companyDetails.oscpartyId;
             console.log(`Owner Resource Party ID dynamically set to prospect abcd: ${ownerResourcePartyId}`);
           } else {
             console.error("abcd not found for companyDetails. Using default value.");
           }
         } */
      } catch (error) {
        console.error("Error fetching company details:", error);
        console.log("Using default Owner Resource Party ID due to an error.");
      }

      console.log(`Final Owner Resource Party ID: ${ownerResourcePartyId}`);

      //keycontactId
      // let keyContactId = "300000626565450";
      let keyContactId;

      try {
        /*  const companiesCollection = loginDB.collection("companies");
 
         const companyDetails = await companiesCollection.findOne({
           ebsaccountNo: ebsAccountNo,
         }); */

        console.log("companyDetails for keycontactId:", companyDetails);

        if (companyDetails && companyDetails.partyNo) {
          partyNo = companyDetails.partyNo;
          console.log(`oscpartyNo: ${partyNo}`);
        } else {
          console.log("Company details not found or oscpartyNo missing. Using default oscpartyNo.");
        }

        const oracleApiUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/latest/accounts?q=OrganizationDEO_XXSF_PartyNumber_c=${partyNo}&onlyData=true&fields=PartyNumber,PartyId,OrganizationName,OwnerName,PrimaryContactName,OrganizationDEO_XXSF_PartyId_c,OrganizationDEO_XXSF_AccountNumber_c,OrganizationDEO_XXSF_PartyNumber_c,PrimaryContactPartyId`;

        const auth = {
          username: /* "onesify@sifycorp.com" */ username,
          password: /* "Onesify@123" */ password,
        };

        console.log("Before Oracle API", { url: oracleApiUrl, payload: null });
        let oracleApiResponse;
        try {
          oracleApiResponse = await axios.get(oracleApiUrl, { auth, timeout: REQUEST_TIMEOUT_MS });
          console.log("Oracle API Success", { status: oracleApiResponse.status, data: oracleApiResponse.data });
        } catch (error) {
          console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
          try {
            await notifyDeveloper("Oracle API failed (Accounts lookup)", error, { url: oracleApiUrl, partyNo, payload: null });
          } catch (ndErr) {
            console.error("notifyDeveloper error:", ndErr);
          }
          throw error;
        }

        const keyContactData = oracleApiResponse.data.items;
        console.log("keyContactData:", keyContactData);

        /* const ownerResource = accountTeamData.find(
          (member) => member.OwnerFlag === "true"
        );
 */
        if (keyContactData) {
          keyContactId = keyContactData[0].PrimaryContactPartyId;
          console.log(`keyContactId dynamically set to: ${keyContactId}`);
        } else {
          console.log(" not found in keyContactData. Using default keyContactId.");
        }
      } catch (error) {
        console.error("Error fetching company details:", error);
        console.log("Using default Owner Resource Party ID due to an error.");
      }

      const childRevenueItems = [];
      const unitPrices = [];
      const cloudProduct = [];
      const cloudChildRevenueItems = [];
      let contactId;
      if (product === "ills") {
        const hasRateCardDocument = await networkDB.collection("quoteills").findOne({
          reqId: reqId,
        });

        console.log("hasRateCardDocument", hasRateCardDocument);

        if (hasRateCardDocument && hasRateCardDocument.locationDetails.length > 0) {
          const contactDetails = hasRateCardDocument.locationDetails[0].contactDetails;
          const { contactFirstName, contactLastName, contactPhoneNumber1, contactPhoneNumber2, contactEmail } = contactDetails;

          const existingContact = await networkDB.collection("keycontactids").findOne({
            contactFirstName,
            contactLastName,
            contactPhoneNumber1,
            // contactPhoneNumber2,
            contactEmail,
            ebsAccountNo,
          });

          if (existingContact) {
            contactId = existingContact.responseData.PartyId;
          } else {
            const payload = {
              FirstName: contactFirstName,
              LastName: contactLastName,
              MiddleName: "",
              Type: "Partner",
              // AccountPartyId: "100000001149936",
              AccountPartyId: ownerResourcePartyId,
              PersonDEO_JobTitle_c: "SER",
              MobileCountryCode: "91",
              MobileNumber: contactPhoneNumber1,
              EmailAddress: contactEmail,
              WorkPhoneCountryCode: "91",
              WorkPhoneNumber: contactPhoneNumber2,
            };
            const contactUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmCommonApi/resources/11.12.1.0/contacts?onlyData=true&fields=ContactName,PartyId,AccountName,EmailAddress,OverallPrimaryFormattedPhoneNumber`;
            console.log("Before Oracle API", { url: contactUrl, payload });
            let fetchedContactDetails;
            try {
              fetchedContactDetails = await axios.post(contactUrl, payload, config1);
              console.log("Oracle API Success", { status: fetchedContactDetails.status, data: fetchedContactDetails.data });
            } catch (error) {
              console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
              try {
                await notifyDeveloper("Oracle API failed (Create/Fetch Contact)", error, { url: contactUrl, payload });
              } catch (ndErr) {
                console.error("notifyDeveloper error:", ndErr);
              }
              throw error;
            }
            console.log("fetchedContactDetails", fetchedContactDetails.data);
            const responseData = fetchedContactDetails.data;

            const newContact = {
              contactFirstName: contactDetails.contactFirstName,
              contactLastName: contactDetails.contactLastName,
              contactPhoneNumber1: contactDetails.contactPhoneNumber1,
              contactPhoneNumber2: contactDetails.contactPhoneNumber2,
              contactEmail: contactDetails.contactEmail,
              responseData: responseData,
              ebsAccountNo: ebsAccountNo,
              createdAt: new Date(),
            };

            const insertResult = await networkDB.collection("keycontactids").insertOne(newContact);
            console.log("insertResult", insertResult);
            contactId = responseData.PartyId;
          }
          console.log("contactId", contactId);

          // Use helper function to calculate proper DIA pricing for opportunity
          try {
            const diaPricingItems = await calculateDIAPricingForOpportunity(hasRateCardDocument, {
              parentRole: userType,
              oscProductDetailsCollection,
              networkDB,
            });
            console.log("DIA childRevenueItems calculated:", diaPricingItems);
            childRevenueItems.push(...diaPricingItems);
          } catch (pricingError) {
            console.error("Error calculating DIA pricing:", pricingError.message);
            console.log("Falling back to empty childRevenueItems for DIA");
          }
        } else {
          console.log("No location details found or hasRateCardDocument is empty.");
        }
      }
      if (product === "ccds") {
        const quoteccdsDoc = await networkDB.collection("quoteccds").findOne({
          reqId: reqId,
        });

        console.log("quoteccdsDoc", quoteccdsDoc);

        if (quoteccdsDoc && quoteccdsDoc.totalArc !== undefined && quoteccdsDoc.totalArc !== null) {
          const price = quoteccdsDoc.totalArc;
          unitPrices.push(price);

          console.log(`Unit price found: ${price}`);
        } else {
          console.log("No unit price found or quoteccdsDoc is empty.");
        }

        console.log("Collected unit prices:", unitPrices);
      }
      if (product === "mpls") {
        const hasRateCardDocument = await networkDB.collection("quotempls").findOne({
          reqId: reqId,
        });

        console.log("hasRateCardDocument", hasRateCardDocument);

        if (hasRateCardDocument && hasRateCardDocument.locationDetails.length > 0) {
          const contactDetails = hasRateCardDocument.locationDetails[0].contactDetails;
          const { contactFirstName, contactLastName, contactPhoneNumber1, contactPhoneNumber2, contactEmail } = contactDetails;

          const existingContact = await networkDB.collection("keycontactids").findOne({
            contactFirstName,
            contactLastName,
            contactPhoneNumber1,
            // contactPhoneNumber2,
            contactEmail,
            ebsAccountNo,
          });

          if (existingContact) {
            contactId = existingContact.responseData.PartyId;
          } else {
            const payload = {
              FirstName: contactFirstName,
              LastName: contactLastName,
              MiddleName: "",
              Type: "Partner",
              // AccountPartyId: "100000001149936",
              AccountPartyId: ownerResourcePartyId,
              PersonDEO_JobTitle_c: "SER",
              MobileCountryCode: "91",
              MobileNumber: contactPhoneNumber1,
              EmailAddress: contactEmail,
              WorkPhoneCountryCode: "91",
              WorkPhoneNumber: contactPhoneNumber2,
            };
            const contactUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmCommonApi/resources/11.12.1.0/contacts?onlyData=true&fields=ContactName,PartyId,AccountName,EmailAddress,OverallPrimaryFormattedPhoneNumber`;
            console.log("Before Oracle API", { url: contactUrl, payload });
            let fetchedContactDetails;
            try {
              fetchedContactDetails = await axios.post(contactUrl, payload, config1);
              console.log("Oracle API Success", { status: fetchedContactDetails.status, data: fetchedContactDetails.data });
            } catch (error) {
              console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
              try {
                await notifyDeveloper("Oracle API failed (Create/Fetch Contact)", error, { url: contactUrl, payload });
              } catch (ndErr) {
                console.error("notifyDeveloper error:", ndErr);
              }
              throw error;
            }
            console.log("fetchedContactDetails", fetchedContactDetails.data);
            const responseData = fetchedContactDetails.data;

            const newContact = {
              contactFirstName: contactDetails.contactFirstName,
              contactLastName: contactDetails.contactLastName,
              contactPhoneNumber1: contactDetails.contactPhoneNumber1,
              contactPhoneNumber2: contactDetails.contactPhoneNumber2,
              contactEmail: contactDetails.contactEmail,
              responseData: responseData,
              ebsAccountNo: ebsAccountNo,
              createdAt: new Date(),
            };

            const insertResult = await networkDB.collection("keycontactids").insertOne(newContact);
            console.log("insertResult", insertResult);
            contactId = responseData.PartyId;
          }
          console.log("contactId", contactId);

          // Use helper function to calculate proper MPLS pricing for opportunity
          try {
            const mplsPricingItems = await calculateMPLSPricingForOpportunity(hasRateCardDocument, {
              parentRole: userType,
              oscProductDetailsCollection,
              networkDB,
            });
            console.log("MPLS childRevenueItems calculated:", mplsPricingItems);
            childRevenueItems.push(...mplsPricingItems);
          } catch (pricingError) {
            console.error("Error calculating MPLS pricing:", pricingError.message);
            console.log("Falling back to empty childRevenueItems for MPLS");
          }
        } else {
          console.log("No location details found or hasRateCardDocument is empty.");
        }
      }
      if (product === "gccs") {
        const hasRateCardDocument = await networkDB.collection("quotegccs").findOne({ reqId });
        console.log("RateCardDocument for GCCS", hasRateCardDocument);
        if (hasRateCardDocument) {
          const contactDetails = hasRateCardDocument.implementationAddress;
          const { contactFirstName, contactLastName, contactPhoneNumber1, contactPhoneNumber2, contactEmail } = contactDetails;

          const existingContact = await networkDB.collection("keycontactids").findOne({
            contactFirstName,
            contactLastName,
            contactPhoneNumber1,
            // contactPhoneNumber2,
            contactEmail,
            ebsAccountNo
          });

          if (existingContact) {
            contactId = existingContact.responseData.PartyId;
          } else {
            const payload = {
              FirstName: contactFirstName,
              LastName: contactLastName,
              MiddleName: "",
              Type: "Partner",
              // AccountPartyId: "100000001149936",
              AccountPartyId: ownerResourcePartyId,
              PersonDEO_JobTitle_c: "SER",
              MobileCountryCode: "91",
              MobileNumber: contactPhoneNumber1,
              EmailAddress: contactEmail,
              WorkPhoneCountryCode: "91",
              WorkPhoneNumber: contactPhoneNumber2,
            };
            const contactUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmCommonApi/resources/11.12.1.0/contacts?onlyData=true&fields=ContactName,PartyId,AccountName,EmailAddress,OverallPrimaryFormattedPhoneNumber`;
            console.log("Before Oracle API", { url: contactUrl, payload });
            let fetchedContactDetails;
            try {
              fetchedContactDetails = await axios.post(contactUrl, payload, config1);
              console.log("Oracle API Success", { status: fetchedContactDetails.status, data: fetchedContactDetails.data });
            } catch (error) {
              console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
              try {
                await notifyDeveloper("Oracle API failed (Create/Fetch Contact)", error, { url: contactUrl, payload });
              } catch (ndErr) {
                console.error("notifyDeveloper error:", ndErr);
              }
              throw error;
            }
            console.log("fetchedContactDetails", fetchedContactDetails.data);
            const responseData = fetchedContactDetails.data;

            const newContact = {
              contactFirstName: contactDetails.contactFirstName,
              contactLastName: contactDetails.contactLastName,
              contactPhoneNumber1: contactDetails.contactPhoneNumber1,
              contactPhoneNumber2: contactDetails.contactPhoneNumber2,
              contactEmail: contactDetails.contactEmail,
              responseData: responseData,
              ebsAccountNo: ebsAccountNo,
              createdAt: new Date(),
            };

            const insertResult = await networkDB.collection("keycontactids").insertOne(newContact);
            console.log("insertResult", insertResult);
            contactId = responseData.PartyId;
          }
          console.log("contactId", contactId);

          const reqBandwidth = hasRateCardDocument.connectionDetails.reqBandwidth;
          console.log(`Request bandwidth extracted for location: ${reqBandwidth}`);

          const rateCardPriceCheck = await networkDB
            .collection("baseprice")
            .find({
              bandwidth: reqBandwidth,
              plan: "bw_gcc",
              Condition1: "NCS_P2PGCCPortType=New_Port",
              Price_Type: "ARC",
            })
            .toArray();
          console.log("Rate card prices matching criteria for location:", rateCardPriceCheck);

          if (rateCardPriceCheck.length > 0) {
            const Price = rateCardPriceCheck[0].Price;
            unitPrices.push(Price);
            console.log(`Unit price for location: ${Price}`);
          } else {
            console.log("No rate card price found for the specified criteria for location.");
          }
        } else {
          console.log("No location details found or hasRateCardDocument is empty.");
        }
      }
      if (product === "p2ps") {
        const hasRateCardDocument = await networkDB.collection("quotep2ps").findOne({ reqId });

        if (hasRateCardDocument) {
          const contactDetails = hasRateCardDocument.localContactPersonA;
          const { contactFirstName, contactLastName, contactPhoneNumber1, contactPhoneNumber2, contactEmail } = contactDetails;

          const existingContact = await networkDB.collection("keycontactids").findOne({
            contactFirstName,
            contactLastName,
            contactPhoneNumber1,
            // contactPhoneNumber2,
            contactEmail,
            ebsAccountNo,
          });

          if (existingContact) {
            contactId = existingContact.responseData.PartyId;
          } else {
            const payload = {
              FirstName: contactFirstName,
              LastName: contactLastName,
              MiddleName: "",
              Type: "Partner",
              // AccountPartyId: "100000001149936",
              AccountPartyId: ownerResourcePartyId,
              PersonDEO_JobTitle_c: "SER",
              MobileCountryCode: "91",
              MobileNumber: contactPhoneNumber1,
              EmailAddress: contactEmail,
              WorkPhoneCountryCode: "91",
              WorkPhoneNumber: contactPhoneNumber2,
            };
            const contactUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmCommonApi/resources/11.12.1.0/contacts?onlyData=true&fields=ContactName,PartyId,AccountName,EmailAddress,OverallPrimaryFormattedPhoneNumber`;
            console.log("Before Oracle API", { url: contactUrl, payload });
            let fetchedContactDetails;
            try {
              fetchedContactDetails = await axios.post(contactUrl, payload, config1);
              console.log("Oracle API Success", { status: fetchedContactDetails.status, data: fetchedContactDetails.data });
            } catch (error) {
              console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
              try {
                await notifyDeveloper("Oracle API failed (Create/Fetch Contact)", error, { url: contactUrl, payload });
              } catch (ndErr) {
                console.error("notifyDeveloper error:", ndErr);
              }
              throw error;
            }
            console.log("fetchedContactDetails", fetchedContactDetails.data);
            const responseData = fetchedContactDetails.data;

            const newContact = {
              contactFirstName: contactDetails.contactFirstName,
              contactLastName: contactDetails.contactLastName,
              contactPhoneNumber1: contactDetails.contactPhoneNumber1,
              contactPhoneNumber2: contactDetails.contactPhoneNumber2,
              contactEmail: contactDetails.contactEmail,
              responseData: responseData,
              ebsAccontNo: ebsAccountNo,

              createdAt: new Date(),
            };

            const insertResult = await networkDB.collection("keycontactids").insertOne(newContact);
            console.log("contactIdinsertResult", insertResult);
            contactId = responseData.PartyId;
          }
          console.log("contactId", contactId);

          const dcConnectionType = hasRateCardDocument.newConnectionA.dataCenterType === "Connected DC" && hasRateCardDocument.newConnectionB.dataCenterType === "Connected DC" ? "Connected DC" : "Non Connected DC";
          let cityType;
          const metroCollectionA = await networkDB.collection("dclocationp2ps").countDocuments({ metroRegion: hasRateCardDocument.newConnectionA.city });
          const metroCollectionB = await networkDB.collection("dclocationp2ps").countDocuments({ metroRegion: hasRateCardDocument.newConnectionB.city });
          cityType = hasRateCardDocument.newConnectionA.city === hasRateCardDocument.newConnectionB.city ? "Same City" : metroCollectionA > 0 && metroCollectionB > 0 ? "Different Metro City" : "Other than Metro City";
          console.log("City Type:", cityType);
          console.log("DC Connection Type:", dcConnectionType);
          console.log("RateCardDocument for p2ps", hasRateCardDocument);

          const reqBandwidth = hasRateCardDocument.reqBandwidth;
          console.log(`Request bandwidth extracted for location ${reqBandwidth}`);
          //const collectionName = hasRateCardDocument.hasRateCard ? "ratecardprices" : "cpprices";
          const rateCardPriceCheck = await networkDB
            .collection("cpprices")
            .find({
              plan: "EVPL",
              bandwidth: reqBandwidth,
              Condition1: dcConnectionType,
              Condition2: cityType,
              Price_Type: "ARC",
            })
            .toArray();
          console.log("Rate card prices matching criteria for location ", rateCardPriceCheck);
          if (rateCardPriceCheck.length > 0) {
            const Price = rateCardPriceCheck[0].Price;
            unitPrices.push(Price);
            console.log(`Unit price for location : ${Price}`);
          } else {
            console.log(`No rate card price found for the specified criteria for location .`);
          }
        } else {
          console.log("No location details found or hasRateCardDocument is empty.");
        }
      }
      if (product === "cis") {
        const quoteccdsDoc = await cloudDB.collection("quotes").findOne({
          reqid: reqId,
        });

        console.log("quoteccdsDoc", quoteccdsDoc);

        if (quoteccdsDoc && quoteccdsDoc.totalARC !== undefined && quoteccdsDoc.totalARC !== null) {
          const price = quoteccdsDoc.totalARC;
          unitPrices.push(price);

          console.log(`Unit price found: ${price}`);
        } else {
          console.log("No unit price found or quoteccdsDoc is empty.");
        }

        console.log("Collected unit prices:", unitPrices);
      }
      if (product === "cloud") {
        const quoteccdsDoc = await cloudDB.collection("quotes").findOne({
          reqid: reqId,
        });
        console.log("quoteccdsDoc", quoteccdsDoc);
        if (quoteccdsDoc) {
          const instances = [...quoteccdsDoc.instance_vpi, ...quoteccdsDoc.instance_vpe];

          instances.forEach((instance) => {
            if (instance.compute) cloudProduct.push(...instance.compute);
            if (instance.storage) cloudProduct.push(...instance.storage);
            if (instance.paas) cloudProduct.push(...instance.paas);
            if (instance.security) cloudProduct.push(...instance.security);
            if (instance.ms) cloudProduct.push(...instance.ms);
          });

          cloudProduct.push(...quoteccdsDoc.sub_product_detail);
          const price = quoteccdsDoc.total_annual_mrc;
          unitPrices.push(price);
          console.log(`Unit price found: ${price}`);
        } else {
          console.log("No unit price found or quoteccdsDoc is empty.");
        }
        console.log("Collected unit prices:", unitPrices);
      }
      if (product === "colo") {
        const quoteccdsDoc = await colocationDB.collection("colocations").findOne({
          reqId: reqId,
        });
        console.log("colocations", quoteccdsDoc);
        if (quoteccdsDoc) {
          const price = quoteccdsDoc.rsArc;
          unitPrices.push(price);
          console.log(`Unit price found: ${price}`);
        } else {
          console.log("No unit price found or quoteccdsDoc is empty.");
        }
        console.log("Collected unit prices:", unitPrices);
      }

      const productTypeMap = {
        colo: "Edge Colocation" || "DC CrossConnect",
        cloud: /* "Infinit Compute" || */ "Infinit Network" /* ||"Infinit PAAS"||"Infinit Security" */,
        ccds: "Crossconnect", //dout
        ills: "ExpressConnect",
        mpls: "SiteConnect",
        p2ps: "Point 2 Point",
        cis: "Infinit Network",
        gccs: "Global Cloud Connect",
      };
      const productNames = productTypeMap[product] || "unknown";

      if (product === "cloud") {
        const ProdGroupId = await oscProductDetailsCollection
          .find({
            lob: "Cloud Infinit",
          })
          .toArray();

        console.log("Cloud ProdGroupId", ProdGroupId);
        console.log("Cloud productNames", productNames);
        console.log("Cloud cloudProduct", cloudProduct);

        for (const element of ProdGroupId) {
          const matchedData = cloudProduct.find((data) => {
            const isMatch = element.subProduct === data.sub_product_code;
            console.log(element.subProduct, "===", data.sub_product_code); // Your requested log
            return isMatch;
          });

          if (matchedData) {
            cloudChildRevenueItems.push({
              ProdGroupId: element?.productNo /* || 300000660038307 */,
              UnitPrice: matchedData.annual_mrc,
              Quantity: 1,
            });
          }
        }
      }
      console.log("Cloud ChildRevenue Items:", cloudChildRevenueItems);

      const ProdGroupId = await oscProductDetailsCollection.findOne({
        product: productNames,
      });
      console.log("ProdGroupId", ProdGroupId);
      console.log("productNames", productNames);

      //  childRevenueItems
      if (product !== "ills" && product !== "mpls" && unitPrices.length > 0) {
        // For non-DIA and non-MPLS products, use unitPrices array
        if (product === "cloud") {
          const quoteclud = await cloudDB.collection("quotes").findOne({
            reqid: reqId,
          });
          for (const unitPrice of unitPrices) {
            childRevenueItems.push({
              ProdGroupId: ProdGroupId?.productNo/*  || 300000660038307 */,
              UnitPrice: unitPrice,
              Quantity: 1,
              PricingModel_c: "Sify Price List",
              //DataCenterLocation_c: quoteclud.location
            });
          }
        } else {
          for (const unitPrice of unitPrices) {
            childRevenueItems.push({
              ProdGroupId: ProdGroupId?.productNo/*  || 300000660038307 */,
              UnitPrice: unitPrice,
              Quantity: 1
            });
          }
        }
      } else if (product === "ills" || product === "mpls") {
        // For DIA (ills) and MPLS, pricing is already calculated by helper functions
        // childRevenueItems already populated via calculateDIAPricingForOpportunity or calculateMPLSPricingForOpportunity
        console.log(`${product.toUpperCase()} pricing already calculated by helper function`);
      } else {
        console.log("No unit prices collected. ChildRevenue items will be empty.");
      }

      console.log("ChildRevenue Items:", childRevenueItems);

      // Aggregate duplicate ProdGroupId entries for DIA (ills) and MPLS so ERP receives summed lines
      let finalChildRevenue = Array.isArray(childRevenueItems) ? childRevenueItems : [];
      if ((product === "ills" || product === "mpls") && Array.isArray(childRevenueItems) && childRevenueItems.length > 0) {
        const agg = new Map();
        for (const it of childRevenueItems) {
          const key = String(it?.ProdGroupId || it?.ProdGroupId === 0 ? it.ProdGroupId : '');
          if (!key) continue;
          if (agg.has(key)) {
            const ex = agg.get(key);
            ex.UnitPrice = (ex.UnitPrice || 0) + (it.UnitPrice || 0);
            ex.TCV_c = (ex.TCV_c || 0) + (it.TCV_c || 0);
            ex.Quantity = (ex.Quantity || 0) + (it.Quantity || 1);
          } else {
            // clone to avoid mutating original
            agg.set(key, Object.assign({}, it));
          }
        }
        finalChildRevenue = Array.from(agg.values());
        console.log(`Aggregated ChildRevenue for ${product}:`, finalChildRevenue);
      }

      //product name to capital ex:mpls -MPLS

      const oppName = product.charAt(0).toUpperCase() + productNames.slice(1);

      const opportunityPayload = {
        ProposalId_c: reqId,
        SalesMethodId: opportunityData.salesMethodId,
        SalesStageId: opportunityData.salesStagesId,
        Name: `OSP${product.toUpperCase()}_${reqId}`,
        OwnerResourcePartyId: String(targetPartyId),
        //OwnerResourcePartyId: "300000001718016",
        TargetPartyId: String(ownerResourcePartyId),
        //TargetPartyId: "100000000572704",
        XXSI_OptyLeadBU_c: String(gtmNo),
        KeyContactId: contactId ? String(contactId) : String(keyContactId),
        OpportunityTypeCode: userType === "prospect" ? "NEW" : "EXPANSION",
        /* ChildRevenue: [
            {
              ProdGroupId: 300000660038307,
              UnitPrice: /* 2000  unitPrice,
              Quantity: 1,
            },
          ], */
        // ChildRevenue: product === "cloud" ? cloudChildRevenueItems : childRevenueItems,
        ChildRevenue: (product === "ills" || product === "mpls") ? finalChildRevenue : childRevenueItems,
      };
      /* console.log("Payload being sent:", opportunityPayload); */
      console.log(`Payload for ${product} being sent:`, opportunityPayload);

      console.log("Inside");

      const opportunityApiUrl = `${process.env.OPPORTUNITY_API}`;
      console.log("Before Oracle API (OPPORTUNITY_API)", { url: opportunityApiUrl, payload: opportunityPayload });
      let erpTestApi;
      try {
        erpTestApi = await axios.post(opportunityApiUrl, opportunityPayload, config1);
        console.log("Oracle API Success (OPPORTUNITY_API)", { status: erpTestApi.status, data: erpTestApi.data });
        //console.log("ERP API Response:", erpTestApi.data);

        opportunityId = erpTestApi.data["OptyId"];
        console.log("ortunity ID:", opportunityId);
        //console.log( erpTestApi,  "hrllo");

        const productTypeMapping = {
          colo: "Colocation",
          cloud: "Cloud infinit",
          ccds: "Cross Connect",
          ills: "DIA",
          mpls: "MPLS",
          p2ps: "P2P",
          cis: "CIS",
          gccs: "GCC",
        };

        const productType = productTypeMapping[product] || "unknown";
        if (productType === "unknown") {
          console.warn("Unknown product type:", product);
        }

        const dcType = opportunityTrue.dcType;
        let status;

        if (dcType === "ConnectedDC") {
          status = "Feasible";
        } else if (dcType === "NonConnectedDC") {
          status = "CHECKING FEASIBILITY";
        } else {
          status = opportunityTrue.status;
        }

        //  for P2P
        if (productType === "P2P") {
          const connectionAType = opportunityTrue.newConnectionA.dataCenterType;
          const connectionBType = opportunityTrue.newConnectionB.dataCenterType;

          if (connectionAType === "Connected DC" && connectionBType === "Connected DC") {
            status = "Feasible";
          } else {
            status = "CHECKING FEASIBILITY";
          }
        }

        if (productType === "Cloud infinit") {
          status = opportunityTrue.quote_status;
        }
        console.log("Status:", status);

        await networkDB.collection("opportunityDetails").updateOne(
          { reqId: parseInt(opportunityTrue.reqid || opportunityTrue.reqId) },
          //{ reqId: opportunityTrue.reqId },
          /* { _id: existingDocument._id }, */
          {
            $set: {
              _id: opportunityTrue._id,
              ebsAccountNo: opportunityTrue.ebsAccountNo || opportunityTrue.ebsaccountNo,
              opportunityId: erpTestApi.data["OptyId"],
              opportunityNo: erpTestApi.data["OptyNumber"],
              statusCode: erpTestApi.data["StatusCode"],
              createdDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
              updatedDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
              product: productType,
              //status: opportunityTrue.status,
              status: status,
              opportunityStatus: "Qualified Lead",
              quoteType: opportunityTrue.quoteType || "New",
              companyId: opportunityTrue.companyId || opportunityTrue.company,
              companyName: opportunityTrue.companyName,
              createdBy: opportunityTrue.createdBy || opportunityTrue.created_by,
              pageTracker: opportunityTrue.page_tracker || opportunityTrue.pageTracker || opportunityTrue.orderTrack,
              //pageTracker: result.page_tracker,//  cloud
              //pageTracker: "addonSelected",    // colocation
              //pageTracker: "plan",             // crossconnecto-omestic
              type: userType,
              createOpportunityPayload: opportunityPayload,
              createOpportunityResponse: erpTestApi?.data,
            },
          },
          { upsert: true }
        );
        const result = await networkDB.collection("opportunityDetails").findOne({
          reqId: parseInt(opportunityTrue.reqid || opportunityTrue.reqId),
        });
        if (!result) {
          console.error("opportunityDetails Failed to update  collection");
          console.log("opportunityDetails Failed to update  collection");
        } else {
          console.log(" opportunityDetails Update successful:", result);
        }

        const records = await collection.updateOne(
          { $or: [{ reqid: reqId }, { reqId: reqId }] },
          {
            $set: {
              statusCode: erpTestApi.data["StatusCode"],
              opportunityNo: erpTestApi.data["OptyNumber"],
              opportunityId: erpTestApi.data["OptyId"],
              userType: userType,
            },
          }
        );
        const opportunityNo_Id = await collection.findOne({ opportunityId });
        if (!opportunityNo_Id) {
          console.error(" Quote Failed to update opportunityNo_Id ", opportunityNo_Id.opportunityId);
          console.log("Quote Failed to update opportunityNo_Id ", opportunityNo_Id.opportunityId);
        } else {
          console.log("Quote opportunityNo_Id Update successful :", opportunityNo_Id.opportunityId, opportunityNo_Id.opportunityNo, opportunityNo_Id.statusCode, opportunityNo_Id.userType);
        }

        if (records.acknowledged && records.matchedCount === 1) {
          return res.status(200).send({
            status: "Success",
            message: "Opportunity Created",
            data: erpTestApi.data,
          });
        }
      } catch (error) {
        console.error("Oracle API Error (OPPORTUNITY_API)", { message: error.message, status: error.response?.status, data: error.response?.data });
        try {
          await notifyDeveloper("Oracle API failed (Create Opportunity - OPPORTUNITY_API)", error, { url: opportunityApiUrl, payload: opportunityPayload });
        } catch (ndErr) {
          console.error("notifyDeveloper error:", ndErr);
        }
        throw error;
      }
    } else {
      return res.status(200).send({
        status: "Success",
        message: "Opportunity Already existed",
        opportunityId,
      });
    }
  } catch (e) {
    console.log("Error in opportunity processing:", e);
    try {
      await notifyDeveloper("createOpportunity failed", e, { body: (req && req.body) || null });
    } catch (notifyErr) {
      console.error("notifyDeveloper error:", notifyErr);
    }
    next(e);
  }
};


exports.createOpportunityStatus = async (opportunityId, opportunityNo, userType, cancelStatus) => {

  console.log("Creating Opportunity Status for:", { opportunityId, opportunityNo, userType, cancelStatus });
  const opportunityDB = await networkDB.collection("opportunityDetails").findOne({ opportunityId: opportunityId, opportunityNo: opportunityNo });
  console.log("opportunityDB:", opportunityDB);
  const { updateOpportunityPricePayload, createOpportunityPayload } = opportunityDB;
  console.log("updateOpportunityPricePayload:", updateOpportunityPricePayload);

  const orderDate = new Date(opportunityDB.createdDate);


  const validityDate = new Date(orderDate);
  validityDate.setDate(orderDate.getDate() + 30);


  const QuoteValidityDate_c = validityDate.toISOString().split("T")[0];
  const username = process.env.OPP_USERNAME;
  const password = process.env.OPP_PASSWORD;
  const token = Buffer.from(`${username}:${password}`).toString("base64");
  const config1 = {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${token}`,
    },
    timeout: REQUEST_TIMEOUT_MS,
  };
  let salesOrderLines;
  let OrderTotal
  let QuoteTCV_c;
  const childRevenue = createOpportunityPayload.ChildRevenue || [];
  console.log("childRevenue:", childRevenue);
  if (cancelStatus === true) {
    salesOrderLines = childRevenue.map((item, index) => ({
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
      RFSDate_c: null
    }));

    OrderTotal = childRevenue.reduce(
      (sum, item) => sum + (item.UnitPrice || 0),
      0
    );

    QuoteTCV_c = childRevenue.reduce(
      (sum, item) => sum + (item.TCV_c || 0),
      0
    );

  } else {
    salesOrderLines = updateOpportunityPricePayload.map((item, index) => ({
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
      RFSDate_c: null
    }));

    OrderTotal = updateOpportunityPricePayload.reduce(
      (sum, item) => sum + (item.UnitPrice || 0),
      0
    );

    QuoteTCV_c = updateOpportunityPricePayload.reduce(
      (sum, item) => sum + (item.TCV_c || 0),
      0
    )
  }

  /*   const payload = {
      CurrencyCode: "INR",
      Name: opportunityDB.createOpportunityPayload.Name,
      OptyId: opportunityId,
      OrderTotal: createOpportunityPayload.ChildRevenue[0].UnitPrice,
      Status: "CREATED",
      QuoteTCV_c: createOpportunityPayload.ChildRevenue[0].UnitPrice,
      SoldCustomerPartyId: createOpportunityPayload.TargetPartyId,
      XXSF_QuoteNumber_c: "",
      VersionNumber: "1",
      SourceInternalSystem_c: "OSP",
      QuoteValidityDate_c: QuoteValidityDate_c
    }; */

  const payload = {
    "CurrencyCode": "INR",
    "Name": opportunityDB.createOpportunityResponse.Name,
    "OptyId": opportunityId,
    "OrderTotal": OrderTotal,
    "QuoteTCV_c": QuoteTCV_c,
    "SoldCustomerPartyId": createOpportunityPayload.TargetPartyId,
    "XXSF_QuoteNumber_c": opportunityDB.createOpportunityResponse.Name,
    "VersionNumber": 1,
    "SourceInternalSystem_c": "OSP",
    "Status": "In Progress",
    "QuoteValidityDate_c": QuoteValidityDate_c,
    "SalesOrderLine": salesOrderLines
  }

  console.log("Payload for creating Opportunity Status:", payload);
  OSEKEY = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/salesOrders`;
  console.log("OSEKEY URL:", OSEKEY);

  console.log("Before Oracle API", { url: OSEKEY, payload });
  let oscRes;
  try {
    oscRes = await axios.post(OSEKEY, payload, config1);
    console.log("Oracle API Success", { status: oscRes.status, data: oscRes.data });
  } catch (error) {
    console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
    try {
      await notifyDeveloper("Oracle API failed (Create SalesOrder)", error, { url: OSEKEY, opportunityId, opportunityNo, payload });
    } catch (ndErr) {
      console.error("notifyDeveloper error:", ndErr);
    }
    throw error;
  }

  console.log("Response from Opportunity Status creation:", oscRes.data);
  await networkDB.collection("opportunityDetails").updateOne(
    { opportunityId, opportunityNo },
    {
      $set: {
        opportunityOscStatus: "In Progress",
        createOscPayload: payload,
        createOscResponse: oscRes.data,
        OrderHeaderId: oscRes.data.OrderHeaderId,
        updatedAt: new Date()
      }
    },
    { upsert: true }
  )
  console.log("In Progress Done")

  return oscRes.data;
}

exports.oscStatusUpdate = async (opportunityId, OrderHeaderId, opportunityNo, userType, updateOpportunityPricePayload, poInHand) => {

  console.log("Creating Opportunity Status for:", { opportunityId, OrderHeaderId, opportunityNo, userType, updateOpportunityPricePayload, poInHand });

  const username = process.env.OPP_USERNAME;
  const password = process.env.OPP_PASSWORD;
  const token = Buffer.from(`${username}:${password}`).toString("base64");

  const opportunityDB = await networkDB.collection("opportunityDetails").findOne({ opportunityId: opportunityId, opportunityNo: opportunityNo });
  console.log("opportunityDB:", opportunityDB);
  console.log("opportunityDB OrderHeaderId:", opportunityDB.OrderHeaderId);
  // const { updateOpportunityPricePayload } = opportunityDB;
  console.log("updateOpportunityPricePayload:", updateOpportunityPricePayload)

  const orderDate = new Date(opportunityDB.createdDate);


  const validityDate = new Date(orderDate);
  validityDate.setDate(orderDate.getDate() + 30);


  const config1 = {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${token}`,
    },
    timeout: REQUEST_TIMEOUT_MS,
  };

  const UpdateOscpayload = {
    "Status": poInHand ? "Order To ERP" : "Proposal Generated"
  };

  console.log("Payload for creating Opportunity Status:", UpdateOscpayload);
  OSEKEY = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/salesOrders/${opportunityDB.OrderHeaderId}`;
  console.log("OSEKEY URL:", OSEKEY);
  async function patchWithRetry(url, payload, config, retries = 3, delay = 2000) {
    try {
      console.log("Before Oracle API (patchWithRetry)", { url, payload });
      const response = await axios.patch(url, payload, config);
      console.log("Oracle API Success (patchWithRetry)", { status: response.status, data: response.data });
      return response;
    } catch (error) {
      const errorMessage =
        error?.response?.data?.message ||
        error?.response?.data ||
        error.message;

      console.log(`Attempt failed. Retries left: ${retries - 1}`);
      console.log("Error:", errorMessage);

      // Check for Oracle lock error
      if (
        retries > 1 &&
        typeof errorMessage === "string" &&
        errorMessage.includes("Another user is updating")
      ) {
        console.log(`Retrying after ${delay} ms...`);

        await new Promise((resolve) => setTimeout(resolve, delay));

        return patchWithRetry(url, payload, config, retries - 1, delay);
      }

      try {
        await notifyDeveloper("Oracle API failed (patchWithRetry)", error, { url, payload });
      } catch (ndErr) {
        console.error("notifyDeveloper error:", ndErr);
      }

      // If retries exhausted OR different error → throw
      throw error;
    }
  }
  const response = await patchWithRetry(
    OSEKEY,
    UpdateOscpayload,
    config1,
    3,
    2000
  );

  console.log("Response from Opportunity Status creation:", response.data);
  await networkDB.collection("opportunityDetails").updateOne(
    { opportunityId, opportunityNo },
    {
      $set: {
        opportunityOscStatus: poInHand ? "Order To ERP" : "Proposal Generated",
        updateOscPayload: UpdateOscpayload,
        updateOscResponse: response.data,
        updatedAt: new Date()
      }
    },
    { upsert: true }
  )
  console.log("done")
  return response.data;
};
async function getPayloadFromUrlForDoc(fileName, poDocumentUrl) {
  const response = await axios.get(poDocumentUrl, {
    responseType: 'arraybuffer'
  });

  const base64Content = Buffer.from(response.data, 'binary').toString('base64');

  const postDocPayload = {
    FileName: fileName,
    UploadedFileContentType: "application/pdf",
    Title: "PO Document",
    FileContents: base64Content
  };

  return postDocPayload;
}

exports.postPoDoc = async (req, res, next) => {
  try {
    const { opportunityNo, fileName, poDocumentUrl } = req.body;
    console.log("Received PO Document URL:", { opportunityNo, fileName, poDocumentUrl });
    const username = process.env.OPP_USERNAME;
    const password = process.env.OPP_PASSWORD;
    const token = Buffer.from(`${username}:${password}`).toString("base64");

    const opportunityDB = await networkDB.collection("opportunityDetails").findOne({ opportunityNo: opportunityNo });
    // console.log("opportunityDB:", opportunityDB);

    const config1 = {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
      },
      timeout: REQUEST_TIMEOUT_MS,
    };

    const payload = await getPayloadFromUrlForDoc(fileName, poDocumentUrl);

    console.log("Payload for creating Opportunity Status:", payload);
    OSEKEY = `${process.env.OPPORTUNITY_BASE_URL}/salesApi/resources/11.12.1.0/opportunities/${opportunityDB.opportunityNo}/child/Attachment`;
    console.log("OSEKEY URL:", OSEKEY);

    console.log("Before Oracle API", { url: OSEKEY, payload });
    let updateOscRes;
    try {
      updateOscRes = await axios.post(OSEKEY, payload, config1);
      console.log("Oracle API Success", { status: updateOscRes.status, data: updateOscRes.data });
    } catch (error) {
      console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
      try {
        await notifyDeveloper("Oracle API failed (Post Attachment)", error, { url: OSEKEY, opportunityNo: opportunityDB?.opportunityNo, payload });
      } catch (ndErr) {
        console.error("notifyDeveloper error:", ndErr);
      }
      throw error;
    }
    console.log("updateOscRes", updateOscRes);
    console.log("Response from Opportunity Status creation:", updateOscRes.data);


    const updateResult = await networkDB.collection("opportunityDetails").updateOne(
      { opportunityNo: opportunityNo },
      {
        $set: {
          payload,
          oscPoUpdatedAt: new Date()
        }
      }
    );
    console.log("updateResult", updateResult)
    res.status(200).send({
      status: "Success",
      message: "PO Document URL updated successfully",
      data: updateOscRes.data
    });


  } catch (error) {
    console.error("Error in postPoDoc:", error);
    try {
      await notifyDeveloper("postPoDoc failed", error, { opportunityNo: (req && req.body && req.body.opportunityNo) || null, fileName: (req && req.body && req.body.fileName) || null, poDocumentUrl: (req && req.body && req.body.poDocumentUrl) || null });
    } catch (err) {
      console.error("notifyDeveloper error:", err);
    }
    next(error);
  }
};

exports.updateOpportunityPrice = async (req, res, next) => {
  try {
    let { reqId, opportunityNo, product, results } = req.body;
    // opportunityNo = 484872;
    let collectionName, db;

    const username = process.env.OPP_USERNAME;
    const password = process.env.OPP_PASSWORD;
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    const config1 = {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
      },
      timeout: REQUEST_TIMEOUT_MS,
    };

    const existingDocument = await networkDB.collection("opportunityDetails").findOne({ reqId });
    const updateOpportunityPricePayload = existingDocument?.updateOpportunityPricePayload || [];
    console.log("updateOpportunityPricePayload:", updateOpportunityPricePayload);

    const childRevenueUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}/child/ChildRevenue?onlyData=true&fields=OptyId,OptyNumber,RevnId,RevnNumber,UnitPrice,Quantity,ProdGroupId,ProdGroupName,TCV_c`;
    console.log("Before Oracle API", { url: childRevenueUrl, payload: null });
    let items = [];
    let status;
    try {
      const resp = await axios.get(childRevenueUrl, config1);
      status = resp.status;
      items = resp.data?.items || [];
      console.log("Oracle API Success", { status: resp.status, data: resp.data });
    } catch (error) {
      console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
      try {
        await notifyDeveloper("Oracle API failed (Get ChildRevenue)", error, { url: childRevenueUrl, opportunityNo, payload: null });
      } catch (ndErr) {
        console.error("notifyDeveloper error:", ndErr);
      }
      throw error;
    }

    if (status !== 200) throw new Error("Failed to fetch existing revenue lines");

    const oscProductDetailsCollection = networkDB.collection("oscproductdetails");
    const productTypeMap = {
      colo: "Edge Colocation" || "DC CrossConnect",
      cloud: /* "Infinit Compute" || */ "Infinit Network" /* ||"Infinit PAAS"||"Infinit Security" */,
      ccds: "Crossconnect", //dout
      ills: "ExpressConnect",
      mpls: "SiteConnect",
      p2ps: "Point 2 Point",
      cis: "Infinit Network",
      gccs: "Global Cloud Connect",
    };

    switch (product) {
      case "ccds":
        collectionName = "quoteccds";
        db = networkDB;
        break;
      case "cloud":
        collectionName = "quotes";
        db = cloudDB;
        break;
      case "ills":
        collectionName = "quoteills";
        db = networkDB;
        break;
      case "mpls":
        collectionName = "quotempls";
        db = networkDB;
        break;
      case "gccs":
        collectionName = "quotegccs";
        db = networkDB;
        break;
      case "p2ps":
        collectionName = "quotep2ps";
        db = networkDB;
        break;
      case "cis":
        collectionName = "quotes";
        db = cloudDB;
        break;
      case "colo":
        collectionName = "colocations";
        db = colocationDB;
        break;
      default:
        return res.status(400).send({
          status: "Error",
          message: "Invalid product type provided",
        });
    }

    let childRevenueItems;

    if (product === "ills") {
      const quote = await db.collection(collectionName).findOne({ reqId });
      if (!quote && locationDetails.length == 0) throw new Error("No location details found or quote is empty.");
      console.log("quote:", quote)

      const { locationDetails, quoteType } = quote;
      const isNew = quoteType === "New";

      const revenueItemMap = new Map();

      for (const data of locationDetails) {
        // if (!data.isSelect) continue;

        const { basePlan, valueAddedService, contractPeriod } = data;
        console.log("data", { basePlan, valueAddedService, contractPeriod })
        const { planType, totalARC, totalOTC } = basePlan[0];
        console.log("basePlan[0]", basePlan[0]);
        const productNames = productTypeMap[product] || "unknown";

        let ipTotalArc = 0;
        let ipTotalOtc = 0;

        if (valueAddedService?.length > 0) {
          for (const plan of valueAddedService) {
            if (plan.serviceType === "ip") {
              ipTotalArc += plan.arc || 0;
              ipTotalOtc += plan.otc || 0;
            }
          }
        }

        console.log({
          product: productNames,
          subProduct: planType,
        });
        const ProdGroupDoc = await oscProductDetailsCollection.findOne({
          product: productNames,
          subProduct: planType,
        });
        console.log("ProdGroupDoc", ProdGroupDoc);
        const existedTotalARC = isNew ? 0 : parseInt(data?.existingPlanDetails?.totalArc) || 0;
        console.log("existedTotalARC", existedTotalARC);

        const ProdGroupId = ProdGroupDoc?.productNo;
        const arc = totalARC + ipTotalArc;
        const otc = totalOTC + ipTotalOtc;

        console.log("New ARC:", arc);

        const difference = Math.max(arc - existedTotalARC, 0);
        console.log("Difference:", difference);

        const effectiveArc = isNew ? arc : difference;
        const unitPrice = effectiveArc + otc;
        console.log("New OTC:", otc);
        const tcv = otc + effectiveArc * (contractPeriod || 1);
        console.log("TCV:", tcv);
        if (revenueItemMap.has(ProdGroupId)) {
          const existing = revenueItemMap.get(ProdGroupId);
          // existing.Quantity += 1;
          existing.UnitPrice += unitPrice;
          existing.TCV_c += tcv;
        } else {
          revenueItemMap.set(ProdGroupId, {
            ProdGroupId,
            UnitPrice: unitPrice,
            PricingModel_c: "Sify Price List",
            TCV_c: tcv,
            Quantity: 1,
          });
        }

        if (valueAddedService?.length > 0) {
          let bundledArc = 0;
          let bundledOtc = 0;

          for (const plan of valueAddedService) {
            if (plan.serviceType === "bundled" || plan.serviceType === "managed") {
              bundledArc += plan.arc || 0;
              bundledOtc += plan.otc || 0;
            }
          }

          if (bundledArc > 0 || bundledOtc > 0) {
            const vasGroupDoc = await oscProductDetailsCollection.findOne({
              product: "MCPE",
            });

            const vasProdGroupId = vasGroupDoc?.productNo /* || 300000660038307; */
            const unitPrice = bundledArc + bundledOtc;
            const tcv = bundledOtc + bundledArc * contractPeriod;

            if (revenueItemMap.has(vasProdGroupId)) {
              const existing = revenueItemMap.get(vasProdGroupId);
              // existing.Quantity += 1;
              existing.UnitPrice += unitPrice;
              existing.TCV_c += tcv;
            } else {
              revenueItemMap.set(vasProdGroupId, {
                ProdGroupId: vasProdGroupId,
                UnitPrice: unitPrice,
                PricingModel_c: "Sify Price List",
                TCV_c: tcv,
                Quantity: 1,
              });
            }
          }

          for (const plan of valueAddedService) {
            if (plan.serviceType !== "bundled" && plan.serviceType !== "managed") {
              if (plan.serviceType === "ddos") {
                const vasTypeDoc = await oscProductDetailsCollection.findOne({
                  product: "DDoS",
                });

                const vasProdGroupId = vasTypeDoc?.productNo/*  || 300000660038307; */
                const arc = plan.arc || 0;
                const otc = plan.otc || 0;
                const unitPrice = arc + otc;
                const tcv = otc + arc * contractPeriod;

                if (revenueItemMap.has(vasProdGroupId)) {
                  const existing = revenueItemMap.get(vasProdGroupId);
                  // existing.Quantity += 1;
                  existing.UnitPrice += unitPrice;
                  existing.TCV_c += tcv;
                } else {
                  revenueItemMap.set(vasProdGroupId, {
                    ProdGroupId: vasProdGroupId,
                    UnitPrice: unitPrice,
                    PricingModel_c: "Sify Price List",
                    TCV_c: tcv,
                    Quantity: 1,
                  });
                }
              }
            }
          }
        }
      }

      childRevenueItems = Array.from(revenueItemMap.values());
    }
    if (product === "mpls") {
      const quote = await db.collection(collectionName).findOne({ reqId });
      if (!quote && locationDetails.length == 0) throw new Error("No location details found or quote is empty.");

      const { locationDetails, quoteType, basePlan, contractPeriod } = quote;
      const isNew = quoteType === "New";

      const revenueItemMap = new Map();

      for (const [index, data] of locationDetails.entries()) {
        if (!data.isSelect) continue;

        const { valueAddedService } = data;
        const { planType, totalARC, totalOTC } = isNew ? basePlan[0] : basePlan[index];
        const productNames = productTypeMap[product] || "unknown";

        let ipTotalArc = 0;
        let ipTotalOtc = 0;

        if (valueAddedService?.length > 0) {
          for (const plan of valueAddedService) {
            if (plan.serviceType === "ip") {
              ipTotalArc += plan.arc || 0;
              ipTotalOtc += plan.otc || 0;
            }
          }

          let bundledArc = 0;
          let bundledOtc = 0;

          for (const plan of valueAddedService) {
            if (plan.serviceType === "bundled" || plan.serviceType === "managed") {
              bundledArc += plan.arc || 0;
              bundledOtc += plan.otc || 0;
            }
          }

          if (bundledArc > 0 || bundledOtc > 0) {
            const vasGroupDoc = await oscProductDetailsCollection.findOne({
              product: "MCPE",
            });

            const vasProdGroupId = vasGroupDoc?.productNo /* || 300000660038307; */
            const unitPrice = bundledArc + bundledOtc;
            const tcv = bundledOtc + bundledArc * contractPeriod;

            if (revenueItemMap.has(vasProdGroupId)) {
              const existing = revenueItemMap.get(vasProdGroupId);
              // existing.Quantity += 1;
              existing.UnitPrice += unitPrice;
              existing.TCV_c += tcv;
            } else {
              revenueItemMap.set(vasProdGroupId, {
                ProdGroupId: vasProdGroupId,
                UnitPrice: unitPrice,
                TCV_c: tcv,
                Quantity: 1,
              });
            }
          }

          for (const plan of valueAddedService) {
            if (plan.serviceType !== "bundled" && plan.serviceType !== "managed") {
              if (plan.serviceType === "ddos") {
                const vasTypeDoc = await oscProductDetailsCollection.findOne({
                  product: "DDoS",
                });

                const vasProdGroupId = vasTypeDoc?.productNo /* || 300000660038307; */
                const arc = plan.arc || 0;
                const otc = plan.otc || 0;
                const unitPrice = arc + otc;
                const tcv = otc + arc * contractPeriod;

                if (revenueItemMap.has(vasProdGroupId)) {
                  const existing = revenueItemMap.get(vasProdGroupId);
                  // existing.Quantity += 1;
                  existing.UnitPrice += unitPrice;
                  existing.TCV_c += tcv;
                } else {
                  revenueItemMap.set(vasProdGroupId, {
                    ProdGroupId: vasProdGroupId,
                    UnitPrice: unitPrice,
                    TCV_c: tcv,
                    Quantity: 1,
                  });
                }
              }
            }
          }
        }

        let ProdGroupId;

        // Try Oracle existing revenue first
        const existingOracleGroup = items.find(
          (item) => item.ProdGroupName === productNames
        );

        if (existingOracleGroup) {
          ProdGroupId = existingOracleGroup.ProdGroupId;
        } else {
          // fallback to Mongo
          const ProdGroupDoc = await oscProductDetailsCollection.findOne({
            product: productNames,
          });

          if (!ProdGroupDoc) {
            throw new Error(`No Product Group found for ${productNames}`);
          }

          ProdGroupId = ProdGroupDoc.productNo;
        }

        console.log("query", {
          product: productNames,
          subProduct: planType,
        });

        const existedTotalARC = isNew ? 0 : parseInt(data?.existingPlanDetails?.totalArc) || 0;
        console.log("existedTotalARC", existedTotalARC);

        //  ProdGroupId = ProdGroupDoc?.productNo /* || 300000659806480; */
        const arc = totalARC + ipTotalArc;
        const otc = totalOTC + ipTotalOtc;

        console.log("New ARC:", arc);

        const difference = Math.max(arc - existedTotalARC, 0);
        // console.log("Difference:", difference);
        console.log("New OTC:", otc);
        const effectiveArc = isNew ? arc : difference;
        const unitPrice = effectiveArc + otc;
        const tcv = otc + effectiveArc * (contractPeriod || 1);

        if (revenueItemMap.has(ProdGroupId)) {
          if (isNew && index > 0) {
            console.log("Skipping non-first location for new quote");
            continue;
          }
          const existing = revenueItemMap.get(ProdGroupId);
          // existing.Quantity += 1;
          existing.UnitPrice += unitPrice;
          existing.TCV_c += tcv;
        } else {
          revenueItemMap.set(ProdGroupId, {
            ProdGroupId,
            UnitPrice: unitPrice,
            TCV_c: tcv,
            Quantity: 1,
          });
        }
      }

      childRevenueItems = Array.from(revenueItemMap.values());
    }
    if (product === "ccds") {
      const quoteccdsDoc = await networkDB.collection("quoteccds").findOne({
        reqId: reqId,
      });

      console.log("quoteccdsDoc", quoteccdsDoc);

      if (quoteccdsDoc && quoteccdsDoc.totalArc !== undefined && quoteccdsDoc.totalArc !== null) {
        const price = quoteccdsDoc.totalArc;
        unitPrices.push(price);

        console.log(`Unit price found: ${price}`);
      } else {
        console.log("No unit price found or quoteccdsDoc is empty.");
      }

      console.log("Collected unit prices:", unitPrices);
    }
    if (product === "gccs") {
      const quote = await db.collection(collectionName).findOne({ reqId });
      if (!quote) throw new Error("No location details found or quote is empty.");

      const { basePlan, valueAddedService, additionalPrice, contractPeriod } = quote;

      const revenueItemMap = new Map();

      const { totalARC, totalOTC } = basePlan[0];
      const productNames = productTypeMap[product] || "unknown";

      let ipTotalArc = 0;
      let ipTotalOtc = 0;

      if (valueAddedService?.length > 0) {
        for (const plan of valueAddedService) {
          if (plan.serviceType === "ip") {
            ipTotalArc += plan.arc || 0;
            ipTotalOtc += plan.otc || 0;
          }
        }
      }

      const ProdGroupDoc = await oscProductDetailsCollection.findOne({
        product: productNames,
        subProduct: planType,
      });

      const ProdGroupId = ProdGroupDoc?.productNo /* || 300000659806472; */
      const arc = totalARC + ipTotalArc;
      const otc = totalOTC + ipTotalOtc;

      const unitPrice = arc + otc;
      const tcv = otc + arc * contractPeriod;

      revenueItemMap.set(ProdGroupId, {
        ProdGroupId,
        UnitPrice: unitPrice,
        PricingModel_c: "Sify Price List",
        TCV_c: tcv,
        Quantity: 1,
      });

      if (valueAddedService?.length > 0) {
        let bundledArc = 0;
        let bundledOtc = 0;

        for (const plan of valueAddedService) {
          if (plan.serviceType === "bundled" || plan.serviceType === "managed") {
            bundledArc += plan.arc || 0;
            bundledOtc += plan.otc || 0;
          }
        }

        if (bundledArc > 0 || bundledOtc > 0) {
          const vasGroupDoc = await oscProductDetailsCollection.findOne({
            product: "MCPE",
          });

          const vasProdGroupId = vasGroupDoc?.productNo /* || 300000660038307; */
          const unitPrice = bundledArc + bundledOtc;
          const tcv = bundledOtc + bundledArc * contractPeriod;

          if (revenueItemMap.has(vasProdGroupId)) {
            const existing = revenueItemMap.get(vasProdGroupId);
            existing.Quantity += 1;
            existing.UnitPrice += unitPrice;
            existing.TCV_c += tcv;
          } else {
            revenueItemMap.set(vasProdGroupId, {
              ProdGroupId: vasProdGroupId,
              UnitPrice: unitPrice,
              PricingModel_c: "Sify Price List",
              TCV_c: tcv,
              Quantity: 1,
            });
          }
        }

        for (const plan of valueAddedService) {
          if (plan.serviceType !== "bundled" && plan.serviceType !== "managed") {
            if (plan.serviceType === "ddos") {
              const vasTypeDoc = await oscProductDetailsCollection.findOne({
                product: "DDoS",
              });

              const vasProdGroupId = vasTypeDoc?.productNo/*  || 300000660038307; */
              const arc = plan.arc || 0;
              const otc = plan.otc || 0;
              const unitPrice = arc + otc;
              const tcv = otc + arc * contractPeriod;

              if (revenueItemMap.has(vasProdGroupId)) {
                const existing = revenueItemMap.get(vasProdGroupId);
                existing.Quantity += 1;
                existing.UnitPrice += unitPrice;
                existing.TCV_c += tcv;
              } else {
                revenueItemMap.set(vasProdGroupId, {
                  ProdGroupId: vasProdGroupId,
                  UnitPrice: unitPrice,
                  TCV_c: tcv,
                  Quantity: 1,
                });
              }
            }
          }
        }
      }

      childRevenueItems = Array.from(revenueItemMap.values());
    }
    if (product === "p2ps") {
      const quote = await db.collection(collectionName).findOne({ reqId });
      if (!quote.length == 0) throw new Error("No location details found or quote is empty.");

      const revenueItemMap = new Map();

      const { aPointArc, bPointArc, aPointOtc, bPointOtc, towerpriceA_otc, towerpriceB_otc } = quote.price;
      const { serviceType, contractPeriod } = quote;
      //const { totalOtc,totalArc } = quote.price;
      const productNames = productTypeMap[product] || "unknown";

      console.log("serviceType", serviceType);
      console.log("ProdGroupDoc_quiry", {
        product: productNames,
        subProduct: serviceType,
      });

      const ProdGroupDoc = await oscProductDetailsCollection.findOne({
        product: productNames,
        subProduct: serviceType,
      });
      console.log("ProdGroupDoc==", ProdGroupDoc);

      const ProdGroupId = ProdGroupDoc?.productNo /* || 300000659806484; */
      const arc = aPointArc + bPointArc;
      const otc = aPointOtc + bPointOtc;

      const unitPrice = arc + otc + towerpriceA_otc + towerpriceB_otc;
      const tcv = arc * contractPeriod + otc

      revenueItemMap.set(ProdGroupId, {
        ProdGroupId,
        UnitPrice: unitPrice,
        TCV_c: tcv,
        Quantity: 1,
        PricingModel_c: "Sify Price List"
      });

      childRevenueItems = Array.from(revenueItemMap.values());
    }
    if (product === "cis") {
      let unitPrices = [];
      const quoteccdsDoc = await db.collection(collectionName).findOne({
        reqid: reqId,
      });

      console.log("quoteccdsDoc", quoteccdsDoc);

      if (quoteccdsDoc && quoteccdsDoc.totalARC !== undefined && quoteccdsDoc.totalARC !== null) {
        const price = quoteccdsDoc.totalARC;
        unitPrices.push(price);

        console.log(`Unit price found: ${price}`);
      } else {
        console.log("No unit price found or quoteccdsDoc is empty.");
      }
      console.log("Collected unit prices:", unitPrices);

      const revenueItemMap = new Map();

      const productNames = productTypeMap[product] || "unknown";

      const ProdGroupDoc = await oscProductDetailsCollection.findOne({
        product: productNames,
      });
      const ProdGroupId = ProdGroupDoc?.productNo /* || 300000659806476; */
      const unitPrice = unitPrices[0] || 0;
      const tcv = unitPrice;
      revenueItemMap.set(ProdGroupId, {
        ProdGroupId,
        UnitPrice: unitPrice,
        TCV_c: tcv,
        Quantity: 1,
        PricingModel_c: "Sify Price List"
      });

      childRevenueItems = Array.from(revenueItemMap.values());
    }
    if (product === "cloud") {
      const quoteccdsDoc = await db.collection(collectionName).findOne({
        reqid: reqId,
      });
      const revenueItemMap = new Map();
      const cloudProduct = [];

      const { contract_unit } = quoteccdsDoc;
      const instances = [...quoteccdsDoc.instance_vpi, ...quoteccdsDoc.instance_vpe, ...quoteccdsDoc.instance_gpu];

      instances.forEach((instance) => {
        if (instance.compute) cloudProduct.push(...instance.compute);
        if (instance.storage) cloudProduct.push(...instance.storage);
        if (instance.paas) cloudProduct.push(...instance.paas);
        if (instance.security) cloudProduct.push(...instance.security);
        if (instance.ms) cloudProduct.push(...instance.ms);
      });
      //console.log("instances", instances)

      cloudProduct.push(...quoteccdsDoc.sub_product_detail);
      const productNames = productTypeMap[product] || "unknown";

      const ProdGroupId = await oscProductDetailsCollection
        .find({
          lob: "Cloud Infinit",
        })
        .toArray();

      console.log("Cloud ProdGroupId", ProdGroupId);
      console.log("Cloud productNames", productNames);
      console.log("Cloud cloudProduct", cloudProduct);

      // for (const element of cloudProduct) {
      //   const matchedData = ProdGroupId.find((data) => {
      //     const isMatch = data.erpItemCode === (element.item_name || "CI-COMPUTE");
      //     if (isMatch) {
      //       console.log(data.erpItemCode, "===", element.item_name, data?.productNo);
      //     }
      //     return isMatch;
      //   });

      //   if (matchedData) {
      //     const productNo = matchedData?.productNo;

      //     const arc = element.annual_mrc * parseInt(element.unit);
      //     const otc = element.annual_otc;
      //     const unitPrice = Math.round(arc + otc);
      //     const tcv = Math.round(otc + arc * (contract_unit || 1));

      //     if (revenueItemMap.has(productNo)) {
      //       const existing = revenueItemMap.get(productNo);
      //       // existing.Quantity += 1;
      //       existing.UnitPrice += unitPrice;
      //       existing.TCV_c += tcv;
      //     } else {
      //       revenueItemMap.set(productNo, {
      //         ProdGroupId: productNo /* || 300000660038307 */,
      //         UnitPrice: unitPrice,
      //         TCV_c: tcv,
      //         Quantity: 1,
      //       });
      //     }
      //   }
      // }
      for (const element of cloudProduct) {
        if (!element?.item_name) {
          console.warn("Skipping element with no item_name:", element);
          continue;
        }

        const matchedData = ProdGroupId.find(
          (data) => data.erpItemCode === element.item_name
        );

        if (matchedData) {
          console.log(
            matchedData.erpItemCode,
            "===",
            element.item_name,
            matchedData?.productNo
          );

          const productNo = matchedData.productNo;

          const arc = (element.annual_mrc || 0) * parseInt(element.unit || 0);
          const otc = (element.annual_otc || 0) * parseInt(element.unit || 0);
          const unitPrice = Math.round(arc + otc);
          const tcv = Math.round(otc + arc * (contract_unit || 1));

          if (revenueItemMap.has(productNo)) {
            const existing = revenueItemMap.get(productNo);
            existing.UnitPrice += unitPrice;
            existing.TCV_c += tcv;
            existing.Quantity /* + */ = 1,
            /* existing. */PricingModel_c = "Sify Price List"
          } else {
            revenueItemMap.set(productNo, {
              ProdGroupId: productNo,
              UnitPrice: unitPrice,
              TCV_c: tcv,
              Quantity: 1,
              PricingModel_c: "Sify Price List",
            });
          }
        }
      }


      childRevenueItems = Array.from(revenueItemMap.values());
      //console.log("childRevenueItems",childRevenueItems)
    }
    if (product === "colo") {
      console.log("colo price update called")
      console.log("results in colo", results)
      const quote = await db.collection(collectionName).findOne({ reqId });
      const allPrices = [];

      const rackspaceDocs = results.rackspaceDocs || [];
      const addpowerDocs = results.addpowerDocs || [];
      const addons = results.addons || [];

      if (rackspaceDocs.length > 0) {
        const totalArc = rackspaceDocs.reduce((sum, r) => sum + (r.arc * (r.quantity || 1)), 0);
        const totalOtc = rackspaceDocs.reduce((sum, r) => sum + (r.otc || 0), 0);

        allPrices.push({ type: "Rackspace", totalArc, totalOtc });
      }

      /* if (addpowerDocs.length > 0) {
        const totalArc = addpowerDocs.reduce((sum, p) => sum + (p.arc * (p.quantity || 1)), 0);
        const totalOtc = addpowerDocs.reduce((sum, p) => sum + (p.otc || 0), 0);

        allPrices.push({ type: "Additional Power", totalArc, totalOtc });
      } */

      if (Array.isArray(addpowerDocs) && addpowerDocs.length > 0) {
        addpowerDocs.forEach(addpower => {
          const addpowerDocsTypes = [
            "Additional Power (Full Racks)",
            "Additional Power (Half Racks)",
            "Additional Power (Unit Space)",
          ]
          if (addpowerDocsTypes.includes(addpower.model)) {
            const totalArc = addpower.totalarc || addpower.totalArc || 0;
            const totalOtc = addpower.totalotc || addpower.totalOtc || 0;
            allPrices.push({ type: "Rackspace", totalArc, totalOtc });
          }
        });
      }

      if (Array.isArray(addons) && addons.length > 0) {
        addons.forEach(addon => {

          const additionalFeedList = [
            "Additional Power Feed",
            "Cage Services",
            "Fireproof Vault",
            "Inter Rack Cabling",
            "Remote Assistance",
            "Seating Space",
            "Security Services",
            "Static Transfer Switch",
            "Storage Area"
          ];

          if (additionalFeedList.includes(addon.addonName) || addon.addonName === "Cross Connects") {

            const totalArc = addon.totalArc || 0;
            const totalOtc = addon.totalOtc || 0;

            const type = additionalFeedList.includes(addon.addonName)
              ? "Addons"
              : "Cross Connects";

            allPrices.push({ type, totalArc, totalOtc });
          }
        });
      }
      /* if (addons.length > 0) {
        const totalArc = addons.reduce((sum, a) => sum + (a.totalArc || 0), 0);
        const totalOtc = addons.reduce((sum, a) => sum + (a.totalOtc || 0), 0);

        allPrices.push({ type: "Addons", totalArc, totalOtc });
      } */
      console.log("allPrices", allPrices);

      //let docs = await getquoteDetails(quote._id, db);
      /* let { ITEMS } = await erpOrders(quote._id, docs, db); */
      const revenueItemMap = new Map();

      for (const data of allPrices) {
        console.log("data====", data)
        //console.log("ITEMS", data.ITEM);

        /* const query = {
          erpItemCode: data.ITEM,
        };

        if (data.ITEM === "DC-CROSSCONNECT" && data.OPG_ATTRIBUTE1) {
          query.subProduct = data.OPG_ATTRIBUTE1;
        } */
        let query = {};
        let price;
        if (data.type === "Rackspace") {
          query = { product: "DC RackSpace" };
          price = data.totalArc + data.totalOtc;
        } else if (data.type === "Cross Connects") {
          query = { product: "DC CrossConnect" };
          price = data.totalArc + data.totalOtc;
        } else if (data.type === "Addons") {
          query = { product: "DC VAS" };
          price = data.totalArc + data.totalOtc;
        }
        const ProdGroupDoc = await oscProductDetailsCollection.findOne(query);

        const ProdGroupId = ProdGroupDoc?.productNo;
        console.log("ProdGroupId", query, ProdGroupId);
        /* const arc = parseInt(data.totalARC);
        const otc = parseInt(data.totalOTC);

        const unitPrice = arc + otc;
        const tcv = otc + arc * (data.CONTRACT_PERIOD || 1); */

        const noOfRacks =
          (results.rackspaceDocs?.length || 0) +
          (results.addpowerDocs?.length || 0) +
          (results.addons?.length || 0);

        const totalRackPower =
          (results.rackspaceDocs || []).reduce(
            (sum, rack) => sum + ((parseFloat(rack.powerRating) || 0) * (rack.quantity || 1)),
            0
          );
        const totalAddPower =
          (results.addpowerDocs || []).reduce(
            (sum, add) => sum + ((parseFloat(add.power) || 0) * (add.quantity || 1)),
            0
          );
        const totalAddonsPower =
          (results.addons || []).reduce(
            (sum, add) => sum + ((parseFloat(add.power) || 0) * (add.quantity || 1)),
            0
          );
        //const totalPowerKVA = totalRackPower + totalAddPower + totalAddonsPower;
        const totalPowerKVA = Math.round(totalRackPower + totalAddPower + totalAddonsPower);

        const date = new Date();
        date.setDate(date.getDate() + 10);
        const formattedDate = date.toISOString().split("T")[0];


        if (revenueItemMap.has(ProdGroupId)) {
          const existing = revenueItemMap.get(ProdGroupId);
          existing.Quantity /* + */ = 1;
          existing.UnitPrice += price;
          existing.TCV_c += price;

          PricingModel_c = "Sify Price List";
          DataCenterLocation_c = results.location;
          NoOfRacks_c = noOfRacks;
          TotalPowerDensityInKW_c = totalPowerKVA;
          RFSDate_c = formattedDate;
        } else {
          revenueItemMap.set(ProdGroupId, {
            ProdGroupId,
            UnitPrice: price,
            TCV_c: price,
            Quantity: /* data.QUANTITY */1,

            PricingModel_c: "Sify Price List",
            DataCenterLocation_c: results.location,
            NoOfRacks_c: noOfRacks,
            TotalPowerDensityInKW_c: totalPowerKVA,
            RFSDate_c: formattedDate
          });
        }
      }

      childRevenueItems = Array.from(revenueItemMap.values());
    }

    console.log(`ChildRevenue Items: ${opportunityNo}`, childRevenueItems);
    const relevantKeys = ["ProdGroupId", "UnitPrice", "TCV_c", "Quantity"];

    function getDifferencesByKeys(source, target) {
      return source.filter((obj1) => {
        const match = target.find((obj2) => obj2.ProdGroupId === obj1.ProdGroupId);
        if (!match) return true;

        return relevantKeys.some((key) => obj1[key] !== match[key]);
      });
    }

    const diffChildRevenue = getDifferencesByKeys(childRevenueItems, updateOpportunityPricePayload);
    console.log("Difference in ChildRevenue Items:", diffChildRevenue);

    const diffDeletedChildRevenue = getDifferencesByKeys(items, childRevenueItems);

    const revnIds = (updateOpportunityPricePayload.length === 0 ? items : diffDeletedChildRevenue).map((item) => item.RevnId);

    console.log("Difference in Deleted ChildRevenue Items:", diffDeletedChildRevenue);
    console.log("RevnIds to delete:", revnIds);

    if (diffChildRevenue.length > 0) {
      for (const payload of diffChildRevenue) {
        console.log("payload of price api", payload);
        const url = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}/child/ChildRevenue?onlyData=true&fields=OptyId,OptyNumber,RevnId,RevnNumber,UnitPrice,Quantity,ProdGroupId,ProdGroupName,TCV_c`;
        console.log("Before Oracle API", { url, payload });
        let response;
        try {
          response = await axios.post(url, payload, config1);
          console.log("Oracle API Success", { status: response.status, data: response.data });
        } catch (error) {
          console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
          try {
            await notifyDeveloper("Oracle API failed (Create ChildRevenue)", error, { url, opportunityNo, payload });
          } catch (ndErr) {
            console.error("notifyDeveloper error:", ndErr);
          }
          throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 1500));

        if (response.status !== 201) {
          throw `Unexpected status ${response.status} for ProdGroupId ${payload}`;
        }
      }
    }

    if (revnIds.length > 0) {
      for (const revnId of revnIds) {
        const url = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}/child/ChildRevenue/${revnId}`;
        console.log("Before Oracle API", { url, payload: null });
        let response;
        try {
          response = await axios.delete(url, config1);
          console.log("Oracle API Success", { status: response.status });
        } catch (error) {
          console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
          try {
            await notifyDeveloper("Oracle API failed (Delete ChildRevenue)", error, { url, opportunityNo, revnId });
          } catch (ndErr) {
            console.error("notifyDeveloper error:", ndErr);
          }
          throw error;
        }

        if (response.status !== 204) {
          throw `Unexpected status ${response.status} for RevnId ${revnId}`;
        }
      }
    }

    await networkDB.collection("opportunityDetails").updateOne(
      { reqId },
      {
        $set: {
          updateOpportunityPricePayload: childRevenueItems,
        },
      }
    );

    if (
      existingDocument &&
      !Object.prototype.hasOwnProperty.call(
        existingDocument,
        "opportunityOscStatus"
      )
    ) {
      try {
        const oscCreate = await this.createOpportunityStatus(
          existingDocument.opportunityId,
          existingDocument.opportunityNo || "",
          existingDocument.userType,
        );

        console.log("OSC Create Response:", oscCreate);
      } catch (error) {
        console.error("Error while creating OSC status:", error);
        try {
          await notifyDeveloper("createOpportunityStatus failed", error, { opportunityId: existingDocument.opportunityId, opportunityNo: existingDocument.opportunityNo });
        } catch (err) {
          console.error("notifyDeveloper error:", err);
        }
      }
    }

    res.send({
      status: "Success",
      message: "Opportunity updated successfully",
    });
  } catch (e) {
    console.log("Error in updateOpportunityPrice processing:", e);
    try {
      await notifyDeveloper("updateOpportunityPrice failed", e, { reqId, opportunityNo, product });
    } catch (err) {
      console.error("notifyDeveloper error:", err);
    }
    next(e);
  }
};
exports.opportunityUpdateDate = async (req, res) => {
  try {
    const { opportunityNo, date } = req.body;
    if (!opportunityNo) {
      return res.status(200).json({
        status: "Error",
        message: "opportunityNo and date are required",
      });
    }

    const databases = [
      { db: networkDB, collections: ["quoteccds", "quoteills", "quotempls", "quotegccs", "quotep2ps", "quotecis"] },
      { db: cloudDB, collections: ["quotes"] },
      { db: colocationDB, collections: ["colocations"] },
    ];
    // Loop through each database and its collections
    let opportunity;
    for (const database of databases) {
      for (const collectionName of database.collections) {
        const collection = database.db?.collection(collectionName);

        if (collection) {
          opportunity = await collection.findOne({ opportunityNo: String(opportunityNo) });

          if (opportunity) {
            console.log(`Opportunity found in collection: ${collectionName}`);
            console.log("PageTracker:", opportunity.pageTracker);
            break;
          }
        }
      }

      if (opportunity) {
        break;
      }
    }

    const todaydate = date || new Date().toISOString().split("T")[0];

    const opportunityDetails = await networkDB.collection("opportunityDetails").findOne({
      opportunityNo: opportunityNo,
    });

    const opportunityData = await networkDB.collection("opportunitydatas").findOne({
      salesStages: "02 - Proposal Generated",
      salesMethodName: opportunityDetails.type === "prospect" ? "Online Sales Process" : "Online Sales Process Expansion",
    });

    console.log("Opportunity Payload:", opportunityData);

    if (!opportunityData) {
      return res.status(500).send({
        status: "Error",
        message: "Sales Method and Stage data not found",
      });
    }

    const url = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;
    console.log("URL being called:", url);

    const payload = {
      XXSF_ProposalSubmissionDate_c: todaydate,
      SalesStageId: opportunityData.salesStagesId,
    };
    console.log("Payload for Oracle API:", payload);
    const username = process.env.OPP_USERNAME;
    const password = process.env.OPP_PASSWORD;
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    const headers = {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
      },
      timeout: REQUEST_TIMEOUT_MS,
    };

    console.log("Before Oracle API", { url, payload });
    let response;
    try {
      response = await axios.patch(url, payload, headers);
      console.log("Oracle API Success", { status: response.status, data: response.data });
    } catch (error) {
      console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
      try {
        await notifyDeveloper("Oracle API failed (Update ProposalSubmissionDate)", error, { url, opportunityNo, payload });
      } catch (ndErr) {
        console.error("notifyDeveloper error:", ndErr);
      }
      throw error;
    }

    console.log("Response from Oracle API:", response.data);
    console.log("Extracted opportunityNo:", response.data.OptyNumber);

    const updateResult = await networkDB.collection("opportunityDetails").updateOne(
      { opportunityNo: String(response.data.OptyNumber) }, // Ensure `opportunityNo` is treated as a string
      {
        $set: {
          ProposalSubmissionDate: response.data.XXSF_ProposalSubmissionDate_c,
          opportunityStatus: "Proposal Generated",
          //ProposalSubmissionDate: todaydate,
          pageTracker: opportunity.page_tracker || opportunity.pageTracker || opportunity.orderTrack,
        },
      },
      { upsert: true }
    );

    console.log("Database update result:2", updateResult);

    const result = await networkDB.collection("opportunityDetails").findOne({ opportunityNo: String(response.data.OptyNumber) });

    if (!result) {
      console.error("Opportunity data failed to update in the collection");
      console.log("Opportunity data failed to update in the collection");
    } else {
      console.log("Opportunity date update successful2:", result);

      if (
        result &&
        !Object.prototype.hasOwnProperty.call(
          result,
          "opportunityOscStatus"
        )
      ) {
        try {
          const oscCreate = await this.createOpportunityStatus(
            result.opportunityId,
            result.opportunityNo || "",
            result.userType,
          );

          console.log("OSC Create Response:", oscCreate);
        } catch (error) {
          console.error("Error while creating OSC status:", error);
          try {
            await notifyDeveloper("createOpportunityStatus failed (opportunityUpdateDate)", error, { opportunityId: result.opportunityId, opportunityNo: result.opportunityNo });
          } catch (err) {
            console.error("notifyDeveloper error:", err);
          }
        }
      }

      const oscUpdateResponse = await this.oscStatusUpdate(
        result.opportunityId,
        result.OrderHeaderId || "",
        result.opportunityNo,
        result.userType,
        result.updateOpportunityPricePayload || [],
        false
      );

      console.log("OSC Response:", oscUpdateResponse);

    }
    //res.status(200).send(response.data);

    res.status(200).send({
      status: "Success",
      message: "Opportunity updated successfully",
      data: result,
    });
  } catch (error) {
    console.error("Error updating opportunity in Oracle API:", error.response ? error.response.data : error.message);
    try {
      await notifyDeveloper("opportunityUpdateDate failed", error, { opportunityNo: (req && req.body && req.body.opportunityNo) || null });
    } catch (err) {
      console.error("notifyDeveloper error:", err);
    }
    res.status(error.response ? error.response.status : 200).send({
      error: "Failed to update opportunity date",
      message: error.response ? error.response.data : error.message,
    });
  }
};
exports.opportunityUpdate = async (req, res) => {
  try {
    const { opportunityNo, poNumber, fileName, poDocumentUrl, poDate, poValue, contractPeriod, attachmentType } = req.body;
    if (!opportunityNo || !poNumber) {
      return res.status(200).json({
        status: "Error",
        message: "opportunityNo and poNumber are required",
      });
    }
    //const { onlyData, fields } = req.query;
    const opportunityDetails = await networkDB.collection("opportunityDetails").findOne({
      opportunityNo: opportunityNo,
    });

    const oscUpdateResponse = await this.oscStatusUpdate(
      opportunityDetails.opportunityId,
      opportunityDetails.OrderHeaderId || "",
      opportunityDetails.opportunityNo,
      opportunityDetails.userType,
      opportunityDetails.updateOpportunityPricePayload || [],
      poInHand = true,
    );

    console.log("OSC Response:", oscUpdateResponse);


    const opportunityData = await networkDB.collection("opportunitydatas").findOne({
      salesStages: "03 - PO In Hand",
      salesMethodName: opportunityDetails.type === "prospect" ? "Online Sales Process" : "Online Sales Process Expansion",
    });

    console.log("opportunitydatasDB", opportunityData);

    if (!opportunityData) {
      return res.status(500).send({
        status: "Error",
        message: "Sales Method and Stage data not found",
      });
    }

    console.log("Opportunity Payload:", opportunityData);

    console.log("Received PO Document URL:", {
      opportunityNo,
      fileName,
      poDocumentUrl
    });

    if (fileName && poDocumentUrl) {
      try {
        await axios.post(
          `${process.env.BASE_URL}/onesify/channelPartner/common/postPoDoc`,
          {
            opportunityNo,
            fileName,
            poDocumentUrl
          }
        );
      } catch (error) {
        console.error("Error in posting PO doc:", error.response?.data || error.message);
      }
    } else {
      console.log("Skipping PO Doc API - fileName or poDocumentUrl missing");
    }


    const url = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;
    console.log("URL being called:", url);

    const payload = {
      PONumber_c: poNumber,
      PODate_c: poDate,
      POValue_c: poValue,
      ContractPeriod_c: "1 Year",
      AttachmentType_c: "Feasbility Report",
      SalesStageId: opportunityData.salesStagesId,
    };
    console.log("payload 3update API", payload);
    const username = process.env.OPP_USERNAME;
    const password = process.env.OPP_PASSWORD;
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    const headers = {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
      },
      timeout: REQUEST_TIMEOUT_MS,
    };

    console.log("Before Oracle API", { url, payload });
    let response;
    try {
      response = await axios.patch(url, payload, headers);
      console.log("Oracle API Success", { status: response.status, data: response.data });
    } catch (error) {
      console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
      try {
        await notifyDeveloper("Oracle API failed (PO Update)", error, { url, opportunityNo, payload });
      } catch (ndErr) {
        console.error("notifyDeveloper error:", ndErr);
      }
      throw error;
    }
    //console.log("response3",response)
    const updateResult = await networkDB.collection("opportunityDetails").updateOne(
      { opportunityNo: String(response.data.OptyNumber) },
      {
        $set: {
          poRefNo: response.data.PONumber_c,
          poDate: response.data.PODate_c,
          totalARC: response.data.POValue_c,
          opportunityStatus: "PO in Hand",
        },
      },
      { upsert: true }
    );
    console.log("Oracle API Response Fields3:", {
      PONumber: response.data.PONumber_c,
      PODate: response.data.PODate_c,
      POValue: response.data.POValue_c,
    });

    console.log("Database update result3:", updateResult);
    const result = await networkDB.collection("opportunityDetails").findOne({ opportunityNo: String(response.data.OptyNumber) });

    if (!result) {
      console.error("Opportunity data failed to update in the collection");
      console.log("Opportunity data failed to update in the collection");
    } else {
      console.log("Opportunity date update successful3:", result);
      quoteValueMail({ reqId: result.reqId });
    }

    res.status(200).send({
      status: "Success",
      message: "Opportunity updated successfully",
      data: result,
    });

    // Handle query parameter filtering
    /*  if (onlyData === "true" && fields) {
      const selectedFields = fields.split(",");
      const filteredData = selectedFields.reduce((acc, field) => {
        if (response.data[field] !== undefined)
          acc[field] = response.data[field];
        return acc;
      }, {});
      res.status(200).send(filteredData);
    } else {
      res.status(200).send(response.data);
    } */
  } catch (error) {
    console.error("Error updating opportunity in Oracle API:", error.response ? error.response.data : error.message);
    try {
      await notifyDeveloper("opportunityUpdate failed", error, { opportunityNo: (req && req.body && req.body.opportunityNo) || null, poNumber: (req && req.body && req.body.poNumber) || null });
    } catch (err) {
      console.error("notifyDeveloper error:", err);
    }
    res.status(error.response ? error.response.status : 500).send({
      error: "Failed to update opportunity data",
      message: error.response ? error.response.data : error.message,
    });
  }
};
exports.update_status = async (req, res, next) => {
  try {
    const { StatusCode, reason, optyStatus, primaryReason, opportunityNo } = req.body;
    const payload = {
      StatusCode: StatusCode,
      ReasonWonLostCode: reason,
      OptyStatus_c: optyStatus,
      PrimaryReason_c: primaryReason,
    };
    const username = process.env.OPP_USERNAME;
    const password = process.env.OPP_PASSWORD;
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    const thirdPartyApiUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;
    const headers = {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
      },
      timeout: REQUEST_TIMEOUT_MS,
    };

    console.log("Before Oracle API", { url: thirdPartyApiUrl, payload });
    let response;
    try {
      response = await axios.patch(thirdPartyApiUrl, payload, headers);
      console.log("Oracle API Success", { status: response.status, data: response.data });
    } catch (error) {
      console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
      try {
        await notifyDeveloper("Oracle API failed (update_status)", error, { url: thirdPartyApiUrl, opportunityNo, payload });
      } catch (ndErr) {
        console.error("notifyDeveloper error:", ndErr);
      }
      throw error;
    }

    console.log("Payload Sent to oarcle API:", payload);
    res.status(200).send({ message: "Opportunity updated successfully", data: response.data });
  } catch (error) {
    console.error("Error:", error.message || error);
    try {
      await notifyDeveloper("update_status failed", error, { body: (req && req.body) || null });
    } catch (err) {
      console.error("notifyDeveloper error:", err);
    }
    res.status(500).send({ error: error.response?.data || "An error occurred" });
  }
};
exports.opportunityCancel = async (req, res) => {
  try {
    console.log("[opportunityCancel] API Payload:", req.body);
    const { opportunityNo, statusCode, primaryReason, competitorName } = req.body;
    if (!opportunityNo || !statusCode || !primaryReason) {
      return res.status(200).json({
        status: "Error",
        message: "opportunityNo, statusCode and primaryReason are required",
      });
    }
    const opportunityDetails = await networkDB.collection("opportunityDetails").findOne({
      opportunityNo: opportunityNo,
    });

    if (!opportunityDetails) {
      return res.status(404).json({
        status: "Error",
        message: "Opportunity not found",
      });
    }

    const currentStage = opportunityDetails.opportunityStatus;
    const allowedStages = ["Qualified Lead", "Proposal Generated"];

    console.log("OptNo and currentStage:", opportunityNo, currentStage);

    if (!allowedStages.includes(currentStage)) {
      return res.status(200).json({
        status: "Error",
        message: `Cancellation not allowed after Proposal Generated stage. Current stage: ${currentStage}`,
      });
    }

    const statusTypeDoc = await networkDB.collection("cancellation_status_types").findOne({
      status: statusCode
    });

    console.log("statusTypeDoc:", statusTypeDoc);

    if (!statusTypeDoc) {
      return res.status(200).json({
        status: "Error",
        message: `Invalid statusCode: ${statusCode}. Not found in configuration.`,
      });
    }

    if (!statusTypeDoc.reasons.includes(primaryReason)) {
      return res.status(200).json({
        status: "Error",
        message: `Invalid primaryReason for status ${statusCode}`,
      });
    }

    if (statusCode === "LOST" && primaryReason == "RELATIONSHIP" && !competitorName) {
      return res.status(200).json({
        status: "Error",
        message: "competitorName is required when status is LOST",
      });
    }

    const payload = {
      StatusCode: statusCode,
      PrimaryReason_c: primaryReason,
      ReasonWonLostCode: primaryReason,
    };

    if (statusCode === "LOST" && primaryReason === "RELATIONSHIP") {
      payload.CompetitorName_c = competitorName;
    }

    const username = process.env.OPP_USERNAME;
    const password = process.env.OPP_PASSWORD;
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    const url = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;

    const headers = {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
      },
      timeout: REQUEST_TIMEOUT_MS,
    };

    console.log("Before Oracle API", { url, payload });
    let response;
    try {
      response = await axios.patch(url, payload, headers);
      console.log("Oracle API Success", { status: response.status, data: response.data });
    } catch (error) {
      console.error("Oracle API Error", { message: error.message, status: error.response?.status, data: error.response?.data });
      try {
        await notifyDeveloper("Oracle API failed (opportunityCancel)", error, { url, opportunityNo, payload });
      } catch (ndErr) {
        console.error("notifyDeveloper error:", ndErr);
      }
      throw error;
    }

    await networkDB.collection("opportunityDetails").updateOne(
      { opportunityNo: String(opportunityNo) },
      {
        $set: {
          statusCode: statusCode,
          opportunityStatus: "Cancelled",
          cancelReason: primaryReason,
          competitorName: competitorName || null,
          updatedDate: new Date(),
        },
      },
      { upsert: true }
    );

    const result = await networkDB.collection("opportunityDetails").findOne({
      opportunityNo: String(opportunityNo),
    });

    res.status(200).send({
      status: "Success",
      message: "Opportunity cancelled successfully",
      data: result,
    });

  } catch (error) {
    console.error(
      "Error cancelling opportunity:",
      error.response ? error.response.data : error.message
    );

    try {
      await notifyDeveloper("opportunityCancel failed", error, { body: (req && req.body) || null });
    } catch (err) {
      console.error("notifyDeveloper error:", err);
    }

    res.status(error.response ? error.response.status : 500).send({
      status: "Error",
      message: error.response ? error.response.data : error.message,
    });
  }
};
exports.getCancellationTypes = async (req, res) => {
  try {
    const statusTypes = await networkDB
      .collection("cancellation_status_types")
      .find({})
      .project({ _id: 0 })
      .toArray();

    if (!statusTypes || statusTypes.length === 0) {
      return res.status(404).json({
        status: "Error",
        message: "No cancellation status types found in the database.",
      });
    }
    res.status(200).json({
      status: "Success",
      count: statusTypes.length,
      data: statusTypes,
    });
  } catch (error) {
    console.error("Error fetching cancellation types:", error.message);
    res.status(500).json({
      status: "Error",
      message: "Internal Server Error",
    });
  }
};

// exports.opportunityUpdatePodate = async (req, res) => {
//   const { opportunityNo, poDate } = req.body;
//   const opportunityData = await db.collection("opportunitydatas").findOne({
//     salesStages: "02 - Proposal Generated",
//   });
//   console.log("Opportunity Payload:", opportunityData);
//   if (!opportunityData) {
//     return res.status(500).send({
//       status: "Error",
//       message: "Sales Method and Stage data not found",
//     });
//   }
//   const url = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;
//   console.log("URL being called:", url);
//   const payload = {
//     PODate_c: poDate,
//     SalesStageId: opportunityData.salesStagesId,
//   };
//   try {
//     const response = await axios.get(
//       url,
//       /* payload, */
//       {
//         /* auth: {
//           username: "onesify@sifycorp.com",
//           password: "Onesify@123",
//         }, */
//         headers: {
//           "Content-Type": "application/json",
//           Authorization:
//             "Basic " +
//             Buffer.from("onesify@sifycorp.com:Onesify@123").toString("base64"),
//         },
//       }
//     );
//     res.status(200).send(response.data);
//   } catch (error) {
//     console.error(
//       "Error updating opportunity in Oracle API:",
//       error.response ? error.response.data : error.message
//     );
//     res.status(error.response ? error.response.status : 500).send({
//       error: "Failed to update opportunity data",
//       message: error.response ? error.response.data : error.message,
//     });
//   }
// };

// exports.opportunityUpdate = async (req, res) => {
//   const { opportunityNo, poDate, poNumber, poValue, contractPeriod, attachmentType } = req.body;
//   const { onlyData, fields } = req.query;
//   const opportunityData = await db.collection("opportunitydatas").findOne({
//     salesStages: "03 - PO In Hand",
//   });
//   console.log("Opportunity Payload:", opportunityData);
//   if (!opportunityData) {
//     return res.status(500).send({
//       status: "Error",
//       message: "Sales Method and Stage data not found",
//     });
//   }
//   const url = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/opportunities/${opportunityNo}`;
//   console.log("URL being called:", url);
//   const payload = {
//     PONumber_c: poNumber || "321",
//     PODate_c: poDate || "2024-09-27",
//     POValue_c: poValue || "2000",
//     ContractPeriod_c: contractPeriod || "1 Month",
//     AttachmentType_c: attachmentType || "Feasibility Report",
//     SalesStageId: opportunityData.salesStagesId,
//   };
//   try {
//     const response = await axios.get(
//       url,
//       /* payload, */
//       {
//         headers: {
//           "Content-Type": "application/json",
//           Authorization:
//             "Basic " + Buffer.from("onesify@sifycorp.com:Onesify@123").toString("base64"),
//         },
//       }
//     );
//     //res.status(200).send(response.data);

//     // Handle query parameter filtering
//     if (onlyData === "true" && fields) {
//       const selectedFields = fields.split(',');
//       const filteredData = selectedFields.reduce((acc, field) => {
//         if (response.data[field] !== undefined) acc[field] = response.data[field];
//         return acc;
//       }, {});
//       res.status(200).send(filteredData);
//     } else {
//       res.status(200).send(response.data);
//     }
//   } catch (error) {
//     console.error(
//       "Error updating opportunity in Oracle API:",
//       error.response ? error.response.data : error.message
//     );
//     res.status(error.response ? error.response.status : 500).send({
//       error: "Failed to update opportunity data",
//       message: error.response ? error.response.data : error.message,
//     });
//   }
// };

exports.get_year_data = async (req, res) => {
  try {
    const yearlyData = await db
      .collection("yearcollection")
      .find({}, { projection: { _id: 0 } })
      .toArray();

    res.send({
      Status: "Success",
      data: yearlyData,
    });
  } catch (error) {
    console.error("Error fetching yearly data:", error);
    res.send({
      Status: "Error",
      message: "Failed to fetch yearly data",
    });
  }
};

async function quoteValueMail({ reqId }) {
  console.log("send quoteValueMail called with:", { reqId });
  try {
    const { send_mail } = require("./user");
    let toArray = [];
    let ccArray = [];
    let bccArray = ["kiran.sudharsan@sifycorp.com", "anandhkstinfotech@gmail.com"];
    let attachment = null;
    //let toArray = process.env.MAIL_PLACEDTO?.split(",") || [];
    const quote = await networkDB.collection("opportunityDetails").findOne({ reqId });
    console.log("quote", quote)
    const revenueItems = quote.updateOpportunityPricePayload || [];

    const TCV = revenueItems.reduce((sum, item) => sum + (item.TCV_c || 0), 0);
    const ACV = revenueItems.reduce((sum, item) => sum + (item.UnitPrice || 0), 0);

    console.log("revenueItems", revenueItems)

    const usermail = await loginDB
      .collection("users")
      .findOne({ _id: new mongoose.Types.ObjectId(quote.createdBy) });

    const firstName = usermail?.firstName || "";
    const lastName = usermail?.lastName || "";

    const accounManager = await loginDB.collection("companies").find({ companyName: quote.companyName }).toArray();
    console.log("accounManager", accounManager);
    let accountManager_name = accounManager[0]?.accountManager_name || "";
    console.log("accountManager_name", accountManager_name);
    let accountManagerEmail = accounManager[0]?.accountManager_email || "";
    console.log("accountManagerEmail", accountManagerEmail);


    console.log("usermail", usermail)
    // let toArray = process.env.PLACED_MAILTO
    //   ? process.env.PLACED_MAILTO.split(",").map(m => m.trim())
    //   : [];

    if (usermail?.email && !toArray.includes(usermail.email)) {
      toArray.push(usermail.email);
    }

    if (accountManagerEmail && !toArray.includes(accountManagerEmail)) {
      toArray.push(accountManagerEmail);
    }

    // let ccArray = process.env.PLACED_MAILCC
    //   ? process.env.PLACED_MAILCC.split(",").map(m => m.trim())
    //   : [];

    toArray = [...new Set(toArray)];
    ccArray = [...new Set(ccArray)];
    bccArray = [...new Set(bccArray)];

    console.log("toArray =", toArray);
    console.log("ccArray =", ccArray);
    console.log("bccArray =", bccArray);


    /* const pdfData = await downloadAndSavePDF(reqID);
    console.log("PDF downloaded:", pdfData.length, "bytes"); */

    const subject = `${quote.product} Order TCV - ACV for (Request ID: ${reqId})`;
    const currentYear = new Date().getFullYear();

    const html = `
                <html>
                  <head>
                    <meta charset="utf-8" />
                    <meta name="viewport" content="width=device-width, initial-scale=1" />
                  </head>

                  <body style="font-family: Arial, sans-serif; font-size: 14px; color: #000; margin: 0; padding: 0; background-color: #ffffff;">
                    <div style="max-width: 800px; margin: auto; padding: 20px; border: 1px solid #e0e0e0; background-color: #ffffff;">

                      <!-- Logo -->
                      <div style="text-align: right; margin-bottom: 20px;">
                        <img
                          src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png"
                          alt="Sify Technologies"
                          style="max-width: 180px; height: auto;"
                        />
                      </div>

                      <!-- Greeting -->
                     <p>Dear ${firstName} ${lastName} ${accountManager_name ? "and " + accountManager_name : ""},</p>


                      <p>
                        Greetings from <strong style="color:#0E3346;">Sify Technologies Limited</strong>.
                      </p>

                      <p>
                        We are pleased to inform you that your <strong>${quote.product} service order</strong>
                        has been successfully registered in our system.
                      </p>

                      <!-- Details Table -->
                      <table cellpadding="8" cellspacing="0" border="1"
                        style="border-collapse: collapse; margin: 15px 0; width: 100%; border-color: #dcdcdc;">
                        <tr style="background-color:#f7f9fa;">
                          <td><strong>Request ID</strong></td>
                          <td>${reqId}</td>
                        </tr>

                        <tr style="background-color:#f7f9fa;">
                          <td><strong>TCV</strong></td>
                          <td>${TCV}</td>
                        </tr>
                        <tr>
                          <td><strong>ACV</strong></td>
                          <td>${ACV}</td>
                        </tr>
                      </table>

                      <p>
                        If you have any questions or require further assistance, please feel free
                        to reach out to your Account Manager or reply to this email.
                      </p>

                      <br />

                      <!-- Signature -->
                      <p>
                        Best Regards,<br />
                        <strong>Team OneSify</strong><br />
                        Sify Technologies
                      </p>

                      <hr style="border: none; border-top: 1px solid #ddd; margin: 20px 0;" />

                      <!-- Footer -->
                      <p style="font-size: 12px; color: #555;">
                        © ${currentYear} Sify Technologies Limited. All Rights Reserved.
                      </p>

                    </div>
                  </body>
                </html>
                `;


    await send_mail(toArray, ccArray, subject, html, attachment, bccArray);
    console.log("Booking mail sent successfully for Request ID:", reqId);
  } catch (error) {
    console.log("Error sending mail:", error);
  }
}

async function notifyDeveloper(subjectSuffix, error, context = {}) {
  try {
    const { send_mail } = require("./user");
    const toList = (process.env.DEVELOPER_MAIL || "anandhkstinfotech@gmail.com").split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (toList.length === 0) {
      console.warn("DEVELOPER_MAIL not configured - cannot send notification");
      return;
    }

    const subject = `[Alert] ${subjectSuffix}`;
    pruneDeveloperNotifications();

    const notificationKey = `${subjectSuffix}|${error?.message || String(error)}|${JSON.stringify(context)}`;
    const notificationTime = Date.now();
    const lastNotificationTime = sentDeveloperNotifications.get(notificationKey);
    if (lastNotificationTime && notificationTime - lastNotificationTime < NOTIFY_DEDUPE_TTL_MS) {
      console.log("Skipping duplicate developer notification:", subjectSuffix);
      return;
    }
    sentDeveloperNotifications.set(notificationKey, notificationTime);

    // Extract meaningful error details
    let errorDetails = error?.message || String(error);
    let responseData = null;

    // If this is an Axios error with a response, extract the response data
    if (error?.response?.data) {
      responseData = error.response.data;
      // If response data contains a message, include it in error details
      if (typeof responseData === 'object' && responseData.message) {
        errorDetails = `${errorDetails} - ${responseData.message}`;
      }
    }

    const html = `
      <div style="font-family: Arial, sans-serif; font-size:14px;color:#111">
        <h3>${subject}</h3>
        <p><strong>Time:</strong> ${new Date().toISOString()}</p>
        <p><strong>Error:</strong> ${errorDetails}</p>
        ${error?.response ? `<p><strong>HTTP Status:</strong> ${error.response.status}</p>` : ''}
        ${responseData ? `<p><strong>Response Data:</strong></p>
        <pre style="white-space:pre-wrap;background:#f6f6f6;padding:10px;border-radius:4px;">${JSON.stringify(
      responseData,
      null,
      2
    )}</pre>` : ''}
        <pre style="white-space:pre-wrap;background:#f6f6f6;padding:10px;border-radius:4px;">${error?.stack || "no stack"
      }</pre>
        <p><strong>Context:</strong></p>
        <pre style="white-space:pre-wrap;background:#f6f6f6;padding:10px;border-radius:4px;">${JSON.stringify(
        context,
        null,
        2
      )}</pre>
      </div>
    `;

    await send_mail(toList, [], subject, html, null, []);
  } catch (notifyErr) {
    console.error("Failed to send developer notification:", notifyErr);
  }
}

exports.customerInvoiceSendMail = async (req, res) => {
  try {
    const { send_mail } = require("./user");
    const {
      customerCode,
      customerName,
      invoiceNo,
      downloadUrl,
      to,
      cc
    } = req.body;

    if (!customerCode || !downloadUrl || !to) {
      return res.status(400).json({
        status: "Error",
        message: "customerCode, downloadUrl and toEmail are required",
      });
    }

    const companyRecord = await loginDB.collection("companies").findOne({ ebsaccountNo: customerCode });
    console.log("companyRecord", companyRecord);




    let toArray = [];
    let ccArray = [];
    let bccArray = [];

    if (Array.isArray(to)) {
      toArray = to.map((item) => item.mail);
    } else if (to?.mail) {
      toArray.push(to.mail);
    }

    if (Array.isArray(cc)) {
      ccArray = cc.map((item) => item.mail || item);
    } else if (cc?.mail) {
      ccArray.push(cc.mail);
    }

    console.log("TO", toArray);
    console.log("CC", ccArray);

    const response = await axios.get(downloadUrl, {
      responseType: "arraybuffer",
    });

    const pdfBuffer = Buffer.from(response.data, "binary");

    const subject = `Invoice - ${invoiceNo} | ${customerName}`;
    const currentYear = new Date().getFullYear();

    const html = `
              <html>
                <head>
                  <meta charset="utf-8" />
                  <meta name="viewport" content="width=device-width, initial-scale=1" />
                </head>

                <body style="font-family: Arial, sans-serif; font-size: 14px; color: #000; margin: 0; padding: 0; background-color: #ffffff;">
                  <div style="max-width: 800px; margin: auto; padding: 20px; border: 1px solid #e0e0e0; background-color: #ffffff;">

                    <!-- Logo -->
                    <div style="text-align: right; margin-bottom: 20px;">
                      <img
                        src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png"
                        alt="Sify Technologies"
                        style="max-width: 180px; height: auto;"
                      />
                    </div>

                    <!-- Greeting -->
                    <p>Dear Customer ${customerName},</p>

                    <p>
                      Greetings from <strong style="color:#0E3346;">Sify Technologies Limited</strong>.
                    </p>

                    <p>
                      This document shared by ${req.firstName} ${req.lastName} and ${companyRecord.accountManager_name}.
                    </p>

                    <p>
                      Please find attached the invoice details for your reference.
                    </p>

                    <!-- Invoice Details Table -->
                    <table cellpadding="8" cellspacing="0" border="1"
                      style="border-collapse: collapse; margin: 15px 0; width: 100%; border-color: #dcdcdc;">

                      <tr style="background-color:#f7f9fa;">
                        <td><strong>Customer Code</strong></td>
                        <td>${customerCode}</td>
                      </tr>

                      <tr>
                        <td><strong>Customer Name</strong></td>
                        <td>${customerName}</td>
                      </tr>

                      <tr style="background-color:#f7f9fa;">
                        <td><strong>Invoice Number</strong></td>
                        <td>${invoiceNo}</td>
                      </tr>

                    </table>

                    <br />

                    <!-- Signature -->
                    <p>
                      Best Regards,<br />
                      Sify Technologies Limited
                    </p>

                    <hr style="border: none; border-top: 1px solid #ddd; margin: 20px 0;" />

                    <!-- Footer -->
                    <p style="font-size: 12px; color: #555;">
                      © ${currentYear} Sify Technologies Limited. All Rights Reserved.
                    </p>

                  </div>
                </body>
              </html>
`;
    const attachment = {
      filename: `Invoice_${invoiceNo}.pdf`,
      content: pdfBuffer,
      contentType: "application/pdf",
    };
    console.log("send_mail attachment", attachment)
    await send_mail(toArray, ccArray, subject, html, attachment, bccArray);

    return res.json({
      status: "Success",
      message: "Invoice downloaded and sent successfully",
    });

  } catch (error) {
    console.error("Error sending invoice:", error);
    return res.status(500).json({
      status: "Error",
      message: "Failed to process invoice",
    });
  }
};
