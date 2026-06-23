const path = require("path");
const fs = require("fs");
const dotenv = require("dotenv");

const NODE_ENV = "dev"; //"prod" or "dev"

const envPath = path.resolve(
    __dirname,
    "..",
    `.env.${NODE_ENV}`
);

const defaultEnvPath = path.resolve(
    __dirname,
    "..",
    ".env"
);

if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: true });
    console.log(`Loaded Environment: ${NODE_ENV}`);
    console.log(`Loaded .env file from: ${envPath}`);
    console.log(`port: ${process.env.PORT}`);
} else if (fs.existsSync(defaultEnvPath)) {
    dotenv.config({ path: defaultEnvPath, override: true });
    console.log("Loaded Default .env");
} else {
    dotenv.config();
    console.log("Using System Environment Variables");
}

module.exports = {
    NODE_ENV,
};