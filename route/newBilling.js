const express = require("express");
const routes = express.Router();
const nseBilling = require("../controller/newBilling");
const auth = require("../auth");

/* const initializeModels = require('../initializeModels');
routes.use(initializeModels)  */

routes.post("/get_address_info", nseBilling.get_address_info);
routes.post("/get_address_list", nseBilling.get_address_list);
routes.post("/post_billing_address",auth, nseBilling.postBillAdderss);
routes.post("/get_price_list",nseBilling.getPriceList)
routes.post("/post_po_details",auth, nseBilling.postPoDetails);
routes.post("/post_new_erp_order", nseBilling.post_new_erp_order);
routes.post("/post_new_erp_order_test", nseBilling.post_new_erp_order_test);
routes.get("/getRoutertype", nseBilling.getRoutertype);
routes.get("/getRouter_amctype", nseBilling.getRouter_amctype);



module.exports = routes;