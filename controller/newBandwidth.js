const logger = require("../config/winston");
//const { networkDB, db } = require("../db_config");
const handlebars = require("handlebars");
const moment = require("moment");
//const Quote = require("../model/newQuote");
const { PDFDocument } = require('pdf-lib');
const fs = require('fs');
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/* {
  "_id": {
    "$oid": "696de72195ed5e97c15f6baa"
  },
  "connectionType": [
    "Other ISP",
    "sify Fiber"
  ]
} */
exports.get_connectionType = async (req, res, next) => {
    try {
        const connectionType = await db.collection("newprice").findOne({ connectionType: { $exists: true } }, { projection: { _id: 0, connectionType: 1 } });
        if (!connectionType) {
            return res.status(200).send({ status: "Error", message: "Connection Type not found" });
        }
        console.log("connectionType", connectionType)
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "Success", data: connectionType.connectionType });
    } catch (error) {
        next(error);
    }
}
exports.get_bandwidth = async (req, res, next) => {
    const { connectionType } = req.body;
    try {
        let dataValue;
        if (connectionType === "fiber") {
            const bandwidth = await db.collection("newprice").aggregate([
                {
                    $match: {
                        provider: "SIFY_FIBER"
                    }
                },
                {
                    $group: {
                        _id: "$bandwidth", // Group by bandwidth to eliminate duplicates
                    }
                },
                {
                    $project: {
                        _id: 0,
                        bandwidth: "$_id" // Project the unique bandwidth values
                    }
                }, {
                    $sort: {
                        bandwidth: 1 // Sort bandwidth values in ascending order
                    }
                }
            ]).toArray();
            dataValue = bandwidth.map((item) =>
                item.bandwidth
            )
        } else if (connectionType === "SIFY FIBER") {
            const bandwidth = await db.collection("newprice").aggregate([
                { $group: { _id: "$provider" } },
                { $project: { _id: 0, provider: "$_id" } }
            ]).toArray();
            console.log("bandwidth", bandwidth)

            let providerVal = bandwidth
                .map(item => item.provider)
                .filter(p => p === "SIFY-FIBER" || p === "SIFY-FIBER");

            const lastMileData = await db.collection("newprice")
                .findOne({ connectionType: "SIFY FIBER", lastMileType: { $exists: true } });

            dataValue = {
                serviceProvider: providerVal,
                linkType: ["Primary", "Secondary"],
                lastMileType: lastMileData?.lastMileType || ["Leased Line"]
            };
        } else if (connectionType === "Other ISP") {
            const bandwidth = await db.collection("newprice").aggregate([
                {
                    $group: {
                        _id: "$provider", // Group by provider to eliminate duplicates
                    }
                },
                {
                    $project: {
                        _id: 0,
                        provider: "$_id" // Project the unique bandwidth values
                    }
                }
            ]).toArray();
            const priverdnot = ["SIFY_FIBER", "vas", "SIFY-FIBER", null]
            let providerVal = bandwidth.filter((item) =>
                /* item.provider !== "vas" &&
                item.provider !== "SIFY_FIBER"  *//* &&
                item.provider !== "SMARTICT SERVICES" */
                !priverdnot.includes(item.provider)
            ).map((value => value.provider));

            dataValue = {
                serviceProvider: providerVal,
                linkType: ["Primary", "Secondary"],
                lastMileType: ["Leased Line"]
            }

        } else {
            const bandwidth = await db.collection("newprice").aggregate([
                {
                    $group: { _id: "$provider" }
                },
                {
                    $project: { _id: 0, provider: "$_id" }
                }
            ]).toArray();
            const priverdnot = ["SIFY_FIBER", "vas", "SIFY-FIBER", null]
            let providerVal = bandwidth.filter((item) =>

                !priverdnot.includes(item.provider)
            ).map((value => value.provider));

            dataValue = {
                serviceProvider: providerVal,
                linkType: ["Primary", "Secondary"],
                lastMileType: ["Leased Line"]
            }
        }
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "Success", data: dataValue })
    } catch (error) {
        next(error)
    }
},
    exports.get_linkSpeed = async (req, res, next) => {
        const { serviceProvider } = req.body;
        try {
            let dataValue;
            const bandwidth = await db.collection("newprice").aggregate([
                {
                    $match: {
                        provider: serviceProvider
                    }
                },
                {
                    $group: {
                        _id: "$bandwidth",
                    }
                },
                {
                    $project: {
                        _id: 0,
                        bandwidth: "$_id"
                    }
                }, {
                    $sort: {
                        bandwidth: 1
                    }
                }
            ]).toArray();
            dataValue = bandwidth.map((item) =>
                item.bandwidth
            )

            logger.info(`${req.path} -- ${req.method} -- Success`);
            res.send({ status: "Success", data: dataValue })
        } catch (error) {
            next(error)
        }
    },
    exports.post_bandwidth = async (req, res, next) => {
        const { refId, bandwidthDetails, pageTracker, ebsAccountNo } = req.body;
        try {
            //const { refId } = req.body;
            const quoteref = await NewQuote.findOne({ _id: refId });
            if (!quoteref) {
                return res
                    .status(200)
                    .send({ status: "Error", message: "ReferenceId not found" });
            }
            const { reqId } = quoteref;
            const quote = await NewQuote.findOne({ reqId })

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
                    if (!quote) throw "ReqId not found"
                    const bandwidthData = await NewQuote.findOneAndUpdate({ reqId }, { bandwidthDetails, pageTracker });
                    if (!bandwidthData) {
                        throw "Bandwidth details not updated";
                    }
                    console.log("bandwidthDetails", bandwidthDetails)
                    const bandwidthResult = bandwidthDetails;
                    let bandwidthPrice = [];
                    for (const [i, dataValue] of bandwidthResult.entries()) {
                        const result = await NewQuote.findOne({ reqId }).select({ _id: 0, pointDetails: 1, noOfLinks: 1 });
                        const distanceValue = result.pointDetails[0].pointB;
                        console.log("result", result)
                        const distanceResult = distanceValue
                            .filter((item) => item.link === i + 1)
                            .map((value) => value.distance);
                        let bandwidth = dataValue.connectionType == "fiber" || dataValue.connectionType == "SIFY FIBER" ? /* dataValue.reqBandwidth */dataValue.linkSpeed : dataValue.linkSpeed;
                        let provider = dataValue.connectionType == "fiber" || dataValue.connectionType == "SIFY FIBER" ? "SIFY-FIBER" : dataValue.serviceProvider;
                        console.log(bandwidth, provider, distanceResult[0])
                        const priceData = await db.collection("newprice")
                            .findOne(
                                {
                                    bandwidth,
                                    provider, $and: [
                                        { distanceFrom: { $lte: distanceResult[0] } },
                                        { distanceTo: { $gte: distanceResult[0] } }
                                    ]
                                },
                                { projection: { _id: 0, otc: 1, arc: 1, modemCharges: 1 } }
                            );
                        console.log("sdfsdfdf", priceData,)
                        /* let otcAmt = priceData.otc + dataValue.capexCharge;
                        let arcAmt = priceData.arc + dataValue.opexCharge + priceData.modemCharges */
                        let otcAmt
                        let arcAmt
                        console.log("quote.ebsAccountNo", quote.ebsAccountNo)
                        if (quote.ebsAccountNo === "647190") {
                            otcAmt = /* priceData.otc + dataValue.capexCharge */ 0;
                            arcAmt = /* priceData.arc + dataValue.opexCharge + priceData.modemCharges */ 2;
                        }
                        else {
                            otcAmt = priceData.otc + dataValue.capexCharge;
                            arcAmt = priceData.arc + dataValue.opexCharge + priceData.modemCharges
                        }  ///end 
                        let priceVal = {
                            link: i + 1,
                            otcAmt,
                            arcAmt
                        };
                        bandwidthPrice.push(priceVal)
                    }
                    console.log(bandwidthPrice, "DDDDD")
                    const totalOtc = bandwidthPrice.reduce((total, item) => total + item.otcAmt, 0);
                    const totalArc = bandwidthPrice.reduce((total, item) => total + item.arcAmt, 0);
                    /* const getVas = await  db.collection("newprice")
                        .find({
                            provider: "vas",
                            desc: {
                                $nin: [
                                    "Member link shifting including router re-installation per link and any other additional services like b/w change etc",
                                    "Upgrade/Downgrade",
                                    "Member end Router AMC including OEM SmartNet Support-2 years Charge"
                                ]
                            }
                        })
                        .project({ _id: 0, desc: 1, otc: 1, arc: 1 })
                        .toArray(); */
                    const getVasDatas = await db.collection("newprice")
                        .find({
                            provider: "vas",
                            desc: {
                                $nin: [
                                    "Member link shifting including router re-installation per link and any other additional services like b/w change etc",
                                    "Upgrade/Downgrade",
                                    "Member end Router AMC including OEM SmartNet Support-2 years Charge"
                                ]
                            }
                        })
                        .project({ _id: 0, desc: 1, otc: 1, arc: 1 })
                        .toArray();
                    let getVas
                    if (quote.ebsAccountNo === "647190") {
                        getVas = getVasDatas.map(item => ({
                            ...item,
                            otc: 0,
                            arc: 0
                        }));
                    }
                    else {
                        getVas = await db.collection("newprice")
                            .find({
                                provider: "vas",
                                desc: {
                                    $nin: [
                                        "Member link shifting including router re-installation per link and any other additional services like b/w change etc",
                                        "Upgrade/Downgrade",
                                        "Member end Router AMC including OEM SmartNet Support-2 years Charge"
                                    ]
                                }
                            })
                            .project({ _id: 0, desc: 1, otc: 1, arc: 1 })
                            .toArray();
                    }  ///end 
                    let bandwidthPriceValue;
                    let vasQuery;
                    if (quote.routerCount === 2) {
                        vasQuery = { vas_link1: getVas, vas_link2: getVas }
                    } else {
                        vasQuery = { vas_link1: getVas }
                    }

                    /*  if(quote.ebsAccountNo==="647190"){
                        if (quote.routerCount === 2) {
                            vasQuery = { vas_link1: 0, vas_link2: 0 }
                        } else {
                            vasQuery = { vas_link1: 0 }
                        }    
                    }
                    else{
                        if (quote.routerCount === 2) {
                            vasQuery = { vas_link1: getVas, vas_link2: getVas }
                        } else {
                            vasQuery = { vas_link1: getVas }
                        }       
                    }  ///end */

                    if (quote.noOfLinks === "dual") {
                        bandwidthPriceValue = {
                            totalOtc: totalOtc.toFixed(2),
                            totalArc: totalArc.toFixed(2),
                            otcPointALink1: bandwidthPrice[0].otcAmt.toFixed(2),
                            otcPointBLink1: 0,
                            arcPointALink1: (bandwidthPrice[0].arcAmt / 2).toFixed(2),
                            arcPointBLink1: (bandwidthPrice[0].arcAmt / 2).toFixed(2),
                            otcPointALink2: bandwidthPrice[1].otcAmt.toFixed(2),
                            otcPointBLink2: 0,
                            arcPointALink2: (bandwidthPrice[1].arcAmt / 2).toFixed(2),
                            arcPointBLink2: (bandwidthPrice[1].arcAmt / 2).toFixed(2)

                        }
                    } else {
                        bandwidthPriceValue = {
                            totalOtc: totalOtc.toFixed(2),
                            totalArc: totalArc.toFixed(2),
                            otcPointALink1: totalOtc.toFixed(2),
                            otcPointBLink1: 0,
                            arcPointALink1: (totalArc / 2).toFixed(2),
                            arcPointBLink1: (totalArc / 2).toFixed(2)
                        }
                    };
                    const updatePrice = await NewQuote.findOneAndUpdate({ reqId }, { bandwidthPriceValue });
                    const updateVas = await NewQuote.findOneAndUpdate({ reqId }, vasQuery)
                    logger.info(`${req.path} -- ${req.method} -- Success`);
                    res.send({ status: "Success", data: "Bandwidth details updated" })
                } else {
                    return res
                        .status(200)
                        .send({ status: "Error", message: "Your document has already been signed." });
                }

            }

        } catch (error) {
            next(error);
        }
    }
