const express = require("express");
const app = express();
const path = require("path");
const cookieParser = require("cookie-parser");
const { errorHandler } = require("./errorHandler");
require("./services/envConfig");
const logger = require("./config/winston");
const cors = require("cors");
const swaggerUi = require("swagger-ui-express");
const YAML = require("yamljs");
const swaggerJsDoc = YAML.load("./api.yaml");
const https = require("https");
var fs = require("fs");
//require("./db_config");
const auth = require("./auth");
const publicDirectoryPath = path.join(__dirname, "/public");
const viewsPath = path.join(__dirname, "/templates/views");
const partialsPath = path.join(__dirname, "/templates/partials");
const orderData = require('./controller/common')
const { ROUTERAMC_ORDER_NUMBER, NEW_IRDATE, MODIFY_IRDATE, NEW_ORDER_NUMBER, NEW_ORDER_NUMBER20, NEW_ORDER_NUMBER21, awaiting_mail, order_signed, MODIFY_ORDER_NUMBER } = require("./controller/nseNewCommon");
const schedule = require('node-schedule');
global.appRoot = path.resolve(__dirname);
process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0'
app.set("view engine", "hbs");
app.set("views", viewsPath);
app.use(express.static(publicDirectoryPath));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(cors());

const { withDatabase, closeDbAfterResponse } = require('./services/withDatabase');
app.use(withDatabase);
// app.use(closeDbAfterResponse);

const initializeModels = require('./services/initializeModels');
app.use(initializeModels)
/* const uploadsDir = "uploads/";

// Ensure that the uploads directory exists
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
} */

const UPLOADS_DIR = path.join(__dirname, "uploads");
const REQUIRED_SUBFOLDERS = ["caf", "gst", "mailDoc", "po", "pop", "signedOrders"];
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  console.log("Created uploads directory:", UPLOADS_DIR);
}
REQUIRED_SUBFOLDERS.forEach((folder) => {
  const folderPath = path.join(UPLOADS_DIR, folder);
  if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath);
    console.log("Created subfolder:", folderPath);
  }
});

app.use("/uploads", express.static(UPLOADS_DIR));

//app.use("/uploads", express.static("uploads"));

app.use("/onesify/nse/docs", swaggerUi.serve, swaggerUi.setup(swaggerJsDoc));

const newConnection_r = require("./route/newConnection");
app.use("/onesify/nse/new_connection", auth, newConnection_r);

const common_r = require("./route/common");
app.use("/onesify/nse/common", common_r);

const docu_sign = require("./route/docuSign");
app.use("/onesify/nse/docu_sign", docu_sign);

// p2p NSE NEW CONNECTION 
const nseNewConnection = require("./route/nseNewConnection");
app.use("/onesify/nse/new_p2p_connection", auth, nseNewConnection)

const nseCommon = require("./route/nseNewCommon");
app.use("/onesify/nse/new_common", nseCommon)

const nseBandwidth = require("./route/newBandwidth");
app.use("/onesify/nse/new_bandwidth", auth, nseBandwidth)

const nseBilling = require("./route/newBilling");
app.use("/onesify/nse/new_billing", nseBilling)

const nseDocuSign = require("./route/nseDocuSign");
app.use("/onesify/nse/new_docu_sign", nseDocuSign)

//p2p NSE MODIFY
const newP2PLinksRoutes = require("./route/newP2PQuotes");
app.use("/onesify/nse/new_p2pLinks", newP2PLinksRoutes);

const p2pQuotRoutes = require("./route/p2pQuotes");
app.use("/onesify/nse/p2pQuotes", p2pQuotRoutes);

const addRouterRoutes = require("./route/addRouter");
app.use("/onesify/nse/router", addRouterRoutes);

const routerAmc_routes = require("./route/routerAmc");
app.use("/onesify/nse/router_amc", routerAmc_routes);

const popAddressRoutes = require("./route/popAddress");
app.use("/onesify/nse/pop", popAddressRoutes);

const opportunityRoutes = require("./route/opportunity");
app.use("/onesify/nse/opportunity", opportunityRoutes);


const ErrorLog = function (req, res) {
  const file = `${appRoot}/logs/onesify_nse_api_errors.log`;
  fs.readFile(file, (err, data) => {
    if (err) {
      res.status(404).send("Error Fetch Log File");
    }
    res.status(200).send(data);
  });
};

const ActivityLog = function (req, res) {
  const file = `${appRoot}/logs/onesify_nse_api_activity.log`;
  fs.readFile(file, (err, data) => {
    if (err) {
      res.status(404).send("Error Fetch Log File");
    }
    res.status(200).send(data);
  });
};

app.get("/onesify/nse/index", async (req, res) => {
  res.status(200).send({ status: "Success", message: "One Sify NSE API" });
});

app.get("/onesify/nse/daily_report/crons", async (req, res) => {
  try {
    let dr = await orderData.dailyuserReport()
    console.log('daily report');
    res.send({ status: "Success", dr })
  } catch (error) {
    res.send({ status: "error", error })
  }
});


