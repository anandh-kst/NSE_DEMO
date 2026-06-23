const express = require("express");
const routes = express.Router();
const nseDocuSign = require("../controller/nseDocuSign");
const auth = require("../auth");
const multer = require('multer');
const upload = multer();

/* const initializeModels = require('../initializeModels');
routes.use(initializeModels)  */

routes.post("/send_mail_to_sign", auth, nseDocuSign.send_mail_to_sign);
routes.get("/get_so_document/:refId", nseDocuSign.get_so_document)
routes.get("/get_po_document/:refId", nseDocuSign.get_po_document)
routes.get("/view_po_document/:reqId", nseDocuSign.view_po_document)
routes.post("/get_gst_doc/:reqId", upload.single('gstUpload'),nseDocuSign.get_gst_doc);
routes.get("/view_gst_doc/:reqId",nseDocuSign.view_gst_doc);
routes.post("/submitTerms", nseDocuSign.submitTerms)

routes.get("/view_so_document/:refId", nseDocuSign.view_so_document)
routes.post("/download_pdf", nseDocuSign.download_pdf)




module.exports = routes;