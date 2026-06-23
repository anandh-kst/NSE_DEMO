const express = require("express");
const routes = express.Router();
const docuSign = require("../controller/docuSign");
const multer = require('multer');
const upload = multer();

/* const initializeModels = require('../initializeModels');
routes.use(initializeModels)  */

routes.post("/get_po_doc/:reqId", upload.single('poUpload'), docuSign.get_po_doc);
routes.post("/get_caf_doc/:reqId", upload.single('cafUpload'), docuSign.get_caf_doc);
routes.get("/view_po_doc/:reqId", docuSign.view_po_doc);
routes.get("/view_caf_doc/:reqId", docuSign.view_caf_doc);
routes.post("/get_gst_doc/:reqId", upload.single('gstUpload'), docuSign.get_gst_doc);
routes.get("/view_gst_doc/:reqId", docuSign.view_gst_doc);

routes.get("/remove_caf_doc/:refId", docuSign.remove_caf_doc);
routes.get("/remove_po_doc/:refId", docuSign.remove_po_doc);
routes.get("/remove_gst_doc/:refId", docuSign.remove_gst_doc);

routes.post("/get_po_docNew/:refId", upload.single('poUpload'), docuSign.get_po_docNew);
routes.post("/get_caf_docNew/:refId", upload.single('cafUpload'), docuSign.get_caf_docNew);
routes.post("/get_gst_docNew/:refId", upload.single('gstUpload'), docuSign.get_gst_docNew);

// new nogst apis
routes.post("/uplod_noGst_doc", upload.single('gst'), docuSign.uplod_noGst_doc);
routes.get("/view_noGst_doc/:gstDoc", docuSign.view_noGst_doc);
routes.get("/remove_noGst_doc/:gstDoc", docuSign.remove_noGst_doc);
routes.post("/get_noGst_docfile", docuSign.get_noGst_docfile);
routes.get("/migrate_gst_docs", docuSign.migrate_gst_docs);
routes.get("/migrate_gst_docs", docuSign.migrate_gst_docs);


module.exports = routes;
