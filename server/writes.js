// Write operations. Each function runs in ONE SQL transaction; any failure rolls everything back.
// SQL constraints and the 02B triggers stay active and are the final guard.
const crypto = require('crypto');
const {
    sql, withTx, ApiError, nowLocal, todayLocal, isoToLocalDate, addMonthsEnd, addDays, num, ui, db,
} = require('./db');

const I = v => [sql.Int, v];
const S = (v, len = 160) => [sql.VarChar(len), v];
const NS = (v, len = 500) => [sql.NVarChar(len), v];
const DT = v => [sql.DateTime2(0), v];
const D = v => [sql.Date, v];
const M = v => [sql.Decimal(19, 0), v];
const P2 = v => [sql.Decimal(19, 2), v];
const one = r => r.recordset[0];
const uuid = () => crypto.randomUUID();

// Actor string from the UI: 'M0001' (member) or 'S110' (staff)
function actorParams(actor) {
    const id = num(actor);
    if (String(actor || '').startsWith('M')) return { type: 'MEMBER', staff: null, member: id };
    if (String(actor || '').startsWith('S') && id) return { type: 'STAFF', staff: id, member: null };
    return { type: 'SYSTEM', staff: null, member: null };
}

// =====================================================================================
// MEMBERS
// =====================================================================================
async function createMember(p) {
    const name = String(p.name || '').trim();
    const phone = String(p.phone || '').trim();
    const nationalId = String(p.nationalId || '').trim();
    const branch = db.branch(p.branchId);
    if (!name || !/^\d{9,11}$/.test(phone)) throw new ApiError('Tên bắt buộc; số điện thoại 9–11 chữ số');
    if (!/^\d{12}$/.test(nationalId)) throw new ApiError('CCCD phải gồm đúng 12 chữ số');
    if (!['M', 'F', 'OTHER'].includes(p.gender)) throw new ApiError('Chọn giới tính');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dob || '')) throw new ApiError('Ngày sinh không hợp lệ');
    const staffId = num(p.actor);
    if (!staffId) throw new ApiError('Cần đăng nhập vai trò nhân viên để tạo hội viên');
    const now = nowLocal();
    return withTx(async q => {
        if (one(await q('SELECT COUNT(*) n FROM dbo.[MEMBER] WHERE PhoneNumber = @p', { p: S(phone, 20) })).n)
            throw new ApiError('Số điện thoại đã tồn tại');
        if (one(await q('SELECT COUNT(*) n FROM dbo.[MEMBER] WHERE NationalID = @c', { c: S(nationalId, 12) })).n)
            throw new ApiError('CCCD đã tồn tại (BR057)');
        const r = await q(`
            DECLARE @id int = NEXT VALUE FOR dbo.SEQ_MEMBER;
            INSERT dbo.[MEMBER](MemberID, FullName, PhoneNumber, Email, NationalID, Gender, DoB,
                                RegisteredDate, Status, BranchID, RegisteredByStaffID)
            VALUES (@id, @name, @phone, NULLIF(@email, ''), @cccd, @gender, @dob,
                    CONVERT(date, @now), 'ACTIVE', @branch, @staff);
            INSERT dbo.MEMBER_CARD(CardID, CardType, IssuedDate, Status, MemberID)
            VALUES (CONCAT('CARD-', @id), 'QR', CONVERT(date, @now), 'ACTIVE', @id);
            INSERT dbo.TRIAL_SESSION(MemberID, TrialNo, Status) VALUES (@id, 1, 'UNUSED'), (@id, 2, 'UNUSED');
            INSERT dbo.LOYALTY_ACCOUNT(PointsBalance, Spend12m, TierSince, NextReview, MemberID, CurrentTierID)
            VALUES (0, 0, @now, DATEADD(month, 1, DATEFROMPARTS(YEAR(@now), MONTH(@now), 1)), @id, 1);
            INSERT dbo.TIER_HISTORY(MemberID, HistoryNo, FromDate, ToDate, Reason, Spend12mSnapshot, TierID, InvoiceID)
            VALUES (@id, 1, @now, NULL, N'INITIAL', 0, 1, NULL);
            SELECT @id AS MemberID;`, {
            name: NS(name, 150), phone: S(phone, 20), email: S(String(p.email || '').trim(), 254),
            cccd: S(nationalId, 12), gender: S(p.gender, 40), dob: D(p.dob), now: DT(now),
            branch: S(branch, 12), staff: I(staffId),
        });
        return { id: ui.member(one(r).MemberID) };
    });
}

async function updateMember(idText, p) {
    const id = num(idText);
    const name = String(p.name || '').trim();
    const phone = String(p.phone || '').trim();
    if (!name || !/^\d{9,11}$/.test(phone)) throw new ApiError('Tên và số điện thoại hợp lệ là bắt buộc');
    return withTx(async q => {
        if (one(await q('SELECT COUNT(*) n FROM dbo.[MEMBER] WHERE PhoneNumber = @p AND MemberID <> @id',
            { p: S(phone, 20), id: I(id) })).n) throw new ApiError('Số điện thoại đã tồn tại');
        const r = await q(`
            UPDATE dbo.[MEMBER]
            SET FullName = @name, PhoneNumber = @phone, Email = NULLIF(@email, ''), BranchID = @branch
            WHERE MemberID = @id;`, {
            id: I(id), name: NS(name, 150), phone: S(phone, 20),
            email: S(String(p.email || '').trim(), 254), branch: S(db.branch(p.branchId), 12),
        });
        if (!r.rowsAffected[r.rowsAffected.length - 1]) throw new ApiError('Không tìm thấy hội viên', 404);
        return { id: ui.member(id) };
    });
}

// =====================================================================================
// CHECK-IN / CHECK-OUT
// =====================================================================================
const AREA = { Gym: 'TRAINING', Yoga: 'TRAINING', GroupX: 'TRAINING', PT: 'TRAINING', Spa: 'SPA', Sauna: 'SPA' };
const SERVICE_OF_AREA = { Gym: 'GYM', Yoga: 'YOGA', GroupX: 'GYM', PT: 'PT_1_1', Spa: 'SPA_SAUNA', Sauna: 'SPA_SAUNA' };

