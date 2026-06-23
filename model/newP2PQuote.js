const mongoose = require("mongoose");
const { Schema } = mongoose; // Import Schema from mongoose

const newP2PLinksSchema = new mongoose.Schema({
  reqId: { type: Number, unique: true },
  companyId: { type: String },
  companyName: { type: String },
  ebsAccountNo: { type: String },
  noOfLink:{ type: String ,default: "single"},
  quantity:{ type: Number ,default: 1},
  pairDetails: [{ type: Object }],
  orderType: { type: String }, //extra
  isOrderSuccess:{ type: Boolean},
  AddressDetails: {
    pair1: { type: Object },
    pair2: { type: Object },
  },
  pricingDetails: { type: Object },
  billingAddress: { type: Object },

  poDeatils: {
    p2pLinks: {
      poReferenceNo: { type: String },
      poDate: { type: String },
      ISOpoDate: { type: String },
      isDefault: { type: Boolean },
      poDocument: { type: String }, 
      poDocumentSize: { type: String }, 
      cafDocument: { type: String },
      cafDocumentSize: { type: String },
    },
    managedNoc: {
      poReferenceNo: { type: String },
      poDate: { type: String },
      ISOpoDate: { type: String },
      isDefault: { type: Boolean },
      poDocument: { type: String }, 
      poDocumentSize: { type: String }, 
      cafDocument: { type: String },
      cafDocumentSize: { type: String },
    },
  },
  mailDetails:{type:Array},
  documents: { type: Object },
  totalOtc: { type: Number },
  totalArc: { type: Number },
  totalPrice: { type: Number },
  total_stl_Price: { type: Number },
  total_sdsl_Price: { type: Number },

  pageTracker: { type: String },
  quoteType: { type: String },
  isActive: { type: Boolean, default: true },
  status: { type: String, default: "DRAFT" },
  createdBy: { type: String },
  createdDate: { type: Date, default: Date.now },
  order_sharedDate: { type: Date,  },
  order_signedDate: { type: Date,  },
  order_provisingDate: { type: Date,  },
  order_implementedDate: { type: Date,  },
  request_date: { type: Date,  },
  billingPattern:{ type: String },
  router_reqId:{ type: Number},
  approvalMail:{ type: String },
  sentMail:{ type: Boolean },
  bookingNo: { type: String ,default: ""},
  irDate: { type: Date, },
  pointAlinkId:{ type: String ,default: ""},
  pointBlinkId:{ type: String ,default: ""},
  linkIdRouter_1:{ type: String ,default: ""},
  linkIdRouter_2:{ type: String ,default: ""},
  routerBookingNo_1:{ type: String ,default: ""},
  routerBookingNo_2:{ type: String ,default: ""},
  name:{ type: String},
  email:{ type: String},
});

//const newP2PQuote = mongoose.model("newp2pquote", newP2PLinksSchema);

module.exports = newP2PLinksSchema;
