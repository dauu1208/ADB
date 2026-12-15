// "Demo tối ưu": run a benchmark query in baseline or optimized form and measure it.
// Baseline for index pairs = the same query with WITH (INDEX(0)) (forces a clustered scan, i.e. "no index");
// Q3A / Q4A / Q5A compare two different queries (03_Test_Before.sql vs 05_Test_After.sql / 04C).
// Each run is wrapped in SET STATISTICS IO, TIME ON; the server messages are captured with request.on('info').
const crypto = require('crypto');
const { performance } = require('perf_hooks');
const { sql, pool, ApiError } = require('./db');

const Q1A = hint => `
DECLARE @Card varchar(40) = 'CARD-1', @Day date = '2026-12-01', @Device int = 1;
SELECT TOP (1) c.MemberID, m.MembershipID, m.EndDate, p.PackageType, d.BranchID
FROM dbo.MEMBER_CARD c ${hint}
JOIN dbo.[MEMBER] u ON u.MemberID = c.MemberID
JOIN dbo.MEMBERSHIP m ${hint} ON m.MemberID = c.MemberID
JOIN dbo.PACKAGE p ON p.PackageID = m.PackageID
JOIN dbo.ACCESS_DEVICE d ON d.AccessDeviceID = @Device
JOIN dbo.BRANCH b ON b.BranchID = d.BranchID
JOIN dbo.BRANCH_SERVICE bs ON bs.BranchID = d.BranchID AND bs.OfferedService = p.PackageType
WHERE c.CardID = @Card AND c.Status = 'ACTIVE' AND u.Status = 'ACTIVE' AND m.Status = 'ACTIVE'
  AND p.PackageType IN ('GYM', 'YOGA') AND @Day BETWEEN m.StartDate AND m.EndDate
  AND d.Status = 'ACTIVE' AND d.Direction IN ('IN', 'BOTH') AND d.Area = 'TRAINING' AND b.Status = 'ACTIVE'
ORDER BY m.EndDate, m.MembershipID;`;

const Q2 = hint => `
DECLARE @Now datetime2(0) = '2026-12-01T12:00:00', @From datetime2(0) = '2026-12-02', @To datetime2(0) = '2026-12-03';
SELECT s.SlotID, s.SlotStart, s.SlotEnd, a.StaffID, a.BranchID
FROM dbo.PT_SLOT s ${hint}
JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = c.AssignmentID
JOIN dbo.BRANCH b ON b.BranchID = a.BranchID
WHERE s.SlotStart >= @From AND s.SlotStart < @To AND s.SlotStatus = 'OPEN'
  AND c.Status = 'ACTIVE' AND b.Status = 'ACTIVE'
  AND a.StartTime <= s.SlotStart AND (a.EndTime IS NULL OR a.EndTime >= s.SlotEnd)
  AND NOT EXISTS (SELECT 1 FROM dbo.PT_APPOINTMENT p ${hint}
                  WHERE p.SlotID = s.SlotID AND (p.Status = 'BOOKED' OR (p.Status = 'HELD' AND p.ExpiresAt > @Now)))
ORDER BY s.SlotStart, s.SlotID
OPTION (RECOMPILE); -- local variables: let the optimizer see the values, like parameters sent by the web`;

const Q3A = where => `
SELECT d.BranchID, l.Direction, l.Result, COUNT_BIG(*) ScanEvents
FROM dbo.SCAN_LOG l
JOIN dbo.ACCESS_DEVICE d ON d.AccessDeviceID = l.AccessDeviceID
WHERE ${where}
GROUP BY d.BranchID, l.Direction, l.Result
ORDER BY d.BranchID, l.Direction, l.Result;`;

const Q6A = source => `
SELECT r.StaffID, a.BranchID, p.PeriodMonth, SUM(r.CommissionAmount) CommissionVND
FROM ${source}
WHERE r.StaffID = 109 AND r.CommissionType = 'PT_TEACHING'
  AND r.AccrualAt >= '2026-01-01' AND r.AccrualAt < '2027-01-01'
GROUP BY r.StaffID, a.BranchID, p.PeriodMonth
ORDER BY p.PeriodMonth, a.BranchID;`;

