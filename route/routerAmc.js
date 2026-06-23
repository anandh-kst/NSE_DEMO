const express = require('express');
const router = express.Router();
const routeramc_controller = require('../controller/routerAmc');
const auth = require("../auth");
const multer = require('multer');
//const upload = multer();  

const storage = multer.memoryStorage();
const upload = multer({ storage: storage });

/* const initializeModels = require('../initializeModels');
router.use(initializeModels) */

router.get('/postBulk_routeramc', routeramc_controller.postBulk_routeramc);

//router.get('/get_po_doc/:refId', popAddressController.get_po_doc);
router.get('/get_sign_doc/:refId', routeramc_controller.get_sign_doc);
router.get('/get_propsal_doc/:refId', routeramc_controller.get_propsal_doc);
//router.post('/send_mail_to_sign', auth, popAddressController.send_mail_to_sign);
router.get('/routerAmc_Share_and_sign/:reqId/:name/:mail', routeramc_controller.routerAmc_Share_and_sign);
router.post("/post_new_erp_routerAmc", routeramc_controller.post_new_erp_routerAmc);
router.post("/post_new_erp_routerAmc_test", routeramc_controller.post_new_erp_routerAmc_test);
router.post("/change_quote_status", routeramc_controller.change_quote_status);

////router Amc
router.post("/get_mnglink_data", routeramc_controller.get_mnglink_data);
router.post("/create_routerAmc",/*  auth, */routeramc_controller.create_routerAmc);
router.delete("/deleteQuote/:refId", routeramc_controller.deleteQuote);
router.post("/get_quote", routeramc_controller.get_quote);

router.post("/upload_documents", upload.single("file"), routeramc_controller.upload_documents);
router.get("/view_documents/:refId/:type", routeramc_controller.view_documents);
router.post("/delete_documents/:refId/:type", routeramc_controller.delete_documents);
router.post("/postPOdetails",/* auth, */ routeramc_controller.postPOdetails);
router.post("/place_order",/* auth, */ routeramc_controller.place_order);
router.post("/bulk_order_place",/* auth, */ routeramc_controller.bulk_order_place);
router.post("/send_mail_to_sign",/*  auth, */ routeramc_controller.send_mail_to_sign);
router.post("/editGst",/*  auth, */routeramc_controller.editGst);



module.exports = router; 
