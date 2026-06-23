const logger = require("../config/winston");
//const { networkDB, db } = require("../db_config");
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const axios = require("axios");

//const Quote = require("../model/newQuote");
const { PDFDocument } = require('pdf-lib');
const fs = require('fs');

exports.post_new_connection = async (req, res, next) => {

    try {
        const body = req.body;
        let { refId, reqId, customerName, ebsAccountNo, pointDetails, pageTracker, noOfLinks } = body;

        if ((!reqId || reqId === 0) && (!refId || refId === 0)) {
            let address1Length = pointDetails[0].pointA[0].shipping.address1.length;
            if (address1Length < 10 && !pointDetails[0].pointA[0].shipping.address2) throw "Address 2 is required";
            const { reqId } = await networkDB.collection("reqids").findOneAndUpdate({ id: "req_id" }, { $inc: { reqId: 1 } });
            const quote = new NewQuote({
                reqId, pointDetails, pageTracker, customerName, ebsAccountNo, noOfLinks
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
                sub_product: "New",
                createdAt: new Date(),
            })
            logger.info(`${req.path} -- ${req.method} -- Success`);
            res.send({ status: "Success", refId: quote._id })
        } else {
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

                    let keyName = "pointB";
                    let address1;
                    let address2;
                    let address1_1;
                    let address2_1;
                    if (pointDetails[0].pointA) {
                        address1 = pointDetails[0].pointA[0].shipping.address1;
                        address2 = pointDetails[0].pointA[0].shipping.address2;
                    } else {
                        address1 = pointDetails[0].pointB[0].address1;
                        address2 = pointDetails[0].pointB[0].address2;
                        if (noOfLinks == "dual") {
                            address1_1 = pointDetails[0].pointB[1].address1;
                            address2_1 = pointDetails[0].pointB[1].address2;
                        }
                    }
                    if (address1.length < 10 && !address2) {
                        throw "Address 2 is required";
                    }
                    if (noOfLinks == "dual" && address1_1.length < 10 && !address2_1) { throw "Address 2 is required for linlk 2"; }


                    if (pointDetails[0].pointA) {
                        keyName = "pointA";
                        const billing = await NewQuote.findOne({ reqId }).select({ _id: 0, pointDetails: 1 });
                        const billingResult = billing.pointDetails[0].pointA[0].billing;
                        if (billingResult) {
                            pointDetails[0].pointA[0].billing = billingResult;
                        }
                    }
                    const updateData = await NewQuote.findOneAndUpdate(
                        { "reqId": reqId },
                        {
                            $set: {
                                noOfLinks,
                                [`pointDetails.$[elem].${keyName}`]: pointDetails[0][keyName], pageTracker
                            },
                        },
                        {
                            arrayFilters: [{ "elem.count": pointDetails[0].count }],
                            new: true
                        }
                    );
                    if (!updateData) {
                        throw "reqId Not Found";
                    }
                    logger.info(`${req.path} -- ${req.method} -- Success`);
                    res.send({ status: "Success", refId: updateData._id })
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

exports.delete_new_connection = async (req, res, next) => {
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

        if (!reqId) {
            throw "Missing Credential";
        }
        const result = await NewQuote.findOneAndUpdate(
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
}

exports.get_all_dc_details = async (req, res, next) => {
    const dcName = req.body.dcName;
    try {
        let getAllDcDetails;
        if (dcName === "") {
            getAllDcDetails = await db
                .collection("popaddress")
                .find({})
                .sort({ state: 1 })
                .toArray();
        } else {
            getAllDcDetails = await db
                .collection("popaddress")
                .find({ dcLocation: { $ne: dcName } })
                .sort({ state: 1 })
                .toArray();
        }
        if (getAllDcDetails.length === 0) throw "Data Not Found";
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "success", data: getAllDcDetails });
    } catch (error) {
        next(error);
    }
};
exports.get_all_dc_states = async (req, res, next) => {

    try {
        const getAllDcState = await db
            .collection("popaddress")
            .find({})
            .project({ state: 1, _id: 0 })
            .toArray();
        if (getAllDcState.length === 0) throw "Data Not Found";
        const uniqueStates = [
            ...new Set(getAllDcState.map((entry) => entry.state)),
        ];
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "success", data: uniqueStates });
    } catch (error) {
        next(error);
    }
};
exports.get_all_dc_cities = async (req, res, next) => {
    const { state } = req.body;

    try {
        if (!state) throw "State not found";
        const stateCodeApi = await axios.post(`${process.env.APP_PATH_URL}/onesify/auth/api/v1/get-city`, { state: state })
        console.log("stateCodeApi", stateCodeApi)
        console.log("stateCode", stateCodeApi.data.stateCode)
        const getAllDcCities = await db
            .collection("popaddress")
            .find({ state: state })
            .project({ city: 1, _id: 0 })
            .toArray();
        if (getAllDcCities.length === 0) throw "Data Not Found";
        const uniqueCity = [...new Set(getAllDcCities.map((entry) => entry.city))];
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "success", data: uniqueCity, stateCode: stateCodeApi.data.stateCode });
    } catch (error) {
        next(error);
    }
};
exports.get_dc_details_by_location = async (req, res, next) => {
    const { state, city, dcName } = req.body;
    try {

        console.log(state, city, dcName)
        if (!state || !city) {
            throw "Missing credential";
        }
        let dataCenter;
        if (dcName === "") {
            dataCenter = await db
                .collection("popaddress")
                .find({ state: state, city: city })
                .toArray();
        } else {
            dataCenter = await db
                .collection("popaddress")
                .find({
                    state: state,
                    city: city,
                    address: {
                        $ne: dcName,
                    },
                })
                .toArray();
        }
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "success", data: dataCenter });
    } catch (error) {
        next(error);
    }
};
exports.get_distance = async (req, res, next) => {
    try {
        const distance = await db.collection("newprice").distinct("distance");
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send({ status: "success", data: distance });
    } catch (error) {
        next(error);
    }
}