async function scan(p) {
    const code = String(p.code || '').trim().toUpperCase();
    const uiArea = p.area || 'Gym';
    const area = AREA[uiArea] || 'TRAINING';
    const branch = db.branch(p.branchId);
    const now = nowLocal();
    const today = todayLocal();
    const allowAfterHours = process.env.ALLOW_AFTER_HOURS === 'true';

    return withTx(async q => {
        const device = one(await q(`
            SELECT TOP (1) AccessDeviceID FROM dbo.ACCESS_DEVICE
            WHERE BranchID = @b AND Area = @a AND Status = 'ACTIVE' AND Direction IN ('IN', 'BOTH')
            ORDER BY AccessDeviceID`, { b: S(branch, 12), a: S(area, 40) }));
        if (!device) throw new ApiError(`Chi nhánh chưa có thiết bị quét khu ${area}`);

        // Resolve member by member code (M0001) or card id (CARD-1)
        const memberId = /^M\d+$/.test(code) ? num(code) : null;
        const who = one(await q(`
            SELECT TOP (1) m.MemberID, m.Status, c.CardID
            FROM dbo.[MEMBER] m
            LEFT JOIN dbo.MEMBER_CARD c ON c.MemberID = m.MemberID AND c.Status = 'ACTIVE'
            WHERE (@mid IS NOT NULL AND m.MemberID = @mid) OR c.CardID = @code`,
        { mid: I(memberId), code: S(code, 40) }));

        // BR110: a session left open from an earlier day is closed automatically at that day's closing time
        // (same rule as check-out). Otherwise it would block anti-passback / UX_CheckIn_Open forever.
        if (who) {
            await q(`
                UPDATE c SET CheckOutTime = CASE WHEN x.T > c.CheckInTime THEN x.T ELSE c.CheckInTime END,
                             CloseType = 'AUTO', ExitDeviceID = c.EntryDeviceID
                FROM dbo.CHECK_IN c
                JOIN dbo.BRANCH br ON br.BranchID = c.BranchID
                CROSS APPLY (SELECT DATEADD(second, DATEDIFF(second, CAST('00:00:00' AS time), br.ClosingTime),
                                            CAST(CAST(c.CheckInTime AS date) AS datetime2(0))) AS T) x
                WHERE c.MemberID = @m AND c.CheckOutTime IS NULL AND c.CheckInTime < CONVERT(date, @now)`,
            { m: I(who.MemberID), now: DT(now) });
        }

        const b = one(await q(`
            SELECT b.Status, b.OpeningTime, b.ClosingTime, b.ClosureStartAt, b.PlannedReopenAt,
                   (SELECT TOP (1) MaxCapacity FROM dbo.BRANCH_CAPACITY c
                    WHERE c.BranchID = b.BranchID AND c.EffectiveFrom <= @now AND (c.EffectiveTo IS NULL OR c.EffectiveTo > @now)
                    ORDER BY c.EffectiveFrom DESC) AS Cap,
                   -- only sessions opened today: a session left open from an earlier day is not a person inside now
                   (SELECT COUNT(*) FROM dbo.CHECK_IN WHERE BranchID = b.BranchID AND CheckOutTime IS NULL
                      AND CheckInTime >= CONVERT(date, @now)) AS OpenCount,
                   (SELECT COUNT(*) FROM dbo.BRANCH_SERVICE s WHERE s.BranchID = b.BranchID AND s.OfferedService = @svc) AS HasService
            FROM dbo.BRANCH b WHERE b.BranchID = @b`,
        { b: S(branch, 12), now: DT(now), svc: S(SERVICE_OF_AREA[uiArea] || 'GYM', 40) }));

        const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
        const hm = t => t.getUTCHours() * 60 + t.getUTCMinutes();
        let reason = '';
        let entitlement = null; // { membershipId } | { trialNo } | { membershipId, appointmentId }

        if (!who) reason = 'Thẻ không hợp lệ';
        else if (who.Status !== 'ACTIVE') reason = 'Hội viên không ACTIVE';
        else if (!b || b.Status !== 'ACTIVE' || (b.ClosureStartAt && now >= b.ClosureStartAt && now < b.PlannedReopenAt)) reason = 'Chi nhánh không hoạt động';
        else if (!allowAfterHours && (minutes < hm(b.OpeningTime) || minutes >= hm(b.ClosingTime))) reason = 'Ngoài giờ mở cửa';
        else if (!b.HasService) reason = 'Chi nhánh không cung cấp dịch vụ';
        else if (one(await q(`SELECT COUNT(*) n FROM dbo.CHECK_IN WHERE MemberID = @m AND Area = @a AND CheckOutTime IS NULL
                         AND CheckInTime >= CONVERT(date, @now)`,
            { m: I(who.MemberID), a: S(area, 40), now: DT(now) })).n) reason = 'ANTI_PASSBACK · Phiên cùng khu vực đang mở';
        else if (b.Cap != null && b.OpenCount >= b.Cap) reason = 'Chi nhánh đã đủ sức chứa';

        if (!reason) {
            // 1) PT appointment booked now at this branch (30 min before .. 15 min after start)
            const pt = area === 'TRAINING' ? one(await q(`
                SELECT TOP (1) p.AppointmentID, p.MembershipID, p.TrialNo
                FROM dbo.PT_APPOINTMENT p
                JOIN dbo.PT_SLOT s ON s.SlotID = p.SlotID
                JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
                JOIN dbo.STAFF_ASSIGNMENT a ON a.AssignmentID = c.AssignmentID
                WHERE p.MemberID = @m AND p.Status = 'BOOKED' AND a.BranchID = @b
                  AND @now >= DATEADD(minute, -30, s.SlotStart) AND @now <= DATEADD(minute, 15, s.SlotStart)
                ORDER BY s.SlotStart`, { m: I(who.MemberID), b: S(branch, 12), now: DT(now) })) : null;
            // 2) ordinary gym / yoga / spa membership valid today
            const types = area === 'SPA' ? ['SPA_SINGLE'] : uiArea === 'Yoga' ? ['YOGA'] : ['GYM', 'YOGA'];
            const ms = one(await q(`
                SELECT TOP (1) s.MembershipID
                FROM dbo.MEMBERSHIP s JOIN dbo.PACKAGE k ON k.PackageID = s.PackageID
                WHERE s.MemberID = @m AND s.Status IN ('ACTIVE', 'PENDING_ACTIVE')
                  AND s.StartDate <= @d AND s.EndDate >= @d
                  AND k.PackageType IN (SELECT value FROM STRING_SPLIT(@types, ','))
                ORDER BY s.EndDate, s.MembershipID`,
            { m: I(who.MemberID), d: D(today), types: S(types.join(','), 100) }));

            if (uiArea === 'PT' && !pt) reason = 'Không có lịch PT đã đặt trong khung giờ này';
            else if (pt) {
                const anyMs = pt.MembershipID || (ms && ms.MembershipID);
                entitlement = anyMs ? { membershipId: anyMs, appointmentId: pt.AppointmentID }
                    : { trialNo: pt.TrialNo, appointmentId: pt.AppointmentID };
            } else if (ms) entitlement = { membershipId: ms.MembershipID };
            else if (area === 'TRAINING') {
                const trial = one(await q(`
                    SELECT TOP (1) TrialNo FROM dbo.TRIAL_SESSION
                    WHERE MemberID = @m AND Status = 'UNUSED' AND (HasPT IS NULL OR HasPT = 0)
                    ORDER BY TrialNo`, { m: I(who.MemberID) }));
                if (trial) entitlement = { trialNo: trial.TrialNo };
            }
            if (!reason && !entitlement) reason = 'Không có nguồn quyền hợp lệ cho khu vực / lịch PT';
            if (!reason && !allowAfterHours && !entitlement.appointmentId && minutes > hm(b.ClosingTime) - 60)
                reason = 'Qua giờ cuối nhận vào (BR007 · 21:00 mặc định)';
        }

        const eventKey = 'WEB:' + uuid();
        if (reason) {
            const r = await q(`
                INSERT dbo.SCAN_LOG(DeviceEventKey, ScanTime, Direction, ScannedCode, Result, Reason, AccessDeviceID, MemberID, CardID)
                OUTPUT inserted.ScanLogID
                VALUES (@k, @now, 'IN', @code, 'REJECTED', @reason, @dev, @m, @card);`, {
                k: S(eventKey), now: DT(now), code: S(code || 'EMPTY'), reason: NS(reason),
                dev: I(device.AccessDeviceID), m: I(who ? who.MemberID : null), card: S(who ? who.CardID : null, 40),
            });
            return { id: 'SC' + one(r).ScanLogID, result: 'REJECTED', reason };
        }

        // A spa ticket (SPA_SINGLE) is single use: mark it USED so it cannot open a second session.
        if (area === 'SPA' && entitlement.membershipId) {
            await q(`UPDATE dbo.MEMBERSHIP SET Status = 'USED', UsedDate = CONVERT(date, @now) WHERE MembershipID = @ms`,
                { ms: I(entitlement.membershipId), now: DT(now) });
        }
        if (entitlement.trialNo && !entitlement.appointmentId) {
            await q(`UPDATE dbo.TRIAL_SESSION SET Status = 'USED', HasPT = 0, TrialDate = CONVERT(date, @now)
                     WHERE MemberID = @m AND TrialNo = @t`, { m: I(who.MemberID), t: I(entitlement.trialNo), now: DT(now) });
        }
        const r = await q(`
            DECLARE @id int = NEXT VALUE FOR dbo.SEQ_CHECK_IN;
            INSERT dbo.CHECK_IN(CheckInID, Area, CheckInTime, MemberID, BranchID, CardID, EntryDeviceID,
                                OpenedByStaffID, MembershipID, TrialNo, AppointmentID)
            VALUES (@id, @area, @now, @m, @b, @card, @dev, @staff, @ms, @trial, @appt);
            INSERT dbo.SCAN_LOG(DeviceEventKey, ScanTime, Direction, ScannedCode, Result, AccessDeviceID, MemberID, CardID, CheckInID)
            VALUES (@k, @now, 'IN', @code, 'SUCCESS', @dev, @m, @card, @id);
            SELECT @id AS CheckInID;`, {
            area: S(area, 40), now: DT(now), m: I(who.MemberID), b: S(branch, 12), card: S(who.CardID, 40),
            dev: I(device.AccessDeviceID), staff: I(String(p.actor || '').startsWith('S') ? num(p.actor) : null),
            ms: I(entitlement.membershipId || null), trial: I(entitlement.membershipId ? null : entitlement.trialNo || null),
            appt: I(entitlement.appointmentId || null), k: S(eventKey), code: S(code),
        });
        return { id: 'CI' + one(r).CheckInID, result: 'ALLOWED', reason: '' };
    });
}