const CASES = {
    Q1A: {
        problem: 1, title: 'Tra thẻ & gói tập hợp lệ khi check-in',
        baseline: Q1A('WITH (INDEX(0))'), optimized: Q1A(''),
        how: 'Baseline: ép quét clustered (INDEX(0)) trên MEMBER_CARD, MEMBERSHIP. Tối ưu: IX_Membership_Eligibility.',
    },
    Q2: {
        problem: 2, title: 'Tìm slot PT còn trống trong ngày',
        baseline: Q2('WITH (INDEX(0))'), optimized: Q2(''),
        how: 'Baseline: INDEX(0) trên PT_SLOT, PT_APPOINTMENT. Tối ưu: IX_Slot_Start + IX_Appointment_Quota. PT_SLOT chỉ ~1.000 dòng nên chênh lệch nhỏ.',
    },
    Q3A: {
        problem: 3, title: 'Báo cáo lượt quét tháng 11 theo chi nhánh',
        baseline: Q3A('YEAR(l.ScanTime) = 2026 AND MONTH(l.ScanTime) = 11'),
        optimized: Q3A("l.ScanTime >= '2026-11-01' AND l.ScanTime < '2026-12-01'"),
        how: 'Baseline: YEAR()/MONTH() trên cột (không sargable, quét mọi partition). Tối ưu: khoảng nửa mở + loại partition.',
    },
    Q4A: {
        problem: 3, title: 'Doanh thu theo chi nhánh/ngày năm 2026',
        baseline: `
SELECT BranchID, CONVERT(date, SettledAt) SaleDate, COUNT_BIG(*) SettledInvoices, SUM(NetSales) NetSales
FROM dbo.vInvoiceMoney
WHERE YEAR(SettledAt) = 2026
GROUP BY BranchID, CONVERT(date, SettledAt)
ORDER BY BranchID, SaleDate;`,
        optimized: `
SELECT BranchID, SaleDate, SettledInvoices, NetSales
FROM rpt.DailySalesSnapshot
WHERE SaleDate >= '2026-01-01' AND SaleDate < '2027-01-01'
ORDER BY BranchID, SaleDate;`,
        how: 'Baseline: tính trực tiếp từ vInvoiceMoney với YEAR(). Tối ưu: đọc bảng tổng hợp rpt.DailySalesSnapshot (cần làm mới số liệu để khớp).',
    },
    Q5A: {
        problem: 4, title: 'Chi tiêu 12 tháng, điểm và hạng của hội viên',
        baseline: `
DECLARE @Member int = 1, @Month date = '2026-12-01';
SELECT a.MemberID,
       COALESCE((SELECT SUM(v.NetSales) FROM dbo.vInvoiceMoney v
                 WHERE v.MemberID = a.MemberID AND v.SettledAt >= DATEADD(month, -11, @Month)
                   AND v.SettledAt < DATEADD(month, 1, @Month)), 0) Spend12m,
       COALESCE((SELECT SUM(t.Points) FROM dbo.POINT_TRANSACTION t WHERE t.AccountID = a.AccountID), 0) PointsBalance,
       h.TierID CurrentTierID
FROM dbo.LOYALTY_ACCOUNT a
JOIN dbo.TIER_HISTORY h ON h.MemberID = a.MemberID AND h.ToDate IS NULL
WHERE a.MemberID = @Member;`,
        optimized: `
DECLARE @Member int = 1, @Month date = '2026-12-01';
SELECT a.MemberID,
       COALESCE((SELECT SUM(s.SpendAmount) FROM dbo.MONTHLY_SPENDING s
                 WHERE s.MemberID = a.MemberID AND s.YearMonth >= DATEADD(month, -11, @Month)
                   AND s.YearMonth < DATEADD(month, 1, @Month)), 0) Spend12m,
       a.PointsBalance,
       a.CurrentTierID
FROM dbo.LOYALTY_ACCOUNT a
WHERE a.MemberID = @Member;`,
        how: 'Baseline: cộng lại từ hóa đơn, giao dịch điểm, lịch sử hạng. Tối ưu: đọc MONTHLY_SPENDING và cache trên LOYALTY_ACCOUNT.',
    },
    Q6A: {
        problem: 5, title: 'Hoa hồng PT của HLV 109 theo chi nhánh phát sinh',
        baseline: Q6A(`dbo.COMMISSION_RECORD r WITH (INDEX(0))
JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = r.AssignmentID
JOIN dbo.COMMISSION_PERIOD p ON p.PeriodID = r.PeriodID`),
        optimized: Q6A(`dbo.COMMISSION_RECORD r
JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = r.AssignmentID
JOIN dbo.COMMISSION_PERIOD p ON p.PeriodID = r.PeriodID`),
        how: 'Giá trị chính là ĐÚNG chi nhánh (theo AssignmentID lúc phát sinh), không phải tốc độ: chỉ có ít bản ghi hoa hồng.',
    },
};

