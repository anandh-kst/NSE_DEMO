const express = require("express");
const routes = express.Router();
const common = require("../controller/common");
const auth = require("../auth");

/* const initializeModels = require('../initializeModels');
routes.use(initializeModels)  */

routes.post("/inventory_count",auth, common.inventory_count);
routes.post("/list_inventory", auth,common.list_inventory);
routes.post("/address_linkedId", auth,common.address_linkedId);
routes.post("/broker_list",auth, common.broker_list);
routes.post("/get_quote",auth, common.get_quote);
routes.get("/view_document/:reqId", common.view_document);
routes.get("/test", common.test);
routes.post("/get_tap_id", common.get_tap_id);
routes.post("/get_quote_list",auth, common.get_quote_list);
routes.post("/consolidate_quote_list",common.consolidate_quote_list);
routes.post("/get_links_excel", common.get_links_excel);
routes.post("/dailyuserReport", common.dailyuserReport);


module.exports = routes;
