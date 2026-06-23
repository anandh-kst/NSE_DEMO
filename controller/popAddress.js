
//const newP2PQuote = require("../model/newP2PQuote");
//const nseErrLog = require("../model/nseErrLog");
const common = require("../newCommon");
const errorMail = require("./p2pQuotes");
const addRouter = require("./addRouter");
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const mongoose = require('mongoose');
const newp2pQuotescontroller = require("../controller/newP2PQuotes");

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
        "pairDetails.$[].proposedDetails.pointB.shipAddress82": shipAddress82,
      },
    }
  );
  return { shipToId: shipTo, sitecode };
};

const uploadDirectory = path.resolve("uploads/pop/");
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
const upload = multer({ storage: storage });
exports.uploadDocuments = [
  upload.fields([
    { name: "P2PLinksPODocument", maxCount: 1 },
    { name: "P2PLinksCAFDocument", maxCount: 1 },
    /*  { name: "ManagedNOC_PODocument", maxCount: 1 },
     { name: "ManagedNOC_CAFDocument", maxCount: 1 }, */
  ]),
  async function (req, res) {
    try {
      const refId = req.params.refId;
      const {
        //refId,
        P2PLinksPODocumentSize,
        P2PLinksCAFDocumentSize,
        /*  ManagedNOC_PODocumentSize,
         ManagedNOC_CAFDocumentSize, */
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
            /*  case "ManagedNOC_PODocument":
               if (!updatedPoDeatils.managedNoc) updatedPoDeatils.managedNoc = {};
               updatedPoDeatils.managedNoc.poDocument = fileName;
               updatedPoDeatils.managedNoc.poDocumentSize = ManagedNOC_PODocumentSize;
               break;
             case "ManagedNOC_CAFDocument":
               if (!updatedPoDeatils.managedNoc) updatedPoDeatils.managedNoc = {};
               updatedPoDeatils.managedNoc.cafDocument = fileName;
               updatedPoDeatils.managedNoc.cafDocumentSize = ManagedNOC_CAFDocumentSize;
               break; */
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

      /*  case "ManagedNOCpo":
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
         break; */

      default:
        return res.status(200).json({ error: "Invalid document category." });
    }

    await NewP2PQuote.updateOne({ _id: refId }, { $unset: updatedFields });

    const deleteFile = (filePath) => {
      if (filePath) {
        const fullPath = path.join(__dirname, "../uploads/pop", path.basename(filePath));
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

exports.getPricing = async (req, res) => {
  try {
    const { provider, bandwidth, distance } = req.body;

    if (!provider || !bandwidth || !distance) {
      return res.status(200).json({ error: "Missing required fields" });
    }

    const priceDoc = await db.collection("newprice").findOne({
      provider,
      bandwidth,
      distanceFrom: { $lte: distance },
      distanceTo: { $gte: distance },
    });

    if (!priceDoc) {
      return res.status(200).json({ status: "Error", message: "Temporary service outage. Please try again later", });
    }

    res.json({
      provider: priceDoc.provider,
      bandwidth: priceDoc.bandwidth,
      distance,
      otc: priceDoc.popotc || 0,
      arc: priceDoc.arc || 0,
    });
  } catch (error) {
    console.error("Error fetching pricing details:", error);
    res.status(200).json({ error: "Internal server error" });
  }
};
exports.postpopAddress = async (req, res, next) => {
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
    pointALinkId,
  } = req.body;

  try {
    if (!pairDetails || !Array.isArray(pairDetails)) {
      return res.status(200).json({
        status: "Error",
        message: "pairDetails is required and must be an array",
      });
    }

    const noOfLink = pairDetails.length === 1 ? "single" : "dual";

    let totalOtc = 0;
    let totalArc = 0;

    const isSpecialAccount = ebsAccountNo === "647190";

    pairDetails.forEach((pair) => {
      if (pair.pricingDetails && pair.pricingDetails.pointB) {
        if (isSpecialAccount) {
          pair.pricingDetails.pointB.otc = 0;
          pair.pricingDetails.pointB.arc = 2;
        }
        /* totalOtc += pair.pricingDetails.pointB.otc || 0;
        //totalArc += pair.pricingDetails.pointB.arc || 0;
        totalArc += pair.currentDetails.existingArc * 2 || 0; */
        totalOtc += parseInt(pair.pricingDetails.pointB.otc) || 0;
        totalArc +=
          (parseInt(pair.currentDetails.existingArc) || 0) +
          (parseInt(pair.currentDetails.existing_BArc) || 0);
      }
      const arcA = parseInt(pair.currentDetails.existingArc) || 0;
      const arcB = parseInt(pair.currentDetails.existing_BArc) || 0;
      console.log("GSDGDSG", arcA, arcB);
      if (arcA !== arcB) {
        return res.status(200).json({
          status: "Error",
          message: "Existing PointA Arc and Existing PointB Arc must be same",
        });
      }
    });
    /* if (!isSpecialAccount) {
      if (totalOtc < 2000 || totalOtc > 10000) {
        return res.status(200).json({
        status: "Error",
        message: "Total OTC must be between 2,000 and 10,000.",
        });
    }
    if (totalArc < 10000 || totalArc > 3600000) {
        return res.status(200).json({
        status: "Error",
        message: "Total ARC must be between 10,000 and 3,600,000.",
        });
    }  
   } */

    const provider = pairDetails[0]?.proposedDetails?.provider
    const postData = pairDetails.map((pair) => {
      const arcAmount = pair.pricingDetails?.pointB?.arc || 0;
      const arcSplit = arcAmount / 2;
      return {
        ...pair,
        billingPattern: provider === "MTNL" || provider === "BSNL"
          ? "Annual in Advance"
          : "Quarterly in Advance",
        provisionType: "Shifting",
        /* pricingDetails: {
          ...pair.pricingDetails,
          pointA: {
            ...pair.pricingDetails?.pointA,
            arc: arcAmount,
            otc: 0
          },
          pointB: {
            ...pair.pricingDetails?.pointB,
            arc: arcAmount,
          },
        }, */
        proposedDetails: {
          ...pair.proposedDetails,
          pointB: {
            ...pair.proposedDetails?.pointB,
            gstnNo: pair.currentDetails?.pointB?.shippingAddress?.gstnNo
          }
        },
        pricingDetails: {
          ...pair.pricingDetails,
          pointA: {
            ...pair.pricingDetails?.pointA,
            arc: pair.currentDetails?.existingArc,
            otc: 0
          },
          pointB: {
            ...pair.pricingDetails?.pointB,
            arc: pair.currentDetails?.existing_BArc,
          },
        },
      };
    });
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
        pairDetails: postData,
        totalOtc,
        totalArc,
        totalPrice: totalOtc + totalArc,
        total_stl_Price: totalOtc + totalArc,
        total_sdsl_Price: 0,
        quoteType: quoteType || "popAddress",
        pageTracker: pageTracker || "popAddress",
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
        sub_product: "Shift POP",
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
        return res.status(200).json({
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
            pairDetails: postData,
            totalOtc,
            totalArc,
            totalPrice: totalOtc + totalArc,
            total_stl_Price: totalOtc + totalArc,
            total_sdsl_Price: 0,
            quoteType: quoteType || "popAddress",
            pageTracker: pageTracker || "popAddress",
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
const billAdressFind = async (req, reqId, ebsAccountNo, linkId, res) => {
  console.log("Function invoked with params:", { reqId, ebsAccountNo, linkId });
  try {
    /* const { ebsAccountNo, linkId, reqId } = req.body; */
    const quote = await NewP2PQuote.findOne({ reqId });
    const shipData = await erpAddressb(
      req,
      quote.pairDetails[0].proposedDetails.pointB,
      quote.ebsAccountNo,
      reqId
    );
    console.log("shiperpData", shipData);

    /* let shipAddress82 = {
      address:quote.pairDetails[0].currentDetails.pointB.shippingAddress.address,
      address1:quote.pairDetails[0].currentDetails.pointB.shippingAddress.address1,
      address2:quote.pairDetails[0].currentDetails.pointB.shippingAddress.address2,
      address3:quote.pairDetails[0].currentDetails.pointB.shippingAddress.address3,
      city: quote.pairDetails[0].currentDetails.pointB.shippingAddress.city,
      state: quote.pairDetails[0].currentDetails.pointB.shippingAddress.state,
      pincode:quote.pairDetails[0].currentDetails.pointB.shippingAddress.postalCode,
      gst: quote.pairDetails[0].currentDetails.pointB.shippingAddress.gstnNo,
      siteUseId:quote.pairDetails[0].currentDetails.pointB.shippingAddress.shipToId,
      siteCode:quote.pairDetails[0].currentDetails.pointB.shippingAddress.siteCode,
    }; */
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
      {
        reqId: reqId,
      },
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
          /* "billingAddress.billTo1": listinventory[0]?.BILL_TO_ID,
          "billingAddress.siteCode1": listinventory[0]?.BILL_LOCATION, */

          "billingAddress.billAddress82": billAddress82,
          //"pairDetails.$[].currentDetails.pointB.shipAddress82": shipAddress82,
          /* "pairDetails.$[].currentDetails.pointA.shippingAddress.shipTo1":listinventory[0]?.SHIP_TO_ID,
          "pairDetails.$[].currentDetails.pointA.shippingAddress.siteCode1":listinventory[0]?.SITE_CODE, */
        },
      }
    );

    //res.send({ status: "Success", data: listinventory });
    return { status: "Success" };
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

/*  if (!ebsAccountNo || !state) {
           throw "Missing Parameter";
       }

       const dirPath = path.join(appRoot, 'uploads/no_gst');
       const targetName = `${ebsAccountNo}-${state}`.toLowerCase();

       const files = fs.readdirSync(dirPath);

       const matchedFile = files.find(file =>
           file.toLowerCase() === `${targetName}.pdf`
       );
*/
//ebs plus stte based check
const validGstcheck = async (quote) => {

  const gstcheck = ["UNREGISTERED", "-", "", null, undefined];

  const isInvalidGST = (gst) =>
    !gst || gstcheck.includes(gst?.trim?.().toUpperCase?.() || gst);

  const checkNoGstFile = (ebsAccountNo, state) => {

    const filePath = path.join(appRoot, "uploads", "no_gst", `${ebsAccountNo}-${state}`.toUpperCase() + ".pdf");
    console.log("Checking file path:", filePath);

    return fs.existsSync(filePath);
  };

  const { billingAddress } = quote?.pairDetails?.[0]?.currentDetails || {};

  const { pointA, pointB } = quote?.pairDetails?.[0]?.proposedDetails || {};

  if (isInvalidGST(billingAddress?.gstnNo)) {

    const fileExists = checkNoGstFile(quote.ebsAccountNo, billingAddress?.state);

    if (!fileExists) {
      return { status: "Error", message: "No GST document not uploaded for Billing Address", };
    }
  }

  const checkShipping = (point, label) => {

    if (!point) return null;

    if (!isInvalidGST(point?.gstnNo)) return null;

    const fileExists = checkNoGstFile(quote.ebsAccountNo, point?.state);

    if (!fileExists) {
      return { status: "Error", message: `No GST document not uploaded for Shipping ${label} Address`, };
    }

    return null;
  };

  const pointAResult = checkShipping(pointA, "A");

  if (pointAResult) { return pointAResult; }

  const pointBResult = checkShipping(pointB, "B");

  if (pointBResult) { return pointBResult; }

  return { status: "Success", };
};

exports.postPOdetails = async (req, res, next) => {
  const { refId, approvalMail, poDeatils, pointALinkId } = req.body;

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
          approvalMail: approvalMail,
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
          { $set: { status: "Awaiting Signature" } }
        );
      }

      res.status(200).json({
        message: "Pricing and PO details updated successfully",
        updateObject,
        refId: updatedQuote._id,
      });

      if (approvalMail === "YES") {
        try {
          await delay(5000)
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
      }
    } else {
      return res.status(200).send({ status: "Error", message: "Your document has already been signed." });
    }
  } catch (error) {
    console.log(error);
    console.log(error.response.data);
    console.log("erpAddressb");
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
exports.delete_quote = async (req, res) => {
  try {
    const { refId } = req.params;
    const quoteref = await NewP2PQuote.findOne({ _id: refId });
    console.log("quoteref", quoteref)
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
      if (docs.orderType === "bulkOrders") {
        templateFile = fs.readFileSync(
          `${appRoot}/template/Pop_bulk_Po_Docu_single.hbs`,
          "utf-8"
        );
      } else {
        templateFile = fs.readFileSync(
          `${appRoot}/template/Pop_Po_Docu_single.hbs`,
          "utf-8"
        );
      }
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
exports.billing_address = async (req, res, next) => {
  try {
    const { refId, pointALinkId, billingAddress } = req.body;

    if (
      !refId ||
      !billingAddress?.address1 ||
      !billingAddress?.state ||
      !billingAddress?.city ||
      !billingAddress?.pincode
    ) {
      throw new Error("refId, address1, state, city, and pincode are required.");
    }

    const quote = await NewP2PQuote.findOne({ _id: refId });
    if (!quote) {
      return res.status(404).json({ status: "Error", message: "Quote not found." });
    }

    const { reqId } = quote;

    if (
      quote.pairDetails[0].currentDetails.pointALinkId !== pointALinkId ||
      quote._id.toString() !== refId
    ) {
      return res.status(200).json({
        status: "Error",
        message: "The customer's Request ID does not match the request.",
      });
    }
    /* 
        const addressData = {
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

    const updatedQuote = await NewP2PQuote.findOneAndUpdate(
      { reqId },
      { $set: { billingAddress: billingAddress } },
      { new: true }
    );

    if (!updatedQuote) {
      throw new Error(`No document found with reqId: ${reqId}`);
    }

    res.status(200).json({
      message: "Billing address updated successfully",
      status: "Success", billingAddress, refId,
    });
  } catch (error) {
    next(error);
  }
};
exports.editGst = async (req, res, next) => {
  try {
    const { refId, pointALinkId, gstnNo, type } = req.body;

    if (!refId || !pointALinkId || !gstnNo || !type) {
      return res.status(200).json({
        status: "Error",
        message: "refId, pointALinkId, gstnNo, and type are required.",
      });
    }

    const quote = await NewP2PQuote.findOne({ _id: refId });
    if (!quote) {
      return res.status(404).json({ status: "Error", message: "ReferenceId not found" });
    }

    if (
      quote.pairDetails[0].currentDetails.pointALinkId !== pointALinkId ||
      quote._id.toString() !== refId
    ) {
      return res.status(200).json({
        status: "Error",
        message: "The customer's Request ID does not match the request.",
      });
    }
    if (
      quote.status === "DRAFT" ||
      quote.status === "Draft" ||
      quote.status === "Awaiting Signature"
    ) {
      let updateField = {};
      const modify = ["addRouter", "modifyBandwidth", "mergeDemerge", "onetime_service"]
      switch (type) {
        case "pointA":
          if (modify.includes(quote.quoteType)) {
            updateField = {
              "pairDetails.0.currentDetails.pointA.shippingAddress.gstnNo": gstnNo,
              //"pairDetails.0.proposedDetails.pointA.gstnNo": gstnNo,
            }
          }
          else {
            updateField = {
              "pairDetails.0.proposedDetails.pointA.gstnNo": gstnNo,
            };
          }
          break;
        case "pointB":
          if (modify.includes(quote.quoteType)) {
            updateField = {
              "pairDetails.0.currentDetails.pointB.shippingAddress.gstnNo": gstnNo,
            }
          }
          else {
            updateField = {
              "pairDetails.0.proposedDetails.pointB.gstnNo": gstnNo,
            };
          }
          break;
        case "billing":
          // if (quote.quoteType === "modifyBandwidth" || quote.quoteType === "addRouter") {
          //   updateField = {
          //     "pairDetails.0.currentDetails.billingAddress.gstnNo": gstnNo,
          //   }
          // } else {
          updateField = {
            "pairDetails.0.currentDetails.billingAddress.gstnNo": gstnNo,
          }
          //}
          break;
        default:
          return res.status(200).json({
            status: "Error",
            message: "Invalid type. Allowed values are 'pointA', 'pointB', or 'billing'.",
          });
      }

      const updatedDoc = await NewP2PQuote.findOneAndUpdate(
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
        message: "Your document has already been signed.",
      });
    }

  } catch (error) {
    console.error(error);
    res.status(200).json({ status: "Error", message: "Failed to update GST number." });
  }
};
exports.get_email_doc = async (req, res, next) => {
  const { refId } = req.params;
  const { document_size, /* pointALinkId */ } = req.body
  try {
    const refID = refId.slice(0, 24);
    const existingQuote = await NewP2PQuote.findOne({ _id: refID });
    if (!existingQuote) {
      return res.status(404).json({ status: "error", message: "ReferenceId not found" });
    }
    /* if (existingQuote.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && existingQuote._id !== refID) {
      return res.status(200).send({ status: "Error", message: "The customer's Request ID does not match the request" });
    } */
    const reqId = existingQuote.reqId;
    console.log("reqId111", reqId)

    if (
      existingQuote.status === "DRAFT" ||
      existingQuote.status === "Draft" ||
      existingQuote.status === "Awaiting Signature"
    ) {
      const mailDocDir = path.join(__dirname, "../uploads/mailDoc");
      if (!fs.existsSync(mailDocDir)) {
        fs.mkdirSync(mailDocDir, { recursive: true });
      }
      const fileBuffer = req.file.buffer;
      const fileExtension = req.file.originalname.split(".").pop().toLowerCase();

      const pointType = refId.includes('-pointA') ? 'pointA' : 'pointB';

      const filePath = path.join(__dirname, `../uploads/mailDoc/${reqId}-${pointType}.pdf`);
      const refID = refId.split('-')[0];
      console.log("refID", refID);

      let updateField = {};
      if (refId.includes('-pointA')) {
        updateField = {
          "pairDetails.0.proposedDetails.pointA.ismailDoc": true,
          "pairDetails.0.proposedDetails.pointA.document_size": document_size,
          "pairDetails.0.proposedDetails.pointA.document_name": `${reqId}-pointA.pdf`,
        };

      }
      if (refId.includes('-pointB')) {
        updateField = {
          "pairDetails.0.proposedDetails.pointB.ismailDoc": true,
          "pairDetails.0.proposedDetails.pointB.document_size": document_size,
          "pairDetails.0.proposedDetails.pointB.document_name": `${reqId}-pointB.pdf`,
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
        outputPath = path.join(__dirname, `../uploads/mailDoc/${reqId}-${pointType}.pdf`);
        const pdfBytes = await pdfDoc.save();
        fs.writeFileSync(outputPath, pdfBytes);
      } else if (["png", "jpeg", "jpg"].includes(fileExtension)) {
        outputPath = path.join(__dirname, `../uploads/mailDoc/${reqId}-${pointType}.pdf`);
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
exports.view_email_doc = async (req, res, next) => {
  const fileName = req.params.refId;
  try {
    if (!fileName) {
      throw "Missing Parameter";
    }
    const refID = fileName.slice(0, 24);
    const existingQuote = await NewP2PQuote.findOne({ _id: refID });
    if (!existingQuote) {
      return res.status(404).json({ status: "error", message: "ReferenceId not found" });
    }
    const reqId = existingQuote.reqId;
    const pointType = fileName.includes('-pointA') ? 'pointA' : 'pointB';

    const file = `${appRoot}/uploads/mailDoc/${reqId}-${pointType}.pdf`;
    var data = fs.readFileSync(file);
    res.contentType("application/pdf");
    res.send(data);
  } catch (err) {
    next(err);
  }
};
exports.remove_email_doc = async (req, res, next) => {
  const { refId } = req.params;
  try {
    const refID = refId.split('-')[0];
    //const refID = fileName.slice(0,24);

    const existingQuote = await NewP2PQuote.findOne({ _id: refID });
    if (!existingQuote) {
      return res.status(404).json({ status: "error", message: "ReferenceId not found" });
    }
    const reqId = existingQuote.reqId;
    const pointType = refId.includes('-pointA') ? 'pointA' : 'pointB';

    const filePath = path.join(__dirname, `../uploads/mailDoc/${reqId}-${pointType}.pdf`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);

      let updateField = {};
      if (refId.includes('-pointA')) {
        updateField = {
          "pairDetails.0.proposedDetails.pointA.ismailDoc": false,
          "pairDetails.0.proposedDetails.pointA.document_size": null,
          "pairDetails.0.proposedDetails.pointA.document_name": null
        };
      } else if (refId.includes('-pointB')) {
        updateField = {
          "pairDetails.0.proposedDetails.pointB.ismailDoc": false,
          "pairDetails.0.proposedDetails.pointB.document_size": null,
          "pairDetails.0.proposedDetails.pointB.document_name": null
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
    return res.status(200).json({ status: "error", message: "Internal server error" });
  }
};
exports.postUpdate = async (req, res) => {
  try {
    const { collectionName, reqId, update } = req.body;

    if (!collectionName || !reqId || !update) {
      return res.status(400).json({
        status: "Error",
        message: "All fields (collectionName, reqId, update) are required in the request body.",
      });
    }

    let collection;
    switch (collectionName) {
      case 'newp2pquotes':
        collection = NewP2PQuote;
        break;
      case 'newquotes':
        collection = NewQuote;
        break;
      default:
        return res.status(400).json({
          status: "Error",
          message: "Invalid collection name.",
        });
    }
    const finalQuery = { reqId };
    const updateQuery = {};
    for (const key in update) {
      if (key.includes('[]')) {
        const [arrayField, nestedField] = key.split('[].');
        updateQuery[`${arrayField}.$[elem].${nestedField}`] = update[key];
      } else {
        updateQuery[key] = update[key];
      }
    }

    const result = await collection.findOneAndUpdate(
      finalQuery,
      { $set: updateQuery },
      {
        arrayFilters: [{ 'elem.proposedDetails': { $exists: true } }],
        returnDocument: 'after'
      }
    );

    if (!result) {
      return res.status(404).json({
        status: "Error",
        message: "No document matched the query.",
      });
    }

    res.status(200).json({
      status: "Success",
      message: "Document updated successfully.",
      result,
    });
  } catch (error) {
    console.error("Error updating document:", error);
    res.status(500).json({
      status: "Error",
      message: "Failed to update document.",
      error: error.message,
    });
  }
};

exports.send_mail_to_sign = async (req, res, next) => {
  console.log("first");
  const { to = [], cc = [], refId, pointALinkId } = req.body;
  console.log("req.body", req.body);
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
      const docuSignUrl = `${process.env.APP_PATH}/onesify/nse/pop/popShare_and_sign/${reqId}/${to[0].name}/${to[0].mail}`;
      let docuSignUrlForCc
      if (quoteref.quoteType === "addRouter" || quoteref.quoteType === "mergeDemerge") {
        docuSignUrlForCc = `${process.env.APP_PATH}/onesify/nse/router/get_sign_doc/po-so-${refId}`;
      } else {
        docuSignUrlForCc = `${process.env.APP_PATH}/onesify/nse/pop/get_sign_doc/po-so-${refId}`;
      }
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
                                ${existingQuote.quoteType === "addRouter"
          ? `<p>The user ${req.body.name} from the company SIFY DIGITAL SERVICE LIMITED has shared the document for your signature.</p>`
          : `<p>The user ${req.body.name} from the company SIFY TECHNOLOGIES LIMITED has shared the document for your signature.</p>`
        }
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
        //const EMAIL_TIMEOUT = 31000;
        //const RETRIES = 5;
        //const BASE_DELAY_MS = 1000;

        const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

        const sendEmailWithRetry = async (to, cc, subject, html, attachment,/*  retries, delayMs */) => {
          let attempt = 0;
          //let lastError = null;

          //while (attempt < retries) {
          try {
            console.log(`Attempt ${attempt + 1} to send email...`);
            const response = await Promise.race([
              common.send_mail(to, cc, subject, html, attachment),
              new Promise((_, reject) =>
                setTimeout(() => reject(new Error("Email sending timeout")), 30000)
              )
            ]);

            if (response && response.success) {
              console.log("Email sent successfully on attempt:", attempt + 1);
              return response;
            }
            console.error(`Email failed on attempt ${attempt + 1}:`, response?.error || "No error info");
            lastError = response?.error || new Error("Email sending failed");
          } catch (error) {
            console.error(`Error on attempt ${attempt + 1}:`, error.message);
            lastError = error;
          }

          /*  attempt++;
           if (attempt < retries) {
             const waitTime = delayMs * Math.pow(2, attempt - 1);
             console.log(`Waiting ${waitTime}ms before next attempt...`);
             await delay(waitTime);
           } */
          //}
          throw lastError || new Error("All attempts to send email failed");
        };

        const sendMailPromise = sendEmailWithRetry(
          toArray,
          [],
          subject,
          html,
          null,
          //RETRIES, 
          //BASE_DELAY_MS
        );

        const sendMailToCcPromise = ccArray.length > 0
          ? sendEmailWithRetry(
            ccArray,
            [],
            subjectForCc,
            htmlForCc,
            null,
            //RETRIES, 
            //BASE_DELAY_MS
          )
          : Promise.resolve({ success: true });

        const [sendMailResult, sendMailToCcResult] = await Promise.race([
          Promise.all([sendMailPromise, sendMailToCcPromise]),
          /* new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Email service timed out (504 Gateway Time-out)")), EMAIL_TIMEOUT)
          ) */
        ]);

        if (!sendMailResult.success || !sendMailToCcResult.success) {
          throw new Error(sendMailResult.error || sendMailToCcResult.error);
        }

        await NewP2PQuote.findOneAndUpdate(
          { reqId },
          {
            $push: {
              mailDetails: {
                data: req.body,
                date: moment().format("DD-MM-YYYY h:mm A"),
              },
            },
          },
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
          errorType,
          product: existingQuote.quoteType,
          error: emailError.message,
          stack: emailError.stack,
          date: moment().format("DD-MM-YYYY h:mm A"),
        };

        await db.collection("mailToSignLogs").insertOne(errorLog);
        logger.error(`Email failed for reqId: ${reqId} - ${errorType}`);

        /* const userMessage = isTimeout
          ? "Email service timed out. You will receive the document shortly."
          : "Temporary service outage. Please try again later."; */

        /*  return res.status(200).json({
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
exports.send_mail_to_signBulk = async (refId, name, email, to, cc = [], pointALinkId, req, res) => {
  console.log("Starting email sending process with parameters:", { refId, name, email, to, cc, pointALinkId });

  try {
    const quoteref = await NewP2PQuote.findOne({ _id: refId });
    if (!quoteref) {
      return { status: "Error", message: "ReferenceId not found" }
    }

    const { reqId } = quoteref;
    const originalId = await NewP2PQuote.findOne({ _id: refId });

    if (originalId.pairDetails[0].currentDetails.pointALinkId !== pointALinkId && originalId._id !== refId) {
      return { status: "Error", message: "The customer's Request ID does not match the request" };
    }

    const existingQuote = await NewP2PQuote.findOne({ _id: refId });
    if (existingQuote.status !== "Awaiting Signature") {
      return { status: "Error", message: "Your document has already been signed." };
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

    const quote = await NewP2PQuote.findOne({ reqId });
    if (!quote) {
      throw new Error(`No quote found for reqId: ${reqId}`);
    }

    const docuSignUrl = `${process.env.APP_PATH}/onesify/nse/pop/popShare_and_sign/${reqId}/${encodeURIComponent(toArray[0].name)}/${encodeURIComponent(toArray[0].mail)}`;
    const docuSignUrlForCc = `${process.env.APP_PATH}/onesify/nse/pop/get_sign_doc/po-so-${refId}`;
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
      await NewP2PQuote.findOneAndUpdate(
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

exports.popShare_and_sign = async (req, res, next) => {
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
    let docuSignPayload
    if (quoteref.quoteType === "addRouter" || quoteref.quoteType === "mergeDemerge") {
      docuSignPayload = {
        name: name,
        email: mail,
        filePath: `${process.env.APP_PATH}/onesify/nse/router/get_sign_doc/po-so-${refId}`,
        service: "NSE-POP",
      };
    } else {
      docuSignPayload = {
        name: name,
        email: mail,
        filePath: `${process.env.APP_PATH}/onesify/nse/pop/get_sign_doc/po-so-${refId}`,
        service: "NSE-POP",
      };
    }
    console.log("fdefdefasdfdfsdv");

    const docuSignApi = await axios.post(
      `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/get-jwt-token/PtoPpop-SO-${reqId}`,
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

    //const refID = reqId.match(/demo-PtoPpop-SO-(\w+)/)[1];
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
    if (quote.quoteType === "popAddress" || quote.quoteType === "modifyBoth") {
      const linkIdList = [quote.pairDetails[0].currentDetails.pointALinkId, quote.pairDetails[0].currentDetails.pointBLinkId].filter(id => id && String(id).trim() !== '');
      const validationResult = await newp2pQuotescontroller.orm_view_validation1(linkIdList);
      console.log("validationResult", validationResult)
      if (validationResult.status === "Error") {
        return res.status(200).json(validationResult);
      }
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
      console.log(data); */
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
          "PtoPpop-SO"
        );
      }
      console.log(insertData, "insertData pop!!");

      if (insertData?.rowsAffected === 1 || process.env.NODE_ENV === "dev") {

        try {

          let erpPush;
          if (quote.quoteType === "addRouter" || quote.quoteType === "mergeDemerge") {
            erpPush = await addRouter.post_new_erp_orderRouter(reqID, req);
          } else if (quote.quoteType === "popAddress") {
            erpPush = await this.post_new_erp_orderpop(reqID, req);
          } else if (quote.quoteType === "modifyBoth") {
            erpPush = await this.post_new_erp_ordersBoth(reqID, req);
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
          const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/PtoPpop-SO-${reqID}`;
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
          const pdfFilePath = path.join(docsDir, `PtoPpop-SO-${reqID}.pdf`);
          const writer = fs.createWriteStream(pdfFilePath);
          await response.data.pipe(writer);
          await new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
          });
          console.log('PDF downloaded successfully:', pdfFilePath);

          if (
            updatedQuote.quoteType === "addRouter" &&
            updatedQuote.status === "Order Placed"
          ) {
            try {
              /* let toArray = ["ajayarama9@gmail.com"];
             let ccArray = ["ajayaram694@gmail.com", "ajayaram69@gmail.com"]; */
              let toArray = process.env.MODIFY_ROUTER_PLACEDTO?.split(",") || [];
              let ccArray = process.env.MODIFY_ROUTER_PLACEDCC?.split(",") || [];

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
                              NSE Router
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
                          <td style="font-weight: bold;">Router Pair1:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.router_type}</td>
                        </tr>
                        ${quote?.pairDetails[1]?.proposedDetails?.router_type ? `
                         <tr>
                          <td style="font-weight: bold;">Router Pair2:</td>
                          <td>${quote?.pairDetails[1]?.proposedDetails?.router_type}</td>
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
                toArray, ccArray, subject, html,
                null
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
          if (
            updatedQuote.quoteType === "popAddress" &&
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
                      <title>NSE-POP</title>
                      <style>
                        table { width: 100%; border-collapse: collapse; }
                        thead tr, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                        tbody th, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                        th { color: white; font-weight: bold; }
                        
                        /* Style the first column (key names) */
                        td.key-name {
                          width: 30%; /* Adjust this percentage as needed */
                          font-weight: bold;
                        }
                  
                        /* Style the second column (values) */
                        td.value {
                          width: 70%; /* Adjust this percentage as needed */
                        }
                      </style>
                    </head>
                    <body>
                      <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747; font-family: 'Myriad Pro', sans-serif;">
                        <br/>
                        <table>
                          <thead>
                            <tr>
                              <td colspan="2" style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                                NSE POP ADDRESS
                              </td>
                            </tr>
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
                /*  Object.values(quote?.pairDetails[0]?.proposedDetails?.pointA?.address || 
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
                        <br/>
                        <p style="font-size:16px; line-height:18px; color:#0A2134; text-align:center;">  ${currentYear} Sify Technologies Limited. All Rights Reserved.</p>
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

              sendEmailWithRetry(toArray, ccArray, subject, html,
                {
                  filename: `signed_document${reqID}.pdf`,
                  path: pdfFilePath,
                }, 10, 5000
              )
                .then((response) => {
                  console.log('Email sent successfully with PDF attachment', response);
                  fs.unlinkSync(pdfFilePath);
                  console.log('Temporary PDF file deleted:', pdfFilePath);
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

    //const refID = reqId.match(/demo-PtoPpop-SO-(\w+)/)[1];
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

    const getStatus = await NewP2PQuote.findOne({ reqId: reqID });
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
    if (quote.quoteType === "popAddress" || quote.quoteType === "modifyBoth") {
      const linkIdList = [quote.pairDetails[0].currentDetails.pointALinkId, quote.pairDetails[0].currentDetails.pointBLinkId].filter(id => id && String(id).trim() !== '');
      const validationResult = await newp2pQuotescontroller.orm_view_validation1(linkIdList);
      console.log("validationResult", validationResult)
      if (validationResult.status === "Error") {
        return res.status(200).json(validationResult);
      }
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
      let insertData;
      if (process.env.NODE_ENV === "prod") {
        const pdfData = await downloadAndSavePDF(reqID);
        console.log(pdfData, "!");
        insertData = await insertFileAttachment(
          oracalDbTest,
          reqID,
          pdfData,
          "PtoPpop-SO"
        );
      }
      console.log(insertData, "insertData pop!!");

      if (insertData?.rowsAffected === 1 || process.env.NODE_ENV === "dev") {
        try {

          let erpPush;
          if (quote.quoteType === "addRouter" || quote.quoteType === "mergeDemerge") {
            erpPush = await addRouter.post_new_erp_orderRouter(reqID, req);
          } else if (quote.quoteType === "popAddress") {
            erpPush = await this.post_new_erp_orderpop(reqID, req);
          } else if (quote.quoteType === "modifyBoth") {
            erpPush = await this.post_new_erp_ordersBoth(reqID, req);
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

          //signed--document attch 
          const signedPdfUrl = `${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/PtoPpop-SO-${reqID}`;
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
          const pdfFilePath = path.join(docsDir, `PtoPpop-SO-${reqID}.pdf`);
          const writer = fs.createWriteStream(pdfFilePath);
          await response.data.pipe(writer);
          await new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
          });
          console.log('PDF downloaded successfully:', pdfFilePath);

          if (
            updatedQuote.quoteType === "addRouter" &&
            updatedQuote.status === "Order Placed"
          ) {
            try {
              /* let toArray = ["ajayarama9@gmail.com"];
             let ccArray = ["ajayaram694@gmail.com", "ajayaram69@gmail.com"]; */
              let toArray = process.env.MODIFY_ROUTER_PLACEDTO?.split(",") || [];
              let ccArray = process.env.MODIFY_ROUTER_PLACEDCC?.split(",") || [];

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
                              NSE Router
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
                          <td style="font-weight: bold;">Router Pair1:</td>
                          <td>${quote?.pairDetails[0]?.proposedDetails?.router_type}</td>
                        </tr>
                        ${quote?.pairDetails[1]?.proposedDetails?.router_type ? `
                         <tr>
                          <td style="font-weight: bold;">Router Pair2:</td>
                          <td>${quote?.pairDetails[1]?.proposedDetails?.router_type}</td>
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
                toArray, ccArray, subject, html,
                null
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
          if (
            updatedQuote.quoteType === "popAddress" &&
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
                      <title>NSE-POP</title>
                      <style>
                        table { width: 100%; border-collapse: collapse; }
                        thead tr, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                        tbody th, td { border: 2px solid #302f2f; padding: 8px; text-align: left; }
                        th { color: white; font-weight: bold; }
                        
                        /* Style the first column (key names) */
                        td.key-name {
                          width: 30%; /* Adjust this percentage as needed */
                          font-weight: bold;
                        }
                  
                        /* Style the second column (values) */
                        td.value {
                          width: 70%; /* Adjust this percentage as needed */
                        }
                      </style>
                    </head>
                    <body>
                      <div style="background-color:#ffffff; margin: 1px; font-size: 16px; color: #474747; font-family: 'Myriad Pro', sans-serif;">
                        <br/>
                        <table>
                          <thead>
                            <tr>
                              <td colspan="2" style="background-color: white; color: rgb(9, 9, 9); text-align: center; font-size: 18px; font-weight: bold; padding: 12px;">
                                NSE POP ADDRESS
                              </td>
                            </tr>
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
                /*  Object.values(quote?.pairDetails[0]?.proposedDetails?.pointA?.address || 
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
                        <br/>
                        <p style="font-size:16px; line-height:18px; color:#0A2134; text-align:center;">  ${currentYear} Sify Technologies Limited. All Rights Reserved.</p>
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
                toArray,
                ccArray,
                subject,
                html,
                null
                /* {
                  filename: `signed_document${reqID}.pdf`, 
                  path: pdfFilePath, 
                } */, 10, 5000
              )
                .then((response) => {
                  console.log('Email sent successfully' /* with PDF attachment */, response);
                  // fs.unlinkSync(pdfFilePath);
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
exports.post_new_erp_orderpop = async (reqId, req, res, next) => {
  //const {reqId} = req.body
  //console.log("req.body",req.body)
  try {
    let headersField;
    let itemsField = [];

    let orderDate = moment().format("DD-MMM-YYYY").toUpperCase();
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

    //let poDate = moment(quote?.poDeatils?.p2pLinks?.poDate).format("DD-MMM-YY").toUpperCase();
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
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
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
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA?.shipSiteCode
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
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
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
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA?.shipSiteCode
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
        /* const router_1 = {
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
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB?.shipSiteCode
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
        product.push(router_1); */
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
      product: "NSE-popAddress",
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
      console.log(postERP.data, "postERP.data");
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
exports.post_new_erp_orderpop_test = async (req, res, next) => {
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
        activityData = "Shift";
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
            ? quote.pairDetails[0]?.proposedDetails?.pointA?.shipAddress82?.siteCode
            : quote.pairDetails[0]?.currentDetails?.pointA?.shipAddress82?.siteCode,
          billSiteCode: quote.billingAddress.billAddress82.siteCode,
          //shipGstNo,
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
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
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA?.shipSiteCode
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
          shipGstNo: quote.pairDetails[0]?.proposedDetails?.pointA.shipAddress82?.gst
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
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointA?.shipSiteCode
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
        /* const router_1 = {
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
          shipSiteCode: quote.pairDetails[0]?.proposedDetails?.pointB?.shipSiteCode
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
        product.push(router_1); */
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
exports.blob_sent = async (req, res, next) => {
  const { reqId, fileType, signedPdfUrl, filepath } = req.body
  // reqId :1234 ,fileType:PtoPpop-SO, signedPdfUrl:`${process.env.APP_PATH_URL}/onesify/docusign/api/v1/view/signed-file/PtoPpop-SO-${reqId}`
  if (!reqId || !fileType || !signedPdfUrl) {
    return res.status(200).json({ error: "Missing required fields" });
  }
  let oracalDbTest
  try {
    const dbConfig = {
      user: process.env.ORACAL_USERNAME,
      password: process.env.ORACAL_PASSWORD,
      connectString: process.env.ORACAL_CONNECTIONSTRING,
    };
    oracalDbTest = await oracledb.getConnection(dbConfig);

    const downloadAndSavePDF = async (reqId, signedPdfUrl, filepath) => {
      //const existingQuote = await NewP2PQuote.findOne({ reqId: reqId });
      //console.log("existingQuote",existingQuote._id)
      console.log("signedPdfUrl", signedPdfUrl)
      const pdfPath = `${appRoot}/${filepath}`;
      console.log("pdfPath", pdfPath)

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
        { id: "file_id" },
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
      console.log("result", result);
      //return result;
      return {
        ...result,
        FILE_ID: bindParams.FILE_ID,
      };

    };
    const pdfData = await downloadAndSavePDF(reqId, signedPdfUrl, filepath);
    console.log(pdfData, "!");
    const insertData = await insertFileAttachment(
      oracalDbTest,
      reqId,
      pdfData,
      fileType
    );
    console.log("insertData !!", insertData);
    res.status(200).json({
      success: true,
      data: insertData,
      fileId: insertData.FILE_ID,
      message: "PDF successfully uploaded to Oracle BLOB"
    });
  } catch (error) {
    console.error("Error in blob_sent:", error);
    next(error);
  } finally {
    if (oracalDbTest) {
      await oracalDbTest.close();
    }
  }
};

// exports.existing_arcUpdate = async (req, res) => {
//   try {
//     const { reqIds, /* quoteType, */ fromDate, toDate } = req.body;
//     console.log("req.body=arc", req.body)

//     let query = {};

//     if (Array.isArray(reqIds) && reqIds.length > 0) {
//       query.reqId = { $in: reqIds };
//     }
//     /* if (quoteType) {
//       query.quoteType = quoteType;
//     } */

//     if (fromDate && toDate) {
//       const startDate = new Date(fromDate);
//       startDate.setUTCHours(0, 0, 0, 0);

//       const endDate = new Date(toDate);
//       endDate.setUTCHours(23, 59, 59, 999);

//       query.createdDate = {
//         $gte: new Date(startDate),
//         $lte: new Date(endDate),
//       };
//     }
//     query.isActive = true;
//     query.quoteType = "popAddress";

//     if (Object.keys(query).length === 0) {
//       return res.status(400).send({
//         status: "Error",
//         message: "Please provide reqIds or quoteType/date filters",
//       });
//     }

//     console.log("query==arc", query)
//     const quotes = await NewP2PQuote.find(query);
//     if (!quotes || quotes.length === 0) {
//       return res.status(404).send({ status: "Error", message: "No quotes found" });
//     }

//     const results = await Promise.allSettled(
//       quotes.map(async (quote) => {
//         try {
//           const apiResponse = await axios.post(
//             `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/p2pLinks_currentDetails`,
//             {
//               ebsAccountNo: quote.ebsAccountNo,
//               linkId: quote.pairDetails?.[0]?.currentDetails?.pointALinkId,
//             }
//           );
//           console.log("apiResponse", apiResponse.data?.data?.[0]);
//           const existingArc = apiResponse?.data?.data?.[0]?.currentDetails?.existingArc || 0;
//           const existingLineAmount = apiResponse?.data?.data?.[0]?.currentDetails?.existingLineAmount || 0;

//           console.log("existingArc", existingArc);
//           console.log("existingLineAmount", existingLineAmount);  

//           await NewP2PQuote.updateOne(
//             { reqId: quote.reqId },
//             {
//               $set: {
//                 "pairDetails.$[].currentDetails.existingArc": existingArc,
//                 "pairDetails.$[].currentDetails.existingLineAmount": existingLineAmount,
//                 "pairDetails.$[].pricingDetails.pointA.arc": existingArc,
//                 "pairDetails.$[].pricingDetails.pointB.arc": existingArc,
//                 totalArc: existingArc * 2,
//                 totalPrice: existingArc * 2,
//                 total_stl_Price: existingArc * 2,
//                 isActive: true,
//               },
//             }
//           );

//           return { reqId: quote.reqId, status: "Updated" };
//         } catch (error) {
//           console.error(`Error updating ${quote.reqId}:`, error.message);
//           return { reqId: quote.reqId, status: "Failed", error: error.message };
//         }
//       })
//     );

//     const summary = {
//       total: quotes.length,
//       success: results.filter(r => r.status === "fulfilled" && r.value?.status === "Updated").length,
//       failed: results.filter(r => r.status === "rejected" || r.value?.status === "Failed").length,
//     };

//     res.status(200).send({ status: "Success", summary, results });

//   } catch (err) {
//     console.error("Error in existing_arcUpdate:", err);
//     res.status(500).send({ status: "Error", message: err.toString() });
//   }
// };
exports.existing_arcUpdate = async (req, res) => {
  try {
    const { reqIds, fromDate, toDate } = req.body;
    console.log("req.body=arc", req.body);

    let query = {};

    if (Array.isArray(reqIds) && reqIds.length > 0) {
      query.reqId = { $in: reqIds };
    }

    if (fromDate && toDate) {
      const startDate = new Date(fromDate);
      startDate.setUTCHours(0, 0, 0, 0);

      const endDate = new Date(toDate);
      endDate.setUTCHours(23, 59, 59, 999);

      query.createdDate = { $gte: startDate, $lte: endDate };
    }

    query.isActive = true;
    query.quoteType = "popAddress";

    if (Object.keys(query).length === 0) {
      return res.status(400).send({
        status: "Error",
        message: "Please provide reqIds or date filters",
      });
    }

    console.log("query==arc", query);

    const quotes = await NewP2PQuote.find(query);
    if (!quotes || quotes.length === 0) {
      return res
        .status(404)
        .send({ status: "Error", message: "No quotes found" });
    }

    const results = [];
    const batchSize = 50;

    for (let i = 0; i < quotes.length; i += batchSize) {
      const batch = quotes.slice(i, i + batchSize);
      console.log(
        `Processing batch ${i / batchSize + 1}/${Math.ceil(
          quotes.length / batchSize
        )}`
      );

      const batchResults = await Promise.allSettled(
        batch.map(async (quote) => {
          try {
            const apiResponse = await axios.post(
              `${process.env.APP_PATH}/onesify/nse/new_p2pLinks/p2pLinks_currentDetails`,
              {
                ebsAccountNo: quote.ebsAccountNo,
                linkId: quote.pairDetails?.[0]?.currentDetails?.pointALinkId,
              }
            );

            console.log("apiResponse", apiResponse.data?.data?.[0]);
            const data = apiResponse?.data?.data?.[0]?.currentDetails || {};
            const existingArc = data.existingArc || 0;
            const existingLineAmount = data.existingLineAmount || 0;

            await NewP2PQuote.updateOne(
              { reqId: quote.reqId },
              {
                $set: {
                  "pairDetails.$[].currentDetails.existingArc": existingArc,
                  "pairDetails.$[].currentDetails.existingLineAmount": existingLineAmount,
                  "pairDetails.$[].pricingDetails.pointA.arc": existingArc,
                  "pairDetails.$[].pricingDetails.pointB.arc": existingArc,
                  totalArc: existingArc * 2,
                  totalPrice: existingArc * 2,
                  total_stl_Price: existingArc * 2,
                  isActive: true,
                },
              }
            );

            return { reqId: quote.reqId, status: "Updated" };
          } catch (error) {
            console.error(`Error updating ${quote.reqId}:`, error.message);
            return {
              reqId: quote.reqId,
              status: "Failed",
              error: error.message,
            };
          }
        })
      );

      results.push(...batchResults);
    }

    const summary = {
      total: quotes.length,
      success: results.filter(
        (r) => r.status === "fulfilled" && r.value?.status === "Updated"
      ).length,
      failed: results.filter(
        (r) => r.status === "fulfilled" && r.value?.status === "Failed"
      ).length,
    };

    res.status(200).send({
      status: "Success",
      summary,
      results: results.map((r) => r.value || r.reason),
    });
  } catch (err) {
    console.error("Error in existing_arcUpdate:", err);
    res.status(500).send({ status: "Error", message: err.toString() });
  }
};










