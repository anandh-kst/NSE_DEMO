const logger = require("./config/winston");
//const errorModel = require("./model/nseErrLog1");


exports.errorHandler = async (error, req, res, next) => {
  console.log(error);
  logger.error(`${req.path} -- ${req.method}`, { statusCode: error.statusCode || 200, status: "Error", message: error });
  res.status(error.statusCode || 200).send({ status: "Error", message: `${error}` });
};

/*  exports.errorHandler = async (error, req, res, next) => {
  try {
    console.error("Error caught:", error);

    // Extract a valid reqId, defaulting to "0" if not found
    const reqID = req.body?.reqId?.match(/\d+/g)?.join("") ||  req.query?.reqId || req.body?.refId
    //const reqID = req.body?.reqId || req.query?.reqId || "0"; 

    // Ensure response data is correctly extracted
    

    // Save error log in MongoDB
    await errorModel.create({
      reqId: reqID ,
      message: error.message || "Unknown Error",
      stack: error.stack || "No stack trace",
      responseData: error.response?.data , // Store response data safely
      status: error.response?.status || "No status",
      //config: error.config ? JSON.stringify(error.config) : "No config data",
      errorDetails: JSON.stringify(error),
      date: new Date(),
      path: req.path || "Unknown path",
    });

    console.log(error);
    logger.error(`${req.path} -- ${req.method}`, { statusCode: error.statusCode || 200, status: "Error", message: error });
    res.status(error.statusCode || 200).send({ status: "Error", message: `${error}` });

  } catch (err) {
    console.error("Failed to save error log:", err);
  }
};  */