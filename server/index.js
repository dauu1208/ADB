// FitLife Hub demo API. Run: npm install && npm start  (reads .env in this folder)
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const { pool, run, ApiError } = require('./db');
const { buildSnapshot } = require('./snapshot');
const w = require('./writes');
const r = require('./reads');
const hr = require('./hr');
const { bench, benchCases } = require('./bench');

const app = express();
app.use(express.json({ limit: '1mb' }));

// Wrap async handlers: SQL / validation errors go back to the UI as { error } with a readable message.
const h = fn => async (req, res) => {
    try {
        res.json(await fn(req));
    } catch (err) {
        const status = err instanceof ApiError ? err.status : 500;
        const sqlNo = err.number ? ` (SQL ${err.number})` : '';
        console.error(new Date().toISOString(), req.method, req.originalUrl, '->', err.message);
        res.status(status).json({ error: (err.originalError?.info?.message || err.message) + sqlNo });
    }
};

app.get('/api/health', h(async () => {
    const r = await run(null, 'SELECT DB_NAME() AS db, @@SERVERNAME AS server, (SELECT COUNT(*) FROM dbo.[MEMBER]) AS members');
    return { ok: true, ...r.recordset[0] };
}));

// ?members=M20000,M31000 adds those members (picked in a search box) to the sample; at most 100.
app.get('/api/snapshot', h(req => buildSnapshot(String(req.query.members || '').split(',')
    .map(x => parseInt(x.replace(/\D/g, ''), 10)).filter(Number.isFinite).slice(0, 100))));

// ---- paged / filtered reads (server/reads.js) ----
app.get('/api/members/search', h(req => r.searchMembers(req.query)));
app.get('/api/members/expiring', h(req => r.expiringMembers(req.query)));
app.get('/api/members/inactive', h(req => r.inactiveMembers(req.query)));
app.get('/api/members/:id', h(req => r.memberDetail(req.params.id)));
app.get('/api/checkins', h(req => r.listCheckins(req.query)));
app.get('/api/invoices', h(req => r.listInvoices(req.query)));
app.get('/api/staff/:id/assignments', h(req => r.staffAssignments(req.params.id)));
app.get('/api/commissions', h(req => r.listCommissions(req.query)));

// ---- reports from rpt.* snapshots ----
app.get('/api/reports/revenue', h(req => r.reportRevenue(req.query)));
app.get('/api/reports/occupancy', h(req => r.reportOccupancy(req.query)));
app.get('/api/reports/top-packages', h(req => r.reportTopPackages(req.query)));
app.get('/api/reports/tiers', h(req => r.reportTiers(req.query)));
app.get('/api/reports/trainers', h(req => r.reportTrainers(req.query)));
app.get('/api/reports/stock', h(req => r.reportStock(req.query)));
app.get('/api/reports/summary', h(req => r.reportSummary(req.query)));
app.post('/api/reports/refresh', h(req => r.refreshReports(req.body)));

// ---- "Demo tối ưu" benchmark ----
app.get('/api/bench', h(() => benchCases()));
app.post('/api/bench/:code', h(req => bench(req.params.code, req.body)));

// ---- writes ----
app.post('/api/members', h(req => w.createMember(req.body)));
app.put('/api/members/:id', h(req => w.updateMember(req.params.id, req.body)));

app.post('/api/checkins/scan', h(req => w.scan(req.body)));
app.post('/api/checkins/:id/checkout', h(req => w.checkout(req.params.id)));

app.post('/api/pt/slots/:id/hold', h(req => w.ptHold(req.params.id, req.body)));
app.post('/api/pt/slots/:id/confirm', h(req => w.ptConfirm(req.params.id, req.body)));
app.post('/api/pt/slots/:id/cancel', h(req => w.ptCancel(req.params.id, req.body)));
app.post('/api/pt/slots/:id/complete', h(req => hr.completeSession(req.params.id, req.body)));

app.post('/api/staff/:id/transfer', h(req => hr.transferStaff(req.params.id, req.body)));
app.post('/api/staff/:id/salary', h(req => hr.changeSalary(req.params.id, req.body)));

app.post('/api/invoices', h(req => w.createInvoice(req.body)));
app.post('/api/invoices/:id/issue', h(req => w.issueInvoice(req.params.id)));
app.post('/api/invoices/:id/payments', h(req => w.payInvoice(req.params.id, req.body)));
app.post('/api/invoices/:id/cancel', h(req => w.cancelInvoice(req.params.id, req.body)));

app.post('/api/stock-docs', h(req => w.createStockDoc(req.body)));
app.post('/api/stock-docs/:id/advance', h(req => w.advanceStockDoc(req.params.id, req.body)));

app.use('/api', (req, res) => res.status(404).json({ error: 'API không tồn tại: ' + req.method + ' ' + req.originalUrl }));

const port = Number(process.env.PORT || 3001);

if (process.argv.includes('--check')) {
    pool()
        .then(() => run(null, 'SELECT DB_NAME() AS db, (SELECT COUNT(*) FROM dbo.[MEMBER]) AS members'))
        .then(r => { console.log('Kết nối SQL Server OK:', r.recordset[0]); process.exit(0); })
        .catch(e => { console.error('Kết nối SQL Server LỖI:', e.message); process.exit(1); });
} else {
    app.listen(port, '127.0.0.1', () => {
        console.log(`FitLife API đang chạy: http://127.0.0.1:${port}/api/health`);
        pool()
            .then(() => console.log('Đã kết nối SQL Server.'))
            .catch(e => console.error('CHƯA kết nối được SQL Server:', e.message));
    });
}