async function checkout(idText) {
    const id = num(idText);
    if (!String(idText).startsWith('CI')) throw new ApiError('Phiên không còn mở');
    const now = nowLocal();
    return withTx(async q => {
        const c = one(await q(`
            SELECT c.CheckInID, c.CheckInTime, c.EntryDeviceID, c.MemberID, c.CardID, b.ClosingTime
            FROM dbo.CHECK_IN c JOIN dbo.BRANCH b ON b.BranchID = c.BranchID
            WHERE c.CheckInID = @id AND c.CheckOutTime IS NULL`, { id: I(id) }));
        if (!c) throw new ApiError('Phiên không còn mở');
        // A session left open from a previous day is closed at that day's closing time (BR110: no cross-midnight).
        const sameDay = c.CheckInTime.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
        let outAt = now;
        let closeType = 'SCAN_OUT';
        if (!sameDay) {
            outAt = new Date(c.CheckInTime.toISOString().slice(0, 10) + 'T' + c.ClosingTime.toISOString().slice(11, 19) + 'Z');
            closeType = 'AUTO';
        }
        if (outAt < c.CheckInTime) outAt = c.CheckInTime;
        await q(`
            UPDATE dbo.CHECK_IN SET CheckOutTime = @t, CloseType = @ct, ExitDeviceID = EntryDeviceID
            WHERE CheckInID = @id AND CheckOutTime IS NULL;
            INSERT dbo.SCAN_LOG(DeviceEventKey, ScanTime, Direction, ScannedCode, Result, AccessDeviceID, MemberID, CardID, CheckInID)
            VALUES (@k, @t, 'OUT', COALESCE(@card, 'STAFF'), 'SUCCESS', @dev, @m, @card, @id);`, {
            id: I(id), t: DT(outAt), ct: S(closeType, 40), k: S('WEB:' + uuid()), card: S(c.CardID, 40),
            dev: I(c.EntryDeviceID), m: I(c.MemberID),
        });
        return { id: 'CI' + id };
    });
}

// =====================================================================================
// PT BOOKING (membership source). Hold uses dbo.usp_DemoHoldPT from 07_PT_Concurrency_Setup.sql
// =====================================================================================
async function ptHold(slotText, p) {
    if (p.source && p.source !== 'Membership')
        throw new ApiError('SQL Server hiện chỉ hỗ trợ đặt PT bằng gói PT đã mua (Membership), chưa hỗ trợ lượt Trial');
    const slotId = num(slotText);
    const memberId = num(p.member);
    const now = nowLocal();
    return withTx(async q => {
        const slot = one(await q('SELECT SlotStart FROM dbo.PT_SLOT WHERE SlotID = @s', { s: I(slotId) }));
        if (!slot) throw new ApiError('Slot không tồn tại', 404);
        const ms = one(await q(`
            SELECT TOP (1) s.MembershipID
            FROM dbo.MEMBERSHIP s
            JOIN dbo.PACKAGE k ON k.PackageID = s.PackageID
            JOIN dbo.PACKAGE_LINE l ON l.InvoiceID = s.InvoiceID AND l.InDetailID = s.InDetailID
            WHERE s.MemberID = @m AND s.Status IN ('ACTIVE', 'PENDING_ACTIVE')
              AND k.PackageType IN ('PT_TERM', 'PT_SINGLE')
              AND CONVERT(date, @start) BETWEEN s.StartDate AND s.EndDate
              AND (k.PackageType <> 'PT_SINGLE' OR l.UseDate = CONVERT(date, @start))
              AND s.SessionLeft > (SELECT COUNT(*) FROM dbo.PT_APPOINTMENT a
                                   WHERE a.MembershipID = s.MembershipID
                                     AND (a.Status = 'BOOKED' OR (a.Status = 'HELD' AND a.ExpiresAt > @now)))
            ORDER BY s.EndDate, s.MembershipID`, { m: I(memberId), start: DT(slot.SlotStart), now: DT(now) }));
        if (!ms) throw new ApiError('BR121: hội viên không có gói PT còn buổi, còn hạn đúng ngày của slot. Hãy bán gói PT trước (Hóa đơn).');
        const r = await q(`
            EXEC dbo.usp_DemoHoldPT @MemberID = @m, @MembershipID = @ms, @SlotID = @s, @RequestKey = @key, @Now = @now;`, {
            m: I(memberId), ms: I(ms.MembershipID), s: I(slotId), key: S(uuid(), 100), now: DT(now),
        });
        return { id: ui.slot(slotId), appointmentId: one(r) ? one(r).AppointmentID : null };
    });
}

