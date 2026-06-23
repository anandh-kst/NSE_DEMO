// const mongoose = require("mongoose");
// const logger = require("./config/winston");
// require("dotenv").config();

// let db;
// let networkDB;
// let isConnect = false;

// console.log("isConnect0", isConnect);

// const connectDatabase = async () => {
//   try {
//     if (isConnect) {
//       return { db, networkDB };
//     }

//     console.log("isConnect1", isConnect);

//     const uri = `${process.env.MONGODB_CLUSTER}/${process.env.MONGODB_DBNAME}`;
//     db = mongoose.connection; 
//     await mongoose.connect(uri, {
//       serverSelectionTimeoutMS: 30000,
//       socketTimeoutMS: 30000,
//       maxPoolSize: 1,
//     });

//     const networkDBUri = `${process.env.MONGODB_CLUSTER}/${process.env.MONGODB_DBNAME_NETWORK}`;
//     networkDB = mongoose.createConnection(networkDBUri, {
//       serverSelectionTimeoutMS: 30000,
//       socketTimeoutMS: 30000,
//       maxPoolSize: 1,
//     });

//     isConnect = true;
//     console.log("isConnect2", isConnect);

//     return { db, networkDB };
//   } catch (error) {
//     console.error("Error while connecting to databases:", error);
//     throw new Error("Failed to connect to databases");
//   }
// };

// const closeConnection = async () => {
//   try {
//     if (db.readyState === 1) {
//       await mongoose.connection.close();
//       console.log("Main Database connection closed successfully");
//     }
//     if (networkDB.readyState === 1) {
//       await networkDB.close();
//       console.log("Network Database connection closed successfully");
//     }
//     isConnect = false;
//   } catch (error) {
//     console.error("Error closing database connections:", error);
//   }
// };

// module.exports = { connectDatabase, closeConnection };


const mongoose = require("mongoose");

let isConnected = false;
let db;
let networkDB;

const connectDatabase = async () => {
    try {
        if (isConnected) {
            return { db, networkDB };
        }

        const uri = `${process.env.MONGODB_CLUSTER}/${process.env.MONGODB_DBNAME}`;
        const mainConnection = await mongoose.connect(uri, {
            auth: {
                username: process.env.DB_USERNAME,
                password: process.env.DB_PASSWORD,
            },
            authSource: "admin",
            useNewUrlParser: true,
            useUnifiedTopology: true,
            serverSelectionTimeoutMS: 30000,
            socketTimeoutMS: 30000,
            // maxPoolSize: 1,
        });

        db = mainConnection.connection;
        networkDB = db.useDb(process.env.MONGODB_DBNAME_NETWORK);

        isConnected = true;
        console.log("Connected to MongoDB ");

        return { db, networkDB };
    } catch (error) {
        console.error("Error while connecting to databases:", error);
        throw new Error("Failed to connect to databases");
    }
};

const closeConnection = async () => {
    try {
        if (isConnected) {
            await mongoose.disconnect();
            console.log("All database connections closed.");
            isConnected = false;
        }
    } catch (error) {
        console.error("Error closing database connections:", error);
    }
};

module.exports = { connectDatabase, closeConnection };
