// Builds the read model the React UI expects (same shape as the old mock DB),
// loaded live from SQL Server on every request.
const { sql, run, nowLocal, todayLocal, d2s, dt2iso, t2hm, ui } = require('./db');

const POSITION = {
    1: 'Executive', 2: 'HR', 3: 'Branch Manager', 4: 'Sales Manager', 5: 'PT Manager',
    6: 'Cashier Manager', 7: 'Operations Supervisor', 8: 'Sales', 9: 'Trainer',
    10: 'Cashier', 11: 'Receptionist',
};
const SERVICE = {
    GYM: ['Gym'], YOGA: ['Yoga'], PT_1_1: ['PT'], SPA_SAUNA: ['Spa', 'Sauna'], PRODUCT_STORE: ['Retail'],
};
const tierCode = name => String(name || 'Silver').toUpperCase();
const n = v => (v == null ? 0 : Number(v));
const groupBy = (rows, key) => {
    const map = new Map();
    for (const r of rows) {
        const k = r[key];
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(r);
    }
    return map;
};

// extra: member IDs the UI asked for (members picked in a search box), loaded on top of the sample.
async function memberScope(extra = []) {
    const perBranch = Number(process.env.MEMBERS_PER_BRANCH || 25);
    const r = await run(null, `
        WITH r AS (
            SELECT MemberID, ROW_NUMBER() OVER (PARTITION BY BranchID ORDER BY MemberID) AS rn
            FROM dbo.[MEMBER]
        )
        SELECT MemberID FROM r WHERE rn <= @per
        UNION SELECT MemberID FROM dbo.[MEMBER] WHERE MemberID >= 10000000
        UNION SELECT MemberID FROM dbo.INVOICE WHERE InvoiceID >= 10000000
        UNION SELECT MemberID FROM dbo.PT_APPOINTMENT WHERE AppointmentID >= 10000000
        UNION SELECT MemberID FROM dbo.CHECK_IN WHERE CheckInID >= 10000000 OR CheckOutTime IS NULL
        UNION SELECT m.MemberID FROM dbo.[MEMBER] m JOIN OPENJSON(@extra) WITH (id int '$') x ON x.id = m.MemberID;`,
        { per: [sql.Int, perBranch], extra: [sql.NVarChar(sql.MAX), JSON.stringify(extra)] });
    return JSON.stringify(r.recordset.map(x => x.MemberID));
}