async function ptConfirm(slotText, p) {
    const slotId = num(slotText);
    const now = nowLocal();
    const a = actorParams(p.actor);
    return withTx(async q => {
        const appt = one(await q(`
            SELECT TOP (1) AppointmentID, MemberID FROM dbo.PT_APPOINTMENT WITH (UPDLOCK, HOLDLOCK)
            WHERE SlotID = @s AND Status = 'HELD' AND ExpiresAt > @now ORDER BY AppointmentID DESC`,
        { s: I(slotId), now: DT(now) }));
        if (!appt) throw new ApiError('Không còn lượt giữ chỗ hợp lệ (đã quá 5 phút?)');
        await q(`
            UPDATE dbo.PT_APPOINTMENT SET Status = 'BOOKED', BookedAt = @now WHERE AppointmentID = @id;
            INSERT dbo.APPOINTMENT_HISTORY(AppointmentID, HistoryNo, OldStatus, NewStatus, ChangedAt, ActorType,
                                           Note, SourceEventKey, ActorStaffID, ActorMemberID)
            SELECT @id, MAX(HistoryNo) + 1, 'HELD', 'BOOKED', @now, @type, N'Xác nhận đặt lịch', @k,
                   @staff, CASE WHEN @type = 'MEMBER' THEN @member END
            FROM dbo.APPOINTMENT_HISTORY WHERE AppointmentID = @id;`, {
            id: I(appt.AppointmentID), now: DT(now), type: S(a.type, 40), k: S('WEB:' + uuid()),
            staff: I(a.staff), member: I(a.type === 'MEMBER' ? appt.MemberID : null),
        });
        return { id: ui.slot(slotId) };
    });
}

async function ptCancel(slotText, p) {
    const slotId = num(slotText);
    const reason = String(p.reason || '').trim();
    if (!reason) throw new ApiError('Cần nhập lý do hủy');
    const now = nowLocal();
    const a = actorParams(p.actor);
    return withTx(async q => {
        const appt = one(await q(`
            SELECT TOP (1) p.AppointmentID, p.Status, p.MemberID, p.MembershipID, s.SlotStart
            FROM dbo.PT_APPOINTMENT p WITH (UPDLOCK, HOLDLOCK) JOIN dbo.PT_SLOT s ON s.SlotID = p.SlotID
            WHERE p.SlotID = @s AND (p.Status = 'BOOKED' OR (p.Status = 'HELD' AND p.ExpiresAt > @now))
            ORDER BY p.AppointmentID DESC`, { s: I(slotId), now: DT(now) }));
        if (!appt || appt.SlotStart <= now) throw new ApiError('Cần lịch chưa bắt đầu và lý do');
        const late = appt.Status === 'BOOKED' && appt.SlotStart - now < 12 * 3600 * 1000;
        if (late && appt.MembershipID) {
            await q('UPDATE dbo.MEMBERSHIP SET SessionLeft = SessionLeft - 1 WHERE MembershipID = @ms AND SessionLeft > 0',
                { ms: I(appt.MembershipID) });
        }
        await q(`
            UPDATE dbo.PT_APPOINTMENT
            SET Status = 'CANCELLED', CancelledAt = @now, CancelCause = @cause, CancelReason = @reason
            WHERE AppointmentID = @id;
            INSERT dbo.APPOINTMENT_HISTORY(AppointmentID, HistoryNo, OldStatus, NewStatus, ChangedAt, ActorType,
                                           Note, SourceEventKey, ActorStaffID, ActorMemberID)
            SELECT @id, MAX(HistoryNo) + 1, @old, 'CANCELLED', @now, @type, @reason, @k,
                   @staff, CASE WHEN @type = 'MEMBER' THEN @member END
            FROM dbo.APPOINTMENT_HISTORY WHERE AppointmentID = @id;`, {
            id: I(appt.AppointmentID), now: DT(now), cause: S(late ? 'MEMBER_LATE' : 'MEMBER', 40),
            reason: NS(reason + (late ? ' · MEMBER_LATE: trừ 1 buổi (BR125)' : '')), old: S(appt.Status, 40),
            type: S(a.type, 40), k: S('WEB:' + uuid()), staff: I(a.staff), member: I(a.type === 'MEMBER' ? appt.MemberID : null),
        });
        return { id: ui.slot(slotId) };
    });
}

// =====================================================================================
// INVOICES
// =====================================================================================
// Same rounding as the UI (BR153): largest remainder, ties by line id.
function allocate(values, discount) {
    const base = values.reduce((a, b) => a + b, 0);
    if (!base || !discount) return values.map(() => 0);
    const raw = values.map(v => BigInt(v) * BigInt(discount));
    const b = BigInt(base);
    const out = raw.map(v => Number(v / b));
    let rem = discount - out.reduce((a, v) => a + v, 0);
    const rank = raw.map((v, i) => ({ i, r: v % b })).filter(x => values[x.i] > 0)
        .sort((x, y) => (x.r === y.r ? x.i - y.i : x.r > y.r ? -1 : 1));
    for (const x of rank) { if (rem <= 0) break; out[x.i]++; rem--; }
    return out;
}

async function invoiceTotals(q, invoiceId) {
    const lines = (await q(`
        SELECT InDetailID, Quantity, UnitPrice, LineDiscount, AllocatedOrderDiscount, ItemKind
        FROM dbo.INVOICE_DETAIL WHERE InvoiceID = @i ORDER BY InDetailID`, { i: I(invoiceId) })).recordset;
    const total = lines.reduce((s, l) => s + Number(l.Quantity) * Number(l.UnitPrice) - Number(l.LineDiscount) - Number(l.AllocatedOrderDiscount), 0);
    return { lines, total };
}

