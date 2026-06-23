//const Quote = require("./model/newQuote");
const moment = require("moment");
const nodemailer = require("nodemailer");
const https = require("https");
const httpsAgent = new https.Agent({
  rejectUnauthorized: false,
});

const transporter = nodemailer.createTransport({
  pool: true,
  host: process.env.SMTP_Mail_Host,
  port: process.env.SMTP_Mail_port,
  secure: false,
  auth: {
    user: process.env.SMTP_TO_EMAIL,
    pass: process.env.SMTP_TO_PASSWORD,
  },
  tls: { ciphers: "SSLv3" },

});

transporter.verify()
  .then(() => console.log("Mailer transporter ready"))
  .catch((err) => console.error("Mailer transporter verify failed:", err && err.message));

exports.send_mail = async (to, cc, subject, html, attachment) => {
  try {
    // bcc = ["technical@kstinfotech.com", "yars@yuviony.com"];
    // "gomathi.sitaram@gmail.com"
    const sendMail = await transporter.sendMail({
      from: process.env.SMTP_TO_EMAIL,
      to,
      cc,
      subject,
      html,
      ...(attachment ? { attachments: [attachment] } : {}),
    });
    //return sendMail;
    return { success: true, messageId: sendMail.messageId };
  } catch (error) {
    //return error;
    return { success: false, error: error.message };
  }
};