const logger = require("../config/winston");

const OPP_AUDIT = "[OPP_AUDIT]";

function formatAuditMessage(event, data = {}) {
    return `${OPP_AUDIT} ${event} ${JSON.stringify({
        ts: new Date().toISOString(),
        ...data,
    })}`;
}

function oppLogInfo(event, data = {}) {
    const message = formatAuditMessage(event, data);
    logger.info(message);
    console.log(message);
}

function oppLogError(event, error, data = {}) {
    const message = formatAuditMessage(event, {
        ...data,
        error: error?.message || String(error),
        oracleStatus: error?.response?.status,
        oracleResponse: error?.response?.data,
    });
    logger.error(message);
    console.error(message);
}

function summarizeChildRevenue(lines = []) {
    return {
        lineCount: lines.length,
        prodGroupIds: lines.map((line) => line.ProdGroupId),
        totalUnitPrice: lines.reduce((sum, line) => sum + (line.UnitPrice || 0), 0),
        totalTcv: lines.reduce((sum, line) => sum + (line.TCV_c || 0), 0),
    };
}

function oppContext(req, extra = {}) {
    return {
        path: req?.path,
        method: req?.method,
        ...extra,
    };
}

module.exports = {
    oppLogInfo,
    oppLogError,
    summarizeChildRevenue,
    oppContext,
};