// Member-scoped part of the read model (members, memberships, check-ins, invoices, loyalty).
// Used by the snapshot (sample of members) and by GET /api/members/:id (one member).
async function memberData(ids) {
    const P = { ids: [sql.NVarChar(sql.MAX), ids], now: [sql.DateTime2(0), nowLocal()] };
    const J = 'JOIN OPENJSON(@ids) WITH (id int \'$\') j ON j.id';
    const q = text => run(null, text, P).then(r => r.recordset);
    const [members, memberships, trials, checkins, invoices, lines, discounts, payments, pointTx, monthly, tierHist, lots] = await Promise.all([
        q(`SELECT m.MemberID, m.FullName, m.PhoneNumber, m.Email, m.Status, m.BranchID, m.RegisteredDate,
                  (SELECT TOP (1) c.CardID FROM dbo.MEMBER_CARD c WHERE c.MemberID = m.MemberID AND c.Status = 'ACTIVE') AS CardID,
                  a.PointsBalance, a.Spend12m, t.TierName
           FROM dbo.[MEMBER] m ${J} = m.MemberID
           LEFT JOIN dbo.LOYALTY_ACCOUNT a ON a.MemberID = m.MemberID
           LEFT JOIN dbo.TIER_RULE t ON t.TierID = a.CurrentTierID`),
        q(`SELECT s.MembershipID, s.MemberID, s.StartDate, s.OriginalEndDate, s.EndDate, s.PricePaid, s.SessionLeft,
                  s.InvoiceID, s.InDetailID, p.PackageName, p.PackageType, i.BranchID, l.PTSessions,
                  CASE
                      WHEN s.Status = 'PENDING_ACTIVE' AND s.StartDate <= CONVERT(date, @now) AND s.EndDate >= CONVERT(date, @now) THEN 'ACTIVE'
                      WHEN s.Status IN ('ACTIVE', 'PENDING_ACTIVE') AND s.EndDate < CONVERT(date, @now) THEN 'EXPIRED'
                      ELSE s.Status
                  END AS Status
           FROM dbo.MEMBERSHIP s ${J} = s.MemberID
           JOIN dbo.PACKAGE p ON p.PackageID = s.PackageID
           JOIN dbo.INVOICE i ON i.InvoiceID = s.InvoiceID
           LEFT JOIN dbo.PACKAGE_LINE l ON l.InvoiceID = s.InvoiceID AND l.InDetailID = s.InDetailID`),
        q(`SELECT t.MemberID, t.TrialNo, t.TrialDate, t.HasPT, t.Status FROM dbo.TRIAL_SESSION t ${J} = t.MemberID`),
        q(`SELECT c.CheckInID, c.MemberID, c.BranchID, c.Area, c.CheckInTime, c.CheckOutTime, c.EntryDeviceID, c.AppointmentID
           FROM dbo.CHECK_IN c ${J} = c.MemberID`),
        q(`SELECT i.*, t.TierName FROM dbo.INVOICE i ${J} = i.MemberID
           LEFT JOIN dbo.TIER_RULE t ON t.TierID = i.SnapshotTierID`),
        q(`SELECT d.*, pl.PackageID, pl.MonthDuration, pl.PTSessions, pl.UseDate, pl.StartDateRequested,
                  pk.PackageName, pk.PackageType, pr.ProductID, pd.ProductName
           FROM dbo.INVOICE_DETAIL d
           JOIN dbo.INVOICE i ON i.InvoiceID = d.InvoiceID ${J} = i.MemberID
           LEFT JOIN dbo.PACKAGE_LINE pl ON pl.InvoiceID = d.InvoiceID AND pl.InDetailID = d.InDetailID
           LEFT JOIN dbo.PACKAGE pk ON pk.PackageID = pl.PackageID
           LEFT JOIN dbo.PRODUCT_LINE pr ON pr.InvoiceID = d.InvoiceID AND pr.InDetailID = d.InDetailID
           LEFT JOIN dbo.PRODUCT pd ON pd.ProductID = pr.ProductID`),
        q(`SELECT x.InvoiceID, SUM(x.Amount) AS Fixed FROM dbo.INVOICE_DISCOUNT x
           JOIN dbo.INVOICE i ON i.InvoiceID = x.InvoiceID ${J} = i.MemberID
           WHERE x.DiscountKind = 'FIXED' GROUP BY x.InvoiceID`),
        q(`SELECT p.*, c.CashReceived, c.ChangeGiven, k.CardLast, COALESCE(k.TxnRef, v.TxnRef) AS TxnRef
           FROM dbo.PAYMENT p JOIN dbo.INVOICE i ON i.InvoiceID = p.InvoiceID ${J} = i.MemberID
           LEFT JOIN dbo.CASH_PAYMENT c ON c.PaymentID = p.PaymentID
           LEFT JOIN dbo.CARD_PAYMENT k ON k.PaymentID = p.PaymentID
           LEFT JOIN dbo.VNPAY_PAYMENT v ON v.PaymentID = p.PaymentID`),
        q(`SELECT t.TransID, a.MemberID, t.TransDate, t.TransType, t.Points, t.InvoiceID
           FROM dbo.POINT_TRANSACTION t JOIN dbo.LOYALTY_ACCOUNT a ON a.AccountID = t.AccountID ${J} = a.MemberID`),
        q(`SELECT s.MemberID, s.YearMonth, s.SpendAmount FROM dbo.MONTHLY_SPENDING s ${J} = s.MemberID`),
        q(`SELECT h.MemberID, h.HistoryNo, h.FromDate, h.Reason, t.TierName
           FROM dbo.TIER_HISTORY h ${J} = h.MemberID JOIN dbo.TIER_RULE t ON t.TierID = h.TierID
           ORDER BY h.MemberID, h.HistoryNo`),
        q(`SELECT a.MemberID, a.NextReview,
                  SUM(CASE WHEN t.ExpiresAt <= DATEADD(day, 30, @now) THEN t.PointRemaining ELSE 0 END) AS Expiring,
                  MIN(t.ExpiresAt) AS FirstExpiry
           FROM dbo.LOYALTY_ACCOUNT a ${J} = a.MemberID
           LEFT JOIN dbo.POINT_TRANSACTION t ON t.AccountID = a.AccountID AND t.Points > 0 AND t.PointRemaining > 0 AND t.ExpiresAt > @now
           GROUP BY a.MemberID, a.NextReview`),
    ]);

    // ---------------- members ----------------
    const outMembers = members.map(m => ({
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
    }));

    const outMemberships = memberships.map(s => ({
        id: 'MS' + s.MembershipID,
        memberId: ui.member(s.MemberID),
        package: s.PackageName,
        start: d2s(s.StartDate),
        end: d2s(s.EndDate),
        originalEnd: d2s(s.OriginalEndDate),
        branchId: ui.branch(s.BranchID),
        remaining: n(s.SessionLeft),
        trial: 0,
        status: s.Status,
        packageType: s.PackageType,
        invoiceId: ui.invoice(s.InvoiceID),
        lineId: 'L' + s.InDetailID,
        pricePaid: n(s.PricePaid),
        totalSessions: s.PTSessions == null ? undefined : n(s.PTSessions),
    }));

    const outTrials = trials.map(t => ({
        memberId: ui.member(t.MemberID),
        trialNo: t.TrialNo,
        hasPT: t.HasPT == null ? null : !!t.HasPT,
        status: t.Status,
        trialDate: d2s(t.TrialDate),
    }));

    const areaName = (area, apptId) => (area === 'SPA' ? 'Spa' : apptId ? 'PT' : 'Gym');
    const outCheckins = checkins.map(c => ({
        id: 'CI' + c.CheckInID,
        memberId: ui.member(c.MemberID),
        branchId: ui.branch(c.BranchID),
        area: areaName(c.Area, c.AppointmentID),
        device: c.EntryDeviceID ? 'GATE-' + c.EntryDeviceID : 'STAFF',
        inAt: dt2iso(c.CheckInTime),
        outAt: dt2iso(c.CheckOutTime),
        result: 'ALLOWED',
        reason: '',
    }));

    // ---------------- invoices / payments ----------------
    const lineMap = groupBy(lines, 'InvoiceID');
    const fixed = new Map(discounts.map(d => [d.InvoiceID, n(d.Fixed)]));
    const outInvoices = invoices.map(i => ({
        id: ui.invoice(i.InvoiceID),
        code: i.InvoiceCode,
        memberId: ui.member(i.MemberID),
        branchId: ui.branch(i.BranchID),
        staffId: ui.staff(i.SalesStaffID),
        date: d2s(i.CreatedAt),
        status: i.Status,
        effects: !!i.SettledAt,
        discount: fixed.get(i.InvoiceID) || 0,
        points: 0,
        issuedAt: dt2iso(i.IssuedAt) || undefined,
        dueAt: dt2iso(i.DueAt) || undefined,
        settledAt: dt2iso(i.SettledAt) || undefined,
        collectionClosedAt: dt2iso(i.CollectionClosedAt) || undefined,
        cancelReason: i.CancelReason || undefined,
        tierSnapshot: i.TierName ? tierCode(i.TierName) : undefined,
        tierRateSnapshot: i.TierRateSnapshot == null ? undefined : Math.round(n(i.TierRateSnapshot) * 100),
        tierMultiplierSnapshot: i.TierMultiplierSnapshot == null ? undefined : Math.round(n(i.TierMultiplierSnapshot) * 100),
        lines: (lineMap.get(i.InvoiceID) || []).sort((a, b) => a.InDetailID - b.InDetailID).map(l => ({
            id: 'L' + l.InDetailID,
            kind: l.ItemKind,
            name: l.ItemKind === 'PACKAGE' ? l.PackageName : l.ProductName,
            qty: n(l.Quantity),
            price: n(l.UnitPrice),
            discount: n(l.LineDiscount),
            productId: l.ProductID ? ui.product(l.ProductID) : undefined,
            packageType: l.PackageType || undefined,
            monthDuration: l.MonthDuration == null ? undefined : n(l.MonthDuration),
            ptSessions: l.PTSessions == null ? undefined : n(l.PTSessions),
            useDate: d2s(l.UseDate) || undefined,
            startDateRequested: d2s(l.StartDateRequested) || undefined,
            allocatedOrderDiscount: n(l.AllocatedOrderDiscount),
            allocatedPointsDiscount: n(l.AllocatedPointsDiscount),
            netCashLine: n(l.Quantity) * n(l.UnitPrice) - n(l.LineDiscount) - n(l.AllocatedOrderDiscount),
        })),
    })).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

    const outPayments = payments.map(p => ({
        id: 'PAY' + p.PaymentID,
        invoiceId: ui.invoice(p.InvoiceID),
        branchId: ui.branch(p.ProcessedBranchID),
        staffId: ui.staff(p.ProcessedByStaffID),
        method: p.Method,
        amount: n(p.Amount),
        status: p.Status,
        at: dt2iso(p.PaidAt || p.CreatedAt),
        ref: p.TxnRef || '',
        cashReceived: p.CashReceived == null ? undefined : n(p.CashReceived),
        changeGiven: p.ChangeGiven == null ? undefined : n(p.ChangeGiven),
        cardLast: p.CardLast || undefined,
        txnRef: p.TxnRef || undefined,
        createdAt: dt2iso(p.CreatedAt),
        paidAt: dt2iso(p.PaidAt) || undefined,
        failureReason: p.FailureReason || undefined,
    }));

    // ---------------- loyalty ----------------
    const outPointTx = pointTx.map(t => ({
        id: 'PT' + t.TransID,
        memberId: ui.member(t.MemberID),
        date: d2s(t.TransDate),
        kind: t.TransType,
        points: n(t.Points),
        ref: t.InvoiceID ? ui.invoice(t.InvoiceID) : '',
    }));
    const monthlyBy = groupBy(monthly, 'MemberID');
    const histBy = groupBy(tierHist, 'MemberID');
    const outLoyalty = lots.map(a => {
        const th = histBy.get(a.MemberID) || [];
        return {
            memberId: ui.member(a.MemberID),
            monthly: (monthlyBy.get(a.MemberID) || [])
                .map(x => ({ month: d2s(x.YearMonth).slice(0, 7), amount: n(x.SpendAmount) }))
                .sort((x, y) => x.month.localeCompare(y.month)),
            tierHistory: th.map((h, i) => ({
                id: 'TH' + a.MemberID + '-' + h.HistoryNo,
                date: d2s(h.FromDate),
                old: i ? tierCode(th[i - 1].TierName) : '—',
                next: tierCode(h.TierName),
                reason: h.Reason,
            })),
            expiringPoints: n(a.Expiring),
            expiryDate: d2s(a.FirstExpiry),
            nextReview: d2s(a.NextReview),
        };
    });

    return {
        members: outMembers, memberships: outMemberships, trials: outTrials, checkins: outCheckins,
        invoices: outInvoices, payments: outPayments, pointTx: outPointTx, loyaltyDetails: outLoyalty,
    };
}

