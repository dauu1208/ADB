// Paged / filtered read APIs (members, check-ins, invoices, reports, staff history, commissions).
// Rules: parameterised queries only, half-open date ranges (>= from AND < to + 1 day),
// OFFSET/FETCH pages of 20 rows, branch scope inside the WHERE clause.
const { performance } = require('perf_hooks');
const { sql, run, ApiError, nowLocal, todayLocal, d2s, dt2iso, t2hm, addDays, num, ui, db } = require('./db');
const { memberData, POSITION, tierCode } = require('./snapshot');

const PAGE = 20;
const n = v => (v == null ? 0 : Number(v));
const str = v => (v == null || String(v).trim() === '' ? null : String(v).trim());
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const day = (v, fallback) => (isDate(v) ? String(v) : fallback);
const pageOf = p => Math.max(1, parseInt(p, 10) || 1);
const sizeOf = s => Math.min(100, Math.max(1, parseInt(s, 10) || PAGE));
const branchOf = b => (str(b) ? db.branch(b) : null);
const staffOf = s => (str(s) ? num(s) : null);
const timed = async work => {
    const t0 = performance.now();
    const result = await work();
    return { ...result, ms: Math.round(performance.now() - t0) };
};
const paged = (rows, page, size, map) => ({
    rows: rows.map(map),
    total: rows.length ? n(rows[0].Total) : 0,
    page,
    size,
});

// Roles that see every branch; the others are limited to the branch they work at.
const COMPANY = ['Executive', 'HR'];
const scopeBranch = (role, own, wanted) => (COMPANY.includes(role) || ['Cashier', 'Cashier Manager', 'Trainer', 'Member'].includes(role)
    ? branchOf(wanted)
    : branchOf(own || wanted));

// ============================== members ==============================
const SORT = {
    name: 'm.FullName', tier: 't.TierName', registered: 'm.RegisteredDate', id: 'm.MemberID',
};