app.get("/onesify/nse/logs/:logname", async (req, res) => {
  if (req.params.logname === "error") {
    ErrorLog(req, res);
  } else if (req.params.logname === "activity") {
    ActivityLog(req, res);
  } else {
    res.status(404).send("No Log File Found");
  }
});

const options = {
  key: fs.readFileSync(`./cert/domain.com.key`),
  cert: fs.readFileSync(`./cert/server.crt`),
};

var server = https.createServer(options, app);

app.use(errorHandler);

const job = schedule.scheduleJob('0 */3 * * *', function () {
  //const job = schedule.scheduleJob('22 15 * * *', function(){
  let result = orderData.ORDER_NUMBER();
  console.log('crons running');
});

const job4 = schedule.scheduleJob('0 06,18 * * *', async function () {
  console.log('Order Signature Crons');
  try {
    let result = await order_signed();
    console.log('Order Signature Cron job completed with result:', result);
  } catch (error) {
    console.error('Order Signature Crons job:', error);
  }

  console.log('crons running');
});

if (process.env.NODE_ENV === "prod") {
  const job3 = schedule.scheduleJob('0 3 * * *', async function () {
    console.log('Awaiting Signature Crons');
    try {
      let result = await awaiting_mail();
      console.log('Awaiting Signature Cron job completed with result:', result);
    } catch (error) {
      console.error('Awaiting Signature Crons job:', error);
    }
  });
}

//NEW_ORDER_NUMBER()
const job2 = schedule.scheduleJob('0 */3 * * *', async function () {
  console.log('Cron job running');
  try {
    let result = await NEW_ORDER_NUMBER();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});
app.get("/onesify/nse/comp", async (req, res) => {
  console.log('Cron job running');
  try {
    let result = await NEW_ORDER_NUMBER20();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});
app.get("/onesify/nse/compAll", async (req, res) => {
  console.log('Cron job running');
  try {
    let result = await NEW_ORDER_NUMBER21();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});

//MODIFY_ORDER_NUMBER()   & IR date
const job5 = schedule.scheduleJob('10 */3 * * *', async function () {
  console.log('Cron job running');
  try {
    let result = await MODIFY_ORDER_NUMBER();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});
const job6 = schedule.scheduleJob('30 0 * * *', async function () {
  console.log('Cron job running at 12:30 AM');
  try {
    let result = await MODIFY_IRDATE();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});
const job7 = schedule.scheduleJob('10 1 * * *', async function () {
  console.log('Cron job running at 1:10 AM');
  try {
    let result = await NEW_IRDATE();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});

//ROUTERAMC_ORDER_NUMBER()   & IR date
const job8 = schedule.scheduleJob('20 */3 * * *', async function () {
  console.log('Cron job running');
  try {
    let result = await ROUTERAMC_ORDER_NUMBER();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});

app.get("/onesify/nse/bookingNoMod", async (req, res) => {
  console.log('Cron job running');
  try {
    let result = await MODIFY_ORDER_NUMBER();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});
app.get("/onesify/nse/bookNo_routerAMC", async (req, res) => {
  console.log('Cron job running');
  try {
    let result = await ROUTERAMC_ORDER_NUMBER();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});
app.get("/onesify/nse/irDateMod", async (req, res) => {
  console.log('Cron job running');
  try {
    let result = await MODIFY_IRDATE();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});
app.get("/onesify/nse/irDateNew", async (req, res) => {
  console.log('Cron job running');
  try {
    let result = await NEW_IRDATE();
    console.log('Cron job completed with result:', result);
  } catch (error) {
    console.error('Error running cron job:', error);
  }
});


const job1 = schedule.scheduleJob('15 06 * * *', async () => {
  let dr = await orderData.dailyuserReport()
  console.log('daily report');
  return;
});

app.get("/onesify/nse/executeCron", async (req, res) => {
  try {
    const data = await orderData.dailyuserReport();
    console.log(data);
    res.send({ status: "Success" });
  }
  catch (error) {
    res.send(error)
  }
});

app.get("/onesify/nse/bookingNo", async (req, res) => {
  try {
    const data = await NEW_ORDER_NUMBER();
    console.log(data); res.send({ status: "Success", data });
  }
  catch (error) {
    res.send(error)
  }
});
app.get("/onesify/nse/bookNo_mgrt", async (req, res) => {
  try {
    const data = await orderData.ORDER_NUMBER1();
    console.log(data); res.send({ status: "Success", data });
  }
  catch (error) {
    res.send(error)
  }
});

currentDate = new Date();
server.listen(process.env.PORT || 4025, () => {
  logger.info(`One Sify NSE API is running on port ${process.env.PORT} at ${currentDate}`);
  console.log(`One Sify NSE API is running on port ${process.env.PORT} at ${currentDate}`);
});
