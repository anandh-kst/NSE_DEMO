const express = require('express');
const router = express.Router();
const newP2pLinksController = require('../controller/newP2PQuotes');
const auth = require("../auth");
const multer = require('multer');
const upload = multer();  

/* const initializeModels = require('../initializeModels');
router.use(initializeModels)   */

// Route to handle the creation or update of P2P Links
router.post('/post_modifyBandwidth_details',auth, newP2pLinksController.post_modifyBandwidth_details);  
router.delete('/deleteModifyQuote/:refId',auth, newP2pLinksController.deleteQuote);
//router.post('/post_modifyBandwidth_details1', newP2pLinksController.createOrUpdate_Quote1);
router.post('/get_quote',newP2pLinksController.get_quote);
//router.post('/postupdate_BillingAddress', newP2pLinksController.postupdate_BillingAddress);

router.post('/post_PricingPODetails',auth, newP2pLinksController.post_PricingPODetails);
router.post('/upload_Document/:refId', newP2pLinksController.uploadDocuments);

router.post('/deleteDocument',auth, newP2pLinksController.deleteDocument);
router.get('/get_Document/:documentName', newP2pLinksController.getDocuments);

router.post('/p2pLinks_inventory_quiryfind1', newP2pLinksController.p2pLinks_inventory_quiryfind1); 
router.post('/p2pLinks_inventory_quiryfind2', newP2pLinksController.p2pLinks_inventory_quiryfind2); 
router.post('/p2pLinks_currentDetails_quiryfind1', newP2pLinksController.p2pLinks_currentDetails_quiryfind1);
router.post('/p2pLinks_inventory_quiryfind', newP2pLinksController.p2pLinks_inventory_quiryfind); 
router.post('/p2pLinks_currentDetails_quiryfind', newP2pLinksController.p2pLinks_currentDetails_quiryfind); 

router.post('/p2pLinks_inventory', newP2pLinksController.p2pLinks_inventory); 
router.post('/p2pLinks_inventoryRoute', newP2pLinksController.p2pLinks_inventoryRoute); 
router.post('/p2pLinks_inventoryRoute1', newP2pLinksController.p2pLinks_inventoryRoute1); 
router.post('/p2pLinks_currentDetails', newP2pLinksController.p2pLinks_currentDetails);
router.post('/p2pLinks_currentDetailsData', newP2pLinksController.p2pLinks_currentDetailsData);

//router.post('/p2pLinks_inventorypair2', newP2pLinksController.p2pLinks_inventorypair2); 

router.post('/get_billingAddress', newP2pLinksController.get_billingAddress);
router.post('/get_BillingAddress_list', newP2pLinksController.get_BillAddress_list);
//router.post('/post_BillingAddress', newP2pLinksController.post_BillingAddress);

router.get('/get_sign_doc/:refId', newP2pLinksController.get_sign_doc);
router.get('/get_po_doc/:refId', newP2pLinksController.get_po_doc);


/*  modifyaddress */
/* router.post('/p2pLinks_Address', newP2pLinksController.p2pLinks_Address);
router.post('/p2pLinks_AddressPair2', newP2pLinksController.p2pLinks_AddressPair2);
router.post('/modify_address', newP2pLinksController.modify_address);
router.post('/postAddressPricingDetails', newP2pLinksController.postAddressPricingDetails); */



router.post('/post_modifyAddress_details',auth, newP2pLinksController.post_modifyAddress_details);
router.post('/postModifyAddress',auth, newP2pLinksController.postModifyAddress);
router.post('/addressPricing',auth, newP2pLinksController.addressPricing);

router.get('/modifyShare_and_sign/:reqId/:name/:mail', newP2pLinksController.modifyShare_and_sign);
router.post('/change_quote_status', newP2pLinksController.change_quote_status);
router.post('/change_quote_status1', newP2pLinksController.change_quote_status1);
router.post('/send_mail_to_sign',auth, newP2pLinksController.send_mail_to_sign);

router.post("/get_gst_doc/:refId", upload.single('gstUpload'),newP2pLinksController.get_gst_doc);
router.get("/view_gst_doc/:refId",newP2pLinksController.view_gst_doc);
router.get("/remove_gst_doc/:refId",newP2pLinksController.remove_gst_doc);

router.post('/p2pLinks_425orgAddress', newP2pLinksController.p2pLinks_425orgAddress);

router.post('/addressPricingBoth',auth, newP2pLinksController.addressPricingBoth);  
router.post("/post_new_erp_order", newP2pLinksController.post_new_erp_orders);

router.post("/blob", newP2pLinksController.blob);

//router.post("/updateBillTo1Shipto1", newP2pLinksController.updateBillTo1Shipto1);
router.post("/post_new_erp_orders_testing", newP2pLinksController.post_new_erp_orders_testing);
router.post("/post_new_erp_ordersAddress", newP2pLinksController.post_new_erp_ordersAddress);
router.post("/post_new_erp_ordersAddress_test", newP2pLinksController.post_new_erp_ordersAddress_test);
router.post("/post_new_erp_ordersAddressBoth", newP2pLinksController.post_new_erp_ordersAddressBoth);
router.post("/post_new_erp_ordersAddressBoth_test", newP2pLinksController.post_new_erp_ordersAddressBoth_test);

//router.post('/check_links', newP2pLinksController.check_links);

router.post("/error_log", newP2pLinksController.error_log);

router.post("/orm_view_validation", newP2pLinksController.orm_view_validation);
router.post("/orm_view_validationTest", newP2pLinksController.orm_view_validationTest);
//router.post("/orm_view_validation1", newP2pLinksController.orm_view_validation1);

router.get("/p2pLinks_currentDetails_forbulk", newP2pLinksController.p2pLinks_currentDetails_forbulk);
module.exports = router; 
