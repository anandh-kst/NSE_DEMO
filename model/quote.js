const mongoose = require("mongoose");

const quoteSchema = new mongoose.Schema({
  reqId: { type: Number },
  customerName: { type: String },
  ebsAccountNo: { type: String },
  linkId: { type: String },
  newConnectionA:{type:Object},
  newConnectionB:{type:Object},
  contactPersonDetails:{type:String},
  bandwidthDetails:{type:Object},
  technicalDetails:{type:Object},
  billingAddressA:{type:Object},
  billingAddressB:{type:Object},
  poDetails:{type:Object},
  pageTracker: { type: String },
  pointALinkId: { type: String ,default: ""},
  pointBLinkId: { type: String,default: "" },
  orderRefNo: { type: String ,default: ""},
  bookingNo: { type: String ,default: ""},
  isActive: { type: Boolean, default: true },
  isPo: { type: Boolean, default: false },
  isCaf: { type: Boolean, default: false },
  status: { type: String, default: "DRAFT" },
  /* order_sharedDate: { type: Date,  },
  order_signedDate: { type: Date,  },
  order_completedDate: { type: Date,  }, */
  createdDate: { type: Date, default: Date.now },
  createdBy: { type: String }
});

//module.exports = mongoose.model("quote", quoteSchema);
module.exports = quoteSchema