async function buildSnapshot(extra = []) {
    const ids = await memberScope(extra);
    const now = nowLocal();
    const P = { ids: [sql.NVarChar(sql.MAX), ids], now: [sql.DateTime2(0), now] };

    const q = text => run(null, text, P).then(r => r.recordset);

    const [
        md, branches, services, rejects,
        staff, assignments, salaries, slots, history, schedules, outcomes,
        products, stock, receipts, ledger, commissions, reviews,
    ] = await Promise.all([
        memberData(ids),
        q(`SELECT b.BranchID, b.BranchName, b.Status, b.OpeningTime, b.ClosingTime, b.ClosureStartAt, b.PlannedReopenAt,
                  (SELECT TOP (1) c.MaxCapacity FROM dbo.BRANCH_CAPACITY c
                   WHERE c.BranchID = b.BranchID AND c.EffectiveFrom <= @now AND (c.EffectiveTo IS NULL OR c.EffectiveTo > @now)
                   ORDER BY c.EffectiveFrom DESC) AS Capacity
           FROM dbo.BRANCH b ORDER BY b.BranchID`),
        q(`SELECT BranchID, OfferedService FROM dbo.BRANCH_SERVICE`),
        q(`SELECT TOP (200) l.ScanLogID, l.MemberID, l.ScannedCode, l.ScanTime, l.Reason, d.BranchID, d.Area, l.AccessDeviceID
           FROM dbo.SCAN_LOG l JOIN dbo.ACCESS_DEVICE d ON d.AccessDeviceID = l.AccessDeviceID
           WHERE l.Result = 'REJECTED' ORDER BY l.ScanTime DESC`),
        q(`SELECT StaffID, FullName, Status FROM dbo.STAFF`),
        q(`SELECT a.AssignmentID, a.StaffID, a.PositionID, a.BranchID, a.StartTime, a.EndTime, ap.FullName AS Approver
           FROM dbo.STAFF_ASSIGNMENT a
           JOIN dbo.HR_DECISION d ON d.DecisionID = a.DecisionID
           JOIN dbo.STAFF ap ON ap.StaffID = d.ApprovedByStaffID
           ORDER BY a.StaffID, a.StartTime`),
        q(`SELECT r.StaffID, r.BaseSalary FROM dbo.SALARY_RECORD r
           WHERE r.EffectiveFrom <= @now AND (r.EffectiveTo IS NULL OR r.EffectiveTo > @now)`),
        q(`SELECT s.SlotID, s.SlotStart, s.SlotStatus, a.StaffID, a.BranchID,
                  x.AppointmentID, x.Status AS ApptStatus, x.MemberID, x.MembershipID, x.TrialNo, x.ExpiresAt,
                  (SELECT COUNT(*) FROM dbo.PT_APPOINTMENT z
                   WHERE z.SlotID = s.SlotID AND z.RescheduledFromAppointmentID IS NOT NULL) AS Resched
           FROM dbo.PT_SLOT s
           JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
           JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = c.AssignmentID
           OUTER APPLY (
               SELECT TOP (1) p.AppointmentID, p.Status, p.MemberID, p.MembershipID, p.TrialNo, p.ExpiresAt
               FROM dbo.PT_APPOINTMENT p
               WHERE p.SlotID = s.SlotID
                 AND (p.Status = 'BOOKED' OR (p.Status = 'HELD' AND p.ExpiresAt > @now))
               ORDER BY p.AppointmentID DESC
           ) x
           WHERE s.SlotStart >= DATEADD(day, -400, @now)`),
        q(`SELECT p.SlotID, h.AppointmentID, h.HistoryNo, h.OldStatus, h.NewStatus, h.ChangedAt, h.ActorType,
                  h.Note, h.ActorStaffID, h.ActorMemberID, p.MemberID
           FROM dbo.APPOINTMENT_HISTORY h JOIN dbo.PT_APPOINTMENT p ON p.AppointmentID = h.AppointmentID
           ORDER BY p.SlotID, h.ChangedAt, h.AppointmentID, h.HistoryNo`),
        q(`SELECT c.CoachScheduleID, c.ShiftDate, c.StartTime, c.EndTime, c.Status, a.StaffID, a.BranchID
           FROM dbo.COACH_SCHEDULE c JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = c.AssignmentID`),
        q(`SELECT p.AppointmentID, p.SlotID, p.MemberID, p.Status, p.CancelReason, s.SlotStart, a.StaffID, a.BranchID, r.Rating
           FROM dbo.PT_APPOINTMENT p
           JOIN dbo.PT_SLOT s ON s.SlotID = p.SlotID
           JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
           JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = c.AssignmentID
           LEFT JOIN dbo.SESSION_REVIEW r ON r.AppointmentID = p.AppointmentID
           WHERE p.Status IN ('COMPLETED', 'CANCELLED', 'NO_SHOW')`),
        q(`SELECT ProductID, ProductName, ProductCode, Price, Category FROM dbo.PRODUCT`),
        q(`SELECT StockID, BranchID, ProductID, QtyOnHand, QtyReserved, QtyDamaged FROM dbo.STOCK`),
        q(`SELECT r.ReceiptID, r.Quantity, r.Status, r.CreatedAt, r.CreatedByStaffID, r.ApprovedByStaffID, s.BranchID, s.ProductID
           FROM dbo.STOCK_RECEIPT r JOIN dbo.STOCK s ON s.StockID = r.StockID`),
        q(`SELECT l.LedgerID, l.TransactionType, l.QuantityChange, l.SourceEntity, l.SourceRecordKey, l.CreatedAt, s.BranchID, s.ProductID
           FROM dbo.STOCK_LEDGER l JOIN dbo.STOCK s ON s.StockID = l.StockID`),
        q(`SELECT r.CommissionID, r.StaffID, r.AssignmentID, r.CommissionType, r.CommissionAmount, r.AppointmentID, r.InvoiceID,
                  a.BranchID, p.PeriodMonth, p.Status AS PeriodStatus
           FROM dbo.COMMISSION_RECORD r
           JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = r.AssignmentID
           JOIN dbo.COMMISSION_PERIOD p ON p.PeriodID = r.PeriodID`),
        q(`SELECT * FROM dbo.MANUAL_REVIEW_PAYMENT`),
    ]);

    // Package list prices (PACKAGE.ListPrice): the invoice screen shows these instead of its built-in catalog.
    const packageRows = await q(`SELECT PackageName, ListPrice FROM dbo.PACKAGE WHERE Status = 'ACTIVE'`);

    // ---------------- branches ----------------
    const svc = groupBy(services, 'BranchID');
    const outBranches = branches.map(b => ({
        id: ui.branch(b.BranchID),
        name: b.BranchName,
        capacity: n(b.Capacity),
        services: [...new Set((svc.get(b.BranchID) || []).flatMap(s => SERVICE[s.OfferedService] || []))],
        status: b.Status,
        openingTime: t2hm(b.OpeningTime),
        closingTime: t2hm(b.ClosingTime),
        closureStartAt: b.ClosureStartAt ? dt2iso(b.ClosureStartAt) : undefined,
        plannedReopenAt: b.PlannedReopenAt ? dt2iso(b.PlannedReopenAt) : undefined,
    }));

    const outCheckins = [
        ...md.checkins,
        ...rejects.map(r => ({
            id: 'SC' + r.ScanLogID,
            memberId: r.MemberID ? ui.member(r.MemberID) : r.ScannedCode,
            branchId: ui.branch(r.BranchID),
            area: r.Area === 'SPA' ? 'Spa' : 'Gym',
            device: 'GATE-' + r.AccessDeviceID,
            inAt: dt2iso(r.ScanTime),
            outAt: '',
            result: 'REJECTED',
            reason: r.Reason || '',
        })),
    ].sort((a, b) => b.inAt.localeCompare(a.inAt));

    // ---------------- staff ----------------
    const asg = groupBy(assignments, 'StaffID');
    const sal = new Map(salaries.map(s => [s.StaffID, n(s.BaseSalary)]));
    const outStaff = staff.map(s => {
        const list = asg.get(s.StaffID) || [];
        const current = [...list].reverse().find(a => !a.EndTime || a.EndTime > now) || list[list.length - 1];
        return {
            id: ui.staff(s.StaffID),
            name: s.FullName,
            position: current ? POSITION[current.PositionID] || 'Staff' : 'Staff',
            branchId: current && current.BranchID ? ui.branch(current.BranchID) : '',
            status: s.Status,
            salary: sal.get(s.StaffID) || 0,
            leave: 'NONE',
            assignments: list.map(a => ({
                id: 'AS' + a.AssignmentID,
                branchId: ui.branch(a.BranchID),
                position: POSITION[a.PositionID] || 'Staff',
                start: d2s(a.StartTime),
                end: d2s(a.EndTime),
                approver: a.Approver,
            })),
        };
    });

    // ---------------- PT ----------------
    const hist = groupBy(history, 'SlotID');
    const actorOf = h => (h.ActorType === 'MEMBER' ? ui.member(h.ActorMemberID)
        : h.ActorType === 'STAFF' ? ui.staff(h.ActorStaffID) : 'SYSTEM');
    const outSlots = slots.map(s => ({
        id: ui.slot(s.SlotID),
        trainerId: ui.staff(s.StaffID),
        branchId: ui.branch(s.BranchID),
        date: d2s(s.SlotStart),
        time: t2hm(s.SlotStart),
        status: s.ApptStatus === 'BOOKED' ? 'BOOKED' : s.ApptStatus === 'HELD' ? 'HELD' : 'AVAILABLE',
        memberId: s.MemberID ? ui.member(s.MemberID) : undefined,
        source: s.AppointmentID ? (s.TrialNo ? 'Trial' : 'Membership') : undefined,
        membershipId: s.MembershipID ? 'MS' + s.MembershipID : undefined,
        trialNo: s.TrialNo || undefined,
        rescheduleCount: n(s.Resched),
        expires: s.ApptStatus === 'HELD' && s.ExpiresAt ? Date.parse(dt2iso(s.ExpiresAt)) : undefined,
        history: (hist.get(s.SlotID) || []).map(h => ({
            memberId: ui.member(h.MemberID),
            actor: actorOf(h),
            at: dt2iso(h.ChangedAt),
            from: h.OldStatus || 'AVAILABLE',
            to: h.NewStatus,
            reason: h.Note || '',
        })),
    }));
    const outSchedules = schedules.map(c => ({
        id: 'CS' + c.CoachScheduleID,
        trainerId: ui.staff(c.StaffID),
        branchId: ui.branch(c.BranchID),
        date: d2s(c.ShiftDate),
        startTime: t2hm(c.StartTime),
        endTime: t2hm(c.EndTime),
        status: c.Status === 'ACTIVE' ? 'ACTIVE' : 'CANCELLED',
    }));
    const outOutcomes = outcomes.map(o => ({
        id: 'AP' + o.AppointmentID,
        slotId: ui.slot(o.SlotID),
        memberId: ui.member(o.MemberID),
        trainerId: ui.staff(o.StaffID),
        branchId: ui.branch(o.BranchID),
        date: d2s(o.SlotStart),
        status: o.Status,
        rating: o.Rating == null ? undefined : n(o.Rating),
        reason: o.CancelReason || undefined,
    }));

    // ---------------- inventory ----------------
    const outProducts = products.map(p => ({
        id: ui.product(p.ProductID), name: p.ProductName, sku: p.ProductCode, price: n(p.Price), category: p.Category,
    }));
    const outStock = stock.map(s => ({
        productId: ui.product(s.ProductID),
        branchId: ui.branch(s.BranchID),
        onHand: n(s.QtyOnHand),
        reserved: n(s.QtyReserved),
        damaged: n(s.QtyDamaged),
    }));
    const outDocs = receipts.map(r => ({
        id: 'RC' + r.ReceiptID,
        type: 'RECEIPT',
        productId: ui.product(r.ProductID),
        qty: n(r.Quantity),
        source: '',
        dest: ui.branch(r.BranchID),
        reason: 'Nhập kho',
        status: r.Status,
        requester: ui.staff(r.CreatedByStaffID),
        approver: r.ApprovedByStaffID ? ui.staff(r.ApprovedByStaffID) : '',
        date: d2s(r.CreatedAt),
    })).sort((a, b) => b.date.localeCompare(a.date));
    const outLedger = ledger.map(l => ({
        id: 'LG' + l.LedgerID,
        docId: l.SourceEntity === 'STOCK_RECEIPT' ? 'RC' + l.SourceRecordKey : l.SourceRecordKey,
        productId: ui.product(l.ProductID),
        branchId: ui.branch(l.BranchID),
        delta: n(l.QuantityChange),
        date: d2s(l.CreatedAt),
        reason: l.SourceEntity,
        transactionType: l.TransactionType,
    })).sort((a, b) => b.date.localeCompare(a.date));

    const outCommissions = commissions.map(c => ({
        id: 'CM' + c.CommissionID,
        staffId: ui.staff(c.StaffID),
        branchId: ui.branch(c.BranchID),
        assignmentId: 'AS' + c.AssignmentID,
        kind: c.CommissionType,
        period: d2s(c.PeriodMonth).slice(0, 7),
        amount: n(c.CommissionAmount),
        ref: c.AppointmentID ? 'AP' + c.AppointmentID : ui.invoice(c.InvoiceID),
        status: c.PeriodStatus,
    }));

    const outReviews = reviews.map(r => ({
        transRefId: r.TransRefID,
        provider: r.Provider === 'VNPAY' ? 'VNPAY' : 'POS',
        amount: n(r.Amount),
        receivedAt: dt2iso(r.ReceivedAt),
        reason: r.Reason || '',
        invoiceId: r.InvoiceID ? ui.invoice(r.InvoiceID) : undefined,
        status: r.Status,
        evidenceUrl: r.EvidenceUrl || undefined,
        reviewedAt: dt2iso(r.ReviewedAt) || undefined,
        reviewedBy: r.ReviewedByStaffID ? ui.staff(r.ReviewedByStaffID) : undefined,
        resolutionType: r.ResolutionType || undefined,
        resolutionNote: r.ResolutionNote || undefined,
        resolvedAt: dt2iso(r.ResolvedAt) || undefined,
    }));

    return {
        branches: outBranches,
        members: md.members,
        memberships: md.memberships,
        checkins: outCheckins,
        slots: outSlots,
        invoices: md.invoices,
        payments: md.payments,
        pointTx: md.pointTx,
        loyaltyDetails: md.loyaltyDetails,
        staff: outStaff,
        products: outProducts,
        stock: outStock,
        stockDocs: outDocs,
        ledger: outLedger,
        commissions: outCommissions,
        trials: md.trials,
        coachSchedules: outSchedules,
        ptOutcomes: outOutcomes,
        manualReviews: outReviews,
        packagePrices: Object.fromEntries(packageRows.map(p => [p.PackageName, n(p.ListPrice)])),
    };
}

module.exports = { buildSnapshot, memberData, POSITION, tierCode };