// GET /api/members/search?q&branch&status&tier&from&to&page&sort&desc
// q matches the member code (M20000), phone (prefix), CCCD, card ID or part of the name.
async function searchMembers(p) {
    return timed(async () => {
        const page = pageOf(p.page), size = sizeOf(p.size);
        const q = str(p.q);
        const digits = q && /^\d{4,}$/.test(q) ? q : null;
        const code = q && /^m?\d+$/i.test(q) ? num(q) : null;
        const name = q && /[^\d\s]/.test(q) && !/^m\d+$/i.test(q) ? '%' + q.replace(/[%_[]/g, '[$&]') + '%' : null;
        const branch = scopeBranch(p.role, p.ownBranch, p.branch);
        const trainer = p.role === 'Trainer' ? staffOf(p.actor) : null;
        const member = p.role === 'Member' ? num(p.actor) : null;
        const col = SORT[p.sort] || SORT.id;
        const order = col + (p.desc === 'true' ? ' DESC' : '') + (col === SORT.id ? '' : ', m.MemberID');
        const hit = q ? `
            JOIN (
                SELECT MemberID FROM dbo.[MEMBER] WHERE MemberID = @code
                UNION SELECT MemberID FROM dbo.[MEMBER] WHERE PhoneNumber LIKE @digits + '%'
                UNION SELECT MemberID FROM dbo.[MEMBER] WHERE NationalID = @q
                UNION SELECT MemberID FROM dbo.MEMBER_CARD WHERE CardID = @q
                UNION SELECT MemberID FROM dbo.[MEMBER] WHERE FullName LIKE @name
            ) h ON h.MemberID = m.MemberID` : '';
        const where = `
            WHERE (@branch IS NULL OR m.BranchID = @branch)
              AND (@status IS NULL OR m.Status = @status)
              AND (@tier IS NULL OR t.TierName = @tier)
              AND (@from IS NULL OR m.RegisteredDate >= @from)
              AND (@to IS NULL OR m.RegisteredDate < DATEADD(day, 1, @to))
              AND (@member IS NULL OR m.MemberID = @member)
              AND (@trainer IS NULL OR EXISTS (
                    SELECT 1 FROM dbo.PT_APPOINTMENT x
                    JOIN dbo.PT_SLOT s ON s.SlotID = x.SlotID
                    JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
                    JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = c.AssignmentID
                    WHERE x.MemberID = m.MemberID AND a.StaffID = @trainer))`;
        const params = {
            q: [sql.NVarChar(100), q], code: [sql.Int, code], digits: [sql.VarChar(20), digits], name: [sql.NVarChar(120), name],
            branch: [sql.VarChar(12), branch], status: [sql.VarChar(20), str(p.status)],
            tier: [sql.NVarChar(30), str(p.tier) ? str(p.tier).charAt(0) + str(p.tier).slice(1).toLowerCase() : null],
            from: [sql.Date, isDate(p.from) ? p.from : null], to: [sql.Date, isDate(p.to) ? p.to : null],
            member: [sql.Int, member], trainer: [sql.Int, trainer],
            off: [sql.Int, (page - 1) * size], size: [sql.Int, size],
        };
        const r = await run(null, `
            WITH pg AS (
                SELECT COUNT_BIG(*) OVER () AS Total, m.MemberID, m.FullName, m.PhoneNumber, m.Email, m.Status, m.BranchID,
                       m.RegisteredDate, a.PointsBalance, a.Spend12m, t.TierName
                FROM dbo.[MEMBER] m ${hit}
                LEFT JOIN dbo.LOYALTY_ACCOUNT a ON a.MemberID = m.MemberID
                LEFT JOIN dbo.TIER_RULE t ON t.TierID = a.CurrentTierID
                ${where}
                ORDER BY ${order}
                OFFSET @off ROWS FETCH NEXT @size ROWS ONLY
            )
            SELECT pg.*, card.CardID, lc.BranchID AS LastBranchID, lc.CheckInTime AS LastAt
            FROM pg
            OUTER APPLY (SELECT TOP (1) c.CardID FROM dbo.MEMBER_CARD c WHERE c.MemberID = pg.MemberID AND c.Status = 'ACTIVE') card
            OUTER APPLY (SELECT TOP (1) x.BranchID, x.CheckInTime FROM dbo.CHECK_IN x
                         WHERE x.MemberID = pg.MemberID ORDER BY x.CheckInTime DESC) lc
            ORDER BY ${order.replace(/\bm\.|\bt\./g, 'pg.').replace('pg.TierName', 'pg.TierName')}
            OPTION (RECOMPILE);
            SELECT COUNT_BIG(*) AS N FROM dbo.[MEMBER] WHERE @branch IS NULL OR BranchID = @branch;`, params);
        const out = paged(r.recordsets[0], page, size, m => ({
            id: ui.member(m.MemberID),
            name: m.FullName,
            phone: m.PhoneNumber,
            email: m.Email || '',
            status: m.Status,
            tier: tierCode(m.TierName),
            branchId: ui.branch(m.BranchID),
            registered: d2s(m.RegisteredDate),
            card: m.CardID || '',
            points: n(m.PointsBalance),
            spend: n(m.Spend12m),
            lastBranchId: m.LastBranchID ? ui.branch(m.LastBranchID) : null,
            lastCheckinAt: m.LastAt ? dt2iso(m.LastAt) : null,
        }));
        return { ...out, scopeTotal: n(r.recordsets[1][0].N) };
    });
}

// GET /api/members/:id : profile, memberships, trials, check-ins, PT bookings, points of one member.
async function memberDetail(id) {
    const memberId = num(id);
    if (!memberId) throw new ApiError('Mã hội viên không hợp lệ', 400);
    const ids = JSON.stringify([memberId]);
    const [md, slots, staff] = await Promise.all([
        memberData(ids),
        run(null, `
            SELECT s.SlotID, s.SlotStart, a.StaffID, a.BranchID, p.AppointmentID, p.Status, p.MembershipID, p.TrialNo, p.ExpiresAt
            FROM dbo.PT_APPOINTMENT p
            JOIN dbo.PT_SLOT s ON s.SlotID = p.SlotID
            JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
            JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = c.AssignmentID
            WHERE p.MemberID = @id AND (p.Status = 'BOOKED' OR (p.Status = 'HELD' AND p.ExpiresAt > @now))
            ORDER BY s.SlotStart DESC`, { id: [sql.Int, memberId], now: [sql.DateTime2(0), nowLocal()] }),
        run(null, 'SELECT StaffID, FullName FROM dbo.STAFF'),
    ]);
    const m = md.members[0];
    if (!m) throw new ApiError('Không tìm thấy hội viên ' + ui.member(memberId), 404);
    const last = md.checkins.slice().sort((a, b) => b.inAt.localeCompare(a.inAt))[0];
    return {
        member: { ...m, lastBranchId: last ? last.branchId : null, lastCheckinAt: last ? last.inAt : null },
        memberships: md.memberships,
        trials: md.trials,
        checkins: md.checkins.sort((a, b) => b.inAt.localeCompare(a.inAt)),
        slots: slots.recordset.map(s => ({
            id: ui.slot(s.SlotID),
            trainerId: ui.staff(s.StaffID),
            branchId: ui.branch(s.BranchID),
            date: d2s(s.SlotStart),
            time: t2hm(s.SlotStart),
            status: s.Status,
            memberId: ui.member(memberId),
            source: s.TrialNo ? 'Trial' : 'Membership',
            membershipId: s.MembershipID ? 'MS' + s.MembershipID : undefined,
            trialNo: s.TrialNo || undefined,
            expires: s.Status === 'HELD' && s.ExpiresAt ? Date.parse(dt2iso(s.ExpiresAt)) : undefined,
            history: [],
        })),
        pointTx: md.pointTx,
        staff: staff.recordset.map(s => ({ id: ui.staff(s.StaffID), name: s.FullName })),
    };
}

// GET /api/members/expiring?branch&days  (Q7A: active membership ending within N days, no paid successor)
async function expiringMembers(p) {
    return timed(async () => {
        const page = pageOf(p.page), size = sizeOf(p.size);
        const days = Math.min(365, Math.max(1, parseInt(p.days, 10) || 30));
        const r = await run(null, `
            DECLARE @Day date = CONVERT(date, @now);
            SELECT COUNT_BIG(*) OVER () AS Total, m.MembershipID, m.MemberID, m.StartDate, m.EndDate, u.FullName, u.PhoneNumber,
                   u.BranchID, p.PackageName, p.PackageType
            FROM dbo.MEMBERSHIP m
            JOIN dbo.[MEMBER] u ON u.MemberID = m.MemberID
            JOIN dbo.PACKAGE p ON p.PackageID = m.PackageID
            WHERE m.Status = 'ACTIVE'
              AND u.Status = 'ACTIVE'
              AND (@branch IS NULL OR u.BranchID = @branch)
              AND m.EndDate >= @Day AND m.EndDate < DATEADD(day, @days + 1, @Day)
              AND NOT EXISTS (
                    SELECT 1
                    FROM dbo.MEMBERSHIP x
                    JOIN dbo.INVOICE i ON i.InvoiceID = x.InvoiceID
                    WHERE x.PreviousMembershipID = m.MembershipID AND i.SettledAt IS NOT NULL)
            ORDER BY m.EndDate, m.MembershipID
            OFFSET @off ROWS FETCH NEXT @size ROWS ONLY
            OPTION (RECOMPILE);`, {
            now: [sql.DateTime2(0), nowLocal()], branch: [sql.VarChar(12), scopeBranch(p.role, p.ownBranch, p.branch)],
            days: [sql.Int, days], off: [sql.Int, (page - 1) * size], size: [sql.Int, size],
        });
        return {
            days,
            ...paged(r.recordset, page, size, x => ({
                membershipId: 'MS' + x.MembershipID, memberId: ui.member(x.MemberID), memberName: x.FullName, phone: x.PhoneNumber,
                branchId: ui.branch(x.BranchID), package: x.PackageName, packageType: x.PackageType,
                start: d2s(x.StartDate), end: d2s(x.EndDate),
            })),
        };
    });
}

// GET /api/members/inactive?branch&days  (Q7B: valid membership but no visit in N days / since it started)
async function inactiveMembers(p) {
    return timed(async () => {
        const page = pageOf(p.page), size = sizeOf(p.size);
        const days = Math.min(365, Math.max(1, parseInt(p.days, 10) || 30));
        const r = await run(null, `
            DECLARE @Day date = CONVERT(date, @now);
            DECLARE @Cut datetime2(0) = DATEADD(day, -@days, CONVERT(datetime2(0), @Day));
            SELECT COUNT_BIG(*) OVER () AS Total, m.MemberID, m.MembershipID, m.StartDate, m.EndDate, u.FullName, u.PhoneNumber,
                   u.BranchID, p.PackageName, v.LastAt
            FROM dbo.MEMBERSHIP m
            JOIN dbo.[MEMBER] u ON u.MemberID = m.MemberID
            JOIN dbo.PACKAGE p ON p.PackageID = m.PackageID
            OUTER APPLY (SELECT TOP (1) c.CheckInTime AS LastAt FROM dbo.CHECK_IN c
                         WHERE c.MemberID = m.MemberID AND c.CheckInTime < DATEADD(day, 1, CONVERT(datetime2(0), @Day))
                         ORDER BY c.CheckInTime DESC) v
            WHERE m.Status = 'ACTIVE'
              AND u.Status = 'ACTIVE'
              AND (@branch IS NULL OR u.BranchID = @branch)
              AND m.StartDate <= @Day AND m.EndDate >= @Day
              AND (v.LastAt IS NULL OR v.LastAt < @Cut OR v.LastAt < CONVERT(datetime2(0), m.StartDate))
            ORDER BY v.LastAt, m.MemberID, m.MembershipID
            OFFSET @off ROWS FETCH NEXT @size ROWS ONLY
            OPTION (RECOMPILE);`, {
            now: [sql.DateTime2(0), nowLocal()], branch: [sql.VarChar(12), scopeBranch(p.role, p.ownBranch, p.branch)],
            days: [sql.Int, days], off: [sql.Int, (page - 1) * size], size: [sql.Int, size],
        });
        return {
            days,
            ...paged(r.recordset, page, size, x => ({
                membershipId: 'MS' + x.MembershipID, memberId: ui.member(x.MemberID), memberName: x.FullName, phone: x.PhoneNumber,
                branchId: ui.branch(x.BranchID), package: x.PackageName, start: d2s(x.StartDate), end: d2s(x.EndDate),
                lastAt: x.LastAt ? dt2iso(x.LastAt) : null,
            })),
        };
    });
}

// ============================== check-ins ==============================
// GET /api/checkins?branch&from&to&result=ALLOWED|REJECTED&member&reason&page  (reason: text in a rejected scan's reason)
// ALLOWED rows come from CHECK_IN (visits), REJECTED rows from SCAN_LOG (rejected scans).
async function listCheckins(p) {
    return timed(async () => {
        const page = pageOf(p.page), size = sizeOf(p.size);
        // No dates given: the 7 days up to the latest visit or scan (demo data can end before today); for one member, all dates.
        let latest = todayLocal();
        if (!str(p.to) && !str(p.from)) {
            const m = await run(null, `SELECT CONVERT(char(10), (SELECT MAX(t) FROM (VALUES
                ((SELECT MAX(CheckInTime) FROM dbo.CHECK_IN)), ((SELECT MAX(ScanTime) FROM dbo.SCAN_LOG))) v(t)), 23) AS D`);
            if (m.recordset[0].D && m.recordset[0].D < latest) latest = m.recordset[0].D;
        }
        const oneMember = !!str(p.member) || p.role === 'Member';
        const to = day(p.to, latest), from = day(p.from, oneMember ? '2000-01-01' : addDays(to, -6));
        const result = p.result === 'REJECTED' ? 'REJECTED' : p.result === 'ALLOWED' ? 'ALLOWED' : null;
        const params = {
            branch: [sql.VarChar(12), scopeBranch(p.role, p.ownBranch, p.branch)],
            member: [sql.Int, str(p.member) ? num(p.member) : (p.role === 'Member' ? num(p.actor) : null)],
            from: [sql.DateTime2(0), new Date(from + 'T00:00:00Z')],
            to: [sql.DateTime2(0), new Date(addDays(to, 1) + 'T00:00:00Z')],
            reason: [sql.NVarChar(200), str(p.reason)],
            off: [sql.Int, (page - 1) * size], size: [sql.Int, size],
        };
        const allowed = `
            SELECT 'CI' + CONVERT(varchar(20), c.CheckInID) AS Id, c.MemberID, CAST(NULL AS varchar(80)) AS Code, c.BranchID,
                   c.Area, c.AppointmentID, c.EntryDeviceID AS Device, c.CheckInTime AS InAt, c.CheckOutTime AS OutAt,
                   'ALLOWED' AS Result, CAST(NULL AS nvarchar(400)) AS Reason
            FROM dbo.CHECK_IN c
            WHERE c.CheckInTime >= @from AND c.CheckInTime < @to
              AND (@branch IS NULL OR c.BranchID = @branch)
              AND (@member IS NULL OR c.MemberID = @member)
              AND @reason IS NULL`;
        const rejected = `
            SELECT 'SC' + CONVERT(varchar(20), l.ScanLogID) AS Id, l.MemberID, l.ScannedCode AS Code, d.BranchID,
                   d.Area, CAST(NULL AS int) AS AppointmentID, l.AccessDeviceID AS Device, l.ScanTime AS InAt,
                   CAST(NULL AS datetime2(0)) AS OutAt, 'REJECTED' AS Result, l.Reason
            FROM dbo.SCAN_LOG l
            JOIN dbo.ACCESS_DEVICE d ON d.AccessDeviceID = l.AccessDeviceID
            WHERE l.ScanTime >= @from AND l.ScanTime < @to
              AND l.Result = 'REJECTED'
              AND (@branch IS NULL OR d.BranchID = @branch)
              AND (@member IS NULL OR l.MemberID = @member)
              AND (@reason IS NULL OR l.Reason LIKE N'%' + @reason + N'%')`;
        const body = result === 'ALLOWED' ? allowed : result === 'REJECTED' ? rejected : allowed + ' UNION ALL ' + rejected;
        const r = await run(null, `
            WITH x AS (${body}), pg AS (
                SELECT COUNT_BIG(*) OVER () AS Total, * FROM x
                ORDER BY InAt DESC, Id DESC
                OFFSET @off ROWS FETCH NEXT @size ROWS ONLY
            )
            SELECT pg.*, m.FullName FROM pg LEFT JOIN dbo.[MEMBER] m ON m.MemberID = pg.MemberID
            ORDER BY pg.InAt DESC, pg.Id DESC
            OPTION (RECOMPILE);`, params);
        return {
            from, to,
            ...paged(r.recordset, page, size, c => ({
                id: c.Id,
                memberId: c.MemberID ? ui.member(c.MemberID) : c.Code || '',
                memberName: c.FullName || '',
                branchId: ui.branch(c.BranchID),
                area: c.Area === 'SPA' ? 'Spa' : c.AppointmentID ? 'PT' : 'Gym',
                device: c.Device ? 'GATE-' + c.Device : 'STAFF',
                inAt: dt2iso(c.InAt),
                outAt: dt2iso(c.OutAt),
                result: c.Result,
                reason: c.Reason || '',
            })),
        };
    });
}

// ============================== invoices ==============================
// GET /api/invoices?q&branch&from&to&member&status&page  (summary rows; money from vInvoiceMoney)
// q = invoice id (INV123 / 123), invoice code or member code (M20000). With q and no dates, all dates are searched.
async function listInvoices(p) {
    return timed(async () => {
        const page = pageOf(p.page), size = sizeOf(p.size);
        const q = str(p.q);
        const to = day(p.to, todayLocal()), from = day(p.from, q ? '2000-01-01' : addDays(to, -29));
        const qid = q && /^(inv)?\d+$/i.test(q) ? num(q) : null;
        const qmember = q && /^m\d+$/i.test(q) ? num(q) : null;
        const r = await run(null, `
            SELECT COUNT_BIG(*) OVER () AS Total, i.InvoiceID, i.InvoiceCode, i.MemberID, u.FullName, i.BranchID, i.Status,
                   i.CreatedAt, i.SettledAt, i.SalesStaffID, v.TotalAmount, v.GrossCollected, v.RefundedCash, v.NetSales
            FROM dbo.INVOICE i
            JOIN dbo.[MEMBER] u ON u.MemberID = i.MemberID
            CROSS APPLY (SELECT TotalAmount, GrossCollected, RefundedCash, NetSales FROM dbo.vInvoiceMoney v WHERE v.InvoiceID = i.InvoiceID) v
            WHERE i.CreatedAt >= @from AND i.CreatedAt < @to
              AND (@branch IS NULL OR i.BranchID = @branch)
              AND (@member IS NULL OR i.MemberID = @member)
              AND (@status IS NULL OR i.Status = @status)
              AND (@q IS NULL OR i.InvoiceID = @qid OR i.InvoiceCode = @q OR i.MemberID = @qm)
            ORDER BY i.CreatedAt DESC, i.InvoiceID DESC
            OFFSET @off ROWS FETCH NEXT @size ROWS ONLY
            OPTION (RECOMPILE);`, {
            branch: [sql.VarChar(12), p.role === 'Member' ? null : scopeBranch(p.role, p.ownBranch, p.branch)],
            member: [sql.Int, p.role === 'Member' ? num(p.actor) : str(p.member) ? num(p.member) : null],
            status: [sql.VarChar(30), str(p.status)],
            q: [sql.VarChar(60), q], qid: [sql.Int, qid], qm: [sql.Int, qmember],
            from: [sql.DateTime2(0), new Date(from + 'T00:00:00Z')],
            to: [sql.DateTime2(0), new Date(addDays(to, 1) + 'T00:00:00Z')],
            off: [sql.Int, (page - 1) * size], size: [sql.Int, size],
        });
        return {
            from, to,
            ...paged(r.recordset, page, size, i => ({
                id: ui.invoice(i.InvoiceID), code: i.InvoiceCode, memberId: ui.member(i.MemberID), memberName: i.FullName,
                branchId: ui.branch(i.BranchID), staffId: ui.staff(i.SalesStaffID), status: i.Status,
                createdAt: dt2iso(i.CreatedAt), settledAt: dt2iso(i.SettledAt) || null,
                total: n(i.TotalAmount), collected: n(i.GrossCollected), refunded: n(i.RefundedCash),
                net: i.NetSales == null ? null : n(i.NetSales),
            })),
        };
    });
}

// ============================== reports (rpt.* snapshots) ==============================
const GROUP = {
    day: 'SaleDate',
    month: 'DATEFROMPARTS(YEAR(SaleDate), MONTH(SaleDate), 1)',
    quarter: 'DATEFROMPARTS(YEAR(SaleDate), (DATEPART(quarter, SaleDate) - 1) * 3 + 1, 1)',
    year: 'DATEFROMPARTS(YEAR(SaleDate), 1, 1)',
};
const periodLabel = (group, d) => (group === 'day' ? d : group === 'month' ? d.slice(0, 7)
    : group === 'quarter' ? `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}` : d.slice(0, 4));

// GET /api/reports/revenue?branch&from&to&group=day|month|quarter|year
// Past days come from rpt.DailySalesSnapshot; today (if inside the range) is added live from vInvoiceMoney.
async function reportRevenue(p) {
    return timed(async () => {
        const today = todayLocal();
        const to = day(p.to, today), from = day(p.from, addDays(to, -6));
        const group = GROUP[p.group] ? p.group : 'day';
        const branch = scopeBranch(p.role, p.ownBranch, p.branch);
        const liveToday = from <= today && to >= today;
        const r = await run(null, `
            SELECT BranchID, ${GROUP[group]} AS Period, SUM(SettledInvoices) AS Invoices, SUM(NetSales) AS NetSales
            FROM rpt.DailySalesSnapshot
            WHERE SaleDate >= @from AND SaleDate < DATEADD(day, 1, @to)
              AND SaleDate < @today
              AND (@branch IS NULL OR BranchID = @branch)
            GROUP BY BranchID, ${GROUP[group]};
            SELECT MAX(RefreshedAt) AS RefreshedAt, MAX(SaleDate) AS LastDay FROM rpt.DailySalesSnapshot;
            IF @live = 1
                SELECT BranchID, COUNT_BIG(*) AS Invoices, SUM(NetSales) AS NetSales
                FROM dbo.vInvoiceMoney
                WHERE SettledAt >= @today AND SettledAt < DATEADD(day, 1, @today)
                  AND (@branch IS NULL OR BranchID = @branch)
                GROUP BY BranchID;`, {
            from: [sql.Date, from], to: [sql.Date, to], today: [sql.Date, today],
            branch: [sql.VarChar(12), branch], live: [sql.Bit, liveToday],
        });
        const rows = r.recordsets[0].map(x => ({
            branchId: ui.branch(x.BranchID), period: periodLabel(group, d2s(x.Period)), invoices: n(x.Invoices), net: n(x.NetSales),
        }));
        const live = liveToday ? (r.recordsets[2] || []).map(x => ({
            branchId: ui.branch(x.BranchID), period: periodLabel(group, today), invoices: n(x.Invoices), net: n(x.NetSales), live: true,
        })) : [];
        const meta = r.recordsets[1][0] || {};
        return {
            from, to, group,
            rows: [...rows, ...live].sort((a, b) => a.period.localeCompare(b.period) || a.branchId.localeCompare(b.branchId)),
            liveToday,
            todayNet: live.reduce((s, x) => s + x.net, 0),
            refreshedAt: meta.RefreshedAt ? dt2iso(meta.RefreshedAt) : null,
            lastDay: meta.LastDay ? d2s(meta.LastDay) : null,
        };
    });
}

// GET /api/reports/occupancy?branch&day  (rpt.HourlyOccupancySnapshot, else dbo.usp_OccupancyDay live)
async function reportOccupancy(p) {
    return timed(async () => {
        const d = day(p.day, todayLocal());
        const branch = scopeBranch(p.role, p.ownBranch, p.branch);
        const params = { day: [sql.Date, d], branch: [sql.VarChar(12), branch] };
        let r = await run(null, `
            SELECT BranchID, HourStart, Arrivals, PeakPeople, PeakPct, RefreshedAt
            FROM rpt.HourlyOccupancySnapshot
            WHERE HourStart >= @day AND HourStart < DATEADD(day, 1, @day)
              AND (@branch IS NULL OR BranchID = @branch)
            ORDER BY BranchID, HourStart;`, params);
        let source = 'snapshot', rows = r.recordset;
        if (!rows.length) {
            r = await run(null, 'EXEC dbo.usp_OccupancyDay @Day = @day, @BranchID = @branch;', params);
            source = 'live';
            rows = r.recordset;
        }
        const refreshed = rows.map(x => x.RefreshedAt).filter(Boolean).sort().pop();
        return {
            day: d, source,
            refreshedAt: refreshed ? dt2iso(refreshed) : null,
            rows: rows.map(x => ({
                branchId: ui.branch(x.BranchID), hour: x.HourStart.getUTCHours(), arrivals: n(x.Arrivals),
                peak: n(x.PeakPeople), peakPct: x.PeakPct == null ? null : Number(x.PeakPct),
            })),
        };
    });
}

// GET /api/reports/top-packages?branch&from&to  (Q4B net after actual refunds + Q4C units ranking per branch)
async function reportTopPackages(p) {
    return timed(async () => {
        const to = day(p.to, todayLocal()), from = day(p.from, addDays(to, -29));
        const branch = scopeBranch(p.role, p.ownBranch, p.branch);
        const r = await run(null, `
            WITH S AS (
                SELECT RefundID, SUM(Amount) Succeeded FROM dbo.REFUND_PAYMENT_ALLOCATION WHERE Status = 'SUCCESS' GROUP BY RefundID
            ), R AS (
                SELECT l.InvoiceID, l.InDetailID, l.RefundAmount, COALESCE(s.Succeeded, 0) Succeeded,
                       COALESCE(SUM(l.RefundAmount) OVER (PARTITION BY l.RefundID ORDER BY l.InDetailID, l.RefundLineID
                                                          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) Prefix
                FROM dbo.REFUND_LINE l LEFT JOIN S s ON s.RefundID = l.RefundID
            ), Actual AS (
                SELECT InvoiceID, InDetailID,
                       SUM(CASE WHEN Succeeded <= Prefix THEN 0 WHEN Succeeded - Prefix >= RefundAmount THEN RefundAmount
                                ELSE Succeeded - Prefix END) ActualRefund
                FROM R GROUP BY InvoiceID, InDetailID
            ), L AS (
                SELECT d.InvoiceID, d.InDetailID, d.Quantity,
                       d.Quantity * d.UnitPrice - d.LineDiscount - d.AllocatedOrderDiscount NetLine, COALESCE(a.ActualRefund, 0) ActualRefund
                FROM dbo.INVOICE_DETAIL d
                JOIN dbo.INVOICE i ON i.InvoiceID = d.InvoiceID
                LEFT JOIN Actual a ON a.InvoiceID = d.InvoiceID AND a.InDetailID = d.InDetailID
                WHERE i.SettledAt >= @from AND i.SettledAt < DATEADD(day, 1, @to)
                  AND (@branch IS NULL OR i.BranchID = @branch)
            ), Items AS (
                SELECT 'PACKAGE' Kind, k.PackageName Name, l.Quantity, l.NetLine - l.ActualRefund NetRevenue
                FROM L l JOIN dbo.PACKAGE_LINE p ON p.InvoiceID = l.InvoiceID AND p.InDetailID = l.InDetailID
                JOIN dbo.PACKAGE k ON k.PackageID = p.PackageID
                UNION ALL
                SELECT 'PRODUCT', x.ProductName, l.Quantity, l.NetLine - l.ActualRefund
                FROM L l JOIN dbo.PRODUCT_LINE p ON p.InvoiceID = l.InvoiceID AND p.InDetailID = l.InDetailID
                JOIN dbo.PRODUCT x ON x.ProductID = p.ProductID
            )
            SELECT TOP (10) Kind, Name, SUM(Quantity) Qty, SUM(NetRevenue) NetRevenue
            FROM Items GROUP BY Kind, Name ORDER BY NetRevenue DESC, Kind, Name;

            WITH items AS (
                SELECT i.BranchID, 'PACKAGE' Kind, k.PackageName Name, d.Quantity
                FROM dbo.INVOICE i
                JOIN dbo.INVOICE_DETAIL d ON d.InvoiceID = i.InvoiceID
                JOIN dbo.PACKAGE_LINE p ON p.InvoiceID = d.InvoiceID AND p.InDetailID = d.InDetailID
                JOIN dbo.PACKAGE k ON k.PackageID = p.PackageID
                WHERE i.SettledAt >= @from AND i.SettledAt < DATEADD(day, 1, @to) AND (@branch IS NULL OR i.BranchID = @branch)
                UNION ALL
                SELECT i.BranchID, 'PRODUCT', x.ProductName, d.Quantity
                FROM dbo.INVOICE i
                JOIN dbo.INVOICE_DETAIL d ON d.InvoiceID = i.InvoiceID
                JOIN dbo.PRODUCT_LINE p ON p.InvoiceID = d.InvoiceID AND p.InDetailID = d.InDetailID
                JOIN dbo.PRODUCT x ON x.ProductID = p.ProductID
                WHERE i.SettledAt >= @from AND i.SettledAt < DATEADD(day, 1, @to) AND (@branch IS NULL OR i.BranchID = @branch)
            ), totals AS (
                SELECT BranchID, Kind, Name, SUM(CONVERT(bigint, Quantity)) Qty FROM items GROUP BY BranchID, Kind, Name
            ), ranked AS (
                SELECT *, ROW_NUMBER() OVER (PARTITION BY BranchID, Kind ORDER BY Qty DESC, Name) Ranking FROM totals
            )
            SELECT BranchID, Kind, Name, Qty, Ranking FROM ranked WHERE Ranking <= 5 ORDER BY BranchID, Kind, Ranking;`, {
            from: [sql.Date, from], to: [sql.Date, to], branch: [sql.VarChar(12), branch],
        });
        return {
            from, to,
            top: r.recordsets[0].map(x => ({ kind: x.Kind, name: x.Name, qty: n(x.Qty), amount: n(x.NetRevenue) })),
            byBranch: r.recordsets[1].map(x => ({ branchId: ui.branch(x.BranchID), kind: x.Kind, name: x.Name, qty: n(x.Qty), rank: n(x.Ranking) })),
        };
    });
}

// GET /api/reports/tiers?branch&status  (current tier of every member, from LOYALTY_ACCOUNT)
async function reportTiers(p) {
    return timed(async () => {
        const r = await run(null, `
            SELECT t.TierName, m.Status, COUNT_BIG(*) AS N
            FROM dbo.[MEMBER] m
            JOIN dbo.LOYALTY_ACCOUNT a ON a.MemberID = m.MemberID
            JOIN dbo.TIER_RULE t ON t.TierID = a.CurrentTierID
            WHERE (@branch IS NULL OR m.BranchID = @branch)
            GROUP BY t.TierName, m.Status;`, { branch: [sql.VarChar(12), scopeBranch(p.role, p.ownBranch, p.branch)] });
        return { rows: r.recordset.map(x => ({ tier: tierCode(x.TierName), status: x.Status, count: n(x.N) })) };
    });
}

// GET /api/reports/trainers?branch&from&to&trainer  (Q8B sessions by the branch of the assignment + vTrainerCommission)
async function reportTrainers(p) {
    return timed(async () => {
        const to = day(p.to, todayLocal()), from = day(p.from, addDays(to, -29));
        const params = {
            from: [sql.DateTime2(0), new Date(from + 'T00:00:00Z')], to: [sql.DateTime2(0), new Date(addDays(to, 1) + 'T00:00:00Z')],
            branch: [sql.VarChar(12), scopeBranch(p.role, p.ownBranch, p.branch)], trainer: [sql.Int, staffOf(p.trainer)],
            pFrom: [sql.Date, from.slice(0, 8) + '01'], pTo: [sql.Date, to.slice(0, 8) + '01'],
        };
        const r = await run(null, `
            SELECT a.StaffID, a.BranchID,
                   SUM(CASE WHEN p.Status = 'COMPLETED' THEN 1 ELSE 0 END) Completed,
                   SUM(CASE WHEN p.Status = 'CANCELLED' THEN 1 ELSE 0 END) Cancelled,
                   SUM(CASE WHEN p.Status = 'NO_SHOW' THEN 1 ELSE 0 END) NoShow,
                   COUNT_BIG(r.ReviewID) Rated,
                   AVG(CONVERT(decimal(9,2), r.Rating)) AvgRating
            FROM dbo.PT_APPOINTMENT p
            JOIN dbo.PT_SLOT s ON s.SlotID = p.SlotID
            JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
            JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = c.AssignmentID
            LEFT JOIN dbo.SESSION_REVIEW r ON r.AppointmentID = p.AppointmentID AND p.Status = 'COMPLETED'
            WHERE p.Status IN ('COMPLETED', 'CANCELLED', 'NO_SHOW')
              AND s.SlotStart >= @from AND s.SlotStart < @to
              AND (@branch IS NULL OR a.BranchID = @branch)
              AND (@trainer IS NULL OR a.StaffID = @trainer)
            GROUP BY a.StaffID, a.BranchID;
            SELECT StaffID, BranchID, SUM(CommissionAmount) Commission
            FROM dbo.vTrainerCommission
            WHERE CommissionType = 'PT_TEACHING'
              AND PeriodMonth >= @pFrom AND PeriodMonth <= @pTo
              AND (@branch IS NULL OR BranchID = @branch)
              AND (@trainer IS NULL OR StaffID = @trainer)
            GROUP BY StaffID, BranchID;
            SELECT s.StaffID, s.FullName FROM dbo.STAFF s
            WHERE EXISTS (SELECT 1 FROM dbo.STAFF_ASSIGNMENT a WHERE a.StaffID = s.StaffID AND a.PositionID = 9
                          AND (@branch IS NULL OR a.BranchID = @branch));`, params);
        const key = x => x.StaffID + '|' + x.BranchID;
        const map = new Map();
        for (const x of r.recordsets[0]) map.set(key(x), { ...x, Commission: 0 });
        for (const x of r.recordsets[1]) map.set(key(x), { ...(map.get(key(x)) || { StaffID: x.StaffID, BranchID: x.BranchID }), Commission: x.Commission });
        const names = new Map(r.recordsets[2].map(s => [s.StaffID, s.FullName]));
        return {
            from, to,
            trainers: r.recordsets[2].map(s => ({ id: ui.staff(s.StaffID), name: s.FullName })),
            rows: [...map.values()].map(x => ({
                id: ui.staff(x.StaffID), name: names.get(x.StaffID) || ui.staff(x.StaffID), branchId: ui.branch(x.BranchID),
                completed: n(x.Completed), cancelled: n(x.Cancelled), noShow: n(x.NoShow), reviewCount: n(x.Rated),
                average: x.AvgRating == null ? null : Number(x.AvgRating), commission: n(x.Commission),
            })).sort((a, b) => a.id.localeCompare(b.id) || a.branchId.localeCompare(b.branchId)),
        };
    });
}

// GET /api/reports/stock?branch&product  (dbo.vAvailableStock)
async function reportStock(p) {
    return timed(async () => {
        const r = await run(null, `
            SELECT s.BranchID, s.ProductID, p.ProductName, s.QtyOnHand, s.QtyReserved, s.QtyDamaged, s.AvailableQuantity
            FROM dbo.vAvailableStock s JOIN dbo.PRODUCT p ON p.ProductID = s.ProductID
            WHERE (@branch IS NULL OR s.BranchID = @branch) AND (@product IS NULL OR s.ProductID = @product)
            ORDER BY s.BranchID, p.ProductName;`, {
            branch: [sql.VarChar(12), scopeBranch(p.role, p.ownBranch, p.branch)],
            product: [sql.Int, str(p.product) ? num(p.product) : null],
        });
        return {
            rows: r.recordset.map(x => ({
                branchId: ui.branch(x.BranchID), productId: ui.product(x.ProductID), name: x.ProductName,
                onHand: n(x.QtyOnHand), reserved: n(x.QtyReserved), damaged: n(x.QtyDamaged), available: n(x.AvailableQuantity),
            })),
        };
    });
}

// GET /api/reports/summary?branch&from&to : visits, active members, open sessions, capacity, expiring (dashboard tiles)
async function reportSummary(p) {
    return timed(async () => {
        const to = day(p.to, todayLocal()), from = day(p.from, addDays(to, -6));
        const r = await run(null, `
            DECLARE @Day date = CONVERT(date, @now);
            SELECT
                (SELECT COUNT_BIG(*) FROM dbo.CHECK_IN WHERE CheckInTime >= @from AND CheckInTime < @to
                    AND (@branch IS NULL OR BranchID = @branch)) AS Visits,
                (SELECT COUNT_BIG(*) FROM dbo.[MEMBER] WHERE Status = 'ACTIVE' AND (@branch IS NULL OR BranchID = @branch)) AS Active,
                (SELECT COUNT_BIG(*) FROM dbo.CHECK_IN WHERE CheckOutTime IS NULL AND CheckInTime >= @Day
                    AND (@branch IS NULL OR BranchID = @branch)) AS OpenNow,
                (SELECT COUNT_BIG(*) FROM dbo.MEMBERSHIP m JOIN dbo.[MEMBER] u ON u.MemberID = m.MemberID
                    WHERE m.Status = 'ACTIVE' AND u.Status = 'ACTIVE' AND (@branch IS NULL OR u.BranchID = @branch)
                      AND m.EndDate >= @Day AND m.EndDate < DATEADD(day, 8, @Day)) AS Expiring7;
            SELECT DATEPART(hour, CheckInTime) AS Hr, COUNT_BIG(*) AS N
            FROM dbo.CHECK_IN
            WHERE CheckInTime >= @from AND CheckInTime < @to AND (@branch IS NULL OR BranchID = @branch)
            GROUP BY DATEPART(hour, CheckInTime);
            SELECT BranchID, COUNT_BIG(*) AS N
            FROM dbo.CHECK_IN
            WHERE CheckInTime >= @from AND CheckInTime < @to AND (@branch IS NULL OR BranchID = @branch)
            GROUP BY BranchID;`, {
            now: [sql.DateTime2(0), nowLocal()], branch: [sql.VarChar(12), scopeBranch(p.role, p.ownBranch, p.branch)],
            from: [sql.DateTime2(0), new Date(from + 'T00:00:00Z')], to: [sql.DateTime2(0), new Date(addDays(to, 1) + 'T00:00:00Z')],
        });
        const x = r.recordsets[0][0];
        return {
            from, to, visits: n(x.Visits), active: n(x.Active), open: n(x.OpenNow), expiring: n(x.Expiring7),
            hours: r.recordsets[1].map(h => ({ hour: n(h.Hr), count: n(h.N) })),
            byBranch: r.recordsets[2].map(x => ({ branchId: ui.branch(x.BranchID), visits: n(x.N) })),
        };
    });
}

// POST /api/reports/refresh {role, day, from, to} : EXEC rpt.usp_RefreshDemoReports (Executive only)
async function refreshReports(b) {
    if (b.role !== 'Executive') throw new ApiError('Chỉ Ban giám đốc được làm mới số liệu tổng hợp', 403);
    const today = todayLocal();
    const d = day(b.day, today), from = day(b.from, today.slice(0, 4) + '-01-01'), to = day(b.to, addDays(today, 1));
    if (from >= to) throw new ApiError('Khoảng ngày không hợp lệ (từ phải trước đến)', 400);
    const t0 = performance.now();
    await run(null, 'EXEC rpt.usp_RefreshDemoReports @Day = @day, @From = @from, @To = @to;', {
        day: [sql.Date, d], from: [sql.Date, from], to: [sql.Date, to],
    });
    const r = await run(null, 'SELECT MAX(RefreshedAt) AS At FROM rpt.DailySalesSnapshot');
    return { day: d, from, to, ms: Math.round(performance.now() - t0), refreshedAt: dt2iso(r.recordset[0].At) };
}

// ============================== staff / commissions ==============================
// GET /api/staff/:id/assignments : assignment history with the HR decision of each row.
async function staffAssignments(id) {
    const staffId = num(id);
    const r = await run(null, `
        SELECT a.AssignmentID, a.StartTime, a.EndTime, a.PositionID, a.BranchID, b.BranchName,
               d.DecisionID, d.DecisionType, d.DecisionDate, d.EffectiveDate, d.Reason,
               pr.FullName AS ProposedBy, ap.FullName AS ApprovedBy
        FROM dbo.STAFF_ASSIGNMENT a
        JOIN dbo.HR_DECISION d ON d.DecisionID = a.DecisionID
        LEFT JOIN dbo.BRANCH b ON b.BranchID = a.BranchID
        LEFT JOIN dbo.STAFF pr ON pr.StaffID = d.ProposedByStaffID
        LEFT JOIN dbo.STAFF ap ON ap.StaffID = d.ApprovedByStaffID
        WHERE a.StaffID = @id
        ORDER BY a.StartTime DESC;
        SELECT EffectiveFrom, EffectiveTo, BaseSalary, Reason FROM dbo.SALARY_RECORD WHERE StaffID = @id ORDER BY EffectiveFrom DESC;`,
    { id: [sql.Int, staffId] });
    return {
        staffId: ui.staff(staffId),
        assignments: r.recordsets[0].map(a => ({
            id: 'AS' + a.AssignmentID, branchId: ui.branch(a.BranchID), branchName: a.BranchName || '',
            position: POSITION[a.PositionID] || 'Staff', start: dt2iso(a.StartTime), end: dt2iso(a.EndTime) || null,
            decisionId: 'HD' + a.DecisionID, decisionType: a.DecisionType, decisionDate: d2s(a.DecisionDate),
            effectiveDate: d2s(a.EffectiveDate), reason: a.Reason || '', proposedBy: a.ProposedBy || '', approvedBy: a.ApprovedBy || '',
        })),
        salaries: r.recordsets[1].map(s => ({
            from: d2s(s.EffectiveFrom), to: d2s(s.EffectiveTo) || null, amount: n(s.BaseSalary), reason: s.Reason || '',
        })),
    };
}

// GET /api/commissions?staff&branch&from=YYYY-MM&to=YYYY-MM&kind
// Branch = branch of the assignment the record was earned under (COMMISSION_RECORD.AssignmentID), not the current one.
async function listCommissions(p) {
    return timed(async () => {
        const month = v => (/^\d{4}-\d{2}$/.test(String(v || '')) ? v + '-01' : null);
        const staff = p.role === 'Trainer' ? num(p.actor) : staffOf(p.staff);
        const r = await run(null, `
            SELECT p.PeriodMonth, r.StaffID, s.FullName, a.BranchID, r.CommissionType,
                   COUNT_BIG(*) AS Records, SUM(CASE WHEN r.AppointmentID IS NOT NULL THEN 1 ELSE 0 END) AS Sessions,
                   SUM(r.CommissionAmount) AS Amount, MAX(p.Status) AS PeriodStatus
            FROM dbo.COMMISSION_RECORD r
            JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = r.AssignmentID
            JOIN dbo.COMMISSION_PERIOD p ON p.PeriodID = r.PeriodID
            JOIN dbo.STAFF s ON s.StaffID = r.StaffID
            WHERE (@staff IS NULL OR r.StaffID = @staff)
              AND (@branch IS NULL OR a.BranchID = @branch)
              AND (@kind IS NULL OR r.CommissionType = @kind)
              AND (@from IS NULL OR p.PeriodMonth >= @from)
              AND (@to IS NULL OR p.PeriodMonth <= @to)
            GROUP BY p.PeriodMonth, r.StaffID, s.FullName, a.BranchID, r.CommissionType
            ORDER BY p.PeriodMonth DESC, r.StaffID, a.BranchID
            OPTION (RECOMPILE);`, {
            staff: [sql.Int, staff], branch: [sql.VarChar(12), COMPANY.includes(p.role) || p.role === 'Trainer' ? branchOf(p.branch) : branchOf(p.ownBranch || p.branch)],
            kind: [sql.VarChar(30), str(p.kind)], from: [sql.Date, month(p.from)], to: [sql.Date, month(p.to)],
        });
        return {
            rows: r.recordset.map(x => ({
                period: d2s(x.PeriodMonth).slice(0, 7), staffId: ui.staff(x.StaffID), staffName: x.FullName, branchId: ui.branch(x.BranchID),
                kind: x.CommissionType, records: n(x.Records), sessions: n(x.Sessions), amount: n(x.Amount), status: x.PeriodStatus,
            })),
        };
    });
}

module.exports = {
    searchMembers, memberDetail, expiringMembers, inactiveMembers, listCheckins, listInvoices,
    reportRevenue, reportOccupancy, reportTopPackages, reportTiers, reportTrainers, reportStock, reportSummary, refreshReports,
    staffAssignments, listCommissions,
};
