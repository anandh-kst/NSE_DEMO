const express = require("express");
const router = express.Router();
const opportunityController = require("../controller/opportunity");
// const auth = require("../auth");

router.post("/createOpportunity", opportunityController.createOpportunity);
router.post("/updateOpportunityPrice", opportunityController.updateOpportunityPrice);
router.post("/OscInProgress", opportunityController.OscInProgress);
router.post("/oscStatusUpdate", opportunityController.oscStatusUpdate);
router.post("/opportunityOscProposal", opportunityController.opportunityOscProposal);
router.post("/opportunityOscPoInHand", opportunityController.opportunityOscPoInHand);
router.get("/getCancellationTypes", opportunityController.getCancellationTypes);
router.post("/opportunityCancel", opportunityController.opportunityCancel);

module.exports = router;
