const mongoose = require("mongoose");

const nseErrlogSchema = new mongoose.Schema({
  reqId: { type: Number },
  urlPath: { type: String },
  message: { type: String }, 
  date: { type: Date, default: Date.now }, 
  isoDate: { type: String }, 
  //formattedTime: {type: String,},
  responseData: { type: mongoose.Schema.Types.Mixed },
  request: { type: mongoose.Schema.Types.Mixed },
  quoteType: { type: String },  
  stack: { type: String }, 
  status: { type: String ,default: "pending" },
  config: { type: mongoose.Schema.Types.Mixed },
  errorDetails: { type: mongoose.Schema.Types.Mixed }, 
});

//module.exports = mongoose.model("nseErrLog", nseErrlogSchema);
module.exports = nseErrlogSchema
