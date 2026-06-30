/**
 * Standard Opportunity API envelope — always HTTP 200.
 * Success: { status, message, data }
 * Error:   { status, message, details }
 */

function opportunitySuccess(res, { message = "", data = {} } = {}) {
    return res.status(200).json({
        status: "Success",
        message,
        data,
    });
}

function opportunityError(res, { message = "", details = {} } = {}) {
    return res.status(200).json({
        status: "Error",
        message,
        details,
    });
}

module.exports = {
    opportunitySuccess,
    opportunityError,
};
