const logger = require("../config/winston");
//const nseErrLog = require("../model/nseErrLog");
const oracledb = require("oracledb");
const errorMail = require("./p2pQuotes");
//const { db, networkDB } = require("../db_config");
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

//const Quote = require("../model/newQuote");
//const newP2PQuote = require("../model/newP2PQuote");
const fs = require('fs');
const https = require("https");
const axios = require("axios");
const {post_new_erp_order} =require("./newBilling");
const appRootPath = require("app-root-path");
const { PDFDocument } = require("pdf-lib");
const nodemailer = require("nodemailer");
const moment = require("moment");
const outCommon = require("../common");
const httpsAgent = new https.Agent({
  rejectUnauthorized: false,
});
  
            
//blob file 
const downloadAndSavePDF = async (reqID) => {
  const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/PtoPNew-SO-${reqID}`;
  const pdfPath = `${appRoot}/uploads/signedOrders/PtoPNew-SO-${reqID}.pdf`;

  const response = await axios.get(signedPdfUrl, { responseType: "stream",httpsAgent });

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
const insertFileAttachment = async (oracalDb, reqId, pdfData,fileType) => {
  const newReqId = await  networkDB.collection('reqids').findOneAndUpdate(
    { id: "file_id" }, // The filter: identifies the document to update
    { $inc: { reqId: 1 } },
    { returnDocument: 'before' }
  );
  console.log(newReqId)

  const bindParams = {
    FILE_ID: newReqId.reqId,
    CREATE_ON: new Date().toISOString().slice(0, 23).replace("T", " "),
    FILE_CONTENT: pdfData,
    BS_ID: reqId,
    FILE_NAME: `${fileType}-${newReqId.reqId}`,
    FILE_EXTENSION: "pdf",
    FILE_CONTENT_TYPE: "application/pdf",
  };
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

  const result = await oracalDb.execute(query, bindParams, { autoCommit: true });
  console.log(result);
  return result;
};
async function increasePdfSize(inputPath) {
  const pdfBytes = fs.readFileSync(inputPath);
  const pdfDoc = await PDFDocument.load(pdfBytes);

  const modifiedPdfBytes = await pdfDoc.save();
  const result = Buffer.from(modifiedPdfBytes, 'base64')

  return result
}


exports.get_quote = async (req, res, next) => {
  const { refId,ebsAccountNo } = req.body;
  try {
    //const { refId } = req.body;
    //const quote = await NewQuote.findOne({ _id: refId });
    const quote = await NewQuote.find({ _id:refId, })
    if (!quote) {
      return res
      .status(200)
      .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { reqId } = quote;
    //const quote = await NewQuote.find({ reqId, })
    console.log("refId",refId)
    const originalId = await NewQuote.findOne({ _id: refId });
    console.log("originalId",originalId)
    console.log("originalIdAll",originalId.ebsAccountNo,originalId._id)
    console.log("ebsAccountNo",ebsAccountNo)
    console.log("refId",refId)
    if (originalId.ebsAccountNo !== ebsAccountNo && originalId._id !== refId){
      return res
        .status(200)
        .send({ status: "Error", message: "The customer's Request ID does not match the request" }); 
    }
 
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: quote,refId:quote._id })
  } catch (error) {
    console.log(error)
    next("The customer's Request ID does not match the request");
    //next(error)
  } 
}

// exports.get_quote_list = async (req, res, next) => {
//   console.log("Page Comming")
//   const { limit, page, searchKeyword, ebsAccountNo } = req.body;
//   const { status, fromDate, toDate } = req.body.filters;
//   try {
//     const searchKeyNo = parseInt(searchKeyword);
//     const pageNo = page - 1;
//     let query = {
//       isActive: true,
//       ebsAccountNo: ebsAccountNo
//     };
//     let quote;
//     if (searchKeyword) {
//       query = {
//         isActive: true, ebsAccountNo: ebsAccountNo,
//         $or: [
//           { reqId: searchKeyNo },
//           {
//             $expr: {
//               $regexMatch: {
//                 input: { $toString: "$reqId" },
//                 regex: searchKeyword,
//                 options: "i"
//               }
//             }
//           }
//         ],
//       };

//       if (fromDate && toDate) {
//         const startDate = new Date(fromDate);
//         startDate.setUTCHours(0, 0, 0, 0);

//         const endDate = new Date(toDate);
//         endDate.setUTCHours(23, 59, 59, 999);
//         query.createdDate = { $gte: startDate, $lte: endDate };
//       }
//       if (status && status.length !== 0) {
//         console.log("first", status)
//         query.status = { $in: status };
//       }
//       console.log(query)

//       quote = await NewQuote.find(query).limit(limit).sort({ reqId: -1 });
//       console.log(query)
//     } else {

//       if (fromDate && toDate) {
//         const startDate = new Date(fromDate);
//         startDate.setUTCHours(0, 0, 0, 0);

//         const endDate = new Date(toDate);
//         endDate.setUTCHours(23, 59, 59, 999);
//         query.createdDate = { $gte: startDate, $lte: endDate };
//       }
//       if (status && status.length !== 0) {
//         query.status = { $in: status };
//       }
//       console.log(query)
//       quote = await NewQuote.find(query).limit(limit)
//         .skip(limit * pageNo)
//         .sort({ reqId: -1 });
//       console.log(query)

//     }

//     const totalRecords = await NewQuote.countDocuments(query);
//     let resultQuote = quote.map((item) => ({
//       reqId: item.reqId,
//       noOfLink: item.noOfLinks,
//       pointACity: item.pointDetails.flatMap((pointDetail) =>
//         pointDetail.pointA.map((pointAObj) => {
//             const shippingValues = Object.entries(pointAObj.shipping)
//                 .filter(([key]) => key !== 'longitude' && key !== 'latitude')
//                 .map(([_, value]) => value);
//             return shippingValues.join(', ');
//         })
//     )[0],
//       pointBCityLINK1: item.pointDetails.flatMap((pointB) =>
//         pointB.pointB ? pointB.pointB.filter((city) => city.link === 1) : []
//       )[0]?.city,
//       pointBCityLINK2: item.pointDetails.flatMap((pointB) =>
//         pointB.pointB ? pointB.pointB.filter((city) => city.link === 2) : []
//       )[0]?.city,
//       pointBDataCenterLINK1: item.pointDetails.flatMap((pointB) =>
//         pointB.pointB ? pointB.pointB.filter((city) => city.link === 1) : []
//       )[0]?.dataCenterName,
//       pointBDataCenterLINK2: item.pointDetails.flatMap((pointB) =>
//         pointB.pointB ? pointB.pointB.filter((city) => city.link === 2) : []
//       )[0]?.dataCenterName,
//       serviceProviderLINK1:item.bandwidthDetails
//       .filter(detail => detail.link === 1)
//       .map(detail => detail.serviceProvider)[0] || "",
//       serviceProviderLINK2: item.bandwidthDetails
//       .filter(detail => detail.link === 2)
//       .map(detail => detail.serviceProvider)[0] || "",
//       status: item.status,
//       createdDate: item.createdDate,
//       pageTracker: item.pageTracker

//     }));

//     logger.info(`${req.path} -- ${req.method} -- Success`);
//     res.send({
//       status: "Success",
//       limit: limit,
//       page: page,
//       total: totalRecords,
//       data: resultQuote
//     });


//   } catch (error) {
//     next(error)
//   }
// }

// exports.get_quote_list_all_orders = async (req, res, next) => {
//   const { limit, page, searchKeyword } = req.body;
//   const { status, fromDate, toDate } = req.body.filters;
//   try {
//     const searchKeyNo = parseInt(searchKeyword);
//     const pageNo = page - 1;
//     let query = {
//       isActive: true
//     };
//     let quote;
//     if (searchKeyword) {
//       query = {
//         isActive: true,
//         $or: [
//           {
//             $expr: {
//               $regexMatch: {
//                 input: { $toString: "$reqId" },
//                 regex: searchKeyword,
//                 options: "i"
//               }
//             }
//           }
//         ],
//       };

//       if (fromDate && toDate) {
//         const startDate = new Date(fromDate);
//         startDate.setUTCHours(0, 0, 0, 0);

//         const endDate = new Date(toDate);
//         endDate.setUTCHours(23, 59, 59, 999);
//         query.createdDate = { $gte: startDate, $lte: endDate };
//       }
//       if (status && status.length !== 0) {
//         console.log("first", status)
//         query.status = { $in: status };
//       }
//       console.log(query)

//       quote = await NewQuote.find(query).limit(limit).sort({ reqId: -1 });
//       console.log(query)
//     } else {

//       if (fromDate && toDate) {
//         const startDate = new Date(fromDate);
//         startDate.setUTCHours(0, 0, 0, 0);

//         const endDate = new Date(toDate);
//         endDate.setUTCHours(23, 59, 59, 999);
//         query.createdDate = { $gte: startDate, $lte: endDate };
//       }
//       if (status && status.length !== 0) {
//         query.status = { $in: status };
//       }
//       console.log(query)
//       quote = await NewQuote.find(query).limit(limit)
//         .skip(limit * pageNo)
//         .sort({ reqId: -1 });
//       console.log(query)

//     }

//     const totalRecords = await NewQuote.countDocuments(query);
//     let resultQuote = quote.map((item) => ({
//       reqId: item.reqId,
//       noOfLink: item.noOfLinks,
//       pointACity: item.pointDetails.flatMap((pointDetail) =>
//         pointDetail.pointA.map((pointAObj) => {
//             const shippingValues = Object.entries(pointAObj.shipping)
//                 .filter(([key]) => key !== 'longitude' && key !== 'latitude')
//                 .map(([_, value]) => value);
//             return shippingValues.join(', ');
//         })
//     )[0],
//       pointBCityLINK1: item.pointDetails.flatMap((pointB) =>
//         pointB.pointB ? pointB.pointB.filter((city) => city.link === 1) : []
//       )[0]?.city,
//       pointBCityLINK2: item.pointDetails.flatMap((pointB) =>
//         pointB.pointB ? pointB.pointB.filter((city) => city.link === 2) : []
//       )[0]?.city,
//       pointBDataCenterLINK1: item.pointDetails.flatMap((pointB) =>
//         pointB.pointB ? pointB.pointB.filter((city) => city.link === 1) : []
//       )[0]?.dataCenterName,
//       pointBDataCenterLINK2: item.pointDetails.flatMap((pointB) =>
//         pointB.pointB ? pointB.pointB.filter((city) => city.link === 2) : []
//       )[0]?.dataCenterName,
//       serviceProviderLINK1:item.bandwidthDetails
//       .filter(detail => detail.link === 1)
//       .map(detail => detail.serviceProvider)[0] || "",
//       serviceProviderLINK2: item.bandwidthDetails
//       .filter(detail => detail.link === 2)
//       .map(detail => detail.serviceProvider)[0] || "",
//       status: item.status,
//       createdDate:item.createdDate,
//       pageTracker: item.pageTracker,
//       brokerCode: item.ebsAccountNo,
//       brokerName: item.customerName
//     }));

//     logger.info(`${req.path} -- ${req.method} -- Success`);
//     res.send({
//       status: "Success",
//       limit: limit,
//       page: page,
//       total: totalRecords,
//       data: resultQuote
//     });


//   } catch (error) {
//     next(error)
//   }
// }

exports.get_quote_list_all_orders = async (req, res, next) => {
  const { limit, page, searchKeyword } = req.body;
  const { status, fromDate, toDate } = req.body.filters;
  try {
    const pageNo = page - 1;
    let query = { isActive: true };

    // Define common date range filter
    if (fromDate && toDate) {
      const startDate = new Date(fromDate);
      startDate.setUTCHours(0, 0, 0, 0);

      const endDate = new Date(toDate);
      endDate.setUTCHours(23, 59, 59, 999);
      query.createdDate = { $gte: startDate, $lte: endDate };
    }else if(fromDate){
      const startDate = new Date(fromDate);
      startDate.setUTCHours(0, 0, 0, 0);

      const endDate = new Date()
      endDate.setUTCHours(23, 59, 59, 999);
      query.createdDate = { $gte: startDate, $lte: endDate };
    }

    if (status && status.length !== 0) {
      query.status = { $in: status };
    }
    
   /*  if (status && status.length !== 0) {
      query.status = { $in: status.concat(status.map(s => s.toUpperCase())) };
    } */

    /* if (status && status.length !== 0) {
      query.status = {
        $in: status.map((stat) => new RegExp(`^${stat}$`, 'i')) // Use regex to ignore case
      };
    } */


    if (searchKeyword) {
      query = {
        ...query,
        $or: [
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
    }

    // Fetch data from 'Quote' collection
    /* let quotes = await NewQuote.find(query)
      .limit(limit)
      .skip(limit * pageNo)
      .sort({ reqId: -1 });

    // Fetch data from 'newP2PQuote' collection
    let newP2PQuotes = await NewP2PQuote.find(query)
      .limit(limit)
      .skip(limit * pageNo)
      .sort({ reqId: -1 });

    // Merge the results from both collections
    let allQuotes = [...quotes, ...newP2PQuotes];

    // Sort all quotes by 'reqId' in descending order
    allQuotes.sort((a, b) => b.reqId - a.reqId); */
    // Fetch data from 'Quote' collection

    const [quoteResults, newP2PQuoteResults,RouterAmcResults] = await Promise.all([
      NewQuote.find(query).sort({ reqId: -1 }),
      NewP2PQuote.find(query).sort({ reqId: -1 }),
      RouterAmc.find(query).sort({ reqId: -1 }),
    ]);

    let allQuotes = [...quoteResults, ...newP2PQuoteResults, ...RouterAmcResults];

    // Map through the merged data and format it
    let resultQuote = allQuotes.map((item) => {
      if (item instanceof NewQuote) {
        // Mapping logic for 'Quote' collection
        return {
          reqId: item.reqId,
          refId: item._id,
          irDate: item.irDate,
          noOfLink: item.noOfLinks,
          //quoteType: item.quoteType,
          quoteType: item.quoteType === "modifyBandwidth" ? "Modify Bandwidth" :
             item.quoteType === "modifyAddress" ? "Shift" :
             item.quoteType === "popAddress" ? "Shift POP" :
             item.quoteType === "addRouter" ? "Add Router" :
             item.quoteType === "onetime_service" ? "Service Request" :
             item.quoteType === "modifyBoth"
              ? item?.pairDetails?.[0]?.provisionType === "Shift-Downgrade" 
              ? "Shift Downgrade" : "Shift Upgrade":
             item.quoteType === "mergeDemerge"
              ? item?.pairDetails?.[0]?.proposedDetails.merge === true 
              ? "Merge" : "Demerge":  
             item.quoteType === "new" ? "New" : item.quoteType,
          pointACity: item.pointDetails?.flatMap((pointDetail) =>
            pointDetail.pointA.map((pointAObj) => {
              const shippingValues = Object.entries(pointAObj.shipping)
                .filter(([key]) => key !== "longitude" && key !== "latitude")
                .map(([_, value]) => value);
              return shippingValues.join(", ");
            })
          )[0],
          pointBCityLINK1: item.pointDetails?.flatMap((pointB) =>
            pointB.pointB ? pointB.pointB.filter((city) => city.link === 1) : []
          )[0]?.city,
          pointBCityLINK2: item.pointDetails?.flatMap((pointB) =>
            pointB.pointB ? pointB.pointB.filter((city) => city.link === 2) : []
          )[0]?.city,
          pointBDataCenterLINK1: item.pointDetails?.flatMap((pointB) =>
            pointB.pointB ? pointB.pointB.filter((city) => city.link === 1) : []
          )[0]?.dataCenterName,
          pointBDataCenterLINK2: item.pointDetails?.flatMap((pointB) =>
            pointB.pointB ? pointB.pointB.filter((city) => city.link === 2) : []
          )[0]?.dataCenterName,
          serviceProviderLINK1:
            item.bandwidthDetails
              .filter((detail) => detail.link === 1)
              .map((detail) => detail.serviceProvider)[0] || "",
          serviceProviderLINK2:
            item.bandwidthDetails
              .filter((detail) => detail.link === 2)
              .map((detail) => detail.serviceProvider)[0] || "",
          status: item.status,
          createdDate: item.createdDate,
          pageTracker: item.pageTracker,
          brokerCode: item.ebsAccountNo,
          brokerName: item.customerName,
        };
      } else if (item instanceof  NewP2PQuote) {
        // Mapping logic for 'newP2PQuote' collection
        const pointA = item.pairDetails?.[0]?.currentDetails?.pointA || {};
        const pointB = item.pairDetails?.[0]?.currentDetails?.pointB || {};
        //console.log("item.provisionType",item?.pairDetails[0]?.provisionType,item.reqId)
        return {
          reqId: item.reqId,
          refId: item._id,
          irDate: item.irDate,
          pointAlinkId1:
            item.pairDetails?.[0]?.currentDetails?.pointALinkId || "",
          pointBlinkId1:
            item.pairDetails?.[0]?.currentDetails?.pointBLinkId || "",
          pointAlinkId2:
            item.pairDetails?.[1]?.currentDetails?.pointALinkId || "",
          pointBlinkId2:
            item.pairDetails?.[1]?.currentDetails?.pointBLinkId || "",
          //quoteType: item.quoteType,
          quoteType: item.quoteType === "modifyBandwidth" ? "Modify Bandwidth" :
             item.quoteType === "modifyAddress" ? "Shift" :
             item.quoteType === "popAddress" ? "Shift POP" :
             item.quoteType === "addRouter" ? "Add Router" :
             item.quoteType === "onetime_service" ? "Service Request" :
             item.quoteType === "modifyBoth"
              ? item?.pairDetails?.[0]?.provisionType === "Shift-Downgrade" 
              ? "Shift Downgrade" : "Shift Upgrade":
             item.quoteType === "mergeDemerge"
              ? item?.pairDetails?.[0]?.proposedDetails.merge === true 
              ? "Merge" : "Demerge": 
             item.quoteType === "new" ? "New" : item.quoteType,
 
          noOfLink: item.noOfLink || 0,
          pointACity:
            item.pairDetails?.[0]?.currentDetails?.pointA?.shippingAddress
              ?.pointAaddress || "",
          pointBCityLINK1:
            item.pairDetails?.[0]?.currentDetails?.pointB?.shippingAddress
              ?.city || "",
          pointBCityLINK2:
            item.pairDetails?.[1]?.currentDetails?.pointB?.shippingAddress
              ?.city || "",
          pointBDataCenterLINK1:
            item.pairDetails?.[0]?.currentDetails?.pointB?.shippingAddress
              ?.pointBaddress || "",
          pointBDataCenterLINK2:
            item.pairDetails?.[1]?.currentDetails?.pointB?.shippingAddress
              ?.pointBaddress || "",
          serviceProviderLINK1:
            item.pairDetails?.[0]?.currentDetails?.provider || "",
          serviceProviderLINK2:
            item.pairDetails?.[1]?.currentDetails?.provider || "",
            status: item.status,
            createdDate: item.createdDate,
          pageTracker: item.pageTracker,
          brokerCode: item.ebsAccountNo,
          brokerName: item.companyName,
        };
        
      }else if (item instanceof  RouterAmc) {
        // Mapping logic for 'newP2PQuote' collection
        const pointA = item.pairDetails?.[0]?.currentDetails?.pointA || {};
        const pointB = item.pairDetails?.[0]?.currentDetails?.pointB || {};
        //console.log("item.provisionType",item?.pairDetails[0]?.provisionType,item.reqId)
        return {
          reqId: item.reqId,
          refId: item._id,
          irDate: item.irDate,
          pointAlinkId1:
            item.pairDetails?.[0]?.currentDetails?.pointALinkId || "",
          pointBlinkId1:
            item.pairDetails?.[0]?.currentDetails?.pointBLinkId || "",
          pointAlinkId2:
            item.pairDetails?.[1]?.currentDetails?.pointALinkId || "",
          pointBlinkId2:
            item.pairDetails?.[1]?.currentDetails?.pointBLinkId || "",
          //quoteType: item.quoteType,
          quoteType: item.quoteType === "routerAmc" ? "Router AMC" : "",
          noOfLink: item.noOfLink || 0,
          pointACity:
            item.pairDetails?.[0]?.currentDetails?.pointA?.shippingAddress
              ?.pointAaddress || "",
          pointBCityLINK1:
            item.pairDetails?.[0]?.currentDetails?.pointB?.shippingAddress
              ?.city || "",
          pointBCityLINK2:
            item.pairDetails?.[1]?.currentDetails?.pointB?.shippingAddress
              ?.city || "",
          pointBDataCenterLINK1:
            item.pairDetails?.[0]?.currentDetails?.pointB?.shippingAddress
              ?.pointBaddress || "",
          pointBDataCenterLINK2:
            item.pairDetails?.[1]?.currentDetails?.pointB?.shippingAddress
              ?.pointBaddress || "",
          serviceProviderLINK1:
            item.pairDetails?.[0]?.currentDetails?.provider || "",
          serviceProviderLINK2:
            item.pairDetails?.[1]?.currentDetails?.provider || "",
            status: item.status,
            createdDate: item.createdDate,
          pageTracker: item.pageTracker,
          brokerCode: item.ebsAccountNo,
          brokerName: item.companyName,
          linkId: item.pairDetails?.[0]?.proposedDetails?.linkId || "",
        };
      }
    });
    /////////
    resultQuote.sort((a, b) => b.reqId - a.reqId);

    const paginatedQuotes = resultQuote.slice(
      pageNo * limit,
      pageNo * limit + limit
    );

    logger.info(`${req.path} -- ${req.method} -- Success`);
    ///////
    res.send({
      status: "Success",
      limit: limit,
      page: page,
      total: allQuotes.length,
      data: paginatedQuotes,
    });
  } catch (error) {
    next(error);
  } 
};

exports.get_quote_list = async (req, res, next) => {
  console.log("Page Coming");
  const { limit, page, searchKeyword, ebsAccountNo } = req.body;
  const { status, fromDate, toDate } = req.body.filters;
  try {
    const searchKeyNo = parseInt(searchKeyword);
    const pageNo = page - 1;
    let query = {
      isActive: true,
      ebsAccountNo: ebsAccountNo,
    };

    if (searchKeyword) {
      query.$or = [
        { reqId: searchKeyNo },
        {
          $expr: {
            $regexMatch: {
              input: { $toString: "$reqId" },
              regex: searchKeyword,
              options: "i",
            },
          },
        },
      ];
    }

    if (fromDate && toDate) {
      const startDate = new Date(fromDate);
      startDate.setUTCHours(0, 0, 0, 0);

      const endDate = new Date(toDate);
      endDate.setUTCHours(23, 59, 59, 999);
      query.createdDate = { $gte: startDate, $lte: endDate };
    }
    else if(fromDate){
      const startDate = new Date(fromDate);
      startDate.setUTCHours(0, 0, 0, 0);

      const endDate = new Date()
      endDate.setUTCHours(23, 59, 59, 999);
      query.createdDate = { $gte: startDate, $lte: endDate };
    }

    if (status && status.length !== 0) {
      query.status = { $in: status };
    }
    
    
    console.log(query);

    const [quoteResults, newP2PQuoteResults,RouterAmcResults] = await Promise.all([
      NewQuote.find(query).sort({ reqId: -1 }),
      NewP2PQuote.find(query).sort({ reqId: -1 }),
      RouterAmc.find(query).sort({ reqId: -1 }),

    ]);

    let quotes = [...quoteResults, ...newP2PQuoteResults,...RouterAmcResults];

    let resultQuote = quotes.map((item) => {
      // Check if item is from Quote or newP2PQuote
      if (item instanceof NewQuote) {
        return {
          reqId: item.reqId,
          refId: item._id,
          //quoteType: item.quoteType,
          irDate: item.irDate,
          quoteType: item.quoteType === "modifyBandwidth" ? "Modify Bandwidth" :
             item.quoteType === "modifyAddress" ? "Shift" :
             item.quoteType === "popAddress" ? "Shift POP" :
             item.quoteType === "addRouter" ? "Add Router" :
             item.quoteType === "onetime_service" ? "Service Request" :
             item.quoteType === "modifyBoth"
              ? item?.pairDetails?.[0]?.provisionType === "Shift-Downgrade" 
              ? "Shift Downgrade" : "Shift Upgrade":
             item.quoteType === "mergeDemerge"
              ? item?.pairDetails?.[0]?.proposedDetails.merge === true 
              ? "Merge" : "Demerge": 
             item.quoteType === "new" ? "New" : item.quoteType,
          noOfLink: item.noOfLinks,
          pointACity:
            item?.pointDetails?.flatMap((pointDetail) =>
              pointDetail.pointA.map((pointAObj) => {
                const shippingValues = Object.entries(pointAObj.shipping)
                  .filter(([key]) => key !== "longitude" && key !== "latitude")
                  .map(([_, value]) => value);
                return shippingValues.join(", ");
              })
            )[0] || "",
          pointBCityLINK1:
            item.pointDetails?.flatMap((pointB) =>
              pointB.pointB
                ? pointB.pointB.filter((city) => city.link === 1)
                : []
            )[0]?.city || "",
          pointBCityLINK2:
            item.pointDetails?.flatMap((pointB) =>
              pointB.pointB
                ? pointB.pointB.filter((city) => city.link === 2)
                : []
            )[0]?.city || "",
          pointBDataCenterLINK1:
            item.pointDetails?.flatMap((pointB) =>
              pointB.pointB
                ? pointB.pointB.filter((city) => city.link === 1)
                : []
            )[0]?.dataCenterName || "",
          pointBDataCenterLINK2:
            item.pointDetails?.flatMap((pointB) =>
              pointB.pointB
                ? pointB.pointB.filter((city) => city.link === 2)
                : []
            )[0]?.dataCenterName || "",
          serviceProviderLINK1:
            item.bandwidthDetails
              ?.filter((detail) => detail.link === 1)
              .map((detail) => detail.serviceProvider)[0] || "",
          serviceProviderLINK2:
            item.bandwidthDetails
              ?.filter((detail) => detail.link === 2)
              .map((detail) => detail.serviceProvider)[0] || "",
          status: item.status,
          createdDate: item.createdDate,
          pageTracker: item.pageTracker,
        };
      } else if (item instanceof NewP2PQuote) {
        // Adjust this logic based on the structure of newP2PQuote
        // Assuming `pairDetails` contains the necessary information
        const pointA = item.pairDetails?.[0]?.currentDetails?.pointA || {};
        const pointB = item.pairDetails?.[0]?.currentDetails?.pointB || {};

        return {
          reqId: item.reqId,
          refId: item._id,
          irDate: item.irDate,
          pointAlinkId1:
            item.pairDetails?.[0]?.currentDetails?.pointALinkId || "",
          pointBlinkId1:
            item.pairDetails?.[0]?.currentDetails?.pointBLinkId || "",
          pointAlinkId2:
            item.pairDetails?.[1]?.currentDetails?.pointALinkId || "",
          pointBlinkId2:
            item.pairDetails?.[1]?.currentDetails?.pointBLinkId || "",
          //quoteType: item.quoteType,
          quoteType: item.quoteType === "modifyBandwidth" ? "Modify Bandwidth" :
             item.quoteType === "modifyAddress" ? "Shift" :
             item.quoteType === "popAddress" ? "Shift POP" :
             item.quoteType === "addRouter" ? "Add Router" :
             item.quoteType === "onetime_service" ? "Service Request" :
             item.quoteType === "modifyBoth"
              ? item?.pairDetails?.[0]?.provisionType === "Shift-Downgrade" 
              ? "Shift Downgrade" : "Shift Upgrade":
             item.quoteType === "mergeDemerge"
              ? item?.pairDetails?.[0]?.proposedDetails.merge === true 
              ? "Merge" : "Demerge":  
             item.quoteType === "new" ? "New" : item.quoteType,
          noOfLink: item.noOfLink || 0,
          /* pointACity: pointA.city || '', */
          pointACity:
            item.pairDetails?.[0]?.currentDetails?.pointA?.shippingAddress
              ?.pointAaddress || "",
          pointBCityLINK1: pointB.city || "",
          pointBCityLINK1:
            item.pairDetails?.[0]?.currentDetails?.pointB?.shippingAddress
              ?.city || "",
          pointBCityLINK2:
            item.pairDetails?.[1]?.currentDetails?.pointB?.shippingAddress
              ?.city || "",
          /* pointBDataCenterLINK1: pointB.dataCenterName || '', */
          pointBDataCenterLINK1:
            item.pairDetails?.[0]?.currentDetails?.pointB?.shippingAddress
              ?.pointBaddress || "",
          pointBDataCenterLINK2:
            item.pairDetails?.[1]?.currentDetails?.pointB?.shippingAddress
              ?.pointBaddress || "",
          serviceProviderLINK1:
            item.pairDetails?.[0]?.currentDetails?.provider || "",
          serviceProviderLINK2:
            item.pairDetails?.[1]?.currentDetails?.provider || "",
          status: item.status,
          createdDate: item.createdDate,
          pageTracker: item.pageTracker,
        };
      }else if (item instanceof RouterAmc) {
        // Adjust this logic based on the structure of newP2PQuote
        // Assuming `pairDetails` contains the necessary information
        const pointA = item.pairDetails?.[0]?.currentDetails?.pointA || {};
        const pointB = item.pairDetails?.[0]?.currentDetails?.pointB || {};

        return {
          reqId: item.reqId,
          refId: item._id,
          irDate: item.irDate,
          pointAlinkId1:
            item.pairDetails?.[0]?.currentDetails?.pointALinkId || "",
          pointBlinkId1:
            item.pairDetails?.[0]?.currentDetails?.pointBLinkId || "",
          pointAlinkId2:
            item.pairDetails?.[1]?.currentDetails?.pointALinkId || "",
          pointBlinkId2:
            item.pairDetails?.[1]?.currentDetails?.pointBLinkId || "",
          //quoteType: item.quoteType,
          quoteType: item.quoteType === "routerAmc" ? "Router AMC" : "",
          noOfLink: item.noOfLink || 0,
          /* pointACity: pointA.city || '', */
          pointACity:
            item.pairDetails?.[0]?.currentDetails?.pointA?.shippingAddress
              ?.pointAaddress || "",
          pointBCityLINK1: pointB.city || "",
          pointBCityLINK1:
            item.pairDetails?.[0]?.currentDetails?.pointB?.shippingAddress
              ?.city || "",
          pointBCityLINK2:
            item.pairDetails?.[1]?.currentDetails?.pointB?.shippingAddress
              ?.city || "",
          /* pointBDataCenterLINK1: pointB.dataCenterName || '', */
          pointBDataCenterLINK1:
            item.pairDetails?.[0]?.currentDetails?.pointB?.shippingAddress
              ?.pointBaddress || "",
          pointBDataCenterLINK2:
            item.pairDetails?.[1]?.currentDetails?.pointB?.shippingAddress
              ?.pointBaddress || "",
          serviceProviderLINK1:
            item.pairDetails?.[0]?.currentDetails?.provider || "",
          serviceProviderLINK2:
            item.pairDetails?.[1]?.currentDetails?.provider || "",
          status: item.status,
          createdDate: item.createdDate,
          pageTracker: item.pageTracker,
          linkId:
            item.pairDetails?.[0]?.proposedDetails?.linkId || "",
        };
      }
    });

    resultQuote.sort((a, b) => b.reqId - a.reqId);

    const paginatedQuotes = resultQuote.slice(
      pageNo * limit,
      pageNo * limit + limit
    );

    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({
      status: "Success",
      limit: limit,
      page: page,
      total: quotes.length,
      data: paginatedQuotes,
    });
  } catch (error) {
    next(error);
  } 
};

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
    const oracalDb = await oracledb.getConnection(dbConfig);

    //const refID = reqId.match(/demo-PtoPNew-SO-(\w+)/)[1]; 
    /* const refID = reqId.slice(-24); // Extracts last 24 characters

    console.log("refID",refID)
    //const { refId } = req.body;
    const quoteref = await NewQuote.findOne({ _id:refID });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const reqID = quoteref.reqId;
    console.log("reqID",reqID) */
    
    const reqID = reqId.match(/\d+/g).join("");
    let updateData = { status };
    const quote = await NewQuote.findOne({ reqId: reqID, isActive: true });
    if (!quote) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const date = new Date();
    await NewQuote.findOneAndUpdate(
     { reqId: reqID, status: { $nin: ["Order Placed", "Provisioning in Progress","Order Implemented","Order Completed"] }},
     { $set: { order_signedDate: date, status: "Order Signed" } },
     { new: true } 
   );
    if (status === "Order Signed") {

      const pdfData = await downloadAndSavePDF(reqID);
      console.log(pdfData, "!")
      let insertData;
      if (process.env.NODE_ENV === "prod") {
        insertData = await insertFileAttachment(
          oracalDb,
          reqID,
          pdfData,
          "PtoPNew-SO"
        );
      }
      console.log(insertData, "insertData new!!")
      
      if (insertData?.rowsAffected === 1 || process.env.NODE_ENV === "dev") {
        const erpPush = await post_new_erp_order(reqID, req);
        console.log(erpPush, "fbhvdfvdfvgdfv");
        if (erpPush.STATUS == "S") {

          const quoteCAF = await NewQuote.findOne({ reqId: reqID })
          console.log(quoteCAF)
          if (quoteCAF.poDetails.isPoDetails == true) {
            const uploadFile = async (filePath, fileType) => {
              const pdfData = await increasePdfSize(filePath);
              const upload = await insertFileAttachment(oracalDb, reqID, pdfData, fileType);
              console.log(upload)
            };
            await uploadFile(`${appRootPath}/uploads/po/${reqID}.pdf`, "PtoPNew-PO");
            await uploadFile(`${appRootPath}/uploads/caf/${reqID}.pdf`, "PtoPNew-CAF");
          }

          updateData.pageTracker = "docuSign";
          updateData.status = "Order Placed";
          const quoteStatus = await NewQuote.findOneAndUpdate(
            { reqId: reqID, isActive: true },
            updateData
          );
        }
      }
    }
    const quoteStatus = await NewQuote.findOne(
      {
        reqId: reqID,
        isActive: true,
      },
    );
    console.log(quoteStatus.status, "Update Order Signed");

    // if (!quoteStatus) {
    //   throw new Error("Document not found");
    // }

    res.send({ status: "Success" });
  } catch (error) {
    console.error("API Error:", error.message);  
    const reqID = req.body?.reqId?.match(/\d+/g)?.join("") || "N/A";
    const quote = await NewQuote.findOne({ reqId: reqID });
    await NseErrLog.create.create({
      reqId: reqID, 
      urlPath:req.path,
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace", 
      quoteType: quote?.quoteType ,
      responseData: error.response?.data || "No response data",
      config: JSON.stringify(error.config) || "No config data",
      errorDetails: JSON.stringify(error), 
      date: new Date(),
      isoDate:new Date(),
    });
    //const response = errorMail.errorMail(reqID);
    try {
      errorMail.errorMail(reqId);
    } catch (mailErr) {
      console.error("Failed to send error email:", mailErr);
    }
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
    const oracalDb = await oracledb.getConnection(dbConfig);

    //const refID = reqId.match(/demo-PtoPNew-SO-(\w+)/)[1]; 
    /* const refID = reqId.slice(-24); // Extracts last 24 characters

    console.log("refID",refID)
    //const { refId } = req.body;
    const quoteref = await NewQuote.findOne({ _id:refID });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const reqID = quoteref.reqId;
    console.log("reqID",reqID)
     */
    const reqID = reqId.match(/\d+/g).join("");
    console.log("reqID",reqID)
    let updateData = { status };
    const quote = await NewQuote.findOne({ reqId: reqID, isActive: true });
    if (!quote) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const getStatus = await NewQuote.findOne({ reqId: reqID });
    if (!["Awaiting Signature", "Order Signed"].includes(getStatus.status)) {
      res.send({ status: "Success" });
      return;
    }
    
    const date = new Date();
    await NewQuote.findOneAndUpdate(
     { reqId: reqID, status: { $nin: ["Order Placed", "Provisioning in Progress","Order Implemented","Order Completed"] }},
     { $set: { order_signedDate: date, status: "Order Signed" } },
     { new: true } 
   );
    if (status === "Order Signed") {

      const pdfData = await downloadAndSavePDF(reqID);
      console.log(pdfData, "!")
      
      let insertData;
      if (process.env.NODE_ENV === "prod") {
        insertData = await insertFileAttachment(
          oracalDb,
          reqID,
          pdfData,
          "PtoPNew-SO"
        );
      }
      console.log(insertData, "insertData new!!")
      if (insertData?.rowsAffected === 1 || process.env.NODE_ENV === "dev") {
        const erpPush = await post_new_erp_order(reqID, req);
        console.log(erpPush, "fbhvdfvdfvgdfv");
        if (erpPush.STATUS == "S") {

          const quoteCAF = await NewQuote.findOne({ reqId: reqID })
          console.log(quoteCAF)
          if (quoteCAF.poDetails.isPoDetails == true) {
            const uploadFile = async (filePath, fileType) => {
              const pdfData = await increasePdfSize(filePath);
              const upload = await insertFileAttachment(oracalDb, reqID, pdfData, fileType);
              console.log(upload)
            };
            await uploadFile(`${appRootPath}/uploads/po/${reqID}.pdf`, "PtoPNew-PO");
            await uploadFile(`${appRootPath}/uploads/caf/${reqID}.pdf`, "PtoPNew-CAF");
          }

          updateData.pageTracker = "docuSign";
          updateData.status = "Order Placed";
          const quoteStatus = await NewQuote.findOneAndUpdate(
            { reqId: reqID, isActive: true },
            updateData
          );
        }
      }
    }
    const quoteStatus = await NewQuote.findOne(
      {
        reqId: reqID,
        isActive: true,
      },
    );
    console.log(quoteStatus.status, "Update Order Signed");

    // if (!quoteStatus) {
    //   throw new Error("Document not found");
    // }

    res.send({ status: "Success" });
  } catch (error) {
    //next(err);
    console.error("API Error:", error.message);
    const reqID = reqId.match(/\d+/g).join("");
    const quote = await NewQuote.findOne({ reqId: reqID });
    await NseErrLog.create({
      reqId: reqID, 
      urlPath:req.path,
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace", 
      responseData: error.response?.data || "No response data",
      quoteType: quote?.quoteType,
      config: JSON.stringify(error.config) || "No config data",
      errorDetails: JSON.stringify(error), 
      date: new Date(),
      isoDate:new Date(),
    });
    //const response = errorMail.errorMail(reqID);
    try {
      errorMail.errorMail(reqId);
    } catch (mailErr) {
      console.error("Failed to send error email:", mailErr);
    }
    next(error);
  }
};

exports.share_and_sign = async (req, res, next) => {
  console.log("first")
  try {
    const refId = req.params.refId;
    const name = req.params.name;
    const mail = req.params.mail;
    //const { refId } = req.body;
    const quoteref = await NewQuote.findOne({ _id:refId });
    if (!quoteref) {
      return res
        .status(200)
        .send({ status: "Error", message: "ReferenceId not found" });
    }
    const { reqId } = quoteref;

    const docuSignPayload = {
      name: name,
      email: mail,
      filePath: `${process.env.APP_PATH}/onesify/nse/new_docu_sign/get_so_document/PtoPNew-SO-${refId}`,
      service: "NSE",
    };
    console.log("fdefdefasdfdfsdv")

    const docuSignApi = await axios.post(
      `${process.env.APP_PATH}/onesify/docusign/api/v1/get-jwt-token/PtoPNew-SO-${reqId}`,
      docuSignPayload,
      { httpsAgent }
    );

    console.log(docuSignApi)
    const docuSignUrl = docuSignApi.data.data;

    res.redirect(docuSignUrl);

  } catch (error) {
    next(error);
  }
};

exports.NEW_ORDER_NUMBER = async (req, res, next) => {
  console.log("++++++++++++ Entered the function order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };

  try {
    console.log("++++++++++++ Configuration successful +++++++++++++++");
    const oracalDb = await oracledb.getConnection(dbConfig);
    const listOf = await NewQuote.find({ status: "Order Placed" });
    console.log(listOf.length);
    
    if (listOf.length === 0) {
        return res.status(200).json({ status: "No Data", message: "No orders in 'Order Placed' status" });
    }

    const scqhIdValues = listOf.map(value => `'${value.reqId}'`).join(", ");
    console.log(scqhIdValues);

    const idExistQuery = `
          SELECT * FROM sify_online_sales_ord_header@bi2apps 
          WHERE scqh_id IN (${scqhIdValues}) 
            AND TRANSPOSE_FLAG = 'Y'
      `;
    const idExistData = await oracalDb.execute(idExistQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
    const validReqIds = idExistData.rows.map(item => `'${item.SCQH_ID}'`);
    console.log("Valid ReqIds:", validReqIds);
    
    if (validReqIds.length === 0) {
        console.log("No reqIds found with TRANSPOSE_FLAG = 'Y'");
        return res.status(200).json({ status: "No Data", message: "No reqIds with TRANSPOSE_FLAG = 'Y'" });
    }

    const filteredScqhIdValues = validReqIds.join(", ");

    const leasedLineBookingNo = `
      SELECT DISTINCT 
          LINK_ID, 
          ORDER_NUMBER, 
          ITEM, 
          ITEM_TYPE,
          MULTI_LINK_ID,
          SCQH_ID, 
          OPG_ATTRIBUTE42, 
          OPG_ATTRIBUTE41 
      FROM 
          apps.sify_online_sales_ord_det@bi2apps 
      WHERE 
          model_type = 'OSP-P2P' 
          AND multi_link_id IN ('L1', 'L2')
          AND item IN ('OTHER-ISP', 'POINT2POINT') 
          AND order_number IS NOT NULL 
          AND SCQH_ID IN (${filteredScqhIdValues})
      ORDER BY 
          SCQH_ID
      `;

    const managedBookingNo = `
      SELECT DISTINCT 
          LINK_ID, 
          ORDER_NUMBER, 
          ITEM, ITEM_TYPE,
          SCQH_ID, 
          OPG_ATTRIBUTE42, 
          OPG_ATTRIBUTE41 ,MULTI_LINK_ID
      FROM 
          apps.sify_online_sales_ord_det@bi2apps 
      WHERE 
          model_type = 'OSP-P2P' 
          AND multi_link_id IN ('L1', 'L2')
          AND item IN ('MANAGED NOC') 
          AND order_number IS NOT NULL 
          AND SCQH_ID IN (${filteredScqhIdValues})
      ORDER BY 
          SCQH_ID
      `;

    const routerDataBookingNo = `
      SELECT DISTINCT 
          LINK_ID, 
          ORDER_NUMBER, 
          ITEM, ITEM_TYPE,
          SCQH_ID, 
          OPG_ATTRIBUTE42, 
          OPG_ATTRIBUTE41 ,MULTI_LINK_ID
      FROM 
          apps.sify_online_sales_ord_det@bi2apps 
      WHERE 
          model_type = 'OSP-P2P' 
          AND multi_link_id IN ('L1', 'L2')
          AND item IN ('SAMSS-OT-INS', 'BBROUT000305','BBSWIT000260')
          AND order_number IS NOT NULL 
          AND SCQH_ID IN (${filteredScqhIdValues})
      ORDER BY 
          SCQH_ID
      `;

    let queries = [leasedLineBookingNo, managedBookingNo, routerDataBookingNo];

    const [data, managedData, routerData] = await Promise.all(
      queries.map(query => oracalDb.execute(query, [], { outFormat: oracledb.OUT_FORMAT_OBJECT }))
    ).then(results => results.map(result => result.rows));

    for (let i = 0; i < listOf.length; i++) {
      const currentQuote = listOf[i];
      const reqId = currentQuote.reqId;
      console.log("Processing reqId:", reqId);

      const getTargetItem = (linkNo) => {
        const detail = currentQuote.bandwidthDetails?.find(d => d.link === linkNo);
        return detail?.connectionType === "SIFY FIBER" ? "POINT2POINT" : "OTHER-ISP";
      };

      const itemL1 = getTargetItem(1);
      const itemL2 = getTargetItem(2);

      const leasedItem = data.find(item => item.SCQH_ID === reqId);
      const managedItem = managedData.find(item => item.SCQH_ID === reqId);
      const routerItem = routerData.find(item => item.SCQH_ID === reqId);

      const pointALink = data.find(
        (item) =>
          item.SCQH_ID === reqId &&
          item.ITEM === itemL1 &&
          item.ITEM_TYPE === "LINK" &&
          item.MULTI_LINK_ID === "L1" &&
          item.OPG_ATTRIBUTE41 === "Point A"
      );
      
      const pointBLink = data.find(
        (item) =>
          item.SCQH_ID === reqId &&
          item.ITEM === itemL2 &&
          item.ITEM_TYPE === "LINK" &&
          item.MULTI_LINK_ID === "L2" &&
          item.OPG_ATTRIBUTE41 === "Point A"
      );

      const linkIdMNOC_1 = managedData.find(
        (item) => item.SCQH_ID === reqId && item.MULTI_LINK_ID === "L1"
      );
      const linkIdMNOC_2 = managedData.find(
        (item) => item.SCQH_ID === reqId && item.MULTI_LINK_ID === "L2"
      );
      const linkIdRouter_1 = routerData.find(
        (item) => item.SCQH_ID === reqId && item.MULTI_LINK_ID === "L1" && item.ITEM === 'SAMSS-OT-INS'
      );
      const linkIdRouter_2 = routerData.find(
        (item) => item.SCQH_ID === reqId && item.MULTI_LINK_ID === "L2" && item.ITEM === 'SAMSS-OT-INS'
      );

      const date = new Date();

      const updateData = {
        order_provisingDate: date,
        leasedLineBookingNo: leasedItem ? leasedItem.ORDER_NUMBER : null,
        managedBookingNo: managedItem ? managedItem.ORDER_NUMBER : null,
        routerBookingNo: routerItem ? routerItem.ORDER_NUMBER : null,
        
        linkIdA_1: pointALink ? pointALink.LINK_ID : null,
        linkIdB_1: pointALink ? pointALink.OPG_ATTRIBUTE42 : null,
        
        linkIdA_2: pointBLink ? pointBLink.LINK_ID : null,
        linkIdB_2: pointBLink ? pointBLink.OPG_ATTRIBUTE42 : null,

        linkIdMNOC_1: linkIdMNOC_1 ? linkIdMNOC_1.LINK_ID : null,
        linkIdMNOC_2: linkIdMNOC_2 ? linkIdMNOC_2.LINK_ID : null,
        linkIdRouter_1: linkIdRouter_1 ? linkIdRouter_1.LINK_ID : null,
        linkIdRouter_2: linkIdRouter_2 ? linkIdRouter_2.LINK_ID : null
      };

      await NewQuote.findOneAndUpdate({ reqId }, updateData, { new: true });

      const updatedQuote = await NewQuote.findOne({ reqId });

      if (updatedQuote && updatedQuote.leasedLineBookingNo) {
        await NewQuote.findOneAndUpdate({ reqId }, { status: "Provisioning in Progress" });
        console.log("Provisioning in Progress for reqId:", reqId);
      }
    }

    await oracalDb.close();
    return res.status(200).json({ status: "Success", message: "Orders updated successfully" });
  } catch (error) {
    console.error("Error in NEW_ORDER_NUMBER:", error);
    return res.status(500).json({ status: "Error", message: error.message });
  }
};

function keepOldIfEmpty(newValue) {
  return (newValue === null || newValue === undefined || newValue === "")
    ? undefined
    : newValue;
}
exports.NEW_ORDER_NUMBER21 = async (req, res, next) => {
  console.log("++++++++++++ Entered the function order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };
  try {
    
    console.log("++++++++++++ Configuration successful +++++++++++++++");
    const oracalDb = await oracledb.getConnection(dbConfig);
    const listOf = await NewQuote.find({ 
      status:{$in:[ "Provisioning in Progress","Order Completed", "Order Implemented",]}
    });
    console.log(listOf.length);
    const scqhIdValues = listOf.map(value => `'${value.reqId}'`).join(", ");
    console.log(scqhIdValues)

    const idExistQuery = `
          SELECT * 
          FROM sify_online_sales_ord_header@bi2apps 
          WHERE scqh_id IN (${scqhIdValues}) 
            AND TRANSPOSE_FLAG = 'Y'
      `;
      const idExistData = await oracalDb.execute(idExistQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
      const validReqIds = idExistData.rows.map(item => `'${item.SCQH_ID}'`);
      console.log("Valid ReqIds:", validReqIds);
      if (validReqIds.length === 0) {
          console.log("No reqIds found with TRANSPOSE_FLAG = 'Y'");
          return res.status(200).json({ status: "No Data", message: "No reqIds with TRANSPOSE_FLAG = 'Y'" });
      }

      const filteredScqhIdValues = validReqIds.join(", ");
      const leasedLineBookingNo = `
      SELECT DISTINCT 
          LINK_ID, 
          ORDER_NUMBER, 
          ITEM, 
          ITEM_TYPE,
          MULTI_LINK_ID,
          SCQH_ID, 
          OPG_ATTRIBUTE42, 
          OPG_ATTRIBUTE41 
      FROM 
          apps.sify_online_sales_ord_det@bi2apps 
      WHERE 
          model_type = 'OSP-P2P' 
          AND multi_link_id IN ('L1', 'L2')
          AND item IN ('OTHER-ISP') 
          AND order_number IS NOT NULL 
          AND SCQH_ID IN (${filteredScqhIdValues})
      ORDER BY 
          SCQH_ID
      `;
      const managedBookingNo = `
  SELECT DISTINCT 
      LINK_ID, 
      ORDER_NUMBER, 
      ITEM, ITEM_TYPE,
      SCQH_ID, 
      OPG_ATTRIBUTE42, 
      OPG_ATTRIBUTE41 ,MULTI_LINK_ID
  FROM 
      apps.sify_online_sales_ord_det@bi2apps 
  WHERE 
      model_type = 'OSP-P2P' 
      AND multi_link_id IN ('L1', 'L2')
      AND item IN ('MANAGED NOC') 
      AND order_number IS NOT NULL 
      AND SCQH_ID IN (${filteredScqhIdValues})
  ORDER BY 
      SCQH_ID
      `;
      const routerDataBookingNo = `
  SELECT DISTINCT 
      LINK_ID, 
      ORDER_NUMBER, 
      ITEM, ITEM_TYPE,
      SCQH_ID, 
      OPG_ATTRIBUTE42, 
      OPG_ATTRIBUTE41 ,MULTI_LINK_ID
  FROM 
      apps.sify_online_sales_ord_det@bi2apps 
  WHERE 
      model_type = 'OSP-P2P' 
      AND multi_link_id IN ('L1', 'L2')
      AND item IN ('SAMSS-OT-INS', 'BBROUT000305','BBSWIT000260')
      AND order_number IS NOT NULL 
      AND SCQH_ID IN (${filteredScqhIdValues})
  ORDER BY 
      SCQH_ID
      `;

    let queries = [leasedLineBookingNo, managedBookingNo, routerDataBookingNo]

    const [data, managedData, routerData] = await Promise.all(
      queries.map(query => oracalDb.execute(query, [], { outFormat: oracledb.OUT_FORMAT_OBJECT }))
    ).then(results => results.map(result => result.rows));



    for (let i = 0; i < listOf.length; i++) {
      const reqId = listOf[i].reqId;
      console.log(reqId);
    

      const leasedItem = data.find(item => item.SCQH_ID === reqId);
      const managedItem = managedData.find(item => item.SCQH_ID === reqId);
      const routerItem = routerData.find(item => item.SCQH_ID === reqId);
      const pointALink = data.find(
        (item) =>
          item.SCQH_ID === reqId &&
          item.ITEM === "OTHER-ISP" &&
          item.ITEM_TYPE === "LINK" &&
          item.MULTI_LINK_ID === "L1" &&
          item.OPG_ATTRIBUTE41 === "Point A"
      );
      console.log("PointALink",pointALink)
      
      const pointBLink = data.find(
        (item) =>
          item.SCQH_ID === reqId &&
          item.ITEM === "OTHER-ISP" &&
          item.ITEM_TYPE === "LINK" &&
          item.MULTI_LINK_ID === "L2" &&
          item.OPG_ATTRIBUTE41 === "Point A"
      );
      console.log("PointALink",pointBLink)

      const linkIdMNOC_1=managedData.find(  
        (item) =>
          item.SCQH_ID === reqId &&
          item.MULTI_LINK_ID === "L1"
        )
      const linkIdMNOC_2=managedData.find(  (item) =>
          item.SCQH_ID === reqId &&
          item.MULTI_LINK_ID === "L2" 
        )
      const linkIdRouter_1=routerData.find(  (item) =>
          item.SCQH_ID === reqId &&
          item.MULTI_LINK_ID === "L1" &&
          item.ITEM==='SAMSS-OT-INS'
        );
      const linkIdRouter_2=routerData.find(  (item) =>
          item.SCQH_ID === reqId &&
          item.MULTI_LINK_ID === "L2" &&
          item.ITEM==='SAMSS-OT-INS'
        );
        const date = new Date();

      const updateData = {
        //order_provisingDate: date,
        leasedLineBookingNo: keepOldIfEmpty(leasedItem?.ORDER_NUMBER),
        managedBookingNo: keepOldIfEmpty(managedItem?.ORDER_NUMBER),
        routerBookingNo: keepOldIfEmpty(routerItem?.ORDER_NUMBER),

        linkIdA_1: keepOldIfEmpty(pointALink?.LINK_ID),
        linkIdB_1: keepOldIfEmpty(pointALink?.OPG_ATTRIBUTE42),

        linkIdA_2: keepOldIfEmpty(pointBLink?.LINK_ID),
        linkIdB_2: keepOldIfEmpty(pointBLink?.OPG_ATTRIBUTE42),

        linkIdMNOC_1: keepOldIfEmpty(linkIdMNOC_1?.LINK_ID),
        linkIdMNOC_2: keepOldIfEmpty(linkIdMNOC_2?.LINK_ID),

        linkIdRouter_1: keepOldIfEmpty(linkIdRouter_1?.LINK_ID),
        linkIdRouter_2: keepOldIfEmpty(linkIdRouter_2?.LINK_ID),
      };

      await NewQuote.findOneAndUpdate(
        { reqId },
        { $set: updateData },
        { new: true, omitUndefined: true } 
      );

    }
    
    return "Success"
  } catch (error) {
    return error;
  }
};
exports.update_order_details = async (req, res, next) => {
  console.log("++++++++++++ Entered the function order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };

  try {
    console.log("++++++++++++ Configuration successful +++++++++++++++");
    const oracalDb = await oracledb.getConnection(dbConfig);
    const listOf = await NewQuote.find({ status: "Provisioning in Progress" });
    console.log(listOf.length);
    const scqhIdValues = listOf.map(value => `'${value.reqId}'`).join(", ");
    console.log(scqhIdValues)

    const leasedLineBookingNo = `
    SELECT DISTINCT 
        LINK_ID, 
        ORDER_NUMBER, 
        ITEM, 
        ITEM_TYPE,
        MULTI_LINK_ID,
        SCQH_ID, 
        OPG_ATTRIBUTE42, 
        OPG_ATTRIBUTE41 
    FROM 
        apps.sify_online_sales_ord_det@bi2apps 
    WHERE 
        model_type = 'OSP-P2P' 
        AND multi_link_id IN ('L1', 'L2')
        AND item IN ('OTHER-ISP') 
        AND order_number IS NOT NULL 
        AND SCQH_ID IN (${scqhIdValues})
    ORDER BY 
        SCQH_ID
`;
    const managedBookingNo = `
SELECT DISTINCT 
    LINK_ID, 
    ORDER_NUMBER, 
    ITEM, ITEM_TYPE,
    SCQH_ID, 
    OPG_ATTRIBUTE42, 
    OPG_ATTRIBUTE41 ,MULTI_LINK_ID
FROM 
    apps.sify_online_sales_ord_det@bi2apps 
WHERE 
    model_type = 'OSP-P2P' 
    AND multi_link_id IN ('L1', 'L2')
    AND item IN ('MANAGED NOC') 
    AND order_number IS NOT NULL 
    AND SCQH_ID IN (${scqhIdValues})
ORDER BY 
    SCQH_ID
`;
    const routerDataBookingNo = `
SELECT DISTINCT 
    LINK_ID, 
    ORDER_NUMBER, 
    ITEM, ITEM_TYPE,
    SCQH_ID, 
    OPG_ATTRIBUTE42, 
    OPG_ATTRIBUTE41 ,MULTI_LINK_ID
FROM 
    apps.sify_online_sales_ord_det@bi2apps 
WHERE 
    model_type = 'OSP-P2P' 
    AND multi_link_id IN ('L1', 'L2')
    AND item IN ('SAMSS-OT-INS', 'BBROUT000305','BBSWIT000260')
    AND order_number IS NOT NULL 
    AND SCQH_ID IN (${scqhIdValues})
ORDER BY 
    SCQH_ID
`;

    let queries = [leasedLineBookingNo, managedBookingNo, routerDataBookingNo]

    const [data, managedData, routerData] = await Promise.all(
      queries.map(query => oracalDb.execute(query, [], { outFormat: oracledb.OUT_FORMAT_OBJECT }))
    ).then(results => results.map(result => result.rows));



    for (let i = 0; i < listOf.length; i++) {
      const reqId = listOf[i].reqId;
      console.log(reqId);
    

      const leasedItem = data.find(item => item.SCQH_ID === reqId);
      const managedItem = managedData.find(item => item.SCQH_ID === reqId);
      const routerItem = routerData.find(item => item.SCQH_ID === reqId);
      const pointALink = data.find(
        (item) =>
          item.SCQH_ID === reqId &&
          item.ITEM === "OTHER-ISP" &&
          item.ITEM_TYPE === "LINK" &&
          item.MULTI_LINK_ID === "L1" &&
          item.OPG_ATTRIBUTE41 === "Point A"
      );
      console.log("PointALink",pointALink)
      
      const pointBLink = data.find(
        (item) =>
          item.SCQH_ID === reqId &&
          item.ITEM === "OTHER-ISP" &&
          item.ITEM_TYPE === "LINK" &&
          item.MULTI_LINK_ID === "L2" &&
          item.OPG_ATTRIBUTE41 === "Point A"
      );
      console.log("PointALink",pointBLink)

      const linkIdMNOC_1=managedData.find(  
        (item) =>
          item.SCQH_ID === reqId &&
          item.MULTI_LINK_ID === "L1"
        )
      const linkIdMNOC_2=managedData.find(  (item) =>
          item.SCQH_ID === reqId &&
          item.MULTI_LINK_ID === "L2" 
        )
      const linkIdRouter_1=routerData.find(  (item) =>
          item.SCQH_ID === reqId &&
          item.MULTI_LINK_ID === "L1" &&
          item.ITEM==='SAMSS-OT-INS'
        );
      const linkIdRouter_2=routerData.find(  (item) =>
          item.SCQH_ID === reqId &&
          item.MULTI_LINK_ID === "L2" &&
          item.ITEM==='SAMSS-OT-INS'
        );
      
    

      const updateData = {
        leasedLineBookingNo: leasedItem ? leasedItem.ORDER_NUMBER : null,
        managedBookingNo: managedItem ? managedItem.ORDER_NUMBER : null,
        routerBookingNo: routerItem ? routerItem.ORDER_NUMBER : null,
        linkIdA_1:pointALink?pointALink.LINK_ID:null,
        linkIdB_1:pointALink?pointALink.OPG_ATTRIBUTE42:null,
        linkIdA_2:pointBLink?pointBLink.LINK_ID:null,
        linkIdB_2:pointBLink?pointBLink.OPG_ATTRIBUTE42:null,

        linkIdMNOC_1:linkIdMNOC_1?linkIdMNOC_1.LINK_ID:null,
        linkIdMNOC_2:linkIdMNOC_2?linkIdMNOC_2.LINK_ID:null,
        linkIdRouter_1:linkIdRouter_1?linkIdRouter_1.LINK_ID:null,
        linkIdRouter_2:linkIdRouter_2?linkIdRouter_2.LINK_ID:null
      };
    

      await NewQuote.findOneAndUpdate({ reqId }, updateData, { new: true });
    }
    
    res.send({status:"Success"})
  } catch (error) {
    next(error);
  }
};

exports.awaiting_mail = async (req, res, next) => {
  try {
    const quotes = await NewQuote.find({ status: "Awaiting Signature", isActive: true });
    console.log(quotes, "important")
    let mailDetails = []
    let sendMailResponse;
    const currentYear = new Date().getFullYear(); 

    if (quotes.length > 0) {
      quotes.forEach(async (quote) => {
        const toMail = quote?.mailDetails?.map(detail => detail.toArray);
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_Mail_Host,
          port: process.env.SMTP_Mail_port,
          secureConnection: false,
          auth: {
            user: process.env.SMTP_TO_EMAIL,
            pass: process.env.SMTP_TO_PASSWORD,
          },
          tls: { ciphers: "SSLv3" },
        });
        const sendMail = await transporter.sendMail({
          from: process.env.SMTP_TO_EMAIL,
          to: toMail,
          cc:["nse.orderlogin@sifycorp.com"],
          subject: `Reminder to docu-sign SIFY Documents for NSE SAC ID: ${quote.bandwidthDetails[0].sacId} ${quote?.bandwidthDetails[1]?.sacId ? ` &  ${quote?.bandwidthDetails[1]?.sacId}` : ""
            }`,
          html: `<html>
    
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="stylesheet" href="https://maxcdn.bootstrapcdn.com/bootstrap/3.4.1/css/bootstrap.min.css">
            <script src="https://ajax.googleapis.com/ajax/libs/jquery/3.4.1/jquery.min.js"></script>
            <script src="https://maxcdn.bootstrapcdn.com/bootstrap/3.4.1/js/bootstrap.min.js"></script>
            <style>
            
            .container ul {
              list-style: none;
              padding: 0pt;
              margin-bottom: 0pt;
        
            }
      
              .main-content{
                margin-bottom: 50px;
              }
             
              .content ul li{
                margin-bottom: 7px;
              }
              .signature{
                margin-bottom: 85px;
              }
              .header-table td{
                text-align: center;
              }
              .top-header{
              padding: 5px 16px;
             
              }
              .top-logo {
                text-align: right !important;
                margin-bottom: 12pt;
                margin-top: 16pt;
                width: 55;
              }
              .top-logo img{
            width:55px;
              }
               body {
                font-size: 14px;
              }
          
          
              body ol {
                padding: 0pt;
                margin-bottom: 0pt;
                margin-left: 9pt;
                line-height: 15pt;
              }
          
              body ol span {
                color: #0045AC;
                cursor: poi;
              }
          
              .flex {
                display: flex;
                justify-content: space-around;
              }
          
              .flex2 {
                display: flex;
              }
              .flex2 svg{
                margin-top: 3px;
                margin-right: 4px;
              }
          
             
          
              .logo svg {
                width: 55pt;
              }
          
              .vl {
                border-left: 1pt solid #CBD0D2;
                height: auto;
              }
          
              .main-heading {
                margin-bottom: 30pt;
              }
          
              .main-heading h1 {
                color: #0E3346;
                text-align: center;
                font-size: 18pt;
                font-weight: 600;
                margin: 0pt;
              }
          
              .main-heading2 h1 {
                color: #0E3346;
                font-size: 10pt;
                font-weight: 600;
                margin-bottom: 0pt;
              }
              .main-heading2 p {
                margin-bottom: 0pt;
              }
          
              .main-heading2 {
                margin-bottom: 8pt;
              }
          
              .sub-heading {
                color: var(--black-1, #1E2122);
                font-style: normal;
                font-weight: 600;
                line-height: normal;
              }
          
              .sub-heading2 h1 {
                color: var(--primary, #0E3346);
                font-style: normal;
                font-weight: 600;
                line-height: normal;
                font-size: 15px;
                margin-top: 10px;
                margin-bottom: 20px;
          
              }
          
              .address {
                padding: 0pt;
              }
          
              .contact {
                border-radius: 6pt;
                background: #F7F9FA;
                padding: 12pt 20pt;
              }
          
              .contact svg {
                margin-bottom: -3pt;
              }
          
              .bottom-address {
                background: #F7F9FA;
                padding: 20pt;
              }
          
              .bottom-content {
                background: #F7F9FA;
                padding: 16pt;
              }
          
              .sub-text h1 {
                color: var(--black-1, #1E2122);
                font-size: 8pt;
                font-style: normal;
                font-weight: 600;
                line-height: normal;
                margin: 0pt;
                margin-top: 6pt;
              }
          
              .Date-time {
                margin-top: 30pt;
              }
          
              .Date-time p {
                margin-bottom: 4pt;
              }
          
              .text-right {
                text-align: right;
              }
          
            .sign {
                margin-bottom: 60pt;
              }
          
              .footer {
                /* position: absolute; */
                bottom: 0pt !important;
                width: 100%;
              }
              .footer{
                font-size: 12px;
              }
          
              .container {
                position: relative;
                color:black;
              }
              .thank-note{
                margin-top:20px;
              }
          
            </style>
          </head>
          
          <body>
            <div class="container">
              <div class="main-content">
                <div class="top-logo">
                  <img  src="https://www.sifytechnologies.com/wp-content/uploads/2022/04/logo_007800781_2166.png" alt="One Sify" style="text-align: right; min-width: 50px; max-width: 207px; border: 0; text-decoration:none; vertical-align: baseline;">
                </div> 
                <div class="main-heading2">
                  <p>Hi ${quote.customerName}, </p>
                </div>
              

                 <div class="main-heading2">
                        <p>Reminder</p>
                        <p>This is gentle reminder to docu-sign all the documents within 48 hours from receipt or else order will get auto-cancelled in our system. This may delay your link delivery timeline. For any query/support, you can reach out on these numbers – Saurabh/Payal @ 9321235637 ( Level I ) & Pramod @ 9920826607 ( Level II ).</p>
                 </div>
              
              
                  </div>
                </div>
                <!-- ******** DATE ********* -->
                <div class="Date-time">
                  <div>
                    <p>Best Regards</p>
                      <p>Sify</p>
                  </div>
                
                </div>
              </div>
            
              <div class="bottom-content footer">
                <div class="flex2">
                    <div>
                      <span>  ${currentYear} Sify Technologies Limited. All Rights Reserved.</span>
                    </div>
                  </div>
                </div>
          
              </div>
           
            </div>
            </p>
            </p>
          </body>
          
          </html>`
        });
        sendMailResponse = await sendMail;
      });
    }

    res.send({ sendMailResponse })
  } catch (error) {
    console.log(error)
    next(error)
  }
}

exports.order_signed = async (req, res, next) => {
  try {
    console.log("Order Signed")
    const quote = await NewQuote.find({ status: "Order Placed", ismailSend: false });
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_Mail_Host,
      port: process.env.SMTP_Mail_port,
      secureConnection: false,
      auth: {
        user: process.env.SMTP_TO_EMAIL,
        pass: process.env.SMTP_TO_PASSWORD,
      },
      tls: { ciphers: "SSLv3" },
    });
    let htmlContent = '<tbody>';
    let reqId = [];
    let sendMailResponse;
    if (quote.length > 0) {
      quote.forEach((item, index) => {
        reqId.push(item?.reqId)
        htmlContent += `
  <tr>
    <td>${index + 1}</td>
    <td>${item?.reqId}</td>
    <td>${item?.ebsAccountNo}</td>
    <td>${item?.customerName}</td>
    <td>${item?.noOfLinks}</td>
    <td>${item?.mailDetails[0]?.name}</td>
    <td>${item?.mailDetails[0]?.to}</td>
    <td>${item?.status}</td>
  </tr>
`;
      });
      htmlContent += '</tbody>';

      let attachments = quote.map(file => ({
        filename: `${file.reqId}.pdf`,
        path: `${appRoot}/uploads/signedOrders/PtoPNew-SO-${file.reqId}.pdf`
      }));
      console.log(attachments)
      const currentYear = new Date().getFullYear(); 
      const sendMail = await transporter.sendMail({
        from: process.env.SMTP_TO_EMAIL,
        to: ["nse.orderlogin@sifycorp.com"],
        bcc:JSON.parse(process.env.ORDER_SIGNED_MAIL),
        subject: `NSE NEW Connection -- Order(s) signed for the period from ${moment().format('DD-MMM-YYYY HH:mm')} to ${moment().add(12, 'hours').format('DD-MMM-YYYY HH:mm')}`,
        html: `<!DOCTYPE html>
        <html>
        <head>
          <title>Master Template</title>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <link rel="stylesheet" href="https://maxcdn.bootstrapcdn.com/bootstrap/3.4.1/css/bootstrap.min.css">
          <script src="https://ajax.googleapis.com/ajax/libs/jquery/3.4.1/jquery.min.js"></script>
          <script src="https://maxcdn.bootstrapcdn.com/bootstrap/3.4.1/js/bootstrap.min.js"></script>
          <style>
            html {
              -webkit-print-color-adjust: exact;
            }
            .container {
              /* height: 842pt !important; */
              width: 595pt !important;
              /* to centre page on screen*/
              margin-left: auto;
              margin-right: auto;
            }
            .link {
              color: #3b80ff;
              cursor: pointer;
            }
            .text-right {
              text-align: right;
            }
            hr {
              background-color: #d1e06d;
              height: 1.2px;
            }
            .button-details {
              margin-bottom: 26px;
            }
            p {
              margin-bottom: 16px;
            }
            .table-heading {
              color: #0E3346;
              font-size: 11pt;
              font-weight: 600;
            }
            .greeting {
              margin-bottom: 26px;
            }
            .primary {
              color: #0E3346;
            }
            .button {
              background-color: #0E3346;
              border: none;
              border-radius: 5px;
              font-family: arial;
              color: #fff;
              padding: 10px 32px;
              text-align: center;
              text-decoration: none;
              display: inline-block;
              font-size: 10pt;
              cursor: pointer;
            }
            .button:hover {
              color: #fff !important;
              text-decoration: none;
            }
            body {
              font-size: 10pt;
            }
            .flex-po {
              display: flex;
              justify-content: space-between !important;
            }
            body ul {
              list-style: none;
              padding: 0pt;
              margin-bottom: 0pt;
              line-height: 1.8;
            }
            .list-style {
              margin-left: 22px;
            }
            body ol {
              padding: 0pt;
              margin-bottom: 0pt;
              margin-left: 9pt;
              line-height: 15pt;
            }
            body ol span {
              color: #0045AC;
              cursor: poi;
            }
            .flex {
              display: flex;
            }
            .justify-between {
              justify-content: space-between;
            }
            .flex2 {
              display: flex;
              justify-content: space-between;
            }
            .logo {
              text-align: right;
              margin-bottom: 26px;
            }
            .text-right {
              text-align: right;
            }
            .logo svg {
              width: 55pt;
            }
            .vl {
              border-left: 1pt solid #CBD0D2;
              height: auto;
            }
            .main-heading {
              margin-bottom: 30pt;
            }
            .main-heading h1 {
              color: #0E3346;
              text-align: center;
              font-size: 18pt;
              font-weight: 600;
              margin: 0pt;
            }
            .main-heading2 h1 {
              color: #0E3346;
              font-size: 10pt;
              font-weight: 600;
              margin-bottom: 0pt;
            }
            .main-heading2 {
              margin-bottom: 8pt;
            }
            .sub-heading {
              color: #0E3346;
              font-style: normal;
              font-weight: 600;
              line-height: normal;
              margin-bottom: 6px;
            }
            .sub-heading2 h1 {
              color: #0E3346;
              font-style: normal;
              font-weight: 600;
              line-height: normal;
              font-size: 10pt;
            }
            .address {
              padding: 0pt;
              margin-bottom: 26px;
            }
            .contact {
              border-radius: 6pt;
              background: #F7F9FA;
              padding: 12pt 20pt;
            }
            .contact svg {
              margin-bottom: -3pt;
            }
            .main-content {
              padding: 33pt;
            }
            /* ************** TABLE ************ */
            .table-bordered {
              margin-bottom: 10px !important;
            }
            .table {
              margin-bottom: 10px !important;
            }
            table,
            th,
            td {
              border: 1pt solid black;
              border-collapse: collapse;
            }
            table tr th {
              background: rgba(14, 51, 70, 0.70) !important;
              color: #fff;
            }
            thead tr th {
              padding: 14pt 6pt !important;
            }
            tbody tr td {
              padding: 14pt 6pt !important;
            }
            .table-2 thead tr th {
              padding: 14pt 7pt !important;
            }
            .table-2 tbody tr td {
              padding: 14pt 5pt !important;
            }
            /* ************** TABLE ************ */
            .bottom-address {
              background: #F7F9FA;
              padding: 20pt;
              margin-bottom: 50px;
            }
            .bottom-content {
              background: #F7F9FA;
              padding: 16pt;
            }
            .sub-text h1 {
              color: var(--black-1, #1E2122);
              font-size: 8pt;
              font-style: normal;
              font-weight: 600;
              line-height: normal;
              margin: 0pt;
              margin-top: 6pt;
            }
            .Date-time {
              margin-top: 30pt;
            }
            .Date-time .name {
              margin-bottom: 10px;
            }
            .Date-time p {
              margin-bottom: 4pt;
            }
            .sify-service table tbody tr td:nth-child(9) {
              text-align: right !important;
            }
            .sify-service table tbody tr td:nth-child(10) {
              text-align: right !important;
            }
            .sify-service table thead tr th:nth-child(9) {
              text-align: right !important;
            }
            .sify-service table thead tr th:nth-child(10) {
              text-align: right !important;
            }
            .sign {
              margin-bottom: 60pt;
            }
            .footer {
              bottom: 0pt !important;
              width: 100%;
            }
            .container {
              position: relative;
            }
            .company-name h1 {
              font-size: 12px;
              font-weight: 500;
            }
            .company-name {
              margin-top: 55px;
            }
            .company-name p {
              font-weight: 600;
            }
            .date-text {
              font-weight: 400;
            }
            .top-address2 {
              margin-top: 40px;
            }
            .mb-10 {
              margin-bottom: 10px !important;
            }
            .mb-0 {
              margin-bottom: 0px !important;
            }
          </style>
        </head>
        <body style="display:block; clear:both; page-break-after:always;">
          <!-- ***************** PAGE 1 ************************************************** -->
          <div class="container">
            <div class="main-content">
              <div class="top-header">
                <div class="logo">
                  <svg width="55" height="29" viewBox="0 0 55 29" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <g clip-path="url(#clip0_205_25)">
                      <path
                        d="M41.3269 25.2736C39.9736 28.7547 37.6642 28.9598 35.5633 28.9961C35.1009 29.0069 34.6277 28.9879 34.1314 28.9879V25.6756C34.8385 25.71 35.5472 25.6617 36.2431 25.5318C38.2129 25.0746 38.7154 23.9243 38.3095 22.1622C38.254 21.9249 38.1857 21.6743 38.1076 21.4037C37.9056 20.7336 37.6272 19.9618 37.2773 19.0984L33.7918 10.481C33.736 10.2347 33.5872 10.0192 33.3762 9.87908C33.1653 9.73894 32.9083 9.68488 32.6584 9.72808H28.709V22.6936H24.9502V9.72962H21.7031V6.64078H24.9636C24.9549 4.87641 25.5759 3.16631 26.7161 1.81546C27.243 1.2227 27.8946 0.752784 28.6246 0.439134C29.3547 0.125484 30.1451 -0.0242038 30.9398 0.000718683C32.0502 0.0383417 33.1494 0.235067 34.2034 0.58483L33.0946 3.43327C32.4843 3.20664 31.8438 3.07066 31.1936 3.02971C30.8403 3.03128 30.4923 3.1149 30.1772 3.27393C29.8621 3.43297 29.5886 3.66301 29.3785 3.94578C28.8718 4.5835 28.6077 5.37897 28.633 6.1917C28.633 6.34003 28.6381 6.49245 28.6499 6.64078H34.7295C35.1226 6.59691 35.5192 6.68566 35.8557 6.89284C36.1922 7.10002 36.4491 7.41363 36.5852 7.78343L40.5321 17.7323L43.3918 9.7153H40.8229V6.64078H48.3919C46.0347 12.8507 42.6802 21.7955 41.3269 25.2736Z"
                        fill="#B9D300" />
                      <path d="M15.4663 22.6955V9.71617H12.8594V6.64062H19.2749V22.695L15.4663 22.6955Z" fill="#B9D300" />
                      <path
                        d="M0.0609346 21.6619L1.40241 18.68C2.47718 19.5528 3.82408 20.0251 5.21105 20.0155C6.67583 20.0155 7.41156 19.4922 7.41156 18.4544C7.41923 18.1712 7.36371 17.8899 7.24902 17.6307C7.13432 17.3715 6.9633 17.1408 6.74828 16.9553C5.96 16.3758 5.09298 15.9108 4.17322 15.5743C1.39059 14.4289 -0.000718851 12.8206 -0.000718851 10.7495C-0.0266491 10.119 0.105961 9.49199 0.385079 8.92544C0.664198 8.35889 1.08099 7.87069 1.59765 7.50512C2.79625 6.68938 4.228 6.28204 5.67859 6.34405C7.3213 6.3368 8.94195 6.72068 10.4054 7.46369L9.32128 10.374C8.34062 9.62472 7.1211 9.25327 5.88718 9.32804C4.57088 9.32804 3.91307 9.84549 3.91376 10.8804C3.92478 11.1038 3.98946 11.3213 4.10237 11.5147C4.21528 11.7081 4.37312 11.8717 4.56266 11.9918C5.43011 12.54 6.35944 12.9845 7.33142 13.3161C8.51073 13.7121 9.56489 14.4095 10.3884 15.3385C11.0216 16.1558 11.3519 17.1658 11.3235 18.1976C11.3512 18.8736 11.2143 19.5462 10.9245 20.158C10.6346 20.7699 10.2004 21.3029 9.65883 21.7115C8.54856 22.5667 7.04473 22.9959 5.1309 22.9959C4.26327 23.0194 3.39625 22.9303 2.55173 22.7309C1.68578 22.4634 0.850826 22.1051 0.0609346 21.6619Z"
                        fill="#B9D300" />
                      <path fill-rule="evenodd" clip-rule="evenodd" d="M50.624 4.41488H54.9994V0.0585938H50.624V4.41488Z"
                        fill="#B9D300" />
                    </g>
                    <defs>
                      <clipPath id="clip0_205_25">
                        <rect width="55" height="29" fill="white" />
                      </clipPath>
                    </defs>
                  </svg>
                </div>
              </div>
              <div class="top-address-details">
                <div>
                  <p>
                    Dear Team,
                  </p>
                  <div class="greeting">
                    <p class="sub-heading">Greetings from Sify!</p>
                    <p>
                      The NSE-NEW order signed details are shared below.
                    </p>
                  </div>
                </div>
              </div>
              <!-- ******** TABLE ********* -->
              <div class="table sify-service">
                <table class="table table-bordered" style="width:100%">
                  <colgroup>
                    <col width="5%">
                    <col width="10%">
                    <col width="10%">
                    <col width="20%">
                    <col width="10%">
                    <col width="12%">
                    <col width="17%">
                    <col width="16%">
                  </colgroup>
                  <thead>
                    <tr>
                     <th scope="col">
                        <span>S.No</span>
                      </th>
                      <th scope="col">
                        <span>Request Id</span>
                      </th>
                      <th scope="col">
                      <span>Customer Code</span>
                    </th>
                    <th scope="col">
                      <span>Customer Name</span>
                    </th>
                       <th scope="col">
                        <span>No.of.Links</span>
                      </th>
                      <th scope="col">
                        <span>Authorized Signatory Name</span>
                      </th>
                      <th scope="col">
                        <span>Authorized Signatory Email</span>
                      </th>
                     <th scope="col">
                        <span>Present Status</span>
                      </th>
                    
                    </tr>
                  </thead>
                 ${htmlContent}
                </table>
                <div class="Date-time">
                  <div class="name">
                    <p>Best Regards</p>
                    <p>Team One Sify</p>
                  </div>
                </div>
              </div>
              <!-- ******** TABLE ********* -->
            </div>
            <div class="bottom-content footer">
              <div class="flex2">
                <div>
                     ${currentYear} Sify Technologies Limited. All Rights Reserved.
                </div>
                <div>
                  <div>
                  </div>
                </div>
              </div>
            </div>
        </body>
        </html>`,
        attachments
      })
      console.log("completed")


      sendMailResponse = await sendMail;
      const update = await NewQuote.updateMany(
        { reqId: reqId },
        { $set: { ismailSend: true } }
      );
      console.log(update)
    }
    console.log(sendMailResponse)
    return sendMailResponse
  } catch (error) {
    return error
  }
}

exports.MODIFY_ORDER_NUMBER = async (req, res, next) => {
  console.log("++++++++++++ Entered the function Modify order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };
  try {
    console.log("++++++++++++ Configuration successful +++++++++++++++");
    const oracalDb = await oracledb.getConnection(dbConfig);
    const listOf = await NewP2PQuote.find({ status: "Order Placed",isActive: true });
    console.log(listOf.length);
    const date = new Date();
    for (let i = 0; i < listOf.length; i++) {
      const quote = await NewP2PQuote.find({ reqId: listOf[i].reqId });
      console.log("quote ::::::::: ", quote);
      let routerQuery
      let newQuery
      const quoteType = quote[0]?.quoteType;
      if (quoteType === "mergeDemerge") {
        newQuery = `SELECT DISTINCT LINK_ID, ORDER_NUMBER, ITEM, ITEM_TYPE, SCQH_ID, OPG_ATTRIBUTE42, OPG_ATTRIBUTE41, MULTI_LINK_ID 
        FROM apps.sify_online_sales_ord_det@bi2apps 
        WHERE SCQH_ID IN (${listOf[i].reqId}) AND ORDER_NUMBER IS NOT NULL
        ORDER BY SCQH_ID, ORDER_NUMBER`;
        console.log("New Query ::::::: ", newQuery);
      }else{
       newQuery = `select
        LINK_ID,
        request_id,
        NEW_OPG_ATTRIBUTE41
        from XXSIFY_OSP_ORM_ORDER_VIEW_V@bi2apps
        where new_opg_attribute98 = '${listOf[i].reqId}'`;
        console.log("New Query ::::::: ", newQuery);
      }
     
      const routerType = quote[0]?.pairDetails?.[0]?.proposedDetails?.router_type;

     let router_reqId
      if (quoteType === "addRouter") {
        router_reqId = listOf[i].reqId;
      }else if (quoteType !== "addRouter" && routerType) {
        router_reqId = listOf[i].router_reqId;
      }
      if (quoteType === "addRouter" || routerType) {
        routerQuery = `SELECT DISTINCT LINK_ID, ORDER_NUMBER, ITEM, 
        ITEM_TYPE, SCQH_ID, OPG_ATTRIBUTE42, OPG_ATTRIBUTE41, 
        MULTI_LINK_ID FROM apps.sify_online_sales_ord_det@bi2apps 
        WHERE model_type = 'OSP-P2P' AND multi_link_id IN ('L1', 'L2') AND item IN ('SAMSS-OT-INS', 'BBROUT000305','BBSWIT000260') 
        AND order_number IS NOT NULL AND SCQH_ID IN (${router_reqId}) ORDER BY SCQH_ID`;
        console.log("routerQuery::::::: ", routerQuery);
      }

      const result = await oracalDb.execute(newQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
      let routerResult
      if (routerQuery) {
        routerResult = await oracalDb.execute(routerQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
        console.log("routerResult ::::::: ", routerResult);
      }
      console.log("result ::::::: ", result);
      const data = result.rows;
      const routerData = routerResult?.rows;
      //console.log("type Of data", typeof (data));
      console.log("data :::::::::: ", JSON.stringify(data));
      //console.log("type Of routerData", typeof (routerData));
      console.log("routerData :::::::::: ", JSON.stringify(routerData));
      console.log("routerType",routerType)
      console.log("routerData.length",routerData?.length)
      console.log("quoteType",quoteType)
      if(routerType){
        if (data.length > 0 && routerData.length > 0) {
          console.log("first", data[0].REQUEST_ID)
          const pointA = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point A");
          const pointB = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point B");
  
          const routerItem_1 = routerData.find(item => item.SCQH_ID === router_reqId &&(item.ITEM === 'BBROUT000305' || item.ITEM === 'BBSWIT000260'));
          //const routerItem_2 = routerData.find(item => item.SCQH_ID === listOf[i].reqId  && item.ITEM==='BBSWIT000260' );
          const linkIdRouter_1 = routerData.find(item =>  item.SCQH_ID === router_reqId &&((item.MULTI_LINK_ID === 'L1' || item.MULTI_LINK_ID === 'L2') &&item.ITEM === 'SAMSS-OT-INS')); 
          //const linkIdRouter_2=routerData.find(  (item) =>item.SCQH_ID === listOf[i].reqId &&item.MULTI_LINK_ID === "L2" &&item.ITEM==='SAMSS-OT-INS');
          const updateData = await NewP2PQuote.findOneAndUpdate(
            { reqId: listOf[i].reqId },
            {
              $set:{
              bookingNo: data[0].REQUEST_ID,
              status: "Provisioning in Progress",
              order_provisingDate:date,
              pointAlinkId: pointA ? pointA.LINK_ID : null,
              pointBlinkId: pointB ? pointB.LINK_ID : null,
  
              routerBookingNo_1: routerItem_1 ? routerItem_1.ORDER_NUMBER : null,
              //routerBookingNo_2: routerItem_2 ? routerItem_2.ORDER_NUMBER : null,
              linkIdRouter_1:linkIdRouter_1?linkIdRouter_1.LINK_ID:null,          
              //linkIdRouter_2:linkIdRouter_2?linkIdRouter_2.LINK_ID:null, 
              }
            }
          );
          console.log("updateData :::::::::router+modify ", updateData);
        } else if (routerData.length !== 0 && quoteType === "addRouter") {
          console.log("first", routerData[0].ORDER_NUMBER)
          //const bookingNo = routerData.find(item => item.ITEM_TYPE === "PRODUCT");
          const routerItem_1 = routerData.find(item => item.SCQH_ID === listOf[i].reqId  && item.ITEM==='BBROUT000305' );
          const routerItem_2 = routerData.find(item => item.SCQH_ID === listOf[i].reqId  && item.ITEM==='BBSWIT000260' );
          const linkIdRouter_1=routerData.find(  (item) =>item.SCQH_ID === listOf[i].reqId &&item.MULTI_LINK_ID === "L1" &&item.ITEM==='SAMSS-OT-INS');
          const linkIdRouter_2=routerData.find(  (item) =>item.SCQH_ID === listOf[i].reqId &&item.MULTI_LINK_ID === "L2" &&item.ITEM==='SAMSS-OT-INS');
          const updateData = await NewP2PQuote.findOneAndUpdate(
            { reqId: listOf[i].reqId },
            {
              $set:{
             // bookingNo: bookingNo?.ORDER_NUMBER || null,
              status: "Order Implemented",
              order_implementedDate:date,
              routerBookingNo_1: routerItem_1 ? routerItem_1.ORDER_NUMBER : null,
              routerBookingNo_2: routerItem_2 ? routerItem_2.ORDER_NUMBER : null,
              linkIdRouter_1:linkIdRouter_1?linkIdRouter_1.LINK_ID:null,          
              linkIdRouter_2:linkIdRouter_2?linkIdRouter_2.LINK_ID:null, 
             }  
            }        
          );
          console.log("updateDataRouter :::::::::router ", updateData);
        }
      }else if (data.length !== 0 && quoteType === "mergeDemerge") {
        console.log("first", data[0].ORDER_NUMBER)
        const pointA = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point A");
        const pointB = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point B");
        const updateData = await NewP2PQuote.findOneAndUpdate(
          { reqId: listOf[i].reqId },
          {
            bookingNo: data[0].ORDER_NUMBER,
            status: "Provisioning in Progress",
            order_provisingDate:date,
            pointAlinkId: pointA ? pointA.LINK_ID : null,
            pointBlinkId: pointB ? pointB.LINK_ID : null,
          }
        );
        console.log("updateData :::::::::modify ", updateData);
      }else if (data.length !== 0) {
        console.log("first", data[0].REQUEST_ID)
        const pointA = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point A");
        const pointB = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point B");
        const updateData = await NewP2PQuote.findOneAndUpdate(
          { reqId: listOf[i].reqId },
          {
            bookingNo: data[0].REQUEST_ID,
            status: "Provisioning in Progress",
            order_provisingDate:date,
            pointAlinkId: pointA ? pointA.LINK_ID : null,
            pointBlinkId: pointB ? pointB.LINK_ID : null,
          }
        );
        console.log("updateData :::::::::modify ", updateData);
      }
      
    }
    return "Success"
  } catch (error) {
    return error;
  }
};
exports.ROUTERAMC_ORDER_NUMBER = async (req, res, next) => {
  console.log("++++++++++++ Entered the function Modify order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };
  try {
    console.log("++++++++++++ Configuration successful +++++++++++++++");
    const oracalDb = await oracledb.getConnection(dbConfig);
    const listOf = await RouterAmc.find({ status: "Order Placed",isActive: true });
    console.log(listOf.length);
    const date = new Date();
    for (let i = 0; i < listOf.length; i++) {
      const quote = await RouterAmc.findOne({ reqId: listOf[i].reqId });
      console.log("quote ::::::::: ", quote);
      

      const router_reqId = listOf[i].reqId;
      const  routerQuery = `
        SELECT DISTINCT LINK_ID, ORDER_NUMBER, ITEM, ITEM_TYPE, SCQH_ID, OPG_ATTRIBUTE42, OPG_ATTRIBUTE41, MULTI_LINK_ID
        FROM apps.sify_online_sales_ord_det@bi2apps WHERE SCQH_ID = '${router_reqId}' AND ORDER_NUMBER IS NOT NULL AND ITEM = 'NETWORK IS-B2B AMC' AND ITEM_TYPE ='LINK'
      `;
      console.log("routerQuery::::::: ", routerQuery);
      
      const  routerResult = await oracalDb.execute(routerQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
      console.log("routerResult ::::::: ", routerResult);
      
      const routerData = routerResult?.rows;
      //console.log("type Of routerData", typeof (routerData));
      console.log("routerData :::::::::: ", JSON.stringify(routerData));
      console.log("routerData.length",routerData?.length)
      console.log("quote.quoteType",quote.quoteType)
      //console.log("quote==",quote)
      if (routerData.length !== 0 && quote.quoteType === "routerAmc") {
        console.log("first==", routerData[0].ORDER_NUMBER)
        const updateData = await RouterAmc.findOneAndUpdate(
          { reqId: listOf[i].reqId },
          {
            $set:{
            // bookingNo: bookingNo?.ORDER_NUMBER || null,
            status: "Order Implemented",
            order_implementedDate:date,
            routerBookingNo: routerData[0].ORDER_NUMBER ? routerData[0].ORDER_NUMBER : null,
            linkIdRouter:routerData[0].LINK_ID ? routerData[0].LINK_ID:null,          
            }  
          }        
        );
        console.log("updateDataRouter :::::::::routerAMC ", updateData);
      }
    }
    return "Success"
  } catch (error) {
    return error;
  }
};
exports.MODIFY_IRDATE = async (req, res, next) => {
  console.log("++++++++++++ Entered the function Modify order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };
  try {
    console.log("++++++++++++ Configuration successful +++++++++++++++");
    const oracalDb = await oracledb.getConnection(dbConfig);
    const listOf = await NewP2PQuote.find({
      status: "Provisioning in Progress", 
      $or: [
        { irDate: { $exists: false } }, 
        { irDate: null }, 
      ]
    });
    console.log(listOf.length);
    const date = new Date();
    for (let i = 0; i < listOf.length; i++) {
      const newQuery = `select LINK_ID,
      request_id, 
      NEW_OPG_ATTRIBUTE41, 
      status,
      REQ_IR_DATE from XXSIFY_OSP_ORM_ORDER_VIEW_V@bi2apps where new_opg_attribute98 = '${listOf[i].reqId}'`;
      console.log("New Query ::::::: ", newQuery);
      const result = await oracalDb.execute(newQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
      console.log("result ::::::: ", result);
      const data = result.rows;
      console.log("type Of data", typeof (data));
      console.log("data :::::::::: ", JSON.stringify(data));
    if (data.length > 0 && data[0].REQ_IR_DATE) {  
        console.log("IrDate", data[0].REQ_IR_DATE)
        console.log("reqId", listOf[i].reqId)
       /*  const pointA = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point A");
        const pointB = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point B"); */
      const modifyIRDatas = await NewP2PQuote.findOneAndUpdate(
        { reqId: listOf[i].reqId },
        {
          irDate: data[0].REQ_IR_DATE,
          status: "Order Implemented",
          order_implementedDate:date,
        }
      );
        console.log("modifyIRDatas ::::::::: ", modifyIRDatas);
      }
    }
    return "Success"
  } catch (error) {
    return error;
  }
};
exports.NEW_IRDATE = async (req, res, next) => {
  console.log("++++++++++++ Entered the function Modify order number +++++++++++++++");
  const dbConfig = {
    user: process.env.ORACAL_USERNAME,
    password: process.env.ORACAL_PASSWORD,
    connectString: process.env.ORACAL_CONNECTIONSTRING,
  };
  try {
  
    console.log("++++++++++++ Configuration successful +++++++++++++++");
    const oracalDb = await oracledb.getConnection(dbConfig);
    const listOf = await NewQuote.find({
      status: "Provisioning in Progress", 
      $or: [
        { irDate: { $exists: false } }, 
        { irDate: null }, 
      ]
    });
    console.log(listOf.length);
    const date = new Date();
    for (let i = 0; i < listOf.length; i++) {
      const newQuery = `select booked_date,
       IR_date, 
       ordered_date, 
       order_header_status from apps.xxsify_order_details_vw@bi2apps  where order_number = '${listOf[i].leasedLineBookingNo}'`;
      console.log("New Query ::::::: ", newQuery);
      const result = await oracalDb.execute(newQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT });
      console.log("result ::::::: ", result);
      const data = result.rows;
      console.log("type Of data", typeof (data));
      console.log("data :::::::::: ", JSON.stringify(data));
      if (data.length > 0 && data[0].IR_DATE) {  
        console.log("IrDate", data[0].IR_DATE)
        console.log("reqId", listOf[i].reqId)
       /*  const pointA = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point A");
        const pointB = data.find(item => item.NEW_OPG_ATTRIBUTE41 === "Point B"); */
      const newIRDatas = await NewQuote.findOneAndUpdate(
        { reqId: listOf[i].reqId },
        {
          irDate: data[0].IR_DATE,
          status: "Order Implemented",
          order_implementedDate:date,
        }
      );
        console.log("newIRDatas ::::::::: ", newIRDatas);
      }
    }
    return "Success"
  } catch (error) {
    return error;
  }
};





// exports.MODIFY_ORDER_NUMBER = async (req, res, next) => {
//   console.log("++++++++++++ Entered the function order number +++++++++++++++");

//   const dbConfig = {
//     user: process.env.ORACAL_USERNAME,
//     password: process.env.ORACAL_PASSWORD,
//     connectString: process.env.ORACAL_CONNECTIONSTRING,
//   };

//   try {
//     console.log("++++++++++++ Configuration successful +++++++++++++++");
//     const oracalDb = await oracledb.getConnection(dbConfig);
//     const listOf = await NewP2PQuote.find({ status: "Order Placed" });
//     console.log(listOf.length);
//     const scqhIdValues = listOf.map(value => `'${value.reqId}'`).join(", ");
//     console.log(scqhIdValues)

//     const leasedLineBookingNo = `
//     SELECT DISTINCT 
//         LINK_ID, 
//         ORDER_NUMBER, 
//         ITEM, 
//         ITEM_TYPE,
//         MULTI_LINK_ID,
//         SCQH_ID, 
//         OPG_ATTRIBUTE42, 
//         OPG_ATTRIBUTE41 
//     FROM 
//         apps.sify_online_sales_ord_det@bi2apps 
//     WHERE 
//         model_type = 'OSP-P2P' 
//         AND item IN ('OTHER-ISP') 
//         AND order_number IS NOT NULL 
//         AND SCQH_ID IN (${scqhIdValues})
//     ORDER BY 
//         SCQH_ID
// `;
//     let queries = [leasedLineBookingNo]

//     const [data] = await Promise.all(
//       queries.map(query => oracalDb.execute(query, [], { outFormat: oracledb.OUT_FORMAT_OBJECT }))
//     ).then(results => results.map(result => result.rows));

//     for (let i = 0; i < listOf.length; i++) {
//       const reqId = listOf[i].reqId;
//       console.log(reqId);
    

//       const leasedItem = data.find(item => item.SCQH_ID === reqId);
//       const pointALink = data.find(
//         (item) =>
//           item.SCQH_ID === reqId &&
//           item.ITEM === "OTHER-ISP" &&
//           item.ITEM_TYPE === "LINK" &&
//           item.OPG_ATTRIBUTE41 === "Point A"
//       );
//       console.log("PointALink",pointALink)
      
//       const pointBLink = data.find(
//         (item) =>
//           item.SCQH_ID === reqId &&
//           item.ITEM === "OTHER-ISP" &&
//           item.ITEM_TYPE === "LINK" &&
//           item.OPG_ATTRIBUTE41 === "Point B"
//       );
//       console.log("PointALink",pointBLink)


//       const updateData = {
//         bookingNo: leasedItem ? leasedItem.ORDER_NUMBER : null,
//         pointAlinkId:pointALink?pointALink.LINK_ID:null,
//         pointBlinkId:pointBLink?pointBLink.LINK_ID:null
//       };
    
//       await NewP2PQuote.findOneAndUpdate({ reqId }, updateData, { new: true });
    
//       const updatedQuote = await NewP2PQuote.findOne({ reqId });
    
//       if (updatedQuote &&
//           updatedQuote.bookingNo) {
//         await NewP2PQuote.findOneAndUpdate({ reqId }, { status: "Order Completed" });
//         console.log("Order Completed for reqId:", reqId);
//       }
//     }
    
//     return "Success"
//   } catch (error) {
//     return error;
//   }
// };