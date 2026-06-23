const mongoose = require("mongoose");

const quoteSchema = new mongoose.Schema({
  reqId: { type: Number },
  linkId: { type: String },
  createdDate: { type: Date, default: Date.now }
});

//module.exports = mongoose.model("linkids", quoteSchema);
module.exports = quoteSchema
