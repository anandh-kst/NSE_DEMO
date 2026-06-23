const { connectDatabase, closeConnection } = require("./mongoose");
const NseErrLog = require("../model/nseErrLog");
const NewP2PQuote = require("../model/newP2PQuote");
const NewQuote = require("../model/newQuote");
const Quote = require("../model/quote");
const TermsAndCondition = require("../model/termsAndCondition");
const LinkId = require("../model/linkId");
const Modemcharges = require("../model/modemcharges");
const RouterAmc = require("../model/routerAmc");

const withDatabase = async (req, res, next) => {
    try {
        const { db, networkDB } = await connectDatabase();
        req.db = db;
        req.networkDB = networkDB;

        req.NseErrLog = db.model("nseErrLog", NseErrLog);
        req.NewP2PQuote = db.model("newp2pquote", NewP2PQuote);
        req.NewQuote = db.model("newquote", NewQuote);
        req.Quote = db.model("quote", Quote);
        req.Terms = db.model("termsandcondition", TermsAndCondition);
        req.LinkId = db.model("linkids", LinkId);
        req.Modemcharges = db.model("modemcharges", Modemcharges);
        req.RouterAmc_quote = db.model("routeramc_quote", RouterAmc);

        next();
    } catch (error) {
        console.log(error);
        next(error);
    }
};

const closeDbAfterResponse = (req, res, next) => {
    console.log("test close", closeDbAfterResponse);
    res.on("finish", async () => {
        await closeConnection(req.db, req.networkDB);
    });
    next();
};

module.exports = { withDatabase, closeDbAfterResponse };