const initializeModels = (req, res, next) => {
    db = req.db
    networkDB = req.networkDB
    NseErrLog = req.NseErrLog
    NewP2PQuote = req.NewP2PQuote
    NewQuote = req.NewQuote
    Quote = req.Quote
    Terms = req.Terms
    LinkId = req.LinkId
    Modemcharges = req.Modemcharges
    RouterAmc = req.RouterAmc_quote
    next();
};

module.exports = initializeModels;