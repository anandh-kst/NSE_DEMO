const logger = require("../config/winston");
//const { networkDB, db } = require("../db_config");
//const Quote = require("../model/quote");
const { PDFDocument } = require('pdf-lib');
const fs = require('fs');
const errorMail = require("./p2pQuotes");
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const Common = require("../common");
const axios = require("axios");
const https = require("https");
const OracleDB = require("oracledb");
const appRootPath = require("app-root-path");
const crypto = require("crypto");
const moment = require("moment");
const httpsAgent = new https.Agent({
  rejectUnauthorized: false,
});

async function insertFileAttachment(oracalDb, reqId, pdfData, fileName) {
  const newReqId = await networkDB.collection('reqids').findOneAndUpdate(
    { id: "file_id" }, // The filter: identifies the document to update
    { $inc: { reqId: 1 } },
    { returnDocument: 'before' }
  );
  console.log(newReqId)
  console.log(oracalDb, reqId, pdfData, "yessss")
  const currentDate = moment().format("DD-MM-YY");
  console.log(currentDate)
  const bindParams = {
    FILE_ID: newReqId.reqId,
    CREATE_ON: currentDate,
    FILE_CONTENT: pdfData,
    BS_ID: reqId,
    FILE_NAME: `${fileName}-${newReqId.reqId}`,
    FILE_EXTENSION: "pdf",
    FILE_CONTENT_TYPE: "application/pdf",
  };
  console.log(bindParams, "its bindPArar")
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
}

async function increasePdfSize(inputPath) {
  const pdfBytes = fs.readFileSync(inputPath);
  const pdfDoc = await PDFDocument.load(pdfBytes);

  const modifiedPdfBytes = await pdfDoc.save();
  const result = Buffer.from(modifiedPdfBytes, 'base64')

  return result
}
const generateSiteCode = async (city) => {
  const autoCode = crypto.randomBytes(4).toString("hex");
  let siteCode = city.toUpperCase() + "-" + autoCode.toUpperCase();
  return siteCode;
};
const postAddressToERP = async (orgId, data, type) => {
  const SITE_CODE = await generateSiteCode(data.city);
  console.log(SITE_CODE);
  console.log(data);
  let postData = {
    ACCOUNT_NUMBER: data.ebsAccountNo,
    SITE_CODE: SITE_CODE,
    ADDRESS1: data.address1,
    ADDRESS2: data.address2 ? data.address2 : "-",
    ADDRESS3: "-",
    ADDRESS4: data.remarks || "",
    CITY: data.city,
    STATE: data.state,
    POSTAL_CODE: data.pincode || data.pinCode,
    SITE_USE_CODE: type,
    ORG_ID: orgId,
    GST_NO: data.gstNo || "UNREGISTERED",
    COUNTRY_CODE: "IN",
  };
  console.log(postData);
  const postAddress = await axios({
    method: "post",
    url: process.env.CREATE_ADDRESS,
    headers: {
      apikey: process.env.POSTERP_KEY,
      username: process.env.TO_GET_ERP_ADDRESS_USERNAME,
      password: process.env.TO_GET_ERP_ADDRESS_PASSWORD,
      "Content-Type": "application/json",
    },
    httpsAgent,
    data: postData,
  });
  console.log(postAddress.data)
  if (postAddress.data.MATCHING) {
    return { ...postAddress.data.MATCHING[0] };
  } else {
    return { ...postAddress.data, SITE_CODE };
  }
  // if (postAddress.data.STATUS !== "S") throw "Third Party API Error";
};