async function createInvoice(p) {
    if (Number(p.points || 0) > 0) throw new ApiError('SQL Server chưa hỗ trợ dùng điểm Loyalty khi thanh toán. Đặt Điểm dùng = 0.');
    const lines = Array.isArray(p.lines) ? p.lines : [];
    if (!lines.length) throw new ApiError('Hóa đơn cần ít nhất một dòng');
    const memberId = num(p.memberId);
    const staffId = num(p.staffId);
    const branch = db.branch(p.branchId);
    const discount = Math.max(0, Math.floor(Number(p.discount || 0)));
    const now = nowLocal();
    const today = todayLocal();

    return withTx(async q => {
        const asg = one(await q(`
            SELECT TOP (1) AssignmentID FROM dbo.STAFF_ASSIGNMENT
            WHERE StaffID = @s AND StartTime <= @now AND (EndTime IS NULL OR EndTime > @now) ORDER BY StartTime DESC`,
        { s: I(staffId), now: DT(now) }));
        if (!asg) throw new ApiError('Nhân viên bán hàng không có phân công hiệu lực');
        const ids = one(await q(`
            DECLARE @id int = NEXT VALUE FOR dbo.SEQ_INVOICE;
            INSERT dbo.INVOICE(InvoiceID, InvoiceCode, CreatedAt, Status, GrossCollected, RefundedCash, UpdatedAt,
                               BranchID, MemberID, CreatedByStaffID, SalesStaffID, SalesAssignmentID)
            VALUES (@id, CONCAT(@b, '-', FORMAT(@now, 'yyMMdd'), '-W', @id), @now, 'DRAFT', 0, 0, @now,
                    @b, @m, @s, @s, @a);
            SELECT @id AS InvoiceID;`, {
            b: S(branch, 12), now: DT(now), m: I(memberId), s: I(staffId), a: I(asg.AssignmentID),
        }));
        const invoiceId = ids.InvoiceID;

        let no = 0;
        for (const l of lines) {
            no++;
            const qty = Math.floor(Number(l.qty));
            const lineDiscount = Math.floor(Number(l.discount || 0));
            // Unit price always comes from the database (PACKAGE.ListPrice / PRODUCT.Price), never from the browser.
            let pkg = null;
            let price;
            if (l.kind === 'PACKAGE') {
                pkg = one(await q(`SELECT TOP (1) PackageID, PackageType, ListPrice FROM dbo.PACKAGE
                                    WHERE PackageName = @n AND Status = 'ACTIVE'`, { n: NS(l.name, 150) }));
                if (!pkg) throw new ApiError(`Gói "${l.name}" chưa có trong bảng PACKAGE. Chạy 09_Demo_Web_Setup.sql trước.`);
                // PT lẻ: one line = N sessions at the per-session list price
                const units = pkg.PackageType === 'PT_SINGLE' ? Math.max(1, Math.floor(Number(l.ptSessions || 1))) : 1;
                price = Number(pkg.ListPrice) * units;
            } else {
                const prod = one(await q('SELECT Price FROM dbo.PRODUCT WHERE ProductID = @p', { p: I(num(l.productId)) }));
                if (!prod) throw new ApiError('Sản phẩm không tồn tại');
                price = Number(prod.Price);
            }
            if (!(qty > 0) || !(price > 0) || lineDiscount < 0 || lineDiscount > qty * price)
                throw new ApiError('Số lượng, đơn giá hoặc giảm dòng không hợp lệ');
            await q(`
                INSERT dbo.INVOICE_DETAIL(InvoiceID, InDetailID, ItemKind, Quantity, UnitPrice, LineDiscount,
                                          AllocatedOrderDiscount, AllocatedPointsDiscount)
                VALUES (@i, @n, @k, @q, @p, @d, 0, 0);`, {
                i: I(invoiceId), n: I(no), k: S(l.kind, 40), q: I(qty), p: M(price), d: M(lineDiscount),
            });
            if (l.kind === 'PACKAGE') {
                const type = pkg.PackageType;
                const months = ['GYM', 'YOGA', 'PT_TERM'].includes(type) ? Number(l.monthDuration) : null;
                const sessions = ['PT_TERM', 'PT_SINGLE'].includes(type) ? Number(l.ptSessions || 1) : null;
                const useDate = ['PT_SINGLE', 'SPA_SINGLE'].includes(type) ? (l.useDate || today) : null;
                const start = months ? (l.startDateRequested || today) : useDate;
                if (start < today || start > addDays(today, 21)) throw new ApiError('Ngày bắt đầu / ngày sử dụng phải trong 21 ngày tới');
                await q(`
                    INSERT dbo.PACKAGE_LINE(InvoiceID, InDetailID, MonthDuration, UseDate, PTSessions,
                                            StartDateRequested, UnitSessionPriceSnapshot, PackageID)
                    VALUES (@i, @n, @mo, @u, @ses, @st, @unit, @pk);`, {
                    i: I(invoiceId), n: I(no), mo: I(months), u: D(useDate), ses: I(sessions), st: D(start),
                    unit: [sql.Decimal(19, 4), sessions ? (qty * price) / sessions : null], pk: I(pkg.PackageID),
                });
            } else {
                const productId = num(l.productId);
                const stock = one(await q('SELECT StockID FROM dbo.STOCK WHERE BranchID = @b AND ProductID = @p',
                    { b: S(branch, 12), p: I(productId) }));
                if (!stock) throw new ApiError('Chi nhánh chưa có tồn kho sản phẩm này');
                await q(`
                    INSERT dbo.PRODUCT_LINE(InvoiceID, InDetailID, ReservedQuantity, DispatchedQuantity, ProductID, StockID)
                    VALUES (@i, @n, 0, 0, @p, @s);`, { i: I(invoiceId), n: I(no), p: I(productId), s: I(stock.StockID) });
            }
        }
        if (discount > 0) {
            await q(`INSERT dbo.INVOICE_DISCOUNT(DiscountKind, Amount, Reason, AppliedOrder, InvoiceID)
                     VALUES ('FIXED', @a, N'Giảm toàn đơn', 2, @i);`, { a: M(discount), i: I(invoiceId) });
        }
        return { id: ui.invoice(invoiceId) };
    });
}

async function issueInvoice(idText) {
    const invoiceId = num(idText);
    const now = nowLocal();
    return withTx(async q => {
        const inv = one(await q(`
            SELECT i.Status, i.MemberID, a.CurrentTierID, t.DiscountRate, t.EarnMultiplier
            FROM dbo.INVOICE i WITH (UPDLOCK)
            JOIN dbo.LOYALTY_ACCOUNT a ON a.MemberID = i.MemberID
            JOIN dbo.TIER_RULE t ON t.TierID = a.CurrentTierID
            WHERE i.InvoiceID = @i`, { i: I(invoiceId) }));
        if (!inv) throw new ApiError('Không tìm thấy hóa đơn', 404);
        if (inv.Status !== 'DRAFT') throw new ApiError('Chỉ phát hành hóa đơn DRAFT');
        const { lines } = await invoiceTotals(q, invoiceId);
        const values = lines.map(l => Number(l.Quantity) * Number(l.UnitPrice) - Number(l.LineDiscount));
        const lineTotal = values.reduce((a, b) => a + b, 0);
        const ratePct = Math.round(Number(inv.DiscountRate) * 100);
        const tierDiscount = Math.floor((lineTotal * ratePct + 50) / 100);
        const fixed = Number(one(await q(`SELECT COALESCE(SUM(Amount), 0) AS A FROM dbo.INVOICE_DISCOUNT
                                          WHERE InvoiceID = @i AND DiscountKind = 'FIXED'`, { i: I(invoiceId) })).A);
        if (tierDiscount + fixed > lineTotal) throw new ApiError('Tổng giảm giá vượt giá trị hóa đơn');
        // BR161/154: manual discount above 10% (per line or whole order) or a 0đ invoice needs a manager approval
        // that this system does not have yet, so it cannot be issued.
        if (lines.some(l => Number(l.LineDiscount) * 10 > Number(l.Quantity) * Number(l.UnitPrice))
            || fixed * 10 > lineTotal - tierDiscount || lineTotal - tierDiscount - fixed <= 0)
            throw new ApiError('BR161/154: giảm giá thủ công trên 10% hoặc hóa đơn 0đ cần quản lý khác người lập phê duyệt; chưa thể phát hành.');
        if (tierDiscount > 0) {
            await q(`INSERT dbo.INVOICE_DISCOUNT(DiscountKind, Amount, Reason, AppliedOrder, RateSnapshot, InvoiceID, TierID)
                     VALUES ('TIER', @a, N'Giảm theo hạng', 1, @r, @i, @t);`,
            { a: M(tierDiscount), r: [sql.Decimal(12, 6), inv.DiscountRate], i: I(invoiceId), t: I(inv.CurrentTierID) });
        }
        const alloc = allocate(values, tierDiscount + fixed);
        for (let k = 0; k < lines.length; k++) {
            await q('UPDATE dbo.INVOICE_DETAIL SET AllocatedOrderDiscount = @a WHERE InvoiceID = @i AND InDetailID = @n',
                { a: M(alloc[k]), i: I(invoiceId), n: I(lines[k].InDetailID) });
        }
        // Reserve product stock (BR199)
        const products = (await q(`SELECT d.InDetailID, d.Quantity, p.StockID FROM dbo.INVOICE_DETAIL d
                                    JOIN dbo.PRODUCT_LINE p ON p.InvoiceID = d.InvoiceID AND p.InDetailID = d.InDetailID
                                    WHERE d.InvoiceID = @i`, { i: I(invoiceId) })).recordset;
        for (const pl of products) {
            const r = await q(`UPDATE dbo.STOCK SET QtyReserved = QtyReserved + @q
                               WHERE StockID = @s AND QtyOnHand - QtyReserved >= @q;
                               SELECT @@ROWCOUNT AS n;`, { q: I(pl.Quantity), s: I(pl.StockID) });
            if (!one(r).n) throw new ApiError('Tồn khả dụng không đủ');
            await q('UPDATE dbo.PRODUCT_LINE SET ReservedQuantity = @q WHERE InvoiceID = @i AND InDetailID = @n',
                { q: I(pl.Quantity), i: I(invoiceId), n: I(pl.InDetailID) });
        }
        await q(`
            UPDATE dbo.INVOICE
            SET Status = 'ISSUED', IssuedAt = @now, DueAt = DATEADD(hour, 24, @now), UpdatedAt = @now,
                SnapshotTierID = @t, TierRateSnapshot = @rate, TierMultiplierSnapshot = @mul
            WHERE InvoiceID = @i;`, {
            now: DT(now), t: I(inv.CurrentTierID), rate: [sql.Decimal(12, 6), inv.DiscountRate],
            mul: [sql.Decimal(12, 6), inv.EarnMultiplier], i: I(invoiceId),
        });
        return { id: ui.invoice(invoiceId) };
    });
}

