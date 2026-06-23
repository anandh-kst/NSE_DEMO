const logger = require("../config/winston");
const oracledb = require("oracledb");
//const { db, networkDB } = require("../db_config");
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const errorMail = require("./p2pQuotes");

//const Quote = require("../model/quote");
const fs = require("fs");
const Common = require("../common");
const ExcelJS = require("exceljs");
const moment = require("moment");
const nodemailer = require("nodemailer");
//const newQuote = require("../model/newQuote");
//const modifyQuote = require("../model/newP2PQuote");

const dbConfig = {
  user: process.env.ORACAL_USERNAME,
  password: process.env.ORACAL_PASSWORD,
  connectString: process.env.ORACAL_CONNECTIONSTRING,
};

exports.broker_list = async (req, res, next) => {
  const { limit, page, searchKeyword } = req.body;
  try {
    const searchKeywordFilter = () => {
      if (searchKeyword) {
        return `AND (account_number LIKE '%${searchKeyword}%' OR UPPER(customer_name) LIKE '%${searchKeyword.toUpperCase()}%')`;
      }
      return "";
    };

    let offset = (page - 1) * limit;
    const oracalDb = await oracledb.getConnection(dbConfig);
    // let brokerList = `SELECT
    //     DISTINCT CUSTOMER_CODE AS "customerCode",
    //     REPLACE(CUSTOMER_NAME,'-NSE','') AS "customerName",
    //     HO_MINOR AS "location"
    // FROM
    //     SIFY_CONSOL_LINK_INV_V@BI2APPS
    // WHERE
    //     CUSTOMER_NAME LIKE '%NSE%'
    //     ${searchKeywordFilter()}`;
    let brokerList = `select 
    distinct account_number AS "customerCode",
    REPLACE(customer_name,'-NSE','') AS "customerName"
    from 
    apps.sify_cpq_cust_address_v@BI2APPS 
    where  
    CUSTOMER_NAME like '%NSE%'
    ${searchKeywordFilter()}`;

    console.log(brokerList);

    // if (!searchKeyword) {
    brokerList += ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    // }
    const result = await oracalDb.execute(brokerList, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const brokerListDetails = result.rows;

    const totalCountQuery = `
    SELECT COUNT(distinct account_number) AS total
    from   apps.sify_cpq_cust_address_v@BI2APPS
    where  CUSTOMER_NAME like '%NSE%'
    ${searchKeywordFilter()}`;

    const totalCountResult = await oracalDb.execute(totalCountQuery);
    const total = totalCountResult.rows[0][0];

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({
      status: "Success",
      page,
      limit,
      total,
      data: brokerListDetails,
    });
  } catch (error) {
    console.log(error)
    return res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later",
    });
  }
};
exports.inventory_count = async (req, res, next) => {
  const { ebsAccountNo } = req.body;
  try {
    const db = await oracledb.getConnection(dbConfig);
    const inventory = `SELECT 
    CUSTOMER_CODE AS "customerCode",
    COUNT(LINK_ID) AS "count"
FROM   
    SIFY_CONSOL_LINK_INV_V@BI2APPS
WHERE  
    CUSTOMER_NAME LIKE '%NSE%' 
    AND CUSTOMER_CODE = '${ebsAccountNo}' 
    AND OPG_CONTEXT = 'Managed NOC' 
GROUP BY 
    CUSTOMER_CODE   
    `;
    const result = await db.execute(inventory, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const totalCountQuery = `
          SELECT COUNT(*) AS total
          FROM (
              SELECT DISTINCT link_id, link_type, product_type, bandwidth, uom, last_mile_type, site_code, contract_end_date, ship_to_id, ship_to_address, corresponding_hub_point_id, parent_link_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS a
              WHERE product_type = 'OTHER-ISP' AND ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point A' AND customer_code = ${ebsAccountNo}
          ) uv
          INNER JOIN (
              SELECT DISTINCT link_id, ship_to_id, ship_to_address, corresponding_hub_point_id
              FROM APPS.sify_consol_link_inv_V@BI2APPS
              WHERE product_type = 'OTHER-ISP' AND ORDERED_CODE='OTHER-ISP-RC'AND hub_spoke_point = 'Point B' AND customer_code = ${ebsAccountNo}
          ) anu ON uv.corresponding_hub_point_id = anu.link_id
      `;
    const resultModify = await db.execute(totalCountQuery, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const countDetails = result.rows;
    const modifycount = resultModify.rows[0].TOTAL;
    const migrateCount = await Quote.countDocuments({
      ebsAccountNo: ebsAccountNo,
      isActive: true,
    });
    const newCount = await NewQuote.countDocuments({
      ebsAccountNo: ebsAccountNo,
      isActive: true,
    });
    const modifyCount = await NewP2PQuote.countDocuments({
      ebsAccountNo: ebsAccountNo,
      isActive: true,
    });

    res.send({
      status: "Success",
      count: countDetails,
      newordercount: newCount + modifyCount,
      migratedcount: migrateCount,
      modifycount,
    });
  } catch (error) {
    console.log(error)
    return res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later",
    });
  }
};
exports.list_inventory = async (req, res, next) => {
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
    let list = `select
        LINK_ID AS "linkID",
        LINK_ID AS "linkId",
        HO_MINOR AS "location",
        SITE_CODE AS "siteCode",
        OPG_CONTEXT AS "managedServices",
        CONTRACT_END_DATE AS "expiresOn"
from   SIFY_CONSOL_LINK_INV_V@BI2APPS
where  CUSTOMER_NAME like '%NSE%'
and   customer_code = ${ebsAccountNo}
and OPG_CONTEXT = 'Managed NOC' 
${endDateFilter()}
   ${searchKeywordFilter()}`;
    if (!searchKeyword) {
      list += ` OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
    }
    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    const totalCountQuery = `
        SELECT COUNT(*) AS total
        FROM SIFY_CONSOL_LINK_INV_V@BI2APPS
        where  CUSTOMER_NAME like '%NSE%'
        and   customer_code = ${ebsAccountNo}
        and OPG_CONTEXT = 'Managed NOC'
        ${searchKeywordFilter()}`;

    const totalCountResult = await oracalDb.execute(totalCountQuery);
    const total = totalCountResult.rows[0][0];

    const data1 = await Promise.all(
      listinventory.map(async (data, index) => {
        try {
          const provider = await db
            .collection("memberlinks")
            .find({
              customerCode: parseInt(ebsAccountNo),
              sifyLinkIdManagedServices: parseInt(data.linkID),
            })
            .project({ _id: 0, serviceProvider: 1 })
            .toArray();
          if (provider.length > 0) {
            const value = {
              ...listinventory[index],
              provider: provider[0]?.serviceProvider,
            };
            return value;
          } else {
            console.log(`Document with linkID ${data.linkID} not found.`);
            const value = {
              ...listinventory[index],
              provider: "-",
            };
            return value;
          }
        } catch (error) {
          console.error("Error:", error);
          throw error;
        }
      })
    );

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", page, limit, total, data: data1 });
  } catch (error) {
    console.log(error)
    return res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later",
    });
  }
};
exports.address_linkedId = async (req, res, next) => {
  const { ebsAccountNo, linkId } = req.body;


  try {

    const oracalDb = await oracledb.getConnection(dbConfig);
    const address = `select
        CUSTOMER_NAME AS "customerName",
        LINK_ID AS "linkId",
         HO_MINOR AS "location",
         SITE_CODE AS "siteCode",
         OPG_CONTEXT AS "managedServices",
         CONTRACT_END_DATE "expiresOn",
       SHIP_ADDRESS1,
       SHIP_ADDRESS2,
       SHIP_ADDRESS3,
       SHIP_CITY,
       SHIP_STATE,
       SHIP_POSTAL_CODE,
       SHIP_GSTN_NO,
       BILL_ADDRESS1,
       BILL_ADDRESS2,
       BILL_ADDRESS3,
       BILL_CITY,
       BILL_STATE,
       BILL_POSTAL_CODE,
       BILL_GSTN_NO,
       LINE_AMOUNT,
       BILL_TO_ID,BILL_LOCATION,SHIP_TO_ID,SITE_CODE,
       ARC
from   SIFY_CONSOL_LINK_INV_V@BI2APPS
where  CUSTOMER_NAME like '%NSE%'
AND   CUSTOMER_CODE = ${ebsAccountNo}
AND LINK_ID = ${linkId}
AND   OPG_CONTEXT = 'Managed NOC'
    `;
    const result = await oracalDb.execute(address, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const addressDetails = result.rows;

    const addressDetailsB = await db
      .collection("memberlinks")
      .find({
        customerCode: parseInt(ebsAccountNo),
        sifyLinkIdManagedServices: parseInt(linkId),
      })
      .toArray();
    if (addressDetails.length == 0 || addressDetailsB.length == 0) {
      throw "Please enter valid ebsAccountNo, linkId/Oracle DB error";
    }
    console.log(addressDetails);
    console.log(addressDetailsB);
    const sendData = {
      customerName: addressDetails[0].customerName,
      linkId: addressDetails[0].linkId,
      location: addressDetails[0].location,
      siteCode: addressDetails[0].siteCode,
      expiresOn: addressDetails[0].expiresOn,
      managedServices: addressDetails[0].managedServices,
      lineAmount: addressDetails[0].LINE_AMOUNT,
      arc: addressDetails[0].ARC,
      PointAshippingAddress: {
        address1: addressDetails[0].SHIP_ADDRESS1,
        address2: addressDetails[0].SHIP_ADDRESS2 || "-",
        address3: addressDetails[0].SHIP_ADDRESS3 || "-",
        city: addressDetails[0].SHIP_CITY,
        state: addressDetails[0].SHIP_STATE,
        pinCode: addressDetails[0].SHIP_POSTAL_CODE,
        gstNo: addressDetails[0].SHIP_GSTN_NO,
        siteCode: addressDetails[0].SITE_CODE,
        shipTo: addressDetails[0].SHIP_TO_ID,
      },
      PointBshippingAddress: {
        // address: addressDetailsB[0].pointBAddress
        address1: addressDetailsB[0].address1,
        address2: addressDetailsB[0].address2 || "-",
        address3: "-",
        city: addressDetailsB[0].city,
        state: addressDetailsB[0].state,
        pinCode: addressDetailsB[0].pinCode,
        gstNo:
          addressDetails[0].SHIP_STATE == addressDetailsB[0].state
            ? addressDetails[0].SHIP_GSTN_NO
            : "UNREGISTERED",
        siteCode: "",
        shipTo: "",
      },
      PointABillingAddress: {
        address1: addressDetails[0].BILL_ADDRESS1,
        address2: addressDetails[0].BILL_ADDRESS2 || "-",
        address3: addressDetails[0].BILL_ADDRESS3 || "-",
        city: addressDetails[0].BILL_CITY,
        state: addressDetails[0].BILL_STATE,
        pinCode: addressDetails[0].BILL_POSTAL_CODE,
        gstNo: addressDetails[0].BILL_GSTN_NO,
        siteCode: addressDetails[0].BILL_LOCATION,
        billTo: addressDetails[0].BILL_TO_ID,
      },
      PointBBillingAddress: {
        address1: addressDetails[0].BILL_ADDRESS1,
        address2: addressDetails[0].BILL_ADDRESS2 || "-",
        address3: addressDetails[0].BILL_ADDRESS3 || "-",
        city: addressDetails[0].BILL_CITY,
        state: addressDetails[0].BILL_STATE,
        pinCode: addressDetails[0].BILL_POSTAL_CODE,
        gstNo: addressDetails[0].BILL_GSTN_NO,
        siteCode: addressDetails[0].BILL_LOCATION,
        billTo: addressDetails[0].BILL_TO_ID,
      },
      contactDetails: addressDetailsB[0].contactDetails,
    };

    res.send({ status: "Success", data: sendData });
  } catch (error) {
    console.log(error)
    return res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later",
    });
  }
};
exports.get_quote = async (req, res, next) => {
  const { reqId } = req.body;
  try {
    const quote = await Quote.find({ reqId });
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: quote });
  } catch (error) {
    next(error);
  }
};
exports.get_quote_list = async (req, res, next) => {
  const { limit, page, searchKeyword, ebsAccountNo } = req.body;
  const { status, fromDate, toDate } = req.body.filters;
  try {

    const searchKeyNo = parseInt(searchKeyword);
    const pageNo = page - 1;
    let query = {
      isActive: true,
      ebsAccountNo: ebsAccountNo,
    };
    let quote;
    let newQuote;
    if (searchKeyword) {
      query = {
        isActive: true,
        ebsAccountNo: ebsAccountNo,
        $or: [
          {
            "newConnectionA.city": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            $expr: {
              $regexMatch: {
                input: { $toString: "$reqId" },
                regex: searchKeyword,
                options: "i",
              },
            },
          },
          {
            "technicalDetails.linkSpeed": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
        ],
      };
      newquery = {
        isActive: true,
        ebsAccountNo: ebsAccountNo,
        $or: [
          {
            "newConnectionA.city": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            $expr: {
              $regexMatch: {
                input: { $toString: "$reqId" },
                regex: searchKeyword,
                options: "i",
              },
            },
          },
          {
            "technicalDetails.linkSpeed": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
        ],
      };

      if (fromDate && toDate) {
        const startDate = new Date(fromDate);
        startDate.setUTCHours(0, 0, 0, 0);

        const endDate = new Date(toDate);
        endDate.setUTCHours(23, 59, 59, 999);
        query.createdDate = { $gte: startDate, $lte: endDate };
      }
      if (status && status.length !== 0) {
        console.log("first", status);
        query.status = { $in: status };
      }
      console.log(query);

      quote = await db
        .collection("quotes")
        .find(query)
        .limit(limit)
        .sort({ reqId: -1 });
      console.log(query);
    } else {
      if (fromDate && toDate) {
        const startDate = new Date(fromDate);
        startDate.setUTCHours(0, 0, 0, 0);

        const endDate = new Date(toDate);
        endDate.setUTCHours(23, 59, 59, 999);
        query.createdDate = { $gte: startDate, $lte: endDate };
      }
      if (status && status.length !== 0) {
        query.status = { $in: status };
      }
      console.log(query);
      quote = await Quote.find(query)
        .limit(limit)
        .skip(limit * pageNo)
        .sort({ reqId: -1 });
      console.log(query);
    }
    console.log(query, "hello");
    const totalRecords = await Quote.countDocuments(query);

    let data = [];
    for await (const quotes of quote) {
      const data1 = {
        reqId: quotes?.reqId,
        createdDate: quotes?.createdDate,
        linkId: quotes?.linkId ? quotes?.linkId : "-",
        connectionType: quotes?.bandwidthDetails?.connectionType
          ? quotes?.bandwidthDetails?.connectionType
          : "-",
        bandwidth: quotes?.bandwidthDetails?.linkSpeed
          ? quotes?.bandwidthDetails?.linkSpeed
          : "-",
        location: quotes?.newConnectionA?.city
          ? quotes?.newConnectionA?.city
          : "-",
        status: quotes?.status ? quotes?.status : "-",
        pageTracker: quotes?.pageTracker ? quotes?.pageTracker : "-",
        orderRefNo: quotes?.orderRefNo ? quotes?.orderRefNo : "-",
        bookingNo: quotes?.bookingNo ? quotes?.bookingNo : "-",
        serviceProvider: quotes?.bandwidthDetails?.serviceProvider
          ? quotes?.bandwidthDetails?.serviceProvider
          : "-",
        linkType: quotes?.bandwidthDetails?.linkType
          ? quotes?.bandwidthDetails?.linkType
          : "-",
        linkSpeed: quotes?.bandwidthDetails?.linkSpeed
          ? quotes?.bandwidthDetails?.linkSpeed
          : "-",
        tmCode: quotes?.technicalDetails?.tmCode
          ? quotes?.technicalDetails?.tmCode
          : "-",
        telcoId: quotes?.technicalDetails?.telcoId
          ? quotes?.technicalDetails?.telcoId
          : "-",
        tapIp: quotes?.technicalDetails?.tapId
          ? quotes?.technicalDetails?.tapId
          : "-",
        scenario: quotes?.technicalDetails?.scenario
          ? quotes?.technicalDetails?.scenario
          : "-",
        pointALinkId: quotes?.pointALinkId ? quotes?.pointALinkId : "-",
        pointBLinkId: quotes?.pointBLinkId ? quotes?.pointBLinkId : "-",
        arc: quotes?.poDetails?.arc ? quotes?.poDetails?.arc : "-",
        poRefNo: quotes?.poDetails?.poRefNo ? quotes?.poDetails?.poRefNo : "-",
        poDate: quotes?.poDetails?.poDate ? quotes?.poDetails?.poDate : "-",
      };
      data.push(data1);
    }

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({
      status: "Success",
      limit: limit,
      page: page,
      total: totalRecords,
      data,
    });
  } catch (error) {
    next(error);
  }
};
exports.get_ebsaccount_no = async (req, res, next) => {
  const { reqId } = req.body;
  try {


    const quote = await Quote.findOne({ reqId });
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ data: Quote.ebsAccountNo });
  } catch (error) {
    next(error);
  }
};
exports.view_document = async (req, res, next) => {
  const fileName = req.params.reqId;
  try {


    if (!fileName) {
      throw "Missing Parameter";
    }
    const file = `./uploads/${fileName}.pdf`;
    var data = fs.readFileSync(file);
    res.contentType("application/pdf");
    res.send(data);
  } catch (err) {
    next(err);
  }
};
exports.test = async (req, res, next) => {
  const { ebsAccountNo, city, state, pincode, address1, address2, address3 } =
    req.body;
  try {
    const oracalDb = await oracledb.getConnection(dbConfig);
    const list = `SELECT SITE_CODE AS "siteCode", SHIP_TO_ID
    FROM SIFY_CONSOL_LINK_INV_V@BI2APPS
    WHERE CUSTOMER_CODE = ${ebsAccountNo}
      AND ORG_ID = 82
      AND SHIP_CITY = "${city}"
      AND SHIP_STATE = "${state}"
      AND SHIP_POSTAL_CODE = "${pincode}"
      AND SHIP_ADDRESS1 = "${address1}"
      AND SHIP_ADDRESS2 = "${address2}"
      AND SHIP_ADDRESS3 = "${address3}"`;
    console.log(list);
    const result = await oracalDb.execute(list, [], {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
    });
    const listinventory = result.rows;

    res.send({ status: "Success", listinventory });
  } catch (error) {
    next(error);
  }
};
exports.get_tap_id = async (req, res, next) => {
  const { linkId } = req.body;
  const apiKey = req.headers["api-key"];

  if (!apiKey) {
    return res
      .status(200)
      .send({ status: "Error", message: "API key is missing" });
  }

  try {

    const tokenDetails = await db.collection("tapid").find({}).toArray();
    const { token, startDate, endDate } = tokenDetails[0];

    if (apiKey === token) {
      const currentDate = new Date();
      if (currentDate >= startDate && currentDate <= endDate) {
        const quote = await Quote.find({ linkId }).select({
          _id: 0,
          ebsAccountNo: 1,
          linkId: 1,
          bookingNo: 1,
          technicalDetails: 1,
          poDetails: 1,
          pointALinkId: 1,
          pointBLinkId: 1,
        });

        if (Quote.length === 0) {
          throw "Incorrect reqId";
        }

        const data = Quote.map((item) => ({
          ebsAccountNo: item.ebsAccountNo || "-",
          linkId: item.linkId || "-",
          tmCode: item.technicalDetails?.tmCode || "-",
          telcoId: item.technicalDetails?.telcoId || "-",
          tapIp: item.technicalDetails?.tapId || "-",
          scenario: item.technicalDetails?.scenario || "-",
          orderId: item.bookingNo || "-",
          poDate: item.poDetails?.poDate || "-",
          poRefNo: item.poDetails?.poRefNo || "-",
          caf: "Yes",
          pointALinkId: item.pointALinkId || "-",
          pointBLinkId: item.pointBLinkId || "-",
        }));

        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "Success", data });
      } else {
        res.send({ status: "Error", message: "Token has expired" });
      }
    } else {
      res.send({ status: "Error", message: "Authentication Failed" });
    }
  } catch (error) {
    next(error);
  }
};
exports.ORDER_NUMBER = async (req, res, next) => {
  console.log("++++++++++++ Entered the function order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };
  console.log("++++++++++++ Configuration successful +++++++++++++++");
  const oracalDb = await oracledb.getConnection(dbConfig);
  const listOf = await Quote.find({
    status: "Order Placed",
    bookingNo: { $in: ["", null] },
  }).select("-_id reqId ");
  console.log(listOf.length);
  try {
    for (let i = 0; i < listOf.length; i++) {
      console.log(listOf[i].reqId);
      const newQuery = `${process.env.BOOKING_QUERY}'${listOf[i].reqId}'`;
      console.log("New Query ::::::: ", newQuery);
      const result = await oracalDb.execute(newQuery, [], {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      });
      console.log("result ::::::: ", result);
      const date = new Date();
      const data = result.rows;
      const pointA = data.find((item) => item.OPG_ATTRIBUTE41 === "Point A");
      const pointB = data.find((item) => item.OPG_ATTRIBUTE41 === "Point B");
      console.log("type Of data", typeof data);
      console.log("data :::::::::: ", JSON.stringify(data));
      if (pointA.ORDER_NUMBER && pointB.ORDER_NUMBER) {
        const updateData = await Quote.findOneAndUpdate(
          { reqId: listOf[i].reqId },
          {
            bookingNo: pointA.ORDER_NUMBER,
            pointALinkId: pointA.LINK_ID,
            pointBLinkId: pointB.LINK_ID,
            status: "Order Completed",
            order_completedDate: date,
          }
        );
        console.log("updateData ::::::::: ", updateData);
      }
    }
    return { status: "Success" };
  } catch (error) {
    return error;
  }
};
exports.ORDER_NUMBER1 = async (req, res, next) => {
  console.log("++++++++++++ Entered the function order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };
  console.log("++++++++++++ Configuration successful +++++++++++++++");
  const oracalDb = await oracledb.getConnection(dbConfig);
  const listOf = await Quote.find({
    status: "Order Completed",
    bookingNo: { $in: ["", null] },
  }).select("-_id reqId ");
  console.log(listOf.length);
  try {
    for (let i = 0; i < listOf.length; i++) {
      console.log(listOf[i].reqId);
      const newQuery = `${process.env.BOOKING_QUERY}'${listOf[i].reqId}'`;
      console.log("New Query ::::::: ", newQuery);
      const result = await oracalDb.execute(newQuery, [], {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
      });
      console.log("result ::::::: ", result);
      const date = new Date();
      const data = result.rows;
      const pointA = data.find((item) => item.OPG_ATTRIBUTE41 === "Point A");
      const pointB = data.find((item) => item.OPG_ATTRIBUTE41 === "Point B");
      console.log("type Of data", typeof data);
      console.log("data :::::::::: ", JSON.stringify(data));
      if (pointA.ORDER_NUMBER && pointB.ORDER_NUMBER) {
        const updateData = await Quote.findOneAndUpdate(
          { reqId: listOf[i].reqId },
          {
            bookingNo: pointA.ORDER_NUMBER,
            pointALinkId: pointA.LINK_ID,
            pointBLinkId: pointB.LINK_ID,
            //status: "Order Completed",
            order_completedDate: date,
          }
        );
        console.log("updateData ::::::::: ", updateData);
      }
    }
    return { status: "Success" };
  } catch (error) {
    return error;
  }
};
// exports.dailyuserReport = async () => {
//   let dateTime = new Date()
//   dateTime.setDate(dateTime.getDate() - 1);
//   let previousDate = dateTime.toISOString().slice(0, 10);
//   console.log(previousDate)
//   let fromDate = previousDate + ' 00:00:00'
//   let toDate = previousDate + ' 23:59:59'

//   const quotesCollection =  db.collection("quotes");
//   const projection = {
//     _id: 0,
//     reqId: 1,
//     customerName: 1,
//     linkId:1,
//     ebsAccountNo: 1,
//     newConnectionA: 1,
//     newConnectionB: 1,
//     contactPersonDetails: 1,
//     pageTracker: 1,
//     pointALinkId: 1,
//     pointBLinkId: 1,
//     orderRefNo: 1,
//     bookingNo:1,
//     isActive:1,
//     status:1,
//     createdDate:1,newConnectionB:1,bandwidthDetails:1,billingAddressA:1,billingAddressB:1,poDetails:1,technicalDetails:1
//   };

//   const sort = { reqId: -1 };

//   const dateRangeFilter = {};
//   if (fromDate && toDate) {
//     dateRangeFilter.createdDate = {
//       $gte: new Date(fromDate),
//       $lte: new Date(toDate),
//     };
//   }

//   const query = {
//     isActive: true,
//     ...dateRangeFilter,
//   };
// console.log(query)
//   const allFeasibility = await quotesCollection.find(query).project(projection).sort(sort).toArray();
//   let data = []
//   for await (const allFeasibilitys of allFeasibility) {
//   const data1={
//     "Broker Code":allFeasibilitys?.ebsAccountNo,
//     "Broker Name":allFeasibilitys?.customerName,
//     "Request ID":allFeasibilitys?.reqId,
//     "Request Date":allFeasibilitys?.createdDate,
//     "Order Status":allFeasibilitys?.status,
//     "Managed NOC LinkId":allFeasibilitys?.linkId,
//     pointALinkId:allFeasibilitys?.pointALinkId,
//     pointBLinkId:allFeasibilitys?.pointBLinkId,
//     bookingNo:allFeasibilitys?.bookingNo,
//     "Order No":allFeasibilitys?.orderRefNo,
//     "Service provider":allFeasibilitys?.bandwidthDetails?.serviceProvider,
//     "Bandwidth":allFeasibilitys?.bandwidthDetails?.linkSpeed,
//     "ARC":allFeasibilitys?.poDetails?.arc,
//     "PO Reference No":allFeasibilitys?.poDetails?.poRefNo,
//     "PO Reference Date":allFeasibilitys?.poDetails?.poDate,
//     "Link Type":allFeasibilitys?.bandwidthDetails?.linkType,
//     "Contact Person Details":allFeasibilitys?.contactPersonDetails,
//     connectionType:allFeasibilitys?.bandwidthDetails?.connectionType,
//     linkMileSpeed:allFeasibilitys?.bandwidthDetails?.linkMileSpeed,

//     billAaddress1:allFeasibilitys?.billingAddressA?.address1,
//     billAaddress2:allFeasibilitys?.billingAddressA?.address2,
//     billAaddress3:allFeasibilitys?.billingAddressA?.address3,
//     billAcity:allFeasibilitys?.billingAddressA?.city,
//     billAstate:allFeasibilitys?.billingAddressA?.state,
//     billApincode:allFeasibilitys?.billingAddressA?.pincode?allFeasibilitys?.billingAddressA?.pincode:allFeasibilitys?.billingAddressA?.pinCode,
//     billAgstNo:allFeasibilitys?.billingAddressA?.gstNo,
//     billAsiteCode:allFeasibilitys?.billingAddressA?.siteCode,
//     billAbillTo:allFeasibilitys?.billingAddressA?.billTo,

//     shipAaddress1:allFeasibilitys?.newConnectionA?.address1,
//     shipAaddress2:allFeasibilitys?.newConnectionA?.address2,
//     shipAaddress3:allFeasibilitys?.newConnectionA?.address3,
//     shipAcity:allFeasibilitys?.newConnectionA?.city,
//     shipAstate:allFeasibilitys?.newConnectionA?.state,
//     shipApincode:allFeasibilitys?.newConnectionA?.pincode?allFeasibilitys?.newConnectionA?.pincode:allFeasibilitys?.newConnectionA?.pinCode,
//     shipAgstNo:allFeasibilitys?.newConnectionA?.gstNo,
//     shipAsiteCode:allFeasibilitys?.newConnectionA?.siteCode,
//     shipAshipTo:allFeasibilitys?.newConnectionA?.shipTo,

//     billBaddress1:allFeasibilitys?.billingAddressB?.address1,
//     billBaddress2:allFeasibilitys?.billingAddressB?.address2,
//     billBaddress3:allFeasibilitys?.billingAddressB?.address3,
//     billBcity:allFeasibilitys?.billingAddressB?.city,
//     billBstate:allFeasibilitys?.billingAddressB?.state,
//     billBpincode:allFeasibilitys?.billingAddressB?.pincode?allFeasibilitys?.billingAddressB?.pincode:allFeasibilitys?.billingAddressB?.pinCode,
//     billBgstNo:allFeasibilitys?.billingAddressB?.gstNo,
//     billBsiteCode:allFeasibilitys?.billingAddressB?.siteCode,
//     billBbillTo:allFeasibilitys?.billingAddressB?.billTo,

//     shipBaddress1:allFeasibilitys?.newConnectionB?.address1,
//     shipBaddress2:allFeasibilitys?.newConnectionB?.address2,
//     shipBaddress3:allFeasibilitys?.newConnectionB?.address3,
//     shipBcity:allFeasibilitys?.newConnectionB?.city,
//     shipBstate:allFeasibilitys?.newConnectionB?.state,
//     shipBpincode:allFeasibilitys?.newConnectionB?.pincode?allFeasibilitys?.newConnectionB?.pincode:allFeasibilitys?.newConnectionB?.pinCode,
//     shipBgstNo:allFeasibilitys?.newConnectionB?.gstNo,
//     shipBsiteCode:allFeasibilitys?.newConnectionB?.siteCode,
//     shipBshipTo:allFeasibilitys?.newConnectionB?.shipTo,

//     tmCode:allFeasibilitys?.technicalDetails?.tmCode,
//     telcoId:allFeasibilitys?.technicalDetails?.telcoId,
//     tapIp:allFeasibilitys?.technicalDetails?.tapIp?allFeasibilitys?.technicalDetails?.tapIp:allFeasibilitys?.technicalDetails?.tapId,
//     scenario:allFeasibilitys?.technicalDetails?.scenario,

//   }
//   data.push(data1)
// }

//   if (allFeasibility.length === 0) {
//     console.log("No Data");
//   }else{
//     const workbook = new ExcelJS.Workbook();
//     const worksheet = workbook.addWorksheet("Sheet 1");

//     const firstObject = data[0];

//     const worksheetColumns = Object.keys(firstObject).map(key => ({
//         header: key.charAt(0).toUpperCase() + key.slice(1),
//         key: key,
//         width: 27
//     }));

//     worksheet.columns = worksheetColumns;

//     data.forEach(item => {
//         worksheet.addRow(item).commit();
//     });

//     const currentDate = moment().format("DD-MMM-YYYY");

//     worksheet.spliceRows(1, 0, [`Onesify Portal                                   Date: ${currentDate}`]);
//     const headingRow1 = worksheet.getRow(1);
//     headingRow1.eachCell((cell) => {
//       cell.alignment = { horizontal: "center" };
//       cell.font = { bold: true };
//     });
//     worksheet.mergeCells("A1:I1");

//     worksheet.spliceRows(2, 0, ["NSE"]);
//     const headingRow2 = worksheet.getRow(2);
//     headingRow2.eachCell((cell) => {
//       cell.alignment = { horizontal: "center" };
//       cell.font = { bold: true };
//     });
//     worksheet.mergeCells("A2:I2");

//     const headingRow3 = worksheet.getRow(3);
//     headingRow3.eachCell((cell) => {
//       cell.font = { bold: true };
//       cell.fill = {
//         type: "pattern",
//         pattern: "solid",
//         fgColor: { argb: "92D050" },
//       };
//       cell.border = {
//         top: { style: "thin" },
//         left: { style: "thin" },
//         bottom: { style: "thin" },
//         right: { style: "thin" },
//       };
//     });

//     worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
//       if (rowNumber > 2) {
//         row.eachCell((cell) => {
//           cell.alignment = { horizontal: "left" };
//         });
//       }
//     });
//     const buffer = await workbook.xlsx.writeBuffer();

//     var email_tranport = nodemailer.createTransport({
//       host: process.env.SMTP_Mail_Host,
//       port: process.env.SMTP_Mail_port,
//       auth: { user: process.env.SMTP_TO_EMAIL, pass: process.env.SMTP_TO_PASSWORD },
//       secureConnection: false,
//       tls: { ciphers: 'SSLv3' }
//   });

//   const mailTO = await   networkDB.collection("mailcredentials").find({product:"nse",isActive:true}).toArray();
//   console.log(mailTO[0].mailId)

//     var email_body = {
//         from: process.env.SMTP_TO_EMAIL,
//         to:mailTO[0].mailId,
//         // to: ['yuvaraj.subramanian@sifycorp.com', 'dinesh.dhanapalan@sifycorp.com','arun.rajamani@sifycorp.com','gomathi.sitaram@sifycorp.com'],
//         subject: `One Sify (OSP) NSE Report for ${previousDate}`,
//         html: `<div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747;font-family:'Myriad Pro', sans-serif" width="100%">
//         <p><span style="font-size: 16px; color: #0E3346;">Dear One Sify Admin</span></p>
//         <p>Please see the attached file for the daily NSE report from one sify portal.</p>
//         <br/><p>Production Server Details</p>
//         </div>`,
//         attachments: [
//             {
//                 filename: `NSE-${previousDate}.xlsx`,
//                 content: buffer,
//             }]
//     }
//     email_tranport.sendMail(email_body, function(error, info) {
//         if (error) {
//             logger.info(error);
//             return error
//             } else {
//             logger.info('Email sent: ' + info.response);
//             return info.response
//             }
//     })
//     console.log(email_tranport)
//   }

// }
exports.get_links_excel = async (req, res, next) => {
  // let networkDB 
  //let db
  try {
    // await connectDB(mainDb);
    // networkDB = await connectDBAll(dbNames.networkDB);
    // db = await connectDBAll(dbNames.nseDB);

    const { fromDate, toDate } = req.body;
    const quotesCollection = db.collection("quotes");
    const newQuotesCollection = db.collection("newquotes");
    const modifyQuotesCollection = db.collection("newp2pquotes");
    const routerCollection = db.collection("routeramc_quotes");

    const projection = {
      _id: 0,
      reqId: 1,
      customerName: 1,
      linkId: 1,
      ebsAccountNo: 1,
      newConnectionA: 1,
      newConnectionB: 1,
      contactPersonDetails: 1,
      pageTracker: 1,
      pointALinkId: 1,
      pointBLinkId: 1,
      orderRefNo: 1,
      bookingNo: 1,
      isActive: 1,
      status: 1,
      createdDate: 1,
      newConnectionB: 1,
      bandwidthDetails: 1,
      billingAddressA: 1,
      billingAddressB: 1,
      poDetails: 1,
      technicalDetails: 1,
    };

    const sort = { reqId: -1 };

    const dateRangeFilter = {};
    if (fromDate && toDate) {
      const startDate = new Date(fromDate);
      startDate.setUTCHours(0, 0, 0, 0);

      const endDate = new Date(toDate);
      endDate.setUTCHours(23, 59, 59, 999);

      dateRangeFilter.createdDate = {
        $gte: new Date(startDate),
        $lte: new Date(endDate),
      };
    }
    const currentDate = moment().format("DD-MMM-YYYY");

    const query = {
      isActive: true,
      ...dateRangeFilter,
    };
    const allFeasibility = await quotesCollection
      .find(query)
      .project(projection)
      .sort(sort)
      .toArray();
    const allNewFeasibility = await newQuotesCollection
      .find(query)
      .project({})
      .sort(sort)
      .toArray();
    const allModifyFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "modifyBandwidth",
      })
      .project({})
      .sort(sort)
      .toArray();
    const allModifyAddressFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "modifyAddress",
      })
      .project({})
      .sort(sort)
      .toArray();
    const allpopAddressFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "popAddress",
      })
      .project({})
      .sort(sort)
      .toArray();
    const allAddRouterFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "addRouter",
      })
      .project({})
      .sort(sort)
      .toArray();
    const allMergeDemergeFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "mergeDemerge",
      })
      .project({})
      .sort(sort)
      .toArray();
    const routerAmcFeasibility = await routerCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "routerAmc",
      })
      .project({})
      .sort(sort)
      .toArray();
    if (allFeasibility.length == 0 && allNewFeasibility.length == 0 && allModifyFeasibility.length == 0 && allModifyAddressFeasibility.length == 0 && allpopAddressFeasibility.length == 0 && allAddRouterFeasibility.length == 0) {
      throw "No Data Found";
    }

    let data = [];
    for await (const allFeasibilitys of allFeasibility) {
      const data1 = {
        "S.no": data.length + 1,
        "Broker Code": allFeasibilitys?.ebsAccountNo,
        "Broker Name": allFeasibilitys?.customerName,
        "Request ID": allFeasibilitys?.reqId,
        "Request Date": allFeasibilitys?.createdDate,
        "Order Status": allFeasibilitys?.status,
        "Managed NOC LinkId": allFeasibilitys?.linkId,
        pointALinkId: allFeasibilitys?.pointALinkId,
        pointBLinkId: allFeasibilitys?.pointBLinkId,
        "Booking No": allFeasibilitys?.bookingNo,
        "Order No": allFeasibilitys?.orderRefNo,
        "Service provider": allFeasibilitys?.bandwidthDetails?.serviceProvider,
        Bandwidth: allFeasibilitys?.bandwidthDetails?.linkSpeed,
        ARC: allFeasibilitys?.poDetails?.arc,
        OTC: allFeasibilitys?.poDetails?.otc,
        "PO Reference No": allFeasibilitys?.poDetails?.poRefNo,
        "PO Reference Date": allFeasibilitys?.poDetails?.poDate,

        "TM Code": allFeasibilitys?.technicalDetails?.tmCode,
        "Circuit Id": allFeasibilitys?.technicalDetails?.telcoId,
        "Tap IP": allFeasibilitys?.technicalDetails?.tapIp
          ? allFeasibilitys?.technicalDetails?.tapIp
          : allFeasibilitys?.technicalDetails?.tapId,
        Scenario: allFeasibilitys?.technicalDetails?.scenario,

        "Link Type": allFeasibilitys?.bandwidthDetails?.linkType,
        "Contact Person Details": allFeasibilitys?.contactPersonDetails,
        "Connection Type": allFeasibilitys?.bandwidthDetails?.connectionType,
        "Last Mile": allFeasibilitys?.bandwidthDetails?.linkMileSpeed,

        billAaddress1: allFeasibilitys?.billingAddressA?.address1,
        billAaddress2: allFeasibilitys?.billingAddressA?.address2,
        billAaddress3: allFeasibilitys?.billingAddressA?.address3,
        billAcity: allFeasibilitys?.billingAddressA?.city,
        billAstate: allFeasibilitys?.billingAddressA?.state,
        billApincode: allFeasibilitys?.billingAddressA?.pincode
          ? allFeasibilitys?.billingAddressA?.pincode
          : allFeasibilitys?.billingAddressA?.pinCode,
        billAgstNo: allFeasibilitys?.billingAddressA?.gstNo,
        billAsiteCode: allFeasibilitys?.billingAddressA?.siteCode,
        billAbillTo: allFeasibilitys?.billingAddressA?.billTo,

        shipAaddress1: allFeasibilitys?.newConnectionA?.address1,
        shipAaddress2: allFeasibilitys?.newConnectionA?.address2,
        shipAaddress3: allFeasibilitys?.newConnectionA?.address3,
        shipAcity: allFeasibilitys?.newConnectionA?.city,
        shipAstate: allFeasibilitys?.newConnectionA?.state,
        shipApincode: allFeasibilitys?.newConnectionA?.pincode
          ? allFeasibilitys?.newConnectionA?.pincode
          : allFeasibilitys?.newConnectionA?.pinCode,
        shipAgstNo: allFeasibilitys?.newConnectionA?.gstNo,
        shipAsiteCode: allFeasibilitys?.newConnectionA?.siteCode,
        shipAshipTo: allFeasibilitys?.newConnectionA?.shipTo,

        billBaddress1: allFeasibilitys?.billingAddressB?.address1,
        billBaddress2: allFeasibilitys?.billingAddressB?.address2,
        billBaddress3: allFeasibilitys?.billingAddressB?.address3,
        billBcity: allFeasibilitys?.billingAddressB?.city,
        billBstate: allFeasibilitys?.billingAddressB?.state,
        billBpincode: allFeasibilitys?.billingAddressB?.pincode
          ? allFeasibilitys?.billingAddressB?.pincode
          : allFeasibilitys?.billingAddressB?.pinCode,
        billBgstNo: allFeasibilitys?.billingAddressB?.gstNo,
        billBsiteCode: allFeasibilitys?.billingAddressB?.siteCode,
        billBbillTo: allFeasibilitys?.billingAddressB?.billTo,

        shipBaddress1: allFeasibilitys?.newConnectionB?.address1,
        shipBaddress2: allFeasibilitys?.newConnectionB?.address2,
        shipBaddress3: allFeasibilitys?.newConnectionB?.address3,
        shipBcity: allFeasibilitys?.newConnectionB?.city,
        shipBstate: allFeasibilitys?.newConnectionB?.state,
        shipBpincode: allFeasibilitys?.newConnectionB?.pincode
          ? allFeasibilitys?.newConnectionB?.pincode
          : allFeasibilitys?.newConnectionB?.pinCode,
        shipBgstNo: allFeasibilitys?.newConnectionB?.gstNo,
        shipBsiteCode: allFeasibilitys?.newConnectionB?.siteCode,
        shipBshipTo: allFeasibilitys?.newConnectionB?.shipTo,
      };
      data.push(data1);
    }

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("NSE-Migrate");

    if (data.length > 0 && data[0]) {
      const firstObject = data[0];

      const worksheetColumns = Object.keys(firstObject).map((key) => ({
        header: key.charAt(0).toUpperCase() + key.slice(1),
        key: key,
        width: 30,
      }));

      worksheet.columns = worksheetColumns;

      data.forEach((item) => {
        worksheet.addRow(item).commit();
      });

      const currentDate = moment().format("DD-MMM-YYYY");

      worksheet.spliceRows(1, 0, [
        `Onesify Portal Date: ${currentDate}`,
      ]);
      const headingRow1 = worksheet.getRow(1);
      headingRow1.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet.mergeCells("A1:I1");

      worksheet.spliceRows(2, 0, ["NSE-Migrate"]);
      const headingRow2 = worksheet.getRow(2);
      headingRow2.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet.mergeCells("A2:I2");

      const headingRow3 = worksheet.getRow(3);
      headingRow3.eachCell((cell) => {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "f2f2f2" },
        };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });

      worksheet.views = [{ state: "frozen", ySplit: 3 }];

      worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 2) {
          row.eachCell((cell) => {
            cell.alignment = { horizontal: "left" };
          });
        }
      });
    } else {
      console.log("No data available to populate the worksheet.");
    }

    // sheet 2

    const worksheet2 = workbook.addWorksheet("NSE-New");
    let tempData = [];

    worksheet2.columns = [
      { header: "S.No", key: "SNo", width: 10 },
      { header: "Request ID", key: "reqId", width: 10 },
      { header: "Customer Code", key: "ebsAccountNo", width: 20 },
      { header: "Customer Name", key: "customerName", width: 40 },
      { header: "Number of Links", key: "noOfLinks", width: 20 },
      { header: "Status", key: "status", width: 20 },
      {
        header: "LeasedLine Booking No",
        key: "leasedLineBookingNo",
        width: 25,
      },
      { header: "Managed NOC Booking No", key: "managedBookingNo", width: 25 },
      { header: "Router Booking No", key: "routerBookingNo", width: 20 },

      { header: "Link 1 Point A", key: "linkIdA_1", width: 18 },
      { header: "Link 1 Point B", key: "linkIdB_1", width: 18 },
      { header: "Link 2 Point A", key: "linkIdA_2", width: 18 },
      { header: "Link 2 Point B", key: "linkIdB_2", width: 18 },

      { header: "Link 1 MNOC Link ID", key: "linkIdMNOC_1", width: 18 },
      { header: "Link 2 MNOC Link ID", key: "linkIdMNOC_2", width: 18 },
      { header: "Link 1 Router Link ID", key: "linkIdRouter_1", width: 18 },
      { header: "Link 2 Router Link ID", key: "linkIdRouter_2", width: 18 },

      {
        header: "Link 1 Service Provider",
        key: "Link1serviceProvider",
        width: 23,
      },
      {
        header: "Link 2 Service Provider",
        key: "Link2serviceProvider",
        width: 23,
      },
      {
        header: "Link 1 Bandwidth Connection Type",
        key: "Link1connectionType",
        width: 23,
      },
      {
        header: "Link 2 Bandwidth Connection Type",
        key: "Link2connectionType",
        width: 23,
      },
      { header: "Link 1 Bandwidth Link Type", key: "Link1linkType", width: 23 },
      { header: "Link 2 Bandwidth Link Type", key: "Link2linkType", width: 23 },
      { header: "Link 1 Link Mile Type", key: "Link1linkMileType", width: 23 },
      { header: "Link 2 Link Mile Type", key: "Link2linkMileType", width: 23 },
      { header: "Link 1 Bandwidth", key: "Link1linkSpeed", width: 20 },
      { header: "Link 2 Bandwidth", key: "Link2linkSpeed", width: 20 },

      { header: "Link 1 Distance", key: "distanceA", width: 25 },
      { header: "Link 2 Distance", key: "distanceB", width: 25 },

      { header: "Link 1 MNOC OTC", key: "link1MNOCotc", width: 20 },
      { header: "Link 1 MNOC ARC", key: "link1MNOCarc", width: 20 },
      { header: "Link 2 MNOC OTC", key: "link2MNOCotc", width: 20 },
      { header: "Link 2 MNOC ARC", key: "link2MNOCarc", width: 20 },
      { header: "Link 1 Router OTC", key: "link1Routerotc", width: 20 },
      { header: "Link 1 Router ARC", key: "link1Routerarc", width: 20 },
      { header: "Link 2 Router OTC", key: "link2Routerotc", width: 20 },
      { header: "Link 2 Router ARC", key: "link2Routerarc", width: 20 },
      {
        header: "Link 1 Router Installation OTC",
        key: "link1Installotc",
        width: 30,
      },
      {
        header: "Link 1 Router Installation ARC",
        key: "link1Installarc",
        width: 30,
      },
      {
        header: "Link 2 Router Installation OTC",
        key: "link2Installotc",
        width: 30,
      },
      {
        header: "Link 2 Router Installation ARC",
        key: "link2Installarc",
        width: 30,
      },

      { header: "Link 1 Point A OTC", key: "otcPointALink1", width: 20 },
      { header: "Link 1 Point B OTC", key: "otcPointBLink1", width: 20 },
      { header: "Link 1 Point A ARC", key: "arcPointALink1", width: 20 },
      { header: "Link 1 Point B ARC", key: "arcPointBLink1", width: 20 },

      { header: "Link 2 Point A OTC", key: "otcPointALink2", width: 20 },
      { header: "Link 2 Point B OTC", key: "otcPointBLink2", width: 20 },
      { header: "Link 2 Point A ARC", key: "arcPointALink2", width: 20 },
      { header: "Link 2 Point B ARC", key: "arcPointBLink2", width: 20 },

      // { header: 'Total OTC', key: 'totalOtc', width: 15 },
      // { header: 'Total ARC', key: 'totalArc', width: 15 },

      { header: "shipAaddress1", key: "shippingAddress1", width: 30 },
      { header: "shipAaddress2", key: "shippingAddress2", width: 30 },
      { header: "shipAaddress3", key: "shippingAddress3", width: 30 },
      { header: "shipAcity", key: "city", width: 20 },
      { header: "shipAstate", key: "state", width: 20 },
      { header: "shipApincode", key: "pinCode", width: 15 },
      { header: "shipAgstNo", key: "gst", width: 20 },
      { header: "shipAshipTo", key: "shipTo", width: 15 },
      // { header: 'Ship To 1', key: 'shipTo1', width: 15 },
      { header: "shipAsiteCode", key: "siteCode", width: 20 },
      { header: "billaddress1", key: "billingAddress1", width: 30 },
      { header: "billaddress2", key: "billingAddress2", width: 30 },
      { header: "billaddress3", key: "billingAddress3", width: 30 },
      { header: "billcity", key: "billingCity", width: 20 },
      { header: "billstate", key: "billingState", width: 20 },
      { header: "billpincode", key: "billingPinCode", width: 15 },
      { header: "billgstNo", key: "billingGst", width: 20 },
      { header: "billsiteCode", key: "billingSiteCode", width: 20 },
      { header: "billto", key: "billingBillTo", width: 15 },
      { header: "billingAddressType", key: "billingAddressType", width: 20 },
      { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

      { header: "shipBdataCenter", key: "dataCenterNameA", width: 50 },
      { header: "shipBaddress1", key: "dataCenterAddress1A", width: 30 },
      { header: "shipBaddress2", key: "dataCenterAddress2A", width: 30 },
      { header: "shipBaddress3", key: "dataCenterAddress3A", width: 30 },
      { header: "shipBcity", key: "dataCenterCityA", width: 20 },
      { header: "shipBState", key: "dataCenterStateA", width: 20 },
      { header: "shipBPincode", key: "dataCenterPinCodeA", width: 15 },

      { header: "shipCdataCenter", key: "dataCenterNameB", width: 50 },
      { header: "shipCaddress1", key: "dataCenterAddress1B", width: 30 },
      { header: "shipCaddress2", key: "dataCenterAddress2B", width: 30 },
      { header: "shipCaddress3", key: "dataCenterAddress3B", width: 30 },
      { header: "shipCcity", key: "dataCenterCityB", width: 20 },
      { header: "shipCState", key: "dataCenterStateB", width: 20 },
      { header: "shipBPincode", key: "dataCenterPinCodeB", width: 15 },

      { header: "Link 1 TM Code", key: "Link1tmCode", width: 22 },
      { header: "Link 2 TM Code", key: "Link2tmCode", width: 22 },
      { header: "Link 1 Scenario", key: "Link1scenario", width: 22 },
      { header: "Link 2 Scenario", key: "Link2scenario", width: 22 },
      { header: "Link 1 SAC ID", key: "Link1sacId", width: 22 },
      { header: "Link 2 SAC ID", key: "Link2sacId", width: 22 },
      { header: "Link 1 TAP ID", key: "Link1tapId", width: 22 },
      { header: "Link 2 TAP ID", key: "Link2tapId", width: 22 },

      { header: "PO Ref No", key: "poRefNo", width: 20 },
      { header: "PO Date", key: "poDate", width: 15 },
      { header: "IR Date", key: "irDate", width: 15 },

      { header: "Request Date", key: "createdDate", width: 10 },
      { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
      { header: "Order Signed Date", key: "order_signedDate", width: 10 },
      { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
      { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },
      { header: "Link 1 CAPEX Charge", key: "Link1capexCharge", width: 20 },
      { header: "Link 2 CAPEX Charge", key: "Link2capexCharge", width: 20 },
      { header: "Link 1 OPEX Charge", key: "Link1opexCharge", width: 20 },
      { header: "Link 2 OPEX Charge", key: "Link2opexCharge", width: 20 },
      { header: "Link 1 Feasibility ID", key: "Link1feasibilityId", width: 20 },
      { header: "Link 2 Feasibility ID", key: "Link2feasibilityId", width: 20 },

      { header: "Contact First Name", key: "contactFirstName", width: 20 },
      { header: "Contact Last Name", key: "contactLastName", width: 20 },
      { header: "Contact Mobile", key: "contactMobile", width: 15 },
      { header: "Contact Email", key: "contactEmail", width: 30 },
    ];

    for (let i = 0; i < allNewFeasibility.length; i++) {
      allNewFeasibility[i]?.pointDetails?.forEach((pointDetail) => {
        pointDetail?.pointA?.forEach((pointA) => {
          tempData.push({
            shippingAddress1: pointA?.shipping?.address1 || "",
            shippingAddress2: pointA?.shipping?.address2 || "",
            shippingAddress3: pointA?.shipping?.address3 || "",
            city: pointA?.shipping?.city || "",
            state: pointA?.shipping?.state || "",
            pinCode: pointA?.shipping?.pinCode || "",
            gst: pointA?.shipping?.gst || "",
            shipTo: pointA?.shipping?.shipTo || "",
            shipTo1: pointA?.shipping?.shipTo1 || "",
            siteCode: pointA?.shipping?.siteCode || "",
            contactFirstName: pointA?.contactPerson?.firstName || "",
            contactLastName: pointA?.contactPerson?.lastName || "",
            contactMobile: pointA?.contactPerson?.mobile || "",
            contactEmail: pointA?.contactPerson?.email || "",
            billingAddress1: pointA?.billing?.address1 || "",
            billingAddress2: pointA?.billing?.address2 || "",
            billingAddress3: pointA?.billing?.address3 || "",
            billingCity: pointA?.billing?.city || "",
            billingState: pointA?.billing?.state || "",
            billingPinCode: pointA?.billing?.pinCode || "",
            billingGst: pointA?.billing?.gst || "",
            billingSiteCode: pointA?.billing?.siteCode || "",
            billingBillTo: pointA?.billing?.billTo || "",
            billingAddressType: pointA?.billing?.addressType || "",
            billingBillTo1: pointA?.billing?.billTo1 || "",
          });
        });

        const initialEntry = {
          dataCenterNameA: "",
          dataCenterAddress1A: "",
          dataCenterAddress2A: "",
          dataCenterAddress3A: "",
          dataCenterCityA: "",
          dataCenterStateA: "",
          dataCenterPinCodeA: "",
          distanceA: "",
          dataCenterNameB: "",
          dataCenterAddress1B: "",
          dataCenterAddress2B: "",
          dataCenterAddress3B: "",
          dataCenterCityB: "",
          dataCenterStateB: "",
          dataCenterPinCodeB: "",
          distanceB: "",
        };

        pointDetail?.pointB?.forEach((pointB) => {
          const linkSuffix = pointB.link === 1 ? "A" : "B";
          initialEntry[`dataCenterName${linkSuffix}`] =
            pointB?.dataCenterName || "";
          initialEntry[`dataCenterAddress1${linkSuffix}`] =
            pointB?.address1 || "";
          initialEntry[`dataCenterAddress2${linkSuffix}`] =
            pointB?.address2 || "";
          initialEntry[`dataCenterAddress3${linkSuffix}`] =
            pointB?.address3 || "";
          initialEntry[`dataCenterCity${linkSuffix}`] = pointB?.city || "";
          initialEntry[`dataCenterState${linkSuffix}`] = pointB?.state || "";
          initialEntry[`dataCenterPinCode${linkSuffix}`] =
            pointB?.pinCode || "";
          initialEntry[`distance${linkSuffix}`] = pointB?.distance || "";
        });
        tempData.push({ ...initialEntry });
      });
      // allNewFeasibility[i]?.bandwidthDetails?.forEach(bandwidth => {
      //   tempData.push({
      //     connectionType: bandwidth?.connectionType || '',
      //     linkType: bandwidth?.linkType || '',
      //     serviceProvider: bandwidth?.serviceProvider || '',
      //     linkSpeed: bandwidth?.linkSpeed || '',
      //     linkMileType: bandwidth?.linkMileType || '',
      //     tmCode: bandwidth?.tmCode || '',
      //     scenario: bandwidth?.scenario || '',
      //     sacId: bandwidth?.sacId || '',
      //     tapId: bandwidth?.tapId || '',
      //     capexCharge: bandwidth?.capexCharge || '',
      //     opexCharge: bandwidth?.opexCharge || '',
      //     feasibilityId: bandwidth?.feasibilityId || ''
      //   });
      // });
      // Initialize the template with empty values for both Link1 and Link2
      let linkData = {
        Link1connectionType: "",
        Link1linkType: "",
        Link1serviceProvider: "",
        Link1linkSpeed: "",
        Link1linkMileType: "",
        Link1tmCode: "",
        Link1scenario: "",
        Link1sacId: "",
        Link1tapId: "",
        Link1capexCharge: "",
        Link1opexCharge: "",
        Link1feasibilityId: "",
        Link2connectionType: "",
        Link2linkType: "",
        Link2serviceProvider: "",
        Link2linkSpeed: "",
        Link2linkMileType: "",
        Link2tmCode: "",
        Link2scenario: "",
        Link2sacId: "",
        Link2tapId: "",
        Link2capexCharge: "",
        Link2opexCharge: "",
        Link2feasibilityId: "",
      };

      // Iterate through bandwidthDetails and populate the template
      allNewFeasibility[i]?.bandwidthDetails?.forEach((bandwidth) => {
        const linkNum = bandwidth.link;
        if (linkNum === 1 || linkNum === 2) {
          linkData[`Link${linkNum}connectionType`] =
            bandwidth?.connectionType || "";
          linkData[`Link${linkNum}linkType`] = bandwidth?.linkType || "";
          linkData[`Link${linkNum}serviceProvider`] =
            bandwidth?.serviceProvider || "";
          linkData[`Link${linkNum}linkSpeed`] = bandwidth?.linkSpeed || "";
          linkData[`Link${linkNum}linkMileType`] =
            bandwidth?.linkMileType || "";
          linkData[`Link${linkNum}tmCode`] = bandwidth?.tmCode || "";
          linkData[`Link${linkNum}scenario`] = bandwidth?.scenario || "";
          linkData[`Link${linkNum}sacId`] = bandwidth?.sacId || "";
          linkData[`Link${linkNum}tapId`] = bandwidth?.tapId || "";
          linkData[`Link${linkNum}capexCharge`] = bandwidth?.capexCharge || "";
          linkData[`Link${linkNum}opexCharge`] = bandwidth?.opexCharge || "";
          linkData[`Link${linkNum}feasibilityId`] =
            bandwidth?.feasibilityId || "";
        }
      });

      // Push the template to tempData
      tempData.push(linkData);
      console.log(linkData);

      let vasAmount = {
        link1MNOCotc: 0,
        link1MNOCarc: 0,
        link2MNOCotc: 0,
        link2MNOCarc: 0,
        link1Routerotc: 0,
        link1Routerarc: 0,
        link2Routerotc: 0,
        link2Routerarc: 0,
        link1Installotc: 0,
        link1Installarc: 0,
        link2Installotc: 0,
        link2Installarc: 0,
      };

      allNewFeasibility[i]?.vas_link.forEach((link, index) => {
        const linkNum = index + 1;

        const firstVas = link.getVas[0] || {};
        vasAmount[`link${linkNum}MNOCarc`] = firstVas.arc || 0;
        vasAmount[`link${linkNum}MNOCotc`] = firstVas.otc || 0;

        if (link.getVas[1]) {
          const secondVas = link.getVas[1];
          vasAmount[`link${linkNum}Routerarc`] = secondVas.arc || 0;
          vasAmount[`link${linkNum}Routerotc`] = secondVas.otc || 0;
        }
        if (link.getVas[2]) {
          const third = link.getVas[2];
          vasAmount[`link${linkNum}Installarc`] = third.arc || 0;
          vasAmount[`link${linkNum}Installotc`] = third.otc || 0;
        }
      });
      tempData.push(vasAmount);

      const combinedObject = tempData.reduce((acc, curr) => {
        return { ...acc, ...curr };
      }, {});

      worksheet2.addRow({
        SNo: i + 1,
        ...combinedObject,
        customerName: allNewFeasibility[i]?.customerName || "",
        reqId: allNewFeasibility[i]?.reqId || "",
        ebsAccountNo: allNewFeasibility[i]?.ebsAccountNo || "",
        noOfLinks: allNewFeasibility[i]?.noOfLinks || "",
        pageTracker: allNewFeasibility[i]?.pageTracker || "",
        leasedLineBookingNo: allNewFeasibility[i]?.leasedLineBookingNo || "",
        routerBookingNo: allNewFeasibility[i]?.routerBookingNo || "",
        managedBookingNo: allNewFeasibility[i]?.managedBookingNo || "",
        quoteType: allNewFeasibility[i]?.quoteType || "",
        status: allNewFeasibility[i]?.status || "",

        createdDate: allNewFeasibility[i]?.createdDate || "",
        order_sharedDate: allNewFeasibility[i]?.order_sharedDate || "",
        order_signedDate: allNewFeasibility[i]?.order_signedDate || "",
        order_completedDate: allNewFeasibility[i]?.order_completedDate || "",
        order_implementedDate: allNewFeasibility[i]?.order_implementedDate || "",

        totalOtc: allNewFeasibility[i]?.bandwidthPriceValue?.totalOtc || "",
        totalArc: allNewFeasibility[i]?.bandwidthPriceValue?.totalArc || "",
        otcPointALink1:
          allNewFeasibility[i]?.bandwidthPriceValue?.otcPointALink1 || "",
        otcPointBLink1:
          allNewFeasibility[i]?.bandwidthPriceValue?.otcPointBLink1 || "",
        arcPointALink1:
          allNewFeasibility[i]?.bandwidthPriceValue?.arcPointALink1 || "",
        arcPointBLink1:
          allNewFeasibility[i]?.bandwidthPriceValue?.arcPointBLink1 || "",

        otcPointALink2:
          allNewFeasibility[i]?.bandwidthPriceValue?.otcPointALink2 || "",
        otcPointBLink2:
          allNewFeasibility[i]?.bandwidthPriceValue?.otcPointBLink2 || "",
        arcPointALink2:
          allNewFeasibility[i]?.bandwidthPriceValue?.arcPointALink2 || "",
        arcPointBLink2:
          allNewFeasibility[i]?.bandwidthPriceValue?.arcPointBLink2 || "",

        routerCount: allNewFeasibility[i]?.routerCount || "",
        routerPosition: allNewFeasibility[i]?.routerPosition || "",
        vasCount: allNewFeasibility[i]?.vasCount || "",
        vasCount_1: allNewFeasibility[i]?.vasCount_1 || "",
        isShippingGst: allNewFeasibility[i]?.isShippingGst || "",
        isShippingGstB: allNewFeasibility[i]?.isShippingGstB || "",
        isShippingGstB1: allNewFeasibility[i]?.isShippingGstB1 || "",
        poRefNo: allNewFeasibility[i]?.poDetails?.poRefNo || "",
        poDate: allNewFeasibility[i]?.poDetails?.poDate || "",
        poIsoDate: allNewFeasibility[i]?.poDetails?.poIsoDate || "",
        irDate: allNewFeasibility[i]?.irDate || "",
        leasedLineBookingNo: allNewFeasibility[i]?.leasedLineBookingNo || "", // Duplicate key, you can remove this
        routerBookingNo: allNewFeasibility[i]?.routerBookingNo || "", // Duplicate key, you can remove this
        managedBookingNo: allNewFeasibility[i]?.managedBookingNo || "", // Duplicate key, you can remove this

        linkIdA_1: allNewFeasibility[i]?.linkIdA_1 || "", // Duplicate key, you can remove this
        linkIdB_1: allNewFeasibility[i]?.linkIdB_1 || "", // Duplicate key, you can remove this
        linkIdA_2: allNewFeasibility[i]?.linkIdA_2 || "",
        linkIdB_2: allNewFeasibility[i]?.linkIdB_2 || "",

        linkIdMNOC_1: allNewFeasibility[i]?.linkIdMNOC_1 || "",
        linkIdMNOC_2: allNewFeasibility[i]?.linkIdMNOC_2 || "",
        linkIdRouter_1: allNewFeasibility[i]?.linkIdRouter_1 || "",
        linkIdRouter_2: allNewFeasibility[i]?.linkIdRouter_2 || "",
      });
    }

    worksheet2.spliceRows(1, 0, [
      `Onesify Portal Date: ${currentDate}`,
    ]);
    const newHeadingRow1 = worksheet2.getRow(1);
    newHeadingRow1.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet2.mergeCells("A1:I1");

    worksheet2.spliceRows(2, 0, ["NSE-New"]);
    const newHeadingRow2 = worksheet2.getRow(2);
    newHeadingRow2.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet2.mergeCells("A2:I2");

    const newHeadingRow3 = worksheet2.getRow(3);
    newHeadingRow3.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "f2f2f2" },
      };
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    });

    worksheet2.views = [{ state: "frozen", ySplit: 3 }];

    worksheet2.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 2) {
        row.eachCell((cell) => {
          cell.alignment = { horizontal: "left" };
        });
      }
    });
    // 3  NSE-Modify_Bandwidth
    const worksheet3 = workbook.addWorksheet("NSE-Modify_Bandwidth");

    worksheet3.columns = [
      { header: "S.No", key: "SNo", width: 10 },
      { header: "Request ID", key: "reqId", width: 10 },
      { header: "Modify Type", key: "provisionType", width: 20 },
      { header: "Customer Code", key: "ebsAccountNo", width: 20 },
      { header: "Customer Name", key: "customerName", width: 40 },
      { header: "Status", key: "status", width: 20 },
      { header: "Booking No", key: "bookingNo", width: 20 },
      { header: "RouterBookingNo_1", key: "routerBookingNo_1", width: 20 },
      { header: "Point A Link ID", key: "pointALinkId", width: 15 },
      { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
      { header: "Existing B/w", key: "existingBandwidth", width: 20 },
      { header: "Proposed B/w", key: "proposedBandwidth", width: 20 },
      { header: "Service Provider", key: "provider", width: 20 },
      { header: "Existing ARC", key: "existingArc", width: 20 },
      { header: "Total OTC", key: "totalOtc", width: 15 },
      { header: "Total ARC", key: "totalArc", width: 15 },
      { header: "Total Price", key: "totalPrice", width: 15 },
      { header: "Point A ARC", key: "pointAarc", width: 15 },
      { header: "Point B ARC", key: "pointBarc", width: 15 },
      { header: "Point A OTC", key: "pointAotc", width: 15 },
      { header: "Point B OTC", key: "pointBotc", width: 15 },
      // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
      // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

      { header: "billaddress1", key: "billingAddress1", width: 30 },
      { header: "billaddress2", key: "billingAddress2", width: 30 },
      { header: "billaddress3", key: "billingAddress3", width: 30 },
      { header: "billcity", key: "billingCity", width: 20 },
      { header: "billstate", key: "billingState", width: 20 },
      { header: "billpincode", key: "billingPinCode", width: 15 },
      { header: "billgstNo", key: "billingGst", width: 20 },
      { header: "billsiteCode", key: "billingSiteCode", width: 20 },
      { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
      { header: "billto", key: "billingBillTo", width: 15 },
      { header: "billingAddressType", key: "billingAddressType", width: 20 },
      { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

      { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
      { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
      { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
      { header: "shipAcity", key: "shipAcity", width: 20 },
      { header: "shipAstate", key: "shipAstate", width: 20 },
      { header: "shipApincode", key: "shipApincode", width: 15 },
      { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
      { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
      { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
      { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 },
      { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 },

      { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
      { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
      { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
      { header: "shipBcity", key: "shipBcity", width: 20 },
      { header: "shipBstate", key: "shipBstate", width: 20 },
      { header: "shipBpincode", key: "shipBpincode", width: 15 },
      { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
      { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
      { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
      { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

      { header: "PO Ref No", key: "poRefNo", width: 20 },
      { header: "PO Date", key: "poDate", width: 15 },
      { header: "IR Date", key: "irDate", width: 15 },

      { header: "Request Date", key: "createdDate", width: 10 },
      { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
      { header: "Order Signed Date", key: "order_signedDate", width: 10 },
      { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
      { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


      { header: "SAC ID", key: "sacId", width: 20 },
      { header: "TAP IP", key: "tapIp", width: 20 },
      { header: "Scenerio", key: "scenario", width: 20 },
      { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 },
      // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
      // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
      // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
      // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
      // { header: 'Date', key: 'createdDate', width: 10 },
      // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
      // { header: 'distance', key: 'distance', width: 20 },
      // { header: 'capexCharge', key: 'capexCharge', width: 20 },
      // { header: 'opexCharge', key: 'opexCharge', width: 20 },
      // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
      // { header: 'tmcode', key: 'tmcode', width: 20 },
    ];

    for (let i = 0; i < allModifyFeasibility.length; i++) {
      const pairDetails = await allModifyFeasibility[i].pairDetails.map(
        (detail) => {
          return {
            type: detail?.type,
            billingPattern: detail?.billingPattern,
            provisionType: detail?.provisionType,

            // tmcode: detail?.currentDetails?.tmcode,
            // scenario: detail?.currentDetails?.scenario,
            // sacId: detail?.currentDetails?.sacId,
            // tapIp: detail?.currentDetails?.tapIp,
            // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
            // pointALinkId: detail?.currentDetails?.pointALinkId,
            // pointBLinkId: detail?.currentDetails?.pointBLinkId,
            // conectionType: detail?.currentDetails?.conectionType,
            // provider: detail?.currentDetails?.provider,
            // linkType: detail?.currentDetails?.linkType,
            // linkSpeed: detail?.currentDetails?.linkSpeed,
            // lastmiletype: detail?.currentDetails?.lastmiletype,
            // existingArc: detail?.currentDetails?.existingArc,
            // contractStartDate: detail?.currentDetails?.contractStartDate,
            // bandwidth: detail?.currentDetails?.bandwidth,
            pointALinkId: detail?.currentDetails?.pointALinkId,
            pointBLinkId: detail?.currentDetails?.pointBLinkId,
            existingBandwidth: detail?.currentDetails?.bandwidth,
            proposedBandwidth: detail?.proposedDetails?.requiredBandwidth,
            existingArc: detail?.currentDetails?.existingArc,

            shipAaddress1:
              detail?.currentDetails?.pointA?.shippingAddress.address1,
            shipAaddress2:
              detail?.currentDetails?.pointA?.shippingAddress.address2,
            shipAaddress3:
              detail?.currentDetails?.pointA?.shippingAddress.address3,
            shipAcity: detail?.currentDetails?.pointA?.shippingAddress.city,
            shipAstate: detail?.currentDetails?.pointA?.shippingAddress.state,
            shipApincode:
              detail?.currentDetails?.pointA?.shippingAddress.postalCode,
            shipAgstNo: detail?.currentDetails?.pointA?.shippingAddress.gstnNo,
            shipAshipTo:
              detail?.currentDetails?.pointA?.shippingAddress.shipToId,
            shipAshipTo1:
              detail?.currentDetails?.pointA?.shippingAddress.shipTo1,
            shipAsiteCode:
              detail?.currentDetails?.pointA?.shippingAddress.siteCode,
            shipAsiteCode1:
              detail?.currentDetails?.pointA?.shippingAddress.siteCode1,

            shipBaddress1:
              detail?.currentDetails?.pointB?.shippingAddress.address1,
            shipBaddress2:
              detail?.currentDetails?.pointB?.shippingAddress.address2,
            shipBaddress3:
              detail?.currentDetails?.pointB?.shippingAddress.address3,
            shipBcity: detail?.currentDetails?.pointB?.shippingAddress.city,
            shipBstate: detail?.currentDetails?.pointB?.shippingAddress.state,
            shipBpincode:
              detail?.currentDetails?.pointB?.shippingAddress.postalCode,
            shipBgstNo: detail?.currentDetails?.pointB?.shippingAddress.gstnNo,
            shipBshipTo:
              detail?.currentDetails?.pointB?.shippingAddress.shipToId,
            shipBshipTo1:
              detail?.currentDetails?.pointB?.shippingAddress.shipTo1,
            shipBsiteCode:
              detail?.currentDetails?.pointB?.shippingAddress.siteCode,
            sacId: detail?.proposedDetails?.sacId,
            requiredBandwidth: detail?.proposedDetails?.requiredBandwidth,
            distance: detail?.proposedDetails?.distance,
            capexCharge: detail?.proposedDetails?.capexCharge,
            opexCharge: detail?.proposedDetails?.opexCharge,
            feasibilityId: detail?.proposedDetails?.feasibilityId,
            tmcode: detail?.proposedDetails?.tmcode,
            scenario: detail?.proposedDetails?.scenario,
            tapIp: detail?.proposedDetails?.tapIp,
            bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
            provider: detail?.proposedDetails?.provider,

            pointAotc: detail?.pricingDetails?.pointA?.otc,
            pointAarc: detail?.pricingDetails?.pointA?.arc,
            pointBotc: detail?.pricingDetails?.pointB?.otc,
            pointBarc: detail?.pricingDetails?.pointB?.arc,
          };
        }
      );
      console.log(pairDetails);
      worksheet3.addRow({
        SNo: i + 1, // Auto-generated row number
        reqId: allModifyFeasibility[i].reqId,
        ebsAccountNo: allModifyFeasibility[i].ebsAccountNo,
        customerName: allModifyFeasibility[i].companyName,
        noOfLinks: allModifyFeasibility[i].noOfLink,
        status: allModifyFeasibility[i].status,
        bookingNo: allModifyFeasibility[i]?.bookingNo,
        routerBookingNo_1: allModifyFeasibility[i]?.routerBookingNo_1,
        pointAlinkId: allModifyFeasibility[i].pointAlinkId,
        pointBlinkId: allModifyFeasibility[i].pointBlinkId,

        // leasedLineBookingNo: allModifyFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
        // managedBookingNo: allModifyFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
        // routerBookingNo: '',  // Assuming no router info available

        billingAddress1: allModifyFeasibility[i].billingAddress?.address1 || "",
        billingAddress2: allModifyFeasibility[i].billingAddress?.address2 || "",
        billingAddress3: allModifyFeasibility[i].billingAddress?.address3 || "",
        billingCity: allModifyFeasibility[i].billingAddress?.city || "",
        billingState: allModifyFeasibility[i].billingAddress?.state || "",
        billingPinCode: allModifyFeasibility[i].billingAddress?.pinCode || "",
        billingGst: allModifyFeasibility[i].billingAddress?.gst || "",
        billingSiteCode: allModifyFeasibility[i].billingAddress?.siteCode || "",
        billingSiteCode1:
          allModifyFeasibility[i].billingAddress?.siteCode1 || "",
        billingAddressType:
          allModifyFeasibility[i].billingAddress?.addressType || "",
        billingBillTo: allModifyFeasibility[i].billingAddress?.billTo || "",
        billingBillTo1: allModifyFeasibility[i].billingAddress?.billTo1 || "",

        totalOtc: allModifyFeasibility[i].totalOtc || "",
        totalArc: allModifyFeasibility[i].totalArc || "",
        totalPrice: allModifyFeasibility[i].totalPrice || "",
        quoteType: allModifyFeasibility[i].quoteType || "",

        /* managedNocpoRefNo:allModifyFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
        managedNocpoDate:allModifyFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
        //existingArc:allModifyFeasibility[i]?.poDeatils?.currentDetails?.existingArc || "",
        poRefNo: allModifyFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
        poDate: allModifyFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
        irDate: allModifyFeasibility[i]?.irDate || "",

        createdDate: allModifyFeasibility[i]?.createdDate || "",
        order_sharedDate: allModifyFeasibility[i]?.order_sharedDate || "",
        order_signedDate: allModifyFeasibility[i]?.order_signedDate || "",
        order_completedDate: allModifyFeasibility[i]?.order_completedDate || "",
        order_implementedDate: allModifyFeasibility[i]?.order_implementedDate || "",
        ...pairDetails[0],
      });
    }

    worksheet3.spliceRows(1, 0, [`Onesify Portal Date: ${currentDate}`]);
    const newHeadingRowModify1 = worksheet3.getRow(1);
    newHeadingRowModify1.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet3.mergeCells("A1:I1");

    worksheet3.spliceRows(2, 0, ["NSE-Modify_Bandwidth"]);
    const newHeadingRowModify2 = worksheet3.getRow(2);
    newHeadingRowModify2.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet3.mergeCells("A2:I2");

    const newHeadingRowModify3 = worksheet3.getRow(3);
    newHeadingRowModify3.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "f2f2f2" },
      };
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    });

    worksheet3.views = [{ state: "frozen", ySplit: 3 }];

    worksheet3.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 2) {
        row.eachCell((cell) => {
          cell.alignment = { horizontal: "left" };
        });
      }
    });
    // 4  NSE-Modify_Address
    const worksheet4 = workbook.addWorksheet("NSE-Modify_Address");

    worksheet4.columns = [
      { header: "S.No", key: "SNo", width: 10 },
      { header: "Request ID", key: "reqId", width: 10 },
      { header: "Modify Type", key: "provisionType", width: 20 },
      { header: "Customer Code", key: "ebsAccountNo", width: 20 },
      { header: "Customer Name", key: "customerName", width: 40 },
      { header: "Status", key: "status", width: 20 },
      { header: "Booking No", key: "bookingNo", width: 20 },
      { header: "Point A Link ID", key: "pointALinkId", width: 15 },
      { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
      { header: "Existing B/w", key: "existingBandwidth", width: 20 },
      /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
      { header: "Service Provider", key: "provider", width: 20 },
      { header: "Total OTC", key: "totalOtc", width: 15 },
      { header: "Total ARC", key: "totalArc", width: 15 },
      { header: "Total Price", key: "totalPrice", width: 15 },
      { header: "Point A ARC", key: "pointAarc", width: 15 },
      { header: "Point B ARC", key: "pointBarc", width: 15 },
      { header: "Point A OTC", key: "pointAotc", width: 15 },
      { header: "Point B OTC", key: "pointBotc", width: 15 },
      // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
      // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

      { header: "billaddress1", key: "billingAddress1", width: 30 },
      { header: "billaddress2", key: "billingAddress2", width: 30 },
      { header: "billaddress3", key: "billingAddress3", width: 30 },
      { header: "billcity", key: "billingCity", width: 20 },
      { header: "billstate", key: "billingState", width: 20 },
      { header: "billpincode", key: "billingPinCode", width: 15 },
      { header: "billgstNo", key: "billingGst", width: 20 },
      { header: "billsiteCode", key: "billingSiteCode", width: 20 },
      { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
      { header: "billto", key: "billingBillTo", width: 15 },
      { header: "billingAddressType", key: "billingAddressType", width: 20 },
      { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

      { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
      { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
      { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
      { header: "shipAcity", key: "shipAcity", width: 20 },
      { header: "shipAstate", key: "shipAstate", width: 20 },
      { header: "shipApincode", key: "shipApincode", width: 15 },
      { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
      { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
      { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
      { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 },
      /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

      { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
      { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
      { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
      { header: "shipBcity", key: "shipBcity", width: 20 },
      { header: "shipBstate", key: "shipBstate", width: 20 },
      { header: "shipBpincode", key: "shipBpincode", width: 15 },
      { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
      { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
      { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
      { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

      { header: "PO Ref No", key: "poRefNo", width: 20 },
      { header: "PO Date", key: "poDate", width: 15 },
      { header: "IR Date", key: "irDate", width: 15 },

      { header: "Request Date", key: "createdDate", width: 10 },
      { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
      { header: "Order Signed Date", key: "order_signedDate", width: 10 },
      { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
      { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


      { header: "SAC ID", key: "sacId", width: 20 },
      { header: "TAP IP", key: "tapIp", width: 20 },
      { header: "Scenerio", key: "scenario", width: 20 },
      { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 },
      // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
      // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
      // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
      // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
      // { header: 'Date', key: 'createdDate', width: 10 },
      // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
      // { header: 'distance', key: 'distance', width: 20 },
      // { header: 'capexCharge', key: 'capexCharge', width: 20 },
      // { header: 'opexCharge', key: 'opexCharge', width: 20 },
      // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
      // { header: 'tmcode', key: 'tmcode', width: 20 },
    ];

    for (let i = 0; i < allModifyAddressFeasibility.length; i++) {
      const pairDetails = await allModifyAddressFeasibility[i].pairDetails.map(
        (detail) => {
          return {
            type: detail?.type,
            billingPattern: detail?.billingPattern,
            provisionType: detail?.provisionType,

            // tmcode: detail?.currentDetails?.tmcode,
            // scenario: detail?.currentDetails?.scenario,
            // sacId: detail?.currentDetails?.sacId,
            // tapIp: detail?.currentDetails?.tapIp,
            // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
            // pointALinkId: detail?.currentDetails?.pointALinkId,
            // pointBLinkId: detail?.currentDetails?.pointBLinkId,
            // conectionType: detail?.currentDetails?.conectionType,
            // provider: detail?.currentDetails?.provider,
            // linkType: detail?.currentDetails?.linkType,
            // linkSpeed: detail?.currentDetails?.linkSpeed,
            // lastmiletype: detail?.currentDetails?.lastmiletype,
            // existingArc: detail?.currentDetails?.existingArc,
            // contractStartDate: detail?.currentDetails?.contractStartDate,
            // bandwidth: detail?.currentDetails?.bandwidth,
            pointALinkId: detail?.currentDetails?.pointALinkId,
            pointBLinkId: detail?.currentDetails?.pointBLinkId,
            existingBandwidth: detail?.currentDetails?.bandwidth,
            /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

            shipAaddress1: detail?.proposedDetails?.pointA?.firstLineofAdddress,
            shipAaddress2:
              detail?.proposedDetails?.pointA?.secondLineofAdddress,
            shipAaddress3: detail?.proposedDetails?.pointA?.thirdLineofAdddress,
            shipAcity: detail?.proposedDetails?.pointA?.city,
            shipAstate: detail?.proposedDetails?.pointA?.state,
            shipApincode: detail?.proposedDetails?.pointA?.pincode,
            shipAgstNo: detail?.proposedDetails?.pointA?.gstnNo,
            shipAshipTo: detail?.proposedDetails?.pointA?.shipToId,
            shipAshipTo1: detail?.proposedDetails?.pointA?.shipTo1,
            shipAsiteCode: detail?.proposedDetails?.pointA?.shipSiteCode,
            /* shipAsiteCode1: detail?.proposedDetails?.pointA?.siteCode1, */

            shipBaddress1: detail?.proposedDetails?.pointB?.firstLineofAdddress,
            shipBaddress2:
              detail?.proposedDetails?.pointB?.secondLineofAdddress,
            shipBaddress3: detail?.proposedDetails?.pointB?.thirdLineofAdddress,
            shipBcity: detail?.proposedDetails?.pointB?.city,
            shipBstate: detail?.proposedDetails?.pointB?.state,
            shipBpincode: detail?.proposedDetails?.pointB?.pincode,
            shipBgstNo: detail?.proposedDetails?.pointB?.gstnNo,
            shipBshipTo: detail?.proposedDetails?.pointB?.shipToId,
            shipBshipTo1: detail?.proposedDetails?.pointB?.shipTo1,
            shipBsiteCode: detail?.proposedDetails?.pointB?.shipSiteCode,

            sacId: detail?.proposedDetails?.sacId,
            /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
            distance: detail?.proposedDetails?.distance,
            capexCharge: detail?.proposedDetails?.capexCharge,
            opexCharge: detail?.proposedDetails?.opexCharge,
            feasibilityId: detail?.proposedDetails?.feasibilityId,
            tmcode: detail?.proposedDetails?.tmcode,
            scenario: detail?.proposedDetails?.scenario,
            tapIp: detail?.proposedDetails?.tapIp,
            bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
            provider: detail?.proposedDetails?.provider,

            pointAotc: detail?.pricingDetails?.pointA?.otc,
            pointAarc: detail?.pricingDetails?.pointA?.arc,
            pointBotc: detail?.pricingDetails?.pointB?.otc,
            pointBarc: detail?.pricingDetails?.pointB?.arc,
          };
        }
      );
      console.log(pairDetails);
      worksheet4.addRow({
        SNo: i + 1, // Auto-generated row number
        reqId: allModifyAddressFeasibility[i].reqId,
        ebsAccountNo: allModifyAddressFeasibility[i].ebsAccountNo,
        customerName: allModifyAddressFeasibility[i].companyName,
        noOfLinks: allModifyAddressFeasibility[i].noOfLink,
        status: allModifyAddressFeasibility[i].status,
        bookingNo: allModifyAddressFeasibility[i]?.bookingNo,
        pointAlinkId: allModifyAddressFeasibility[i].pointAlinkId,
        pointBlinkId: allModifyAddressFeasibility[i].pointBlinkId,

        // leasedLineBookingNo: allModifyAddressFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
        // managedBookingNo: allModifyAddressFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
        // routerBookingNo: '',  // Assuming no router info available

        billingAddress1:
          allModifyAddressFeasibility[i].billingAddress?.address1 || "",
        billingAddress2:
          allModifyAddressFeasibility[i].billingAddress?.address2 || "",
        billingAddress3:
          allModifyAddressFeasibility[i].billingAddress?.address3 || "",
        billingCity: allModifyAddressFeasibility[i].billingAddress?.city || "",
        billingState:
          allModifyAddressFeasibility[i].billingAddress?.state || "",
        billingPinCode:
          allModifyAddressFeasibility[i].billingAddress?.pinCode || "",
        billingGst: allModifyAddressFeasibility[i].billingAddress?.gst || "",
        billingSiteCode:
          allModifyAddressFeasibility[i].billingAddress?.siteCode || "",
        billingSiteCode1:
          allModifyAddressFeasibility[i].billingAddress?.siteCode1 || "",
        billingAddressType:
          allModifyAddressFeasibility[i].billingAddress?.addressType || "",
        billingBillTo:
          allModifyAddressFeasibility[i].billingAddress?.billTo || "",
        billingBillTo1:
          allModifyAddressFeasibility[i].billingAddress?.billTo1 || "",

        totalOtc: allModifyAddressFeasibility[i].totalOtc || "",
        totalArc: allModifyAddressFeasibility[i].totalArc || "",
        totalPrice: allModifyAddressFeasibility[i].totalPrice || "",
        quoteType: allModifyAddressFeasibility[i].quoteType || "",

        /* managedNocpoRefNo:allModifyAddressFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
        managedNocpoDate:allModifyAddressFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
        poRefNo: allModifyAddressFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
        poDate: allModifyAddressFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
        irDate: allModifyAddressFeasibility[i]?.irDate || "",

        createdDate: allModifyAddressFeasibility[i]?.createdDate || "",
        order_sharedDate: allModifyAddressFeasibility[i]?.order_sharedDate || "",
        order_signedDate: allModifyAddressFeasibility[i]?.order_signedDate || "",
        order_completedDate: allModifyAddressFeasibility[i]?.order_completedDate || "",
        order_implementedDate: allModifyAddressFeasibility[i]?.order_implementedDate || "",
        ...pairDetails[0],
      });
    }

    worksheet4.spliceRows(1, 0, [`Onesify Portal Date: ${currentDate}`]);
    const newHeadingRowModifyAddress1 = worksheet4.getRow(1);
    newHeadingRowModifyAddress1.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet4.mergeCells("A1:I1");

    worksheet4.spliceRows(2, 0, ["NSE-Modify_Address"]);
    const newHeadingRowModifyAddress2 = worksheet4.getRow(2);
    newHeadingRowModifyAddress2.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet4.mergeCells("A2:I2");

    const newHeadingRowModifyAddress3 = worksheet4.getRow(3);
    newHeadingRowModifyAddress3.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "f2f2f2" },
      };
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    });

    worksheet4.views = [{ state: "frozen", ySplit: 3 }];

    worksheet4.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 2) {
        row.eachCell((cell) => {
          cell.alignment = { horizontal: "left" };
        });
      }
    });

    // 5  NSE-Pop Address
    const worksheet5 = workbook.addWorksheet("NSE-POP_Address");

    worksheet5.columns = [
      { header: "S.No", key: "SNo", width: 10 },
      { header: "Request ID", key: "reqId", width: 10 },
      { header: "Modify Type", key: "provisionType", width: 20 },
      { header: "Customer Code", key: "ebsAccountNo", width: 20 },
      { header: "Customer Name", key: "customerName", width: 40 },
      { header: "Status", key: "status", width: 20 },
      { header: "Booking No", key: "bookingNo", width: 20 },
      { header: "Point A Link ID", key: "pointALinkId", width: 15 },
      { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
      { header: "Order Type", key: "orderType", width: 15 },
      { header: "Existing B/w", key: "existingBandwidth", width: 20 },
      /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
      { header: "Service Provider", key: "provider", width: 20 },
      { header: "Total OTC", key: "totalOtc", width: 15 },
      { header: "Total ARC", key: "totalArc", width: 15 },
      { header: "Total Price", key: "totalPrice", width: 15 },
      { header: "Point A ARC", key: "pointAarc", width: 15 },
      { header: "Point B ARC", key: "pointBarc", width: 15 },
      { header: "Point A OTC", key: "pointAotc", width: 15 },
      { header: "Point B OTC", key: "pointBotc", width: 15 },
      // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
      // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

      { header: "billaddress1", key: "billingAddress1", width: 30 },
      { header: "billaddress2", key: "billingAddress2", width: 30 },
      { header: "billaddress3", key: "billingAddress3", width: 30 },
      { header: "billcity", key: "billingCity", width: 20 },
      { header: "billstate", key: "billingState", width: 20 },
      { header: "billpincode", key: "billingPinCode", width: 15 },
      { header: "billgstNo", key: "billingGst", width: 20 },
      { header: "billsiteCode", key: "billingSiteCode", width: 20 },
      { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
      { header: "billto", key: "billingBillTo", width: 15 },
      { header: "billingAddressType", key: "billingAddressType", width: 20 },
      { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

      /* { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
      { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
      { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
      { header: "shipAcity", key: "shipAcity", width: 20 },
      { header: "shipAstate", key: "shipAstate", width: 20 },
      { header: "shipApincode", key: "shipApincode", width: 15 },
      { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
      { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
      { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
      { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 }, */
      /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

      { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
      { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
      { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
      { header: "shipBcity", key: "shipBcity", width: 20 },
      { header: "shipBstate", key: "shipBstate", width: 20 },
      { header: "shipBpincode", key: "shipBpincode", width: 15 },
      { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
      { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
      { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
      { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

      { header: "PO Ref No", key: "poRefNo", width: 20 },
      { header: "PO Date", key: "poDate", width: 15 },
      { header: "IR Date", key: "irDate", width: 15 },

      { header: "Request Date", key: "createdDate", width: 10 },
      { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
      { header: "Order Signed Date", key: "order_signedDate", width: 10 },
      { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
      { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


      /*  { header: "SAC ID", key: "sacId", width: 20 },
       { header: "TAP IP", key: "tapIp", width: 20 },
       { header: "Scenerio", key: "scenario", width: 20 },
       { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 }, */
      // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
      // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
      // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
      // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
      // { header: 'Date', key: 'createdDate', width: 10 },
      // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
      // { header: 'distance', key: 'distance', width: 20 },
      // { header: 'capexCharge', key: 'capexCharge', width: 20 },
      // { header: 'opexCharge', key: 'opexCharge', width: 20 },
      // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
      // { header: 'tmcode', key: 'tmcode', width: 20 },
    ];

    for (let i = 0; i < allpopAddressFeasibility.length; i++) {
      const pairDetails = await allpopAddressFeasibility[i].pairDetails.map(
        (detail) => {
          return {
            type: detail?.type,
            billingPattern: detail?.billingPattern,
            provisionType: detail?.provisionType,

            // tmcode: detail?.currentDetails?.tmcode,
            // scenario: detail?.currentDetails?.scenario,
            // sacId: detail?.currentDetails?.sacId,
            // tapIp: detail?.currentDetails?.tapIp,
            // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
            // pointALinkId: detail?.currentDetails?.pointALinkId,
            // pointBLinkId: detail?.currentDetails?.pointBLinkId,
            // conectionType: detail?.currentDetails?.conectionType,
            // provider: detail?.currentDetails?.provider,
            // linkType: detail?.currentDetails?.linkType,
            // linkSpeed: detail?.currentDetails?.linkSpeed,
            // lastmiletype: detail?.currentDetails?.lastmiletype,
            // existingArc: detail?.currentDetails?.existingArc,
            // contractStartDate: detail?.currentDetails?.contractStartDate,
            // bandwidth: detail?.currentDetails?.bandwidth,
            pointALinkId: detail?.currentDetails?.pointALinkId,
            pointBLinkId: detail?.currentDetails?.pointBLinkId,
            existingBandwidth: detail?.currentDetails?.bandwidth,
            /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

            /* shipAaddress1: detail?.proposedDetails?.pointA?.firstLineofAdddress,
            shipAaddress2:
              detail?.proposedDetails?.pointA?.secondLineofAdddress,
            shipAaddress3: detail?.proposedDetails?.pointA?.thirdLineofAdddress,
            shipAcity: detail?.proposedDetails?.pointA?.city,
            shipAstate: detail?.proposedDetails?.pointA?.state,
            shipApincode: detail?.proposedDetails?.pointA?.pincode,
            shipAgstNo: detail?.proposedDetails?.pointA?.gstnNo,
            shipAshipTo: detail?.proposedDetails?.pointA?.shipToId,
            shipAshipTo1: detail?.proposedDetails?.pointA?.shipTo1,
            shipAsiteCode: detail?.proposedDetails?.pointA?.shipSiteCode, */
            /* shipAsiteCode1: detail?.proposedDetails?.pointA?.siteCode1, */

            shipBaddress1: detail?.proposedDetails?.pointB?.address1,
            shipBaddress2: detail?.proposedDetails?.pointB?.address2,
            shipBaddress3: detail?.proposedDetails?.pointB?.address3,
            shipBcity: detail?.proposedDetails?.pointB?.city,
            shipBstate: detail?.proposedDetails?.pointB?.state,
            shipBpincode: detail?.proposedDetails?.pointB?.pincode,
            shipBgstNo: detail?.proposedDetails?.pointB?.gstnNo,
            shipBshipTo: detail?.proposedDetails?.pointB?.shipAddress82?.siteUseId,
            shipBshipTo1: detail?.proposedDetails?.pointB?.shipTo1,
            shipBsiteCode: detail?.proposedDetails?.pointB?.shipAddress82?.siteCode,

            sacId: detail?.proposedDetails?.sacId,
            /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
            distance: detail?.proposedDetails?.distance,
            capexCharge: detail?.proposedDetails?.capexCharge,
            opexCharge: detail?.proposedDetails?.opexCharge,
            feasibilityId: detail?.proposedDetails?.feasibilityId,
            tmcode: detail?.proposedDetails?.tmcode,
            scenario: detail?.proposedDetails?.scenario,
            tapIp: detail?.proposedDetails?.tapIp,
            bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
            provider: detail?.proposedDetails?.provider,

            pointAotc: detail?.pricingDetails?.pointA?.otc,
            pointAarc: detail?.pricingDetails?.pointA?.arc,
            pointBotc: detail?.pricingDetails?.pointB?.otc,
            pointBarc: detail?.pricingDetails?.pointB?.arc,
          };
        }
      );
      console.log(pairDetails);
      worksheet5.addRow({
        SNo: i + 1, // Auto-generated row number
        reqId: allpopAddressFeasibility[i].reqId,
        ebsAccountNo: allpopAddressFeasibility[i].ebsAccountNo,
        customerName: allpopAddressFeasibility[i].companyName,
        noOfLinks: allpopAddressFeasibility[i].noOfLink,
        status: allpopAddressFeasibility[i].status,
        orderType: allpopAddressFeasibility[i].orderType,
        bookingNo: allpopAddressFeasibility[i]?.bookingNo,
        pointAlinkId: allpopAddressFeasibility[i].pointAlinkId,
        pointBlinkId: allpopAddressFeasibility[i].pointBlinkId,

        // leasedLineBookingNo: allpopAddressFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
        // managedBookingNo: allpopAddressFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
        // routerBookingNo: '',  // Assuming no router info available

        billingAddress1:
          allpopAddressFeasibility[i].billingAddress?.address1 || "",
        billingAddress2:
          allpopAddressFeasibility[i].billingAddress?.address2 || "",
        billingAddress3:
          allpopAddressFeasibility[i].billingAddress?.address3 || "",
        billingCity: allpopAddressFeasibility[i].billingAddress?.city || "",
        billingState:
          allpopAddressFeasibility[i].billingAddress?.state || "",
        billingPinCode:
          allpopAddressFeasibility[i].billingAddress?.pinCode || "",
        billingGst: allpopAddressFeasibility[i].billingAddress?.gst || "",
        billingSiteCode:
          allpopAddressFeasibility[i].billingAddress?.siteCode || "",
        billingSiteCode1:
          allpopAddressFeasibility[i].billingAddress?.siteCode1 || "",
        billingAddressType:
          allpopAddressFeasibility[i].billingAddress?.addressType || "",
        billingBillTo:
          allpopAddressFeasibility[i].billingAddress?.billTo || "",
        billingBillTo1:
          allpopAddressFeasibility[i].billingAddress?.billTo1 || "",

        totalOtc: allpopAddressFeasibility[i].totalOtc || "",
        totalArc: allpopAddressFeasibility[i].totalArc || "",
        totalPrice: allpopAddressFeasibility[i].totalPrice || "",
        quoteType: allpopAddressFeasibility[i].quoteType || "",

        /* managedNocpoRefNo:allpopAddressFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
        managedNocpoDate:allpopAddressFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
        poRefNo: allpopAddressFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
        poDate: allpopAddressFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
        irDate: allpopAddressFeasibility[i]?.irDate || "",

        createdDate: allpopAddressFeasibility[i]?.createdDate || "",
        order_sharedDate: allpopAddressFeasibility[i]?.order_sharedDate || "",
        order_signedDate: allpopAddressFeasibility[i]?.order_signedDate || "",
        order_completedDate: allpopAddressFeasibility[i]?.order_completedDate || "",
        order_implementedDate: allpopAddressFeasibility[i]?.order_implementedDate || "",
        ...pairDetails[0],
      });
    }

    worksheet5.spliceRows(1, 0, [`Onesify Portal Date: ${currentDate}`]);
    const newHeadingRowpopAddress1 = worksheet5.getRow(1);
    newHeadingRowpopAddress1.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet5.mergeCells("A1:I1");

    worksheet5.spliceRows(2, 0, ["NSE-POP_Address"]);
    const newHeadingRowpopAddress2 = worksheet5.getRow(2);
    newHeadingRowpopAddress2.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet5.mergeCells("A2:I2");

    const newHeadingRowpopAddress3 = worksheet5.getRow(3)
    newHeadingRowpopAddress3.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "f2f2f2" },
      };
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    });

    worksheet5.views = [{ state: "frozen", ySplit: 3 }];

    worksheet5.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 2) {
        row.eachCell((cell) => {
          cell.alignment = { horizontal: "left" };
        });
      }
    });
    // add router 6
    const worksheet6 = workbook.addWorksheet("NSE-Add_Router");

    worksheet6.columns = [
      { header: "S.No", key: "SNo", width: 10 },
      { header: "Request ID", key: "reqId", width: 10 },
      { header: "Modify Type", key: "provisionType", width: 20 },
      { header: "Customer Code", key: "ebsAccountNo", width: 20 },
      { header: "Customer Name", key: "customerName", width: 40 },
      { header: "Status", key: "status", width: 20 },
      { header: "Router Quantity", key: "quantity", width: 20 },
      { header: "RouterBookingNo_1", key: "routerBookingNo_1", width: 20 },
      { header: "RouterBookingNo_2", key: "routerBookingNo_2", width: 20 },
      { header: "Point A Link ID", key: "pointALinkId", width: 15 },
      { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
      { header: "Existing B/w", key: "existingBandwidth", width: 20 },
      /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
      { header: "Service Provider", key: "provider", width: 20 },
      { header: "Total OTC", key: "totalOtc", width: 15 },
      { header: "Total ARC", key: "totalArc", width: 15 },
      { header: "Insallation Charges1", key: "InsallationCharges1", width: 15 },
      { header: "Router Charges1", key: "RouterCharges1", width: 15 },
      { header: "Insallation Charges2", key: "InsallationCharges2", width: 15 },
      { header: "Router Charges2", key: "RouterCharges2", width: 15 },
      //{ header: "Point B OTC", key: "pointBotc", width: 15 },
      // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
      // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

      { header: "billaddress1", key: "billingAddress1", width: 30 },
      { header: "billaddress2", key: "billingAddress2", width: 30 },
      { header: "billaddress3", key: "billingAddress3", width: 30 },
      { header: "billcity", key: "billingCity", width: 20 },
      { header: "billstate", key: "billingState", width: 20 },
      { header: "billpincode", key: "billingPinCode", width: 15 },
      { header: "billgstNo", key: "billingGst", width: 20 },
      { header: "billsiteCode", key: "billingSiteCode", width: 20 },
      { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
      { header: "billto", key: "billingBillTo", width: 15 },
      { header: "billingAddressType", key: "billingAddressType", width: 20 },
      { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

      { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
      { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
      { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
      { header: "shipAcity", key: "shipAcity", width: 20 },
      { header: "shipAstate", key: "shipAstate", width: 20 },
      { header: "shipApincode", key: "shipApincode", width: 15 },
      { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
      { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
      { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
      { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 },
      /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

      { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
      { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
      { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
      { header: "shipBcity", key: "shipBcity", width: 20 },
      { header: "shipBstate", key: "shipBstate", width: 20 },
      { header: "shipBpincode", key: "shipBpincode", width: 15 },
      { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
      { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
      { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
      { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

      { header: "PO Ref No", key: "poRefNo", width: 20 },
      { header: "PO Date", key: "poDate", width: 15 },
      { header: "IR Date", key: "irDate", width: 15 },

      { header: "Request Date", key: "createdDate", width: 10 },
      { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
      { header: "Order Signed Date", key: "order_signedDate", width: 10 },
      { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
      { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


      /*  { header: "SAC ID", key: "sacId", width: 20 },
       { header: "TAP IP", key: "tapIp", width: 20 },
       { header: "Scenerio", key: "scenario", width: 20 },
       { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 }, */
      // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
      // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
      // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
      // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
      // { header: 'Date', key: 'createdDate', width: 10 },
      // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
      // { header: 'distance', key: 'distance', width: 20 },
      // { header: 'capexCharge', key: 'capexCharge', width: 20 },
      // { header: 'opexCharge', key: 'opexCharge', width: 20 },
      // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
      // { header: 'tmcode', key: 'tmcode', width: 20 },
    ];

    for (let i = 0; i < allAddRouterFeasibility.length; i++) {
      const pairDetails = await allAddRouterFeasibility[i].pairDetails.map(
        (detail) => {
          return {
            type: detail?.type,
            billingPattern: detail?.billingPattern,
            provisionType: detail?.provisionType,

            // tmcode: detail?.currentDetails?.tmcode,
            // scenario: detail?.currentDetails?.scenario,
            // sacId: detail?.currentDetails?.sacId,
            // tapIp: detail?.currentDetails?.tapIp,
            // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
            // pointALinkId: detail?.currentDetails?.pointALinkId,
            // pointBLinkId: detail?.currentDetails?.pointBLinkId,
            // conectionType: detail?.currentDetails?.conectionType,
            // provider: detail?.currentDetails?.provider,
            // linkType: detail?.currentDetails?.linkType,
            // linkSpeed: detail?.currentDetails?.linkSpeed,
            // lastmiletype: detail?.currentDetails?.lastmiletype,
            // existingArc: detail?.currentDetails?.existingArc,
            // contractStartDate: detail?.currentDetails?.contractStartDate,
            // bandwidth: detail?.currentDetails?.bandwidth,
            pointALinkId: detail?.currentDetails?.pointALinkId,
            pointBLinkId: detail?.currentDetails?.pointBLinkId,
            existingBandwidth: detail?.currentDetails?.bandwidth,
            /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

            shipAaddress1: detail?.currentDetails?.pointA?.shipAddress425?.address1,
            shipAaddress2: detail?.currentDetails?.pointA?.shipAddress425?.address2,
            shipAaddress3: detail?.currentDetails?.pointA?.shipAddress425?.address3,
            shipAcity: detail?.currentDetails?.pointA?.shipAddress425?.city,
            shipAstate: detail?.currentDetails?.pointA?.shipAddress425?.state,
            shipApincode: detail?.currentDetails?.pointA?.shipAddress425?.pincode,
            shipAgstNo: detail?.currentDetails?.pointA?.shipAddress425?.gst,
            shipAshipTo: detail?.currentDetails?.pointA?.shipAddress425?.siteUseId,
            shipAshipTo1: detail?.currentDetails?.pointA?.shipAddress425?.siteCode,
            shipAsiteCode: detail?.currentDetails?.pointA?.shipAddress425?.shipSiteCode,
            /* shipAsiteCode1: detail?.currentDetails?.pointA?.siteCode1, */

            shipBaddress1: detail?.currentDetails?.pointB?.shipAddress425?.address1,
            shipBaddress2: detail?.currentDetails?.pointB?.shipAddress425?.address2,
            shipBaddress3: detail?.currentDetails?.pointB?.shipAddress425?.address3,
            shipBcity: detail?.currentDetails?.pointB?.shipAddress425?.city,
            shipBstate: detail?.currentDetails?.pointB?.shipAddress425?.state,
            shipBpincode: detail?.currentDetails?.pointB?.shipAddress425?.pincode,
            shipBgstNo: detail?.currentDetails?.pointB?.shipAddress425?.gst,
            shipBshipTo: detail?.currentDetails?.pointB?.shipAddress425?.siteUseId,
            shipBshipTo1: detail?.currentDetails?.pointB?.shipAddress425?.siteCode,
            shipBsiteCode: detail?.currentDetails?.pointB?.shipAddress425?.shipSiteCode,

            sacId: detail?.proposedDetails?.sacId,
            /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
            distance: detail?.proposedDetails?.distance,
            capexCharge: detail?.proposedDetails?.capexCharge,
            opexCharge: detail?.proposedDetails?.opexCharge,
            feasibilityId: detail?.proposedDetails?.feasibilityId,
            tmcode: detail?.proposedDetails?.tmcode,
            scenario: detail?.proposedDetails?.scenario,
            tapIp: detail?.proposedDetails?.tapIp,
            bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
            provider: detail?.proposedDetails?.provider,

            InsallationCharges1: detail?.pricingDetails?.install,
            RouterCharges1: detail?.pricingDetails?.router,
            InsallationCharges2: detail?.pricingDetails?.install,
            RouterCharges2: detail?.pricingDetails?.router,
          };
        }
      );
      console.log(pairDetails);
      worksheet6.addRow({
        SNo: i + 1, // Auto-generated row number
        reqId: allAddRouterFeasibility[i].reqId,
        ebsAccountNo: allAddRouterFeasibility[i].ebsAccountNo,
        customerName: allAddRouterFeasibility[i].companyName,
        noOfLinks: allAddRouterFeasibility[i].noOfLink,
        status: allAddRouterFeasibility[i].status,
        quantity: allAddRouterFeasibility[i].quantity,
        routerBookingNo_1: allAddRouterFeasibility[i]?.routerBookingNo_1,
        routerBookingNo_2: allAddRouterFeasibility[i]?.routerBookingNo_2,
        pointAlinkId: allAddRouterFeasibility[i].pointAlinkId,
        pointBlinkId: allAddRouterFeasibility[i].pointBlinkId,

        // leasedLineBookingNo: allAddRouterFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
        // managedBookingNo: allAddRouterFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
        // routerBookingNo: '',  // Assuming no router info available

        billingAddress1:
          allAddRouterFeasibility[i].billingAddress?.address1 || "",
        billingAddress2:
          allAddRouterFeasibility[i].billingAddress?.address2 || "",
        billingAddress3:
          allAddRouterFeasibility[i].billingAddress?.address3 || "",
        billingCity: allAddRouterFeasibility[i].billingAddress?.city || "",
        billingState:
          allAddRouterFeasibility[i].billingAddress?.state || "",
        billingPinCode:
          allAddRouterFeasibility[i].billingAddress?.pinCode || "",
        billingGst: allAddRouterFeasibility[i].billingAddress?.gst || "",
        billingSiteCode:
          allAddRouterFeasibility[i].billingAddress?.siteCode || "",
        billingSiteCode1:
          allAddRouterFeasibility[i].billingAddress?.siteCode1 || "",
        billingAddressType:
          allAddRouterFeasibility[i].billingAddress?.addressType || "",
        billingBillTo:
          allAddRouterFeasibility[i].billingAddress?.billTo || "",
        billingBillTo1:
          allAddRouterFeasibility[i].billingAddress?.billTo1 || "",

        totalOtc: allAddRouterFeasibility[i].totalOtc || "",
        totalArc: allAddRouterFeasibility[i].totalArc || "",
        totalPrice: allAddRouterFeasibility[i].totalPrice || "",
        quoteType: allAddRouterFeasibility[i].quoteType || "",

        /* managedNocpoRefNo:allAddRouterFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
        managedNocpoDate:allAddRouterFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
        poRefNo: allAddRouterFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
        poDate: allAddRouterFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
        irDate: allAddRouterFeasibility[i]?.irDate || "",

        createdDate: allAddRouterFeasibility[i]?.createdDate || "",
        order_sharedDate: allAddRouterFeasibility[i]?.order_sharedDate || "",
        order_signedDate: allAddRouterFeasibility[i]?.order_signedDate || "",
        order_completedDate: allAddRouterFeasibility[i]?.order_completedDate || "",
        order_implementedDate: allAddRouterFeasibility[i]?.order_implementedDate || "",
        ...pairDetails[0],
      });
    }

    worksheet6.spliceRows(1, 0, [`Onesify Portal Date: ${currentDate}`]);
    const newHeadingRowaddRouter1 = worksheet6.getRow(1);
    newHeadingRowaddRouter1.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet6.mergeCells("A1:I1");

    worksheet6.spliceRows(2, 0, ["NSE-Add_Router"]);
    const newHeadingRowaddRouter2 = worksheet6.getRow(2);
    newHeadingRowaddRouter2.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet6.mergeCells("A2:I2");

    const newHeadingRowaddRouter3 = worksheet6.getRow(3)
    newHeadingRowaddRouter3.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "f2f2f2" },
      };
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    });

    worksheet6.views = [{ state: "frozen", ySplit: 3 }];

    worksheet6.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 2) {
        row.eachCell((cell) => {
          cell.alignment = { horizontal: "left" };
        });
      }
    });
    // add MergeDemerge 7
    const worksheet7 = workbook.addWorksheet("NSE-Merge_Demerge");

    worksheet7.columns = [
      { header: "S.No", key: "SNo", width: 10 },
      { header: "Request ID", key: "reqId", width: 10 },
      { header: "Modify Type", key: "provisionType", width: 20 },
      { header: "Activity", key: "activity", width: 20 },
      { header: "Customer Code", key: "ebsAccountNo", width: 20 },
      { header: "Customer Name", key: "customerName", width: 40 },
      { header: "Status", key: "status", width: 20 },
      { header: "Router Quantity", key: "quantity", width: 20 },
      { header: "RouterBookingNo_1", key: "routerBookingNo_1", width: 20 },
      { header: "RouterBookingNo_2", key: "routerBookingNo_2", width: 20 },
      { header: "Point A Link ID", key: "pointALinkId", width: 15 },
      { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
      { header: "Existing B/w", key: "existingBandwidth", width: 20 },
      /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
      { header: "Service Provider", key: "provider", width: 20 },
      { header: "Total OTC", key: "totalOtc", width: 15 },
      { header: "Total ARC", key: "totalArc", width: 15 },
      { header: "Insallation Charges1", key: "InsallationCharges1", width: 15 },
      { header: "Router Charges1", key: "RouterCharges1", width: 15 },
      { header: "Insallation Charges2", key: "InsallationCharges2", width: 15 },
      { header: "Router Charges2", key: "RouterCharges2", width: 15 },
      //{ header: "Point B OTC", key: "pointBotc", width: 15 },
      // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
      // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

      { header: "billaddress1", key: "billingAddress1", width: 30 },
      { header: "billaddress2", key: "billingAddress2", width: 30 },
      { header: "billaddress3", key: "billingAddress3", width: 30 },
      { header: "billcity", key: "billingCity", width: 20 },
      { header: "billstate", key: "billingState", width: 20 },
      { header: "billpincode", key: "billingPinCode", width: 15 },
      { header: "billgstNo", key: "billingGst", width: 20 },
      { header: "billsiteCode", key: "billingSiteCode", width: 20 },
      { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
      { header: "billto", key: "billingBillTo", width: 15 },
      { header: "billingAddressType", key: "billingAddressType", width: 20 },
      { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

      { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
      { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
      { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
      { header: "shipAcity", key: "shipAcity", width: 20 },
      { header: "shipAstate", key: "shipAstate", width: 20 },
      { header: "shipApincode", key: "shipApincode", width: 15 },
      { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
      { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
      { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
      { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 },
      /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

      { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
      { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
      { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
      { header: "shipBcity", key: "shipBcity", width: 20 },
      { header: "shipBstate", key: "shipBstate", width: 20 },
      { header: "shipBpincode", key: "shipBpincode", width: 15 },
      { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
      { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
      { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
      { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

      { header: "PO Ref No", key: "poRefNo", width: 20 },
      { header: "PO Date", key: "poDate", width: 15 },
      { header: "IR Date", key: "irDate", width: 15 },

      { header: "Request Date", key: "createdDate", width: 10 },
      { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
      { header: "Order Signed Date", key: "order_signedDate", width: 10 },
      { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
      { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


      /*  { header: "SAC ID", key: "sacId", width: 20 },
       { header: "TAP IP", key: "tapIp", width: 20 },
       { header: "Scenerio", key: "scenario", width: 20 },
       { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 }, */
      // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
      // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
      // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
      // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
      // { header: 'Date', key: 'createdDate', width: 10 },
      // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
      // { header: 'distance', key: 'distance', width: 20 },
      // { header: 'capexCharge', key: 'capexCharge', width: 20 },
      // { header: 'opexCharge', key: 'opexCharge', width: 20 },
      // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
      // { header: 'tmcode', key: 'tmcode', width: 20 },
    ];

    for (let i = 0; i < allMergeDemergeFeasibility.length; i++) {
      const pairDetails = await allMergeDemergeFeasibility[i].pairDetails.map(
        (detail) => {
          return {
            type: detail?.type,
            billingPattern: detail?.billingPattern,
            provisionType: detail?.provisionType,
            activity: detail?.proposedDetails?.merge === true ? "Merge" : "Demerge",

            // tmcode: detail?.currentDetails?.tmcode,
            // scenario: detail?.currentDetails?.scenario,
            // sacId: detail?.currentDetails?.sacId,
            // tapIp: detail?.currentDetails?.tapIp,
            // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
            // pointALinkId: detail?.currentDetails?.pointALinkId,
            // pointBLinkId: detail?.currentDetails?.pointBLinkId,
            // conectionType: detail?.currentDetails?.conectionType,
            // provider: detail?.currentDetails?.provider,
            // linkType: detail?.currentDetails?.linkType,
            // linkSpeed: detail?.currentDetails?.linkSpeed,
            // lastmiletype: detail?.currentDetails?.lastmiletype,
            // existingArc: detail?.currentDetails?.existingArc,
            // contractStartDate: detail?.currentDetails?.contractStartDate,
            // bandwidth: detail?.currentDetails?.bandwidth,
            pointALinkId: detail?.currentDetails?.pointALinkId,
            pointBLinkId: detail?.currentDetails?.pointBLinkId,
            existingBandwidth: detail?.currentDetails?.bandwidth,
            /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

            shipAaddress1: detail?.currentDetails?.pointA?.shipAddress425?.address1,
            shipAaddress2: detail?.currentDetails?.pointA?.shipAddress425?.address2,
            shipAaddress3: detail?.currentDetails?.pointA?.shipAddress425?.address3,
            shipAcity: detail?.currentDetails?.pointA?.shipAddress425?.city,
            shipAstate: detail?.currentDetails?.pointA?.shipAddress425?.state,
            shipApincode: detail?.currentDetails?.pointA?.shipAddress425?.pincode,
            shipAgstNo: detail?.currentDetails?.pointA?.shipAddress425?.gst,
            shipAshipTo: detail?.currentDetails?.pointA?.shipAddress425?.siteUseId,
            shipAshipTo1: detail?.currentDetails?.pointA?.shipAddress425?.siteCode,
            shipAsiteCode: detail?.currentDetails?.pointA?.shipAddress425?.shipSiteCode,
            /* shipAsiteCode1: detail?.currentDetails?.pointA?.siteCode1, */

            shipBaddress1: detail?.currentDetails?.pointB?.shipAddress425?.address1,
            shipBaddress2: detail?.currentDetails?.pointB?.shipAddress425?.address2,
            shipBaddress3: detail?.currentDetails?.pointB?.shipAddress425?.address3,
            shipBcity: detail?.currentDetails?.pointB?.shipAddress425?.city,
            shipBstate: detail?.currentDetails?.pointB?.shipAddress425?.state,
            shipBpincode: detail?.currentDetails?.pointB?.shipAddress425?.pincode,
            shipBgstNo: detail?.currentDetails?.pointB?.shipAddress425?.gst,
            shipBshipTo: detail?.currentDetails?.pointB?.shipAddress425?.siteUseId,
            shipBshipTo1: detail?.currentDetails?.pointB?.shipAddress425?.siteCode,
            shipBsiteCode: detail?.currentDetails?.pointB?.shipAddress425?.shipSiteCode,

            sacId: detail?.proposedDetails?.sacId,
            /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
            distance: detail?.proposedDetails?.distance,
            capexCharge: detail?.proposedDetails?.capexCharge,
            opexCharge: detail?.proposedDetails?.opexCharge,
            feasibilityId: detail?.proposedDetails?.feasibilityId,
            tmcode: detail?.proposedDetails?.tmcode,
            scenario: detail?.proposedDetails?.scenario,
            tapIp: detail?.proposedDetails?.tapIp,
            bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
            provider: detail?.proposedDetails?.provider,

            InsallationCharges1: detail?.pricingDetails?.install,
            RouterCharges1: detail?.pricingDetails?.router,
            InsallationCharges2: detail?.pricingDetails?.install,
            RouterCharges2: detail?.pricingDetails?.router,
          };
        }
      );
      console.log(pairDetails);
      worksheet7.addRow({
        SNo: i + 1, // Auto-generated row number
        reqId: allMergeDemergeFeasibility[i].reqId,
        ebsAccountNo: allMergeDemergeFeasibility[i].ebsAccountNo,
        customerName: allMergeDemergeFeasibility[i].companyName,
        noOfLinks: allMergeDemergeFeasibility[i].noOfLink,
        status: allMergeDemergeFeasibility[i].status,
        quantity: allMergeDemergeFeasibility[i].quantity,
        routerBookingNo_1: allMergeDemergeFeasibility[i]?.routerBookingNo_1,
        routerBookingNo_2: allMergeDemergeFeasibility[i]?.routerBookingNo_2,
        pointAlinkId: allMergeDemergeFeasibility[i].pointAlinkId,
        pointBlinkId: allMergeDemergeFeasibility[i].pointBlinkId,

        // leasedLineBookingNo: allMergeDemergeFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
        // managedBookingNo: allMergeDemergeFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
        // routerBookingNo: '',  // Assuming no router info available

        billingAddress1:
          allMergeDemergeFeasibility[i].billingAddress?.address1 || "",
        billingAddress2:
          allMergeDemergeFeasibility[i].billingAddress?.address2 || "",
        billingAddress3:
          allMergeDemergeFeasibility[i].billingAddress?.address3 || "",
        billingCity: allMergeDemergeFeasibility[i].billingAddress?.city || "",
        billingState:
          allMergeDemergeFeasibility[i].billingAddress?.state || "",
        billingPinCode:
          allMergeDemergeFeasibility[i].billingAddress?.pinCode || "",
        billingGst: allMergeDemergeFeasibility[i].billingAddress?.gst || "",
        billingSiteCode:
          allMergeDemergeFeasibility[i].billingAddress?.siteCode || "",
        billingSiteCode1:
          allMergeDemergeFeasibility[i].billingAddress?.siteCode1 || "",
        billingAddressType:
          allMergeDemergeFeasibility[i].billingAddress?.addressType || "",
        billingBillTo:
          allMergeDemergeFeasibility[i].billingAddress?.billTo || "",
        billingBillTo1:
          allMergeDemergeFeasibility[i].billingAddress?.billTo1 || "",

        totalOtc: allMergeDemergeFeasibility[i].totalOtc || "",
        totalArc: allMergeDemergeFeasibility[i].totalArc || "",
        totalPrice: allMergeDemergeFeasibility[i].totalPrice || "",
        quoteType: allMergeDemergeFeasibility[i].quoteType || "",

        /* managedNocpoRefNo:allMergeDemergeFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
        managedNocpoDate:allMergeDemergeFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
        poRefNo: allMergeDemergeFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
        poDate: allMergeDemergeFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
        irDate: allMergeDemergeFeasibility[i]?.irDate || "",

        createdDate: allMergeDemergeFeasibility[i]?.createdDate || "",
        order_sharedDate: allMergeDemergeFeasibility[i]?.order_sharedDate || "",
        order_signedDate: allMergeDemergeFeasibility[i]?.order_signedDate || "",
        order_completedDate: allMergeDemergeFeasibility[i]?.order_completedDate || "",
        order_implementedDate: allMergeDemergeFeasibility[i]?.order_implementedDate || "",
        ...pairDetails[0],
      });
    }

    worksheet7.spliceRows(1, 0, [`Onesify Portal Date: ${currentDate}`]);
    const newHeadingRowaddMegeDemerge1 = worksheet7.getRow(1);
    newHeadingRowaddMegeDemerge1.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet7.mergeCells("A1:I1");

    worksheet7.spliceRows(2, 0, ["NSE-Add_Router"]);
    const newHeadingRowaddMegeDemerge2 = worksheet7.getRow(2);
    newHeadingRowaddMegeDemerge2.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet7.mergeCells("A2:I2");

    const newHeadingRowaddMegeDemerge3 = worksheet7.getRow(3)
    newHeadingRowaddMegeDemerge3.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "f2f2f2" },
      };
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    });

    worksheet7.views = [{ state: "frozen", ySplit: 3 }];

    worksheet7.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 2) {
        row.eachCell((cell) => {
          cell.alignment = { horizontal: "left" };
        });
      }
    });

    // add RouterAmc 8
    const worksheet8 = workbook.addWorksheet("NSE-Router_AMC");

    worksheet8.columns = [
      { header: "S.No", key: "SNo", width: 10 },
      { header: "Request ID", key: "reqId", width: 10 },
      { header: "Modify Type", key: "provisionType", width: 20 },
      { header: "Activity", key: "activity", width: 20 },
      { header: "Customer Code", key: "ebsAccountNo", width: 20 },
      { header: "Customer Name", key: "customerName", width: 40 },
      { header: "Order Type", key: "orderType", width: 15 },
      { header: "Serial Number", key: "serialNumber", width: 15 },
      { header: "Point A Link ID", key: "pointALinkId", width: 40 },
      { header: "Managed NOC Link ID", key: "managedNocLinkId", width: 40 },
      { header: "Status", key: "status", width: 20 },
      //{ header: "Router Quantity", key: "quantity", width: 20 },
      { header: "RouterBookingNo", key: "routerBookingNo", width: 20 },
      { header: "Router Link ID", key: "routerLinkId", width: 15 },
      /*  { header: "RouterBookingNo_2", key: "routerBookingNo_2", width: 20 },
       { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
       { header: "Existing B/w", key: "existingBandwidth", width: 20 }, */
      /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
      //{ header: "Service Provider", key: "provider", width: 20 },
      { header: "Total OTC", key: "totalOtc", width: 15 },
      { header: "Total ARC", key: "totalArc", width: 15 },
      //{ header: "Insallation Charges1", key: "InsallationCharges1", width: 15 },
      //{ header: "Router Charges1", key: "RouterCharges1", width: 15 },
      //{ header: "Insallation Charges2", key: "InsallationCharges2", width: 15 },
      //{ header: "Router Charges2", key: "RouterCharges2", width: 15 },
      //{ header: "Point B OTC", key: "pointBotc", width: 15 },
      // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
      // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

      { header: "billaddress1", key: "billingAddress1", width: 30 },
      { header: "billaddress2", key: "billingAddress2", width: 30 },
      { header: "billaddress3", key: "billingAddress3", width: 30 },
      { header: "billcity", key: "billingCity", width: 20 },
      { header: "billstate", key: "billingState", width: 20 },
      { header: "billpincode", key: "billingPinCode", width: 15 },
      { header: "billgstNo", key: "billingGst", width: 20 },
      { header: "billsiteCode", key: "billingSiteCode", width: 20 },
      { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
      { header: "billto", key: "billingBillTo", width: 15 },
      { header: "billingAddressType", key: "billingAddressType", width: 20 },
      { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

      { header: "shipaddress1", key: "shipAaddress1", width: 30 },
      { header: "shipaddress2", key: "shipAaddress2", width: 30 },
      { header: "shipaddress3", key: "shipAaddress3", width: 30 },
      { header: "shipcity", key: "shipAcity", width: 20 },
      { header: "shipstate", key: "shipAstate", width: 20 },
      { header: "shippincode", key: "shipApincode", width: 15 },
      { header: "shipgstNo", key: "shipAgstNo", width: 20 },
      { header: "shipshipTo", key: "shipAshipTo", width: 15 },
      { header: "shipshipTo1", key: "shipAshipTo1", width: 15 },
      { header: "shipsiteCode", key: "shipAsiteCode", width: 20 },
      { header: "shipsiteCode1", key: "shipAsiteCode1", width: 20 },
      /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

      /*   { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
        { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
        { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
        { header: "shipBcity", key: "shipBcity", width: 20 },
        { header: "shipBstate", key: "shipBstate", width: 20 },
        { header: "shipBpincode", key: "shipBpincode", width: 15 },
        { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
        { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
        { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
        { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 }, */

      { header: "PO Ref No", key: "poRefNo", width: 20 },
      { header: "PO Date", key: "poDate", width: 15 },
      { header: "IR Date", key: "irDate", width: 15 },

      { header: "Request Date", key: "createdDate", width: 10 },
      { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
      { header: "Order Signed Date", key: "order_signedDate", width: 10 },
      { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
      { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


      /*  { header: "SAC ID", key: "sacId", width: 20 },
       { header: "TAP IP", key: "tapIp", width: 20 },
       { header: "Scenerio", key: "scenario", width: 20 },
       { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 }, */
      // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
      // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
      // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
      // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
      // { header: 'Date', key: 'createdDate', width: 10 },
      // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
      // { header: 'distance', key: 'distance', width: 20 },
      // { header: 'capexCharge', key: 'capexCharge', width: 20 },
      // { header: 'opexCharge', key: 'opexCharge', width: 20 },
      // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
      // { header: 'tmcode', key: 'tmcode', width: 20 },
    ];

    for (let i = 0; i < routerAmcFeasibility.length; i++) {
      const pairDetails = await routerAmcFeasibility[i].pairDetails.map(
        (detail) => {
          const isPointA = detail?.proposedDetails?.isPointA;
          const linkId = detail?.proposedDetails?.linkId;
          return {
            type: detail?.type,
            billingPattern: detail?.billingPattern,
            provisionType: detail?.provisionType,
            activity: detail?.provisionType || "New-Link",

            // tmcode: detail?.currentDetails?.tmcode,
            // scenario: detail?.currentDetails?.scenario,
            // sacId: detail?.currentDetails?.sacId,
            // tapIp: detail?.currentDetails?.tapIp,
            // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
            // pointALinkId: detail?.currentDetails?.pointALinkId,
            // pointBLinkId: detail?.currentDetails?.pointBLinkId,
            // conectionType: detail?.currentDetails?.conectionType,
            // provider: detail?.currentDetails?.provider,
            // linkType: detail?.currentDetails?.linkType,
            // linkSpeed: detail?.currentDetails?.linkSpeed,
            // lastmiletype: detail?.currentDetails?.lastmiletype,
            // existingArc: detail?.currentDetails?.existingArc,
            // contractStartDate: detail?.currentDetails?.contractStartDate,
            // bandwidth: detail?.currentDetails?.bandwidth,
            pointALinkId: isPointA ? linkId : null,
            managedNocLinkId: !isPointA ? linkId : null,
            serialNumber: detail?.proposedDetails?.serial_number,
            existingBandwidth: detail?.currentDetails?.bandwidth,
            /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

            /*  shipAaddress1: detail?.currentDetails?.pointA?.shipAddress425?.address1,
             shipAaddress2: detail?.currentDetails?.pointA?.shipAddress425?.address2,
             shipAaddress3: detail?.currentDetails?.pointA?.shipAddress425?.address3,
             shipAcity: detail?.currentDetails?.pointA?.shipAddress425?.city,
             shipAstate: detail?.currentDetails?.pointA?.shipAddress425?.state,
             shipApincode: detail?.currentDetails?.pointA?.shipAddress425?.pincode,
             shipAgstNo: detail?.currentDetails?.pointA?.shipAddress425?.gst,
             shipAshipTo: detail?.currentDetails?.pointA?.shipAddress425?.siteUseId,
             shipAshipTo1: detail?.currentDetails?.pointA?.shipAddress425?.siteCode,
             shipAsiteCode: detail?.currentDetails?.pointA?.shipAddress425?.shipSiteCode, */
            /* shipAsiteCode1: detail?.currentDetails?.pointA?.siteCode1, */

            shipBaddress1: detail?.currentDetails?.pointB?.shipAddress425?.address1,
            shipBaddress2: detail?.currentDetails?.pointB?.shipAddress425?.address2,
            shipBaddress3: detail?.currentDetails?.pointB?.shipAddress425?.address3,
            shipBcity: detail?.currentDetails?.pointB?.shipAddress425?.city,
            shipBstate: detail?.currentDetails?.pointB?.shipAddress425?.state,
            shipBpincode: detail?.currentDetails?.pointB?.shipAddress425?.pincode,
            shipBgstNo: detail?.currentDetails?.pointB?.shipAddress425?.gst,
            shipBshipTo: detail?.currentDetails?.pointB?.shipAddress425?.siteUseId,
            shipBshipTo1: detail?.currentDetails?.pointB?.shipAddress425?.siteCode,
            shipBsiteCode: detail?.currentDetails?.pointB?.shipAddress425?.shipSiteCode,

            sacId: detail?.proposedDetails?.sacId,
            /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
            distance: detail?.proposedDetails?.distance,
            capexCharge: detail?.proposedDetails?.capexCharge,
            opexCharge: detail?.proposedDetails?.opexCharge,
            feasibilityId: detail?.proposedDetails?.feasibilityId,
            tmcode: detail?.proposedDetails?.tmcode,
            scenario: detail?.proposedDetails?.scenario,
            tapIp: detail?.proposedDetails?.tapIp,
            bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
            provider: detail?.proposedDetails?.provider,

            InsallationCharges1: detail?.pricingDetails?.install,
            RouterCharges1: detail?.pricingDetails?.router,
            InsallationCharges2: detail?.pricingDetails?.install,
            RouterCharges2: detail?.pricingDetails?.router,
          };
        }
      );
      console.log(pairDetails);
      worksheet8.addRow({
        SNo: i + 1, // Auto-generated row number
        reqId: routerAmcFeasibility[i].reqId,
        ebsAccountNo: routerAmcFeasibility[i].ebsAccountNo,
        customerName: routerAmcFeasibility[i].companyName,
        noOfLinks: routerAmcFeasibility[i].noOfLink,
        status: routerAmcFeasibility[i].status,
        quantity: routerAmcFeasibility[i].quantity,
        orderType: routerAmcFeasibility[i].orderType,
        routerBookingNo: routerAmcFeasibility[i]?.routerBookingNo,
        routerBookingNo_2: routerAmcFeasibility[i]?.routerBookingNo_2,
        routerLinkId: routerAmcFeasibility[i].linkIdRouter,
        pointBlinkId: routerAmcFeasibility[i].pointBlinkId,

        // leasedLineBookingNo: routerAmcFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
        // managedBookingNo: routerAmcFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
        // routerBookingNo: '',  // Assuming no router info available

        billingAddress1:
          routerAmcFeasibility[i].billingAddress?.address1 || "",
        billingAddress2:
          routerAmcFeasibility[i].billingAddress?.address2 || "",
        billingAddress3:
          routerAmcFeasibility[i].billingAddress?.address3 || "",
        billingCity: routerAmcFeasibility[i].billingAddress?.city || "",
        billingState:
          routerAmcFeasibility[i].billingAddress?.state || "",
        billingPinCode:
          routerAmcFeasibility[i].billingAddress?.pinCode || "",
        billingGst: routerAmcFeasibility[i].billingAddress?.gst || "",
        billingSiteCode:
          routerAmcFeasibility[i].billingAddress?.siteCode || "",
        billingSiteCode1:
          routerAmcFeasibility[i].billingAddress?.billAddress425?.siteCode || "",
        billingAddressType:
          routerAmcFeasibility[i].billingAddress?.addressType || "",
        billingBillTo:
          routerAmcFeasibility[i].billingAddress?.billToId || "",
        billingBillTo1:
          routerAmcFeasibility[i].billingAddress?.billAddress425?.siteUseId || "",


        shipAaddress1: routerAmcFeasibility[i].shippingAddress?.address1,
        shipAaddress2: routerAmcFeasibility[i].shippingAddress?.address2,
        shipAaddress3: routerAmcFeasibility[i].shippingAddress?.address3,
        shipAcity: routerAmcFeasibility[i].shippingAddress?.city,
        shipAstate: routerAmcFeasibility[i].shippingAddress?.state,
        shipApincode: routerAmcFeasibility[i].shippingAddress?.pincode,
        shipAgstNo: routerAmcFeasibility[i].shippingAddress?.gst,
        shipAshipTo: routerAmcFeasibility[i].shippingAddress?.shipToId,
        shipAshipTo1: routerAmcFeasibility[i].shippingAddress?.shipAddress425?.siteUseId,
        shipAsiteCode: routerAmcFeasibility[i].shippingAddress?.siteCode,
        shipAsiteCode1: routerAmcFeasibility[i].shippingAddress?.shipAddress425?.siteCode,

        totalOtc: routerAmcFeasibility[i].totalOtc || "",
        totalArc: routerAmcFeasibility[i].totalArc || "",
        totalPrice: routerAmcFeasibility[i].totalPrice || "",
        quoteType: routerAmcFeasibility[i].quoteType || "",

        /* managedNocpoRefNo:routerAmcFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
        managedNocpoDate:routerAmcFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
        poRefNo: routerAmcFeasibility[i]?.poDeatils?.poReferenceNo || "",
        poDate: routerAmcFeasibility[i]?.poDeatils?.poDate || "",
        irDate: routerAmcFeasibility[i]?.irDate || "",

        createdDate: routerAmcFeasibility[i]?.createdDate || "",
        order_sharedDate: routerAmcFeasibility[i]?.order_sharedDate || "",
        order_signedDate: routerAmcFeasibility[i]?.order_signedDate || "",
        order_completedDate: routerAmcFeasibility[i]?.order_completedDate || "",
        order_implementedDate: routerAmcFeasibility[i]?.order_implementedDate || "",
        ...pairDetails[0],
      });
    }

    worksheet8.spliceRows(1, 0, [`Onesify Portal Date: ${currentDate}`]);
    const newHeadingRowRouterAmc1 = worksheet8.getRow(1);
    newHeadingRowRouterAmc1.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet8.mergeCells("A1:I1");

    worksheet8.spliceRows(2, 0, ["NSE-Router-AMC"]);
    const newHeadingRowRouterAmc2 = worksheet8.getRow(2);
    newHeadingRowRouterAmc2.eachCell((cell) => {
      cell.alignment = { horizontal: "center" };
      cell.font = { bold: true };
    });
    worksheet8.mergeCells("A2:I2");

    const newHeadingRowRouterAmc3 = worksheet8.getRow(3)
    newHeadingRowRouterAmc3.eachCell((cell) => {
      cell.font = { bold: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "f2f2f2" },
      };
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    });

    worksheet8.views = [{ state: "frozen", ySplit: 3 }];

    worksheet8.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 2) {
        row.eachCell((cell) => {
          cell.alignment = { horizontal: "left" };
        });
      }
    });
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", "attachment; filename=nse.xlsx");
    res.send(buffer);
  } catch (error) {
    next(error);
  }/* finally {
    try {
      //await delay(5000)
      //if (networkDB) await closeDBAll(networkDB);
      if (db) await closeDBAll(db);
      await closeDB();
    } catch (closeError) {
      console.error('Error during cleanup:', closeError);
    }
  } */
};
exports.consolidate_quote_list = async (req, res, next) => {
  const { limit, page, searchKeyword } = req.body;
  const { status, fromDate, toDate } = req.body.filters;
  //let networkDB 
  //let db
  try {
    // await connectDB(mainDb);
    //networkDB = await connectDBAll(dbNames.networkDB);
    // db = await connectDBAll(dbNames.nseDB);
    const searchKeyNo = parseInt(searchKeyword);
    console.log(searchKeyNo);
    const pageNo = page - 1;
    const quotesCollection = db.collection("quotes");
    let query = {};
    if (searchKeyword) {
      query = {
        isActive: true,
        $or: [
          {
            ebsAccountNo: {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            customerName: {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            "bandwidthDetails.linkSpeed": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            "bandwidthDetails.serviceProvider": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            bookingNo: {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            "technicalDetails.tapId": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            "technicalDetails.tapIp": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            "technicalDetails.telcoId": {
              $regex: searchKeyword,
              $options: "i",
            },
          },
          {
            $expr: {
              $regexMatch: {
                input: { $toString: "$reqId" },
                regex: searchKeyword,
                options: "i",
              },
            },
          },
        ],
      };
    } else {
      query = {
        isActive: true,
      };
    }

    if (fromDate && toDate) {
      const startDate = new Date(fromDate);
      startDate.setUTCHours(0, 0, 0, 0);

      const endDate = new Date(toDate);
      endDate.setUTCHours(23, 59, 59, 999);
      query.createdDate = { $gte: startDate, $lte: endDate };
    } else if (fromDate) {
      const startDate = new Date(fromDate);
      startDate.setUTCHours(0, 0, 0, 0);

      const endDate = new Date()
      endDate.setUTCHours(23, 59, 59, 999);
      query.createdDate = { $gte: startDate, $lte: endDate };
    }

    if (status && status.length !== 0) {
      console.log("first", status);
      query.status = { $in: status };
    }
    const projection = {
      _id: 0,
      reqId: 1,
      linkId: 1,
      customerName: 1,
      ebsAccountNo: 1,
      newConnectionA: 1,
      newConnectionB: 1,
      contactPersonDetails: 1,
      pageTracker: 1,
      pointALinkId: 1,
      pointBLinkId: 1,
      orderRefNo: 1,
      bookingNo: 1,
      isActive: 1,
      status: 1,
      createdDate: 1,
      newConnectionB: 1,
      bandwidthDetails: 1,
      billingAddressA: 1,
      billingAddressB: 1,
      poDetails: 1,
      technicalDetails: 1,
    };
    const sort = { reqId: -1 };
    const skip = limit * pageNo;
    const allFeasibility = await quotesCollection
      .find(query)
      .limit(limit)
      .skip(skip)
      .project(projection)
      .sort(sort)
      .toArray();
    const totalRecords = await quotesCollection.countDocuments(query);

    let data = [];
    for await (const allFeasibilitys of allFeasibility) {
      const data1 = {
        reqId: allFeasibilitys?.reqId,
        customerName: allFeasibilitys?.customerName,
        ebsAccountNo: allFeasibilitys?.ebsAccountNo,
        contactPersonDetails: allFeasibilitys?.contactPersonDetails,
        pageTracker: allFeasibilitys?.pageTracker,
        linkId: allFeasibilitys?.linkId,
        pointALinkId: allFeasibilitys?.pointALinkId,
        pointBLinkId: allFeasibilitys?.pointBLinkId,
        orderRefNo: allFeasibilitys?.orderRefNo,
        bookingNo: allFeasibilitys?.bookingNo,
        status: allFeasibilitys?.status,
        createdDate: allFeasibilitys?.createdDate,

        connectionType: allFeasibilitys?.bandwidthDetails?.connectionType,
        serviceProvider: allFeasibilitys?.bandwidthDetails?.serviceProvider,
        linkType: allFeasibilitys?.bandwidthDetails?.linkType,
        linkSpeed: allFeasibilitys?.bandwidthDetails?.linkSpeed,
        linkMileSpeed: allFeasibilitys?.bandwidthDetails?.linkMileSpeed,

        arc: allFeasibilitys?.poDetails?.arc,
        poRefNo: allFeasibilitys?.poDetails?.poRefNo,
        poDate: allFeasibilitys?.poDetails?.poDate,

        tmCode: allFeasibilitys?.technicalDetails?.tmCode,
        telcoId: allFeasibilitys?.technicalDetails?.telcoId,
        tapIp: allFeasibilitys?.technicalDetails?.tapIp
          ? allFeasibilitys?.technicalDetails?.tapIp
          : allFeasibilitys?.technicalDetails?.tapId,
        scenario: allFeasibilitys?.technicalDetails?.scenario,

        shipAaddress1: allFeasibilitys?.newConnectionA?.address1,
        shipAaddress2: allFeasibilitys?.newConnectionA?.address2,
        shipAaddress3: allFeasibilitys?.newConnectionA?.address3,
        shipAcity: allFeasibilitys?.newConnectionA?.city,
        shipAstate: allFeasibilitys?.newConnectionA?.state,
        shipApincode: allFeasibilitys?.newConnectionA?.pincode
          ? allFeasibilitys?.newConnectionA?.pincode
          : allFeasibilitys?.newConnectionA?.pinCode,
        shipAgstNo: allFeasibilitys?.newConnectionA?.gstNo,
        shipAsiteCode: allFeasibilitys?.newConnectionA?.siteCode,
        shipAshipTo: allFeasibilitys?.newConnectionA?.shipTo,

        shipBaddress1: allFeasibilitys?.newConnectionB?.address1,
        shipBaddress2: allFeasibilitys?.newConnectionB?.address2,
        shipBaddress3: allFeasibilitys?.newConnectionB?.address3,
        shipBcity: allFeasibilitys?.newConnectionB?.city,
        shipBstate: allFeasibilitys?.newConnectionB?.state,
        shipBpincode: allFeasibilitys?.newConnectionB?.pincode
          ? allFeasibilitys?.newConnectionB?.pincode
          : allFeasibilitys?.newConnectionB?.pinCode,
        shipBgstNo: allFeasibilitys?.newConnectionB?.gstNo,
        shipBsiteCode: allFeasibilitys?.newConnectionB?.siteCode,
        shipBshipTo: allFeasibilitys?.newConnectionB?.shipTo,

        billAaddress1: allFeasibilitys?.billingAddressA?.address1,
        billAaddress2: allFeasibilitys?.billingAddressA?.address2,
        billAaddress3: allFeasibilitys?.billingAddressA?.address3,
        billAcity: allFeasibilitys?.billingAddressA?.city,
        billAstate: allFeasibilitys?.billingAddressA?.state,
        billApincode: allFeasibilitys?.billingAddressA?.pincode
          ? allFeasibilitys?.billingAddressA?.pincode
          : allFeasibilitys?.billingAddressA?.pinCode,
        billAgstNo: allFeasibilitys?.billingAddressA?.gstNo,
        billAsiteCode: allFeasibilitys?.billingAddressA?.siteCode,
        billAbillTo: allFeasibilitys?.billingAddressA?.billTo,

        billBaddress1: allFeasibilitys?.billingAddressB?.address1,
        billBaddress2: allFeasibilitys?.billingAddressB?.address2,
        billBaddress3: allFeasibilitys?.billingAddressB?.address3,
        billBcity: allFeasibilitys?.billingAddressB?.city,
        billBstate: allFeasibilitys?.billingAddressB?.state,
        billBpincode: allFeasibilitys?.billingAddressB?.pincode
          ? allFeasibilitys?.billingAddressB?.pincode
          : allFeasibilitys?.billingAddressB?.pinCode,
        billBgstNo: allFeasibilitys?.billingAddressB?.gstNo,
        billBsiteCode: allFeasibilitys?.billingAddressB?.siteCode,
        billBbillTo: allFeasibilitys?.billingAddressB?.billTo,
      };
      data.push(data1);
    }
    res.send({
      status: "Success",
      limit: limit,
      page: page,
      total: totalRecords,
      data,
    });
  } catch (error) {
    next(error);
  }/* finally {
    try {
      //await delay(5000)
      //if (networkDB) await closeDBAll(networkDB);
      if (db) await closeDBAll(db);
      await closeDB();
    } catch (closeError) {
      console.error('Error during cleanup:', closeError);
    }
  } */
};
exports.dailyuserReport = async () => {
  let dateTime = new Date();
  dateTime.setDate(dateTime.getDate() - 1);
  let previousDate = dateTime.toISOString().slice(0, 10);
  console.log(previousDate);
  let fromDate = previousDate + " 00:00:00";
  let toDate = previousDate + " 23:59:59";

  // let networkDB 
  //let db
  try {
    //await connectDB(mainDb);
    //networkDB = await connectDBAll(dbNames.networkDB);
    //db = await connectDBAll(dbNames.nseDB);

    const modifyQuotesCollection = db.collection("newp2pquotes");
    const quotesCollection = db.collection("quotes");
    const routerCollection = db.collection("routeramc_quotes");
    const projection = {
      _id: 0,
      reqId: 1,
      customerName: 1,
      linkId: 1,
      ebsAccountNo: 1,
      newConnectionA: 1,
      newConnectionB: 1,
      contactPersonDetails: 1,
      pageTracker: 1,
      pointALinkId: 1,
      pointBLinkId: 1,
      orderRefNo: 1,
      bookingNo: 1,
      isActive: 1,
      status: 1,
      createdDate: 1,
      newConnectionB: 1,
      bandwidthDetails: 1,
      billingAddressA: 1,
      billingAddressB: 1,
      poDetails: 1,
      technicalDetails: 1,
    };

    const sort = { reqId: -1 };

    const dateRangeFilter = {};
    if (fromDate && toDate) {
      dateRangeFilter.createdDate = {
        $gte: new Date(fromDate),
        $lte: new Date(toDate),
      };
    }

    const query = {
      isActive: true,
      ...dateRangeFilter,
    };
    const currentDate = moment().format("DD-MMM-YYYY");

    const allFeasibility = await quotesCollection
      .find(query)
      .project(projection)
      .sort(sort)
      .toArray();
    const newQuotesCollection = db.collection("newquotes");

    const allNewFeasibility = await newQuotesCollection
      .find(query)
      .project({})
      .sort(sort)
      .toArray();
    console.log(allNewFeasibility);

    // const allModifyFeasibility = await modifyQuotesCollection.find(query).project({}).sort(sort).toArray();
    const allModifyFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "modifyBandwidth",
      })
      .project({})
      .sort(sort)
      .toArray();
    const allModifyAddressFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "modifyAddress",
      })
      .project({})
      .sort(sort)
      .toArray();
    const allpopAddressFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "popAddress",
      })
      .project({})
      .sort(sort)
      .toArray();
    const allAddRouterFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "addRouter",
      })
      .project({})
      .sort(sort)
      .toArray();
    const allMergeDemergeFeasibility = await modifyQuotesCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "mergeDemerge",
      })
      .project({})
      .sort(sort)
      .toArray();
    const routerAmcFeasibility = await routerCollection
      .find({
        isActive: true,
        ...dateRangeFilter,
        quoteType: "routerAmc",
      })
      .project({})
      .sort(sort)
      .toArray();
    let data = [];
    for await (const allFeasibilitys of allFeasibility) {
      const data1 = {
        "S.no": data.length + 1,
        "Broker Code": allFeasibilitys?.ebsAccountNo,
        "Broker Name": allFeasibilitys?.customerName,
        "Request ID": allFeasibilitys?.reqId,
        "Request Date": allFeasibilitys?.createdDate,
        "Order Status": allFeasibilitys?.status,
        "Managed NOC LinkId": allFeasibilitys?.linkId,
        pointALinkId: allFeasibilitys?.pointALinkId,
        pointBLinkId: allFeasibilitys?.pointBLinkId,
        "Booking No": allFeasibilitys?.bookingNo,
        "Order No": allFeasibilitys?.orderRefNo,
        "Service provider": allFeasibilitys?.bandwidthDetails?.serviceProvider,
        Bandwidth: allFeasibilitys?.bandwidthDetails?.linkSpeed,
        ARC: allFeasibilitys?.poDetails?.arc,
        OTC: allFeasibilitys?.poDetails?.otc,
        "PO Reference No": allFeasibilitys?.poDetails?.poRefNo,
        "PO Reference Date": allFeasibilitys?.poDetails?.poDate,

        "TM Code": allFeasibilitys?.technicalDetails?.tmCode,
        "Circuit Id": allFeasibilitys?.technicalDetails?.telcoId,
        "Tap IP": allFeasibilitys?.technicalDetails?.tapIp
          ? allFeasibilitys?.technicalDetails?.tapIp
          : allFeasibilitys?.technicalDetails?.tapId,
        Scenario: allFeasibilitys?.technicalDetails?.scenario,

        "Link Type": allFeasibilitys?.bandwidthDetails?.linkType,
        "Contact Person Details": allFeasibilitys?.contactPersonDetails,
        "Connection Type": allFeasibilitys?.bandwidthDetails?.connectionType,
        "Last Mile": allFeasibilitys?.bandwidthDetails?.linkMileSpeed,

        billAaddress1: allFeasibilitys?.billingAddressA?.address1,
        billAaddress2: allFeasibilitys?.billingAddressA?.address2,
        billAaddress3: allFeasibilitys?.billingAddressA?.address3,
        billAcity: allFeasibilitys?.billingAddressA?.city,
        billAstate: allFeasibilitys?.billingAddressA?.state,
        billApincode: allFeasibilitys?.billingAddressA?.pincode
          ? allFeasibilitys?.billingAddressA?.pincode
          : allFeasibilitys?.billingAddressA?.pinCode,
        billAgstNo: allFeasibilitys?.billingAddressA?.gstNo,
        billAsiteCode: allFeasibilitys?.billingAddressA?.siteCode,
        billAbillTo: allFeasibilitys?.billingAddressA?.billTo,

        shipAaddress1: allFeasibilitys?.newConnectionA?.address1,
        shipAaddress2: allFeasibilitys?.newConnectionA?.address2,
        shipAaddress3: allFeasibilitys?.newConnectionA?.address3,
        shipAcity: allFeasibilitys?.newConnectionA?.city,
        shipAstate: allFeasibilitys?.newConnectionA?.state,
        shipApincode: allFeasibilitys?.newConnectionA?.pincode
          ? allFeasibilitys?.newConnectionA?.pincode
          : allFeasibilitys?.newConnectionA?.pinCode,
        shipAgstNo: allFeasibilitys?.newConnectionA?.gstNo,
        shipAsiteCode: allFeasibilitys?.newConnectionA?.siteCode,
        shipAshipTo: allFeasibilitys?.newConnectionA?.shipTo,

        billBaddress1: allFeasibilitys?.billingAddressB?.address1,
        billBaddress2: allFeasibilitys?.billingAddressB?.address2,
        billBaddress3: allFeasibilitys?.billingAddressB?.address3,
        billBcity: allFeasibilitys?.billingAddressB?.city,
        billBstate: allFeasibilitys?.billingAddressB?.state,
        billBpincode: allFeasibilitys?.billingAddressB?.pincode
          ? allFeasibilitys?.billingAddressB?.pincode
          : allFeasibilitys?.billingAddressB?.pinCode,
        billBgstNo: allFeasibilitys?.billingAddressB?.gstNo,
        billBsiteCode: allFeasibilitys?.billingAddressB?.siteCode,
        billBbillTo: allFeasibilitys?.billingAddressB?.billTo,

        createdDate: allFeasibilitys[i]?.createdDate || "",
        order_sharedDate: allFeasibilitys[i]?.order_sharedDate || "",
        order_signedDate: allFeasibilitys[i]?.order_signedDate || "",
        order_completedDate: allFeasibilitys[i]?.order_completedDate || "",

        shipBaddress1: allFeasibilitys?.newConnectionB?.address1,
        shipBaddress2: allFeasibilitys?.newConnectionB?.address2,
        shipBaddress3: allFeasibilitys?.newConnectionB?.address3,
        shipBcity: allFeasibilitys?.newConnectionB?.city,
        shipBstate: allFeasibilitys?.newConnectionB?.state,
        shipBpincode: allFeasibilitys?.newConnectionB?.pincode
          ? allFeasibilitys?.newConnectionB?.pincode
          : allFeasibilitys?.newConnectionB?.pinCode,
        shipBgstNo: allFeasibilitys?.newConnectionB?.gstNo,
        shipBsiteCode: allFeasibilitys?.newConnectionB?.siteCode,
        shipBshipTo: allFeasibilitys?.newConnectionB?.shipTo,
      };
      data.push(data1);
    }

    if (allFeasibility.length === 0 && allNewFeasibility.length === 0 && allModifyFeasibility.length === 0 && allModifyAddressFeasibility.length === 0 && allpopAddressFeasibility.length === 0 && allAddRouterFeasibility.length === 0) {
      console.log("No Data");
    } else {
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet("NSE-Migrate");

      if (data.length > 0 && data[0]) {
        const firstObject = data[0];

        const worksheetColumns = Object.keys(firstObject).map((key) => ({
          header: key.charAt(0).toUpperCase() + key.slice(1),
          key: key,
          width: 30,
        }));

        worksheet.columns = worksheetColumns;

        data.forEach((item) => {
          worksheet.addRow(item).commit();
        });

        const currentDate = moment().format("DD-MMM-YYYY");

        worksheet.spliceRows(1, 0, [
          `Onesify Portal Date: ${previousDate}`,
        ]);
        const headingRow1 = worksheet.getRow(1);
        headingRow1.eachCell((cell) => {
          cell.alignment = { horizontal: "center" };
          cell.font = { bold: true };
        });
        worksheet.mergeCells("A1:I1");

        worksheet.spliceRows(2, 0, ["NSE-Migrate"]);
        const headingRow2 = worksheet.getRow(2);
        headingRow2.eachCell((cell) => {
          cell.alignment = { horizontal: "center" };
          cell.font = { bold: true };
        });
        worksheet.mergeCells("A2:I2");

        const headingRow3 = worksheet.getRow(3);
        headingRow3.eachCell((cell) => {
          cell.font = { bold: true };
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "f2f2f2" },
          };
          cell.border = {
            top: { style: "thin" },
            left: { style: "thin" },
            bottom: { style: "thin" },
            right: { style: "thin" },
          };
        });

        worksheet.views = [{ state: "frozen", ySplit: 3 }];

        worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
          if (rowNumber > 2) {
            row.eachCell((cell) => {
              cell.alignment = { horizontal: "left" };
            });
          }
        });
      } else {
        console.log("No data available to populate the worksheet.");
      }

      // sheet 2

      const worksheet2 = workbook.addWorksheet("NSE-New");
      let tempData = [];

      worksheet2.columns = [
        { header: "S.No", key: "SNo", width: 10 },
        { header: "Request ID", key: "reqId", width: 10 },
        { header: "Customer Code", key: "ebsAccountNo", width: 20 },
        { header: "Customer Name", key: "customerName", width: 40 },
        { header: "Number of Links", key: "noOfLinks", width: 20 },
        { header: "Status", key: "status", width: 20 },
        {
          header: "LeasedLine Booking No",
          key: "leasedLineBookingNo",
          width: 25,
        },
        { header: "Managed NOC Booking No", key: "managedBookingNo", width: 25 },
        { header: "Router Booking No", key: "routerBookingNo", width: 20 },

        { header: "Link 1 Point A", key: "linkIdA_1", width: 18 },
        { header: "Link 1 Point B", key: "linkIdB_1", width: 18 },
        { header: "Link 2 Point A", key: "linkIdA_2", width: 18 },
        { header: "Link 2 Point B", key: "linkIdB_2", width: 18 },

        { header: "Link 1 MNOC Link ID", key: "linkIdMNOC_1", width: 18 },
        { header: "Link 2 MNOC Link ID", key: "linkIdMNOC_2", width: 18 },
        { header: "Link 1 Router Link ID", key: "linkIdRouter_1", width: 18 },
        { header: "Link 2 Router Link ID", key: "linkIdRouter_2", width: 18 },

        {
          header: "Link 1 Service Provider",
          key: "Link1serviceProvider",
          width: 23,
        },
        {
          header: "Link 2 Service Provider",
          key: "Link2serviceProvider",
          width: 23,
        },
        {
          header: "Link 1 Bandwidth Connection Type",
          key: "Link1connectionType",
          width: 23,
        },
        {
          header: "Link 2 Bandwidth Connection Type",
          key: "Link2connectionType",
          width: 23,
        },
        { header: "Link 1 Bandwidth Link Type", key: "Link1linkType", width: 23 },
        { header: "Link 2 Bandwidth Link Type", key: "Link2linkType", width: 23 },
        { header: "Link 1 Link Mile Type", key: "Link1linkMileType", width: 23 },
        { header: "Link 2 Link Mile Type", key: "Link2linkMileType", width: 23 },
        { header: "Link 1 Bandwidth", key: "Link1linkSpeed", width: 20 },
        { header: "Link 2 Bandwidth", key: "Link2linkSpeed", width: 20 },

        { header: "Link 1 Distance", key: "distanceA", width: 25 },
        { header: "Link 2 Distance", key: "distanceB", width: 25 },

        { header: "Link 1 MNOC OTC", key: "link1MNOCotc", width: 20 },
        { header: "Link 1 MNOC ARC", key: "link1MNOCarc", width: 20 },
        { header: "Link 2 MNOC OTC", key: "link2MNOCotc", width: 20 },
        { header: "Link 2 MNOC ARC", key: "link2MNOCarc", width: 20 },
        { header: "Link 1 Router OTC", key: "link1Routerotc", width: 20 },
        { header: "Link 1 Router ARC", key: "link1Routerarc", width: 20 },
        { header: "Link 2 Router OTC", key: "link2Routerotc", width: 20 },
        { header: "Link 2 Router ARC", key: "link2Routerarc", width: 20 },
        {
          header: "Link 1 Router Installation OTC",
          key: "link1Installotc",
          width: 30,
        },
        {
          header: "Link 1 Router Installation ARC",
          key: "link1Installarc",
          width: 30,
        },
        {
          header: "Link 2 Router Installation OTC",
          key: "link2Installotc",
          width: 30,
        },
        {
          header: "Link 2 Router Installation ARC",
          key: "link2Installarc",
          width: 30,
        },

        { header: "Link 1 Point A OTC", key: "otcPointALink1", width: 20 },
        { header: "Link 1 Point B OTC", key: "otcPointBLink1", width: 20 },
        { header: "Link 1 Point A ARC", key: "arcPointALink1", width: 20 },
        { header: "Link 1 Point B ARC", key: "arcPointBLink1", width: 20 },

        { header: "Link 2 Point A OTC", key: "otcPointALink2", width: 20 },
        { header: "Link 2 Point B OTC", key: "otcPointBLink2", width: 20 },
        { header: "Link 2 Point A ARC", key: "arcPointALink2", width: 20 },
        { header: "Link 2 Point B ARC", key: "arcPointBLink2", width: 20 },

        // { header: 'Total OTC', key: 'totalOtc', width: 15 },
        // { header: 'Total ARC', key: 'totalArc', width: 15 },

        { header: "shipAaddress1", key: "shippingAddress1", width: 30 },
        { header: "shipAaddress2", key: "shippingAddress2", width: 30 },
        { header: "shipAaddress3", key: "shippingAddress3", width: 30 },
        { header: "shipAcity", key: "city", width: 20 },
        { header: "shipAstate", key: "state", width: 20 },
        { header: "shipApincode", key: "pinCode", width: 15 },
        { header: "shipAgstNo", key: "gst", width: 20 },
        { header: "shipAshipTo", key: "shipTo", width: 15 },
        // { header: 'Ship To 1', key: 'shipTo1', width: 15 },
        { header: "shipAsiteCode", key: "siteCode", width: 20 },
        { header: "billaddress1", key: "billingAddress1", width: 30 },
        { header: "billaddress2", key: "billingAddress2", width: 30 },
        { header: "billaddress3", key: "billingAddress3", width: 30 },
        { header: "billcity", key: "billingCity", width: 20 },
        { header: "billstate", key: "billingState", width: 20 },
        { header: "billpincode", key: "billingPinCode", width: 15 },
        { header: "billgstNo", key: "billingGst", width: 20 },
        { header: "billsiteCode", key: "billingSiteCode", width: 20 },
        { header: "billto", key: "billingBillTo", width: 15 },
        { header: "billingAddressType", key: "billingAddressType", width: 20 },
        { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

        { header: "shipBdataCenter", key: "dataCenterNameA", width: 50 },
        { header: "shipBaddress1", key: "dataCenterAddress1A", width: 30 },
        { header: "shipBaddress2", key: "dataCenterAddress2A", width: 30 },
        { header: "shipBaddress3", key: "dataCenterAddress3A", width: 30 },
        { header: "shipBcity", key: "dataCenterCityA", width: 20 },
        { header: "shipBState", key: "dataCenterStateA", width: 20 },
        { header: "shipBPincode", key: "dataCenterPinCodeA", width: 15 },

        { header: "shipCdataCenter", key: "dataCenterNameB", width: 50 },
        { header: "shipCaddress1", key: "dataCenterAddress1B", width: 30 },
        { header: "shipCaddress2", key: "dataCenterAddress2B", width: 30 },
        { header: "shipCaddress3", key: "dataCenterAddress3B", width: 30 },
        { header: "shipCcity", key: "dataCenterCityB", width: 20 },
        { header: "shipCState", key: "dataCenterStateB", width: 20 },
        { header: "shipBPincode", key: "dataCenterPinCodeB", width: 15 },

        { header: "Link 1 TM Code", key: "Link1tmCode", width: 22 },
        { header: "Link 2 TM Code", key: "Link2tmCode", width: 22 },
        { header: "Link 1 Scenario", key: "Link1scenario", width: 22 },
        { header: "Link 2 Scenario", key: "Link2scenario", width: 22 },
        { header: "Link 1 SAC ID", key: "Link1sacId", width: 22 },
        { header: "Link 2 SAC ID", key: "Link2sacId", width: 22 },
        { header: "Link 1 TAP ID", key: "Link1tapId", width: 22 },
        { header: "Link 2 TAP ID", key: "Link2tapId", width: 22 },

        { header: "PO Ref No", key: "poRefNo", width: 20 },
        { header: "PO Date", key: "poDate", width: 15 },
        { header: "IR Date", key: "irDate", width: 15 },


        { header: "Request Date", key: "createdDate", width: 10 },
        { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
        { header: "Order Signed Date", key: "order_signedDate", width: 10 },
        { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
        { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },

        { header: "Link 1 CAPEX Charge", key: "Link1capexCharge", width: 20 },
        { header: "Link 2 CAPEX Charge", key: "Link2capexCharge", width: 20 },
        { header: "Link 1 OPEX Charge", key: "Link1opexCharge", width: 20 },
        { header: "Link 2 OPEX Charge", key: "Link2opexCharge", width: 20 },
        { header: "Link 1 Feasibility ID", key: "Link1feasibilityId", width: 20 },
        { header: "Link 2 Feasibility ID", key: "Link2feasibilityId", width: 20 },

        { header: "Contact First Name", key: "contactFirstName", width: 20 },
        { header: "Contact Last Name", key: "contactLastName", width: 20 },
        { header: "Contact Mobile", key: "contactMobile", width: 15 },
        { header: "Contact Email", key: "contactEmail", width: 30 },
      ];

      for (let i = 0; i < allNewFeasibility.length; i++) {
        allNewFeasibility[i]?.pointDetails?.forEach((pointDetail) => {
          pointDetail?.pointA?.forEach((pointA) => {
            tempData.push({
              shippingAddress1: pointA?.shipping?.address1 || "",
              shippingAddress2: pointA?.shipping?.address2 || "",
              shippingAddress3: pointA?.shipping?.address3 || "",
              city: pointA?.shipping?.city || "",
              state: pointA?.shipping?.state || "",
              pinCode: pointA?.shipping?.pinCode || "",
              gst: pointA?.shipping?.gst || "",
              shipTo: pointA?.shipping?.shipTo || "",
              shipTo1: pointA?.shipping?.shipTo1 || "",
              siteCode: pointA?.shipping?.siteCode || "",
              contactFirstName: pointA?.contactPerson?.firstName || "",
              contactLastName: pointA?.contactPerson?.lastName || "",
              contactMobile: pointA?.contactPerson?.mobile || "",
              contactEmail: pointA?.contactPerson?.email || "",
              billingAddress1: pointA?.billing?.address1 || "",
              billingAddress2: pointA?.billing?.address2 || "",
              billingAddress3: pointA?.billing?.address3 || "",
              billingCity: pointA?.billing?.city || "",
              billingState: pointA?.billing?.state || "",
              billingPinCode: pointA?.billing?.pinCode || "",
              billingGst: pointA?.billing?.gst || "",
              billingSiteCode: pointA?.billing?.siteCode || "",
              billingBillTo: pointA?.billing?.billTo || "",
              billingAddressType: pointA?.billing?.addressType || "",
              billingBillTo1: pointA?.billing?.billTo1 || "",
            });
          });

          const initialEntry = {
            dataCenterNameA: "",
            dataCenterAddress1A: "",
            dataCenterAddress2A: "",
            dataCenterAddress3A: "",
            dataCenterCityA: "",
            dataCenterStateA: "",
            dataCenterPinCodeA: "",
            distanceA: "",
            dataCenterNameB: "",
            dataCenterAddress1B: "",
            dataCenterAddress2B: "",
            dataCenterAddress3B: "",
            dataCenterCityB: "",
            dataCenterStateB: "",
            dataCenterPinCodeB: "",
            distanceB: "",
          };

          pointDetail?.pointB?.forEach((pointB) => {
            const linkSuffix = pointB.link === 1 ? "A" : "B";
            initialEntry[`dataCenterName${linkSuffix}`] =
              pointB?.dataCenterName || "";
            initialEntry[`dataCenterAddress1${linkSuffix}`] =
              pointB?.address1 || "";
            initialEntry[`dataCenterAddress2${linkSuffix}`] =
              pointB?.address2 || "";
            initialEntry[`dataCenterAddress3${linkSuffix}`] =
              pointB?.address3 || "";
            initialEntry[`dataCenterCity${linkSuffix}`] = pointB?.city || "";
            initialEntry[`dataCenterState${linkSuffix}`] = pointB?.state || "";
            initialEntry[`dataCenterPinCode${linkSuffix}`] =
              pointB?.pinCode || "";
            initialEntry[`distance${linkSuffix}`] = pointB?.distance || "";
          });
          tempData.push({ ...initialEntry });
        });

        // Initialize the template with empty values for both Link1 and Link2
        let linkData = {
          Link1connectionType: "",
          Link1linkType: "",
          Link1serviceProvider: "",
          Link1linkSpeed: "",
          Link1linkMileType: "",
          Link1tmCode: "",
          Link1scenario: "",
          Link1sacId: "",
          Link1tapId: "",
          Link1capexCharge: "",
          Link1opexCharge: "",
          Link1feasibilityId: "",
          Link2connectionType: "",
          Link2linkType: "",
          Link2serviceProvider: "",
          Link2linkSpeed: "",
          Link2linkMileType: "",
          Link2tmCode: "",
          Link2scenario: "",
          Link2sacId: "",
          Link2tapId: "",
          Link2capexCharge: "",
          Link2opexCharge: "",
          Link2feasibilityId: "",
        };

        // Iterate through bandwidthDetails and populate the template
        allNewFeasibility[i]?.bandwidthDetails?.forEach((bandwidth) => {
          const linkNum = bandwidth.link;
          if (linkNum === 1 || linkNum === 2) {
            linkData[`Link${linkNum}connectionType`] =
              bandwidth?.connectionType || "";
            linkData[`Link${linkNum}linkType`] = bandwidth?.linkType || "";
            linkData[`Link${linkNum}serviceProvider`] =
              bandwidth?.serviceProvider || "";
            linkData[`Link${linkNum}linkSpeed`] = bandwidth?.linkSpeed || "";
            linkData[`Link${linkNum}linkMileType`] =
              bandwidth?.linkMileType || "";
            linkData[`Link${linkNum}tmCode`] = bandwidth?.tmCode || "";
            linkData[`Link${linkNum}scenario`] = bandwidth?.scenario || "";
            linkData[`Link${linkNum}sacId`] = bandwidth?.sacId || "";
            linkData[`Link${linkNum}tapId`] = bandwidth?.tapId || "";
            linkData[`Link${linkNum}capexCharge`] = bandwidth?.capexCharge || "";
            linkData[`Link${linkNum}opexCharge`] = bandwidth?.opexCharge || "";
            linkData[`Link${linkNum}feasibilityId`] =
              bandwidth?.feasibilityId || "";
          }
        });

        // Push the template to tempData
        tempData.push(linkData);
        console.log(linkData);

        let vasAmount = {
          link1MNOCotc: 0,
          link1MNOCarc: 0,
          link2MNOCotc: 0,
          link2MNOCarc: 0,
          link1Routerotc: 0,
          link1Routerarc: 0,
          link2Routerotc: 0,
          link2Routerarc: 0,
          link1Installotc: 0,
          link1Installarc: 0,
          link2Installotc: 0,
          link2Installarc: 0,
        };

        allNewFeasibility[i]?.vas_link.forEach((link, index) => {
          const linkNum = index + 1;

          const firstVas = link.getVas[0] || {};
          vasAmount[`link${linkNum}MNOCarc`] = firstVas.arc || 0;
          vasAmount[`link${linkNum}MNOCotc`] = firstVas.otc || 0;

          if (link.getVas[1]) {
            const secondVas = link.getVas[1];
            vasAmount[`link${linkNum}Routerarc`] = secondVas.arc || 0;
            vasAmount[`link${linkNum}Routerotc`] = secondVas.otc || 0;
          }
          if (link.getVas[2]) {
            const third = link.getVas[2];
            vasAmount[`link${linkNum}Installarc`] = third.arc || 0;
            vasAmount[`link${linkNum}Installotc`] = third.otc || 0;
          }
        });
        tempData.push(vasAmount);

        const combinedObject = tempData.reduce((acc, curr) => {
          return { ...acc, ...curr };
        }, {});

        worksheet2.addRow({
          SNo: i + 1,
          ...combinedObject,
          customerName: allNewFeasibility[i]?.customerName || "",
          reqId: allNewFeasibility[i]?.reqId || "",
          ebsAccountNo: allNewFeasibility[i]?.ebsAccountNo || "",
          noOfLinks: allNewFeasibility[i]?.noOfLinks || "",
          pageTracker: allNewFeasibility[i]?.pageTracker || "",
          leasedLineBookingNo: allNewFeasibility[i]?.leasedLineBookingNo || "",
          routerBookingNo: allNewFeasibility[i]?.routerBookingNo || "",
          managedBookingNo: allNewFeasibility[i]?.managedBookingNo || "",
          quoteType: allNewFeasibility[i]?.quoteType || "",
          status: allNewFeasibility[i]?.status || "",
          createdDate: allNewFeasibility[i]?.createdDate || "",
          totalOtc: allNewFeasibility[i]?.bandwidthPriceValue?.totalOtc || "",
          totalArc: allNewFeasibility[i]?.bandwidthPriceValue?.totalArc || "",
          otcPointALink1:
            allNewFeasibility[i]?.bandwidthPriceValue?.otcPointALink1 || "",
          otcPointBLink1:
            allNewFeasibility[i]?.bandwidthPriceValue?.otcPointBLink1 || "",
          arcPointALink1:
            allNewFeasibility[i]?.bandwidthPriceValue?.arcPointALink1 || "",
          arcPointBLink1:
            allNewFeasibility[i]?.bandwidthPriceValue?.arcPointBLink1 || "",

          otcPointALink2:
            allNewFeasibility[i]?.bandwidthPriceValue?.otcPointALink2 || "",
          otcPointBLink2:
            allNewFeasibility[i]?.bandwidthPriceValue?.otcPointBLink2 || "",
          arcPointALink2:
            allNewFeasibility[i]?.bandwidthPriceValue?.arcPointALink2 || "",
          arcPointBLink2:
            allNewFeasibility[i]?.bandwidthPriceValue?.arcPointBLink2 || "",

          routerCount: allNewFeasibility[i]?.routerCount || "",
          routerPosition: allNewFeasibility[i]?.routerPosition || "",
          vasCount: allNewFeasibility[i]?.vasCount || "",
          vasCount_1: allNewFeasibility[i]?.vasCount_1 || "",
          isShippingGst: allNewFeasibility[i]?.isShippingGst || "",
          isShippingGstB: allNewFeasibility[i]?.isShippingGstB || "",
          isShippingGstB1: allNewFeasibility[i]?.isShippingGstB1 || "",
          poRefNo: allNewFeasibility[i]?.poDetails?.poRefNo || "",
          poDate: allNewFeasibility[i]?.poDetails?.poDate || "",
          irDate: allNewFeasibility[i]?.irDate || "",

          createdDate: allNewFeasibility[i]?.createdDate || "",
          order_sharedDate: allNewFeasibility[i]?.order_sharedDate || "",
          order_signedDate: allNewFeasibility[i]?.order_signedDate || "",
          order_completedDate: allNewFeasibility[i]?.order_completedDate || "",
          order_implementedDate: allNewFeasibility[i]?.order_implementedDate || "",

          poIsoDate: allNewFeasibility[i]?.poDetails?.poIsoDate || "",
          leasedLineBookingNo: allNewFeasibility[i]?.leasedLineBookingNo || "", // Duplicate key, you can remove this
          routerBookingNo: allNewFeasibility[i]?.routerBookingNo || "", // Duplicate key, you can remove this
          managedBookingNo: allNewFeasibility[i]?.managedBookingNo || "", // Duplicate key, you can remove this

          linkIdA_1: allNewFeasibility[i]?.linkIdA_1 || "", // Duplicate key, you can remove this
          linkIdB_1: allNewFeasibility[i]?.linkIdB_1 || "", // Duplicate key, you can remove this
          linkIdA_2: allNewFeasibility[i]?.linkIdA_2 || "",
          linkIdB_2: allNewFeasibility[i]?.linkIdB_2 || "",

          linkIdMNOC_1: allNewFeasibility[i]?.linkIdMNOC_1 || "",
          linkIdMNOC_2: allNewFeasibility[i]?.linkIdMNOC_2 || "",
          linkIdRouter_1: allNewFeasibility[i]?.linkIdRouter_1 || "",
          linkIdRouter_2: allNewFeasibility[i]?.linkIdRouter_2 || "",
        });
      }

      worksheet2.spliceRows(1, 0, [
        `Onesify Portal Date: ${previousDate}`,
      ]);
      const newHeadingRow1 = worksheet2.getRow(1);
      newHeadingRow1.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet2.mergeCells("A1:I1");

      worksheet2.spliceRows(2, 0, ["NSE-New"]);
      const newHeadingRow2 = worksheet2.getRow(2);
      newHeadingRow2.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet2.mergeCells("A2:I2");

      const newHeadingRow3 = worksheet2.getRow(3);
      newHeadingRow3.eachCell((cell) => {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "f2f2f2" },
        };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });

      worksheet2.views = [{ state: "frozen", ySplit: 3 }];

      worksheet2.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 2) {
          row.eachCell((cell) => {
            cell.alignment = { horizontal: "left" };
          });
        }
      });

      //3  NSE-Modify_Bandwidth
      const worksheet3 = workbook.addWorksheet("NSE-Modify_Bandwidth");

      worksheet3.columns = [
        { header: "S.No", key: "SNo", width: 10 },
        { header: "Request ID", key: "reqId", width: 10 },
        { header: "Modify Type", key: "provisionType", width: 20 },
        { header: "Customer Code", key: "ebsAccountNo", width: 20 },
        { header: "Customer Name", key: "customerName", width: 40 },
        { header: "Status", key: "status", width: 20 },
        { header: "Booking No", key: "bookingNo", width: 20 },
        { header: "RouterBookingNo_1", key: "routerBookingNo_1", width: 20 },
        { header: "Point A Link ID", key: "pointALinkId", width: 15 },
        { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
        { header: "Existing B/w", key: "existingBandwidth", width: 20 },
        { header: "Proposed B/w", key: "proposedBandwidth", width: 20 },
        { header: "Existing ARC", key: "existingArc", width: 20 },
        { header: "Service Provider", key: "provider", width: 20 },
        { header: "Total OTC", key: "totalOtc", width: 15 },
        { header: "Total ARC", key: "totalArc", width: 15 },
        { header: "Total Price", key: "totalPrice", width: 15 },
        { header: "Point A ARC", key: "pointAarc", width: 15 },
        { header: "Point B ARC", key: "pointBarc", width: 15 },
        { header: "Point A OTC", key: "pointAotc", width: 15 },
        { header: "Point B OTC", key: "pointBotc", width: 15 },
        // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
        // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

        { header: "billaddress1", key: "billingAddress1", width: 30 },
        { header: "billaddress2", key: "billingAddress2", width: 30 },
        { header: "billaddress3", key: "billingAddress3", width: 30 },
        { header: "billcity", key: "billingCity", width: 20 },
        { header: "billstate", key: "billingState", width: 20 },
        { header: "billpincode", key: "billingPinCode", width: 15 },
        { header: "billgstNo", key: "billingGst", width: 20 },
        { header: "billsiteCode", key: "billingSiteCode", width: 20 },
        { header: "billto", key: "billingBillTo", width: 15 },
        { header: "billingAddressType", key: "billingAddressType", width: 20 },
        { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

        { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
        { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
        { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
        { header: "shipAcity", key: "shipAcity", width: 20 },
        { header: "shipAstate", key: "shipAstate", width: 20 },
        { header: "shipApincode", key: "shipApincode", width: 15 },
        { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
        { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
        { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
        { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 },

        { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
        { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
        { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
        { header: "shipBcity", key: "shipBcity", width: 20 },
        { header: "shipBstate", key: "shipBstate", width: 20 },
        { header: "shipBpincode", key: "shipBpincode", width: 15 },
        { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
        { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
        { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
        { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

        { header: "PO Ref No", key: "poRefNo", width: 20 },
        { header: "PO Date", key: "poDate", width: 15 },
        { header: "IR Date", key: "irDate", width: 15 },

        { header: "Request Date", key: "createdDate", width: 10 },
        { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
        { header: "Order Signed Date", key: "order_signedDate", width: 10 },
        { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
        { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },

        { header: "SAC ID", key: "sacId", width: 20 },
        { header: "TAP IP", key: "tapIp", width: 20 },
        { header: "Scenerio", key: "scenario", width: 20 },
        { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 },
        // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
        // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
        // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
        // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
        // { header: 'Date', key: 'createdDate', width: 10 },
        // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
        // { header: 'distance', key: 'distance', width: 20 },
        // { header: 'capexCharge', key: 'capexCharge', width: 20 },
        // { header: 'opexCharge', key: 'opexCharge', width: 20 },
        // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
        // { header: 'tmcode', key: 'tmcode', width: 20 },
      ];

      for (let i = 0; i < allModifyFeasibility.length; i++) {
        const pairDetails = await allModifyFeasibility[i].pairDetails.map(
          (detail) => {
            return {
              type: detail?.type,
              billingPattern: detail?.billingPattern,
              provisionType: detail?.provisionType,

              // tmcode: detail?.currentDetails?.tmcode,
              // scenario: detail?.currentDetails?.scenario,
              // sacId: detail?.currentDetails?.sacId,
              // tapIp: detail?.currentDetails?.tapIp,
              // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
              // pointALinkId: detail?.currentDetails?.pointALinkId,
              // pointBLinkId: detail?.currentDetails?.pointBLinkId,
              // conectionType: detail?.currentDetails?.conectionType,
              // provider: detail?.currentDetails?.provider,
              // linkType: detail?.currentDetails?.linkType,
              // linkSpeed: detail?.currentDetails?.linkSpeed,
              // lastmiletype: detail?.currentDetails?.lastmiletype,
              // existingArc: detail?.currentDetails?.existingArc,
              // contractStartDate: detail?.currentDetails?.contractStartDate,
              // bandwidth: detail?.currentDetails?.bandwidth,

              existingArc: detail?.currentDetails?.existingArc,
              pointALinkId: detail?.currentDetails?.pointALinkId,
              pointBLinkId: detail?.currentDetails?.pointBLinkId,
              existingBandwidth: detail?.currentDetails?.bandwidth,
              proposedBandwidth: detail?.proposedDetails?.requiredBandwidth,

              shipAaddress1:
                detail?.currentDetails?.pointA?.shippingAddress.address1,
              shipAaddress2:
                detail?.currentDetails?.pointA?.shippingAddress.address2,
              shipAaddress3:
                detail?.currentDetails?.pointA?.shippingAddress.address3,
              shipAcity: detail?.currentDetails?.pointA?.shippingAddress.city,
              shipAstate: detail?.currentDetails?.pointA?.shippingAddress.state,
              shipApincode:
                detail?.currentDetails?.pointA?.shippingAddress.postalCode,
              shipAgstNo: detail?.currentDetails?.pointA?.shippingAddress.gstnNo,
              shipAshipTo:
                detail?.currentDetails?.pointA?.shippingAddress.shipToId,
              shipAshipTo1:
                detail?.currentDetails?.pointA?.shippingAddress.shipTo1,
              shipAsiteCode:
                detail?.currentDetails?.pointA?.shippingAddress.siteCode,

              shipBaddress1:
                detail?.currentDetails?.pointB?.shippingAddress.address1,
              shipBaddress2:
                detail?.currentDetails?.pointB?.shippingAddress.address2,
              shipBaddress3:
                detail?.currentDetails?.pointB?.shippingAddress.address3,
              shipBcity: detail?.currentDetails?.pointB?.shippingAddress.city,
              shipBstate: detail?.currentDetails?.pointB?.shippingAddress.state,
              shipBpincode:
                detail?.currentDetails?.pointB?.shippingAddress.postalCode,
              shipBgstNo: detail?.currentDetails?.pointB?.shippingAddress.gstnNo,
              shipBshipTo:
                detail?.currentDetails?.pointB?.shippingAddress.shipToId,
              shipBshipTo1:
                detail?.currentDetails?.pointB?.shippingAddress.shipTo1,
              shipBsiteCode:
                detail?.currentDetails?.pointB?.shippingAddress.siteCode,

              sacId: detail?.proposedDetails?.sacId,
              requiredBandwidth: detail?.proposedDetails?.requiredBandwidth,
              distance: detail?.proposedDetails?.distance,
              capexCharge: detail?.proposedDetails?.capexCharge,
              opexCharge: detail?.proposedDetails?.opexCharge,
              feasibilityId: detail?.proposedDetails?.feasibilityId,
              tmcode: detail?.proposedDetails?.tmcode,
              scenario: detail?.proposedDetails?.scenario,
              tapIp: detail?.proposedDetails?.tapIp,
              bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
              provider: detail?.proposedDetails?.provider,

              pointAotc: detail?.pricingDetails?.pointA?.otc,
              pointAarc: detail?.pricingDetails?.pointA?.arc,
              pointBotc: detail?.pricingDetails?.pointB?.otc,
              pointBarc: detail?.pricingDetails?.pointB?.arc,
            };
          }
        );
        console.log(pairDetails);
        worksheet3.addRow({
          SNo: i + 1, // Auto-generated row number
          reqId: allModifyFeasibility[i].reqId,
          ebsAccountNo: allModifyFeasibility[i].ebsAccountNo,
          customerName: allModifyFeasibility[i].companyName,
          noOfLinks: allModifyFeasibility[i].noOfLink,
          status: allModifyFeasibility[i].status,
          bookingNo: allModifyFeasibility[i]?.bookingNo,
          routerBookingNo_1: allModifyFeasibility[i]?.routerBookingNo_1,
          pointAlinkId: allModifyFeasibility[i].pointAlinkId,
          pointBlinkId: allModifyFeasibility[i].pointBlinkId,

          // leasedLineBookingNo: allModifyFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
          // managedBookingNo: allModifyFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
          // routerBookingNo: '',  // Assuming no router info available

          billingAddress1: allModifyFeasibility[i].billingAddress?.address1 || "",
          billingAddress2: allModifyFeasibility[i].billingAddress?.address2 || "",
          billingAddress3: allModifyFeasibility[i].billingAddress?.address3 || "",
          billingCity: allModifyFeasibility[i].billingAddress?.city || "",
          billingState: allModifyFeasibility[i].billingAddress?.state || "",
          billingPinCode: allModifyFeasibility[i].billingAddress?.pinCode || "",
          billingGst: allModifyFeasibility[i].billingAddress?.gst || "",
          billingSiteCode: allModifyFeasibility[i].billingAddress?.siteCode || "",
          billingAddressType:
            allModifyFeasibility[i].billingAddress?.addressType || "",
          billingBillTo: allModifyFeasibility[i].billingAddress?.billTo || "",
          billingBillTo1: allModifyFeasibility[i].billingAddress?.billTo1 || "",
          billingBillTo1: allModifyFeasibility[i].billingAddress?.billTo1 || "",

          totalOtc: allModifyFeasibility[i].totalOtc || "",
          totalArc: allModifyFeasibility[i].totalArc || "",
          totalPrice: allModifyFeasibility[i].totalPrice || "",
          quoteType: allModifyFeasibility[i].quoteType || "",

          managedNocpoRefNo: allModifyFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
          managedNocpoDate: allModifyFeasibility[i]?.poDeatils?.managedNoc?.poDate || "",
          poRefNo: allModifyFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
          poDate: allModifyFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
          irDate: allModifyFeasibility[i]?.irDate || "",
          //existingArc:allModifyFeasibility[i]?.pairDetails[0]?.currentDetails?.existingArc || "",
          createdDate: allModifyFeasibility[i]?.createdDate || "",
          order_sharedDate: allModifyFeasibility[i]?.order_sharedDate || "",
          order_signedDate: allModifyFeasibility[i]?.order_signedDate || "",
          order_completedDate: allModifyFeasibility[i]?.order_completedDate || "",
          order_implementedDate: allModifyFeasibility[i]?.order_implementedDate || "",
          ...pairDetails[0],
        });
      }

      worksheet3.spliceRows(1, 0, [
        `Onesify Portal Date: ${previousDate}`,
      ]);
      const newHeadingRowModify1 = worksheet3.getRow(1);
      newHeadingRowModify1.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet3.mergeCells("A1:I1");

      worksheet3.spliceRows(2, 0, ["NSE-Modify_Bandwidth"]);
      const newHeadingRowModify2 = worksheet3.getRow(2);
      newHeadingRowModify2.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet3.mergeCells("A2:I2");

      const newHeadingRowModify3 = worksheet3.getRow(3);
      newHeadingRowModify3.eachCell((cell) => {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "f2f2f2" },
        };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });

      worksheet3.views = [{ state: "frozen", ySplit: 3 }];

      worksheet3.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 2) {
          row.eachCell((cell) => {
            cell.alignment = { horizontal: "left" };
          });
        }
      });

      // 4  NSE-Modify_Address
      const worksheet4 = workbook.addWorksheet("NSE-Modify_Address");

      worksheet4.columns = [
        { header: "S.No", key: "SNo", width: 10 },
        { header: "Request ID", key: "reqId", width: 10 },
        { header: "Modify Type", key: "provisionType", width: 20 },
        { header: "Customer Code", key: "ebsAccountNo", width: 20 },
        { header: "Customer Name", key: "customerName", width: 40 },
        { header: "Status", key: "status", width: 20 },
        { header: "Booking No", key: "bookingNo", width: 20 },
        { header: "Point A Link ID", key: "pointALinkId", width: 15 },
        { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
        { header: "Existing B/w", key: "existingBandwidth", width: 20 },
        /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
        { header: "Service Provider", key: "provider", width: 20 },
        { header: "Total OTC", key: "totalOtc", width: 15 },
        { header: "Total ARC", key: "totalArc", width: 15 },
        { header: "Total Price", key: "totalPrice", width: 15 },
        { header: "Point A ARC", key: "pointAarc", width: 15 },
        { header: "Point B ARC", key: "pointBarc", width: 15 },
        { header: "Point A OTC", key: "pointAotc", width: 15 },
        { header: "Point B OTC", key: "pointBotc", width: 15 },
        // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
        // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

        { header: "billaddress1", key: "billingAddress1", width: 30 },
        { header: "billaddress2", key: "billingAddress2", width: 30 },
        { header: "billaddress3", key: "billingAddress3", width: 30 },
        { header: "billcity", key: "billingCity", width: 20 },
        { header: "billstate", key: "billingState", width: 20 },
        { header: "billpincode", key: "billingPinCode", width: 15 },
        { header: "billgstNo", key: "billingGst", width: 20 },
        { header: "billsiteCode", key: "billingSiteCode", width: 20 },
        { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
        { header: "billto", key: "billingBillTo", width: 15 },
        { header: "billingAddressType", key: "billingAddressType", width: 20 },
        { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

        { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
        { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
        { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
        { header: "shipAcity", key: "shipAcity", width: 20 },
        { header: "shipAstate", key: "shipAstate", width: 20 },
        { header: "shipApincode", key: "shipApincode", width: 15 },
        { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
        { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
        { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
        { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 },
        /* { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

        { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
        { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
        { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
        { header: "shipBcity", key: "shipBcity", width: 20 },
        { header: "shipBstate", key: "shipBstate", width: 20 },
        { header: "shipBpincode", key: "shipBpincode", width: 15 },
        { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
        { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
        { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
        { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

        { header: "PO Ref No", key: "poRefNo", width: 20 },
        { header: "PO Date", key: "poDate", width: 15 },
        { header: "IR Date", key: "irDate", width: 15 },

        { header: "Request Date", key: "createdDate", width: 10 },
        { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
        { header: "Order Signed Date", key: "order_signedDate", width: 10 },
        { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
        { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },
        { header: "SAC ID", key: "sacId", width: 20 },
        { header: "TAP IP", key: "tapIp", width: 20 },
        { header: "Scenerio", key: "scenario", width: 20 },
        { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 },
        // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
        // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
        // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
        // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
        // { header: 'Date', key: 'createdDate', width: 10 },
        // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
        // { header: 'distance', key: 'distance', width: 20 },
        // { header: 'capexCharge', key: 'capexCharge', width: 20 },
        // { header: 'opexCharge', key: 'opexCharge', width: 20 },
        // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
        // { header: 'tmcode', key: 'tmcode', width: 20 },
      ];

      for (let i = 0; i < allModifyAddressFeasibility.length; i++) {
        const pairDetails = await allModifyAddressFeasibility[i].pairDetails.map(
          (detail) => {
            return {
              type: detail?.type,
              billingPattern: detail?.billingPattern,
              provisionType: detail?.provisionType,

              // tmcode: detail?.currentDetails?.tmcode,
              // scenario: detail?.currentDetails?.scenario,
              // sacId: detail?.currentDetails?.sacId,
              // tapIp: detail?.currentDetails?.tapIp,
              // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
              // pointALinkId: detail?.currentDetails?.pointALinkId,
              // pointBLinkId: detail?.currentDetails?.pointBLinkId,
              // conectionType: detail?.currentDetails?.conectionType,
              // provider: detail?.currentDetails?.provider,
              // linkType: detail?.currentDetails?.linkType,
              // linkSpeed: detail?.currentDetails?.linkSpeed,
              // lastmiletype: detail?.currentDetails?.lastmiletype,
              // existingArc: detail?.currentDetails?.existingArc,
              // contractStartDate: detail?.currentDetails?.contractStartDate,
              // bandwidth: detail?.currentDetails?.bandwidth,
              pointALinkId: detail?.currentDetails?.pointALinkId,
              pointBLinkId: detail?.currentDetails?.pointBLinkId,
              existingBandwidth: detail?.currentDetails?.bandwidth,
              /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

              shipAaddress1: detail?.proposedDetails?.pointA?.firstLineofAdddress,
              shipAaddress2:
                detail?.proposedDetails?.pointA?.secondLineofAdddress,
              shipAaddress3: detail?.proposedDetails?.pointA?.thirdLineofAdddress,
              shipAcity: detail?.proposedDetails?.pointA?.city,
              shipAstate: detail?.proposedDetails?.pointA?.state,
              shipApincode: detail?.proposedDetails?.pointA?.pincode,
              shipAgstNo: detail?.proposedDetails?.pointA?.gstnNo,
              shipAshipTo: detail?.proposedDetails?.pointA?.shipToId,
              shipAshipTo1: detail?.proposedDetails?.pointA?.shipTo1,
              shipAsiteCode: detail?.proposedDetails?.pointA?.shipSiteCode,
              /* shipAsiteCode1: detail?.proposedDetails?.pointA?.siteCode1, */

              shipBaddress1: detail?.proposedDetails?.pointB?.firstLineofAdddress,
              shipBaddress2:
                detail?.proposedDetails?.pointB?.secondLineofAdddress,
              shipBaddress3: detail?.proposedDetails?.pointB?.thirdLineofAdddress,
              shipBcity: detail?.proposedDetails?.pointB?.city,
              shipBstate: detail?.proposedDetails?.pointB?.state,
              shipBpincode: detail?.proposedDetails?.pointB?.pincode,
              shipBgstNo: detail?.proposedDetails?.pointB?.gstnNo,
              shipBshipTo: detail?.proposedDetails?.pointB?.shipToId,
              shipBshipTo1: detail?.proposedDetails?.pointB?.shipTo1,
              shipBsiteCode: detail?.proposedDetails?.pointB?.shipSiteCode,

              sacId: detail?.proposedDetails?.sacId,
              /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
              distance: detail?.proposedDetails?.distance,
              capexCharge: detail?.proposedDetails?.capexCharge,
              opexCharge: detail?.proposedDetails?.opexCharge,
              feasibilityId: detail?.proposedDetails?.feasibilityId,
              tmcode: detail?.proposedDetails?.tmcode,
              scenario: detail?.proposedDetails?.scenario,
              tapIp: detail?.proposedDetails?.tapIp,
              bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
              provider: detail?.proposedDetails?.provider,

              pointAotc: detail?.pricingDetails?.pointA?.otc,
              pointAarc: detail?.pricingDetails?.pointA?.arc,
              pointBotc: detail?.pricingDetails?.pointB?.otc,
              pointBarc: detail?.pricingDetails?.pointB?.arc,
            };
          }
        );
        console.log(pairDetails);
        worksheet4.addRow({
          SNo: i + 1, // Auto-generated row number
          reqId: allModifyAddressFeasibility[i].reqId,
          ebsAccountNo: allModifyAddressFeasibility[i].ebsAccountNo,
          customerName: allModifyAddressFeasibility[i].companyName,
          noOfLinks: allModifyAddressFeasibility[i].noOfLink,
          status: allModifyAddressFeasibility[i].status,
          bookingNo: allModifyAddressFeasibility[i]?.bookingNo,
          pointAlinkId: allModifyAddressFeasibility[i].pointAlinkId,
          pointBlinkId: allModifyAddressFeasibility[i].pointBlinkId,

          // leasedLineBookingNo: allModifyAddressFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
          // managedBookingNo: allModifyAddressFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
          // routerBookingNo: '',  // Assuming no router info available

          billingAddress1:
            allModifyAddressFeasibility[i].billingAddress?.address1 || "",
          billingAddress2:
            allModifyAddressFeasibility[i].billingAddress?.address2 || "",
          billingAddress3:
            allModifyAddressFeasibility[i].billingAddress?.address3 || "",
          billingCity: allModifyAddressFeasibility[i].billingAddress?.city || "",
          billingState:
            allModifyAddressFeasibility[i].billingAddress?.state || "",
          billingPinCode:
            allModifyAddressFeasibility[i].billingAddress?.pinCode || "",
          billingGst: allModifyAddressFeasibility[i].billingAddress?.gst || "",
          billingSiteCode:
            allModifyAddressFeasibility[i].billingAddress?.siteCode || "",
          billingSiteCode1:
            allModifyAddressFeasibility[i].billingAddress?.siteCode1 || "",
          billingAddressType:
            allModifyAddressFeasibility[i].billingAddress?.addressType || "",
          billingBillTo:
            allModifyAddressFeasibility[i].billingAddress?.billTo || "",
          billingBillTo1:
            allModifyAddressFeasibility[i].billingAddress?.billTo1 || "",

          totalOtc: allModifyAddressFeasibility[i].totalOtc || "",
          totalArc: allModifyAddressFeasibility[i].totalArc || "",
          totalPrice: allModifyAddressFeasibility[i].totalPrice || "",
          quoteType: allModifyAddressFeasibility[i].quoteType || "",

          managedNocpoRefNo: allModifyAddressFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
          managedNocpoDate: allModifyAddressFeasibility[i]?.poDeatils?.managedNoc?.poDate || "",
          poRefNo: allModifyAddressFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
          poDate: allModifyAddressFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
          irDate: allModifyAddressFeasibility[i]?.irDate || "",

          createdDate: allModifyAddressFeasibility[i]?.createdDate || "",
          order_sharedDate: allModifyAddressFeasibility[i]?.order_sharedDate || "",
          order_signedDate: allModifyAddressFeasibility[i]?.order_signedDate || "",
          order_completedDate: allModifyAddressFeasibility[i]?.order_completedDate || "",
          order_implementedDate: allModifyAddressFeasibility[i]?.order_implementedDate || "",

          ...pairDetails[0],
        });
      }

      worksheet4.spliceRows(1, 0, [`Onesify Portal Date: ${previousDate}`]);
      const newHeadingRowModifyAddress1 = worksheet4.getRow(1);
      newHeadingRowModifyAddress1.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet4.mergeCells("A1:I1");

      worksheet4.spliceRows(2, 0, ["NSE-Modify_Address"]);
      const newHeadingRowModifyAddress2 = worksheet4.getRow(2);
      newHeadingRowModifyAddress2.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet4.mergeCells("A2:I2");

      const newHeadingRowModifyAddress3 = worksheet4.getRow(3);
      newHeadingRowModifyAddress3.eachCell((cell) => {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "f2f2f2" },
        };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });

      worksheet4.views = [{ state: "frozen", ySplit: 3 }];

      worksheet4.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 2) {
          row.eachCell((cell) => {
            cell.alignment = { horizontal: "left" };
          });
        }
      });
      // 5  NSE-POP_Address
      const worksheet5 = workbook.addWorksheet("NSE-POP_Address");
      worksheet5.columns = [
        { header: "S.No", key: "SNo", width: 10 },
        { header: "Request ID", key: "reqId", width: 10 },
        { header: "Modify Type", key: "provisionType", width: 20 },
        { header: "Customer Code", key: "ebsAccountNo", width: 20 },
        { header: "Customer Name", key: "customerName", width: 40 },
        { header: "Status", key: "status", width: 20 },
        { header: "Booking No", key: "bookingNo", width: 20 },
        { header: "Point A Link ID", key: "pointALinkId", width: 15 },
        { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
        { header: "Order Type", key: "orderType", width: 15 },
        { header: "Existing B/w", key: "existingBandwidth", width: 20 },
        /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
        { header: "Service Provider", key: "provider", width: 20 },
        { header: "Total OTC", key: "totalOtc", width: 15 },
        { header: "Total ARC", key: "totalArc", width: 15 },
        { header: "Total Price", key: "totalPrice", width: 15 },
        { header: "Point A ARC", key: "pointAarc", width: 15 },
        { header: "Point B ARC", key: "pointBarc", width: 15 },
        { header: "Point A OTC", key: "pointAotc", width: 15 },
        { header: "Point B OTC", key: "pointBotc", width: 15 },
        // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
        // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

        { header: "billaddress1", key: "billingAddress1", width: 30 },
        { header: "billaddress2", key: "billingAddress2", width: 30 },
        { header: "billaddress3", key: "billingAddress3", width: 30 },
        { header: "billcity", key: "billingCity", width: 20 },
        { header: "billstate", key: "billingState", width: 20 },
        { header: "billpincode", key: "billingPinCode", width: 15 },
        { header: "billgstNo", key: "billingGst", width: 20 },
        { header: "billsiteCode", key: "billingSiteCode", width: 20 },
        { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
        { header: "billto", key: "billingBillTo", width: 15 },
        { header: "billingAddressType", key: "billingAddressType", width: 20 },
        { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

        /* { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
        { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
        { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
        { header: "shipAcity", key: "shipAcity", width: 20 },
        { header: "shipAstate", key: "shipAstate", width: 20 },
        { header: "shipApincode", key: "shipApincode", width: 15 },
        { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
        { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
        { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
        { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 }, */
        /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

        { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
        { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
        { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
        { header: "shipBcity", key: "shipBcity", width: 20 },
        { header: "shipBstate", key: "shipBstate", width: 20 },
        { header: "shipBpincode", key: "shipBpincode", width: 15 },
        { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
        { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
        { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
        { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

        { header: "PO Ref No", key: "poRefNo", width: 20 },
        { header: "PO Date", key: "poDate", width: 15 },
        { header: "IR Date", key: "irDate", width: 15 },

        { header: "Request Date", key: "createdDate", width: 10 },
        { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
        { header: "Order Signed Date", key: "order_signedDate", width: 10 },
        { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
        { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


        /* { header: "SAC ID", key: "sacId", width: 20 },
        { header: "TAP IP", key: "tapIp", width: 20 },
        { header: "Scenerio", key: "scenario", width: 20 },
        { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 }, */
        // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
        // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
        // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
        // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
        // { header: 'Date', key: 'createdDate', width: 10 },
        // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
        // { header: 'distance', key: 'distance', width: 20 },
        // { header: 'capexCharge', key: 'capexCharge', width: 20 },
        // { header: 'opexCharge', key: 'opexCharge', width: 20 },
        // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
        // { header: 'tmcode', key: 'tmcode', width: 20 },
      ];

      for (let i = 0; i < allpopAddressFeasibility.length; i++) {
        const pairDetails = await allpopAddressFeasibility[i].pairDetails.map(
          (detail) => {
            return {
              type: detail?.type,
              billingPattern: detail?.billingPattern,
              provisionType: detail?.provisionType,

              // tmcode: detail?.currentDetails?.tmcode,
              // scenario: detail?.currentDetails?.scenario,
              // sacId: detail?.currentDetails?.sacId,
              // tapIp: detail?.currentDetails?.tapIp,
              // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
              // pointALinkId: detail?.currentDetails?.pointALinkId,
              // pointBLinkId: detail?.currentDetails?.pointBLinkId,
              // conectionType: detail?.currentDetails?.conectionType,
              // provider: detail?.currentDetails?.provider,
              // linkType: detail?.currentDetails?.linkType,
              // linkSpeed: detail?.currentDetails?.linkSpeed,
              // lastmiletype: detail?.currentDetails?.lastmiletype,
              // existingArc: detail?.currentDetails?.existingArc,
              // contractStartDate: detail?.currentDetails?.contractStartDate,
              // bandwidth: detail?.currentDetails?.bandwidth,
              pointALinkId: detail?.currentDetails?.pointALinkId,
              pointBLinkId: detail?.currentDetails?.pointBLinkId,
              existingBandwidth: detail?.currentDetails?.bandwidth,
              /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

              /* shipAaddress1: detail?.proposedDetails?.pointA?.firstLineofAdddress,
              shipAaddress2:
                detail?.proposedDetails?.pointA?.secondLineofAdddress,
              shipAaddress3: detail?.proposedDetails?.pointA?.thirdLineofAdddress,
              shipAcity: detail?.proposedDetails?.pointA?.city,
              shipAstate: detail?.proposedDetails?.pointA?.state,
              shipApincode: detail?.proposedDetails?.pointA?.pincode,
              shipAgstNo: detail?.proposedDetails?.pointA?.gstnNo,
              shipAshipTo: detail?.proposedDetails?.pointA?.shipToId,
              shipAshipTo1: detail?.proposedDetails?.pointA?.shipTo1,
              shipAsiteCode: detail?.proposedDetails?.pointA?.shipSiteCode, */
              /* shipAsiteCode1: detail?.proposedDetails?.pointA?.siteCode1, */

              shipBaddress1: detail?.proposedDetails?.pointB?.address1,
              shipBaddress2: detail?.proposedDetails?.pointB?.address2,
              shipBaddress3: detail?.proposedDetails?.pointB?.address3,
              shipBcity: detail?.proposedDetails?.pointB?.city,
              shipBstate: detail?.proposedDetails?.pointB?.state,
              shipBpincode: detail?.proposedDetails?.pointB?.pincode,
              shipBgstNo: detail?.proposedDetails?.pointB?.gstnNo,
              shipBshipTo: detail?.proposedDetails?.pointB?.shipAddress82?.siteUseId,
              shipBshipTo1: detail?.proposedDetails?.pointB?.shipTo1,
              shipBsiteCode: detail?.proposedDetails?.pointB?.shipAddress82?.siteCode,

              sacId: detail?.proposedDetails?.sacId,
              /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
              distance: detail?.proposedDetails?.distance,
              capexCharge: detail?.proposedDetails?.capexCharge,
              opexCharge: detail?.proposedDetails?.opexCharge,
              feasibilityId: detail?.proposedDetails?.feasibilityId,
              tmcode: detail?.proposedDetails?.tmcode,
              scenario: detail?.proposedDetails?.scenario,
              tapIp: detail?.proposedDetails?.tapIp,
              bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
              provider: detail?.proposedDetails?.provider,

              pointAotc: detail?.pricingDetails?.pointA?.otc,
              pointAarc: detail?.pricingDetails?.pointA?.arc,
              pointBotc: detail?.pricingDetails?.pointB?.otc,
              pointBarc: detail?.pricingDetails?.pointB?.arc,
            };
          }
        );
        console.log(pairDetails);
        worksheet5.addRow({
          SNo: i + 1, // Auto-generated row number
          reqId: allpopAddressFeasibility[i].reqId,
          ebsAccountNo: allpopAddressFeasibility[i].ebsAccountNo,
          customerName: allpopAddressFeasibility[i].companyName,
          noOfLinks: allpopAddressFeasibility[i].noOfLink,
          status: allpopAddressFeasibility[i].status,
          bookingNo: allpopAddressFeasibility[i]?.bookingNo,
          pointAlinkId: allpopAddressFeasibility[i].pointAlinkId,
          pointBlinkId: allpopAddressFeasibility[i].pointBlinkId,
          orderType: allpopAddressFeasibility[i].orderType,

          // leasedLineBookingNo: allpopAddressFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
          // managedBookingNo: allpopAddressFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
          // routerBookingNo: '',  // Assuming no router info available

          billingAddress1:
            allpopAddressFeasibility[i].billingAddress?.address1 || "",
          billingAddress2:
            allpopAddressFeasibility[i].billingAddress?.address2 || "",
          billingAddress3:
            allpopAddressFeasibility[i].billingAddress?.address3 || "",
          billingCity: allpopAddressFeasibility[i].billingAddress?.city || "",
          billingState:
            allpopAddressFeasibility[i].billingAddress?.state || "",
          billingPinCode:
            allpopAddressFeasibility[i].billingAddress?.pinCode || "",
          billingGst: allpopAddressFeasibility[i].billingAddress?.gst || "",
          billingSiteCode:
            allpopAddressFeasibility[i].billingAddress?.siteCode || "",
          billingSiteCode1:
            allpopAddressFeasibility[i].billingAddress?.siteCode1 || "",
          billingAddressType:
            allpopAddressFeasibility[i].billingAddress?.addressType || "",
          billingBillTo:
            allpopAddressFeasibility[i].billingAddress?.billTo || "",
          billingBillTo1:
            allpopAddressFeasibility[i].billingAddress?.billTo1 || "",

          totalOtc: allpopAddressFeasibility[i].totalOtc || "",
          totalArc: allpopAddressFeasibility[i].totalArc || "",
          totalPrice: allpopAddressFeasibility[i].totalPrice || "",
          quoteType: allpopAddressFeasibility[i].quoteType || "",

          /* managedNocpoRefNo:allpopAddressFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
          managedNocpoDate:allpopAddressFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
          poRefNo: allpopAddressFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
          poDate: allpopAddressFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
          irDate: allpopAddressFeasibility[i]?.irDate || "",

          createdDate: allpopAddressFeasibility[i]?.createdDate || "",
          order_sharedDate: allpopAddressFeasibility[i]?.order_sharedDate || "",
          order_signedDate: allpopAddressFeasibility[i]?.order_signedDate || "",
          order_completedDate: allpopAddressFeasibility[i]?.order_completedDate || "",
          order_implementedDate: allpopAddressFeasibility[i]?.order_implementedDate || "",
          ...pairDetails[0],
        });
      }

      worksheet5.spliceRows(1, 0, [`Onesify Portal Date: ${previousDate}`]);
      const newHeadingRowpopAddress1 = worksheet5.getRow(1);
      newHeadingRowpopAddress1.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet5.mergeCells("A1:I1");

      worksheet5.spliceRows(2, 0, ["NSE-POP_Address"]);
      const newHeadingRowpopAddress2 = worksheet5.getRow(2);
      newHeadingRowpopAddress2.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet5.mergeCells("A2:I2");

      const newHeadingRowpopAddress3 = worksheet5.getRow(3)
      newHeadingRowpopAddress3.eachCell((cell) => {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "f2f2f2" },
        };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });

      worksheet5.views = [{ state: "frozen", ySplit: 3 }];

      worksheet5.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 2) {
          row.eachCell((cell) => {
            cell.alignment = { horizontal: "left" };
          });
        }
      });
      // add router 6
      const worksheet6 = workbook.addWorksheet("NSE-Add_Router");

      worksheet6.columns = [
        { header: "S.No", key: "SNo", width: 10 },
        { header: "Request ID", key: "reqId", width: 10 },
        { header: "Modify Type", key: "provisionType", width: 20 },
        { header: "Customer Code", key: "ebsAccountNo", width: 20 },
        { header: "Customer Name", key: "customerName", width: 40 },
        { header: "Status", key: "status", width: 20 },
        { header: "Router Quantity", key: "quantity", width: 20 },
        { header: "RouterBookingNo_1", key: "routerBookingNo_1", width: 20 },
        { header: "RouterBookingNo_2", key: "routerBookingNo_2", width: 20 },
        { header: "Point A Link ID", key: "pointALinkId", width: 15 },
        { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
        { header: "Existing B/w", key: "existingBandwidth", width: 20 },
        /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
        { header: "Service Provider", key: "provider", width: 20 },
        { header: "Total OTC", key: "totalOtc", width: 15 },
        { header: "Total ARC", key: "totalArc", width: 15 },
        { header: "Insallation Charges1", key: "InsallationCharges1", width: 15 },
        { header: "Router Charges1", key: "RouterCharges1", width: 15 },
        { header: "Insallation Charges2", key: "InsallationCharges2", width: 15 },
        { header: "Router Charges2", key: "RouterCharges2", width: 15 },
        //{ header: "Point B OTC", key: "pointBotc", width: 15 },
        // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
        // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

        { header: "billaddress1", key: "billingAddress1", width: 30 },
        { header: "billaddress2", key: "billingAddress2", width: 30 },
        { header: "billaddress3", key: "billingAddress3", width: 30 },
        { header: "billcity", key: "billingCity", width: 20 },
        { header: "billstate", key: "billingState", width: 20 },
        { header: "billpincode", key: "billingPinCode", width: 15 },
        { header: "billgstNo", key: "billingGst", width: 20 },
        { header: "billsiteCode", key: "billingSiteCode", width: 20 },
        { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
        { header: "billto", key: "billingBillTo", width: 15 },
        { header: "billingAddressType", key: "billingAddressType", width: 20 },
        { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

        { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
        { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
        { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
        { header: "shipAcity", key: "shipAcity", width: 20 },
        { header: "shipAstate", key: "shipAstate", width: 20 },
        { header: "shipApincode", key: "shipApincode", width: 15 },
        { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
        { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
        { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
        { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 },
        /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

        { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
        { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
        { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
        { header: "shipBcity", key: "shipBcity", width: 20 },
        { header: "shipBstate", key: "shipBstate", width: 20 },
        { header: "shipBpincode", key: "shipBpincode", width: 15 },
        { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
        { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
        { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
        { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

        { header: "PO Ref No", key: "poRefNo", width: 20 },
        { header: "PO Date", key: "poDate", width: 15 },
        { header: "IR Date", key: "irDate", width: 15 },

        { header: "Request Date", key: "createdDate", width: 10 },
        { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
        { header: "Order Signed Date", key: "order_signedDate", width: 10 },
        { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
        { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


        /*  { header: "SAC ID", key: "sacId", width: 20 },
         { header: "TAP IP", key: "tapIp", width: 20 },
         { header: "Scenerio", key: "scenario", width: 20 },
         { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 }, */
        // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
        // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
        // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
        // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
        // { header: 'Date', key: 'createdDate', width: 10 },
        // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
        // { header: 'distance', key: 'distance', width: 20 },
        // { header: 'capexCharge', key: 'capexCharge', width: 20 },
        // { header: 'opexCharge', key: 'opexCharge', width: 20 },
        // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
        // { header: 'tmcode', key: 'tmcode', width: 20 },
      ];

      for (let i = 0; i < allAddRouterFeasibility.length; i++) {
        const pairDetails = await allAddRouterFeasibility[i].pairDetails.map(
          (detail) => {
            return {
              type: detail?.type,
              billingPattern: detail?.billingPattern,
              provisionType: detail?.provisionType,

              // tmcode: detail?.currentDetails?.tmcode,
              // scenario: detail?.currentDetails?.scenario,
              // sacId: detail?.currentDetails?.sacId,
              // tapIp: detail?.currentDetails?.tapIp,
              // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
              // pointALinkId: detail?.currentDetails?.pointALinkId,
              // pointBLinkId: detail?.currentDetails?.pointBLinkId,
              // conectionType: detail?.currentDetails?.conectionType,
              // provider: detail?.currentDetails?.provider,
              // linkType: detail?.currentDetails?.linkType,
              // linkSpeed: detail?.currentDetails?.linkSpeed,
              // lastmiletype: detail?.currentDetails?.lastmiletype,
              // existingArc: detail?.currentDetails?.existingArc,
              // contractStartDate: detail?.currentDetails?.contractStartDate,
              // bandwidth: detail?.currentDetails?.bandwidth,
              pointALinkId: detail?.currentDetails?.pointALinkId,
              pointBLinkId: detail?.currentDetails?.pointBLinkId,
              existingBandwidth: detail?.currentDetails?.bandwidth,
              /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

              shipAaddress1: detail?.currentDetails?.pointA?.shipAddress425?.address1,
              shipAaddress2: detail?.currentDetails?.pointA?.shipAddress425?.address2,
              shipAaddress3: detail?.currentDetails?.pointA?.shipAddress425?.address3,
              shipAcity: detail?.currentDetails?.pointA?.shipAddress425?.city,
              shipAstate: detail?.currentDetails?.pointA?.shipAddress425?.state,
              shipApincode: detail?.currentDetails?.pointA?.shipAddress425?.pincode,
              shipAgstNo: detail?.currentDetails?.pointA?.shipAddress425?.gst,
              shipAshipTo: detail?.currentDetails?.pointA?.shipAddress425?.siteUseId,
              shipAshipTo1: detail?.currentDetails?.pointA?.shipAddress425?.siteCode,
              shipAsiteCode: detail?.currentDetails?.pointA?.shipAddress425?.shipSiteCode,
              /* shipAsiteCode1: detail?.currentDetails?.pointA?.siteCode1, */

              shipBaddress1: detail?.currentDetails?.pointB?.shipAddress425?.address1,
              shipBaddress2: detail?.currentDetails?.pointB?.shipAddress425?.address2,
              shipBaddress3: detail?.currentDetails?.pointB?.shipAddress425?.address3,
              shipBcity: detail?.currentDetails?.pointB?.shipAddress425?.city,
              shipBstate: detail?.currentDetails?.pointB?.shipAddress425?.state,
              shipBpincode: detail?.currentDetails?.pointB?.shipAddress425?.pincode,
              shipBgstNo: detail?.currentDetails?.pointB?.shipAddress425?.gst,
              shipBshipTo: detail?.currentDetails?.pointB?.shipAddress425?.siteUseId,
              shipBshipTo1: detail?.currentDetails?.pointB?.shipAddress425?.siteCode,
              shipBsiteCode: detail?.currentDetails?.pointB?.shipAddress425?.shipSiteCode,

              sacId: detail?.proposedDetails?.sacId,
              /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
              distance: detail?.proposedDetails?.distance,
              capexCharge: detail?.proposedDetails?.capexCharge,
              opexCharge: detail?.proposedDetails?.opexCharge,
              feasibilityId: detail?.proposedDetails?.feasibilityId,
              tmcode: detail?.proposedDetails?.tmcode,
              scenario: detail?.proposedDetails?.scenario,
              tapIp: detail?.proposedDetails?.tapIp,
              bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
              provider: detail?.proposedDetails?.provider,

              InsallationCharges1: detail?.pricingDetails?.install,
              RouterCharges1: detail?.pricingDetails?.router,
              InsallationCharges2: detail?.pricingDetails?.install,
              RouterCharges2: detail?.pricingDetails?.router,
            };
          }
        );
        console.log(pairDetails);
        worksheet6.addRow({
          SNo: i + 1, // Auto-generated row number
          reqId: allAddRouterFeasibility[i].reqId,
          ebsAccountNo: allAddRouterFeasibility[i].ebsAccountNo,
          customerName: allAddRouterFeasibility[i].companyName,
          noOfLinks: allAddRouterFeasibility[i].noOfLink,
          status: allAddRouterFeasibility[i].status,
          quantity: allAddRouterFeasibility[i].quantity,
          routerBookingNo_1: allAddRouterFeasibility[i]?.routerBookingNo_1,
          routerBookingNo_2: allAddRouterFeasibility[i]?.routerBookingNo_2,
          pointAlinkId: allAddRouterFeasibility[i].pointAlinkId,
          pointBlinkId: allAddRouterFeasibility[i].pointBlinkId,

          // leasedLineBookingNo: allAddRouterFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
          // managedBookingNo: allAddRouterFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
          // routerBookingNo: '',  // Assuming no router info available

          billingAddress1:
            allAddRouterFeasibility[i].billingAddress?.address1 || "",
          billingAddress2:
            allAddRouterFeasibility[i].billingAddress?.address2 || "",
          billingAddress3:
            allAddRouterFeasibility[i].billingAddress?.address3 || "",
          billingCity: allAddRouterFeasibility[i].billingAddress?.city || "",
          billingState:
            allAddRouterFeasibility[i].billingAddress?.state || "",
          billingPinCode:
            allAddRouterFeasibility[i].billingAddress?.pinCode || "",
          billingGst: allAddRouterFeasibility[i].billingAddress?.gst || "",
          billingSiteCode:
            allAddRouterFeasibility[i].billingAddress?.siteCode || "",
          billingSiteCode1:
            allAddRouterFeasibility[i].billingAddress?.siteCode1 || "",
          billingAddressType:
            allAddRouterFeasibility[i].billingAddress?.addressType || "",
          billingBillTo:
            allAddRouterFeasibility[i].billingAddress?.billTo || "",
          billingBillTo1:
            allAddRouterFeasibility[i].billingAddress?.billTo1 || "",

          totalOtc: allAddRouterFeasibility[i].totalOtc || "",
          totalArc: allAddRouterFeasibility[i].totalArc || "",
          totalPrice: allAddRouterFeasibility[i].totalPrice || "",
          quoteType: allAddRouterFeasibility[i].quoteType || "",

          /* managedNocpoRefNo:allAddRouterFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
          managedNocpoDate:allAddRouterFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
          poRefNo: allAddRouterFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
          poDate: allAddRouterFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
          irDate: allAddRouterFeasibility[i]?.irDate || "",

          createdDate: allAddRouterFeasibility[i]?.createdDate || "",
          order_sharedDate: allAddRouterFeasibility[i]?.order_sharedDate || "",
          order_signedDate: allAddRouterFeasibility[i]?.order_signedDate || "",
          order_completedDate: allAddRouterFeasibility[i]?.order_completedDate || "",
          order_implementedDate: allAddRouterFeasibility[i]?.order_implementedDate || "",
          ...pairDetails[0],
        });
      }

      worksheet6.spliceRows(1, 0, [`Onesify Portal Date: ${previousDate}`]);
      const newHeadingRowaddRouter1 = worksheet6.getRow(1);
      newHeadingRowaddRouter1.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet6.mergeCells("A1:I1");

      worksheet6.spliceRows(2, 0, ["NSE-Add_Router"]);
      const newHeadingRowaddRouter2 = worksheet6.getRow(2);
      newHeadingRowaddRouter2.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet6.mergeCells("A2:I2");

      const newHeadingRowaddRouter3 = worksheet6.getRow(3)
      newHeadingRowaddRouter3.eachCell((cell) => {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "f2f2f2" },
        };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });

      worksheet6.views = [{ state: "frozen", ySplit: 3 }];

      worksheet6.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 2) {
          row.eachCell((cell) => {
            cell.alignment = { horizontal: "left" };
          });
        }
      });
      // add MergeDemerge 7
      const worksheet7 = workbook.addWorksheet("NSE-Merge_Demerge");

      worksheet7.columns = [
        { header: "S.No", key: "SNo", width: 10 },
        { header: "Request ID", key: "reqId", width: 10 },
        { header: "Modify Type", key: "provisionType", width: 20 },
        { header: "Activity", key: "activity", width: 20 },
        { header: "Customer Code", key: "ebsAccountNo", width: 20 },
        { header: "Customer Name", key: "customerName", width: 40 },
        { header: "Status", key: "status", width: 20 },
        { header: "Router Quantity", key: "quantity", width: 20 },
        { header: "RouterBookingNo_1", key: "routerBookingNo_1", width: 20 },
        { header: "RouterBookingNo_2", key: "routerBookingNo_2", width: 20 },
        { header: "Point A Link ID", key: "pointALinkId", width: 15 },
        { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
        { header: "Existing B/w", key: "existingBandwidth", width: 20 },
        /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
        { header: "Service Provider", key: "provider", width: 20 },
        { header: "Total OTC", key: "totalOtc", width: 15 },
        { header: "Total ARC", key: "totalArc", width: 15 },
        { header: "Insallation Charges1", key: "InsallationCharges1", width: 15 },
        { header: "Router Charges1", key: "RouterCharges1", width: 15 },
        { header: "Insallation Charges2", key: "InsallationCharges2", width: 15 },
        { header: "Router Charges2", key: "RouterCharges2", width: 15 },
        //{ header: "Point B OTC", key: "pointBotc", width: 15 },
        // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
        // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

        { header: "billaddress1", key: "billingAddress1", width: 30 },
        { header: "billaddress2", key: "billingAddress2", width: 30 },
        { header: "billaddress3", key: "billingAddress3", width: 30 },
        { header: "billcity", key: "billingCity", width: 20 },
        { header: "billstate", key: "billingState", width: 20 },
        { header: "billpincode", key: "billingPinCode", width: 15 },
        { header: "billgstNo", key: "billingGst", width: 20 },
        { header: "billsiteCode", key: "billingSiteCode", width: 20 },
        { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
        { header: "billto", key: "billingBillTo", width: 15 },
        { header: "billingAddressType", key: "billingAddressType", width: 20 },
        { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

        { header: "shipAaddress1", key: "shipAaddress1", width: 30 },
        { header: "shipAaddress2", key: "shipAaddress2", width: 30 },
        { header: "shipAaddress3", key: "shipAaddress3", width: 30 },
        { header: "shipAcity", key: "shipAcity", width: 20 },
        { header: "shipAstate", key: "shipAstate", width: 20 },
        { header: "shipApincode", key: "shipApincode", width: 15 },
        { header: "shipAgstNo", key: "shipAgstNo", width: 20 },
        { header: "shipAshipTo", key: "shipAshipTo", width: 15 },
        { header: "shipAshipTo1", key: "shipAshipTo1", width: 15 },
        { header: "shipAsiteCode", key: "shipAsiteCode", width: 20 },
        /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

        { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
        { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
        { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
        { header: "shipBcity", key: "shipBcity", width: 20 },
        { header: "shipBstate", key: "shipBstate", width: 20 },
        { header: "shipBpincode", key: "shipBpincode", width: 15 },
        { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
        { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
        { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
        { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 },

        { header: "PO Ref No", key: "poRefNo", width: 20 },
        { header: "PO Date", key: "poDate", width: 15 },
        { header: "IR Date", key: "irDate", width: 15 },

        { header: "Request Date", key: "createdDate", width: 10 },
        { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
        { header: "Order Signed Date", key: "order_signedDate", width: 10 },
        { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
        { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


        /*  { header: "SAC ID", key: "sacId", width: 20 },
         { header: "TAP IP", key: "tapIp", width: 20 },
         { header: "Scenerio", key: "scenario", width: 20 },
         { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 }, */
        // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
        // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
        // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
        // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
        // { header: 'Date', key: 'createdDate', width: 10 },
        // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
        // { header: 'distance', key: 'distance', width: 20 },
        // { header: 'capexCharge', key: 'capexCharge', width: 20 },
        // { header: 'opexCharge', key: 'opexCharge', width: 20 },
        // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
        // { header: 'tmcode', key: 'tmcode', width: 20 },
      ];

      for (let i = 0; i < allMergeDemergeFeasibility.length; i++) {
        const pairDetails = await allMergeDemergeFeasibility[i].pairDetails.map(
          (detail) => {
            return {
              type: detail?.type,
              billingPattern: detail?.billingPattern,
              provisionType: detail?.provisionType,
              activity: detail?.proposedDetails?.merge === true ? "Merge" : "Demerge",

              // tmcode: detail?.currentDetails?.tmcode,
              // scenario: detail?.currentDetails?.scenario,
              // sacId: detail?.currentDetails?.sacId,
              // tapIp: detail?.currentDetails?.tapIp,
              // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
              // pointALinkId: detail?.currentDetails?.pointALinkId,
              // pointBLinkId: detail?.currentDetails?.pointBLinkId,
              // conectionType: detail?.currentDetails?.conectionType,
              // provider: detail?.currentDetails?.provider,
              // linkType: detail?.currentDetails?.linkType,
              // linkSpeed: detail?.currentDetails?.linkSpeed,
              // lastmiletype: detail?.currentDetails?.lastmiletype,
              // existingArc: detail?.currentDetails?.existingArc,
              // contractStartDate: detail?.currentDetails?.contractStartDate,
              // bandwidth: detail?.currentDetails?.bandwidth,
              pointALinkId: detail?.currentDetails?.pointALinkId,
              pointBLinkId: detail?.currentDetails?.pointBLinkId,
              existingBandwidth: detail?.currentDetails?.bandwidth,
              /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

              shipAaddress1: detail?.currentDetails?.pointA?.shipAddress425?.address1,
              shipAaddress2: detail?.currentDetails?.pointA?.shipAddress425?.address2,
              shipAaddress3: detail?.currentDetails?.pointA?.shipAddress425?.address3,
              shipAcity: detail?.currentDetails?.pointA?.shipAddress425?.city,
              shipAstate: detail?.currentDetails?.pointA?.shipAddress425?.state,
              shipApincode: detail?.currentDetails?.pointA?.shipAddress425?.pincode,
              shipAgstNo: detail?.currentDetails?.pointA?.shipAddress425?.gst,
              shipAshipTo: detail?.currentDetails?.pointA?.shipAddress425?.siteUseId,
              shipAshipTo1: detail?.currentDetails?.pointA?.shipAddress425?.siteCode,
              shipAsiteCode: detail?.currentDetails?.pointA?.shipAddress425?.shipSiteCode,
              /* shipAsiteCode1: detail?.currentDetails?.pointA?.siteCode1, */

              shipBaddress1: detail?.currentDetails?.pointB?.shipAddress425?.address1,
              shipBaddress2: detail?.currentDetails?.pointB?.shipAddress425?.address2,
              shipBaddress3: detail?.currentDetails?.pointB?.shipAddress425?.address3,
              shipBcity: detail?.currentDetails?.pointB?.shipAddress425?.city,
              shipBstate: detail?.currentDetails?.pointB?.shipAddress425?.state,
              shipBpincode: detail?.currentDetails?.pointB?.shipAddress425?.pincode,
              shipBgstNo: detail?.currentDetails?.pointB?.shipAddress425?.gst,
              shipBshipTo: detail?.currentDetails?.pointB?.shipAddress425?.siteUseId,
              shipBshipTo1: detail?.currentDetails?.pointB?.shipAddress425?.siteCode,
              shipBsiteCode: detail?.currentDetails?.pointB?.shipAddress425?.shipSiteCode,

              sacId: detail?.proposedDetails?.sacId,
              /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
              distance: detail?.proposedDetails?.distance,
              capexCharge: detail?.proposedDetails?.capexCharge,
              opexCharge: detail?.proposedDetails?.opexCharge,
              feasibilityId: detail?.proposedDetails?.feasibilityId,
              tmcode: detail?.proposedDetails?.tmcode,
              scenario: detail?.proposedDetails?.scenario,
              tapIp: detail?.proposedDetails?.tapIp,
              bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
              provider: detail?.proposedDetails?.provider,

              InsallationCharges1: detail?.pricingDetails?.install,
              RouterCharges1: detail?.pricingDetails?.router,
              InsallationCharges2: detail?.pricingDetails?.install,
              RouterCharges2: detail?.pricingDetails?.router,
            };
          }
        );
        console.log(pairDetails);
        worksheet7.addRow({
          SNo: i + 1, // Auto-generated row number
          reqId: allMergeDemergeFeasibility[i].reqId,
          ebsAccountNo: allMergeDemergeFeasibility[i].ebsAccountNo,
          customerName: allMergeDemergeFeasibility[i].companyName,
          noOfLinks: allMergeDemergeFeasibility[i].noOfLink,
          status: allMergeDemergeFeasibility[i].status,
          quantity: allMergeDemergeFeasibility[i].quantity,
          routerBookingNo_1: allMergeDemergeFeasibility[i]?.routerBookingNo_1,
          routerBookingNo_2: allMergeDemergeFeasibility[i]?.routerBookingNo_2,
          pointAlinkId: allMergeDemergeFeasibility[i].pointAlinkId,
          pointBlinkId: allMergeDemergeFeasibility[i].pointBlinkId,

          // leasedLineBookingNo: allMergeDemergeFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
          // managedBookingNo: allMergeDemergeFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
          // routerBookingNo: '',  // Assuming no router info available

          billingAddress1:
            allMergeDemergeFeasibility[i].billingAddress?.address1 || "",
          billingAddress2:
            allMergeDemergeFeasibility[i].billingAddress?.address2 || "",
          billingAddress3:
            allMergeDemergeFeasibility[i].billingAddress?.address3 || "",
          billingCity: allMergeDemergeFeasibility[i].billingAddress?.city || "",
          billingState:
            allMergeDemergeFeasibility[i].billingAddress?.state || "",
          billingPinCode:
            allMergeDemergeFeasibility[i].billingAddress?.pinCode || "",
          billingGst: allMergeDemergeFeasibility[i].billingAddress?.gst || "",
          billingSiteCode:
            allMergeDemergeFeasibility[i].billingAddress?.siteCode || "",
          billingSiteCode1:
            allMergeDemergeFeasibility[i].billingAddress?.siteCode1 || "",
          billingAddressType:
            allMergeDemergeFeasibility[i].billingAddress?.addressType || "",
          billingBillTo:
            allMergeDemergeFeasibility[i].billingAddress?.billTo || "",
          billingBillTo1:
            allMergeDemergeFeasibility[i].billingAddress?.billTo1 || "",

          totalOtc: allMergeDemergeFeasibility[i].totalOtc || "",
          totalArc: allMergeDemergeFeasibility[i].totalArc || "",
          totalPrice: allMergeDemergeFeasibility[i].totalPrice || "",
          quoteType: allMergeDemergeFeasibility[i].quoteType || "",

          /* managedNocpoRefNo:allMergeDemergeFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
          managedNocpoDate:allMergeDemergeFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
          poRefNo: allMergeDemergeFeasibility[i]?.poDeatils?.p2pLinks?.poReferenceNo || "",
          poDate: allMergeDemergeFeasibility[i]?.poDeatils?.p2pLinks?.poDate || "",
          irDate: allMergeDemergeFeasibility[i]?.irDate || "",

          createdDate: allMergeDemergeFeasibility[i]?.createdDate || "",
          order_sharedDate: allMergeDemergeFeasibility[i]?.order_sharedDate || "",
          order_signedDate: allMergeDemergeFeasibility[i]?.order_signedDate || "",
          order_completedDate: allMergeDemergeFeasibility[i]?.order_completedDate || "",
          order_implementedDate: allMergeDemergeFeasibility[i]?.order_implementedDate || "",
          ...pairDetails[0],
        });
      }

      worksheet7.spliceRows(1, 0, [`Onesify Portal Date: ${previousDate}`]);
      const newHeadingRowaddMegeDemerge1 = worksheet7.getRow(1);
      newHeadingRowaddMegeDemerge1.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet7.mergeCells("A1:I1");

      worksheet7.spliceRows(2, 0, ["NSE-Add_Router"]);
      const newHeadingRowaddMegeDemerge2 = worksheet7.getRow(2);
      newHeadingRowaddMegeDemerge2.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet7.mergeCells("A2:I2");

      const newHeadingRowaddMegeDemerge3 = worksheet7.getRow(3)
      newHeadingRowaddMegeDemerge3.eachCell((cell) => {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "f2f2f2" },
        };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });

      worksheet7.views = [{ state: "frozen", ySplit: 3 }];

      worksheet7.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 2) {
          row.eachCell((cell) => {
            cell.alignment = { horizontal: "left" };
          });
        }
      });

      // add RouterAmc 8
      const worksheet8 = workbook.addWorksheet("NSE-Router_AMC");

      worksheet8.columns = [
        { header: "S.No", key: "SNo", width: 10 },
        { header: "Request ID", key: "reqId", width: 10 },
        { header: "Modify Type", key: "provisionType", width: 20 },
        { header: "Activity", key: "activity", width: 20 },
        { header: "Customer Code", key: "ebsAccountNo", width: 20 },
        { header: "Customer Name", key: "customerName", width: 40 },
        { header: "Order Type", key: "orderType", width: 15 },
        { header: "Serial Number", key: "serialNumber", width: 15 },
        { header: "Point A Link ID", key: "pointALinkId", width: 40 },
        { header: "Managed NOC Link ID", key: "managedNocLinkId", width: 40 },
        { header: "Status", key: "status", width: 20 },
        //{ header: "Router Quantity", key: "quantity", width: 20 },
        { header: "RouterBookingNo", key: "routerBookingNo", width: 20 },
        { header: "Router Link ID", key: "routerLinkId", width: 15 },
        /*  { header: "RouterBookingNo_2", key: "routerBookingNo_2", width: 20 },
         { header: "Point B Link ID", key: "pointBLinkId", width: 15 },
         { header: "Existing B/w", key: "existingBandwidth", width: 20 }, */
        /* { header: 'Proposed B/w', key: 'proposedBandwidth', width: 20 }, */
        //{ header: "Service Provider", key: "provider", width: 20 },
        { header: "Total OTC", key: "totalOtc", width: 15 },
        { header: "Total ARC", key: "totalArc", width: 15 },
        //{ header: "Insallation Charges1", key: "InsallationCharges1", width: 15 },
        //{ header: "Router Charges1", key: "RouterCharges1", width: 15 },
        //{ header: "Insallation Charges2", key: "InsallationCharges2", width: 15 },
        //{ header: "Router Charges2", key: "RouterCharges2", width: 15 },
        //{ header: "Point B OTC", key: "pointBotc", width: 15 },
        // { header: 'Existing Point A Link ID', key: 'pointALinkId', width: 25 },
        // { header: 'Existing Point B Link ID', key: 'pointBLinkId', width: 25 },

        { header: "billaddress1", key: "billingAddress1", width: 30 },
        { header: "billaddress2", key: "billingAddress2", width: 30 },
        { header: "billaddress3", key: "billingAddress3", width: 30 },
        { header: "billcity", key: "billingCity", width: 20 },
        { header: "billstate", key: "billingState", width: 20 },
        { header: "billpincode", key: "billingPinCode", width: 15 },
        { header: "billgstNo", key: "billingGst", width: 20 },
        { header: "billsiteCode", key: "billingSiteCode", width: 20 },
        { header: "billsiteCode1", key: "billingSiteCode1", width: 20 },
        { header: "billto", key: "billingBillTo", width: 15 },
        { header: "billingAddressType", key: "billingAddressType", width: 20 },
        { header: "billingBillTo1", key: "billingBillTo1", width: 15 },

        { header: "shipaddress1", key: "shipAaddress1", width: 30 },
        { header: "shipaddress2", key: "shipAaddress2", width: 30 },
        { header: "shipaddress3", key: "shipAaddress3", width: 30 },
        { header: "shipcity", key: "shipAcity", width: 20 },
        { header: "shipstate", key: "shipAstate", width: 20 },
        { header: "shippincode", key: "shipApincode", width: 15 },
        { header: "shipgstNo", key: "shipAgstNo", width: 20 },
        { header: "shipshipTo", key: "shipAshipTo", width: 15 },
        { header: "shipshipTo1", key: "shipAshipTo1", width: 15 },
        { header: "shipsiteCode", key: "shipAsiteCode", width: 20 },
        { header: "shipsiteCode1", key: "shipAsiteCode1", width: 20 },
        /*  { header: "shipAsiteCode1", key: "shipAsiteCode1", width: 20 }, */

        /*   { header: "shipBaddress1", key: "shipBaddress1", width: 30 },
          { header: "shipBaddress2", key: "shipBaddress2", width: 30 },
          { header: "shipBaddress3", key: "shipBaddress3", width: 30 },
          { header: "shipBcity", key: "shipBcity", width: 20 },
          { header: "shipBstate", key: "shipBstate", width: 20 },
          { header: "shipBpincode", key: "shipBpincode", width: 15 },
          { header: "shipBgstNo", key: "shipBgstNo", width: 20 },
          { header: "shipBshipTo", key: "shipBshipTo", width: 15 },
          { header: "shipBshipTo1", key: "shipBshipTo1", width: 15 },
          { header: "shipBsiteCode", key: "shipBsiteCode", width: 20 }, */

        { header: "PO Ref No", key: "poRefNo", width: 20 },
        { header: "PO Date", key: "poDate", width: 15 },
        { header: "IR Date", key: "irDate", width: 15 },

        { header: "Request Date", key: "createdDate", width: 10 },
        { header: "Order Shared Date", key: "order_sharedDate", width: 10 },
        { header: "Order Signed Date", key: "order_signedDate", width: 10 },
        { header: "Provisioning in Progress Date", key: "order_provisingDate", width: 10, },
        { header: "Order Implemented Date", key: "order_implementedDate", width: 10, },


        /*  { header: "SAC ID", key: "sacId", width: 20 },
         { header: "TAP IP", key: "tapIp", width: 20 },
         { header: "Scenerio", key: "scenario", width: 20 },
         { header: "BSO Circuit ID", key: "bsoCircuitId", width: 20 }, */
        // { header: 'Managed NOC PO Ref No', key: 'managedNocpoRefNo', width: 18 },
        // { header: 'Managed NOC PO Date', key: 'managedNocpoDate', width: 18 },
        // { header: 'P2P Links PO Ref No', key: 'p2pLinkspoRefNo', width: 18 },
        // { header: 'P2P Links PO Date', key: 'p2pLinkspoDate', width: 18 },
        // { header: 'Date', key: 'createdDate', width: 10 },
        // { header: 'Bandwidth', key: 'requiredBandwidth', width: 20 },
        // { header: 'distance', key: 'distance', width: 20 },
        // { header: 'capexCharge', key: 'capexCharge', width: 20 },
        // { header: 'opexCharge', key: 'opexCharge', width: 20 },
        // { header: 'feasibilityId', key: 'feasibilityId', width: 20 },
        // { header: 'tmcode', key: 'tmcode', width: 20 },
      ];

      for (let i = 0; i < routerAmcFeasibility.length; i++) {
        const pairDetails = await routerAmcFeasibility[i].pairDetails.map(
          (detail) => {
            const isPointA = detail?.proposedDetails?.isPointA;
            const linkId = detail?.proposedDetails?.linkId;
            return {
              type: detail?.type,
              billingPattern: detail?.billingPattern,
              provisionType: detail?.provisionType,
              activity: detail?.provisionType || "New-Link",

              // tmcode: detail?.currentDetails?.tmcode,
              // scenario: detail?.currentDetails?.scenario,
              // sacId: detail?.currentDetails?.sacId,
              // tapIp: detail?.currentDetails?.tapIp,
              // bsoCircuitId: detail?.currentDetails?.bsoCircuitId,
              // pointALinkId: detail?.currentDetails?.pointALinkId,
              // pointBLinkId: detail?.currentDetails?.pointBLinkId,
              // conectionType: detail?.currentDetails?.conectionType,
              // provider: detail?.currentDetails?.provider,
              // linkType: detail?.currentDetails?.linkType,
              // linkSpeed: detail?.currentDetails?.linkSpeed,
              // lastmiletype: detail?.currentDetails?.lastmiletype,
              // existingArc: detail?.currentDetails?.existingArc,
              // contractStartDate: detail?.currentDetails?.contractStartDate,
              // bandwidth: detail?.currentDetails?.bandwidth,
              pointALinkId: isPointA ? linkId : null,
              managedNocLinkId: !isPointA ? linkId : null,
              serialNumber: detail?.proposedDetails?.serial_number,
              existingBandwidth: detail?.currentDetails?.bandwidth,
              /*proposedBandwidth: detail?.proposedDetails?.requiredBandwidth, */

              /*  shipAaddress1: detail?.currentDetails?.pointA?.shipAddress425?.address1,
               shipAaddress2: detail?.currentDetails?.pointA?.shipAddress425?.address2,
               shipAaddress3: detail?.currentDetails?.pointA?.shipAddress425?.address3,
               shipAcity: detail?.currentDetails?.pointA?.shipAddress425?.city,
               shipAstate: detail?.currentDetails?.pointA?.shipAddress425?.state,
               shipApincode: detail?.currentDetails?.pointA?.shipAddress425?.pincode,
               shipAgstNo: detail?.currentDetails?.pointA?.shipAddress425?.gst,
               shipAshipTo: detail?.currentDetails?.pointA?.shipAddress425?.siteUseId,
               shipAshipTo1: detail?.currentDetails?.pointA?.shipAddress425?.siteCode,
               shipAsiteCode: detail?.currentDetails?.pointA?.shipAddress425?.shipSiteCode, */
              /* shipAsiteCode1: detail?.currentDetails?.pointA?.siteCode1, */

              shipBaddress1: detail?.currentDetails?.pointB?.shipAddress425?.address1,
              shipBaddress2: detail?.currentDetails?.pointB?.shipAddress425?.address2,
              shipBaddress3: detail?.currentDetails?.pointB?.shipAddress425?.address3,
              shipBcity: detail?.currentDetails?.pointB?.shipAddress425?.city,
              shipBstate: detail?.currentDetails?.pointB?.shipAddress425?.state,
              shipBpincode: detail?.currentDetails?.pointB?.shipAddress425?.pincode,
              shipBgstNo: detail?.currentDetails?.pointB?.shipAddress425?.gst,
              shipBshipTo: detail?.currentDetails?.pointB?.shipAddress425?.siteUseId,
              shipBshipTo1: detail?.currentDetails?.pointB?.shipAddress425?.siteCode,
              shipBsiteCode: detail?.currentDetails?.pointB?.shipAddress425?.shipSiteCode,

              sacId: detail?.proposedDetails?.sacId,
              /* requiredBandwidth: detail?.proposedDetails?.requiredBandwidth, */
              distance: detail?.proposedDetails?.distance,
              capexCharge: detail?.proposedDetails?.capexCharge,
              opexCharge: detail?.proposedDetails?.opexCharge,
              feasibilityId: detail?.proposedDetails?.feasibilityId,
              tmcode: detail?.proposedDetails?.tmcode,
              scenario: detail?.proposedDetails?.scenario,
              tapIp: detail?.proposedDetails?.tapIp,
              bsoCircuitId: detail?.proposedDetails?.bsoCircuitId,
              provider: detail?.proposedDetails?.provider,

              InsallationCharges1: detail?.pricingDetails?.install,
              RouterCharges1: detail?.pricingDetails?.router,
              InsallationCharges2: detail?.pricingDetails?.install,
              RouterCharges2: detail?.pricingDetails?.router,
            };
          }
        );
        console.log(pairDetails);
        worksheet8.addRow({
          SNo: i + 1, // Auto-generated row number
          reqId: routerAmcFeasibility[i].reqId,
          ebsAccountNo: routerAmcFeasibility[i].ebsAccountNo,
          customerName: routerAmcFeasibility[i].companyName,
          noOfLinks: routerAmcFeasibility[i].noOfLink,
          status: routerAmcFeasibility[i].status,
          quantity: routerAmcFeasibility[i].quantity,
          orderType: routerAmcFeasibility[i].orderType,
          routerBookingNo: routerAmcFeasibility[i]?.routerBookingNo,
          routerBookingNo_2: routerAmcFeasibility[i]?.routerBookingNo_2,
          routerLinkId: routerAmcFeasibility[i].linkIdRouter,
          pointBlinkId: routerAmcFeasibility[i].pointBlinkId,

          // leasedLineBookingNo: routerAmcFeasibility[i].poDeatils?.p2pLinks?.poReferenceNo || '',
          // managedBookingNo: routerAmcFeasibility[i].poDeatils?.managedNoc?.poReferenceNo || '',
          // routerBookingNo: '',  // Assuming no router info available

          billingAddress1:
            routerAmcFeasibility[i].billingAddress?.address1 || "",
          billingAddress2:
            routerAmcFeasibility[i].billingAddress?.address2 || "",
          billingAddress3:
            routerAmcFeasibility[i].billingAddress?.address3 || "",
          billingCity: routerAmcFeasibility[i].billingAddress?.city || "",
          billingState:
            routerAmcFeasibility[i].billingAddress?.state || "",
          billingPinCode:
            routerAmcFeasibility[i].billingAddress?.pinCode || "",
          billingGst: routerAmcFeasibility[i].billingAddress?.gst || "",
          billingSiteCode:
            routerAmcFeasibility[i].billingAddress?.siteCode || "",
          billingSiteCode1:
            routerAmcFeasibility[i].billingAddress?.billAddress425?.siteCode || "",
          billingAddressType:
            routerAmcFeasibility[i].billingAddress?.addressType || "",
          billingBillTo:
            routerAmcFeasibility[i].billingAddress?.billToId || "",
          billingBillTo1:
            routerAmcFeasibility[i].billingAddress?.billAddress425?.siteUseId || "",


          shipAaddress1: routerAmcFeasibility[i].shippingAddress?.address1,
          shipAaddress2: routerAmcFeasibility[i].shippingAddress?.address2,
          shipAaddress3: routerAmcFeasibility[i].shippingAddress?.address3,
          shipAcity: routerAmcFeasibility[i].shippingAddress?.city,
          shipAstate: routerAmcFeasibility[i].shippingAddress?.state,
          shipApincode: routerAmcFeasibility[i].shippingAddress?.pincode,
          shipAgstNo: routerAmcFeasibility[i].shippingAddress?.gst,
          shipAshipTo: routerAmcFeasibility[i].shippingAddress?.shipToId,
          shipAshipTo1: routerAmcFeasibility[i].shippingAddress?.shipAddress425?.siteUseId,
          shipAsiteCode: routerAmcFeasibility[i].shippingAddress?.siteCode,
          shipAsiteCode1: routerAmcFeasibility[i].shippingAddress?.shipAddress425?.siteCode,

          totalOtc: routerAmcFeasibility[i].totalOtc || "",
          totalArc: routerAmcFeasibility[i].totalArc || "",
          totalPrice: routerAmcFeasibility[i].totalPrice || "",
          quoteType: routerAmcFeasibility[i].quoteType || "",

          /* managedNocpoRefNo:routerAmcFeasibility[i]?.poDeatils?.managedNoc?.poReferenceNo || "",
          managedNocpoDate:routerAmcFeasibility[i]?.poDeatils?.managedNoc?.poDate || "", */
          poRefNo: routerAmcFeasibility[i]?.poDeatils?.poReferenceNo || "",
          poDate: routerAmcFeasibility[i]?.poDeatils?.poDate || "",
          irDate: routerAmcFeasibility[i]?.irDate || "",

          createdDate: routerAmcFeasibility[i]?.createdDate || "",
          order_sharedDate: routerAmcFeasibility[i]?.order_sharedDate || "",
          order_signedDate: routerAmcFeasibility[i]?.order_signedDate || "",
          order_completedDate: routerAmcFeasibility[i]?.order_completedDate || "",
          order_implementedDate: routerAmcFeasibility[i]?.order_implementedDate || "",
          ...pairDetails[0],
        });
      }

      worksheet8.spliceRows(1, 0, [`Onesify Portal Date: ${previousDate}`]);
      const newHeadingRowRouterAmc1 = worksheet8.getRow(1);
      newHeadingRowRouterAmc1.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet8.mergeCells("A1:I1");

      worksheet8.spliceRows(2, 0, ["NSE-Router-AMC"]);
      const newHeadingRowRouterAmc2 = worksheet8.getRow(2);
      newHeadingRowRouterAmc2.eachCell((cell) => {
        cell.alignment = { horizontal: "center" };
        cell.font = { bold: true };
      });
      worksheet8.mergeCells("A2:I2");

      const newHeadingRowRouterAmc3 = worksheet8.getRow(3)
      newHeadingRowRouterAmc3.eachCell((cell) => {
        cell.font = { bold: true };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "f2f2f2" },
        };
        cell.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };
      });

      worksheet8.views = [{ state: "frozen", ySplit: 3 }];

      worksheet8.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 2) {
          row.eachCell((cell) => {
            cell.alignment = { horizontal: "left" };
          });
        }
      });

      const buffer = await workbook.xlsx.writeBuffer();

      var email_tranport = nodemailer.createTransport({
        host: process.env.SMTP_Mail_Host,
        port: process.env.SMTP_Mail_port,
        auth: {
          user: process.env.SMTP_TO_EMAIL,
          pass: process.env.SMTP_TO_PASSWORD,
        },
        secureConnection: false,
        tls: { ciphers: "SSLv3" },
      });

      const mailTO = await networkDB
        .collection("mailcredentials")
        .find({ product: "nse", isActive: true })
        .toArray();
      console.log(mailTO[0].mailId);

      var email_body = {
        from: process.env.SMTP_TO_EMAIL,
        to: mailTO[0].mailId,
        subject: `One Sify (OSP) NSE Report for ${previousDate}`,
        html: `<div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747;font-family:'Myriad Pro', sans-serif" width="100%">
          <p><span style="font-size: 16px; color: #0E3346;">Dear One Sify Admin</span></p>
          <p>Please see the attached file for the daily NSE report from one sify portal.</p>
          <br/>
          </div>`,
        attachments: [
          {
            filename: `NSE-${previousDate}.xlsx`,
            content: buffer,
          },
        ],
      };
      email_tranport.sendMail(email_body, function (error, info) {
        if (error) {
          logger.info(error);
          return error;
        } else {
          logger.info("Email sent: " + info.response);
          return info.response;
        }
      });
    }
  } catch (error) {
    console.log(error)
  }/* finally {
    try {
      //await delay(5000)
      if (networkDB) await closeDBAll(networkDB);
      if (db) await closeDBAll(db);
      await closeDB();
    } catch (closeError) {
      console.error('Error during cleanup:', closeError);
    }
  } */
};
//NOW_OLD
// exports.dailyuserReport = async () => {
//   let dateTime = new Date()
//   dateTime.setDate(dateTime.getDate() - 1);
//   let previousDate = dateTime.toISOString().slice(0, 10);
//   console.log(previousDate)
//   let fromDate = previousDate + ' 00:00:00'
//   let toDate = previousDate + ' 23:59:59'

//   const quotesCollection = db.collection("quotes");
//   const projection = {
//     _id: 0,
//     reqId: 1,
//     customerName: 1,
//     linkId:1,
//     ebsAccountNo: 1,
//     newConnectionA: 1,
//     newConnectionB: 1,
//     contactPersonDetails: 1,
//     pageTracker: 1,
//     pointALinkId: 1,
//     pointBLinkId: 1,
//     orderRefNo: 1,
//     bookingNo:1,
//     isActive:1,
//     status:1,
//     createdDate:1,newConnectionB:1,bandwidthDetails:1,billingAddressA:1,billingAddressB:1,poDetails:1,technicalDetails:1
//   };

//   const sort = { reqId: -1 };

//   const dateRangeFilter = {};
//   if (fromDate && toDate) {
//     dateRangeFilter.createdDate = {
//       $gte: new Date(fromDate),
//       $lte: new Date(toDate),
//     };
//   }

//   const query = {
//     isActive: true,
//     ...dateRangeFilter,
//   };

//   const allFeasibility = await quotesCollection.find(query).project(projection).sort(sort).toArray();
//   const newQuotesCollection = db.collection("newquotes");

//   const allNewFeasibility = await newQuotesCollection.find(query).project({}).sort(sort).toArray();
// console.log(allNewFeasibility)

// let data = []
// for await (const allFeasibilitys of allFeasibility) {
//   const data1 = {
//     "S.no":data.length+1,
//     "Broker Code": allFeasibilitys?.ebsAccountNo,
//     "Broker Name": allFeasibilitys?.customerName,
//     "Request ID": allFeasibilitys?.reqId,
//     "Request Date": allFeasibilitys?.createdDate,
//     "Order Status": allFeasibilitys?.status,
//     "Managed NOC LinkId": allFeasibilitys?.linkId,
//     pointALinkId: allFeasibilitys?.pointALinkId,
//     pointBLinkId: allFeasibilitys?.pointBLinkId,
//     "Booking No": allFeasibilitys?.bookingNo,
//     "Order No": allFeasibilitys?.orderRefNo,
//     "Service provider": allFeasibilitys?.bandwidthDetails?.serviceProvider,
//     "Bandwidth": allFeasibilitys?.bandwidthDetails?.linkSpeed,
//     "ARC": allFeasibilitys?.poDetails?.arc,
//     "OTC": allFeasibilitys?.poDetails?.otc,
//     "PO Reference No": allFeasibilitys?.poDetails?.poRefNo,
//     "PO Reference Date": allFeasibilitys?.poDetails?.poDate,

//     "TM Code": allFeasibilitys?.technicalDetails?.tmCode,
//     "Circuit Id": allFeasibilitys?.technicalDetails?.telcoId,
//     "Tap IP": allFeasibilitys?.technicalDetails?.tapIp ? allFeasibilitys?.technicalDetails?.tapIp : allFeasibilitys?.technicalDetails?.tapId,
//     "Scenario": allFeasibilitys?.technicalDetails?.scenario,

//     "Link Type": allFeasibilitys?.bandwidthDetails?.linkType,
//     "Contact Person Details": allFeasibilitys?.contactPersonDetails,
//     "Connection Type": allFeasibilitys?.bandwidthDetails?.connectionType,
//     "Last Mile": allFeasibilitys?.bandwidthDetails?.linkMileSpeed,

//     billAaddress1: allFeasibilitys?.billingAddressA?.address1,
//     billAaddress2: allFeasibilitys?.billingAddressA?.address2,
//     billAaddress3: allFeasibilitys?.billingAddressA?.address3,
//     billAcity: allFeasibilitys?.billingAddressA?.city,
//     billAstate: allFeasibilitys?.billingAddressA?.state,
//     billApincode: allFeasibilitys?.billingAddressA?.pincode ? allFeasibilitys?.billingAddressA?.pincode : allFeasibilitys?.billingAddressA?.pinCode,
//     billAgstNo: allFeasibilitys?.billingAddressA?.gstNo,
//     billAsiteCode: allFeasibilitys?.billingAddressA?.siteCode,
//     billAbillTo: allFeasibilitys?.billingAddressA?.billTo,

//     shipAaddress1: allFeasibilitys?.newConnectionA?.address1,
//     shipAaddress2: allFeasibilitys?.newConnectionA?.address2,
//     shipAaddress3: allFeasibilitys?.newConnectionA?.address3,
//     shipAcity: allFeasibilitys?.newConnectionA?.city,
//     shipAstate: allFeasibilitys?.newConnectionA?.state,
//     shipApincode: allFeasibilitys?.newConnectionA?.pincode ? allFeasibilitys?.newConnectionA?.pincode : allFeasibilitys?.newConnectionA?.pinCode,
//     shipAgstNo: allFeasibilitys?.newConnectionA?.gstNo,
//     shipAsiteCode: allFeasibilitys?.newConnectionA?.siteCode,
//     shipAshipTo: allFeasibilitys?.newConnectionA?.shipTo,

//     billBaddress1: allFeasibilitys?.billingAddressB?.address1,
//     billBaddress2: allFeasibilitys?.billingAddressB?.address2,
//     billBaddress3: allFeasibilitys?.billingAddressB?.address3,
//     billBcity: allFeasibilitys?.billingAddressB?.city,
//     billBstate: allFeasibilitys?.billingAddressB?.state,
//     billBpincode: allFeasibilitys?.billingAddressB?.pincode ? allFeasibilitys?.billingAddressB?.pincode : allFeasibilitys?.billingAddressB?.pinCode,
//     billBgstNo: allFeasibilitys?.billingAddressB?.gstNo,
//     billBsiteCode: allFeasibilitys?.billingAddressB?.siteCode,
//     billBbillTo: allFeasibilitys?.billingAddressB?.billTo,

//     shipBaddress1: allFeasibilitys?.newConnectionB?.address1,
//     shipBaddress2: allFeasibilitys?.newConnectionB?.address2,
//     shipBaddress3: allFeasibilitys?.newConnectionB?.address3,
//     shipBcity: allFeasibilitys?.newConnectionB?.city,
//     shipBstate: allFeasibilitys?.newConnectionB?.state,
//     shipBpincode: allFeasibilitys?.newConnectionB?.pincode ? allFeasibilitys?.newConnectionB?.pincode : allFeasibilitys?.newConnectionB?.pinCode,
//     shipBgstNo: allFeasibilitys?.newConnectionB?.gstNo,
//     shipBsiteCode: allFeasibilitys?.newConnectionB?.siteCode,
//     shipBshipTo: allFeasibilitys?.newConnectionB?.shipTo,

//   }
//   data.push(data1)
// }

//   if (allFeasibility.length === 0 && allNewFeasibility.length===0) {
//     console.log("No Data");
//   }else{

//     const workbook = new ExcelJS.Workbook();
//     const worksheet = workbook.addWorksheet("NSE-Migrate");

//     if (data.length > 0 && data[0]) {
//       const firstObject = data[0];

//       const worksheetColumns = Object.keys(firstObject).map(key => ({
//         header: key.charAt(0).toUpperCase() + key.slice(1),
//         key: key,
//         width: 30
//       }));

//       worksheet.columns = worksheetColumns;

//       data.forEach(item => {
//         worksheet.addRow(item).commit();
//       });

//       const currentDate = moment().format("DD-MMM-YYYY");

//       worksheet.spliceRows(1, 0, [`Onesify Portal                                   Date: ${currentDate}`]);
//       const headingRow1 = worksheet.getRow(1);
//       headingRow1.eachCell((cell) => {
//         cell.alignment = { horizontal: "center" };
//         cell.font = { bold: true };
//       });
//       worksheet.mergeCells("A1:I1");

//       worksheet.spliceRows(2, 0, ["NSE-Migrate"]);
//       const headingRow2 = worksheet.getRow(2);
//       headingRow2.eachCell((cell) => {
//         cell.alignment = { horizontal: "center" };
//         cell.font = { bold: true };
//       });
//       worksheet.mergeCells("A2:I2");

//       const headingRow3 = worksheet.getRow(3);
//       headingRow3.eachCell((cell) => {
//         cell.font = { bold: true };
//         cell.fill = {
//           type: "pattern",
//           pattern: "solid",
//           fgColor: { argb: "f2f2f2" },
//         };
//         cell.border = {
//           top: { style: "thin" },
//           left: { style: "thin" },
//           bottom: { style: "thin" },
//           right: { style: "thin" },
//         };
//       });

//       worksheet.views = [
//         { state: 'frozen', ySplit: 3 }
//       ];

//       worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
//         if (rowNumber > 2) {
//           row.eachCell((cell) => {
//             cell.alignment = { horizontal: "left" };
//           });
//         }
//       });
//     } else {
//       console.log("No data available to populate the worksheet.");
//     }

//     // sheet 2

//     const worksheet2 = workbook.addWorksheet("NSE-New");
//     let tempData=[]

//     worksheet2.columns = [
//       { header: 'S.No', key: 'SNo', width: 10 },
//       { header: 'Request ID', key: 'reqId', width: 10 },
//       { header: 'Customer Code', key: 'ebsAccountNo', width: 20 },
//       { header: 'Customer Name', key: 'customerName', width: 40 },
//       { header: 'Number of Links', key: 'noOfLinks', width: 20 },
//       { header: 'Status', key: 'status', width: 20 },
//       { header: 'LeasedLine Booking No', key: 'leasedLineBookingNo', width: 25 },
//       { header: 'Managed NOC Booking No', key: 'managedBookingNo', width: 25 },
//       { header: 'Router Booking No', key: 'routerBookingNo', width: 20 },

//       { header: 'Link 1 Point A', key: 'linkIdA_1', width: 18 },
//       { header: 'Link 1 Point B', key: 'linkIdB_1', width: 18 },
//       { header: 'Link 2 Point A', key: 'linkIdA_2', width: 18 },
//       { header: 'Link 2 Point B', key: 'linkIdB_2', width: 18 },

//       { header: 'Link 1 MNOC Link ID', key: 'linkIdMNOC_1', width: 18 },
//       { header: 'Link 2 MNOC Link ID', key: 'linkIdMNOC_2', width: 18 },
//       { header: 'Link 1 Router Link ID', key: 'linkIdRouter_1', width: 18 },
//       { header: 'Link 2 Router Link ID', key: 'linkIdRouter_2', width: 18 },

//       { header: 'Link 1 Service Provider', key: 'Link1serviceProvider', width: 23 },
//       { header: 'Link 2 Service Provider', key: 'Link2serviceProvider', width: 23 },
//       { header: 'Link 1 Bandwidth Connection Type', key: 'Link1connectionType', width: 23 },
//       { header: 'Link 2 Bandwidth Connection Type', key: 'Link2connectionType', width: 23 },
//       { header: 'Link 1 Bandwidth Link Type', key: 'Link1linkType', width: 23 },
//       { header: 'Link 2 Bandwidth Link Type', key: 'Link2linkType', width: 23 },
//       { header: 'Link 1 Link Mile Type', key: 'Link1linkMileType', width: 23 },
//       { header: 'Link 2 Link Mile Type', key: 'Link2linkMileType', width: 23 },
//       { header: 'Link 1 Bandwidth', key: 'Link1linkSpeed', width: 20 },
//       { header: 'Link 2 Bandwidth', key: 'Link2linkSpeed', width: 20 },

//       { header: 'Link 1 Distance', key: 'distanceA', width: 25 },
//       { header: 'Link 2 Distance', key: 'distanceB', width: 25 },

//       { header: 'Link 1 MNOC OTC', key: 'link1MNOCotc', width: 20 },
//       { header: 'Link 1 MNOC ARC', key: 'link1MNOCarc', width: 20 },
//       { header: 'Link 2 MNOC OTC', key: 'link2MNOCotc', width: 20 },
//       { header: 'Link 2 MNOC ARC', key: 'link2MNOCarc', width: 20 },
//       { header: 'Link 1 Router OTC', key: 'link1Routerotc', width: 20 },
//       { header: 'Link 1 Router ARC', key: 'link1Routerarc', width: 20 },
//       { header: 'Link 2 Router OTC', key: 'link2Routerotc', width: 20 },
//       { header: 'Link 2 Router ARC', key: 'link2Routerarc', width: 20 },
//       { header: 'Link 1 Router Installation OTC', key: 'link1Installotc', width: 30 },
//       { header: 'Link 1 Router Installation ARC', key: 'link1Installarc', width: 30 },
//       { header: 'Link 2 Router Installation OTC', key: 'link2Installotc', width: 30 },
//       { header: 'Link 2 Router Installation ARC', key: 'link2Installarc', width: 30 },

//       { header: 'Link 1 Point A OTC', key: 'otcPointALink1', width: 20 },
//       { header: 'Link 1 Point B OTC', key: 'otcPointBLink1', width: 20 },
//       { header: 'Link 1 Point A ARC', key: 'arcPointALink1', width: 20 },
//       { header: 'Link 1 Point B ARC', key: 'arcPointBLink1', width: 20 },

//       { header: 'Link 2 Point A OTC', key: 'otcPointALink2', width: 20 },
//       { header: 'Link 2 Point B OTC', key: 'otcPointBLink2', width: 20 },
//       { header: 'Link 2 Point A ARC', key: 'arcPointALink2', width: 20 },
//       { header: 'Link 2 Point B ARC', key: 'arcPointBLink2', width: 20 },

//       // { header: 'Total OTC', key: 'totalOtc', width: 15 },
//       // { header: 'Total ARC', key: 'totalArc', width: 15 },

//       { header: 'shipAaddress1', key: 'shippingAddress1', width: 30 },
//       { header: 'shipAaddress2', key: 'shippingAddress2', width: 30 },
//       { header: 'shipAaddress3', key: 'shippingAddress3', width: 30 },
//       { header: 'shipAcity', key: 'city', width: 20 },
//       { header: 'shipAstate', key: 'state', width: 20 },
//       { header: 'shipApincode', key: 'pinCode', width: 15 },
//       { header: 'shipAgstNo', key: 'gst', width: 20 },
//       { header: 'shipAshipTo', key: 'shipTo', width: 15 },
//       // { header: 'Ship To 1', key: 'shipTo1', width: 15 },
//       { header: 'shipAsiteCode', key: 'siteCode', width: 20 },
//       { header: 'billaddress1', key: 'billingAddress1', width: 30 },
//       { header: 'billaddress2', key: 'billingAddress2', width: 30 },
//       { header: 'billaddress3', key: 'billingAddress3', width: 30 },
//       { header: 'billcity', key: 'billingCity', width: 20 },
//       { header: 'billstate', key: 'billingState', width: 20 },
//       { header: 'billpincode', key: 'billingPinCode', width: 15 },
//       { header: 'billgstNo', key: 'billingGst', width: 20 },
//       { header: 'billsiteCode', key: 'billingSiteCode', width: 20 },
//       { header: 'billto', key: 'billingBillTo', width: 15 },
//       { header: 'billingAddressType', key: 'billingAddressType', width: 20 },
//       { header: 'billingBillTo1', key: 'billingBillTo1', width: 15 },

//       { header: 'shipBdataCenter', key: 'dataCenterNameA', width: 50 },
//       { header: 'shipBaddress1', key: 'dataCenterAddress1A', width: 30 },
//       { header: 'shipBaddress2', key: 'dataCenterAddress2A', width: 30 },
//       { header: 'shipBaddress3', key: 'dataCenterAddress3A', width: 30 },
//       { header: 'shipBcity', key: 'dataCenterCityA', width: 20 },
//       { header: 'shipBState', key: 'dataCenterStateA', width: 20 },
//       { header: 'shipBPincode', key: 'dataCenterPinCodeA', width: 15 },

//       { header: 'shipCdataCenter', key: 'dataCenterNameB', width: 50 },
//       { header: 'shipCaddress1', key: 'dataCenterAddress1B', width: 30 },
//       { header: 'shipCaddress2', key: 'dataCenterAddress2B', width: 30 },
//       { header: 'shipCaddress3', key: 'dataCenterAddress3B', width: 30 },
//       { header: 'shipCcity', key: 'dataCenterCityB', width: 20 },
//       { header: 'shipCState', key: 'dataCenterStateB', width: 20 },
//       { header: 'shipBPincode', key: 'dataCenterPinCodeB', width: 15 },

//       { header: 'Link 1 TM Code', key: 'Link1tmCode', width: 22 },
//       { header: 'Link 2 TM Code', key: 'Link2tmCode', width: 22 },
//       { header: 'Link 1 Scenario', key: 'Link1scenario', width: 22 },
//       { header: 'Link 2 Scenario', key: 'Link2scenario', width: 22 },
//       { header: 'Link 1 SAC ID', key: 'Link1sacId', width: 22 },
//       { header: 'Link 2 SAC ID', key: 'Link2sacId', width: 22 },
//       { header: 'Link 1 TAP ID', key: 'Link1tapId', width: 22 },
//       { header: 'Link 2 TAP ID', key: 'Link2tapId', width: 22 },

//       { header: 'PO Ref No', key: 'poRefNo', width: 20 },
//       { header: 'PO Date', key: 'poDate', width: 15 },
//       { header: 'Date', key: 'createdDate', width: 10 },

//       { header: 'Link 1 CAPEX Charge', key: 'Link1capexCharge', width: 20 },
//       { header: 'Link 2 CAPEX Charge', key: 'Link2capexCharge', width: 20 },
//       { header: 'Link 1 OPEX Charge', key: 'Link1opexCharge', width: 20 },
//       { header: 'Link 2 OPEX Charge', key: 'Link2opexCharge', width: 20 },
//       { header: 'Link 1 Feasibility ID', key: 'Link1feasibilityId', width: 20 },
//       { header: 'Link 2 Feasibility ID', key: 'Link2feasibilityId', width: 20 },

//       { header: 'Contact First Name', key: 'contactFirstName', width: 20 },
//       { header: 'Contact Last Name', key: 'contactLastName', width: 20 },
//       { header: 'Contact Mobile', key: 'contactMobile', width: 15 },
//       { header: 'Contact Email', key: 'contactEmail', width: 30 },
//     ];

//     for (let i = 0; i < allNewFeasibility.length; i++) {

//       allNewFeasibility[i]?.pointDetails?.forEach(pointDetail => {
//         pointDetail?.pointA?.forEach(pointA => {
//           tempData.push({
//             shippingAddress1: pointA?.shipping?.address1 || '',
//             shippingAddress2: pointA?.shipping?.address2 || '',
//             shippingAddress3: pointA?.shipping?.address3 || '',
//             city: pointA?.shipping?.city || '',
//             state: pointA?.shipping?.state || '',
//             pinCode: pointA?.shipping?.pinCode || '',
//             gst: pointA?.shipping?.gst || '',
//             shipTo: pointA?.shipping?.shipTo || '',
//             shipTo1: pointA?.shipping?.shipTo1 || '',
//             siteCode: pointA?.shipping?.siteCode || '',
//             contactFirstName: pointA?.contactPerson?.firstName || '',
//             contactLastName: pointA?.contactPerson?.lastName || '',
//             contactMobile: pointA?.contactPerson?.mobile || '',
//             contactEmail: pointA?.contactPerson?.email || '',
//             billingAddress1: pointA?.billing?.address1 || '',
//             billingAddress2: pointA?.billing?.address2 || '',
//             billingAddress3: pointA?.billing?.address3 || '',
//             billingCity: pointA?.billing?.city || '',
//             billingState: pointA?.billing?.state || '',
//             billingPinCode: pointA?.billing?.pinCode || '',
//             billingGst: pointA?.billing?.gst || '',
//             billingSiteCode: pointA?.billing?.siteCode || '',
//             billingBillTo: pointA?.billing?.billTo || '',
//             billingAddressType: pointA?.billing?.addressType || '',
//             billingBillTo1: pointA?.billing?.billTo1 || ''
//           });
//         });

//         const initialEntry = {
//           dataCenterNameA: '',
//           dataCenterAddress1A: '',
//           dataCenterAddress2A: '',
//           dataCenterAddress3A: '',
//           dataCenterCityA: '',
//           dataCenterStateA: '',
//           dataCenterPinCodeA: '',
//           distanceA: '',
//           dataCenterNameB: '',
//           dataCenterAddress1B: '',
//           dataCenterAddress2B: '',
//           dataCenterAddress3B: '',
//           dataCenterCityB: '',
//           dataCenterStateB: '',
//           dataCenterPinCodeB: '',
//           distanceB: ''
//         };

//         pointDetail?.pointB?.forEach(pointB => {
//           const linkSuffix = pointB.link === 1 ? 'A' : 'B';
//           initialEntry[`dataCenterName${linkSuffix}`] = pointB?.dataCenterName || '';
//           initialEntry[`dataCenterAddress1${linkSuffix}`] = pointB?.address1 || '';
//           initialEntry[`dataCenterAddress2${linkSuffix}`] = pointB?.address2 || '';
//           initialEntry[`dataCenterAddress3${linkSuffix}`] = pointB?.address3 || '';
//           initialEntry[`dataCenterCity${linkSuffix}`] = pointB?.city || '';
//           initialEntry[`dataCenterState${linkSuffix}`] = pointB?.state || '';
//           initialEntry[`dataCenterPinCode${linkSuffix}`] = pointB?.pinCode || '';
//           initialEntry[`distance${linkSuffix}`] = pointB?.distance || '';
//         });
//         tempData.push({ ...initialEntry });
//       });
//       // allNewFeasibility[i]?.bandwidthDetails?.forEach(bandwidth => {
//       //   tempData.push({
//       //     connectionType: bandwidth?.connectionType || '',
//       //     linkType: bandwidth?.linkType || '',
//       //     serviceProvider: bandwidth?.serviceProvider || '',
//       //     linkSpeed: bandwidth?.linkSpeed || '',
//       //     linkMileType: bandwidth?.linkMileType || '',
//       //     tmCode: bandwidth?.tmCode || '',
//       //     scenario: bandwidth?.scenario || '',
//       //     sacId: bandwidth?.sacId || '',
//       //     tapId: bandwidth?.tapId || '',
//       //     capexCharge: bandwidth?.capexCharge || '',
//       //     opexCharge: bandwidth?.opexCharge || '',
//       //     feasibilityId: bandwidth?.feasibilityId || ''
//       //   });
//       // });
//  // Initialize the template with empty values for both Link1 and Link2
// let linkData = {
//   Link1connectionType: '',
//   Link1linkType: '',
//   Link1serviceProvider: '',
//   Link1linkSpeed: '',
//   Link1linkMileType: '',
//   Link1tmCode: '',
//   Link1scenario: '',
//   Link1sacId: '',
//   Link1tapId: '',
//   Link1capexCharge: '',
//   Link1opexCharge: '',
//   Link1feasibilityId: '',
//   Link2connectionType: '',
//   Link2linkType: '',
//   Link2serviceProvider: '',
//   Link2linkSpeed: '',
//   Link2linkMileType: '',
//   Link2tmCode: '',
//   Link2scenario: '',
//   Link2sacId: '',
//   Link2tapId: '',
//   Link2capexCharge: '',
//   Link2opexCharge: '',
//   Link2feasibilityId: ''
// };

// // Iterate through bandwidthDetails and populate the template
// allNewFeasibility[i]?.bandwidthDetails?.forEach(bandwidth => {
//   const linkNum = bandwidth.link;
//   if (linkNum === 1 || linkNum === 2) {
//       linkData[`Link${linkNum}connectionType`] = bandwidth?.connectionType || '';
//       linkData[`Link${linkNum}linkType`] = bandwidth?.linkType || '';
//       linkData[`Link${linkNum}serviceProvider`] = bandwidth?.serviceProvider || '';
//       linkData[`Link${linkNum}linkSpeed`] = bandwidth?.linkSpeed || '';
//       linkData[`Link${linkNum}linkMileType`] = bandwidth?.linkMileType || '';
//       linkData[`Link${linkNum}tmCode`] = bandwidth?.tmCode || '';
//       linkData[`Link${linkNum}scenario`] = bandwidth?.scenario || '';
//       linkData[`Link${linkNum}sacId`] = bandwidth?.sacId || '';
//       linkData[`Link${linkNum}tapId`] = bandwidth?.tapId || '';
//       linkData[`Link${linkNum}capexCharge`] = bandwidth?.capexCharge || '';
//       linkData[`Link${linkNum}opexCharge`] = bandwidth?.opexCharge || '';
//       linkData[`Link${linkNum}feasibilityId`] = bandwidth?.feasibilityId || '';
//   }
// });

// // Push the template to tempData
// tempData.push(linkData);
// console.log(linkData);

// let vasAmount={
//   link1MNOCotc:0,
//   link1MNOCarc:0,
//   link2MNOCotc:0,
//   link2MNOCarc:0,
//   link1Routerotc:0,
//   link1Routerarc:0,
//   link2Routerotc:0,
//   link2Routerarc:0,
//   link1Installotc:0,
//   link1Installarc:0,
//   link2Installotc:0,
//   link2Installarc:0
// }

//     allNewFeasibility[i]?.vas_link.forEach((link, index) => {
//         const linkNum = index + 1;

//         const firstVas = link.getVas[0] || {};
//         vasAmount[`link${linkNum}MNOCarc`]=firstVas.arc || 0
//         vasAmount[`link${linkNum}MNOCotc`]=firstVas.otc || 0

//         if (link.getVas[1]) {
//             const secondVas = link.getVas[1];
//                 vasAmount[`link${linkNum}Routerarc`]=secondVas.arc || 0
//                 vasAmount[`link${linkNum}Routerotc`]=secondVas.otc || 0
//         }
//         if (link.getVas[2]) {
//             const third = link.getVas[2];
//             vasAmount[`link${linkNum}Installarc`]=third.arc || 0
//             vasAmount[`link${linkNum}Installotc`]=third.otc || 0
//         }
//     });
//     tempData.push(vasAmount)

//       const combinedObject = tempData.reduce((acc, curr) => {
//         return { ...acc, ...curr };
//       }, {});

//       worksheet2.addRow({
//         SNo: i + 1,
//         ...combinedObject,
//         customerName: allNewFeasibility[i]?.customerName || '',
//         reqId: allNewFeasibility[i]?.reqId || '',
//         ebsAccountNo: allNewFeasibility[i]?.ebsAccountNo || '',
//         noOfLinks: allNewFeasibility[i]?.noOfLinks || '',
//         pageTracker: allNewFeasibility[i]?.pageTracker || '',
//         leasedLineBookingNo: allNewFeasibility[i]?.leasedLineBookingNo || '',
//         routerBookingNo: allNewFeasibility[i]?.routerBookingNo || '',
//         managedBookingNo: allNewFeasibility[i]?.managedBookingNo || '',
//         quoteType: allNewFeasibility[i]?.quoteType || '',
//         status: allNewFeasibility[i]?.status || '',
//         createdDate: allNewFeasibility[i]?.createdDate || '',
//         totalOtc: allNewFeasibility[i]?.bandwidthPriceValue?.totalOtc || '',
//         totalArc: allNewFeasibility[i]?.bandwidthPriceValue?.totalArc || '',
//         otcPointALink1: allNewFeasibility[i]?.bandwidthPriceValue?.otcPointALink1 || '',
//         otcPointBLink1: allNewFeasibility[i]?.bandwidthPriceValue?.otcPointBLink1 || '',
//         arcPointALink1: allNewFeasibility[i]?.bandwidthPriceValue?.arcPointALink1 || '',
//         arcPointBLink1: allNewFeasibility[i]?.bandwidthPriceValue?.arcPointBLink1 || '',

//         otcPointALink2: allNewFeasibility[i]?.bandwidthPriceValue?.otcPointALink2 || '',
//         otcPointBLink2: allNewFeasibility[i]?.bandwidthPriceValue?.otcPointBLink2 || '',
//         arcPointALink2: allNewFeasibility[i]?.bandwidthPriceValue?.arcPointALink2 || '',
//         arcPointBLink2: allNewFeasibility[i]?.bandwidthPriceValue?.arcPointBLink2 || '',

//         routerCount: allNewFeasibility[i]?.routerCount || '',
//         routerPosition: allNewFeasibility[i]?.routerPosition || '',
//         vasCount: allNewFeasibility[i]?.vasCount || '',
//         vasCount_1: allNewFeasibility[i]?.vasCount_1 || '',
//         isShippingGst: allNewFeasibility[i]?.isShippingGst || '',
//         isShippingGstB: allNewFeasibility[i]?.isShippingGstB || '',
//         isShippingGstB1: allNewFeasibility[i]?.isShippingGstB1 || '',
//         poRefNo: allNewFeasibility[i]?.poDetails?.poRefNo || '',
//         poDate: allNewFeasibility[i]?.poDetails?.poDate || '',
//         poIsoDate: allNewFeasibility[i]?.poDetails?.poIsoDate || '',
//         leasedLineBookingNo: allNewFeasibility[i]?.leasedLineBookingNo || '', // Duplicate key, you can remove this
//         routerBookingNo: allNewFeasibility[i]?.routerBookingNo || '', // Duplicate key, you can remove this
//         managedBookingNo: allNewFeasibility[i]?.managedBookingNo || '' ,// Duplicate key, you can remove this

//         linkIdA_1: allNewFeasibility[i]?.linkIdA_1 || '', // Duplicate key, you can remove this
//         linkIdB_1: allNewFeasibility[i]?.linkIdB_1 || '', // Duplicate key, you can remove this
//         linkIdA_2: allNewFeasibility[i]?.linkIdA_2 || '' ,
//         linkIdB_2: allNewFeasibility[i]?.linkIdB_2 || '' ,

//         linkIdMNOC_1: allNewFeasibility[i]?.linkIdMNOC_1 || '',
//         linkIdMNOC_2: allNewFeasibility[i]?.linkIdMNOC_2 || '',
//         linkIdRouter_1: allNewFeasibility[i]?.linkIdRouter_1 || '' ,
//         linkIdRouter_2: allNewFeasibility[i]?.linkIdRouter_2 || ''
//       });
//     }

//     worksheet2.spliceRows(1, 0, [`Onesify Portal                                   Date: ${currentDate}`]);
//     const newHeadingRow1 = worksheet2.getRow(1);
//     newHeadingRow1.eachCell((cell) => {
//       cell.alignment = { horizontal: "center" };
//       cell.font = { bold: true };
//     });
//     worksheet2.mergeCells("A1:I1");

//     worksheet2.spliceRows(2, 0, ["NSE-New"]);
//     const newHeadingRow2 = worksheet2.getRow(2);
//     newHeadingRow2.eachCell((cell) => {
//       cell.alignment = { horizontal: "center" };
//       cell.font = { bold: true };
//     });
//     worksheet2.mergeCells("A2:I2");

//     const newHeadingRow3 = worksheet2.getRow(3);
//     newHeadingRow3.eachCell((cell) => {
//       cell.font = { bold: true };
//       cell.fill = {
//         type: "pattern",
//         pattern: "solid",
//         fgColor: { argb: "f2f2f2" },
//       };
//       cell.border = {
//         top: { style: "thin" },
//         left: { style: "thin" },
//         bottom: { style: "thin" },
//         right: { style: "thin" },
//       };
//     });

//     worksheet2.views = [
//       { state: 'frozen', ySplit: 3 }
//     ];

//     worksheet2.eachRow({ includeEmpty: false }, (row, rowNumber) => {
//       if (rowNumber > 2) {
//         row.eachCell((cell) => {
//           cell.alignment = { horizontal: "left" };
//         });
//       }
//     });

//     const buffer = await workbook.xlsx.writeBuffer();

//     var email_tranport = nodemailer.createTransport({
//       host: process.env.SMTP_Mail_Host,
//       port: process.env.SMTP_Mail_port,
//       auth: { user: process.env.SMTP_TO_EMAIL, pass: process.env.SMTP_TO_PASSWORD },
//       secureConnection: false,
//       tls: { ciphers: 'SSLv3' }
//   });

//   // const mailTO = await networkDB.collection("mailcredentials").find({product:"nse",isActive:true}).toArray();
//   // console.log(mailTO[0].mailId)

//     var email_body = {
//         from: process.env.SMTP_TO_EMAIL,
//         to: "vijaykumard2000@gmail.com",
//         subject: `One Sify (OSP) NSE Report for ${previousDate}`,
//         html: `<div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747;font-family:'Myriad Pro', sans-serif" width="100%">
//         <p><span style="font-size: 16px; color: #0E3346;">Dear One Sify Admin</span></p>
//         <p>Please see the attached file for the daily NSE report from one sify portal.</p>
//         <br/>
//         </div>`,
//         attachments: [
//             {
//                 filename: `NSE-${previousDate}.xlsx`,
//                 content: buffer,
//             }]
//     }
//     email_tranport.sendMail(email_body, function(error, info) {
//         if (error) {
//             logger.info(error);
//             return error
//             } else {
//             logger.info('Email sent: ' + info.response);
//             return info.response
//             }
//     })
//   }
// }

// exports.dailyuserReport = async () => {
//   let dateTime = new Date()
//   dateTime.setDate(dateTime.getDate() - 1);
//   let previousDate = dateTime.toISOString().slice(0, 10);
//   console.log(previousDate)
//   let fromDate = previousDate + ' 00:00:00'
//   let toDate = previousDate + ' 23:59:59'

//   const quotesCollection = db.collection("quotes");
//   const projection = {
//     _id: 0,
//     reqId: 1,
//     customerName: 1,
//     linkId:1,
//     ebsAccountNo: 1,
//     newConnectionA: 1,
//     newConnectionB: 1,
//     contactPersonDetails: 1,
//     pageTracker: 1,
//     pointALinkId: 1,
//     pointBLinkId: 1,
//     orderRefNo: 1,
//     bookingNo:1,
//     isActive:1,
//     status:1,
//     createdDate:1,newConnectionB:1,bandwidthDetails:1,billingAddressA:1,billingAddressB:1,poDetails:1,technicalDetails:1
//   };

//   const sort = { reqId: -1 };

//   const dateRangeFilter = {};
//   if (fromDate && toDate) {
//     dateRangeFilter.createdDate = {
//       $gte: new Date(fromDate),
//       $lte: new Date(toDate),
//     };
//   }

//   const query = {
//     isActive: true,
//     ...dateRangeFilter,
//   };

//   const allFeasibility = await quotesCollection.find(query).project(projection).sort(sort).toArray();
//   const newQuotesCollection = db.collection("newquotes");

//   const allNewFeasibility = await newQuotesCollection.find(query).project({}).sort(sort).toArray();
// console.log(allNewFeasibility)

// let data = []
// for await (const allFeasibilitys of allFeasibility) {
//   const data1 = {
//     "S.no":data.length+1,
//     "Broker Code": allFeasibilitys?.ebsAccountNo,
//     "Broker Name": allFeasibilitys?.customerName,
//     "Request ID": allFeasibilitys?.reqId,
//     "Request Date": allFeasibilitys?.createdDate,
//     "Order Status": allFeasibilitys?.status,
//     "Managed NOC LinkId": allFeasibilitys?.linkId,
//     pointALinkId: allFeasibilitys?.pointALinkId,
//     pointBLinkId: allFeasibilitys?.pointBLinkId,
//     "Booking No": allFeasibilitys?.bookingNo,
//     "Order No": allFeasibilitys?.orderRefNo,
//     "Service provider": allFeasibilitys?.bandwidthDetails?.serviceProvider,
//     "Bandwidth": allFeasibilitys?.bandwidthDetails?.linkSpeed,
//     "ARC": allFeasibilitys?.poDetails?.arc,
//     "OTC": allFeasibilitys?.poDetails?.otc,
//     "PO Reference No": allFeasibilitys?.poDetails?.poRefNo,
//     "PO Reference Date": allFeasibilitys?.poDetails?.poDate,

//     "TM Code": allFeasibilitys?.technicalDetails?.tmCode,
//     "Circuit Id": allFeasibilitys?.technicalDetails?.telcoId,
//     "Tap IP": allFeasibilitys?.technicalDetails?.tapIp ? allFeasibilitys?.technicalDetails?.tapIp : allFeasibilitys?.technicalDetails?.tapId,
//     "Scenario": allFeasibilitys?.technicalDetails?.scenario,

//     "Link Type": allFeasibilitys?.bandwidthDetails?.linkType,
//     "Contact Person Details": allFeasibilitys?.contactPersonDetails,
//     "Connection Type": allFeasibilitys?.bandwidthDetails?.connectionType,
//     "Last Mile": allFeasibilitys?.bandwidthDetails?.linkMileSpeed,

//     billAaddress1: allFeasibilitys?.billingAddressA?.address1,
//     billAaddress2: allFeasibilitys?.billingAddressA?.address2,
//     billAaddress3: allFeasibilitys?.billingAddressA?.address3,
//     billAcity: allFeasibilitys?.billingAddressA?.city,
//     billAstate: allFeasibilitys?.billingAddressA?.state,
//     billApincode: allFeasibilitys?.billingAddressA?.pincode ? allFeasibilitys?.billingAddressA?.pincode : allFeasibilitys?.billingAddressA?.pinCode,
//     billAgstNo: allFeasibilitys?.billingAddressA?.gstNo,
//     billAsiteCode: allFeasibilitys?.billingAddressA?.siteCode,
//     billAbillTo: allFeasibilitys?.billingAddressA?.billTo,

//     shipAaddress1: allFeasibilitys?.newConnectionA?.address1,
//     shipAaddress2: allFeasibilitys?.newConnectionA?.address2,
//     shipAaddress3: allFeasibilitys?.newConnectionA?.address3,
//     shipAcity: allFeasibilitys?.newConnectionA?.city,
//     shipAstate: allFeasibilitys?.newConnectionA?.state,
//     shipApincode: allFeasibilitys?.newConnectionA?.pincode ? allFeasibilitys?.newConnectionA?.pincode : allFeasibilitys?.newConnectionA?.pinCode,
//     shipAgstNo: allFeasibilitys?.newConnectionA?.gstNo,
//     shipAsiteCode: allFeasibilitys?.newConnectionA?.siteCode,
//     shipAshipTo: allFeasibilitys?.newConnectionA?.shipTo,

//     billBaddress1: allFeasibilitys?.billingAddressB?.address1,
//     billBaddress2: allFeasibilitys?.billingAddressB?.address2,
//     billBaddress3: allFeasibilitys?.billingAddressB?.address3,
//     billBcity: allFeasibilitys?.billingAddressB?.city,
//     billBstate: allFeasibilitys?.billingAddressB?.state,
//     billBpincode: allFeasibilitys?.billingAddressB?.pincode ? allFeasibilitys?.billingAddressB?.pincode : allFeasibilitys?.billingAddressB?.pinCode,
//     billBgstNo: allFeasibilitys?.billingAddressB?.gstNo,
//     billBsiteCode: allFeasibilitys?.billingAddressB?.siteCode,
//     billBbillTo: allFeasibilitys?.billingAddressB?.billTo,

//     shipBaddress1: allFeasibilitys?.newConnectionB?.address1,
//     shipBaddress2: allFeasibilitys?.newConnectionB?.address2,
//     shipBaddress3: allFeasibilitys?.newConnectionB?.address3,
//     shipBcity: allFeasibilitys?.newConnectionB?.city,
//     shipBstate: allFeasibilitys?.newConnectionB?.state,
//     shipBpincode: allFeasibilitys?.newConnectionB?.pincode ? allFeasibilitys?.newConnectionB?.pincode : allFeasibilitys?.newConnectionB?.pinCode,
//     shipBgstNo: allFeasibilitys?.newConnectionB?.gstNo,
//     shipBsiteCode: allFeasibilitys?.newConnectionB?.siteCode,
//     shipBshipTo: allFeasibilitys?.newConnectionB?.shipTo,

//   }
//   data.push(data1)
// }

//   if (allFeasibility.length === 0 && allNewFeasibility.length===0) {
//     console.log("No Data");
//   }else{

//     const workbook = new ExcelJS.Workbook();
//     const worksheet = workbook.addWorksheet("NSE-Migrate");

//     if (data.length > 0 && data[0]) {
//       const firstObject = data[0];

//       const worksheetColumns = Object.keys(firstObject).map(key => ({
//         header: key.charAt(0).toUpperCase() + key.slice(1),
//         key: key,
//         width: 30
//       }));

//       worksheet.columns = worksheetColumns;

//       data.forEach(item => {
//         worksheet.addRow(item).commit();
//       });

//       const currentDate = moment().format("DD-MMM-YYYY");

//       worksheet.spliceRows(1, 0, [`Onesify Portal                                   Date: ${currentDate}`]);
//       const headingRow1 = worksheet.getRow(1);
//       headingRow1.eachCell((cell) => {
//         cell.alignment = { horizontal: "center" };
//         cell.font = { bold: true };
//       });
//       worksheet.mergeCells("A1:I1");

//       worksheet.spliceRows(2, 0, ["NSE-Migrate"]);
//       const headingRow2 = worksheet.getRow(2);
//       headingRow2.eachCell((cell) => {
//         cell.alignment = { horizontal: "center" };
//         cell.font = { bold: true };
//       });
//       worksheet.mergeCells("A2:I2");

//       const headingRow3 = worksheet.getRow(3);
//       headingRow3.eachCell((cell) => {
//         cell.font = { bold: true };
//         cell.fill = {
//           type: "pattern",
//           pattern: "solid",
//           fgColor: { argb: "f2f2f2" },
//         };
//         cell.border = {
//           top: { style: "thin" },
//           left: { style: "thin" },
//           bottom: { style: "thin" },
//           right: { style: "thin" },
//         };
//       });

//       worksheet.views = [
//         { state: 'frozen', ySplit: 3 }
//       ];

//       worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
//         if (rowNumber > 2) {
//           row.eachCell((cell) => {
//             cell.alignment = { horizontal: "left" };
//           });
//         }
//       });
//     } else {
//       console.log("No data available to populate the worksheet.");
//     }

//     // sheet 2

//     const worksheet2 = workbook.addWorksheet("NSE-New");
//     let tempData=[]

//     worksheet2.columns = [
//       { header: 'S.No', key: 'SNo', width: 30 },
//       { header: 'Request ID', key: 'reqId', width: 30 },
//       { header: 'Customer Code', key: 'ebsAccountNo', width: 20 },
//       { header: 'Customer Name', key: 'customerName', width: 30 },
//       { header: 'Number of Links', key: 'noOfLinks', width: 20 },
//       { header: 'Status', key: 'status', width: 20 },
//       { header: 'LeasedLine Booking No', key: 'leasedLineBookingNo', width: 20 },
//       { header: 'Managed NOC Booking No', key: 'managedBookingNo', width: 20 },
//       { header: 'Router Booking No', key: 'routerBookingNo', width: 20 },

//       { header: 'Link 1 Point A', key: 'linkIdA_1', width: 20 },
//       { header: 'Link 1 Point B', key: 'linkIdB_1', width: 20 },
//       { header: 'Link 2 Point A', key: 'linkIdA_2', width: 20 },
//       { header: 'Link 2 Point B', key: 'linkIdB_2', width: 20 },

//       { header: 'Link 1 MNOC Link ID', key: 'linkIdMNOC_1', width: 20 },
//       { header: 'Link 2 MNOC Link ID', key: 'linkIdMNOC_2', width: 20 },
//       { header: 'Link 1 Router Link ID', key: 'linkIdRouter_1', width: 20 },
//       { header: 'Link 2 Router Link ID', key: 'linkIdRouter_2', width: 20 },

//       { header: 'Service Provider', key: 'serviceProvider', width: 20 },
//       { header: 'Bandwidth Connection Type', key: 'connectionType', width: 20 },
//       { header: 'Bandwidth Link Type', key: 'linkType', width: 20 },
//       { header: 'Link Mile Type', key: 'linkMileType', width: 20 },
//       { header: 'Bandwidth', key: 'linkSpeed', width: 15 },

//       { header: 'Link 1 Distance', key: 'distanceA', width: 10 },
//       { header: 'Link 2 Distance', key: 'distanceB', width: 10 },

//       { header: 'Total OTC', key: 'totalOtc', width: 15 },
//       { header: 'Total ARC', key: 'totalArc', width: 15 },
//       { header: 'shipAaddress1', key: 'shippingAddress1', width: 30 },
//       { header: 'shipAaddress2', key: 'shippingAddress2', width: 30 },
//       { header: 'shipAaddress3', key: 'shippingAddress3', width: 30 },
//       { header: 'shipAcity', key: 'city', width: 20 },
//       { header: 'shipAstate', key: 'state', width: 20 },
//       { header: 'shipApincode', key: 'pinCode', width: 15 },
//       { header: 'shipAgstNo', key: 'gst', width: 20 },
//       { header: 'shipAshipTo', key: 'shipTo', width: 15 },
//       // { header: 'Ship To 1', key: 'shipTo1', width: 15 },
//       { header: 'shipAsiteCode', key: 'siteCode', width: 20 },
//       { header: 'billaddress1', key: 'billingAddress1', width: 30 },
//       { header: 'billaddress2', key: 'billingAddress2', width: 30 },
//       { header: 'billaddress3', key: 'billingAddress3', width: 30 },
//       { header: 'billcity', key: 'billingCity', width: 20 },
//       { header: 'billstate', key: 'billingState', width: 20 },
//       { header: 'billpincode', key: 'billingPinCode', width: 15 },
//       { header: 'billgstNo', key: 'billingGst', width: 20 },
//       { header: 'billsiteCode', key: 'billingSiteCode', width: 20 },
//       { header: 'billto', key: 'billingBillTo', width: 15 },
//       { header: 'billingAddressType', key: 'billingAddressType', width: 20 },
//       { header: 'billingBillTo1', key: 'billingBillTo1', width: 15 },

//       { header: 'shipBdataCenter', key: 'dataCenterNameA', width: 50 },
//       { header: 'shipBaddress1', key: 'dataCenterAddress1A', width: 30 },
//       { header: 'shipBaddress2', key: 'dataCenterAddress2A', width: 30 },
//       { header: 'shipBaddress3', key: 'dataCenterAddress3A', width: 30 },
//       { header: 'shipBcity', key: 'dataCenterCityA', width: 20 },
//       { header: 'shipBState', key: 'dataCenterStateA', width: 20 },
//       { header: 'shipBPincode', key: 'dataCenterPinCodeA', width: 15 },

//       { header: 'shipCdataCenter', key: 'dataCenterNameB', width: 50 },
//       { header: 'shipCaddress1', key: 'dataCenterAddress1B', width: 30 },
//       { header: 'shipCaddress2', key: 'dataCenterAddress2B', width: 30 },
//       { header: 'shipCaddress3', key: 'dataCenterAddress3B', width: 30 },
//       { header: 'shipCcity', key: 'dataCenterCityB', width: 20 },
//       { header: 'shipCState', key: 'dataCenterStateB', width: 20 },
//       { header: 'shipBPincode', key: 'dataCenterPinCodeB', width: 15 },

//       { header: 'TM Code', key: 'tmCode', width: 10 },
//       { header: 'Scenario', key: 'scenario', width: 10 },
//       { header: 'SAC ID', key: 'sacId', width: 10 },
//       { header: 'TAP ID', key: 'tapId', width: 10 },
//       { header: 'Vas OTC', key: 'vasOtc', width: 15 },
//       { header: 'Vas ARC', key: 'vasArc', width: 15 },
//       { header: 'Vas Description', key: 'vasDesc', width: 30 },
//       { header: 'PO Ref No', key: 'poRefNo', width: 20 },
//       { header: 'PO Date', key: 'poDate', width: 15 },
//       { header: 'Date', key: 'createdDate', width: 30 },
//       { header: 'CAPEX Charge', key: 'capexCharge', width: 15 },
//       { header: 'OPEX Charge', key: 'opexCharge', width: 15 },
//       { header: 'Feasibility ID', key: 'feasibilityId', width: 15 },
//       { header: 'OTC Point A Link 1', key: 'otcPointALink1', width: 15 },
//       { header: 'OTC Point B Link 1', key: 'otcPointBLink1', width: 15 },
//       { header: 'ARC Point A Link 1', key: 'arcPointALink1', width: 15 },
//       { header: 'ARC Point B Link 1', key: 'arcPointBLink1', width: 15 },
//       { header: 'Contact First Name', key: 'contactFirstName', width: 20 },
//       { header: 'Contact Last Name', key: 'contactLastName', width: 20 },
//       { header: 'Contact Mobile', key: 'contactMobile', width: 15 },
//       { header: 'Contact Email', key: 'contactEmail', width: 30 },
//     ];

//     for (let i = 0; i < allNewFeasibility.length; i++) {

//       allNewFeasibility[i]?.pointDetails?.forEach(pointDetail => {
//         pointDetail?.pointA?.forEach(pointA => {
//           tempData.push({
//             shippingAddress1: pointA?.shipping?.address1 || '',
//             shippingAddress2: pointA?.shipping?.address2 || '',
//             shippingAddress3: pointA?.shipping?.address3 || '',
//             city: pointA?.shipping?.city || '',
//             state: pointA?.shipping?.state || '',
//             pinCode: pointA?.shipping?.pinCode || '',
//             gst: pointA?.shipping?.gst || '',
//             shipTo: pointA?.shipping?.shipTo || '',
//             shipTo1: pointA?.shipping?.shipTo1 || '',
//             siteCode: pointA?.shipping?.siteCode || '',
//             contactFirstName: pointA?.contactPerson?.firstName || '',
//             contactLastName: pointA?.contactPerson?.lastName || '',
//             contactMobile: pointA?.contactPerson?.mobile || '',
//             contactEmail: pointA?.contactPerson?.email || '',
//             billingAddress1: pointA?.billing?.address1 || '',
//             billingAddress2: pointA?.billing?.address2 || '',
//             billingAddress3: pointA?.billing?.address3 || '',
//             billingCity: pointA?.billing?.city || '',
//             billingState: pointA?.billing?.state || '',
//             billingPinCode: pointA?.billing?.pinCode || '',
//             billingGst: pointA?.billing?.gst || '',
//             billingSiteCode: pointA?.billing?.siteCode || '',
//             billingBillTo: pointA?.billing?.billTo || '',
//             billingAddressType: pointA?.billing?.addressType || '',
//             billingBillTo1: pointA?.billing?.billTo1 || ''
//           });
//         });

//         const initialEntry = {
//           dataCenterNameA: '',
//           dataCenterAddress1A: '',
//           dataCenterAddress2A: '',
//           dataCenterAddress3A: '',
//           dataCenterCityA: '',
//           dataCenterStateA: '',
//           dataCenterPinCodeA: '',
//           distanceA: '',
//           dataCenterNameB: '',
//           dataCenterAddress1B: '',
//           dataCenterAddress2B: '',
//           dataCenterAddress3B: '',
//           dataCenterCityB: '',
//           dataCenterStateB: '',
//           dataCenterPinCodeB: '',
//           distanceB: ''
//         };

//         pointDetail?.pointB?.forEach(pointB => {
//           const linkSuffix = pointB.link === 1 ? 'A' : 'B';
//           initialEntry[`dataCenterName${linkSuffix}`] = pointB?.dataCenterName || '';
//           initialEntry[`dataCenterAddress1${linkSuffix}`] = pointB?.address1 || '';
//           initialEntry[`dataCenterAddress2${linkSuffix}`] = pointB?.address2 || '';
//           initialEntry[`dataCenterAddress3${linkSuffix}`] = pointB?.address3 || '';
//           initialEntry[`dataCenterCity${linkSuffix}`] = pointB?.city || '';
//           initialEntry[`dataCenterState${linkSuffix}`] = pointB?.state || '';
//           initialEntry[`dataCenterPinCode${linkSuffix}`] = pointB?.pinCode || '';
//           initialEntry[`distance${linkSuffix}`] = pointB?.distance || '';
//         });
//         tempData.push({ ...initialEntry });
//       });
//       allNewFeasibility[i]?.bandwidthDetails?.forEach(bandwidth => {
//         tempData.push({
//           connectionType: bandwidth?.connectionType || '',
//           linkType: bandwidth?.linkType || '',
//           serviceProvider: bandwidth?.serviceProvider || '',
//           linkSpeed: bandwidth?.linkSpeed || '',
//           linkMileType: bandwidth?.linkMileType || '',
//           tmCode: bandwidth?.tmCode || '',
//           scenario: bandwidth?.scenario || '',
//           sacId: bandwidth?.sacId || '',
//           tapId: bandwidth?.tapId || '',
//           capexCharge: bandwidth?.capexCharge || '',
//           opexCharge: bandwidth?.opexCharge || '',
//           feasibilityId: bandwidth?.feasibilityId || ''
//         });
//       });

//       allNewFeasibility[i]?.vas_link?.[0]?.getVas?.forEach(vas => {
//         tempData.push({
//           vasOtc: vas?.otc || '',
//           vasArc: vas?.arc || '',
//           vasDesc: vas?.desc || ''
//         });
//       });

//       const combinedObject = tempData.reduce((acc, curr) => {
//         return { ...acc, ...curr };
//       }, {});

//       worksheet2.addRow({
//         SNo: i + 1,
//         ...combinedObject,
//         customerName: allNewFeasibility[i]?.customerName || '',
//         reqId: allNewFeasibility[i]?.reqId || '',
//         ebsAccountNo: allNewFeasibility[i]?.ebsAccountNo || '',
//         noOfLinks: allNewFeasibility[i]?.noOfLinks || '',
//         pageTracker: allNewFeasibility[i]?.pageTracker || '',
//         leasedLineBookingNo: allNewFeasibility[i]?.leasedLineBookingNo || '',
//         routerBookingNo: allNewFeasibility[i]?.routerBookingNo || '',
//         managedBookingNo: allNewFeasibility[i]?.managedBookingNo || '',
//         quoteType: allNewFeasibility[i]?.quoteType || '',
//         status: allNewFeasibility[i]?.status || '',
//         createdDate: allNewFeasibility[i]?.createdDate || '',
//         totalOtc: allNewFeasibility[i]?.bandwidthPriceValue?.totalOtc || '',
//         totalArc: allNewFeasibility[i]?.bandwidthPriceValue?.totalArc || '',
//         otcPointALink1: allNewFeasibility[i]?.bandwidthPriceValue?.otcPointALink1 || '',
//         otcPointBLink1: allNewFeasibility[i]?.bandwidthPriceValue?.otcPointBLink1 || '',
//         arcPointALink1: allNewFeasibility[i]?.bandwidthPriceValue?.arcPointALink1 || '',
//         arcPointBLink1: allNewFeasibility[i]?.bandwidthPriceValue?.arcPointBLink1 || '',
//         routerCount: allNewFeasibility[i]?.routerCount || '',
//         routerPosition: allNewFeasibility[i]?.routerPosition || '',
//         vasCount: allNewFeasibility[i]?.vasCount || '',
//         vasCount_1: allNewFeasibility[i]?.vasCount_1 || '',
//         isShippingGst: allNewFeasibility[i]?.isShippingGst || '',
//         isShippingGstB: allNewFeasibility[i]?.isShippingGstB || '',
//         isShippingGstB1: allNewFeasibility[i]?.isShippingGstB1 || '',
//         poRefNo: allNewFeasibility[i]?.poDetails?.poRefNo || '',
//         poDate: allNewFeasibility[i]?.poDetails?.poDate || '',
//         poIsoDate: allNewFeasibility[i]?.poDetails?.poIsoDate || '',
//         leasedLineBookingNo: allNewFeasibility[i]?.leasedLineBookingNo || '',
//         routerBookingNo: allNewFeasibility[i]?.routerBookingNo || '',
//         managedBookingNo: allNewFeasibility[i]?.managedBookingNo || '',

//         linkIdA_1: allNewFeasibility[i]?.linkIdA_1 || '',
//         linkIdB_1: allNewFeasibility[i]?.linkIdB_1 || '',
//         linkIdA_2: allNewFeasibility[i]?.linkIdA_2 || '' ,
//         linkIdB_2: allNewFeasibility[i]?.linkIdB_2 || '' ,

//         linkIdMNOC_1: allNewFeasibility[i]?.linkIdMNOC_1 || '',
//         linkIdMNOC_2: allNewFeasibility[i]?.linkIdMNOC_2 || '',
//         linkIdRouter_1: allNewFeasibility[i]?.linkIdRouter_1 || '' ,
//         linkIdRouter_2: allNewFeasibility[i]?.linkIdRouter_2 || ''
//       });
//     }

//     worksheet2.spliceRows(1, 0, [`Onesify Portal                                   Date: ${currentDate}`]);
//     const newHeadingRow1 = worksheet2.getRow(1);
//     newHeadingRow1.eachCell((cell) => {
//       cell.alignment = { horizontal: "center" };
//       cell.font = { bold: true };
//     });
//     worksheet2.mergeCells("A1:I1");

//     worksheet2.spliceRows(2, 0, ["NSE-New"]);
//     const newHeadingRow2 = worksheet2.getRow(2);
//     newHeadingRow2.eachCell((cell) => {
//       cell.alignment = { horizontal: "center" };
//       cell.font = { bold: true };
//     });
//     worksheet2.mergeCells("A2:I2");

//     const newHeadingRow3 = worksheet2.getRow(3);
//     newHeadingRow3.eachCell((cell) => {
//       cell.font = { bold: true };
//       cell.fill = {
//         type: "pattern",
//         pattern: "solid",
//         fgColor: { argb: "f2f2f2" },
//       };
//       cell.border = {
//         top: { style: "thin" },
//         left: { style: "thin" },
//         bottom: { style: "thin" },
//         right: { style: "thin" },
//       };
//     });

//     worksheet2.views = [
//       { state: 'frozen', ySplit: 3 }
//     ];

//     worksheet2.eachRow({ includeEmpty: false }, (row, rowNumber) => {
//       if (rowNumber > 2) {
//         row.eachCell((cell) => {
//           cell.alignment = { horizontal: "left" };
//         });
//       }
//     });

//     const buffer = await workbook.xlsx.writeBuffer();

//     var email_tranport = nodemailer.createTransport({
//       host: process.env.SMTP_Mail_Host,
//       port: process.env.SMTP_Mail_port,
//       auth: { user: process.env.SMTP_TO_EMAIL, pass: process.env.SMTP_TO_PASSWORD },
//       secureConnection: false,
//       tls: { ciphers: 'SSLv3' }
//   });

//   // const mailTO = await networkDB.collection("mailcredentials").find({product:"nse",isActive:true}).toArray();
//   // console.log(mailTO[0].mailId)

//     var email_body = {
//         from: process.env.SMTP_TO_EMAIL,
//         to: "vijaykumard2000@gmail.com",
//         subject: `One Sify (OSP) NSE Report for ${previousDate}`,
//         html: `<div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747;font-family:'Myriad Pro', sans-serif" width="100%">
//         <p><span style="font-size: 16px; color: #0E3346;">Dear One Sify Admin</span></p>
//         <p>Please see the attached file for the daily NSE report from one sify portal.</p>
//         <br/>
//         </div>`,
//         attachments: [
//             {
//                 filename: `NSE-${previousDate}.xlsx`,
//                 content: buffer,
//             }]
//     }
//     email_tranport.sendMail(email_body, function(error, info) {
//         if (error) {
//             logger.info(error);
//             return error
//             } else {
//             logger.info('Email sent: ' + info.response);
//             return info.response
//             }
//     })
//   }
// }
