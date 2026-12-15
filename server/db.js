// Connection pool, transaction helper and ID / date converters shared by the API.
const sql = require('mssql');

const config = {
    server: process.env.DB_SERVER || 'localhost',
    database: process.env.DB_NAME || 'FitLife',
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
    pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
    requestTimeout: 120000,
    options: {
        instanceName: process.env.DB_PORT ? undefined : (process.env.DB_INSTANCE || undefined),
        encrypt: process.env.DB_ENCRYPT === 'true',
        trustServerCertificate: process.env.DB_TRUST_CERT !== 'false',
        useUTC: true, // datetime2 values are local ICT; keep their wall-clock fields unchanged
    },
};

let poolPromise = null;
function pool() {
    if (!poolPromise) {
        poolPromise = new sql.ConnectionPool(config).connect().catch(err => {
            poolPromise = null;
            throw err;
        });
    }
    return poolPromise;
}

// Run a parameterised query. params: { name: [sql.Type, value] }
async function run(target, text, params = {}) {
    const request = target instanceof sql.Transaction ? new sql.Request(target) : (await pool()).request();
    for (const [name, [type, value]] of Object.entries(params)) request.input(name, type, value);
    return request.query(text);
}

// All writes go through one transaction; any error rolls back everything.
async function withTx(work) {
    const tx = new sql.Transaction(await pool());
    await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    try {
        const q = (text, params) => run(tx, 'SET XACT_ABORT ON; ' + text, params);
        const result = await work(q);
        await tx.commit();
        return result;
    } catch (err) {
        try { await tx.rollback(); } catch { /* already rolled back by XACT_ABORT */ }
        throw err;
    }
}

// ----- time: database stores local Vietnam time (ICT, UTC+7) in datetime2 -----
const ICT_MS = 7 * 3600 * 1000;
const nowLocal = () => new Date(Math.floor((Date.now() + ICT_MS) / 1000) * 1000); // wall-clock ICT in UTC fields
const todayLocal = () => nowLocal().toISOString().slice(0, 10);
const pad = (n, w = 2) => String(n).padStart(w, '0');
const d2s = d => (d ? d.toISOString().slice(0, 10) : '');
const dt2iso = d => (d ? d.toISOString().slice(0, 19) + '+07:00' : '');
const t2hm = t => (t ? `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` : '');
const isoToLocalDate = iso => new Date(Date.parse(iso) + ICT_MS); // UI ISO string -> ICT wall clock
const addMonthsEnd = (date, months) => {
    const [y, m, d] = date.split('-').map(Number);
    const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last) - 1)).toISOString().slice(0, 10);
};
const addDays = (date, n) => {
    const x = new Date(date + 'T00:00:00Z');
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
};

// ----- IDs: UI keeps the prototype formats, SQL keeps the RDM keys -----
const num = s => {
    const n = parseInt(String(s ?? '').replace(/\D/g, ''), 10);
    return Number.isFinite(n) ? n : null;
};
const ui = {
    member: id => (id == null ? '' : 'M' + pad(id, 4)),
    staff: id => (id == null ? '' : 'S' + pad(id, 3)),
    branch: id => (id ? 'B' + String(id).slice(-2) : ''), // B001 -> B01
    product: id => (id == null ? '' : 'P' + id),
    invoice: id => (id == null ? '' : 'INV' + id),
    slot: id => 'SL' + id,
};
const db = {
    branch: s => (s ? 'B' + pad(num(s), 3) : null), // B01 -> B001
};

class ApiError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

module.exports = {
    sql, pool, run, withTx, ApiError,
    nowLocal, todayLocal, d2s, dt2iso, t2hm, isoToLocalDate, addMonthsEnd, addDays,
    num, ui, db,
};
