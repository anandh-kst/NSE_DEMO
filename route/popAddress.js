const express = require('express');
const router = express.Router();
const popAddressController = require('../controller/popAddress');
const auth = require("../auth");
const multer = require('multer');
const upload = multer();

/* const initializeModels = require('../initializeModels');
router.use(initializeModels) */

router.post('/postpopAddress', auth, popAddressController.postpopAddress);
router.post('/getPricing', popAddressController.getPricing);
router.post('/postPOdetails', auth, popAddressController.postPOdetails);
router.delete('/delete_quote/:refId', auth, popAddressController.delete_quote);
router.post('/get_quote', popAddressController.get_quote);

router.post('/upload_Document/:refId', popAddressController.uploadDocuments);
router.post('/deleteDocument', popAddressController.deleteDocument);
router.get('/get_Document/:documentName', popAddressController.getDocuments);

//router.post('/billing_address', popAddressController.billing_address);
router.post('/editGst', auth, popAddressController.editGst);

router.post("/get_email_doc/:refId", upload.single('emailDoc'), popAddressController.get_email_doc);
router.get("/view_email_doc/:refId", popAddressController.view_email_doc);
router.get("/remove_email_doc/:refId", popAddressController.remove_email_doc);
router.post("/postUpdate", popAddressController.postUpdate);
router.get('/get_po_doc/:refId', popAddressController.get_po_doc);
router.get('/get_sign_doc/:refId', popAddressController.get_sign_doc);
router.post('/send_mail_to_sign', auth, popAddressController.send_mail_to_sign);
router.get('/popShare_and_sign/:reqId/:name/:mail', popAddressController.popShare_and_sign);

router.post('/change_quote_status', popAddressController.change_quote_status);
router.post('/change_quote_status1', popAddressController.change_quote_status1);
router.post("/post_new_erp_orderpop", popAddressController.post_new_erp_orderpop);
router.post("/post_new_erp_orderpop_test", popAddressController.post_new_erp_orderpop_test);

router.post('/blob_sent', popAddressController.blob_sent);
router.post('/existing_arcUpdate', popAddressController.existing_arcUpdate);
//router.get('/blob_sent1',popAddressController.blob_sent1);  



module.exports = router; 