exports.getVasPrice = async (req, res, next) => {

    try {
        const getVas = await db.collection("newprice")
            .find({
                provider: "vas",
                desc: {
                    $nin: [
                        "Member link shifting including router re-installation per link and any other additional services like b/w change etc",
                        "Upgrade/Downgrade",
                        "Member end Router AMC including OEM SmartNet Support-2 years Charge"
                    ]
                }
            })
            .project({ _id: 0, desc: 1, otc: 1, arc: 1 })
            .toArray();
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "Success", data: getVas })
    } catch (error) {
        next(error);
    }
},
    exports.getTotalPrice = async (req, res, next) => {
        const { refId } = req.body;
        try {
            //const { refId } = req.body;
            const quoteref = await NewQuote.findOne({ _id: refId });
            if (!quoteref) {
                return res
                    .status(200)
                    .send({ status: "Error", message: "ReferenceId not found" });
            }
            const { reqId } = quoteref;
            const quote = await NewQuote.findOne({ reqId })
            if (!quote) throw "ReqId not found"
            let link1AddressB = quote.pointDetails[0].pointB.find(item => item.link === 1)?.city || "";
            let link2AddressB = quote.pointDetails[0].pointB.find(item => item.link === 2)?.city || "";
            let link1Distance = `${quote.pointDetails[0].pointB.find(item => item.link === 1)?.distance}-${quote.pointDetails[0].pointB.find(item => item.link === 1)?.distance == 1 ? 'Km' : 'Kms'}` || "";
            let link2Distance = `${quote.pointDetails[0].pointB.find(item => item.link === 2)?.distance}-${quote.pointDetails[0].pointB.find(item => item.link === 1)?.distance == 1 ? 'Km' : 'Kms'}` || "";

            link2Distance = link2Distance == "undefined-Kms" ? "" : link2Distance
            let price = [{
                bandwidthPriceValue: quote.bandwidthPriceValue,
                routerCount: quote.routerCount,
                noOfLinks: quote.noOfLinks,
                vas_link: quote.vas_link,
            }]
            console.log(quote.vas_link)
            logger.info(`${req.path} -- ${req.method} -- Success`);
            res.send({ status: "Success", data: price, bandwidth: quote.bandwidthDetails, addressA: quote.pointDetails[0].pointA[0].shipping.city, link1AddressB, link2AddressB, link1Distance, link2Distance, routerPosition: quote.routerPosition })
        } catch (error) {
            console.log(error)
            next("The customer's Request ID does not match the request");
        }
    },
    // exports.postRouter = async (req, res, next) => {
    //     const { reqId, routerCount, routerData } = req.body;
    //     try {
    //         const quote = await NewQuote.findOne({ reqId })
    //         if (!quote) throw "ReqId not found"
    //         const getVas1 = await  db.collection("newprice")
    //             .find({
    //                 provider: "vas",
    //                 desc: {
    //                     $nin: [
    //                         "Member link shifting including router re-installation per link and any other additional services like b/w change etc",
    //                         "Upgrade/Downgrade",
    //                         "Member end Router AMC including OEM SmartNet Support-2 years Charge"
    //                     ]
    //                 }
    //             })
    //             .project({ _id: 0, desc: 1, otc: 1, arc: 1 })
    //             .toArray();
    //             console.log(getVas1,"sss")
    //         let getVas2;
    //         if (routerCount == 2) {
    //             getVas2 = getVas1.filter((item) => {
    //                 return routerData.includes(item.desc);
    //             });
    //         }
    //          console.log(getVas2,"ddd")
    //         let query;
    //         if (routerCount == 1) {
    //             query = {
    //                 routerCount,
    //                 vas_link: [{ getVas: getVas1 }]
    //             }
    //         } else {
    //             query = {
    //                 routerCount,
    //                 vas_link: [{ getVas: getVas1 }, { getVas: getVas2 }]
    //             }
    //         }
    //         const postRouter = await NewQuote.findOneAndUpdate({ reqId }, query);
    //         logger.info(`${req.path} -- ${req.method} -- Success`);
    //         res.send({ status: "Success" })
    //     } catch (error) {
    //         next(error);
    //     }
    // },
    exports.postRouter = async (req, res, next) => {
        const { refId, routerCount, routerData1, routerData2, routerPosition, pageTracker, ebsAccountNo } = req.body;
        try {

            //const { refId } = req.body;
            const quoteref = await NewQuote.findOne({ _id: refId });
            if (!quoteref) {
                return res
                    .status(200)
                    .send({ status: "Error", message: "ReferenceId not found" });
            }
            const { reqId } = quoteref;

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
            }
            else {
                const existingQuote = await NewQuote.findOne({ _id: refId });
                if (
                    existingQuote.status === "DRAFT" ||
                    existingQuote.status === "Draft" ||
                    existingQuote.status === "Awaiting Signature"
                ) {
                    /* const getVasData = await  db.collection("newprice")
                      .find({
                          provider: "vas",
                          desc: {
                              $nin: [
                                  "Member link shifting including router re-installation per link and any other additional services like b/w change etc",
                                  "Upgrade/Downgrade",
                                  "Member end Router AMC including OEM SmartNet Support-2 years Charge"
                              ]
                          }
                      })
                      .project({ _id: 0, desc: 1, otc: 1, arc: 1 })
                      .toArray(); */
                    const getVasDatas = await db.collection("newprice")
                        .find({
                            provider: "vas",
                            desc: {
                                $nin: [
                                    "Member link shifting including router re-installation per link and any other additional services like b/w change etc",
                                    "Upgrade/Downgrade",
                                    "Member end Router AMC including OEM SmartNet Support-2 years Charge"
                                ]
                            }
                        })
                        .project({ _id: 0, desc: 1, otc: 1, arc: 1 })
                        .toArray();

                    let getVasData
                    if (quote.ebsAccountNo === "647190") {
                        getVasData = getVasDatas.map(item => ({
                            ...item,
                            otc: 0,
                            arc: 0
                        }));
                    } else {
                        getVasData = await db.collection("newprice")
                            .find({
                                provider: "vas",
                                desc: {
                                    $nin: [
                                        "Member link shifting including router re-installation per link and any other additional services like b/w change etc",
                                        "Upgrade/Downgrade",
                                        "Member end Router AMC including OEM SmartNet Support-2 years Charge"
                                    ]
                                }
                            })
                            .project({ _id: 0, desc: 1, otc: 1, arc: 1 })
                            .toArray();
                    }  ///end  
                    console.log("getVasData", getVasData)
                    let getVas1, getVas2;
                    const filterVasData = (routerData) => getVasData.filter(item => routerData.includes(item.desc));
                    let maxLength = Math.max(routerData1.length, routerData2.length);
                    console.log("routerData1.length", routerData1.length)

                    let vasCount = maxLength + 1;
                    let vasCount_1 = routerData1.length === 1 ? 1 : 0;
                    if (routerCount >= 1) {
                        getVas1 = filterVasData(routerData1);
                    }

                    if (routerCount === 2) {
                        getVas2 = filterVasData(routerData2);
                    }

                    let query;
                    if (routerCount == 0) {
                        query = {
                            routerCount,
                            vas_link: [],
                            routerPosition,
                            vasCount,
                            vasCount_1, pageTracker
                        }
                    }
                    else if (routerCount == 1) {
                        query = {
                            routerCount,
                            vas_link: [{ getVas: getVas1 }],
                            routerPosition,
                            vasCount,
                            vasCount_1, pageTracker
                        }
                    } else {
                        query = {
                            routerCount,
                            vas_link: [{ getVas: getVas1 }, { getVas: getVas2 }],
                            routerPosition,
                            vasCount,
                            vasCount_1, pageTracker
                        }
                    }
                    console.log("query", query)
                    const postRouter = await NewQuote.findOneAndUpdate({ reqId }, query);
                    const quotePrice = await NewQuote.findOne({ reqId })
                    /// price for grand total
                    let totalOtcPrice = 0;
                    let totalArcPrice = 0;
                    if (quotePrice.vas_link && Array.isArray(quotePrice.vas_link)) {
                        quotePrice.vas_link.forEach(link => {
                            if (link.getVas && Array.isArray(link.getVas)) {
                                link.getVas.forEach(vas => {
                                    totalOtcPrice += vas.otc ? Number(vas.otc) : 0;
                                    totalArcPrice += vas.arc ? Number(vas.arc) : 0;
                                });
                            }
                        });
                    }

                    if (quotePrice.bandwidthPriceValue) {
                        totalOtcPrice += quotePrice.bandwidthPriceValue.totalOtc ? Number(quotePrice.bandwidthPriceValue.totalOtc) : 0;
                        totalArcPrice += quotePrice.bandwidthPriceValue.totalArc ? Number(quotePrice.bandwidthPriceValue.totalArc) : 0;
                    }

                    console.log("Final Total OTC Price:", totalOtcPrice);
                    console.log("Final Total ARC Price:", totalArcPrice);

                    const priceUpdate = await NewQuote.findOneAndUpdate(
                        { reqId },
                        { totalOtc: totalOtcPrice, totalArc: totalArcPrice }
                    );
                    // end 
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
    exports.priceCalculate = async (req, res, next) => {
        const { reqId, gst } = req.body;
        try {
            const quote = await NewQuote.findOne({ reqId })
            if (!quote) throw "ReqId not found"
            const billing = {
                "link": 2,
                "dataCenterName": "Sify",
                "address1": "test1",
                "address2": "test1",
                "address3": "test1",
                "city": "Chennai",
                "state": "Tamil Nadu",
                "pinCode": "600056",
                "distance": 5
            }
            const updateData = await NewQuote.updateOne(
                {
                    reqId
                },
                {
                    $set: {
                        "pointDetails.$[].pointA.$[].shipping.gst": !gst ? "UNREGISTERED" : gst,
                        "pointDetails.$[].pointA.$[].billing": billing
                    }
                }
            );
            res.send("success")
        } catch (error) {
            console.log(error)
        }
    }


