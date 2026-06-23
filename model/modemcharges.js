const mongoose = require("mongoose");

const modemSchem = new mongoose.Schema({
    modemCharges: { type: Number, default: 4000 },
    routerc_c200: { type: Number, default: 150069 },
    routerc_c300: { type: Number, default: 461580 },
    installation_charges: { type: Number, default: 4000 },
    mergeChanges: { type: Number, default: 4000 },
    demergeChanges: { type: Number, default: 4000 },
  });
  
  //const modemcharges = mongoose.model("modemcharges", modemSchem);

  module.exports = modemSchem;
  