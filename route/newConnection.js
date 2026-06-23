const express = require("express");
const routes = express.Router();
const newConnection = require("../controller/newConnection");
const multer = require('multer');
const upload = multer();

/* const initializeModels = require('../initializeModels');
routes.use(initializeModels)  */

routes.post("/post_new_connection", newConnection.post_new_connection);
routes.post("/delete_new_connection", newConnection.delete_new_connection);
routes.post("/get_bandwidth_details", newConnection.get_bandwidth_details);
routes.post("/get_technical_details", newConnection.get_technical_details);
routes.post("/post_bandwidth_details", newConnection.post_bandwidth_details);
routes.post("/post_technical_details", newConnection.post_technical_details);
routes.post("/post_billing_address", newConnection.post_billing_address);
routes.post("/post_document", upload.array('pdfs', 2),newConnection.post_document);
routes.get("/erp", newConnection.erp);
routes.post("/order_submitted_details", newConnection.order_submitted_details);


module.exports = routes;