async function settle(q, invoiceId, staffId, now) {
    const today = now.toISOString().slice(0, 10);
    const inv = one(await q(`SELECT MemberID, BranchID, TierMultiplierSnapshot FROM dbo.INVOICE WHERE InvoiceID = @i`, { i: I(invoiceId) }));
    const { total } = await invoiceTotals(q, invoiceId);
    await q(`UPDATE dbo.INVOICE SET Status = 'PAID', SettledAt = @now, CollectionClosedAt = @now, UpdatedAt = @now
             WHERE InvoiceID = @i;`, { now: DT(now), i: I(invoiceId) });

    // Memberships for package lines (BR066/072/175)
    const pkgs = (await q(`
        SELECT d.InDetailID, d.Quantity, d.UnitPrice, d.LineDiscount, d.AllocatedOrderDiscount,
               l.MonthDuration, l.UseDate, l.PTSessions, l.StartDateRequested, l.PackageID, k.PackageType
        FROM dbo.INVOICE_DETAIL d
        JOIN dbo.PACKAGE_LINE l ON l.InvoiceID = d.InvoiceID AND l.InDetailID = d.InDetailID
        JOIN dbo.PACKAGE k ON k.PackageID = l.PackageID
        WHERE d.InvoiceID = @i ORDER BY d.InDetailID`, { i: I(invoiceId) })).recordset;
    for (const l of pkgs) {
        let start = (l.StartDateRequested || l.UseDate).toISOString().slice(0, 10);
        let previous = null;
        if (['GYM', 'YOGA'].includes(l.PackageType)) {
            // Renewal: a new gym/yoga term starts the day after the member's current one (BR069)
            const cur = one(await q(`
                SELECT TOP (1) s.MembershipID, s.EndDate,
                       (SELECT COUNT(*) FROM dbo.MEMBERSHIP n WHERE n.PreviousMembershipID = s.MembershipID) AS HasNext
                FROM dbo.MEMBERSHIP s JOIN dbo.PACKAGE k ON k.PackageID = s.PackageID
                WHERE s.MemberID = @m AND k.PackageType = @t AND s.Status NOT IN ('CANCELLED')
                  AND s.EndDate >= @d
                ORDER BY s.EndDate DESC`, { m: I(inv.MemberID), t: S(l.PackageType, 40), d: D(start) }));
            if (cur) {
                start = addDays(cur.EndDate.toISOString().slice(0, 10), 1);
                if (!cur.HasNext) previous = cur.MembershipID;
            }
        }
        const end = l.MonthDuration ? addMonthsEnd(start, Number(l.MonthDuration)) : start;
        const paid = Number(l.Quantity) * Number(l.UnitPrice) - Number(l.LineDiscount) - Number(l.AllocatedOrderDiscount);
        if (previous) {
            await q('UPDATE dbo.PACKAGE_LINE SET RenewsMembershipID = @p WHERE InvoiceID = @i AND InDetailID = @n',
                { p: I(previous), i: I(invoiceId), n: I(l.InDetailID) });
        }
        await q(`
            INSERT dbo.MEMBERSHIP(PurchaseDate, StartDate, OriginalEndDate, EndDate, PricePaid, Status, SessionLeft,
                                  MemberID, PackageID, InvoiceID, InDetailID, PreviousMembershipID)
            VALUES (@today, @start, @end, @end, @paid, @status, @ses, @m, @pk, @i, @n, @prev);`, {
            today: D(today), start: D(start), end: D(end), paid: M(paid),
            status: S(start <= today ? 'ACTIVE' : 'PENDING_ACTIVE', 40),
            ses: I(['PT_TERM', 'PT_SINGLE'].includes(l.PackageType) ? Number(l.PTSessions || 1) : null),
            m: I(inv.MemberID), pk: I(l.PackageID), i: I(invoiceId), n: I(l.InDetailID), prev: I(previous),
        });
    }

    // BR095: buying a GYM / YOGA / PT package revokes the member's unused trials. A future trial PT booking is
    // cancelled; a trial whose PT session already took place is kept.
    if (pkgs.some(l => ['GYM', 'YOGA', 'PT_TERM', 'PT_SINGLE'].includes(l.PackageType))) {
        await q(`
            DECLARE @cancel TABLE (AppointmentID int, OldStatus varchar(40));
            UPDATE p SET Status = 'CANCELLED', CancelledAt = @now, CancelCause = 'SYSTEM',
                         CancelReason = N'BR095 · Mua gói, thu hồi lượt Trial'
            OUTPUT inserted.AppointmentID, deleted.Status INTO @cancel
            FROM dbo.PT_APPOINTMENT p JOIN dbo.PT_SLOT s ON s.SlotID = p.SlotID
            WHERE p.MemberID = @m AND p.TrialNo IS NOT NULL AND s.SlotStart > @now
              AND (p.Status = 'BOOKED' OR (p.Status = 'HELD' AND p.ExpiresAt > @now));
            INSERT dbo.APPOINTMENT_HISTORY(AppointmentID, HistoryNo, OldStatus, NewStatus, ChangedAt, ActorType, Note, SourceEventKey)
            SELECT c.AppointmentID, (SELECT ISNULL(MAX(h.HistoryNo), 0) + 1 FROM dbo.APPOINTMENT_HISTORY h WHERE h.AppointmentID = c.AppointmentID),
                   c.OldStatus, 'CANCELLED', @now, 'SYSTEM', N'BR095 · Mua gói, thu hồi lượt Trial', CONCAT('TRIAL-REVOKE:', @i, ':', c.AppointmentID)
            FROM @cancel c;
            UPDATE t SET Status = 'LOST'
            FROM dbo.TRIAL_SESSION t
            WHERE t.MemberID = @m AND t.Status IN ('UNUSED', 'HELD')
              AND NOT EXISTS (SELECT 1 FROM dbo.PT_APPOINTMENT p
                              WHERE p.MemberID = t.MemberID AND p.TrialNo = t.TrialNo
                                AND p.Status IN ('BOOKED', 'COMPLETED', 'NO_SHOW'));`,
        { m: I(inv.MemberID), now: DT(now), i: I(invoiceId) });
    }

    // Dispatch reserved products and write stock ledger
    const prods = (await q(`SELECT InDetailID, ReservedQuantity, StockID FROM dbo.PRODUCT_LINE WHERE InvoiceID = @i`,
        { i: I(invoiceId) })).recordset;
    for (const pl of prods) {
        await q(`
            UPDATE dbo.STOCK SET QtyOnHand = QtyOnHand - @q, QtyReserved = QtyReserved - @q WHERE StockID = @s;
            UPDATE dbo.PRODUCT_LINE SET DispatchedQuantity = @q, ReservedQuantity = 0 WHERE InvoiceID = @i AND InDetailID = @n;
            INSERT dbo.STOCK_LEDGER(TransactionType, QuantityChange, SourceEntity, SourceRecordKey, CreatedAt, ActorType,
                                    SourceEventKey, StockID, RecordedByStaffID)
            VALUES ('SALE_OUT', -@q, 'INVOICE_DETAIL', CONCAT(@i, ':', @n), @now, 'STAFF', CONCAT('SALE:', @i, ':', @n), @s, @staff);`, {
            q: I(pl.ReservedQuantity), s: I(pl.StockID), i: I(invoiceId), n: I(pl.InDetailID), now: DT(now), staff: I(staffId),
        });
    }

    // Loyalty: points (BR081/082), monthly spend, tier upgrade (BR088-093)
    const acc = one(await q(`SELECT AccountID, PointsBalance, Spend12m, CurrentTierID FROM dbo.LOYALTY_ACCOUNT WITH (UPDLOCK)
                             WHERE MemberID = @m`, { m: I(inv.MemberID) }));
    const multiplierPct = Math.round(Number(inv.TierMultiplierSnapshot || 1) * 100);
    const earn = Math.floor(Math.floor(total / 10000) * multiplierPct / 10) / 100;
    const balance = Number(acc.PointsBalance) + earn;
    if (earn > 0) {
        await q(`INSERT dbo.POINT_TRANSACTION(TransType, Points, BalanceAfter, TransDate, ExpiresAt, PointRemaining,
                                              SourceEventKey, AccountID, InvoiceID)
                 VALUES ('EARN', @p, @b, @now, DATEADD(month, 12, @now), @p, CONCAT('EARN:', @i), @a, @i);`,
        { p: P2(earn), b: P2(balance), now: DT(now), i: I(invoiceId), a: I(acc.AccountID) });
    }
    const month = today.slice(0, 8) + '01';
    await q(`
        UPDATE dbo.MONTHLY_SPENDING SET SpendAmount = SpendAmount + @t WHERE MemberID = @m AND YearMonth = @ym;
        IF @@ROWCOUNT = 0 INSERT dbo.MONTHLY_SPENDING(MemberID, YearMonth, SpendAmount) VALUES (@m, @ym, @t);`,
    { t: M(total), m: I(inv.MemberID), ym: D(month) });
    const spend = Number(acc.Spend12m) + total;
    const tier = one(await q(`SELECT TOP (1) TierID FROM dbo.TIER_RULE WHERE MinSpend12m <= @s ORDER BY MinSpend12m DESC`,
        { s: M(spend) }));
    await q('UPDATE dbo.LOYALTY_ACCOUNT SET PointsBalance = @b, Spend12m = @s WHERE AccountID = @a',
        { b: P2(balance), s: M(spend), a: I(acc.AccountID) });
    if (tier && tier.TierID !== acc.CurrentTierID) {
        const lvl = one(await q('SELECT (SELECT TierLevel FROM dbo.TIER_RULE WHERE TierID = @n) AS N, (SELECT TierLevel FROM dbo.TIER_RULE WHERE TierID = @o) AS O',
            { n: I(tier.TierID), o: I(acc.CurrentTierID) }));
        if (lvl.N > lvl.O) { // upgrade immediately; downgrade only at review (BR090)
            await q(`
                UPDATE dbo.TIER_HISTORY SET ToDate = @now WHERE MemberID = @m AND ToDate IS NULL;
                INSERT dbo.TIER_HISTORY(MemberID, HistoryNo, FromDate, ToDate, Reason, Spend12mSnapshot, TierID, InvoiceID)
                SELECT @m, MAX(HistoryNo) + 1, @now, NULL, N'UPGRADE', @s, @t, @i FROM dbo.TIER_HISTORY WHERE MemberID = @m;
                UPDATE dbo.LOYALTY_ACCOUNT SET CurrentTierID = @t, TierSince = @now WHERE AccountID = @a;`,
            { now: DT(now), m: I(inv.MemberID), s: M(spend), t: I(tier.TierID), i: I(invoiceId), a: I(acc.AccountID) });
        }
    }
}

