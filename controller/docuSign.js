const logger = require("../config/winston");
//const Quote = require("../model/quote");
//const NewQuote = require("../model/newQuote");
const { PDFDocument } = require('pdf-lib');
const fs = require('fs');
const handlebars = require("handlebars");
const moment = require("moment");
const puppeteer = require("puppeteer");
const path = require("path");
const { ObjectId } = require('mongodb');

//const { connectDBAll, closeDBAll, dbNames } = require("../db_configMulty");
//const { mainDb, connectDB,closeDB} = require('../db_config')  // single db call
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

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

exports.get_po_doc = async (req, res, next) => {
    const { reqId } = req.params;

    try {

        await Quote.findOneAndUpdate(
            { reqId: reqId },
            { $set: { "isPo": true } },
            { new: true, upsert: true }
        );
        const fileBuffer = req.file.buffer;
        const fileExtension = req.file.originalname.split('.').pop().toLowerCase();

        let outputPath;
        if (fileExtension === 'pdf') {
            const pdfDoc = await PDFDocument.load(fileBuffer);
            outputPath = path.join(__dirname, `../uploads/po/${reqId}.pdf`);
            const pdfBytes = await pdfDoc.save();
            fs.writeFileSync(outputPath, pdfBytes);
        } else if (['png', 'jpeg', 'jpg'].includes(fileExtension)) {
            outputPath = path.join(__dirname, `../uploads/po/${reqId}.pdf`);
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
exports.get_caf_doc = async (req, res, next) => {
    const { reqId } = req.params;

    try {
        await Quote.findOneAndUpdate(
            { reqId: reqId },
            { $set: { "isCaf": true } },
            { new: true, upsert: true }
        );
        // Extract the uploaded file from the request
        const fileBuffer = req.file.buffer;
        const fileExtension = req.file.originalname.split('.').pop().toLowerCase();

        // Define the output path based on the file type
        let outputPath;
        if (fileExtension === 'pdf') {
            // Convert PDF buffer to PDF document
            const pdfDoc = await PDFDocument.load(fileBuffer);

            // Save PDF document to a file
            outputPath = path.join(__dirname, `../uploads/caf/${reqId}.pdf`);
            const pdfBytes = await pdfDoc.save();
            fs.writeFileSync(outputPath, pdfBytes);
        } else if (['png', 'jpeg', 'jpg'].includes(fileExtension)) {
            outputPath = path.join(__dirname, `../uploads/caf/${reqId}.pdf`);
            convertImageToPDF(fileBuffer, outputPath)
            // fs.writeFileSync(outputPath, fileBuffer);
        } else {
            // Unsupported file type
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
exports.view_po_doc = async (req, res, next) => {
    const fileName = req.params.reqId;
    try {
        if (!fileName) {
            throw "Missing Parameter";
        }
        const file = `./uploads/po/${fileName}.pdf`;
        var data = fs.readFileSync(file);
        res.contentType("application/pdf");
        res.send(data);
    } catch (err) {
        next(err);
    }
};
exports.view_caf_doc = async (req, res, next) => {
    const fileName = req.params.reqId;
    try {
        if (!fileName) {
            throw "Missing Parameter";
        }
        const file = `./uploads/caf/${fileName}.pdf`;
        var data = fs.readFileSync(file);
        res.contentType("application/pdf");
        res.send(data);
    } catch (err) {
        next(err);
    }
};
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

//new apis 
exports.remove_gst_doc = async (req, res, next) => {
    const { refId } = req.params;
    try {

        const filePath = path.join(__dirname, `../uploads/gst/${refId}.pdf`);
        const refID = refId.split('-')[0];

        console.log("refID", refID);

        const quoteref = await NewQuote.findOne({ _id: refID });
        if (!quoteref) {
            return res.status(404).json({ status: "error", message: "Quote not found" });
        }

        const reqId = quoteref.reqId;

        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);

            let updateField = {};
            if (refId.includes('-PointA1')) {
                updateField = { isShippinGst: false };
            } else if (refId.includes('-PointB1')) {
                updateField = { isShippinGstB: false };
            } else if (refId.includes('-PointB2')) {
                updateField = { isShippinGstB1: false };

            } else {
                // updateField = { isShippinGst: false };
                updateField = { "pointDetails.$[].pointA.$[].billing.isBillingGst": false };
            }

            await NewQuote.updateOne({ reqId }, { $set: updateField });

            return res.status(200).json({ status: "success", message: "File deleted and record updated successfully" });
        } else {
            return res.status(200).json({ status: "error", message: "File not found" });
        }
    } catch (error) {
        console.error("Error deleting file:", error);
        return res.status(200).json({ status: "error", message: "Internal server error" });
    }

}
exports.remove_po_doc = async (req, res, next) => {
    const { refId } = req.params;

    try {

        if (!refId) {
            throw "Missing Parameter";
        }

        const filePath = path.join(__dirname, `../uploads/po/${refId}.pdf`);

        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            res.status(200).json({ status: "success", message: "PO Document deleted successfully" });

            const quoteref = await NewQuote.findOne({ _id: refId });
            const reqID = quoteref.reqId || quoteref._id;
            await NewQuote.findOneAndUpdate(
                { reqId: reqID },
                { $set: { "poDetails.isPoDoc": false } },
                { new: true, upsert: true }
            );
        } else {
            res.status(200).json({ status: "error", message: "PO Document not found" });
        }
    } catch (err) {
        next(err);
    }
};
exports.remove_caf_doc = async (req, res, next) => {
    const { refId } = req.params;

    try {

        if (!refId) {
            throw "Missing Parameter";
        }
        const filePath = path.join(__dirname, `../uploads/caf/${refId}.pdf`);

        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            res.status(200).json({ status: "success", message: "CAF Document deleted successfully" });

            const quoteref = await NewQuote.findOne({ _id: refId });
            const reqID = quoteref.reqId || quoteref._id;
            await NewQuote.findOneAndUpdate(
                { reqId: reqID },
                { $set: { "poDetails.iscafDoc": false } },
                { new: true, upsert: true }
            );
        } else {
            res.status(200).json({ status: "error", message: "CAF Document not found" });
        }
    } catch (err) {
        next(err);
    }
};
exports.get_gst_docNew = async (req, res, next) => {
    const { refId } = req.params;
    try {

        const fileBuffer = req.file.buffer;
        const fileExtension = req.file.originalname.split('.').pop().toLowerCase();

        let outputPath;
        if (fileExtension === 'pdf') {
            const pdfDoc = await PDFDocument.load(fileBuffer);
            outputPath = path.join(__dirname, `../uploads/gst/${refId}.pdf`);
            const pdfBytes = await pdfDoc.save();
            fs.writeFileSync(outputPath, pdfBytes);
        } else if (['png', 'jpeg', 'jpg'].includes(fileExtension)) {
            outputPath = path.join(__dirname, `../uploads/gst/${refId}.pdf`);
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
exports.get_po_docNew = async (req, res, next) => {
    const { refId } = req.params;

    try {

        const quoteref = await NewQuote.findOne({ _id: refId });
        const reqID = quoteref.reqId
        console.log("reqID", reqID)
        await NewQuote.findOneAndUpdate(
            { reqId: reqID },
            { $set: { "poDetails.isPoDoc": true } },
            { new: true, upsert: true }
        );
        const fileBuffer = req.file.buffer;
        const fileExtension = req.file.originalname.split('.').pop().toLowerCase();

        let outputPath;
        if (fileExtension === 'pdf') {
            const pdfDoc = await PDFDocument.load(fileBuffer);
            outputPath = path.join(__dirname, `../uploads/po/${refId}.pdf`);
            const pdfBytes = await pdfDoc.save();
            fs.writeFileSync(outputPath, pdfBytes);
        } else if (['png', 'jpeg', 'jpg'].includes(fileExtension)) {
            outputPath = path.join(__dirname, `../uploads/po/${refId}.pdf`);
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
exports.get_caf_docNew = async (req, res, next) => {
    const { refId } = req.params;

    try {

        const quoteref = await NewQuote.findOne({ _id: refId });
        const reqID = quoteref.reqId
        await NewQuote.findOneAndUpdate(
            { reqId: reqID },
            { $set: { "poDetails.iscafDoc": true } },
            { new: true, upsert: true }
        );

        // Extract the uploaded file from the request
        const fileBuffer = req.file.buffer;
        const fileExtension = req.file.originalname.split('.').pop().toLowerCase();

        // Define the output path based on the file type
        let outputPath;
        if (fileExtension === 'pdf') {
            // Convert PDF buffer to PDF document
            const pdfDoc = await PDFDocument.load(fileBuffer);

            // Save PDF document to a file
            outputPath = path.join(__dirname, `../uploads/caf/${refId}.pdf`);
            const pdfBytes = await pdfDoc.save();
            fs.writeFileSync(outputPath, pdfBytes);
        } else if (['png', 'jpeg', 'jpg'].includes(fileExtension)) {
            outputPath = path.join(__dirname, `../uploads/caf/${refId}.pdf`);
            convertImageToPDF(fileBuffer, outputPath)
            // fs.writeFileSync(outputPath, fileBuffer);
        } else {
            // Unsupported file type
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


//global gst upload remove download apis
exports.uplod_noGst_doc = async (req, res, next) => {
    const { gstDoc } = req.body;

    try {
        if (!gstDoc || !req.file) {
            throw new Error("Missing file or gstDoc");
        }

        const fileBuffer = req.file.buffer;
        const fileExtension = req.file.originalname.split('.').pop().toLowerCase();

        const safeFileName = gstDoc
            .toUpperCase()
            .replace(/[^A-Z0-9\- ]/g, '');

        const outputPath = path.join(__dirname, `../uploads/no_gst/${safeFileName}.pdf`);

        if (fileExtension === 'pdf') {
            const pdfDoc = await PDFDocument.load(fileBuffer);
            const pdfBytes = await pdfDoc.save();
            fs.writeFileSync(outputPath, pdfBytes);

        } else if (['png', 'jpeg', 'jpg'].includes(fileExtension)) {
            await convertImageToPDF(fileBuffer, outputPath);

        } else {
            throw new Error('Unsupported file type');
        }

        res.status(200).json({
            status: "success",
            fileName: `${safeFileName}.pdf`,
            message: "File saved successfully"
        });

    } catch (error) {
        console.error('Error saving file:', error);
        res.status(500).json({
            status: "error",
            message: "Failed to save file"
        });
    }
};
exports.view_noGst_doc = async (req, res, next) => {
    const fileName = req.params.gstDoc;
    try {
        if (!fileName) {
            throw "Missing Parameter";
        }
        const file = `${appRoot}/uploads/no_gst/${fileName}.pdf`;
        var data = fs.readFileSync(file);
        res.contentType("application/pdf");
        res.send(data);
    } catch (err) {
        next(err);
    }
};
exports.remove_noGst_doc = async (req, res, next) => {
    const { gstDoc } = req.params;
    try {
        const filePath = path.join(__dirname, `../uploads/no_gst/${gstDoc}.pdf`);

        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            res.status(200).json({ status: "success", message: "File deleted successfully" });
        } else {
            res.status(200).json({ status: "error", message: "File not found" });
        }
    } catch (err) {
        next(err);
    }
};
exports.get_noGst_docfile = async (req, res, next) => {
    const { ebsAccountNo, state } = req.body;

    try {
        if (!ebsAccountNo || !state) {
            throw "Missing Parameter";
        }

        const dirPath = path.join(appRoot, 'uploads/no_gst');
        const targetName = `${ebsAccountNo}-${state}`.toLowerCase();

        const files = fs.readdirSync(dirPath);

        const matchedFile = files.find(file =>
            file.toLowerCase() === `${targetName}.pdf`
        );

        res.status(200).json({ status: "success", data: matchedFile ? [matchedFile] : [] });

    } catch (err) {
        next(err);
    }
};

exports.migrate_gst_docs = async (req, res, next) => {
    try {
        const gstFolderPath = path.join(appRoot, 'uploads/gst');
        const outputFolderPath = path.join(appRoot, 'uploads/editedNogst');

        if (!fs.existsSync(outputFolderPath)) {
            fs.mkdirSync(outputFolderPath, { recursive: true });
        }

        const files = fs.readdirSync(gstFolderPath).filter(f => f.endsWith('.pdf'));

        const results = [];
        const errors = [];

        const objectIdRegex = /^([a-f0-9]{24})(-.+)?\.pdf$/i;
        const reqIdRegex = /^(\d+)(-.+)?\.pdf$/i;

        for (const file of files) {
            try {
                let identifier = null;
                let suffix = '';
                let isObjectId = false;

                const objMatch = file.match(objectIdRegex);
                const reqMatch = file.match(reqIdRegex);

                if (objMatch) {
                    identifier = objMatch[1];
                    suffix = objMatch[2] || '';
                    isObjectId = true;
                } else if (reqMatch) {
                    identifier = reqMatch[1];
                    suffix = reqMatch[2] || '';
                    isObjectId = false;
                } else {
                    errors.push({ file, reason: 'Could not parse filename' });
                    continue;
                }

                let ebsAccountNo = null;

                if (isObjectId) {
                    let oid;
                    try { oid = new ObjectId(identifier); } catch {
                        errors.push({ file, reason: 'Invalid ObjectId' });
                        continue;
                    }

                    const found =
                        await NewQuote.findById(oid).lean() ||
                        await NewP2PQuote.findById(oid).lean() ||
                        await RouterAmc.findById(oid).lean() ||
                        await Quote.findById(oid).lean();

                    if (found) ebsAccountNo = found.ebsAccountNo || found.customerName;
                } else {
                    const reqIdNum = parseInt(identifier);
                    const found =
                        await NewQuote.findOne({ reqId: reqIdNum }).lean() ||
                        await NewP2PQuote.findOne({ reqId: reqIdNum }).lean() ||
                        await RouterAmc.findOne({ reqId: reqIdNum }).lean() ||
                        await Quote.findOne({ reqId: reqIdNum }).lean();

                    if (found) ebsAccountNo = found.ebsAccountNo || found.customerName;
                }

                if (!ebsAccountNo) {
                    errors.push({ file, reason: 'No matching record found in any collection' });
                    continue;
                }

                const newFileName = `${ebsAccountNo}${suffix}.pdf`;
                const srcPath = path.join(gstFolderPath, file);
                const destPath = path.join(outputFolderPath, newFileName);

                fs.copyFileSync(srcPath, destPath);
                results.push({ original: file, renamed: newFileName, ebsAccountNo });

            } catch (fileErr) {
                errors.push({ file, reason: fileErr.message || String(fileErr) });
            }
        }

        res.status(200).json({
            status: 'success',
            processed: results.length,
            failed: errors.length,
            results,
            errors
        });

    } catch (err) {
        next(err);
    }
};

