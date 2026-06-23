const express = require("express");
const routes = express.Router();
const common = require("../controller/nseNewCommon");
const auth = require("../auth");

/* const initializeModels = require('../initializeModels');
routes.use(initializeModels)  */

routes.post("/get_quote",auth, common.get_quote);
routes.post("/get_quote_list",auth, common.get_quote_list);
routes.post("/get_quote_list_all_orders",auth, common.get_quote_list_all_orders);
routes.post("/change_quote_status", common.change_quote_status);
routes.post("/change_quote_status1", common.change_quote_status1);
routes.get("/share_and_sign/:refId/:name/:mail", common.share_and_sign);
routes.get("/update_order_details", common.update_order_details);


module.exports = routes;