async function payInvoice(idText, p) {
    const invoiceId = num(idText);
    const method = p.method;
    const amount = Math.floor(Number(p.amount));
    const success = p.success !== false;
    const staffId = num(p.staffId);
    const branch = db.branch(p.branchId);
    if (!['CASH', 'CARD', 'VNPAY'].includes(method)) throw new ApiError('Phương thức thanh toán không hợp lệ');
    if (!(amount > 0)) throw new ApiError('Số tiền phải lớn hơn 0');
    const now = nowLocal();
    return withTx(async q => {
        const inv = one(await q('SELECT Status, GrossCollected, DueAt, CollectionClosedAt FROM dbo.INVOICE WITH (UPDLOCK) WHERE InvoiceID = @i', { i: I(invoiceId) }));
        if (!inv) throw new ApiError('Không tìm thấy hóa đơn', 404);
        if (!['ISSUED', 'PENDING_PAYMENT', 'PARTIALLY_PAID'].includes(inv.Status) || inv.CollectionClosedAt)
            throw new ApiError('Hóa đơn không ở trạng thái thu tiền');
        if (inv.DueAt && now >= inv.DueAt) throw new ApiError('BR150: hóa đơn đã quá hạn thu (24 giờ sau phát hành). Không nhận thêm tiền; cần đóng thu và đối soát.');
        const { total } = await invoiceTotals(q, invoiceId);
        const remaining = total - Number(inv.GrossCollected);
        if (success && amount > remaining) throw new ApiError(`Số tiền vượt số còn phải thu (${remaining} VND)`);
        if (method === 'CASH' && success && Number(p.cashReceived || amount) < amount) throw new ApiError('Tiền khách đưa nhỏ hơn số thu');
        if (method === 'CARD' && !/^\d{4}$/.test(String(p.cardLast || ''))) throw new ApiError('Nhập 4 số cuối thẻ');
        const pay = one(await q(`
            DECLARE @id int = NEXT VALUE FOR dbo.SEQ_PAYMENT;
            INSERT dbo.PAYMENT(PaymentID, Method, Amount, Status, CreatedAt, PaidAt, FailureReason, InvoiceID,
                               ProcessedBranchID, ProcessedByStaffID)
            VALUES (@id, @m, @a, @st, @now, CASE WHEN @st = 'SUCCESS' THEN @now END,
                    CASE WHEN @st = 'FAILED' THEN N'Giao dịch thất bại' END, @i, @b, @s);
            SELECT @id AS PaymentID;`, {
            m: S(method, 40), a: M(amount), st: S(success ? 'SUCCESS' : 'FAILED', 40), now: DT(now),
            i: I(invoiceId), b: S(branch, 12), s: I(staffId),
        }));
        if (method === 'CASH') {
            const received = success ? Math.floor(Number(p.cashReceived || amount)) : amount;
            await q('INSERT dbo.CASH_PAYMENT(PaymentID, CashReceived, ChangeGiven) VALUES (@p, @r, @c)',
                { p: I(pay.PaymentID), r: M(received), c: M(received - amount) });
        } else if (method === 'CARD') {
            await q('INSERT dbo.CARD_PAYMENT(PaymentID, TxnRef, CardLast) VALUES (@p, @t, @c)',
                { p: I(pay.PaymentID), t: S(p.ref ? String(p.ref) : 'POS-' + uuid()), c: [sql.Char(4), String(p.cardLast)] });
        } else {
            await q('INSERT dbo.VNPAY_PAYMENT(PaymentID, TxnRef, ExpiresAt) VALUES (@p, @t, DATEADD(minute, 15, @now))',
                { p: I(pay.PaymentID), t: S(p.ref ? String(p.ref) : 'VNP-' + uuid()), now: DT(now) });
        }
        if (success) {
            const collected = Number(inv.GrossCollected) + amount;
            await q(`UPDATE dbo.INVOICE SET GrossCollected = @g, Status = 'PARTIALLY_PAID', UpdatedAt = @now WHERE InvoiceID = @i`,
                { g: M(collected), now: DT(now), i: I(invoiceId) });
            if (collected === total) await settle(q, invoiceId, staffId, now);
        }
        return { id: 'PAY' + pay.PaymentID, invoiceId: ui.invoice(invoiceId), status: success ? 'SUCCESS' : 'FAILED' };
    });
}