const IO_RE = /Table '([^']+)'\. Scan count (\d+), logical reads (\d+)/g;
const TIME_RE = /SQL Server Execution Times:\s*CPU time = (\d+) ms,\s*elapsed time = (\d+) ms/g;

const norm = v => (v instanceof Date ? v.toISOString() : typeof v === 'number' ? Number(v.toFixed(4)) : v == null ? null
    : typeof v === 'object' ? JSON.stringify(v) : /^-?\d+(\.\d+)?$/.test(String(v)) ? Number(v) : v);
const checksum = rows => crypto.createHash('sha1')
    .update(JSON.stringify(rows.map(r => Object.values(r).map(norm))))
    .digest('hex').slice(0, 12);

async function runOnce(text) {
    const request = (await pool()).request();
    const messages = [];
    request.on('info', m => messages.push(m.message));
    const t0 = performance.now();
    const r = await request.query(`SET STATISTICS IO ON; SET STATISTICS TIME ON;\n${text}\nSET STATISTICS IO OFF; SET STATISTICS TIME OFF;`);
    const ms = performance.now() - t0;
    const reads = {};
    let cpu = 0, elapsed = 0;
    for (const msg of messages) {
        for (const m of msg.matchAll(IO_RE)) reads[m[1]] = (reads[m[1]] || 0) + Number(m[3]);
        for (const m of msg.matchAll(TIME_RE)) { cpu += Number(m[1]); elapsed += Number(m[2]); }
    }
    const rows = r.recordsets.length ? r.recordsets[r.recordsets.length - 1] : [];
    return { ms, cpu, elapsed, reads, rows };
}

let queue = Promise.resolve();

// POST /api/bench/:code { mode: 'baseline' | 'optimized', runs: 1..10 }
async function bench(code, body = {}) {
    const c = CASES[String(code).toUpperCase()];
    if (!c) throw new ApiError('Không có truy vấn benchmark ' + code, 404);
    const mode = body.mode === 'baseline' ? 'baseline' : 'optimized';
    const runs = Math.min(10, Math.max(1, parseInt(body.runs, 10) || 1));
    const job = queue.then(async () => {
        if (runs > 1) await runOnce(c[mode]); // warm-up: plan + buffer cache, not counted
        const all = [];
        for (let i = 0; i < runs; i++) all.push(await runOnce(c[mode]));
        const sorted = [...all].sort((a, b) => a.ms - b.ms);
        const med = sorted[Math.floor((sorted.length - 1) / 2)];
        return {
            code: String(code).toUpperCase(), mode, runs,
            elapsedMs: Math.round(med.ms * 10) / 10,
            sqlCpuMs: med.cpu,
            sqlElapsedMs: med.elapsed,
            allMs: all.map(x => Math.round(x.ms * 10) / 10),
            logicalReads: med.reads,
            totalReads: Object.values(med.reads).reduce((s, x) => s + x, 0),
            rowCount: med.rows.length,
            checksum: checksum(med.rows),
            rows: med.rows.slice(0, 10),
        };
    });
    queue = job.catch(() => undefined);
    return job;
}

const benchCases = () => Object.entries(CASES).map(([code, c]) => ({
    code, problem: c.problem, title: c.title, how: c.how, baseline: c.baseline.trim(), optimized: c.optimized.trim(),
}));

module.exports = { bench, benchCases };
