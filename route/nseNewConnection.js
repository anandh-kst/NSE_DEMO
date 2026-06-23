const express = require("express");
const routes = express.Router();
const newConnection = require("../controller/nseNewConnection");
const multer = require('multer');
const upload = multer();

/* const initializeModels = require('../initializeModels');
routes.use(initializeModels)  */

routes.post("/post_new_connection", newConnection.post_new_connection);
routes.post("/delete_new_connection", newConnection.delete_new_connection);
routes.post("/get_all_dc_details", newConnection.get_all_dc_details);
routes.post("/get_all_dc_states", newConnection.get_all_dc_states);
routes.post("/get_all_dc_cities", newConnection.get_all_dc_cities);
routes.post(
  "/get_dc_details_by_location",
  newConnection.get_dc_details_by_location
);
routes.post("/get_distance", newConnection.get_distance);



module.exports = routes;