async function cancelInvoice(idText, p) {
    const invoiceId = num(idText);
    const now = nowLocal();
    return withTx(async q => {
        const inv = one(await q('SELECT Status, GrossCollected FROM dbo.INVOICE WITH (UPDLOCK) WHERE InvoiceID = @i', { i: I(invoiceId) }));
        if (!inv) throw new ApiError('Không tìm thấy hóa đơn', 404);
        if (!['DRAFT', 'ISSUED', 'PENDING_PAYMENT'].includes(inv.Status) || Number(inv.GrossCollected) > 0)
            throw new ApiError('Chỉ hủy hóa đơn chưa thu tiền');
        await q(`
            UPDATE s SET QtyReserved = s.QtyReserved - p.ReservedQuantity
            FROM dbo.STOCK s JOIN dbo.PRODUCT_LINE p ON p.StockID = s.StockID
            WHERE p.InvoiceID = @i AND p.ReservedQuantity > 0;
            UPDATE dbo.PRODUCT_LINE SET ReservedQuantity = 0 WHERE InvoiceID = @i;
            UPDATE dbo.INVOICE SET Status = 'CANCELLED', CancelReason = @r, UpdatedAt = @now WHERE InvoiceID = @i;`,
        { i: I(invoiceId), r: NS(String(p.reason || 'Hủy hóa đơn')), now: DT(now) });
        return { id: ui.invoice(invoiceId) };
    });
}

// =====================================================================================
// INVENTORY: opening/purchase receipt -> approval by branch manager
// =====================================================================================
async function createStockDoc(p) {
    if (p.type !== 'RECEIPT') throw new ApiError('SQL Server hiện chỉ hỗ trợ chứng từ Nhập kho (RECEIPT)');
    const qty = Math.floor(Number(p.qty));
    if (!(qty > 0)) throw new ApiError('Số lượng nhập phải lớn hơn 0');
    const branch = db.branch(p.dest);
    const productId = num(p.productId);
    const staffId = num(p.requester);
    const now = nowLocal();
    return withTx(async q => {
        let stock = one(await q('SELECT StockID FROM dbo.STOCK WHERE BranchID = @b AND ProductID = @p', { b: S(branch, 12), p: I(productId) }));
        if (!stock) {
            stock = one(await q(`DECLARE @id int = NEXT VALUE FOR dbo.SEQ_STOCK;
                                 INSERT dbo.STOCK(StockID, QtyOnHand, QtyReserved, QtyDamaged, BranchID, ProductID)
                                 VALUES (@id, 0, 0, 0, @b, @p); SELECT @id AS StockID;`, { b: S(branch, 12), p: I(productId) }));
        }
        const r = one(await q(`
            DECLARE @id int = NEXT VALUE FOR dbo.SEQ_STOCK_RECEIPT;
            INSERT dbo.STOCK_RECEIPT(ReceiptID, Quantity, Status, CreatedAt, StockID, CreatedByStaffID)
            VALUES (@id, @q, 'SUBMITTED', @now, @s, @staff);
            SELECT @id AS ReceiptID;`, { q: I(qty), now: DT(now), s: I(stock.StockID), staff: I(staffId) }));
        return { id: 'RC' + r.ReceiptID };
    });
}

async function advanceStockDoc(idText, p) {
    if (!String(idText).startsWith('RC')) throw new ApiError('SQL Server hiện chỉ hỗ trợ chứng từ Nhập kho');
    const receiptId = num(idText);
    const approver = num(p.actor);
    const now = nowLocal();
    return withTx(async q => {
        const r = one(await q(`
            SELECT r.Status, r.Quantity, r.StockID, r.CreatedByStaffID, s.BranchID
            FROM dbo.STOCK_RECEIPT r WITH (UPDLOCK) JOIN dbo.STOCK s ON s.StockID = r.StockID
            WHERE r.ReceiptID = @id`, { id: I(receiptId) }));
        if (!r) throw new ApiError('Không tìm thấy chứng từ', 404);
        if (r.Status !== 'SUBMITTED') throw new ApiError('Chứng từ đã kết thúc');
        const mgr = one(await q(`
            SELECT COUNT(*) n FROM dbo.STAFF_ASSIGNMENT
            WHERE StaffID = @s AND PositionID = 3 AND BranchID = @b AND StartTime <= @now AND (EndTime IS NULL OR EndTime > @now)`,
        { s: I(approver), b: S(r.BranchID, 12), now: DT(now) }));
        if (!mgr.n || approver === r.CreatedByStaffID) throw new ApiError('BR201/209: quản lý chi nhánh khác người lập mới được duyệt');
        await q(`
            UPDATE dbo.STOCK_RECEIPT SET Status = 'APPROVED', GoodQty = Quantity, DamagedQty = 0, ApprovedAt = @now,
                   ApprovedByStaffID = @a WHERE ReceiptID = @id;
            UPDATE dbo.STOCK SET QtyOnHand = QtyOnHand + @q WHERE StockID = @s;
            INSERT dbo.STOCK_LEDGER(TransactionType, QuantityChange, SourceEntity, SourceRecordKey, CreatedAt, ActorType,
                                    SourceEventKey, StockID, RecordedByStaffID)
            VALUES ('RECEIPT_IN_GOOD', @q, 'STOCK_RECEIPT', CONVERT(varchar(40), @id), @now, 'STAFF', CONCAT('RECEIPT:', @id), @s, @a);`,
        { now: DT(now), a: I(approver), id: I(receiptId), q: I(r.Quantity), s: I(r.StockID) });
        return { id: 'RC' + receiptId };
    });
}

module.exports = {
    createMember, updateMember, scan, checkout, ptHold, ptConfirm, ptCancel,
    createInvoice, issueInvoice, payInvoice, cancelInvoice, createStockDoc, advanceStockDoc,
};
