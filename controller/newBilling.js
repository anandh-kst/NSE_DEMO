const logger = require("../config/winston");
//const { networkDB, db } = require("../db_config");
//const nseErrLog = require("../model/nseErrLog");
const errorMail = require("./p2pQuotes");
const outCommon = require("../common");

//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const path = require("path");

const https = require("https");
const axios = require("axios");
//const Quote = require("../model/newQuote");
const crypto = require("crypto");
const { PDFDocument } = require('pdf-lib');
const fs = require('fs');
const moment = require("moment");
const { FORMERR } = require("dns");
const currentDate = moment().format();
const dateValue = moment(currentDate).format("DD-MMM-YY").toUpperCase();
console.log(dateValue)
const httpsAgent = new https.Agent({
    rejectUnauthorized: false,
});

// erp apikeys
const apiKey = {
    apikey: process.env.POSTERP_KEY,
    username: process.env.TO_GET_ERP_ADDRESS_USERNAME,
    password: process.env.TO_GET_ERP_ADDRESS_PASSWORD,
    "Content-Type": "application/json",
};

const removeQuotes = (str) => {
    return str ? str.replace(/['"]/g, '') : str
}

// api calling function:
const apiCall = async (apiData) => {
    const apiValue = await axios.post(
        process.env.CREATE_ADDRESS,
        apiData,
        { headers: apiKey, httpsAgent: httpsAgent }
    );
    return apiValue;
};

const generateSiteCode = async (city, reqId) => {
    try {
        console.log("city", city)
        const autoCode = crypto.randomBytes(4).toString("hex");
        let siteCode = city.toUpperCase() + "-" + autoCode.toUpperCase();
        return siteCode;
    } catch (error) {
        console.log(error, "!..generateSiteCode")
        const quote = await NewQuote.findOne({ reqId: reqId });
        const errorMessage = city === undefined
            ? "City parameter was undefined"
            : `Error: ${error.message} (Received city: ${city})`;

        await NseErrLog.create({
            reqId: reqId,
            urlPath: "generateSiteCode",
            message: errorMessage,
            stack: error.stack || "No stack trace",
            responseData: error.response?.data || "No response data",
            quoteType: quote?.quoteType,
            // config: JSON.stringify(error.config) || "No config data",
            errorDetails: JSON.stringify(error),
            date: new Date(),
            isoDate: new Date(),
        });
        try {
            errorMail.errorMail(reqId);
        } catch (mailErr) {
            console.error("Failed to send error email:", mailErr);
        }
        throw "Temporary service outage. Please try again later.";
    }

};

const shippDataSubmit = async (reqId, sendValue, ebsAccountNo, point) => {
    for (const [i, dataValue] of sendValue.entries()) {
        let shipSiteCode = await generateSiteCode(dataValue.city, reqId);
        let shipAdress = {
            ACCOUNT_NUMBER: ebsAccountNo,
            SITE_CODE: shipSiteCode,
            ADDRESS1: dataValue.address1,
            ADDRESS2: dataValue.address2,
            ADDRESS3: dataValue.address3,
            CITY: dataValue.city,
            STATE: dataValue.state,
            POSTAL_CODE: dataValue.pinCode,
            SITE_USE_CODE: "SHIP_TO",
            ORG_ID: "82",
            GST_NO: dataValue.gst,
            COUNTRY_CODE: "IN",
        }
        let ship_to;
        try {
            ship_to = await apiCall(shipAdress);
        } catch (error) {
            console.log("dfjsdvbfjvsdjhvfsdh")
            throw "Third Party API Error While Shipping Data";
        }
        const updateData = await NewQuote.updateOne(
            {
                "reqId": reqId,
                "pointDetails.count": i + 1 // Specify the count to identify the correct subdocument
            },
            {
                $set: {
                    [`pointDetails.$.${point}.0.shipping.siteCode`]: shipSiteCode,
                    [`pointDetails.$.${point}.0.shipping.shipTo`]: ship_to.data.SITE_USE_ID,
                }
            }
        );

    }
}
// const billingSubmit = async (reqId, dataValue, ebsAccountNo) => {
//     let billSiteCode = await generateSiteCode(dataValue.city);
//     let billAddress = {
//         ACCOUNT_NUMBER: ebsAccountNo,
//         SITE_CODE: billSiteCode,
//         ADDRESS1: dataValue.address1,
//         ADDRESS2: dataValue.address2,
//         ADDRESS3: dataValue.address3,
//         CITY: dataValue.city,
//         STATE: dataValue.state,
//         POSTAL_CODE: dataValue.pinCode,
//         SITE_USE_CODE: "BILL_TO",
//         ORG_ID: "82",
//         GST_NO: dataValue.gst,
//         COUNTRY_CODE: "IN",
//     }
//     let billTo;
//     try {
//         billTo = await apiCall(billAddress);
//     } catch (error) {
//         throw "Third Party API Error While Billing Data Submit";
//     }
//     console.log(billTo, "dsdhfsdvh")
//     const updateData = await NewQuote.updateOne(
//         {
//             "reqId": reqId
//         },
//         {
//             $set: {
//                 "pointDetails.$[].pointA.$[].billing.siteCode": billSiteCode,
//                 "pointDetails.$[].pointA.$[].billing.billTo": billTo.data.SITE_USE_ID,
//             }
//         }
//     );

// }
// const shippingSubmit = async (reqId, dataValue, ebsAccountNo) => {
//     let shipSiteCode = await generateSiteCode(dataValue.city);
//     let shipAddress = {
//         ACCOUNT_NUMBER: ebsAccountNo,
//         SITE_CODE: shipSiteCode,
//         ADDRESS1: dataValue.address1,
//         ADDRESS2: dataValue.address2,
//         ADDRESS3: dataValue.address3,
//         CITY: dataValue.city,
//         STATE: dataValue.state,
//         POSTAL_CODE: dataValue.pinCode,
//         SITE_USE_CODE: "SHIP_TO",
//         ORG_ID: "82",
//         GST_NO: dataValue.gst,
//         COUNTRY_CODE: "IN",
//     }
//     let shipTo;
//     try {
//         shipTo = await apiCall(shipAddress);
//     } catch (error) {
//         throw "Third Party API Error While Shipping Data Submit";
//     }
//     console.log(shipTo.data.SITE_USE_ID, "dsdhfsdvh")
//     const updateData = await NewQuote.updateOne(
//         {
//             "reqId": reqId
//         },
//         {
//             $set: {
//                 "pointDetails.$[].pointA.$[].shipping.siteCode": shipSiteCode,
//                 "pointDetails.$[].pointA.$[].shipping.shipTo": shipTo.data.SITE_USE_ID,
//             }
//         }
//     );

// }
// const shippingSubmitPointB = async (reqId, shippingDataPointB, ebsAccountNo) => {
//     console.log(shippingDataPointB)
//     let shippingDetailsPointB = [];
//     for (const [i, dataValue] of shippingDataPointB.entries()) {
//         let shipTo;
//         let shipSiteCode = await generateSiteCode(dataValue.city);
//         // if (!dataValue.isAddressPosted) {

//         let shipAddress = {
//             ACCOUNT_NUMBER: ebsAccountNo,
//             SITE_CODE: shipSiteCode,
//             ADDRESS1: dataValue.address1,
//             ADDRESS2: dataValue.address2,
//             ADDRESS3: dataValue.address3,
//             CITY: dataValue.city,
//             STATE: dataValue.state,
//             POSTAL_CODE: dataValue.pinCode,
//             SITE_USE_CODE: "SHIP_TO",
//             ORG_ID: "82",
//             GST_NO: dataValue.gst,
//             COUNTRY_CODE: "IN",
//         };
//         try {
//             shipTo = await apiCall(shipAddress);
//         } catch (error) {
//             throw new Error("Third Party API Error While PointB Shipping Data Submit");
//         }
//         // }

//         const updateData = await NewQuote.findOne(
//             { "reqId": reqId },
//             { "pointDetails": 1 }
//         );
//         let updatePointB = updateData.pointDetails[0].pointB[i];
//         // if (!!dataValue.isAddressPosted) {
//         updatePointB.siteCode = shipSiteCode;
//         updatePointB.shipTo = shipTo.data.SITE_USE_ID;

//         const updateAddress = await db.collection("popaddress").findOneAndUpdate({ address: dataValue.dataCenterName }, {
//             $set: {
//                 gst: dataValue.gst,
//                 siteCode: shipSiteCode,
//                 shipTo: shipTo.data.SITE_USE_ID,
//                 isAddressPosted: true
//             }
//         })
//         // }
//         shippingDetailsPointB.push(updatePointB);
//     }
//     const assignSiteValue = await NewQuote.findOneAndUpdate(
//         { reqId },
//         {
//             $set: {
//                 "pointDetails.0.pointB": shippingDetailsPointB // Update pointB of the first element in pointDetails array
//             }
//         },
//         { new: true } // Return the updated document
//     );
// }


//temproary
const billingSubmit = async (req, reqId, dataValue, ebsAccountNo, routerCount) => {
    let SITE_USE_ID;
    let SITE_USE_ID_1 = 0;
    let billSiteCode = await generateSiteCode(dataValue.city, reqId);
    let billAddress = {
        ACCOUNT_NUMBER: ebsAccountNo,
        SITE_CODE: billSiteCode,
        ADDRESS1: removeQuotes(dataValue.address1),
        ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
        ADDRESS3: removeQuotes(dataValue.address3),
        CITY: dataValue.city,
        STATE: dataValue.state,
        POSTAL_CODE: dataValue.pinCode,
        SITE_USE_CODE: "BILL_TO",
        ORG_ID: "82",
        GST_NO: dataValue.gst,
        COUNTRY_CODE: "IN",
    }
    console.log("billAddress", billAddress)
    let billAddress1 = {
        ...billAddress, ORG_ID: "425"
    }
    console.log("billAddress1", billAddress1)

    let billTo;
    let billTo1;
    let result;
    if (!routerCount) {
        //await connectDB(mainDb);
        try {
            billTo = await apiCall(billAddress);
            result = billTo.data;
            SITE_USE_ID = billTo.data.SITE_USE_ID ? billTo.data.SITE_USE_ID : billTo.data.MATCHING[0].SITE_USE_ID;
        } catch (error) {
            console.log(error, "!..billAddress1")
            const quote = await NewQuote.findOne({ reqId: reqId });
            await NseErrLog.create({
                reqId: reqId,
                urlPath: "billingSubmit",
                message: error.message || "Unknown Error",
                stack: error.stack || "No stack trace",
                quoteType: quote?.quoteType,
                responseData: error.response?.data || "No response data",
                //config: JSON.stringify(error.config) || "No config data",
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
    } else {
        try {
            console.log(billAddress);
            billTo = await apiCall(billAddress);
            result = billTo.data;
            SITE_USE_ID = billTo.data.SITE_USE_ID ? billTo.data.SITE_USE_ID : billTo.data.MATCHING[0].SITE_USE_ID;

        } catch (error) {
            console.log(error, "!..billAddress2")
            const quote = await NewQuote.findOne({ reqId: reqId });
            await NseErrLog.create({
                reqId: reqId,
                urlPath: "billingSubmit",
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
        try {
            billTo1 = await apiCall(billAddress1);
            result = billTo1.data;
            SITE_USE_ID_1 = billTo1.data.SITE_USE_ID ? billTo1.data.SITE_USE_ID : billTo1.data.MATCHING[0].SITE_USE_ID;
        } catch (error) {
            console.log(error, "!..billAddress3")
            const quote = await NewQuote.findOne({ reqId: reqId });
            await NseErrLog.create({
                reqId: reqId,
                urlPath: "billingSubmit",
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
    }
    const updateData = await NewQuote.updateOne(
        {
            "reqId": reqId
        },
        {
            $set: {
                "pointDetails.$[].pointA.$[].billing.siteCode": billSiteCode,
                "pointDetails.$[].pointA.$[].billing.billTo": SITE_USE_ID,
                "pointDetails.$[].pointA.$[].billing.billTo1": SITE_USE_ID_1,
            }
        }
    );
    return result
}
const shippingSubmit = async (req, reqId, dataValue, ebsAccountNo, routerCount) => {
    let shipSiteCode = await generateSiteCode(dataValue.city, reqId);
    let shipAddress = {
        ACCOUNT_NUMBER: ebsAccountNo,
        SITE_CODE: shipSiteCode,
        ADDRESS1: removeQuotes(dataValue.address1),
        ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
        ADDRESS3: removeQuotes(dataValue.address3),
        CITY: dataValue.city,
        STATE: dataValue.state,
        POSTAL_CODE: dataValue.pinCode,
        SITE_USE_CODE: "SHIP_TO",
        ORG_ID: "82",
        GST_NO: dataValue.gst,
        COUNTRY_CODE: "IN",
    }
    console.log("shipAddress", shipAddress)
    let shipAddress1 = {
        ...shipAddress, ORG_ID: "425"
    }
    console.log("shipAddress1", shipAddress1)

    let shipTo;
    let shipTo1;
    let SITE_USE_ID;
    let SITE_USE_ID_1 = 0;
    let result;
    if (!routerCount) {
        try {
            shipTo = await apiCall(shipAddress);
            result = shipTo.data;
            SITE_USE_ID = shipTo.data.SITE_USE_ID ? shipTo.data.SITE_USE_ID : shipTo.data.MATCHING[0].SITE_USE_ID;
        } catch (error) {
            console.log(error, "!..shipAddress1")
            const quote = await NewQuote.findOne({ reqId: reqId });
            await NseErrLog.create({
                reqId: reqId,
                urlPath: "shippingSubmit",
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
    } else {
        try {
            shipTo = await apiCall(shipAddress);
            result = shipTo.data;
            SITE_USE_ID = shipTo.data.SITE_USE_ID ? shipTo.data.SITE_USE_ID : shipTo.data.MATCHING[0].SITE_USE_ID;
        } catch (error) {
            console.log(error, "!..shipAddress2")
            const quote = await NewQuote.findOne({ reqId: reqId });
            await NseErrLog.create({
                reqId: reqId,
                urlPath: "shippingSubmit",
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
        try {
            shipTo1 = await apiCall(shipAddress1);
            result = shipTo1.data;
            SITE_USE_ID_1 = shipTo1.data.SITE_USE_ID ? shipTo1.data.SITE_USE_ID : shipTo1.data.MATCHING[0].SITE_USE_ID;
        } catch (error) {
            console.log(error, "!..shipAddress3")
            const quote = await NewQuote.findOne({ reqId: reqId });
            await NseErrLog.create({
                reqId: reqId,
                urlPath: "shippingSubmit",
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
    }

    console.log(SITE_USE_ID, "dsdhfsdvh")
    // let SITE_USE_ID=shipTo.data.SITE_USE_ID?shipTo.data.SITE_USE_ID:shipTo.data.MATCHING[0].SITE_USE_ID;
    const updateData = await NewQuote.updateOne(
        {
            "reqId": reqId
        },
        {
            $set: {
                "pointDetails.$[].pointA.$[].shipping.siteCode": shipSiteCode,
                "pointDetails.$[].pointA.$[].shipping.shipTo": SITE_USE_ID,
                "pointDetails.$[].pointA.$[].shipping.shipTo1": SITE_USE_ID_1,
            }
        }
    );
    return result;
}
const shippingSubmitPointB = async (req, reqId, shippingDataPointB, ebsAccountNo, routerCount) => {
    let shippingDetailsPointB = [];
    let result;
    let result1 = 1;
    for (const [i, dataValue] of shippingDataPointB.entries()) {
        let shipTo;
        let shipTo1;
        let shipSiteCode = await generateSiteCode(dataValue.city, reqId);
        // if (!dataValue.isAddressPosted) {

        let shipAddress = {
            ACCOUNT_NUMBER: ebsAccountNo,
            SITE_CODE: shipSiteCode,
            ADDRESS1: removeQuotes(dataValue.address1),
            ADDRESS2: dataValue.address2 ? removeQuotes(dataValue.address2) : "-",
            ADDRESS3: removeQuotes(dataValue.address3),
            CITY: dataValue.city,
            STATE: dataValue.state,
            POSTAL_CODE: dataValue.pinCode,
            SITE_USE_CODE: "SHIP_TO",
            ORG_ID: "82",
            GST_NO: dataValue.gst,
            COUNTRY_CODE: "IN",
        };
        console.log("shipAddress", shipAddress)
        let shipAddress1 = {
            ...shipAddress, ORG_ID: "425"
        }
        console.log("shipAddress1", shipAddress1)
        let SITE_USE_ID;
        let SITE_USE_ID_1 = 0;
        if (!routerCount) {
            try {
                shipTo = await apiCall(shipAddress);
                if (i == 0) {
                    result = shipTo.data
                } else {
                    result1 = shipTo.data
                }
                SITE_USE_ID = shipTo.data.SITE_USE_ID ? shipTo.data.SITE_USE_ID : shipTo.data.MATCHING[0].SITE_USE_ID;
            } catch (error) {
                console.log(error, "!..shipAddressB1")
                const quote = await NewQuote.findOne({ reqId: reqId });
                await NseErrLog.create({
                    reqId: reqId,
                    urlPath: "shippingSubmitPointB",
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
        } else {
            try {
                shipTo = await apiCall(shipAddress);
                if (i == 0) {
                    result = shipTo.data
                } else {
                    result1 = shipTo.data
                }
                SITE_USE_ID = shipTo.data.SITE_USE_ID ? shipTo.data.SITE_USE_ID : shipTo.data.MATCHING[0].SITE_USE_ID;
            } catch (error) {
                console.log(error, "!..shipAddressB2")
                const quote = await NewQuote.findOne({ reqId: reqId });
                await NseErrLog.create({
                    reqId: reqId,
                    urlPath: "shippingSubmitPointB",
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

            try {
                shipTo1 = await apiCall(shipAddress1);
                if (i == 0) {
                    result = shipTo1.data
                } else {
                    result1 = shipTo1.data
                }
                SITE_USE_ID_1 = shipTo1.data.SITE_USE_ID ? shipTo1.data.SITE_USE_ID : shipTo1.data.MATCHING[0].SITE_USE_ID;
            } catch (error) {
                console.log(error, "!..shipAddressB3")
                const quote = await NewQuote.findOne({ reqId: reqId });
                await NseErrLog.create({
                    reqId: reqId,
                    urlPath: "shippingSubmitPointB",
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
        }
        console.log(SITE_USE_ID, "fdfgsdf")

        const updateData = await NewQuote.findOne(
            { "reqId": reqId },
            { "pointDetails": 1 }
        );
        let updatePointB = updateData.pointDetails[0].pointB[i];
        // if (!!dataValue.isAddressPosted) {
        updatePointB.siteCode = shipSiteCode;
        updatePointB.shipTo = SITE_USE_ID;
        updatePointB.shipTo1 = SITE_USE_ID_1;


        const updateAddress = await db.collection("popaddress").findOneAndUpdate({ address: dataValue.dataCenterName }, {
            $set: {
                gst: dataValue.gst,
                siteCode: shipSiteCode,
                shipTo: SITE_USE_ID,
                shipTo1: SITE_USE_ID_1,
                isAddressPosted: true
            }
        })
        // }
        shippingDetailsPointB.push(updatePointB);
    }
    const assignSiteValue = await NewQuote.findOneAndUpdate(
        { reqId },
        {
            $set: {
                "pointDetails.0.pointB": shippingDetailsPointB // Update pointB of the first element in pointDetails array
            }
        },
        { new: true } // Return the updated document
    );

    return { result, result1 }
}

function groupAndAlignByMultiLinkId(data) {
    const grouped = {};

    // Group by MULTI_LINK_ID
    data.forEach(item => {
        const multiLinkId = item.MULTI_LINK_ID;

        if (!grouped[multiLinkId]) {
            grouped[multiLinkId] = [];
        }

        grouped[multiLinkId].push(item);
    });

    // Create an ordered array with L1 first and L2 next
    const orderedKeys = ['L1', 'L2'];
    const orderedArray = [];

    orderedKeys.forEach(key => {
        if (grouped[key]) {
            orderedArray.push(...grouped[key]);
        }
    });

    return orderedArray;
}

exports.get_address_info = async (req, res, next) => {
    // const body = req.body;
    // const reqid = body.reqId;
    let { ebsAccountNo, type } = req.body;//req.ebsaccountNo 
    console.log("req.body", req.body)
    type = type == "stl" ? 82 : 425;
    const headers = {
        username: process.env.TO_GET_ERP_ADDRESS_USERNAME,
        password: process.env.TO_GET_ERP_ADDRESS_PASSWORD,
        apikey: process.env.POSTERP_KEY
    };
    const getShipToStates = async () => {
        const shipTo = await axios.get(
            `${process.env.GET_STATE}n_customer_no=${ebsAccountNo}&v_site_use_code=BILL_TO&n_org_id=${type}`,
            { headers },
            { httpsAgent }
        );
        console.log(shipTo.data)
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
        /* const list = stateList.map((item) => {
            return item.STATE
        }) */
        const uniqueStates = [...new Set(
            stateList
                .map(item => item.STATE)
                .filter(Boolean)
        )];
        res.send({
            status: "Success",
            state_list: uniqueStates
        });
    } catch (err) {
        next(err);
    }
};
exports.get_address_list = async (req, res, next) => {
    let { stateName, ebsaccountNo, type } = req.body;
    type = type == "stl" ? 82 : 425
    try {
        if (!stateName && !ebsaccountNo) {
            throw "Missing credentials";
        }
        const headers = {
            username: process.env.TO_GET_ERP_ADDRESS_USERNAME,
            password: process.env.TO_GET_ERP_ADDRESS_PASSWORD,
            apikey: process.env.POSTERP_KEY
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
        bill_to_list = bill_to.data.n_address;
        res.send({
            status: "Success",
            bill_to: bill_to_list,
        });
    } catch (err) {
        next(err);
    }
};
exports.postBillAdderss = async (req, res, next) => {
    const { refId, isShippinGst, shippingGstNo, isShippinGstB, isShippinGstB1, shippingGstNoB, shippingGstNoB1, addressType, billingAddress, pageTracker, ebsAccountNo } = req.body;
    try {
        // const { refId } = req.body;
        const quoteref = await NewQuote.findOne({ _id: refId });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quoteref;
        let address1Length = billingAddress.address1.length;
        const quote = await NewQuote.findOne({ reqId })
        if (!quote) throw "ReqId not found"

        //const originalId = await NewQuote.findOne({ _id: refId });
        console.log("originalId", quote.ebsAccountNo, quote._id)
        console.log("ebsAccountNo", ebsAccountNo)
        console.log("refId", refId)
        if (quote.ebsAccountNo !== ebsAccountNo && quote._id !== refId) {
            return res
                .status(200)
                .send({ status: "Error", message: "The customer's Request ID does not match the request" });
        } else {
            const existingQuote = await NewQuote.findOne({ _id: refId });
            if (
                existingQuote.status === "DRAFT" ||
                existingQuote.status === "Draft" ||
                existingQuote.status === "Awaiting Signature"
            ) {
                if (address1Length < 10 && !billingAddress.address2) throw "Address2 is required"
                const billing = {
                    ...billingAddress,
                    addressType,
                    gst: !billingAddress.gst ? "UNREGISTERED" : billingAddress.gst
                };
                const updateData = await NewQuote.updateOne(
                    {
                        reqId
                    },
                    {
                        $set: {
                            pageTracker,
                            isShippinGst,
                            "pointDetails.$[].pointA.$[].shipping.gst": !shippingGstNo ? "UNREGISTERED" : shippingGstNo,
                            "pointDetails.$[].pointA.$[].billing": billing,
                            status: "DRAFT"
                        }
                    }
                );
                let shippingPointB = await NewQuote.findOne({ reqId }).select({ pointDetails: 1, _id: 0 });
                let valuePointB = shippingPointB.pointDetails[0].pointB;
                let gstDataPointB = [];
                for (const [i, dataValue] of valuePointB.entries()) {
                    let gst = i == 0 ? shippingGstNoB : shippingGstNoB1;
                    let gstData = !gst ? "UNREGISTERED" : gst;
                    let updatePointB = dataValue;
                    updatePointB.gst = gstData;
                    gstDataPointB.push(updatePointB)
                }
                const assignGstValue = await NewQuote.findOneAndUpdate(
                    { reqId },
                    {
                        $set: {
                            "pointDetails.0.pointB": gstDataPointB,
                            isShippinGstB, isShippinGstB1
                        }
                    },
                    { new: true } // Return the updated document
                );
                logger.info(`${req.path} -- ${req.method} -- Success`);
                res.send({ status: "Success" })
            } else {
                return res
                    .status(200)
                    .send({ status: "Error", message: "Your document has already been signed." });
            }
        }


    } catch (error) {
        next(error);
    }
},
    exports.getPriceList = async (req, res, next) => {
        const { refId, ebsAccountNo } = req.body;
        try {

            // const { refId } = req.body;
            const quoteref = await NewQuote.findOne({ _id: refId });
            if (!quoteref) {
                return res
                    .status(200)
                    .send({ status: "Error", message: "ReferenceId not found" });
            }
            const { reqId } = quoteref;
            const quote = await NewQuote.findOne({ reqId })

            //const originalId = await NewQuote.findOne({ _id: refId });
            console.log("originalId", quote.ebsAccountNo, quote._id)
            console.log("ebsAccountNo", ebsAccountNo)
            console.log("refId", refId)
            if (quote.ebsAccountNo !== ebsAccountNo && quote._id !== refId) {
                return res
                    .status(200)
                    .send({
                        status: "Error",
                        message: "The customer's Request ID does not match the request"
                    });
            }
            else {
                const existingQuote = await NewQuote.findOne({ _id: refId });
                if (
                    existingQuote.status === "DRAFT" ||
                    existingQuote.status === "Draft" ||
                    existingQuote.status === "Awaiting Signature"
                ) {

                    if (!quote) throw "ReqId not found"
                    const conditionA = await db.collection("conditions").find({ name: "p2p-new-arc-pointA" }, { projection: { _id: 0 } }).toArray();
                    const conditionB = await db.collection("conditions").find({ name: "p2p-new-arc-pointB" }, { projection: { _id: 0 } }).toArray();
                    let priceList = quote.bandwidthPriceValue;
                    const pointA = quote.pointDetails[0].pointA[0].shipping.city;
                    const pointB_link_1 = quote.pointDetails[0].pointB[0].city;
                    const pointB_link_2 = quote?.pointDetails[0]?.pointB[1]?.city || "";
                    priceList.pointA = pointA,
                        priceList.pointB_link_1 = pointB_link_1;
                    priceList.pointB_link_2 = pointB_link_2
                    priceList.PointAMinArc = conditionA[0].min
                    priceList.PointBMinArc = conditionB[0].min

                    console.log(pointB_link_1);
                    logger.info(`${req.path} -- ${req.method} -- Success`);
                    res.send({ status: "Success", data: priceList })
                } else {
                    return res
                        .status(200)
                        .send({ status: "Error", message: "Your document has already been signed." });
                }
            }
        } catch (error) {
            console.log(error)
            next("The customer's Request ID does not match the request");
        }
    }
// const validGstcheck = async (reqId) => {
//     const quote = await NewQuote.findOne({ reqId });
//     if (!quote) {
//         return { status: "Error", message: "Quote not found" };
//     }

//     const gstcheck = ["UNREGISTERED", "-", "", null, undefined];
//     const isInvalidGST = (gst) =>
//         !gst || gstcheck.includes(gst.trim?.().toUpperCase?.() || gst);

//     const invalidValues = [null, undefined, "", "-", false];
//     const pointDetails = quote.pointDetails || [];

//     for (const point of pointDetails) {
//         const pointA = point.pointA?.[0];
//         const pointB = point.pointB || [];

//         const billing = pointA?.billing;
//         if (billing.addressType === "sameas") {

//         } else if (billing && isInvalidGST(billing.gst)) {
//             const invalidFlag = invalidValues.includes(billing.isBillingGst);
//             /*  const invalidDoc =
//                  invalidValues.includes(billing.document_name?.trim?.()) ||
//                  billing.document_name?.trim?.() === ""; */
//             if (invalidFlag /* || invalidDoc */) {
//                 return {
//                     status: "Error",
//                     message: "Please update GST No in Billing Address before proceeding.",
//                 };
//             }
//         }

//         const shipping = pointA?.shipping;
//         if (shipping && isInvalidGST(shipping.gst)) {
//             const invalidFlag = invalidValues.includes(quote.isShippinGst);
//             if (invalidFlag) {
//                 return {
//                     status: "Error",
//                     message: "Please update GST No in Shipping Address before proceeding.",
//                 };
//             }
//         }

//         for (let i = 0; i < pointB.length; i++) {
//             const b = pointB[i];
//             if (isInvalidGST(b?.gst)) {
//                 const invalidFlag =
//                     i === 0
//                         ? invalidValues.includes(quote.isShippinGstB)
//                         : invalidValues.includes(quote.isShippinGstB1);
//                 if (invalidFlag) {
//                     return {
//                         status: "Error",
//                         message: `Please update GST No in Shipping Address for PointB Link${i + 1} before proceeding.`,
//                     };
//                 }
//             }
//         }
//     }

//     return { status: "Success" };
// };

const validGstcheck = async (reqId) => {

    const quote = await NewQuote.findOne({ reqId });

    if (!quote) {
        return { status: "Error", message: "Quote not found", };
    }

    const gstcheck = ["UNREGISTERED", "-", "", null, undefined];

    const isInvalidGST = (gst) =>
        !gst || gstcheck.includes(gst?.trim?.().toUpperCase?.() || gst);

    const pointDetails = quote.pointDetails || [];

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

    for (const point of pointDetails) {

        const pointA = point?.pointA?.[0];

        const pointB = point?.pointB || [];

        const billing = pointA?.billing;

        if (
            billing &&
            billing?.addressType !== "sameas" &&
            isInvalidGST(billing?.gst)
        ) {

            const fileExists = checkNoGstFile(quote?.ebsAccountNo, billing?.state);

            if (!fileExists) {
                return { status: "Error", message: "No GST document not uploaded for Billing Address", };
            }
        }

        const shipping = pointA?.shipping;

        if (
            shipping &&
            isInvalidGST(shipping?.gst)
        ) {

            const fileExists = checkNoGstFile(quote?.ebsAccountNo, shipping?.state);

            if (!fileExists) {
                return { status: "Error", message: "No GST document not uploaded for Shipping Address", };
            }
        }

        for (let i = 0; i < pointB.length; i++) {

            const b = pointB[i];

            if (isInvalidGST(b?.gst)) {

                const fileExists = checkNoGstFile(quote?.ebsAccountNo, b?.state);

                if (!fileExists) {
                    return { status: "Error", message: `No GST document not uploaded for PointB Link${i + 1} Shipping Address`, };
                }
            }
        }
    }

    return {
        status: "Success",
    };
};
exports.postPoDetails = async (req, res, next) => {
    let { ebsAccountNo, refId, isPoDetails, poRefNo, poDate, otcPointALink1,
        otcPointBLink1,
        arcPointALink1,
        arcPointBLink1,
        otcPointALink2,
        otcPointBLink2,
        arcPointALink2,
        arcPointBLink2 } = req.body;
    try {
        //const { refId } = req.body;
        const quoteref = await NewQuote.findOne({ _id: refId });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quoteref;

        const originalId = await NewQuote.findOne({ _id: refId });
        console.log("originalId", originalId.ebsAccountNo, originalId._id)
        console.log("ebsAccountNo", ebsAccountNo)
        console.log("refId", refId)
        if (originalId.ebsAccountNo !== ebsAccountNo && originalId._id !== refId) {
            return res
                .status(200)
                .send({ status: "Error", message: "The customer's Request ID does not match the request" });
        }
        else {
            const existingQuote = await NewQuote.findOne({ _id: refId });
            if (
                existingQuote.status === "DRAFT" ||
                existingQuote.status === "Draft" ||
                existingQuote.status === "Awaiting Signature"
            ) {
                const gstResult = await validGstcheck(reqId);
                if (gstResult.status === "Error") {
                    return res.status(200).json(gstResult);
                }

                const conditionA = await db.collection("conditions").find({ name: "p2p-new-arc-pointA" }, { projection: { _id: 0 } }).toArray();
                const conditionB = await db.collection("conditions").find({ name: "p2p-new-arc-pointB" }, { projection: { _id: 0 } }).toArray();
                if (quoteref.ebsAccountNo !== "647190") {
                    if (parseInt(arcPointALink1) < conditionA[0].min) throw `Enter arc value with a minimum of ${conditionA[0].min} in PointA ARC Link1`
                    if (parseInt(arcPointALink2) < conditionA[0].min) throw `Enter arc value with a minimum of ${conditionA[0].min} in PointA ARC Link2`
                    if (parseInt(arcPointBLink1) < conditionB[0].min) throw `Enter arc value with a minimum of ${conditionB[0].min} in PointB ARC Link1`
                    if (parseInt(arcPointBLink2) < conditionB[0].min) throw `Enter arc value with a minimum of ${conditionB[0].min} in PointB ARC Link2`
                }
                otcPointALink1 = parseFloat(otcPointALink1) ? parseFloat(otcPointALink1).toFixed(2) : parseFloat(otcPointALink1);
                otcPointBLink1 = parseFloat(otcPointBLink1) ? parseFloat(otcPointBLink1).toFixed(2) : parseFloat(otcPointBLink1);
                arcPointALink1 = parseFloat(arcPointALink1) ? parseFloat(arcPointALink1).toFixed(2) : parseFloat(arcPointALink1);
                arcPointBLink1 = parseFloat(arcPointBLink1) ? parseFloat(arcPointBLink1).toFixed(2) : parseFloat(arcPointBLink1);
                otcPointALink2 = parseFloat(otcPointALink2) ? parseFloat(otcPointALink2).toFixed(2) : parseFloat(otcPointALink2);
                otcPointBLink2 = parseFloat(otcPointBLink2) ? parseFloat(otcPointBLink2).toFixed(2) : parseFloat(otcPointBLink2);
                arcPointALink2 = parseFloat(arcPointALink2) ? parseFloat(arcPointALink2).toFixed(2) : parseFloat(arcPointALink2);
                arcPointBLink2 = parseFloat(arcPointBLink2) ? parseFloat(arcPointBLink2).toFixed(2) : parseFloat(arcPointBLink2);
                let poIsoDate = isPoDetails ? poDate : new Date().toISOString();
                poRefNo = isPoDetails ? poRefNo : `PO-${reqId}`;
                poDate = isPoDetails
                    ? moment(poDate).format("DD-MMM-YY").toUpperCase()
                    : moment().format("DD-MMM-YY").toUpperCase();
                const quote = await NewQuote.findOne({ reqId })
                if (!quote) throw "ReqId not found"
                let bandwidthPriceValue;
                if (quote.noOfLinks == "single") {
                    let totalOtc = (parseFloat(otcPointALink1) + parseFloat(otcPointBLink1)).toFixed(2);
                    let totalArc = (parseFloat(arcPointALink1) + parseFloat(arcPointBLink1)).toFixed(2);
                    bandwidthPriceValue = {
                        totalOtc, totalArc,
                        otcPointALink1: otcPointALink1, otcPointBLink1: otcPointBLink1, arcPointALink1: arcPointALink1, arcPointBLink1: arcPointBLink1
                    }
                } else {
                    let totalOtc = (parseFloat(otcPointALink1) + parseFloat(otcPointBLink1) + parseFloat(otcPointALink2) + parseFloat(otcPointBLink2)).toFixed(2);
                    let totalArc = (parseFloat(arcPointALink1) + parseFloat(arcPointBLink1) + parseFloat(arcPointALink2) + parseFloat(arcPointBLink2)).toFixed(2);
                    bandwidthPriceValue = {
                        totalOtc, totalArc,
                        otcPointALink1: otcPointALink1, otcPointBLink1: otcPointBLink1, arcPointALink1: arcPointALink1, arcPointBLink1: arcPointBLink1,
                        otcPointALink2: otcPointALink2,
                        otcPointBLink2: otcPointBLink2,
                        arcPointALink2: arcPointALink2,
                        arcPointBLink2: arcPointBLink2
                    }
                }

                let existingPoDetails = quote?.poDetails || {};
                console.log("Existing poDetails:", existingPoDetails);

                let poDetails = {
                    isPoDetails,
                    poRefNo,
                    poDate,
                    poIsoDate,

                    isPoDoc: existingPoDetails.isPoDoc ?? null,
                    iscafDoc: existingPoDetails.iscafDoc ?? null,
                };

                let routerCount = quote.routerCount;
                const postPoDetails = await NewQuote.findOneAndUpdate({ reqId }, { poDetails, /* pageTracker: "poNumber", status: "Awaiting Signature", */ bandwidthPriceValue }
                );
                const shippingData = postPoDetails.pointDetails[0].pointA[0].shipping;
                const billingData = postPoDetails.pointDetails[0].pointA[0].billing;
                const shippingDataPointB = postPoDetails.pointDetails[0].pointB;
                console.log("shippingDataPointB", shippingDataPointB)
                let billPushAddress;
                console.log(postPoDetails, "12345")
                console.log("billingData===", billingData)
                const excludedTypes = ["stl", "sdsl"];
                const type = billingData.addressType;
                if (billingData.addressType !== "stl" || billingData.addressType !== "sdsl") {
                    //if (!excludedTypes.includes(billingData.addressType)) {
                    console.log("inside billing address api call")
                    billPushAddress = await billingSubmit(req, reqId, billingData, postPoDetails.ebsAccountNo, routerCount)
                };
                const pushAddress = await shippingSubmit(req, reqId, shippingData, postPoDetails.ebsAccountNo, routerCount);
                const pushAddressPointB = await shippingSubmitPointB(req, reqId, shippingDataPointB, postPoDetails.ebsAccountNo, routerCount);
                // if (billPushAddress.STATUS == "S" && pushAddress.STATUS == "S" && pushAddressPointB.result.STATUS == "S" && (pushAddressPointB.result1.STATUS == "S" || pushAddressPointB.result1 == 1) ) {
                logger.info(`${req.path} -- ${req.method} -- Success`);

                let totalOtcPrice = 0;
                let totalArcPrice = 0;

                if (quote.vas_link && Array.isArray(quote.vas_link)) {
                    quote.vas_link.forEach(link => {
                        if (link.getVas && Array.isArray(link.getVas)) {
                            link.getVas.forEach(vas => {
                                totalOtcPrice += vas.otc ? Number(vas.otc) : 0;
                                totalArcPrice += vas.arc ? Number(vas.arc) : 0;
                                /*  total_sdsl_Price += vas.otc ? Number(vas.otc) : 0; */
                            });
                        }
                    });
                }

                const total_sdsl_Price = totalOtcPrice + totalArcPrice

                if (bandwidthPriceValue) {
                    totalOtcPrice += bandwidthPriceValue.totalOtc ? Number(bandwidthPriceValue.totalOtc) : 0;
                    totalArcPrice += bandwidthPriceValue.totalArc ? Number(bandwidthPriceValue.totalArc) : 0;
                } else {
                    totalOtcPrice += quote.bandwidthPriceValue.totalOtc ? Number(quote.bandwidthPriceValue.totalOtc) : 0;
                    totalArcPrice += quote.bandwidthPriceValue.totalArc ? Number(quote.bandwidthPriceValue.totalArc) : 0;
                }

                console.log("Final Total OTC Price:", totalOtcPrice);
                console.log("Final Total ARC Price:", totalArcPrice);

                const totalPrice = totalOtcPrice + totalArcPrice
                const priceUpdate = await NewQuote.findOneAndUpdate(
                    { reqId },
                    {
                        totalOtc: totalOtcPrice,
                        totalArc: totalArcPrice,
                        totalPrice: totalPrice,
                        total_stl_Price: totalPrice - total_sdsl_Price,
                        total_sdsl_Price: total_sdsl_Price,
                        pageTracker: "poNumber",
                        status: "Awaiting Signature",

                    }
                );
                res.send({ status: "Success", reqId })
                // } else {
                //     let data = {
                //         status: "E",
                //         billing: {
                //             status: billPushAddress.STATUS == "S" ? "S" : "E",
                //             data: billPushAddress.STATUS == "S" ? [] : billPushAddress.MATCHING
                //         },
                //         shippingPointA: {
                //             status: pushAddress.STATUS == "S" ? "S" : "E",
                //             data: pushAddress.STATUS == "S" ? [] : pushAddress.MATCHING
                //         },
                //         link1PointA: {
                //             status: pushAddressPointB.STATUS == "S" ? "S" : "E",
                //             data: pushAddressPointB.STATUS == "S" ? [] : pushAddressPointB.result.MATCHING
                //         }
                //     }


                //     if (quote.noOfLinks === "dual") {
                //         data.link2PointB = {
                //             status: (pushAddressPointB.STATUS == "S" || pushAddressPointB.result1 == 1) ? "S" : "E",
                //             data: (pushAddressPointB.STATUS == "S" || pushAddressPointB.result1 == 1) ? [] : pushAddressPointB.result1.MATCHING
                //         }
                //     }
                //     logger.info(`${req.path} -- ${req.method} -- Success`);
                //     res.send(data)
                // }

            } else {
                return res
                    .status(200)
                    .send({ status: "Error", message: "Your document has already been signed." });
            }
        }

    } catch (error) {
        /* const quoteref = await NewQuote.findOne({ _id: refId });
        const { reqId } = quoteref;   */

        next(error);
    }
},
    exports.getRoutertype = async (req, res, next) => {
        try {
            const routers = await db.collection("newprice").find({
                desc: {
                    $regex: /CISCO/i,
                    $not: /ISR/i
                }
                //desc: { $regex: /CISCO|Managed/i }
            }).toArray();

            res.status(200).json({
                status: "Success",
                count: routers.length,
                routers: routers
            });
        }
        catch (error) {
            console.log("error", error);
            next(error);
        }
    }
exports.getRouter_amctype = async (req, res, next) => {
    try {
        const routers = await db.collection("newprice").find({
            desc: {
                $regex: /ISR/i/* ,
                    $not: /ISR/i   */
            }
            //desc: { $regex: /CISCO|Managed/i }
        }).toArray();

        res.status(200).json({
            status: "Success",
            count: routers.length,
            routers: routers
        });
    }
    catch (error) {
        console.log("error", error);
        next(error);
    }
}

exports.post_new_erp_order = async (reqId, req, res, next) => {

    try {
        // let { reqId } = req.body;
        if (!reqId) {
            throw `Missing Credential`;
        }
        let headersField;
        let itemsField = [];
        let orderDate = moment().format("DD-MMM-YYYY");
        const quote = await NewQuote.findOne({ reqId })
        console.log("quote", quote)
        if (!quote) {
            throw `reqId Not Found`;
        }
        let vasOtc1;
        let vasArc1;
        let vasOtc2;
        let vasArc2;
        if (quote.routerCount !== 0) {
            let vasDetails = quote.vas_link[0].getVas;

            if (quote.routerCount == 1) {
                vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
                vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
            } else {
                let vasDetails1 = quote.vas_link[1].getVas;
                vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
                vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
                vasOtc2 = vasDetails1.map(item => item.otc).reduce((a, b) => a + b, 0);
                vasArc2 = vasDetails1.map(item => item.arc).reduce((a, b) => a + b, 0);
            }
        }
        console.log("object");
        let poData = quote.poDetails.poDate;
        headersField = {
            ID: reqId,
            OPPORTUNITY_ID: 500000123456789,
            QUOTE_ID: "OSPNSE-" + reqId,
            ORDER_TYPE: "Change",
            ORDER_DATE: orderDate,
            BS_ID: null,
            CREATED_BY: "RAJESH.HARER",//RAJESH.HARER 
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
            SITECODE: quote?.pointDetails[0]?.pointA[0]?.shipping?.siteCode,
            IS_CMS: "false",
        };
        let service_ref_line_id;

        const config = {
            headers: {
                apikey: `${process.env.POSTERP_KEY}`,
            },
        };

        // const linkData = async () => await
        //     axios.get("https://interface.sify.net/api/dc-colo/link/sequence", config)
        //         .then((response) => {
        //             if (response.data.STATUS == "S") {
        //                 return response.data.SEQUENCE.LINK_ID;
        //             }
        //         })
        //         .catch((error) => {
        //             return "Cannot get sequence API";
        //         });

        // let linkIdA = await linkData();
        // let linkIdB_1 = await linkData();
        // let linkIdB_2 = await linkData();
        // const updateLinkId = await NewQuote.findOneAndUpdate({ reqId }, { linkIdA, linkIdB_1, linkIdB_2 })
        let product = [];
        if (quote.noOfLinks == "single") {
            const pointA = {
                // LINK_ID: parseInt(linkIdA),
                netOtc: quote.bandwidthPriceValue.otcPointALink1,
                netArc: quote.bandwidthPriceValue.arcPointALink1,
                netvasOt: vasOtc1,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                linkType: quote.bandwidthDetails[0].linkType,
                linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
                shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                OPG_ATTRIBUTE41: 'Point A',
                MULTI_LINK_ID: "L1",
                // OPG_ATTRIBUTE42: parseInt(linkIdB_1)

                point_scenario: quote?.bandwidthDetails[0]?.pointA_scenario,
                connectivityType: quote?.bandwidthDetails[0]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[0]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[0]?.portHandoffType,
                portType: quote?.bandwidthDetails[0]?.portType,
                subProduct: quote?.bandwidthDetails[0]?.subProduct,
                FES_ID: quote?.bandwidthDetails[0]?.feasibilityId

            };
            product.push(pointA)
            const pointB = {
                // LINK_ID: parseInt(linkIdB_1),
                netOtc: quote.bandwidthPriceValue.otcPointBLink1,
                netArc: quote.bandwidthPriceValue.arcPointBLink1,
                netvasOt: vasOtc1,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                linkType: quote.bandwidthDetails[0].linkType,
                linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
                shipToAddress: quote.pointDetails[0].pointB[0],
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointB[0].gst,
                OPG_ATTRIBUTE41: 'Point B',
                MULTI_LINK_ID: "L1",
                // OPG_ATTRIBUTE42: parseInt(linkIdA)

                point_scenario: quote?.bandwidthDetails[0]?.pointB_scenario,
                connectivityType: quote?.bandwidthDetails[0]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[0]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[0]?.portHandoffType,
                portType: quote?.bandwidthDetails[0]?.portType,
                subProduct: quote?.bandwidthDetails[0]?.subProduct,
                FES_ID: quote?.bandwidthDetails[0]?.feasibilityId
            };
            product.push(pointB)
            if (quote.routerCount !== 0) {
                for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
                    const router_1 = {
                        netOtc: `${dataValue.otc}.00`,
                        netArc: `${dataValue.arc}.00`,
                        discountOtc: 0,
                        discountArc: 0,
                        bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                        //serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                        linkType: quote.bandwidthDetails[0].linkType,
                        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                        discountIncludesOtc: `${dataValue.otc}.00`,
                        discountIncludesArc: `${dataValue.arc}.00`,
                        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                        billToAddress: quote.pointDetails[0].pointA[0].billing,
                        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                        OPG_ATTRIBUTE41: 'Point A',
                        MULTI_LINK_ID: "L1",
                        desccc: dataValue.desc,
                        FES_ID: quote?.bandwidthDetails[0]?.feasibilityId
                    }
                    product.push(router_1)
                }
            }
        } else {
            const pointA = {
                // LINK_ID: parseInt(linkIdA),
                netOtc: quote.bandwidthPriceValue.otcPointALink1,
                netArc: quote.bandwidthPriceValue.arcPointALink1,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                linkType: quote.bandwidthDetails[0].linkType,
                linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
                shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                OPG_ATTRIBUTE41: 'Point A',
                MULTI_LINK_ID: "L1",
                FES_ID: quote?.bandwidthDetails[0]?.feasibilityId,
                // OPG_ATTRIBUTE42: parseInt(linkIdB_1)

                point_scenario: quote?.bandwidthDetails[0]?.pointA_scenario,
                connectivityType: quote?.bandwidthDetails[0]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[0]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[0]?.portHandoffType,
                portType: quote?.bandwidthDetails[0]?.portType,
                subProduct: quote?.bandwidthDetails[0]?.subProduct
            };
            product.push(pointA)
            const pointB = {
                // LINK_ID: parseInt(linkIdB_1),
                netOtc: quote.bandwidthPriceValue.otcPointBLink1,
                netArc: quote.bandwidthPriceValue.arcPointBLink1,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                linkType: quote.bandwidthDetails[0].linkType,
                linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
                shipToAddress: quote.pointDetails[0].pointB[0],
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointB[0].gst,
                OPG_ATTRIBUTE41: 'Point B',
                MULTI_LINK_ID: "L1",
                FES_ID: quote?.bandwidthDetails[0]?.feasibilityId,
                // OPG_ATTRIBUTE42: parseInt(linkIdA)

                point_scenario: quote?.bandwidthDetails[0]?.pointB_scenario,
                connectivityType: quote?.bandwidthDetails[0]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[0]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[0]?.portHandoffType,
                portType: quote?.bandwidthDetails[0]?.portType,
                subProduct: quote?.bandwidthDetails[0]?.subProduct
            };
            product.push(pointB)
            const pointA1 = {
                // LINK_ID: parseInt(linkIdA),
                netOtc: quote.bandwidthPriceValue.otcPointALink2,
                netArc: quote.bandwidthPriceValue.arcPointALink2,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[1].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[1].reqBandwidth : quote.bandwidthDetails[1].serviceProvider,
                serviceProvider: quote.bandwidthDetails[1].serviceProvider,
                linkType: quote.bandwidthDetails[1].linkType,
                linkSpeed: quote.bandwidthDetails[1].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
                shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                OPG_ATTRIBUTE41: 'Point A',
                MULTI_LINK_ID: "L2",
                FES_ID: quote?.bandwidthDetails[1]?.feasibilityId,
                // OPG_ATTRIBUTE42: parseInt(linkIdB_2)

                point_scenario: quote?.bandwidthDetails[1]?.pointA_scenario,
                connectivityType: quote?.bandwidthDetails[1]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[1]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[1]?.portHandoffType,
                portType: quote?.bandwidthDetails[1]?.portType,
                subProduct: quote?.bandwidthDetails[1]?.subProduct
            };
            product.push(pointA1)
            const pointB1 = {
                // LINK_ID: parseInt(linkIdB_2),
                netOtc: quote.bandwidthPriceValue.otcPointBLink2,
                netArc: quote.bandwidthPriceValue.arcPointBLink2,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[1].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[1].reqBandwidth : quote.bandwidthDetails[1].serviceProvider,
                serviceProvider: quote.bandwidthDetails[1].serviceProvider,
                linkType: quote.bandwidthDetails[1].linkType,
                linkSpeed: quote.bandwidthDetails[1].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
                shipToAddress: quote.pointDetails[0].pointB[1],
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointB[1].gst,
                OPG_ATTRIBUTE41: 'Point B',
                MULTI_LINK_ID: "L2",
                FES_ID: quote?.bandwidthDetails[1]?.feasibilityId,
                // OPG_ATTRIBUTE42: parseInt(linkIdA)

                point_scenario: quote?.bandwidthDetails[1]?.pointB_scenario,
                connectivityType: quote?.bandwidthDetails[1]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[1]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[1]?.portHandoffType,
                portType: quote?.bandwidthDetails[1]?.portType,
                subProduct: quote?.bandwidthDetails[1]?.subProduct
            };
            product.push(pointB1)

            if (quote.routerCount !== 0) {
                if (quote.routerCount == 1) {
                    for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
                        const router_1 = {
                            netOtc: `${dataValue.otc}.00`,
                            netArc: `${dataValue.arc}.00`,
                            discountOtc: 0,
                            discountArc: 0,
                            bandwidth: quote.routerPosition == 1
                                ? (quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                                    ? quote.bandwidthDetails[0].reqBandwidth
                                    : quote.bandwidthDetails[0].serviceProvider)
                                : (quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                                    ? quote.bandwidthDetails[1].reqBandwidth
                                    : quote.bandwidthDetails[1].serviceProvider),

                            linkType: quote.routerPosition == 1 ? quote.bandwidthDetails[0].linkType : quote.bandwidthDetails[1].linkType,
                            linkSpeed: quote.routerPosition == 1 ? quote.bandwidthDetails[0].linkType : quote.bandwidthDetails[1].linkSpeed,
                            discountIncludesOtc: `${dataValue.otc}.00`,
                            discountIncludesArc: `${dataValue.arc}.00`,
                            shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                            billToAddress: quote.pointDetails[0].pointA[0].billing,
                            shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                            billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                            shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                            OPG_ATTRIBUTE41: quote.routerPosition == 1 ? 'Point A' : 'Point B',
                            MULTI_LINK_ID: quote.routerPosition == 1 ? 'L1' : 'L2',
                            FES_ID: quote.routerPosition == 1 ? quote.bandwidthDetails[0]?.feasibilityId : quote.bandwidthDetails[1]?.feasibilityId,
                            desccc: dataValue.desc
                        }
                        product.push(router_1)
                    }
                } else {
                    for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
                        const router_1 = {
                            netOtc: `${dataValue.otc}.00`,
                            netArc: `${dataValue.arc}.00`,
                            discountOtc: 0,
                            discountArc: 0,
                            bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                            linkType: quote.bandwidthDetails[0].linkType,
                            linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                            discountIncludesOtc: `${dataValue.otc}.00`,
                            discountIncludesArc: `${dataValue.arc}.00`,
                            shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                            billToAddress: quote.pointDetails[0].pointA[0].billing,
                            shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                            billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                            shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                            OPG_ATTRIBUTE41: 'Point A',
                            MULTI_LINK_ID: "L1",
                            FES_ID: quote?.bandwidthDetails[0]?.feasibilityId,
                            desccc: dataValue.desc
                        }
                        product.push(router_1)
                    }
                    for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
                        const router_1 = {
                            netOtc: `${dataValue.otc}.00`,
                            netArc: `${dataValue.arc}.00`,
                            discountOtc: 0,
                            discountArc: 0,
                            bandwidth: quote.bandwidthDetails[1].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[1].reqBandwidth : quote.bandwidthDetails[1].serviceProvider,
                            linkType: quote.bandwidthDetails[1].linkType,
                            linkSpeed: quote.bandwidthDetails[1].linkSpeed,
                            discountIncludesOtc: `${dataValue.otc}.00`,
                            discountIncludesArc: `${dataValue.arc}.00`,
                            shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                            billToAddress: quote.pointDetails[0].pointA[0].billing,
                            shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                            billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                            shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                            OPG_ATTRIBUTE41: 'Point B',
                            MULTI_LINK_ID: "L2",
                            FES_ID: quote?.bandwidthDetails[1]?.feasibilityId,
                            desccc: dataValue.desc
                        }
                        product.push(router_1)
                    }
                }
            }
        }
        let result1 = 0;
        let result2 = 0;
        let result3 = 0;

        /*  product.forEach(item => {
             if (!item.desccc) {
                 result1 += 4;
             } else {
                 result2 += 2;
             }
         }); */
        product.forEach(item => {
            if (!item.desccc) {
                result1 += 4;
            } else if (item.desccc.includes("CISCO")) {
                result2 += 3;
            } else {
                result3 += 2;
            }
        });
        console.log(":result1", result1, "result2", result2, "result3", result3)
        let finalNumber = result1 + result2 + result3;

        console.log("finalNumber", finalNumber)
        const scodId = await networkDB.collection("reqids").findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });

        product = groupAndAlignByMultiLinkId(product)
        let SCOD_ID = scodId.reqId;
        console.log("SCOD_ID", SCOD_ID)
        let count = 1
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

            let orderType = data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
            let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
            let opgValue;



            // let loopCount = data.desccc ? 3 : 4;
            // let loopStart = data.desccc ? 1 : 0;
            const sifyFiber = data.serviceProvider === "SIFY-FIBER"

            let loopCount = 4;
            let loopStart = 0;
            if (data.desccc) {
                console.log("data.desccc", data.desccc)
                switch (data.desccc) {
                    case "Managed Services":
                        loopCount = 2;
                        loopStart = 0;
                        break;
                    case "Router (CISCO 8200 with 3 years warranty)":
                    case "Router (CISCO C8300 with 3 years warranty)":
                        loopCount = 2;
                        loopStart = -1;
                        break;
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
            } else if (sifyFiber) {
                loopCount = 3;
                loopStart = 0;
            }
            for (let j = loopStart; j < loopCount; j++) {
                let billTo;
                let shipTo;
                const isSifyFiber = data.serviceProvider === "SIFY-FIBER"
                if (!data.desccc) {
                    billTo = data.billToAddress.billTo;
                    shipTo = data.shipToAddress.shipTo;
                } else {
                    billTo = data.billToAddress.billTo1;
                    shipTo = data.shipToAddress.shipTo1;
                }
                if (j == -1) {
                    console.log("loop count 1")
                    sPoint = i * 2 + 2;
                    //link = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? "PRODUCT" : "OT";
                    link = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)") ? "PRODUCT" : "OT";
                    service_ref_line_id = null;
                    INVENTORY_ITEM_ID =/*  isSifyFiber ? 813283 : */ data.desccc ? routerItemIdOt : 813283;
                    ITEM =/*  isSifyFiber ? "POINT2POINT-OT" : */ data.desccc ? routerItemNameOt : "POINT2POINT-OT";
                    ITEM_DESCRIPTION = /* isSifyFiber ? "Onetime Charges for Point To Point" : */ data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
                    orderType = data.desccc ? orderType : "STLIN_TS_DOM";
                    ORDER_TYPE_ID = data.desccc ? orderId : 1541;
                    //LIST_PRICE = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? data.netOtc:0;
                    //DISCOUNT = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? data.discountOtc:"0.0" ;
                    //NET_PRICE = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? data.discountIncludesOtc:0;
                    //NET_AMOUNT = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? data.discountIncludesOtc:0;
                    LIST_PRICE = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                        data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                        ? data.netOtc
                        : 0;
                    DISCOUNT = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                        data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                        ? data.discountOtc
                        : "0.0";
                    NET_PRICE = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                        data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                        ? data.discountIncludesOtc
                        : 0;
                    NET_AMOUNT = NET_PRICE;

                    OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
                    SCLA_LINE_ID = `${sPoint}.1`;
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
                        (BILL_GST_NO = data.billToAddress.gst);
                    OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (j == 0) {
                    console.log("loop count 2")
                    sPoint = i * 2 + 1;
                    link = "LINK";
                    service_ref_line_id = null;
                    // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
                    // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
                    // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
                    INVENTORY_ITEM_ID = isSifyFiber ? 931359 : data.desccc ? routerItemIdLink : 1190396;    //doubt
                    ITEM = isSifyFiber ? "POINT2POINT" : data.desccc ? routerItemNameLink : "OTHER-ISP";
                    ITEM_DESCRIPTION = isSifyFiber ? "POINT2POINT" : data.desccc ? routerItemDescLink : "Other ISP Links";
                    UOM = isSifyFiber ? "Each" : null;
                    orderType = data.desccc ? orderType : "STLIN_TS_DOM";
                    ORDER_TYPE_ID = data.desccc ? orderId : 1541;
                    LIST_PRICE = 0;
                    DISCOUNT = "0.0";
                    NET_PRICE = 0;
                    NET_AMOUNT = 0;
                    OPG_FORM_CONTEXT = isSifyFiber ? "Site Connect MPLS Layer 2" : data.desccc ? opgContextLink : "Other ISP";
                    SCLA_LINE_ID = `${sPoint}.1`;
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
                        (BILL_GST_NO = data.billToAddress.gst),
                        (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (j == 1) {
                    console.log("loop count 3")
                    sPoint = i * 2 + 1;
                    link = "RC";
                    service_ref_line_id = SCOD_ID - 1;
                    tempRef = SCOD_ID - 1;
                    // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
                    // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
                    // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
                    INVENTORY_ITEM_ID = isSifyFiber ? 813294 : data.desccc ? routerItemIdArc : 1190397;
                    ITEM = isSifyFiber ? "POINT2POINT-RC" : data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
                    ITEM_DESCRIPTION = isSifyFiber ? "Recurring Charges for Point To Point" : data.desccc ? routerItemDescArc : "Other ISP Links-Recurring charges";
                    UOM = isSifyFiber ? "Days" : null;
                    orderType = data.desccc ? orderType : "STLIN_TS_DOM";
                    ORDER_TYPE_ID = data.desccc ? orderId : 1541;
                    LIST_PRICE = data.netArc;
                    DISCOUNT = data.discountArc;
                    NET_PRICE = data.discountIncludesArc;
                    NET_AMOUNT = data.discountIncludesArc;
                    OPG_FORM_CONTEXT = isSifyFiber ? "Not Applicable" : "Not Applicable";
                    SCLA_LINE_ID = `${sPoint}.1.1`;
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
                        (BILL_GST_NO = data.billToAddress.gst);
                    OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (j == 2) {
                    console.log("loop count 4")
                    sPoint = i * 2 + 2;
                    link = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? "LINK" : "OT";
                    service_ref_line_id = null;
                    // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
                    // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
                    // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
                    INVENTORY_ITEM_ID = isSifyFiber ? 813283 : data.desccc ? routerItemIdOt : 1190398;
                    ITEM = isSifyFiber ? "POINT2POINT-OT" : data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
                    ITEM_DESCRIPTION = isSifyFiber ? "Onetime Charges for Point To Point" : data.desccc ? routerItemDescOt : "Other ISP Links-One Time charges";
                    UOM = isSifyFiber ? "Each" : null;
                    orderType = data.desccc ? orderType : "STLIN_TS_DOM";
                    ORDER_TYPE_ID = data.desccc ? orderId : 1541;
                    LIST_PRICE = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? 0 : data.netOtc;
                    DISCOUNT = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? "0.0" : data.discountOtc;
                    NET_PRICE = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? 0 : data.discountIncludesOtc;
                    NET_AMOUNT = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? 0 : data.discountIncludesOtc;
                    OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
                    SCLA_LINE_ID = `${sPoint}.1`;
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
                        (BILL_GST_NO = data.billToAddress.gst);
                    OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (j == 3) {
                    console.log("loop count 5")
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
                    OPG_FORM_CONTEXT = isSifyFiber ? "Not Applicable" : data.desccc ? "Onetime" : "Not Applicable";
                    SCLA_LINE_ID = `${sPoint}.1.2`;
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
                        (BILL_GST_NO = data.billToAddress.gst);
                    OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (!data.desccc) {
                    opgValue = {
                        OPG_ATTRIBUTE1: j == 0 ? data.linkType : null,
                        OPG_ATTRIBUTE2: j == 0 ? data.linkSpeed : null,
                        OPG_ATTRIBUTE3: j == 0 ? "MBPS" : null,
                        OPG_ATTRIBUTE4: j == 0 ? "Leased Line" : null,
                        OPG_ATTRIBUTE5: j == 0 ? "EVPL" : null,
                        OPG_ATTRIBUTE8: `Open`,
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE36: j == 2 ? /* isSifyFiber ? "100% in Advance" : */ "100% against Installation" : (data.bandwidth === 'MTNL' || data.bandwidth === 'BSNL') ? "Annual in Advance" : "Quarterly in Advance",
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE40: j == 0 ? "New-Link" : null,
                        OPG_ATTRIBUTE41: j == 0 ? OPG_ATTRIBUTE41 : null,
                        // OPG_ATTRIBUTE42: j == 0 ? OPG_ATTRIBUTE42 : null,
                        OPG_ATTRIBUTE28: j == 0 ? data.bandwidth : null,
                        OPG_ATTRIBUTE47: data.serviceProvider === 'SIFY-FIBER' ? null : `5 Years`,
                        OPG_ATTRIBUTE50: j == 0 ? "Invoice" : null,
                        OPG_ATTRIBUTE48: data.serviceProvider === 'SIFY-FIBER' ? null : "Not Applicable",

                        ...((data.serviceProvider === 'SIFY-FIBER' && link === "LINK") && {
                            OPG_ATTRIBUTE4: data.point_scenario,
                            OPG_ATTRIBUTE5: data.subProduct,
                            OPG_ATTRIBUTE43: "Sify",
                            OPG_ATTRIBUTE47: `5 Years`,
                            OPG_ATTRIBUTE48: "Not Applicable",
                            OPG_ATTRIBUTE52: data.portHandoff,
                            OPG_ATTRIBUTE53: data.portType,
                            OPG_ATTRIBUTE55: data.connectivityType,
                            OPG_ATTRIBUTE59: data.portHandoffType,
                        })
                    }
                }
                if (OPG_FORM_CONTEXT == 'Product') {
                    opgValue = {
                        OPG_ATTRIBUTE40: "New-Link",
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE25: "Available",
                        OPG_ATTRIBUTE26: "NA",
                        OPG_ATTRIBUTE27: "Direct Sales",
                        OPG_ATTRIBUTE1: "Sale",
                        OPG_ATTRIBUTE36: "100% in Advance",
                        OPG_ATTRIBUTE50: "Invoice",

                    }
                }
                if (OPG_FORM_CONTEXT == 'Details') {
                    opgValue = {
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE36: "100% Against Installation",
                        OPG_ATTRIBUTE1: "NA"
                    }

                }
                if (OPG_FORM_CONTEXT == 'AMC') {
                    opgValue = {
                        OPG_ATTRIBUTE1: "CONSNT",
                        OPG_ATTRIBUTE2: "Router",
                        OPG_ATTRIBUTE3: "na",
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE36: "100% in Advance",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE50: "Invoice",

                    }
                }
                if (OPG_FORM_CONTEXT == 'Managed NOC') {
                    opgValue = {
                        OPG_ATTRIBUTE40: "New-Link",
                        OPG_ATTRIBUTE7: "Router",
                        OPG_ATTRIBUTE14: "Configuration and Hardware Management",
                        OPG_ATTRIBUTE11: "Yes",
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE36: "Annual in Advance",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE47: `5 Years`,
                    }

                }
                if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
                    opgValue = {
                    }
                }


                itemsField.push({
                    SCOD_ID: SCOD_ID++,
                    SCQH_ID: reqId,
                    SCLA_LINE_ID: ((1).toString() + "." + (count).toString()),       //SCLA_LINE_ID
                    ITEM_TYPE: link,
                    SCLA_LINE_NO: 1,
                    SCLA_LINE_DEC: count,
                    BATCH_ID: reqId,
                    INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
                    ITEM: ITEM,
                    ITEM_DESCRIPTION: ITEM_DESCRIPTION,
                    ...(UOM && { UOM: UOM.toString() }),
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
                    BILL_PIN: `${BILL_PIN}`,
                    BILL_TO_ID: billTo,
                    SHIP_TO_ID: shipTo,
                    SHIP_ADDRESS1: SHIP_ADDRESS1,
                    SHIP_ADDRESS2: SHIP_ADDRESS2,
                    SHIP_ADDRESS3: SHIP_ADDRESS3,
                    SHIP_CITY: SHIP_CITY,
                    SHIP_STATE: SHIP_STATE,
                    SHIP_REGION: "East",
                    SHIP_PIN: `${SHIP_PIN}`,
                    BU: "NULL",
                    BUSINESS_LINE: "CMS",
                    OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
                    ACTIVITY: "New-Link",//Change
                    // LINK_ID,
                    OPG_CONTEXT: OPG_FORM_CONTEXT,
                    BILL_GST_NO: BILL_GST_NO,
                    SHIP_GST_NO: SHIP_GST_NO,
                    ORG_ID: ORG_ID,
                    MODEL_TYPE: "OSP-P2P",
                    FES_ID: data.FES_ID || null,
                    MULTI_LINK_ID: data.MULTI_LINK_ID,
                    ...opgValue
                });
                count++
            }
        }

        let apikeys = process.env.POSTERP_KEY;
        let configDatas = {
            headers: {
                apikey: apikeys,
            },
        };

        const erpPush = await db.collection("erporderjsons").insertOne({
            reqId: reqId,
            product: "NSE-NEW",
            erpJson: { HEADER: headersField, ITEMS: itemsField }
        });
        console.log(erpPush)

        try {
            //await connectDB(mainDb);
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
            const quote = await NewQuote.findOne({ reqId: reqId });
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
            }
            catch (mailErr) {
                console.error("Failed to send error email:", mailErr);
            }
            return "Order not placed";
            //await closeDB();
        }/* finally {
            await closeDB();
        } */
    } catch (error) {
        console.log(error, "error order")
        const quote = await NewQuote.findOne({ reqId: reqId });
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
        }
        catch (mailErr) {
            console.error("Failed to send error email:", mailErr);
        }
    }
};
exports.post_new_erp_order_test = async (req, res, next) => {
    try {
        let { reqId } = req.body;
        if (!reqId) {
            throw `Missing Credential`;
        }

        let headersField;
        let itemsField = [];

        let orderDate = moment().format("DD-MMM-YYYY");
        const quote = await NewQuote.findOne({ reqId })
        //console.log("quote", quote)
        if (!quote) {
            throw `reqId Not Found`;
        }

        // let vasDetails = quote.vas_link[0].getVas;
        // console.log(vasDetails);
        let vasOtc1;
        let vasArc1;
        let vasOtc2;
        let vasArc2;
        if (quote.routerCount !== 0) {
            let vasDetails = quote.vas_link[0].getVas;

            if (quote.routerCount == 1) {
                vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
                vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
            } else {
                let vasDetails1 = quote.vas_link[1].getVas;
                vasOtc1 = vasDetails.map(item => item.otc).reduce((a, b) => a + b, 0);
                vasArc1 = vasDetails.map(item => item.arc).reduce((a, b) => a + b, 0);
                vasOtc2 = vasDetails1.map(item => item.otc).reduce((a, b) => a + b, 0);
                vasArc2 = vasDetails1.map(item => item.arc).reduce((a, b) => a + b, 0);
            }
        }
        //console.log("object");
        let poData = quote.poDetails.poDate;
        headersField = {
            ID: reqId,
            OPPORTUNITY_ID: 500000123456789,
            QUOTE_ID: "OSPNSE-" + reqId,
            ORDER_TYPE: "Change",
            ORDER_DATE: orderDate,
            BS_ID: null,
            CREATED_BY: "RAJESH.HARER",//RAJESH.HARER 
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
            SITECODE: quote?.pointDetails[0]?.pointA[0]?.shipping?.siteCode,
            IS_CMS: "false",
        };
        let service_ref_line_id;

        const config = {
            headers: {
                apikey: `${process.env.POSTERP_KEY}`,
            },
        };

        // const linkData = async () => await
        //     axios.get("https://interface.sify.net/api/dc-colo/link/sequence", config)
        //         .then((response) => {
        //             if (response.data.STATUS == "S") {
        //                 return response.data.SEQUENCE.LINK_ID;
        //             }
        //         })
        //         .catch((error) => {
        //             return "Cannot get sequence API";
        //         });

        // let linkIdA = await linkData();
        // let linkIdB_1 = await linkData();
        // let linkIdB_2 = await linkData();
        // const updateLinkId = await NewQuote.findOneAndUpdate({ reqId }, { linkIdA, linkIdB_1, linkIdB_2 })
        let product = [];
        if (quote.noOfLinks == "single") {
            const pointA = {
                // LINK_ID: parseInt(linkIdA),
                netOtc: quote.bandwidthPriceValue.otcPointALink1,
                netArc: quote.bandwidthPriceValue.arcPointALink1,
                netvasOt: vasOtc1,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                linkType: quote.bandwidthDetails[0].linkType,
                linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
                shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                OPG_ATTRIBUTE41: 'Point A',
                MULTI_LINK_ID: "L1",
                // OPG_ATTRIBUTE42: parseInt(linkIdB_1)

                point_scenario: quote?.bandwidthDetails[0]?.pointA_scenario,
                connectivityType: quote?.bandwidthDetails[0]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[0]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[0]?.portHandoffType,
                portType: quote?.bandwidthDetails[0]?.portType,
                subProduct: quote?.bandwidthDetails[0]?.subProduct,
                FES_ID: quote?.bandwidthDetails[0]?.feasibilityId

            };
            product.push(pointA)
            const pointB = {
                // LINK_ID: parseInt(linkIdB_1),
                netOtc: quote.bandwidthPriceValue.otcPointBLink1,
                netArc: quote.bandwidthPriceValue.arcPointBLink1,
                netvasOt: vasOtc1,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                linkType: quote.bandwidthDetails[0].linkType,
                linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
                shipToAddress: quote.pointDetails[0].pointB[0],
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointB[0].gst,
                OPG_ATTRIBUTE41: 'Point B',
                MULTI_LINK_ID: "L1",
                // OPG_ATTRIBUTE42: parseInt(linkIdA)

                point_scenario: quote?.bandwidthDetails[0]?.pointB_scenario,
                connectivityType: quote?.bandwidthDetails[0]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[0]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[0]?.portHandoffType,
                portType: quote?.bandwidthDetails[0]?.portType,
                subProduct: quote?.bandwidthDetails[0]?.subProduct,
                FES_ID: quote?.bandwidthDetails[0]?.feasibilityId
            };
            product.push(pointB)
            if (quote.routerCount !== 0) {
                for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
                    const router_1 = {
                        netOtc: `${dataValue.otc}.00`,
                        netArc: `${dataValue.arc}.00`,
                        discountOtc: 0,
                        discountArc: 0,
                        bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                        //serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                        linkType: quote.bandwidthDetails[0].linkType,
                        linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                        discountIncludesOtc: `${dataValue.otc}.00`,
                        discountIncludesArc: `${dataValue.arc}.00`,
                        shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                        billToAddress: quote.pointDetails[0].pointA[0].billing,
                        shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                        billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                        shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                        OPG_ATTRIBUTE41: 'Point A',
                        MULTI_LINK_ID: "L1",
                        desccc: dataValue.desc,
                        FES_ID: quote?.bandwidthDetails[0]?.feasibilityId
                    }
                    product.push(router_1)
                }
            }
        } else {
            const pointA = {
                // LINK_ID: parseInt(linkIdA),
                netOtc: quote.bandwidthPriceValue.otcPointALink1,
                netArc: quote.bandwidthPriceValue.arcPointALink1,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                linkType: quote.bandwidthDetails[0].linkType,
                linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink1,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointALink1,
                shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                OPG_ATTRIBUTE41: 'Point A',
                MULTI_LINK_ID: "L1",
                FES_ID: quote?.bandwidthDetails[0]?.feasibilityId,
                // OPG_ATTRIBUTE42: parseInt(linkIdB_1)

                point_scenario: quote?.bandwidthDetails[0]?.pointA_scenario,
                connectivityType: quote?.bandwidthDetails[0]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[0]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[0]?.portHandoffType,
                portType: quote?.bandwidthDetails[0]?.portType,
                subProduct: quote?.bandwidthDetails[0]?.subProduct
            };
            product.push(pointA)
            const pointB = {
                // LINK_ID: parseInt(linkIdB_1),
                netOtc: quote.bandwidthPriceValue.otcPointBLink1,
                netArc: quote.bandwidthPriceValue.arcPointBLink1,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                linkType: quote.bandwidthDetails[0].linkType,
                linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink1,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink1,
                shipToAddress: quote.pointDetails[0].pointB[0],
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointB[0].siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointB[0].gst,
                OPG_ATTRIBUTE41: 'Point B',
                MULTI_LINK_ID: "L1",
                FES_ID: quote?.bandwidthDetails[0]?.feasibilityId,
                // OPG_ATTRIBUTE42: parseInt(linkIdA)

                point_scenario: quote?.bandwidthDetails[0]?.pointB_scenario,
                connectivityType: quote?.bandwidthDetails[0]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[0]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[0]?.portHandoffType,
                portType: quote?.bandwidthDetails[0]?.portType,
                subProduct: quote?.bandwidthDetails[0]?.subProduct
            };
            product.push(pointB)
            const pointA1 = {
                // LINK_ID: parseInt(linkIdA),
                netOtc: quote.bandwidthPriceValue.otcPointALink2,
                netArc: quote.bandwidthPriceValue.arcPointALink2,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[1].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[1].reqBandwidth : quote.bandwidthDetails[1].serviceProvider,
                serviceProvider: quote.bandwidthDetails[1].serviceProvider,
                linkType: quote.bandwidthDetails[1].linkType,
                linkSpeed: quote.bandwidthDetails[1].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointALink2,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointALink2,
                shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                OPG_ATTRIBUTE41: 'Point A',
                MULTI_LINK_ID: "L2",
                FES_ID: quote?.bandwidthDetails[1]?.feasibilityId,
                // OPG_ATTRIBUTE42: parseInt(linkIdB_2)

                point_scenario: quote?.bandwidthDetails[1]?.pointA_scenario,
                connectivityType: quote?.bandwidthDetails[1]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[1]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[1]?.portHandoffType,
                portType: quote?.bandwidthDetails[1]?.portType,
                subProduct: quote?.bandwidthDetails[1]?.subProduct
            };
            product.push(pointA1)
            const pointB1 = {
                // LINK_ID: parseInt(linkIdB_2),
                netOtc: quote.bandwidthPriceValue.otcPointBLink2,
                netArc: quote.bandwidthPriceValue.arcPointBLink2,
                discountOtc: 0,
                discountArc: 0,
                bandwidth: quote.bandwidthDetails[1].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[1].reqBandwidth : quote.bandwidthDetails[1].serviceProvider,
                serviceProvider: quote.bandwidthDetails[1].serviceProvider,
                linkType: quote.bandwidthDetails[1].linkType,
                linkSpeed: quote.bandwidthDetails[1].linkSpeed,
                discountIncludesOtc: quote.bandwidthPriceValue.otcPointBLink2,
                discountIncludesArc: quote.bandwidthPriceValue.arcPointBLink2,
                shipToAddress: quote.pointDetails[0].pointB[1],
                billToAddress: quote.pointDetails[0].pointA[0].billing,
                shipSiteCode: quote.pointDetails[0].pointB[1].siteCode,
                billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                shipGstNo: quote.pointDetails[0].pointB[1].gst,
                OPG_ATTRIBUTE41: 'Point B',
                MULTI_LINK_ID: "L2",
                FES_ID: quote?.bandwidthDetails[1]?.feasibilityId,
                // OPG_ATTRIBUTE42: parseInt(linkIdA)

                point_scenario: quote?.bandwidthDetails[1]?.pointB_scenario,
                connectivityType: quote?.bandwidthDetails[1]?.connectivityType,
                portHandoff: quote?.bandwidthDetails[1]?.portHandoff,
                portHandoffType: quote?.bandwidthDetails[1]?.portHandoffType,
                portType: quote?.bandwidthDetails[1]?.portType,
                subProduct: quote?.bandwidthDetails[1]?.subProduct
            };
            product.push(pointB1)

            if (quote.routerCount !== 0) {
                if (quote.routerCount == 1) {
                    for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
                        const router_1 = {
                            netOtc: `${dataValue.otc}.00`,
                            netArc: `${dataValue.arc}.00`,
                            discountOtc: 0,
                            discountArc: 0,
                            bandwidth: quote.routerPosition == 1
                                ? (quote.bandwidthDetails[0].connectionType == "SIFY_FIBER"
                                    ? quote.bandwidthDetails[0].reqBandwidth
                                    : quote.bandwidthDetails[0].serviceProvider)
                                : (quote.bandwidthDetails[1].connectionType == "SIFY_FIBER"
                                    ? quote.bandwidthDetails[1].reqBandwidth
                                    : quote.bandwidthDetails[1].serviceProvider),

                            linkType: quote.routerPosition == 1 ? quote.bandwidthDetails[0].linkType : quote.bandwidthDetails[1].linkType,
                            linkSpeed: quote.routerPosition == 1 ? quote.bandwidthDetails[0].linkType : quote.bandwidthDetails[1].linkSpeed,
                            //serviceProvider:quote.bandwidthDetails[quote.routerPosition -1].serviceProvider,
                            discountIncludesOtc: `${dataValue.otc}.00`,
                            discountIncludesArc: `${dataValue.arc}.00`,
                            shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                            billToAddress: quote.pointDetails[0].pointA[0].billing,
                            shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                            billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                            shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                            OPG_ATTRIBUTE41: quote.routerPosition == 1 ? 'Point A' : 'Point B',
                            MULTI_LINK_ID: quote.routerPosition == 1 ? 'L1' : 'L2',
                            FES_ID: quote.routerPosition == 1 ? quote.bandwidthDetails[0]?.feasibilityId : quote.bandwidthDetails[1]?.feasibilityId,
                            desccc: dataValue.desc
                        }
                        product.push(router_1)
                    }
                } else {
                    for (const [i, dataValue] of quote.vas_link[0].getVas.entries()) {
                        const router_1 = {
                            netOtc: `${dataValue.otc}.00`,
                            netArc: `${dataValue.arc}.00`,
                            discountOtc: 0,
                            discountArc: 0,
                            bandwidth: quote.bandwidthDetails[0].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[0].reqBandwidth : quote.bandwidthDetails[0].serviceProvider,
                            //serviceProvider: quote.bandwidthDetails[0].serviceProvider,
                            linkType: quote.bandwidthDetails[0].linkType,
                            linkSpeed: quote.bandwidthDetails[0].linkSpeed,
                            discountIncludesOtc: `${dataValue.otc}.00`,
                            discountIncludesArc: `${dataValue.arc}.00`,
                            shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                            billToAddress: quote.pointDetails[0].pointA[0].billing,
                            shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                            billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                            shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                            OPG_ATTRIBUTE41: 'Point A',
                            MULTI_LINK_ID: "L1",
                            FES_ID: quote?.bandwidthDetails[0]?.feasibilityId,
                            desccc: dataValue.desc
                        }
                        product.push(router_1)
                    }
                    for (const [i, dataValue] of quote.vas_link[1].getVas.entries()) {
                        const router_1 = {
                            netOtc: `${dataValue.otc}.00`,
                            netArc: `${dataValue.arc}.00`,
                            discountOtc: 0,
                            discountArc: 0,
                            bandwidth: quote.bandwidthDetails[1].connectionType == "SIFY_FIBER" ? quote.bandwidthDetails[1].reqBandwidth : quote.bandwidthDetails[1].serviceProvider,
                            //serviceProvider: quote.bandwidthDetails[1].serviceProvider,
                            linkType: quote.bandwidthDetails[1].linkType,
                            linkSpeed: quote.bandwidthDetails[1].linkSpeed,
                            discountIncludesOtc: `${dataValue.otc}.00`,
                            discountIncludesArc: `${dataValue.arc}.00`,
                            shipToAddress: quote.pointDetails[0].pointA[0].shipping,
                            billToAddress: quote.pointDetails[0].pointA[0].billing,
                            shipSiteCode: quote.pointDetails[0].pointA[0].shipping.siteCode,
                            billSiteCode: quote.pointDetails[0].pointA[0].billing.siteCode,
                            shipGstNo: quote.pointDetails[0].pointA[0].shipping.gst,
                            OPG_ATTRIBUTE41: 'Point B',
                            MULTI_LINK_ID: "L2",
                            FES_ID: quote?.bandwidthDetails[1]?.feasibilityId,
                            desccc: dataValue.desc
                        }
                        product.push(router_1)
                    }
                }
            }
        }
        let result1 = 0;
        let result2 = 0;
        let result3 = 0;

        /*  product.forEach(item => {
             if (!item.desccc) {
                 result1 += 4;
             } else {
                 result2 += 2;
             }
         }); */
        product.forEach(item => {
            if (!item.desccc) {
                result1 += 4;
            } else if (item.desccc.includes("CISCO")) {
                result2 += 3;
            } else {
                result3 += 2;
            }
        });
        console.log(":result1", result1, "result2", result2, "result3", result3)
        let finalNumber = result1 + result2 + result3;

        console.log("finalNumber", finalNumber)
        const scodId = await networkDB.collection("reqids").findOneAndUpdate({ id: "scod_id" }, { $inc: { reqId: finalNumber } });

        product = groupAndAlignByMultiLinkId(product)
        let SCOD_ID = scodId.reqId;
        console.log("SCOD_ID", SCOD_ID)
        let count = 1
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

            let orderType = data.desccc === "Managed Services" ? "SDSIN_NCS" : "SDSIN_TIS";
            let orderId = data.desccc === "Managed Services" ? 10492 : 10314;
            let opgValue;



            // let loopCount = data.desccc ? 3 : 4;
            // let loopStart = data.desccc ? 1 : 0;
            const sifyFiber = data.serviceProvider === "SIFY-FIBER"

            let loopCount = 4;
            let loopStart = 0;
            if (data.desccc) {
                console.log("data.desccc", data.desccc)
                switch (data.desccc) {
                    case "Managed Services":
                        loopCount = 2;
                        loopStart = 0;
                        break;
                    case "Router (CISCO 8200 with 3 years warranty)":
                    case "Router (CISCO C8300 with 3 years warranty)":
                        loopCount = 2;
                        loopStart = -1;
                        break;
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
            } else if (sifyFiber) {
                loopCount = 3;
                loopStart = 0;
            }
            for (let j = loopStart; j < loopCount; j++) {
                let billTo;
                let shipTo;
                const isSifyFiber = data.serviceProvider === "SIFY-FIBER"
                if (!data.desccc) {
                    billTo = data.billToAddress.billTo;
                    shipTo = data.shipToAddress.shipTo;
                } else {
                    billTo = data.billToAddress.billTo1;
                    shipTo = data.shipToAddress.shipTo1;
                }
                if (j == -1) {
                    console.log("loop count 1")
                    sPoint = i * 2 + 2;
                    //link = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? "PRODUCT" : "OT";
                    link = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" || data.desccc == "Router (CISCO C8300 with 3 years warranty)") ? "PRODUCT" : "OT";
                    service_ref_line_id = null;
                    INVENTORY_ITEM_ID =/*  isSifyFiber ? 813283 : */ data.desccc ? routerItemIdOt : 813283;
                    ITEM =/*  isSifyFiber ? "POINT2POINT-OT" : */ data.desccc ? routerItemNameOt : "POINT2POINT-OT";
                    ITEM_DESCRIPTION = /* isSifyFiber ? "Onetime Charges for Point To Point" : */ data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
                    orderType = data.desccc ? orderType : "STLIN_TS_DOM";
                    ORDER_TYPE_ID = data.desccc ? orderId : 1541;
                    //LIST_PRICE = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? data.netOtc:0;
                    //DISCOUNT = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? data.discountOtc:"0.0" ;
                    //NET_PRICE = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? data.discountIncludesOtc:0;
                    //NET_AMOUNT = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? data.discountIncludesOtc:0;
                    LIST_PRICE = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                        data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                        ? data.netOtc
                        : 0;
                    DISCOUNT = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                        data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                        ? data.discountOtc
                        : "0.0";
                    NET_PRICE = (data.desccc == "Router (CISCO 8200 with 3 years warranty)" ||
                        data.desccc == "Router (CISCO C8300 with 3 years warranty)")
                        ? data.discountIncludesOtc
                        : 0;
                    NET_AMOUNT = NET_PRICE;

                    OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
                    SCLA_LINE_ID = `${sPoint}.1`;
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
                        (BILL_GST_NO = data.billToAddress.gst);
                    OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (j == 0) {
                    console.log("loop count 2")
                    sPoint = i * 2 + 1;
                    link = "LINK";
                    service_ref_line_id = null;
                    // INVENTORY_ITEM_ID = data.desccc ? routerItemIdLink : 931359;    //doubt
                    // ITEM = data.desccc ? routerItemNameLink : "POINT2POINT";
                    // ITEM_DESCRIPTION = data.desccc ? routerItemDescLink : "POINT2POINT";
                    INVENTORY_ITEM_ID = isSifyFiber ? 931359 : data.desccc ? routerItemIdLink : 1190396;    //doubt
                    ITEM = isSifyFiber ? "POINT2POINT" : data.desccc ? routerItemNameLink : "OTHER-ISP";
                    ITEM_DESCRIPTION = isSifyFiber ? "POINT2POINT" : data.desccc ? routerItemDescLink : "Other ISP Links";
                    UOM = isSifyFiber ? "Each" : null;
                    orderType = data.desccc ? orderType : "STLIN_TS_DOM";
                    ORDER_TYPE_ID = data.desccc ? orderId : 1541;
                    LIST_PRICE = 0;
                    DISCOUNT = "0.0";
                    NET_PRICE = 0;
                    NET_AMOUNT = 0;
                    OPG_FORM_CONTEXT = isSifyFiber ? "Site Connect MPLS Layer 2" : data.desccc ? opgContextLink : "Other ISP";
                    SCLA_LINE_ID = `${sPoint}.1`;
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
                        (BILL_GST_NO = data.billToAddress.gst),
                        (OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41);
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (j == 1) {
                    console.log("loop count 3")
                    sPoint = i * 2 + 1;
                    link = "RC";
                    service_ref_line_id = SCOD_ID - 1;
                    tempRef = SCOD_ID - 1;
                    // INVENTORY_ITEM_ID = data.desccc ? routerItemIdArc : 813294;
                    // ITEM = data.desccc ? routerItemNameArc : "POINT2POINT-RC";
                    // ITEM_DESCRIPTION = data.desccc ? routerItemDescArc : "Recurring Charges for Point To Point";
                    INVENTORY_ITEM_ID = isSifyFiber ? 813294 : data.desccc ? routerItemIdArc : 1190397;
                    ITEM = isSifyFiber ? "POINT2POINT-RC" : data.desccc ? routerItemNameArc : "OTHER-ISP-RC";
                    ITEM_DESCRIPTION = isSifyFiber ? "Recurring Charges for Point To Point" : data.desccc ? routerItemDescArc : "Other ISP Links-Recurring charges";
                    UOM = isSifyFiber ? "Days" : null;
                    orderType = data.desccc ? orderType : "STLIN_TS_DOM";
                    ORDER_TYPE_ID = data.desccc ? orderId : 1541;
                    LIST_PRICE = data.netArc;
                    DISCOUNT = data.discountArc;
                    NET_PRICE = data.discountIncludesArc;
                    NET_AMOUNT = data.discountIncludesArc;
                    OPG_FORM_CONTEXT = isSifyFiber ? "Not Applicable" : "Not Applicable";
                    SCLA_LINE_ID = `${sPoint}.1.1`;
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
                        (BILL_GST_NO = data.billToAddress.gst);
                    OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (j == 2) {
                    console.log("loop count 4")
                    sPoint = i * 2 + 2;
                    link = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? "LINK" : "OT";
                    service_ref_line_id = null;
                    // INVENTORY_ITEM_ID = data.desccc ? routerItemIdOt : 813283;
                    // ITEM = data.desccc ? routerItemNameOt : "POINT2POINT-OT";
                    // ITEM_DESCRIPTION = data.desccc ? routerItemDescOt : "Onetime Charges for Point To Point";
                    INVENTORY_ITEM_ID = isSifyFiber ? 813283 : data.desccc ? routerItemIdOt : 1190398;
                    ITEM = isSifyFiber ? "POINT2POINT-OT" : data.desccc ? routerItemNameOt : "OTHER-ISP-OT";
                    ITEM_DESCRIPTION = isSifyFiber ? "Onetime Charges for Point To Point" : data.desccc ? routerItemDescOt : "Other ISP Links-One Time charges";
                    UOM = isSifyFiber ? "Each" : null;
                    orderType = data.desccc ? orderType : "STLIN_TS_DOM";
                    ORDER_TYPE_ID = data.desccc ? orderId : 1541;
                    LIST_PRICE = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? 0 : data.netOtc;
                    DISCOUNT = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? "0.0" : data.discountOtc;
                    NET_PRICE = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? 0 : data.discountIncludesOtc;
                    NET_AMOUNT = data.desccc == "Router (CISCO 8200 with 3 years warranty)" ? 0 : data.discountIncludesOtc;
                    OPG_FORM_CONTEXT = data.desccc ? opgContextOt : "Onetime";
                    SCLA_LINE_ID = `${sPoint}.1`;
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
                        (BILL_GST_NO = data.billToAddress.gst);
                    OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (j == 3) {
                    console.log("loop count 5")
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
                    OPG_FORM_CONTEXT = isSifyFiber ? "Not Applicable" : data.desccc ? "Onetime" : "Not Applicable";
                    SCLA_LINE_ID = `${sPoint}.1.2`;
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
                        (BILL_GST_NO = data.billToAddress.gst);
                    OPG_ATTRIBUTE41 = data.OPG_ATTRIBUTE41;
                    // (LINK_ID = parseInt(data.LINK_ID));
                    // (OPG_ATTRIBUTE42 = data.OPG_ATTRIBUTE42);
                    ORG_ID = data.desccc ? 425 : 82
                }
                if (!data.desccc) {
                    opgValue = {
                        OPG_ATTRIBUTE1: j == 0 ? data.linkType : null,
                        OPG_ATTRIBUTE2: j == 0 ? data.linkSpeed : null,
                        OPG_ATTRIBUTE3: j == 0 ? "MBPS" : null,
                        OPG_ATTRIBUTE4: j == 0 ? "Leased Line" : null,
                        OPG_ATTRIBUTE5: j == 0 ? "EVPL" : null,
                        OPG_ATTRIBUTE8: `Open`,
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE36: j == 2 ? /* isSifyFiber ? "100% in Advance" : */ "100% against Installation" : (data.bandwidth === 'MTNL' || data.bandwidth === 'BSNL') ? "Annual in Advance" : "Quarterly in Advance",
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE40: j == 0 ? "New-Link" : null,
                        OPG_ATTRIBUTE41: j == 0 ? OPG_ATTRIBUTE41 : null,
                        // OPG_ATTRIBUTE42: j == 0 ? OPG_ATTRIBUTE42 : null,
                        OPG_ATTRIBUTE28: j == 0 ? data.bandwidth : null,
                        OPG_ATTRIBUTE47: data.serviceProvider === 'SIFY-FIBER' ? null : `5 Years`,
                        OPG_ATTRIBUTE50: j == 0 ? "Invoice" : null,
                        OPG_ATTRIBUTE48: data.serviceProvider === 'SIFY-FIBER' ? null : "Not Applicable",

                        ...((data.serviceProvider === 'SIFY-FIBER' && link === "LINK") && {
                            OPG_ATTRIBUTE4: data.point_scenario,
                            OPG_ATTRIBUTE5: data.subProduct,
                            OPG_ATTRIBUTE43: "Sify",
                            OPG_ATTRIBUTE47: `5 Years`,
                            OPG_ATTRIBUTE48: "Not Applicable",
                            OPG_ATTRIBUTE52: data.portHandoff,
                            OPG_ATTRIBUTE53: data.portType,
                            OPG_ATTRIBUTE55: data.connectivityType,
                            OPG_ATTRIBUTE59: data.portHandoffType,
                        })
                    }
                }
                if (OPG_FORM_CONTEXT == 'Product') {
                    opgValue = {
                        OPG_ATTRIBUTE40: "New-Link",
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE25: "Available",
                        OPG_ATTRIBUTE26: "NA",
                        OPG_ATTRIBUTE27: "Direct Sales",
                        OPG_ATTRIBUTE1: "Sale",
                        OPG_ATTRIBUTE36: "100% in Advance",
                        OPG_ATTRIBUTE50: "Invoice",

                    }
                }
                if (OPG_FORM_CONTEXT == 'Details') {
                    opgValue = {
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE36: "100% Against Installation",
                        OPG_ATTRIBUTE1: "NA"
                    }

                }
                if (OPG_FORM_CONTEXT == 'AMC') {
                    opgValue = {
                        OPG_ATTRIBUTE1: "CONSNT",
                        OPG_ATTRIBUTE2: "Router",
                        OPG_ATTRIBUTE3: "na",
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE36: "100% in Advance",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE50: "Invoice",

                    }
                }
                if (OPG_FORM_CONTEXT == 'Managed NOC') {
                    opgValue = {
                        OPG_ATTRIBUTE40: "New-Link",
                        OPG_ATTRIBUTE7: "Router",
                        OPG_ATTRIBUTE14: "Configuration and Hardware Management",
                        OPG_ATTRIBUTE11: "Yes",
                        OPG_ATTRIBUTE38: quote.poDetails.poRefNo,
                        OPG_ATTRIBUTE39: quote.poDetails.poDate,
                        OPG_ATTRIBUTE36: "Annual in Advance",
                        OPG_ATTRIBUTE35: `30 Days`,
                        OPG_ATTRIBUTE47: `5 Years`,
                    }

                }
                if (data.desccc && OPG_FORM_CONTEXT == 'Not Applicable' || ITEM == 'LASTMILE-RC') {
                    opgValue = {
                    }
                }
                /* if (OPG_FORM_CONTEXT == "Not Applicable") {
                    opgValue = {
                        ...((data.serviceProvider === 'SIFY-FIBER' && j == 0) && {
                            OPG_ATTRIBUTE4: data.point_scenario,
                            OPG_ATTRIBUTE5: data.subProduct,
                            OPG_ATTRIBUTE52: data.portHandoff,
                            OPG_ATTRIBUTE53: data.portType,
                            OPG_ATTRIBUTE55: data.connectivityType,
                            OPG_ATTRIBUTE59: data.portHandoffType,
                        })
                    }
                }
                if (OPG_FORM_CONTEXT == "Site Connect MPLS Layer 2") {
                    opgValue = {
                        ...((data.serviceProvider === 'SIFY-FIBER' && j == 0) && {
                            OPG_ATTRIBUTE4: data.point_scenario,
                            OPG_ATTRIBUTE5: data.subProduct,
                            OPG_ATTRIBUTE52: data.portHandoff,
                            OPG_ATTRIBUTE53: data.portType,
                            OPG_ATTRIBUTE55: data.connectivityType,
                            OPG_ATTRIBUTE59: data.portHandoffType,
                        })
                    }
                }
                if (OPG_FORM_CONTEXT == "Onetime") {
                    opgValue = {
                        ...((data.serviceProvider === 'SIFY-FIBER' && j == 0) && {
                            OPG_ATTRIBUTE4: data.point_scenario,
                            OPG_ATTRIBUTE5: data.subProduct,
                            OPG_ATTRIBUTE52: data.portHandoff,
                            OPG_ATTRIBUTE53: data.portType,
                            OPG_ATTRIBUTE55: data.connectivityType,
                            OPG_ATTRIBUTE59: data.portHandoffType,
                        })
                    }
                } */


                itemsField.push({
                    SCOD_ID: SCOD_ID++,
                    SCQH_ID: reqId,
                    SCLA_LINE_ID: ((1).toString() + "." + (count).toString()),       //SCLA_LINE_ID
                    ITEM_TYPE: link,
                    SCLA_LINE_NO: 1,
                    SCLA_LINE_DEC: count,
                    BATCH_ID: reqId,
                    INVENTORY_ITEM_ID: INVENTORY_ITEM_ID,
                    ITEM: ITEM,
                    ITEM_DESCRIPTION: ITEM_DESCRIPTION,
                    ...(UOM && { UOM: UOM.toString() }),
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
                    BILL_PIN: `${BILL_PIN}`,
                    BILL_TO_ID: billTo,
                    SHIP_TO_ID: shipTo,
                    SHIP_ADDRESS1: SHIP_ADDRESS1,
                    SHIP_ADDRESS2: SHIP_ADDRESS2,
                    SHIP_ADDRESS3: SHIP_ADDRESS3,
                    SHIP_CITY: SHIP_CITY,
                    SHIP_STATE: SHIP_STATE,
                    SHIP_REGION: "East",
                    SHIP_PIN: `${SHIP_PIN}`,
                    BU: "NULL",
                    BUSINESS_LINE: "CMS",
                    OPG_FORM_CONTEXT: OPG_FORM_CONTEXT,
                    ACTIVITY: "New-Link",//Change
                    // LINK_ID,
                    OPG_CONTEXT: OPG_FORM_CONTEXT,
                    BILL_GST_NO: BILL_GST_NO,
                    SHIP_GST_NO: SHIP_GST_NO,
                    ORG_ID: ORG_ID,
                    MODEL_TYPE: "OSP-P2P",
                    FES_ID: data.FES_ID || null,
                    MULTI_LINK_ID: data.MULTI_LINK_ID,
                    ...opgValue
                });
                count++
            }
        }
        console.log("first")
        res.send({ HEADER: headersField, ITEMS: itemsField })
        // res.send({ product: product })
    } catch (err) {
        console.log(err)
        res.send(err)
    }
};





