const moment = require("moment");
const axios = require("axios");
const { default: mongoose } = require("mongoose");
const { ObjectId } = require("mongodb")


const username = process.env.OPP_USERNAME;
const password = process.env.OPP_PASSWORD;
const token = Buffer.from(`${username}:${password}`).toString("base64");
const config1 = {
    headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${token}`,
    },
};

// exports.createOpportunity = async (req, res, next) => {
//     try {
//         const { reqId, product, ebsAccountNo } = req.body;

//         const collection = {
//             "New": NewQuote,
//             "Modify": NewP2PQuote,
//             "Migrate": Quote,
//             "Router AMC": RouterAmc_quote
//         }
//         const Model = collection[product];
//         if (!Model) {
//             return res.status(400).json({ error: "Invalid product type" });
//         }
//         const quote = await Model.findOne({ reqId: reqId });
//         if()

//         // salesMethodId , salesStagesId 1
//         const opportunityData = await networkDB.collection("opportunitydatas").findOne({
//             salesStages: "01 - Qualified Lead",
//             salesMethodName: product === "prospect" ? "Online Sales Process" : "Online Sales Process Expansion",
//         });
//         console.log("Opportunity Payload:", opportunityData);
//         if (!opportunityData) { return res.status(500).send({ status: "Error", message: "Sales Method and Stage data not found", }); }

//         // targetPartyId 2
//         let targetPartyId/*  = "300000001718016"; */
//         let oscpartyNo /* = "71725"; */

//         try {
//             const customerQuery = `
//                 SELECT * FROM xxsify_cust_mast_data_v@bi2apps where customer_code is not null and party_id is not null and customer_code = '${quote.ebsAccountNo}' AND CUSTOMER_STATUS ='ACTIVE'
//                 `;

//             const [customerData, /* oscpartyData */] = await Promise.all([
//                 oracalDb.execute(customerQuery, [], { outFormat: oracledb.OUT_FORMAT_OBJECT }),
//             ]);

//             if (customerData.rows.length === 0 /* || oscpartyData.rows.length === 0 */) {
//                 console.log(`Skipping customer code: ${quote.ebsAccountNo} (no valid data found)`);
//                 continue;
//             }
//             const rows = customerData.rows[0];

//             if (rows?.OSC_PARTY_NUMBER) {
//                 oscpartyNo = rows?.OSC_PARTY_NUMBER;
//                 console.log(`oscpartyNo: ${oscpartyNo}`);
//             } else { console.log("Company details not found or oscpartyNo missing. Using default oscpartyNo."); }


//             const oracleApiUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/11.13.18.05/accounts/${oscpartyNo}/child/AccountTeam?onlyData=true&fields=ResourceId,ResourceEmailAddress,ResourceName,ResourceRoleName,OwnerFlag`;
//             const auth = { username: username, password: password, };
//             const oracleApiResponse = await axios.get(oracleApiUrl, { auth });

//             const accountTeamData = oracleApiResponse.data.items;
//             console.log("Account Team Data:", accountTeamData);

//             const targetResource = accountTeamData.find((member) => member.OwnerFlag === "true");

//             if (targetResource) {
//                 targetPartyId = targetResource.ResourceId;
//                 console.log(`Target Party ID dynamically set to: ${targetPartyId}`);
//             } else {
//                 console.log("Target resource not found in Account Team data. Using default targetPartyId.");
//             }
//         } catch (error) {
//             console.log("Error during Oracle API fetch or data processing:", error);
//             console.log("Using default targetPartyId due to an error.");
//         }

//         if (!targetPartyId) {
//             return res.status(500).send({
//                 status: "Error",
//                 message: "Failed to fetch Target Party ID dynamically and default value is unavailable.",
//             });
//         }

//         console.log(`Final Target Party ID: ${targetPartyId}`);


//         // gtm no 3
//         const companyName = "Sify Technologes Limited";
//         const productDetails = await networkDB.collection("oscproductdetails").findOne({ company: companyName, });

//         if (!productDetails) {
//             return res.status(500).send({
//                 status: "Error",
//                 message: "No product details found for the specified company",
//             });
//         }
//         const gtmNo = productDetails.gtmNo;
//         console.log(`GTN Number: ${gtmNo}`);


//         //ownerResourcePartyId 4
//         let ownerResourcePartyId /* = "100000000572704"; */
//         try {
//             if (rows?.OSC_PARTY_ID) {
//                 ownerResourcePartyId = rows?.OSC_PARTY_ID;
//                 console.log(`Owner Resource Party ID dynamically set to company oscpartyId: ${ownerResourcePartyId}`);
//             } else {
//                 console.error("oscpartyId not found for companyDetails. Using default value.");
//             }

//         } catch (error) {
//             console.error("Error fetching company details:", error);
//             console.log("Using default Owner Resource Party ID due to an error.");
//         }

//         console.log(`Final Owner Resource Party ID: ${ownerResourcePartyId}`);


//         //keycontactId 5
//         // let keyContactId = "300000626565450";
//         let keyContactId;
//         let partyNo;

//         try {
//             if (rows?.PARTY_NUMBER) {
//                 partyNo = rows?.PARTY_NUMBER
//                 console.log(`oscpartyNo: ${partyNo}`);
//             } else {
//                 console.log("Company details not found or oscpartyNo missing. Using default oscpartyNo.");
//             }

//             const oracleApiUrl = `${process.env.OPPORTUNITY_BASE_URL}/crmRestApi/resources/latest/accounts?q=OrganizationDEO_XXSF_PartyNumber_c=${partyNo}&onlyData=true&fields=PartyNumber,PartyId,OrganizationName,OwnerName,PrimaryContactName,OrganizationDEO_XXSF_PartyId_c,OrganizationDEO_XXSF_AccountNumber_c,OrganizationDEO_XXSF_PartyNumber_c,PrimaryContactPartyId`;
//             const auth = { username: username, password: password, };

//             const oracleApiResponse = await axios.get(oracleApiUrl, { auth });
//             const keyContactData = oracleApiResponse.data.items;
//             console.log("keyContactData:", keyContactData);

//             if (keyContactData) {
//                 keyContactId = keyContactData[0].PrimaryContactPartyId;
//                 console.log(`keyContactId dynamically set to: ${keyContactId}`);
//             } else {
//                 console.log(" not found in keyContactData. Using default keyContactId.");
//             }
//         } catch (error) {
//             console.error("Error fetching company details:", error);
//             console.log("Using default Owner Resource Party ID due to an error.");
//         }


//         //contactId 6
//         let contactId;
//         if (product === "NEW") {
//             const contactDetails = pointDetails[0].pointA[0].contactPerson;

//             const existingContact = await db.collection("keycontactids").findOne({
//                 fisrtName: contactDetails.firstName,
//                 lastName: contactDetails.lastName,
//                 mobile: contactDetails.mobile,
//                 email: contactDetails.email,
//                 ebsAccountNo: ebsAccountNo,
//             });

//             if (existingContact) {
//                 contactId = existingContact.responseData.PartyId;
//             } else {
//                 const payload = {
//                     FirstName: contacDetails.firstName,
//                     LastName: contactDetails.lastName,
//                     MiddleName: "",
//                     Type: "Customer",
//                     AccountPartyId: ownerResourcePartyId,
//                     PersonDEO_JobTitle_c: "SER",
//                     MobileCountryCode: "91",
//                     MobileNumber: contactDetails.mobile,
//                     EmailAddress: contactDetails.email,
//                     WorkPhoneCountryCode: "91",
//                     WorkPhoneNumber: contactDetails.mobile,
//                 };
//                 const fetchedContactDetails = await axios.post(`${process.env.OPPORTUNITY_BASE_URL}/crmCommonApi/resources/11.12.1.0/contacts?onlyData=true&fields=ContactName,PartyId,AccountName,EmailAddress,OverallPrimaryFormattedPhoneNumber`, payload, config1);
//                 console.log("fetchedContactDetails", fetchedContactDetails.data);
//                 const responseData = fetchedContactDetails.data;

//                 const newContact = {
//                     firstName: contactDetails.firstName,
//                     lateName: contactDetails.lastName,
//                     mobile: contactDetails.mobile,
//                     mobile2: contactDetails.mobile,
//                     email: contactDetails.email,
//                     responseData: responseData,
//                     ebsAccountNo: ebsAccountNo,
//                     createdAt: new Date(),
//                 };

//                 const insertResult = await db.collection("keycontactids").insertOne(newContact);
//                 console.log("insertResult", insertResult);
//                 contactId = responseData.PartyId;
//             }
//             console.log("contactId", contactId);


//         } else {
//             console.log("No location details found or hasRateCardDocument is empty.");
//         }



//         const opportunityPayload = {
//             ProposalId_c: reqId,
//             SalesMethodId: opportunityData.salesMethodId,
//             SalesStageId: opportunityData.salesStagesId,
//             Name: `OSPNSE_${reqId}`,
//             OwnerResourcePartyId: String(targetPartyId),
//             TargetPartyId: String(ownerResourcePartyId),
//             XXSI_OptyLeadBU_c: String(gtmNo),
//             KeyContactId: contactId ? String(contactId) : String(keyContactId),
//             OpportunityTypeCode: /* product === "prspect" ? "NEW" :  */"EXPANSION",
//             ChildRevenue: [
//                 {
//                     ProdGroupId: 300000660038307,
//                     UnitPrice: 2000,
//                     Quantity: 1,
//                 },
//             ],
//             //ChildRevenue: childRevenueItems,
//         };
//         console.log(`Payload for ${product} being sent:`, opportunityPayload);
//         console.log("Inside");

//         let opportunityId
//         let erpTestApi
//         try {
//             erpTestApi = await axios.post(`${process.env.OPPORTUNITY_API}`, opportunityPayload, config1);

//             opportunityId = erpTestApi.data["OptyId"];
//             console.log("Opportunity ID:", opportunityId);
//         } catch (error) {
//             console.log("Error creating opportunity:", error);
//             return res.status(500).json({ error: "Error creating opportunity" });
//         }
//         if (opportunityId) {
//             await db.db("opportunity").updateOne(
//                 { reqId: parseInt(quote.reqId) },
//                 {
//                     $set: {
//                         ebsAccountNo: quote.ebsAccountNo || quote.ebsaccountNo,
//                         opportunityId: erpTestApi.data["OptyId"],
//                         opportunityNo: erpTestApi.data["OptyNumber"],
//                         statusCode: erpTestApi.data["StatusCode"],
//                         createdDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
//                         updatedDate: moment().format("YYYY-MM-DDTHH:mm:ss.SSSZ"),
//                         product: productType,
//                         status: status,
//                         opportunityStatus: "Qualified Lead",
//                         quoteType: quote.quoteType,
//                         companyName: quote.companyName,
//                         createdBy: quote.createdBy,
//                         pageTracker: quote.pageTracker,
//                         productType: product,
//                         createOpportunityPayload: opportunityPayload,
//                         createOpportunityResponse: erpTestApi?.data,
//                     },
//                 },
//                 { upsert: true }
//             );

//             const Model = collection[product];
//             const records = await Model.updateOne(
//                 { reqId },
//                 {
//                     $set: {
//                         statusCode: erpTestApi.data["StatusCode"],
//                         opportunityNo: erpTestApi.data["OptyNumber"],
//                         opportunityId: erpTestApi.data["OptyId"],
//                         //userType: userType,
//                     },
//                 }
//             );
//         }

//         return res.status(200).json({ opportunityId });
//     } catch (error) {
//         console.log("Error creating opportunity:", error);
//         return res.status(500).json({ error: "Error creating opportunity" });
//     }
// }

