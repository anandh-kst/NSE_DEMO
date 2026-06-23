const express = require("express");
const routes = express.Router();
const nseBandwidth = require("../controller/newBandwidth");
const auth = require("../auth");

/* const initializeModels = require('../initializeModels');
routes.use(initializeModels)  */

routes.post("/get_bandwidth_list", nseBandwidth.get_bandwidth);
routes.get("/get_connectionType", nseBandwidth.get_connectionType);
routes.post("/get_link_speed_list", nseBandwidth.get_linkSpeed);
routes.post("/post_bandwidth_details", nseBandwidth.post_bandwidth);
routes.post("/get_vas_pricing", nseBandwidth.getVasPrice);
routes.post("/get_total_price", nseBandwidth.getTotalPrice);
routes.post("/get_total_priceeee", nseBandwidth.priceCalculate);
routes.post("/post_router_count", nseBandwidth.postRouter);





module.exports = routes;