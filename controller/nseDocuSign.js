const Quote = require("../model/newQuote");
const logger = require("../config/winston");
const puppeteer = require("puppeteer");
//const db = require("../db_config");
//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const nodemailer = require("nodemailer");
const fs = require('fs');
const handlebars = require("handlebars");
const moment = require("moment");
const common = require("../newCommon")
const { PDFDocument } = require('pdf-lib');
//const Terms = require("../model/termsAndCondition")
const path = require("path");
const axios = require("axios");


async function convertImageToPDF(imageBuffer, outputPath) {
    try {
        // Create a new PDF document
        const pdfDoc = await PDFDocument.create();

        // Determine the image format
        let imageFormat;
        if (imageBuffer.slice(0, 2).toString('hex') === 'ffd8') {
            // JPEG format (starts with FF D8)
            imageFormat = 'jpeg';
        } else if (imageBuffer.slice(0, 8).toString('hex') === '89504e470d0a1a0a') {
            imageFormat = 'png';
        } else {
            imageFormat = 'png';
        }

        let image;
        if (imageFormat === 'jpeg') {
            image = await pdfDoc.embedJpg(imageBuffer);
        } else if (imageFormat === 'png') {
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
        console.error('Error converting image to PDF:', error);
    }
}

exports.send_mail_to_sign = async (req, res, next) => {
    console.log("first")
    const { to, cc, refId, ebsAccountNo } = req.body;
    console.log(req.body)
    try {
        //const { refId } = req.body;
        console.log("req.body", req.body)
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
            if (existingQuote.status === "Awaiting Signature") {

                if (to.length == 0) {
                    throw "Error Missing Data";
                }
                const quote = await NewQuote.findOne({ reqId });
                console.log(quote)
                const date = new Date();
                const quoteStatus = await NewQuote.findOneAndUpdate(
                    { reqId },
                    { $set: { order_sharedDate: date } },
                    { new: true }
                );
                console.log("quoteStatus", quoteStatus)
                const toArray = to.map((item) => item.mail);
                const ccArray = cc.map((item) => item.mail);
                const docuSignUrl = `${process.env.APP_PATH}/onesify/nse/new_common/share_and_sign/${refId}/${to[0].name}/${to[0].mail}`;
                const docuSignUrlForCc = `${process.env.APP_PATH}/onesify/nse/new_docu_sign/get_so_document/PtoPNew-SO-${refId}`;
                const currentYear = new Date().getFullYear();

                const subject = "Sign the Enclosed Document - Sify";

                const html = `<html>
            <head>
                <title>pTOp Template</title>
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
                                    <p>The user ${req.firstName} ${req.lastName} from the company SIFY TECHNOLOGIES LIMITED has shared the document for your signature.</p>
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
                                                        <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${docuSignUrl}"  style="background-color: #E9EBEC;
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
                                                            cursor: pointer;">Click Here to Sign</center>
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
                                                    <a href="${docuSignUrl}" target="_blank" style="background-color: #0E3346;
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

                //const sendMail = await common.send_mail(toArray,[], subject, html, (attachment = null));
                //const sendMailToCc = await common.send_mail(ccArray, [], subjectForCc, htmlForCc, (attachments = null));
                try {
                    const EMAIL_TIMEOUT = 31000;
                    const sendEmails = async () => {
                        const sendMailPromise =
                            common.send_mail(toArray, [], subject, html, (attachment = null));
                        const sendMailToCcPromise = ccArray.length > 0
                            ? common.send_mail(ccArray, [], subjectForCc, htmlForCc, (attachments = null))
                            : Promise.resolve({ success: true });

                        return Promise.all([sendMailPromise, sendMailToCcPromise]);
                    };

                    const [sendMailResult, sendMailToCcResult] = await Promise.race([
                        sendEmails(),
                        new Promise((_, reject) =>
                            setTimeout(() => reject(new Error("Email service timed out (504 Gateway Time-out)")), EMAIL_TIMEOUT)
                        )
                    ]);

                    if (!sendMailResult.success || !sendMailToCcResult.success) {
                        throw new Error(sendMailResult.error || sendMailToCcResult.error);
                    }

                    const update = await NewQuote.findOneAndUpdate(
                        { reqId }, { $push: { "mailDetails": { data: req.body, date: moment().format("DD-MM-YYYY h:mm A"), }, }, },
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
        }
    } catch (error) {
        next(error);
    }
};

exports.get_so_document = async (req, res, next) => {
    const fileName = req.params.refId;
    try {

        if (!fileName) {
            throw "Missing Parameter";
        }
        console.log("first", fileName)

        const refID = fileName.match(/PtoPNew-SO-(\w+)/)[1];
        //const { refId } = req.body;
        const quoteref = await NewQuote.findOne({ _id: refID });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quoteref
        console.log("reqId", reqId)

        //const reqId = fileName.match(/\d+/g).join("");
        let docs = await NewQuote.findOne({ reqId, isActive: true }).lean();
        if (!docs) {
            throw "reqId Missing";
        }
        const date = new Date(docs.createdDate);
        const day = date.getUTCDate();
        const month = new Intl.DateTimeFormat('en', { month: 'short' }).format(date); // Format the month as a three-letter abbreviation
        const year = date.getUTCFullYear();

        const formattedDate = `${day}-${month}-${year}`;
        let totalOtc = docs.totalOtc
        let totalArc = docs.totalArc
        let templateFile;
        let routerPosition = docs.routerPosition;
        let bandwidth = docs.bandwidthDetails[0].connectionType === "fiber" ? docs.bandwidthDetails[0].reqBandwidth : docs.bandwidthDetails[0].linkSpeed;
        let bandwidth1 = docs.bandwidthDetails[0].connectionType === "fiber" ? docs.bandwidthDetails[0].reqBandwidth : docs.bandwidthDetails[0].linkSpeed;
        let bandwidth2;
        let bandwidthData1 = docs.bandwidthDetails[0];
        let bandwidthData2 = docs.bandwidthDetails[1] || "";
        let serviceProvider = docs.bandwidthDetails[0].connectionType === "SIFY FIBER" ? "SIFY" : docs.bandwidthDetails[0].serviceProvider;
        let bandwidthDetails = docs.bandwidthDetails[0];
        let pointDetails = docs.pointDetails[0].pointA[0].shipping;
        let pointBDetail = docs.pointDetails[0].pointB;
        let poDate = docs.poDetails?.poDate ? moment(docs.poDetails.poDate).format("DD-MMM-YYYY") : moment().format("DD-MMM-YYYY");
        let contactPerson = docs.pointDetails[0].pointA[0].contactPerson;
        let billingAddressDetail = docs.pointDetails[0].pointA[0].billing;
        let shippingAddressDetail = docs.pointDetails[0].pointA[0].shipping;
        let shippingAddressDetailB = docs.pointDetails[0].pointB[0];
        let shippingAddressDetailB1 = docs.pointDetails[0]?.pointB[1];
        let concatenatedBilling = `${billingAddressDetail.address1.toUpperCase()}, ${billingAddressDetail.address2?.toUpperCase() ?? ''}, ${billingAddressDetail.address3 ? billingAddressDetail.address3.toUpperCase() : "-"}, ${billingAddressDetail.city.toUpperCase()}, ${billingAddressDetail.state.toUpperCase()}, ${billingAddressDetail.pinCode ? billingAddressDetail.pinCode : "-"}`.replace(/,\s*$/, '');
        if (billingAddressDetail.gst && billingAddressDetail.gst.toUpperCase() !== "UNREGISTERED") {
            concatenatedBilling += ` ,GST-No- ${billingAddressDetail.gst}`;
        }
        console.log(concatenatedBilling);

        let concatenatedShipping = `${shippingAddressDetail.address1.toUpperCase()}, ${shippingAddressDetail.address2?.toUpperCase() ?? ''}, ${shippingAddressDetail.address3?.toUpperCase() ?? ''}, ${shippingAddressDetail.city.toUpperCase()}, ${shippingAddressDetail.state.toUpperCase()}, ${shippingAddressDetail.pinCode ? shippingAddressDetail.pinCode : "-"}`.replace(/,\s*$/, '');
        if (shippingAddressDetail.gst && shippingAddressDetail.gst.toUpperCase() !== "UNREGISTERED") {
            concatenatedShipping += ` ,GST-No- ${shippingAddressDetail.gst}`;
        }
        let concatenatedShippingB = `${shippingAddressDetailB.address1.toUpperCase()}, ${shippingAddressDetailB.address2?.toUpperCase() ?? ''}, ${shippingAddressDetailB.address3?.toUpperCase() ?? ''}, ${shippingAddressDetailB.city.toUpperCase()}, ${shippingAddressDetailB.state.toUpperCase()}, ${shippingAddressDetailB.pinCode ? shippingAddressDetailB.pinCode : "-"}`.replace(/,\s*$/, '');
        if (shippingAddressDetailB.gst && shippingAddressDetailB.gst.toUpperCase() !== "UNREGISTERED") {
            concatenatedShippingB += ` ,GST-No- ${shippingAddressDetailB.gst}`;
        }
        //  let vasLink1=docs.vas_link;
        let termsValue;
        let termsAndCondition;
        let termsAndCondition1;
        let serviceProvider1;
        let billingPattern;
        let billingPattern1;
        let distance1;
        let distance2;
        let concatenatedShippingB1;
        if (docs.noOfLinks === "single" || docs.noOfLinks == "dual" && (docs.bandwidthDetails[0].serviceProvider === docs.bandwidthDetails[1].serviceProvider)) {
            billingPattern = (serviceProvider == "MTNL" || serviceProvider == "BSNL") ? "Annual in Advance" : "Quarterly in Advance";
            termsValue = await Terms.findOne({ provider: serviceProvider === "SIFY" ? "SIFY-FIBER" : serviceProvider });
            termsAndCondition = termsValue.terms;
            distance1 = docs.pointDetails[0].pointB[0].distance;
        } else {
            serviceProvider1 = docs.bandwidthDetails[1].connectionType === "SIFY FIBER" ? "SIFY" : docs.bandwidthDetails[1].serviceProvider;
            billingPattern = (serviceProvider == "MTNL" || serviceProvider == "BSNL") ? "Annual in Advance" : "Quarterly in Advance";
            billingPattern1 = (serviceProvider1 == "MTNL" || serviceProvider1 == "BSNL") ? "Annual in Advance" : "Quarterly in Advance";
            termsValue = await Terms.findOne({ provider: serviceProvider === "SIFY" ? "SIFY-FIBER" : serviceProvider });
            let termsValue1 = await Terms.findOne({ provider: serviceProvider1 === "SIFY" ? "SIFY-FIBER" : serviceProvider1 });
            termsAndCondition = termsValue.terms;
            termsAndCondition1 = termsValue1.terms;
            distance1 = docs.pointDetails[0].pointB[0].distance;
            distance2 = docs.pointDetails[0].pointB[1].distance;
            let shippingAddressDetailB1 = docs.pointDetails[0].pointB[1];
            concatenatedShippingB1 = `${shippingAddressDetailB1.address1.toUpperCase()}, ${shippingAddressDetailB1.address2?.toUpperCase() ?? ''}, ${shippingAddressDetailB1.address3?.toUpperCase() ?? ''}, ${shippingAddressDetailB1.city.toUpperCase()}, ${shippingAddressDetailB1.state.toUpperCase()}, ${shippingAddressDetailB1.pinCode ? shippingAddressDetailB1.pinCode : "-"}`.replace(/,\s*$/, '');
            if (shippingAddressDetailB1.gst && shippingAddressDetailB1.gst.toUpperCase() !== "UNREGISTERED") {
                concatenatedShippingB1 += ` ,GST-No- ${shippingAddressDetailB1.gst}`;
            }
            console.log(shippingAddressDetailB1, "dfvfygvugsdyugusdgusdgsdjugcvsduvcu")
        }

        let quote
        const currentYear = new Date().getFullYear();

        if (docs.noOfLinks === "single") {
            templateFile = fs.readFileSync(`${appRoot}/template/Po_Docu_single.hbs`, "utf-8");
            quote = { ...docs, ebsaccountNo: docs.ebsAccountNo, totalOtc, totalArc, formattedDate, year, bandwidthDetails, pointDetails, shippingAddressDetailB, bandwidth, bandwidth1, serviceProvider, termsAndCondition, poDate, contactPerson, concatenatedBilling, concatenatedShipping, billingPattern, distance1, concatenatedShippingB, routerPosition, currentYear }
        } else if (docs.noOfLinks == "dual" && (docs.bandwidthDetails[0].serviceProvider === docs.bandwidthDetails[1].serviceProvider)) {
            serviceProvider1 = docs.bandwidthDetails[1].connectionType === "SIFY FIBER" ? "SIFY" : docs.bandwidthDetails[1].serviceProvider;
            bandwidth2 = docs.bandwidthDetails[1]?.connectionType === "fiber" ? docs.bandwidthDetails[1].reqBandwidth : docs.bandwidthDetails[1].linkSpeed;
            totalOtc /*  = docs.totalOtc */
            totalArc /* = docs.totalArc */
            let shippingAddressDetailB1 = docs.pointDetails[0].pointB[1];
            concatenatedShippingB1 = `${shippingAddressDetailB1.address1.toUpperCase()}, ${shippingAddressDetailB1.address2?.toUpperCase() ?? ''}, ${shippingAddressDetailB1.address3?.toUpperCase() ?? ''}, ${shippingAddressDetailB1.city.toUpperCase()}, ${shippingAddressDetailB1.state.toUpperCase()}, ${shippingAddressDetailB1.pinCode ? shippingAddressDetailB1.pinCode : "-"}`.replace(/,\s*$/, '');
            if (shippingAddressDetailB1.gst && shippingAddressDetailB1.gst.toUpperCase() !== "UNREGISTERED") {
                concatenatedShippingB1 += ` ,GST-No- ${shippingAddressDetailB1.gst}`;
            }
            templateFile = fs.readFileSync(`${appRoot}/template/Po_Docu_dual.hbs`, "utf-8");
            quote = { ...docs, ebsaccountNo: docs.ebsAccountNo, pointALocation: pointDetails, shippingAddressDetailB, shippingAddressDetailB1, termsAndCondition, poDate, contactPerson, concatenatedBilling, concatenatedShipping, serviceProvider, serviceProvider1, bandwidth1, bandwidth2, bandwidthData1, bandwidthData2, billingPattern, distance1, distance2, concatenatedShippingB, concatenatedShippingB1, routerPosition, currentYear }
        } else {
            serviceProvider1 = docs.bandwidthDetails[1].connectionType === "SIFY FIBER" ? "SIFY" : docs.bandwidthDetails[1].serviceProvider;
            bandwidth2 = docs.bandwidthDetails[1]?.connectionType === "fiber" ? docs.bandwidthDetails[1].reqBandwidth : docs.bandwidthDetails[1].linkSpeed;
            templateFile = fs.readFileSync(`${appRoot}/template/Po_Docu_dual_terms.hbs`, "utf-8");
            quote = { ...docs, ebsaccountNo: docs.ebsAccountNo, pointALocation: pointDetails, shippingAddressDetailB, shippingAddressDetailB1, termsAndCondition, termsAndCondition1, serviceProvider, serviceProvider1, poDate, contactPerson, concatenatedShipping, concatenatedBilling, bandwidth1, bandwidth2, bandwidthData1, bandwidthData2, billingPattern1, billingPattern, distance1, distance2, concatenatedShippingB, concatenatedShippingB1, routerPosition, currentYear }
        }

        const template = handlebars.compile(templateFile);
        // console.log(quote)
        var serialNumber = 0;
        var linkSerialNumber = 0;
        handlebars.registerHelper("incSerial", function () {
            return ++serialNumber;
        });
        handlebars.registerHelper("linkSerialNumber", function () {
            return ++linkSerialNumber;
        });
        handlebars.registerHelper("now", function (data) {
            const currentTime = new Date().toLocaleTimeString("en-US", { hour12: true, hour: "numeric", minute: "numeric" });
            const formattedTime = currentTime.replace(/:\d+ /, " $&IST ");
            // const date = new Date().toLocaleDateString("en-GB").split("/").join(" - ");
            const time = formattedTime;

            const currentDate = moment().format("DD-MMM-YYYY");
            if (data === "date") {
                return currentDate;
            } else if (data === "endDate") {
                const currentDate = new Date();
                currentDate.setDate(currentDate.getDate() + 15);
                const formattedDate = currentDate.toLocaleDateString("en-GB").split("/").join(" - ");

                return formattedDate;
            } else {
                return time;
            }
        });

        handlebars.registerHelper('loop', function (n, block) {
            let accum = '';
            for (let i = 0; i < n; ++i) {
                accum += block.fn(i);
            }
            return accum;
        });
        handlebars.registerHelper('dynamicProperty', function (obj, key) {
            return obj[key];
        });
        handlebars.registerHelper('dynamicCity', function (link) {
            const item = pointBDetail.find(item => item.link === link);
            return item.city
        });
        handlebars.registerHelper('dynamicDistance', function (link) {
            const item = pointBDetail.find(item => item.link === link);
            return item.distance
        });
        handlebars.registerHelper('concat', function (...args) {
            args.pop();
            return args.join('');
        });
        handlebars.registerHelper('toUpperCase', function (str) {
            return str.toUpperCase();
        });
        handlebars.registerHelper("eq", function (a, b) {
            return a === b;
        });
        handlebars.registerHelper("or", function (a, b) {
            return a || b;
        });

        handlebars.registerHelper("ne", function (a, b) {
            return a !== b;
        });

        const htmlContent = template(quote);


        const browser = await puppeteer.launch({ headless: "new", args: ["--no-sandbox"] });
        const page = await browser.newPage();

        await page.emulateMediaType("screen");
        await page.setContent(htmlContent, { waitUntil: "networkidle0" });
        const pdfPath = `${appRoot}/uploads/caf/${fileName}.pdf`;
        const pdfOptions = {
            path: pdfPath,
            format: "A4",
            preferCSSPageSize: true,
            quality: 1,
            dpi: 300,
        };

        await page.pdf(pdfOptions);

        await browser.close();

        const pdfBuffer = fs.readFileSync(`${pdfPath}`);
        res.contentType("application/pdf");
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send(pdfBuffer);

        // res.setHeader("Content-Type", "application/pdf");
        // res.setHeader("Content-Disposition", 'attachment; filename="output.pdf"');
        // res.send(pdfBuffer);
    } catch (error) {
        console.log(error)
        next("The customer's Request ID does not match the request");
    }
};
exports.view_sign_order = async (req, res, next) => {
    const fileName = req.params.reqId;
    try {
        if (!fileName) {
            throw "Missing Parameter";
        }
        const file = `${appRoot}/public/so/${fileName}.pdf`;
        var data = fs.readFileSync(file);
        res.contentType("application/pdf");
        res.send(data);
    } catch (err) {
        next(err);
    }

}

exports.download_pdf = async (req, res, next) => {
    const { url, name } = req.body;
    console.log("ghfgh", req.body)
    try {
        if (!url || !name) {
            return res.status(400).json({ message: "url and name are required" });
        }

        const filePath = path.join(appRoot, "uploads", "caf", `${name}.pdf`);
        const response = await axios.get(url, { responseType: "arraybuffer" });
        fs.writeFileSync(filePath, response.data);

        res.contentType("application/pdf");
        res.sendFile(filePath);
    } catch (err) {
        next(err);
    }
};
exports.view_so_document = async (req, res, next) => {
    const fileName = req.params.refId;
    try {

        if (!fileName) {
            throw "Missing Parameter";
        }

        const file = `${appRoot}/uploads/caf/${fileName}.pdf`;
        var data = fs.readFileSync(file);
        res.contentType("application/pdf");
        res.send(data);
    } catch (err) {
        next(err);
    }
}

exports.get_po_document = async (req, res, next) => {
    const fileName = req.params.refId;
    try {

        if (!fileName) {
            throw "Missing Parameter";
        }

        const reqID = fileName.split("PtoPNew-PO-")[1];
        console.log(`Request ID: ${reqID}`);
        // const { refId } = req.body;
        const quoteref = await NewQuote.findOne({ _id: reqID });
        if (!quoteref) {
            return res
                .status(200)
                .send({ status: "Error", message: "ReferenceId not found" });
        }
        const { reqId } = quoteref;

        //const reqId = fileName.match(/\d+/g).join("");
        console.log(reqId)
        let docs = await NewQuote.findOne({ reqId, isActive: true }).lean();
        if (!docs) {
            throw "reqId Missing";
        }
        const date = new Date(docs.createdDate);
        const day = date.getUTCDate();
        const month = new Intl.DateTimeFormat('en', { month: 'short' }).format(date); // Format the month as a three-letter abbreviation
        const year = date.getUTCFullYear();

        const formattedDate = `${day}-${month}-${year}`;
        let templateFile;

        let bandwidth = docs.bandwidthDetails[0].connectionType === "fiber" ? docs.bandwidthDetails[0].reqBandwidth : docs.bandwidthDetails[0].linkSpeed;

        let routerPosition = docs.routerPosition;
        let serviceProvider = docs.bandwidthDetails[0].connectionType === "SIFY FIBER" ? "SIFY" : docs.bandwidthDetails[0].serviceProvider;
        let bandwidthDetails = docs.bandwidthDetails[0];
        let pointDetails = docs.pointDetails[0].pointA[0].shipping;
        let pointBDetail = docs.pointDetails[0].pointB;
        let shippingAddressDetailB = docs.pointDetails[0].pointB[0];
        let shippingAddressDetailB1 = docs.pointDetails[0]?.pointB[1];
        let poDate = docs.poDetails?.poDate ? docs.poDetails.poDate : moment().format("DD-MMM-YYYY");
        let vas_link = docs.vas_link;
        let termsValue;
        let termsAndCondition;
        let termsAndCondition1;
        let serviceProvider1;
        let distance1;
        let distance2;
        if (docs.noOfLinks === "single" || docs.noOfLinks == "dual" && (docs.bandwidthDetails[0].serviceProvider === docs.bandwidthDetails[1].serviceProvider)) {
            termsValue = await Terms.findOne({ provider: serviceProvider === "SIFY" ? "SIFY-FIBER" : serviceProvider });
            termsAndCondition = termsValue.terms;
            distance1 = docs.pointDetails[0].pointB[0].distance;
        } else {
            serviceProvider1 = docs.bandwidthDetails[1].connectionType === "SIFY FIBER" ? "SIFY" : docs.bandwidthDetails[1].serviceProvider;
            termsValue = await Terms.findOne({ provider: serviceProvider === "SIFY" ? "SIFY-FIBER" : serviceProvider });
            let termsValue1 = await Terms.findOne({ provider: serviceProvider1 === "SIFY" ? "SIFY-FIBER" : serviceProvider1 });
            termsAndCondition = termsValue.terms;
            termsAndCondition1 = termsValue1.terms;
            distance1 = docs.pointDetails[0].pointB[0].distance;
            distance2 = docs.pointDetails[0].pointB[1].distance;
        }
        let quote
        const currentYear = new Date().getFullYear();

        if (docs.noOfLinks === "single") {
            console.log("first")
            templateFile = fs.readFileSync(`${appRoot}/template/CAF_DOC_single.hbs`, "utf-8");
            quote = { ...docs, ebsaccountNo: docs.ebsAccountNo, formattedDate, year, bandwidthDetails, pointDetails, shippingAddressDetailB, bandwidth, serviceProvider, termsAndCondition, poDate, distance1, routerPosition, vas_link, currentYear }
        } else if (docs.noOfLinks == "dual" && (docs.bandwidthDetails[0].serviceProvider === docs.bandwidthDetails[1].serviceProvider)) {
            console.log("dual")
            distance1 = docs.pointDetails[0].pointB[0].distance;
            distance2 = docs.pointDetails[0].pointB[1].distance;
            templateFile = fs.readFileSync(`${appRoot}/template/CAF_DOC_dual.hbs`, "utf-8");
            quote = { ...docs, ebsaccountNo: docs.ebsAccountNo, pointALocation: pointDetails, shippingAddressDetailB, shippingAddressDetailB1, termsAndCondition, poDate, vas_link, distance1, distance2, routerPosition, currentYear }
        } else {
            serviceProvider1 = docs.bandwidthDetails[1].connectionType === "SIFY FIBER" ? "SIFY" : docs.bandwidthDetails[1].serviceProvider;
            console.log("dual term")
            templateFile = fs.readFileSync(`${appRoot}/template/CAF_DOC_dual_term.hbs`, "utf-8");
            quote = { ...docs, ebsaccountNo: docs.ebsAccountNo, pointALocation: pointDetails, shippingAddressDetailB, shippingAddressDetailB1, termsAndCondition, termsAndCondition1, serviceProvider, serviceProvider1, poDate, vas_link, distance1, distance2, routerPosition, currentYear }
        }

        const template = handlebars.compile(templateFile);
        // console.log(quote)
        var serialNumber = 0;
        var linkSerialNumber = 0;
        handlebars.registerHelper('gt', function (a, b) {
            return a > b;
        });

        handlebars.registerHelper("incSerial", function () {
            return ++serialNumber;
        });
        handlebars.registerHelper("linkSerialNumber", function () {
            return ++linkSerialNumber;
        });
        handlebars.registerHelper("now", function (data) {
            const currentTime = new Date().toLocaleTimeString("en-US", { hour12: true, hour: "numeric", minute: "numeric" });
            const formattedTime = currentTime.replace(/:\d+ /, " $&IST ");
            // const date = new Date().toLocaleDateString("en-GB").split("/").join(" - ");
            const time = formattedTime;

            const currentDate = moment().format("DD-MMM-YYYY");
            if (data === "date") {
                return currentDate;
            } else if (data === "endDate") {
                const currentDate = new Date();
                currentDate.setDate(currentDate.getDate() + 15);
                const formattedDate = currentDate.toLocaleDateString("en-GB").split("/").join(" - ");

                return formattedDate;
            } else {
                return time;
            }
        });

        handlebars.registerHelper('loop', function (n, block) {
            let accum = '';
            for (let i = 0; i < n; ++i) {
                accum += block.fn(i);
            }
            return accum;
        });
        handlebars.registerHelper('dynamicProperty', function (obj, key) {
            return obj[key];
        });
        handlebars.registerHelper('dynamicCity', function (link) {
            const item = pointBDetail.find(item => item.link === link);
            return item.city
        });
        handlebars.registerHelper('dynamicDistance', function (link) {
            const item = pointBDetail.find(item => item.link === link);
            return item.distance
        });
        handlebars.registerHelper('concat', function (...args) {
            args.pop();
            return args.join('');
        });
        handlebars.registerHelper('toUpperCase', function (str) {
            return str.toUpperCase();

        });
        handlebars.registerHelper("eq", function (a, b) {
            return a === b;
        });
        handlebars.registerHelper("or", function (a, b) {
            return a || b;
        });

        handlebars.registerHelper("ne", function (a, b) {
            return a !== b;
        });
        const htmlContent = template(quote);


        const browser = await puppeteer.launch({ headless: "new", args: ["--no-sandbox"] });
        const page = await browser.newPage();

        await page.emulateMediaType("screen");
        await page.setContent(htmlContent, { waitUntil: "networkidle0" });
        const pdfPath = `${appRoot}/uploads/po/${fileName}.pdf`;
        const pdfOptions = {
            path: pdfPath,
            format: "A4",
            preferCSSPageSize: true,
            quality: 1,
            dpi: 300,
        };

        await page.pdf(pdfOptions);

        await browser.close();

        const pdfBuffer = fs.readFileSync(`${pdfPath}`);
        res.contentType("application/pdf");
        logger.info(`${req.path} -- ${req.method} -- Success`);
        res.send(pdfBuffer);

        // res.setHeader("Content-Type", "application/pdf");
        // res.setHeader("Content-Disposition", 'attachment; filename="output.pdf"');
        // res.send(pdfBuffer);
    } catch (error) {
        next(error);
    }
}

exports.view_po_document = async (req, res, next) => {
    const fileName = req.params.reqId;
    try {
        if (!fileName) {
            throw "Missing Parameter";
        }

        const file = `${appRoot}/uploads/po/${fileName}.pdf`;
        console.log(`${appRoot}/uploads/po/${fileName}.pdf`)
        var data = fs.readFileSync(file);
        res.contentType("application/pdf");
        res.send(data);
    } catch (err) {
        next(err);
    }
}

exports.get_gst_doc = async (req, res, next) => {
    const { reqId } = req.params;
    try {


        const fileBuffer = req.file.buffer;
        const fileExtension = req.file.originalname.split('.').pop().toLowerCase();

        let outputPath;
        if (fileExtension === 'pdf') {
            const pdfDoc = await PDFDocument.load(fileBuffer);
            outputPath = path.join(__dirname, `../uploads/gst/${reqId}.pdf`);
            const pdfBytes = await pdfDoc.save();
            fs.writeFileSync(outputPath, pdfBytes);
        } else if (['png', 'jpeg', 'jpg'].includes(fileExtension)) {
            outputPath = path.join(__dirname, `../uploads/gst/${reqId}.pdf`);
            convertImageToPDF(fileBuffer, outputPath)
            // fs.writeFileSync(outputPath, fileBuffer);
        } else {
            throw new Error('Unsupported file type');
        }

        // Respond with success message
        res.status(200).json({ status: "success", data: "File saved successfully" });
    } catch (error) {
        // Handle errors
        console.error('Error saving file:', error);
        res.status(200).json({ status: "error", message: "Failed to save file" });
    }

}
exports.view_gst_doc = async (req, res, next) => {
    const fileName = req.params.reqId;
    try {
        if (!fileName) {
            throw "Missing Parameter";
        }
        const file = `${appRoot}/uploads/gst/${fileName}.pdf`;
        var data = fs.readFileSync(file);
        res.contentType("application/pdf");
        res.send(data);
    } catch (err) {
        next(err);
    }
};
exports.submitTerms = async (req, res) => {
    const { provider, terms } = req.body;
    console.log(terms, "dfsdf")
    try {


        const quote = new Terms({
            provider, terms
        })
        const result = await quote.save();
        res.send({ status: "success" })
    } catch (error) {
        console.log(error)
        res.send(error)
    }
}