const removeQuotes = (str) => {
  return str ? str.replace(/['"]/g, '') : str
}

exports.post_new_connection = async (req, res, next) => {
  try {
    const body = req.body;
    const { reqId, newConnectionA, contactPersonDetails, newConnectionB, customerName, ebsAccountNo, linkId } = body;
    if (reqId === 0) {
      const { reqId } = await networkDB.collection("reqids").findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
      const shipToA = {
        address1: removeQuotes(newConnectionA.address1),
        address2: removeQuotes(newConnectionA.address2) || "-",
        address3: removeQuotes(newConnectionA.address3) || "-",
        city: newConnectionA.city,
        state: newConnectionA.state,
        pincode: newConnectionA.pinCode || newConnectionA.pincode,
        gstNo: newConnectionA.gstNo,
        siteCode: newConnectionA.siteCode,
        ebsAccountNo: ebsAccountNo,
      };
      const shipToERP = await postAddressToERP("82", shipToA, "SHIP_TO");
      const data = {
        ...newConnectionA,
        address1: removeQuotes(newConnectionA.address1),
        address2: removeQuotes(newConnectionA.address2) || "-",
        address3: removeQuotes(newConnectionA.address3) || "-",
        shipTo: shipToERP.SITE_USE_ID,
        siteCode: shipToERP.SITE_CODE
      }

      const quote = new Quote({
        reqId, newConnectionA: data, contactPersonDetails, pageTracker: "NewConnectionB", customerName, ebsAccountNo, linkId
      })
      const result = await quote.save();
      if (!result) {
        throw "Failed to insert";
      }
      const reqiddetailslogs = await networkDB.collection("reqiddetailslogs").insertOne({
        reqId: reqId,
        customerCode: ebsAccountNo,
        customerName: customerName,
        product: "NSE",
        sub_product: "Migrate",
        createdAt: new Date(),
      })
      logger.info(`${req.path} -- ${req.method} -- Success`);
      res.send({ status: "Success", reqId })
    } else if (reqId !== 0) {
      if (newConnectionA) {
        let updateDetails = {
          $set: {
            'newConnectionA.address1': body.newConnectionA.address1,
            'newConnectionA.address2': body.newConnectionA.address2 || "-",
            'newConnectionA.address3': body.newConnectionA.address3 || "-",
            'newConnectionA.city': body.newConnectionA.city,
            'newConnectionA.state': body.newConnectionA.state,
            'newConnectionA.gstNo': body.newConnectionA.gstNo,
            'newConnectionA.pincode': body.newConnectionA.pinCode || body.newConnectionA.pincode,
          },
          pageTracker: "NewConnectionB"
        };

        const updateData = await Quote.findOneAndUpdate({ reqId }, updateDetails);

        if (!updateData) {
          throw "reqId Not Found";
        }
      } else {
        const shipTo = {
          address1: removeQuotes(newConnectionB.address1),
          address2: removeQuotes(newConnectionB.address2) || "-",
          address3: removeQuotes(newConnectionB.address3) || "-",
          city: newConnectionB.city,
          state: newConnectionB.state,
          pincode: newConnectionB.pinCode || newConnectionB.pincode,
          gstNo: newConnectionB.gstNo,
          ebsAccountNo: ebsAccountNo,
        };
        const shipToERP = await postAddressToERP("82", shipTo, "SHIP_TO");
        console.log(shipToERP, "12345")
        const data = {
          ...newConnectionB,
          address1: removeQuotes(newConnectionB.address1),
          address2: removeQuotes(newConnectionB.address2) || "-",
          address3: removeQuotes(newConnectionB.address3) || "-",
          gstNo: newConnectionB.gstNo ? newConnectionB.gstNo : "UNREGISTERED",
          shipTo: shipToERP.SITE_USE_ID,
          siteCode: shipToERP.SITE_CODE
        }

        let updateDetails = { ...body, newConnectionB: data, pageTracker: "Bandwidth" }
        const updateData = await Quote.findOneAndUpdate({ reqId }, updateDetails)
        if (!updateData) {
          throw "reqId Not Found";
        }
      }
      logger.info(`${req.path} -- ${req.method} -- Success`);
      res.send({ status: "Success", reqId })
    } else {
      throw "Data Missing";
    }
  } catch (error) {
    next(error);
  }
};
exports.delete_new_connection = async (req, res, next) => {
  const { reqId } = req.body;
  try {
    if (!reqId) {
      throw "Missing Credential";
    }
    const result = await Quote.findOneAndUpdate(
      {
        reqId
      },
      { isActive: false }
    );

    if (!result) {
      throw "No Data";
    }
    res.send({
      status: "Success",
    });
  } catch (error) {
    next(error);
  }
};
exports.get_bandwidth_details = async (req, res, next) => {
  try {
    const bandwidthData = await db.collection("ispdetails").find({}, { projection: { _id: 0 } }).toArray();
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: bandwidthData })
  } catch (error) {
    next(error);
  }
}
exports.post_bandwidth_details = async (req, res, next) => {
  const { reqId, bandwidthDetails } = req.body;
  try {
    const quote = await Quote.findOne({ reqId })
    if (!quote) throw "Incorrect reqId"
    const bandwidthData = await Quote.findOneAndUpdate({ reqId }, { bandwidthDetails, pageTracker: "Technical" })
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: "Bandwidth details updated" })
  } catch (error) {
    next(error);
  }
}
// exports.post_technical_details = async (req, res, next) => {
//   const { reqId, technicalDetails, poDetails, billingAddressA, billingAddressB } = req.body;
//   //if(parseInt(poDetails.arc)< 20000 || parseInt(poDetails.arc)> 1500000 )res.send({status:"Error",message:"Enter arc value is within the range of 20,000 to 1,500,000"})
//   try {
//     const quote = await Quote.findOne({ reqId })
//     if (!quote) throw "Incorrect reqId"
//     const billTo = {
//       address1: billingAddressA.address1,
//       address2: billingAddressA.address2,
//       address3: billingAddressA.address3,
//       city: billingAddressA.city,
//       state: billingAddressA.state,
//       pincode: billingAddressA.pinCode || billingAddressA.pincode,
//       gstNo: billingAddressA.gstNo,
//       ebsAccountNo: quote.ebsAccountNo,
//     };
//     const billToERP = await postAddressToERP("82", billTo, "BILL_TO");
//     const billingAddressADetails = {
//       ...billingAddressA,
//       billTo: billToERP.SITE_USE_ID,
//       siteCode: billToERP.siteCode
//     }
//     const billingAddressBDetails = {
//       ...billingAddressB,
//       billTo: billToERP.SITE_USE_ID,
//       siteCode: billToERP.siteCode
//     }

