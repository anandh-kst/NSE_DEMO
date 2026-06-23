const express = require('express');
const router = express.Router();
const addRouterController = require('../controller/addRouter');
const auth = require("../auth");
const multer = require('multer');
const upload = multer();  

/* const initializeModels = require('../initializeModels');
router.use(initializeModels) */  

router.post('/postModemcharges', addRouterController.postModemcharges);
router.post('/newRouter_details', auth,addRouterController.newRouter_details);
router.get('/get_po_doc/:refId', addRouterController.get_po_doc);
router.get('/get_sign_doc/:refId', addRouterController.get_sign_doc);
router.post('/shipping_address',auth, addRouterController.shipping_address);
router.post('/postPOdetails',auth, addRouterController.postPOdetails);
router.post('/post_new_erp_orderRouter', addRouterController.post_new_erp_orderRouter);
router.post('/post_new_erp_orderRouter_test', addRouterController.post_new_erp_orderRouter_test);

router.post('/mergeDemerge_details',auth, addRouterController.mergeDemerge_details);
router.post('/onetime_service_connection',auth, addRouterController.onetime_service_connection);



module.exports = router; 
