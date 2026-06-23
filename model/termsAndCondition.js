const mongoose = require("mongoose");

const termsSchema = new mongoose.Schema({
    provider: { type: String },
    terms: { type: Array }
});

//module.exports = mongoose.model("termsandcondition", termsSchema)
module.exports = termsSchema