//     const technicalData = await Quote.findOneAndUpdate({ reqId }, { billingAddressA: billingAddressADetails, billingAddressB: billingAddressBDetails, technicalDetails, pageTracker: "Technical", poDetails })
//     console.log("completed Technical data")
//     const data = await Common.post_erp_order(reqId)
//     console.log("data", data)
//     const erppayload = await Quote.findOneAndUpdate({ reqId: reqId, status: "DRAFT" }, {
//       status: "Order Submitted"
//     })
//     let apikey = process.env.POSTERP_KEY

//     let config = {
//       headers: {
//         apikey: apikey,
//       },
//     };
//     const postERP = await axios.post(`${process.env.POSTERP_URL}`, data, config, { httpsAgent })
//     console.log(postERP.data, "errorrrrrrrrr12")
//     const erppayResponse = await Quote.findOneAndUpdate({ reqId: reqId }, {
//       status: "Order Placed", orderRefNo: `OSPNSE-${reqId}`
//     })
//     const dbConfig = {
//       user: process.env.ORACAL_USERNAME,
//       password: process.env.ORACAL_PASSWORD,
//       connectString: process.env.ORACAL_CONNECTIONSTRING,
//     };

//     const oracalDb = await OracleDB.getConnection(dbConfig);
//     if (postERP.data.STATUS === 'S') {
//       console.log("Order Placed...")
//       const pdfDataPo = await increasePdfSize(`${appRootPath}/uploads/po/${reqId}.pdf`);
//       const pdfDataCAF = await increasePdfSize(`${appRootPath}/uploads/caf/${reqId}.pdf`);
//       const poUpload = await insertFileAttachment(oracalDb, reqId, pdfDataPo, "NSE-PO");
//       const cafUpload = await insertFileAttachment(oracalDb, reqId, pdfDataCAF, "NSE-CAF");
//       logger.info(`${req.path} -- ${req.method} -- Success`);
//       res.send({
//         status: "Success", message: `We have received your Migrate Request ID - ${reqId} for ${quote.customerName}: ${quote.ebsAccountNo}
//           We will keep you updated using the contact information you submitted.`});
//     }
//   } catch (error) {
//     console.log("errorrrrrrrrr", error)
//     next(error);
//   }
// }
exports.get_technical_details = async (req, res, next) => {
  const { ebsAccountNo, linkId } = req.body

  try {

    const bandwidthData = await db.collection("memberlinks").find({ customerCode: parseInt(ebsAccountNo), sifyLinkIdManagedServices: parseInt(linkId) }, { projection: { _id: 0 } }).toArray();
    const condition = await db.collection("conditions").find({ name: "p2p-migrate" }, { projection: { _id: 0 } }).toArray();
    console.log(bandwidthData)
    if (bandwidthData.length == 0) throw "No data found..."
    const sendData = {
      tmCode: bandwidthData[0].tmCode,
      telcoId: bandwidthData[0].telcoCircuitIdLastmile,
      tapIp: bandwidthData[0].tapIp,
      scenario: bandwidthData[0].scenario,
      arcMin: condition[0].min,
      arcMax: condition[0].max
    }
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: sendData })
  } catch (error) {
    next(error);
  }
}
exports.post_billing_address = async (req, res, next) => {
  const { reqId, billingAddressA, billingAddressB } = req.body;
  try {
    const quote = await Quote.findOne({ reqId })
    if (!quote) throw "Incorrect reqId"
    const billingAddress = await Quote.findOneAndUpdate({ reqId }, { billingAddressA, billingAddressB, pageTracker: "Billing" })
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "Success", data: "Billing details updated" })
  } catch (error) {
    next(error);
  }
}
exports.post_document = async (req, res, next) => {
  const { reqId } = req.body;
  async function mergePDFBuffers(pdfBuffers) {
    const mergedPdf = await PDFDocument.create();
    for (const pdfBuffer of pdfBuffers) {
      const pdfDoc = await PDFDocument.load(pdfBuffer);
      const copiedPages = await mergedPdf.copyPages(pdfDoc, pdfDoc.getPageIndices());
      copiedPages.forEach(page => mergedPdf.addPage(page));
    }
    return await mergedPdf.save();
  }
  try {

    const quote = await Quote.findOne({ reqId })
    if (!quote) throw "Incorrect reqId"
    const pdfBuffers = req.files.map(file => file.buffer);
    const mergedPdfBuffer = await mergePDFBuffers(pdfBuffers);
    const mergedPdfDoc = await PDFDocument.load(mergedPdfBuffer);
    const pdfBytes = await mergedPdfDoc.save();
    fs.writeFileSync(`./uploads/${reqId}.pdf`, pdfBytes);
    //const fileName=`${process.env.APP_PATH}/uploads/${reqId}.pdf`
    //const fileUpload=await Quote.findOneAndUpdate({reqId},{poAndCafDoc:fileName})
    logger.info(`${req.path} -- ${req.method} -- Success`);
    res.send({ status: "success", data: "pdf saved successfully" });
  } catch (error) {
    next(error);
  }
}
exports.erp = async (req, res, next) => {
  const { reqId } = req.body;
  try {
    const data = await Common.post_erp_order(reqId)
    const erppayload = await Quote.findOneAndUpdate({ reqId: req.body.reqId }, {
      erpPayload: data, status: "Order Submitted", orderedDate: Date.now()
    })
    let apikey = process.env.POSTERP_KEY

    let config = {
      headers: {
        apikey: apikey,
      },
    };
    const postERP = await axios.post(`${process.env.POSTERP_URL}`, data, config, { httpsAgent })
    const erppayResponse = await Quote.findOneAndUpdate({ reqId: req.body.reqId }, {
      erpResponse: postERP.data, status: "Order Placed"
    })
    const dbConfig = {
      user: process.env.ORACAL_USERNAME,
      password: process.env.ORACAL_PASSWORD,
      connectString: process.env.ORACAL_CONNECTIONSTRING,
    };

    const oracalDb = await OracleDB.getConnection(dbConfig);
    if (postERP.data.STATUS === 'S') {
      console.log("Order Placed...")
      const pdfDataPo = await increasePdfSize(`${appRootPath}/uploads/po/${reqId}.pdf`);
      const pdfDataCAF = await increasePdfSize(`${appRootPath}/uploads/caf/${reqId}.pdf`);
      const poUpload = await insertFileAttachment(oracalDb, reqId, pdfDataPo, "NSE-PO");
      const cafUpload = await insertFileAttachment(oracalDb, reqId, pdfDataCAF, "NSE-CAF");
      logger.info(`${req.path} -- ${req.method} -- Success`);
      res.send({ status: "Success" });
    }
  } catch (error) {
    next(error)
  }
}
exports.post_technical_details = async (req, res, next) => {
  const { reqId, technicalDetails, poDetails, billingAddressA, billingAddressB } = req.body;
  try {

    const condition = await db.collection("conditions").find({ name: "p2p-migrate" }, { projection: { _id: 0 } }).toArray();
    if (parseInt(poDetails.arc) < condition[0].min || parseInt(poDetails.arc) > condition[0].max) throw `Enter arc value is within the range of ${condition[0].min} to ${condition[0].max}`
    const quote = await Quote.findOne({ reqId });
    if (!quote) throw "Incorrect reqId";

    const billTo = {
      address1: removeQuotes(billingAddressA.address1),
      address2: removeQuotes(billingAddressA.address2) || "-",
      address3: removeQuotes(billingAddressA.address3) || "-",
      city: billingAddressA.city,
      state: billingAddressA.state,
      pincode: billingAddressA.pinCode || billingAddressA.pincode,
      gstNo: billingAddressA.gstNo ? billingAddressA.gstNo : "UNREGISTERED",
      ebsAccountNo: quote.ebsAccountNo,
    };

    const billToERP = await postAddressToERP("82", billTo, "BILL_TO");
    const billingAddressADetails = { ...billingAddressA, address1: removeQuotes(billingAddressA.address1), address2: removeQuotes(billingAddressA.address2) || "-", address3: removeQuotes(billingAddressA.address3) || "-", billTo: billToERP.SITE_USE_ID, siteCode: billToERP.SITE_CODE, gstNo: billingAddressA.gstNo ? billingAddressA.gstNo : "UNREGISTERED" };
    const billingAddressBDetails = { ...billingAddressB, address1: removeQuotes(billingAddressA.address1), address2: removeQuotes(billingAddressA.address2) || "-", address3: removeQuotes(billingAddressA.address3) || "-", billTo: billToERP.SITE_USE_ID, siteCode: billToERP.SITE_CODE, gstNo: billingAddressB.gstNo ? billingAddressA.gstNo : "UNREGISTERED" };

    if (!poDetails.otc) {
      poDetails.otc = 0
    }

    await Quote.findOneAndUpdate({ reqId }, { billingAddressA: billingAddressADetails, billingAddressB: billingAddressBDetails, technicalDetails, pageTracker: "Technical", poDetails });

    console.log("Completed Technical data");

    const erppayload = await Quote.findOneAndUpdate({ reqId: reqId, status: "DRAFT" }, { status: "Order Submitted" }, { new: true });
    const getQuote = await Quote.findOne({ reqId: reqId })

    if (getQuote?.status === 'Order Submitted') {
      const data = await Common.post_erp_order(reqId);
      const erpPush = await db.collection("erporderjsons").insertOne({
        reqId: reqId,
        product: "NSE-MIGRATE",
        erpJson: data
      });
      console.log(erpPush)
      console.log("Data", data);
      const apikey = process.env.POSTERP_KEY;
      const config = { headers: { apikey } };
      const postERP = await axios.post(`${process.env.POSTERP_URL}`, data, config, { httpsAgent });
      console.log(postERP.data, "Errorrrrrrrrr12");

      if (postERP.data.STATUS === 'S') {
        await Quote.findOneAndUpdate({ reqId: reqId }, { status: "Order Placed", orderRefNo: `OSPNSE-${reqId}` }, { new: true });
      }
    }
    const dbConfig = {
      user: process.env.ORACAL_USERNAME,
      password: process.env.ORACAL_PASSWORD,
      connectString: process.env.ORACAL_CONNECTIONSTRING,
    };

    const oracalDb = await OracleDB.getConnection(dbConfig);

    const uploadFile = async (filePath, fileType, fieldName) => {
      const pdfData = await increasePdfSize(filePath);
      const upload = await insertFileAttachment(oracalDb, reqId, pdfData, fileType);
      if (upload.rowsAffected === 1) {
        await Quote.findOneAndUpdate({ reqId: reqId }, { [fieldName]: true }, { new: true });
      }
    };

    if (!getQuote?.isPo) await uploadFile(`${appRootPath}/uploads/po/${reqId}.pdf`, "NSE-PO", "isPo");
    if (!getQuote?.isCaf) await uploadFile(`${appRootPath}/uploads/caf/${reqId}.pdf`, "NSE-CAF", "isCaf");
    const getFinalQuote = await Quote.findOne({ reqId: reqId })

    if (getFinalQuote.isPo && getFinalQuote.isCaf && getFinalQuote.orderRefNo) {
      res.send({
        status: "Success",
        message: `We have received your Migrate Request ID - ${reqId} for ${quote.customerName}: ${quote.ebsAccountNo}. We will keep you updated using the contact information you submitted.`,
      });
    } else {
      throw "Something Went Wrong"
    }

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
    res.status(200).json({
      status: "Error",
      message: "Temporary service outage. Please try again later.",
    });
  }
};
exports.order_submitted_details = async (req, res, next) => {
  const { reqId } = req.body;
  try {


    const getQuote = await Quote.findOne({ reqId: reqId })

    if (getQuote?.status === 'Order Submitted') {
      const data = await Common.post_erp_order(reqId);
      console.log("Data", data);
      const apikey = process.env.POSTERP_KEY;
      const config = { headers: { apikey } };
      const postERP = await axios.post(`${process.env.POSTERP_URL}`, data, config, { httpsAgent });
      console.log(postERP.data, "Errorrrrrrrrr12");

      if (postERP.data.STATUS === 'S') {
        await Quote.findOneAndUpdate({ reqId: reqId }, { status: "Order Placed", orderRefNo: `OSPNSE-${reqId}` }, { new: true });
      }
    }
    const dbConfig = {
      user: process.env.ORACAL_USERNAME,
      password: process.env.ORACAL_PASSWORD,
      connectString: process.env.ORACAL_CONNECTIONSTRING,
    };

    const oracalDb = await OracleDB.getConnection(dbConfig);

    const uploadFile = async (filePath, fileType, fieldName) => {
      const pdfData = await increasePdfSize(filePath);
      const upload = await insertFileAttachment(oracalDb, reqId, pdfData, fileType);
      if (upload.rowsAffected === 1) {
        await Quote.findOneAndUpdate({ reqId: reqId }, { [fieldName]: true }, { new: true });
      }
    };

    if (!getQuote?.isPo) await uploadFile(`${appRootPath}/uploads/po/${reqId}.pdf`, "NSE-PO", "isPo");
    if (!getQuote?.isCaf) await uploadFile(`${appRootPath}/uploads/caf/${reqId}.pdf`, "NSE-CAF", "isCaf");
    const getFinalQuote = await Quote.findOne({ reqId: reqId })

    if (getFinalQuote.isPo && getFinalQuote.isCaf && getFinalQuote.orderRefNo) {
      res.send({
        status: "Success",
        message: `We have received your Migrate Request ID - ${reqId} for ${quote.customerName}: ${quote.ebsAccountNo}. We will keep you updated using the contact information you submitted.`,
      });
    } else {
      throw "Something Went Wrong"
    }
    res.send({ status: "Success", data: quote })
  } catch (error) {
    next(error)
  }

}