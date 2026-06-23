const express = require('express');
const router = express.Router();
const p2pQuotesController = require('../controller/p2pQuotes');
const newP2pLinksController = require('../controller/newP2PQuotes');

const auth = require("../auth");
const multer = require('multer');
const upload = multer();

/* const initializeModels = require('../initializeModels');
router.use(initializeModels)  */

router.post('/getError_logs', p2pQuotesController.getError_logs);
router.post("/post_new_erp_ordersAddress_test", p2pQuotesController.post_new_erp_ordersAddress_test);

//router.post('/uploadPO', p2pQuotesController.uploadPO);  
router.get('/xlDatato_quote', p2pQuotesController.xlDatato_quote);
router.get('/insertErpAddress', auth, p2pQuotesController.insertErpAddress);
router.get('/postBulk_popAddress', auth, p2pQuotesController.postBulk_popAddress);
router.post('/readOnly', p2pQuotesController.readOnly);
router.post('/share_orders', auth, p2pQuotesController.share_orders);
router.post('/share_orders_reqids', auth, p2pQuotesController.share_orders_reqids);
//router.post('/share_orders_reqids1', auth,p2pQuotesController.share_orders_reqids1); 
router.get('/ormfaild_check', /* auth, */  p2pQuotesController.ormfaild_check);
router.get('/ormfaild_check_all', /* auth, */  p2pQuotesController.ormfaild_check_all);
router.post('/orm_view_validation_check', /* auth, */  newP2pLinksController.orm_view_validation_check);
router.post('/postBulk_update', auth, p2pQuotesController.postBulk_update);
router.get('/postBulk_linkId_validation', /* auth, */  p2pQuotesController.postBulk_linkId_validation);
router.post('/deActivate', auth, p2pQuotesController.deActivate);


module.exports = router; 
