// HR writes: staff transfer (problem 5), salary change, completing a PT session (writes the PT commission).
// Each function is ONE transaction (withTx); the 02B triggers stay the final guard.
const crypto = require('crypto');
const { sql, withTx, ApiError, nowLocal, todayLocal, num, ui, db } = require('./db');
const { POSITION } = require('./snapshot');

const I = v => [sql.Int, v];
const S = (v, len = 160) => [sql.VarChar(len), v];
const NS = (v, len = 500) => [sql.NVarChar(len), v];
const DT = v => [sql.DateTime2(0), v];
const D = v => [sql.Date, v];
const M = v => [sql.Decimal(19, 0), v];
const one = r => r.recordset[0];
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const fmt = d => d.toISOString().slice(0, 10);

// Staff who may approve HR changes: an active HR or Executive assignment right now.
async function assertRole(q, staffId, positions, label) {
    const r = one(await q(`
        SELECT COUNT(*) n FROM dbo.STAFF_ASSIGNMENT a JOIN dbo.STAFF s ON s.StaffID = a.StaffID
        WHERE a.StaffID = @s AND s.Status = 'ACTIVE' AND a.PositionID IN (${positions.join(',')})
          AND a.StartTime <= @now AND (a.EndTime IS NULL OR a.EndTime > @now)`, { s: I(staffId), now: DT(nowLocal()) }));
    if (!r.n) throw new ApiError(`${label} phải là nhân viên đang giữ vị trí ${positions.map(p => POSITION[p]).join(' / ')}`, 403);
}

// POST /api/staff/:id/transfer { toBranch, effectiveDate, reason, proposedBy, approvedBy, actor, demoOverlap }
// Steps (all in one transaction):
//  1. lock the current assignment (UPDLOCK, HOLDLOCK, EndTime IS NULL)
//  2. validate: other ACTIVE branch (with PT service for a trainer), effectiveDate >= today, proposer <> approver
//  3. reject if the trainer still has HELD/BOOKED PT appointments at the old branch from effectiveDate on
//  4. HR_DECISION (TRANSFER)  5. close the old assignment (EndTime = @eff)  6. new STAFF_ASSIGNMENT  7. AUDIT_LOG
// Step 5 must run before step 6, otherwise TR_STAFF_ASSIGNMENT_Intervals raises 53002 (overlap).
// demoOverlap = true swaps 5 and 6 on purpose to show that error (everything is rolled back).
async function transferStaff(idText, p) {
    const staffId = num(idText);
    const toBranch = db.branch(p.toBranch);
    const eff = String(p.effectiveDate || '');
    const reason = String(p.reason || '').trim();
    const proposedBy = num(p.proposedBy);
    const approvedBy = num(p.approvedBy);
    const actor = num(p.actor) || proposedBy;
    if (!staffId || !toBranch) throw new ApiError('Chọn nhân viên và chi nhánh đích');
    if (!isDate(eff)) throw new ApiError('Ngày hiệu lực không hợp lệ');
    if (eff < todayLocal()) throw new ApiError('Ngày hiệu lực phải từ hôm nay trở đi');
    if (!reason) throw new ApiError('Cần nhập lý do điều chuyển');
    if (!proposedBy || !approvedBy) throw new ApiError('Cần người đề xuất và người phê duyệt');
    if (proposedBy === approvedBy) throw new ApiError('Người đề xuất và người phê duyệt phải khác nhau (CK_HR_DECISION_NoSelfApprove)');
    const effAt = new Date(eff + 'T00:00:00Z');
    const now = nowLocal();
    return withTx(async q => {
        // 1. current open assignment, locked until commit
        const cur = one(await q(`
            SELECT a.AssignmentID, a.StartTime, a.PositionID, a.BranchID
            FROM dbo.STAFF_ASSIGNMENT a WITH (UPDLOCK, HOLDLOCK)
            WHERE a.StaffID = @s AND a.EndTime IS NULL`, { s: I(staffId) }));
        if (!cur) throw new ApiError('Nhân viên không có phân công đang hiệu lực');
        if (!cur.BranchID) throw new ApiError('Vị trí cấp công ty, không điều chuyển theo chi nhánh');
        // 2. validation
        if (cur.BranchID === toBranch) throw new ApiError('Chi nhánh đích phải khác chi nhánh hiện tại');
        if (cur.StartTime >= effAt) throw new ApiError('Ngày hiệu lực phải sau ngày bắt đầu phân công hiện tại (' + fmt(cur.StartTime) + ')');
        const dest = one(await q(`
            SELECT b.Status,
                   (SELECT COUNT(*) FROM dbo.BRANCH_SERVICE s WHERE s.BranchID = b.BranchID AND s.OfferedService = 'PT_1_1') AS HasPT
            FROM dbo.BRANCH b WHERE b.BranchID = @b`, { b: S(toBranch, 12) }));
        if (!dest) throw new ApiError('Chi nhánh đích không tồn tại');
        if (dest.Status !== 'ACTIVE') throw new ApiError('Chi nhánh đích không ở trạng thái ACTIVE');
        if (cur.PositionID === 9 && !dest.HasPT) throw new ApiError('Chi nhánh đích không cung cấp dịch vụ PT 1-1 cho huấn luyện viên');
        await assertRole(q, approvedBy, [1, 2], 'Người phê duyệt');
        // 3. future PT appointments still owned by the old assignment
        const pending = (await q(`
            SELECT p.AppointmentID, p.Status, s.SlotStart, p.MemberID
            FROM dbo.PT_APPOINTMENT p
            JOIN dbo.PT_SLOT s ON s.SlotID = p.SlotID
            JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
            WHERE c.AssignmentID = @a AND s.SlotStart >= @eff
              AND (p.Status = 'BOOKED' OR (p.Status = 'HELD' AND p.ExpiresAt > @now))
            ORDER BY s.SlotStart`, { a: I(cur.AssignmentID), eff: DT(effAt), now: DT(now) })).recordset;
        if (pending.length) {
            const list = pending.slice(0, 10).map(x => `AP${x.AppointmentID} (${x.Status}, ${x.SlotStart.toISOString().slice(0, 16).replace('T', ' ')}, ${ui.member(x.MemberID)})`);
            throw new ApiError(`HLV còn ${pending.length} lịch PT HELD/BOOKED tại chi nhánh cũ từ ngày hiệu lực: ${list.join('; ')}. Hãy chuyển hoặc hủy các lịch này trước.`, 409);
        }
        // 4. HR decision
        const dec = one(await q(`
            DECLARE @id int = NEXT VALUE FOR dbo.SEQ_HR_DECISION;
            INSERT dbo.HR_DECISION(DecisionID, DecisionType, DecisionDate, EffectiveDate, Reason, StaffID, ProposedByStaffID, ApprovedByStaffID)
            VALUES (@id, 'TRANSFER', @now, @eff, @reason, @s, @pb, @ab);
            SELECT @id AS DecisionID;`, {
            now: DT(now), eff: D(eff), reason: NS(reason, 500), s: I(staffId), pb: I(proposedBy), ab: I(approvedBy),
        })).DecisionID;
        const close = () => q('UPDATE dbo.STAFF_ASSIGNMENT SET EndTime = @eff WHERE AssignmentID = @a;',
            { eff: DT(effAt), a: I(cur.AssignmentID) });
        const open = () => q(`
            DECLARE @id int = NEXT VALUE FOR dbo.SEQ_STAFF_ASSIGNMENT;
            INSERT dbo.STAFF_ASSIGNMENT(AssignmentID, StartTime, EndTime, ExpectedEndTime, StaffID, PositionID, BranchID, DecisionID)
            VALUES (@id, @eff, NULL, NULL, @s, @pos, @b, @d);
            SELECT @id AS AssignmentID;`, { eff: DT(effAt), s: I(staffId), pos: I(cur.PositionID), b: S(toBranch, 12), d: I(dec) });
        let next;
        if (p.demoOverlap) { next = one(await open()).AssignmentID; await close(); } // raises 53002
        else { await close(); next = one(await open()).AssignmentID; } // 5 then 6
        // 7. audit
        await q(`
            INSERT dbo.AUDIT_LOG(ActionType, ActionTime, ActorType, TargetEntityType, TargetRecordKey, OldValue, NewValue, Reason,
                                 SourceEventKey, PerformedByStaffID, ApprovedByStaffID)
            VALUES ('STAFF_TRANSFER', @now, 'STAFF', 'STAFF_ASSIGNMENT', @key, @old, @new, @reason, @ev, @actor, @ab);`, {
            now: DT(now), key: S(String(next), 100),
            old: NS(JSON.stringify({ assignmentId: cur.AssignmentID, branchId: cur.BranchID, endTime: eff }), 4000),
            new: NS(JSON.stringify({ assignmentId: next, branchId: toBranch, startTime: eff, decisionId: dec }), 4000),
            reason: NS(reason, 500), ev: S('TRANSFER:' + dec), actor: I(actor), ab: I(approvedBy),
        });
        return {
            id: ui.staff(staffId), decisionId: 'HD' + dec, closedAssignment: 'AS' + cur.AssignmentID, newAssignment: 'AS' + next,
            from: ui.branch(cur.BranchID), to: ui.branch(toBranch), effectiveDate: eff,
        };
    });
}

// POST /api/staff/:id/salary { amount, effectiveFrom, reason, approvedBy, actor }
// Close the open SALARY_RECORD at effectiveFrom and insert the new one (TR_SALARY_RECORD_Intervals guards overlap).
async function changeSalary(idText, p) {
    const staffId = num(idText);
    const amount = Math.round(Number(p.amount));
    const eff = String(p.effectiveFrom || '');
    const reason = String(p.reason || '').trim();
    const approvedBy = num(p.approvedBy);
    const actor = num(p.actor);
    if (!Number.isFinite(amount) || amount <= 0) throw new ApiError('Mức lương phải lớn hơn 0');
    if (!isDate(eff) || eff < todayLocal()) throw new ApiError('Ngày hiệu lực phải từ hôm nay trở đi');
    if (!reason) throw new ApiError('Cần nhập lý do điều chỉnh lương');
    if (!approvedBy || !actor) throw new ApiError('Cần người thực hiện và người phê duyệt');
    if (approvedBy === actor) throw new ApiError('Người phê duyệt phải khác người đề xuất');
    if (approvedBy === staffId) throw new ApiError('Không tự phê duyệt lương của chính mình');
    const effAt = new Date(eff + 'T00:00:00Z');
    const now = nowLocal();
    return withTx(async q => {
        await assertRole(q, approvedBy, [1, 2], 'Người phê duyệt');
        const cur = one(await q(`
            SELECT TOP (1) EffectiveFrom, BaseSalary FROM dbo.SALARY_RECORD WITH (UPDLOCK, HOLDLOCK)
            WHERE StaffID = @s AND EffectiveTo IS NULL ORDER BY EffectiveFrom DESC`, { s: I(staffId) }));
        if (cur && cur.EffectiveFrom >= effAt) throw new ApiError('Ngày hiệu lực phải sau mức lương hiện tại (' + fmt(cur.EffectiveFrom) + ')');
        if (cur) await q('UPDATE dbo.SALARY_RECORD SET EffectiveTo = @eff WHERE StaffID = @s AND EffectiveFrom = @from;',
            { eff: DT(effAt), s: I(staffId), from: DT(cur.EffectiveFrom) });
        await q(`
            INSERT dbo.SALARY_RECORD(StaffID, EffectiveFrom, BaseSalary, EffectiveTo, Reason, ApprovedByStaffID, ProposalID)
            VALUES (@s, @eff, @amt, NULL, @reason, @ab, NULL);
            INSERT dbo.AUDIT_LOG(ActionType, ActionTime, ActorType, TargetEntityType, TargetRecordKey, OldValue, NewValue, Reason,
                                 SourceEventKey, PerformedByStaffID, ApprovedByStaffID)
            VALUES ('SALARY_CHANGE', @now, 'STAFF', 'SALARY_RECORD', CONCAT(@s, ':', @effText), @old, @new, @reason, @ev, @actor, @ab);`, {
            s: I(staffId), eff: DT(effAt), amt: M(amount), reason: NS(reason, 500), ab: I(approvedBy), now: DT(now),
            effText: S(eff, 20), old: NS(cur ? String(cur.BaseSalary) : null, 4000), new: NS(String(amount), 4000),
            ev: S('SALARY:' + staffId + ':' + eff + ':' + crypto.randomUUID().slice(0, 8)), actor: I(actor),
        });
        return { id: ui.staff(staffId), amount, effectiveFrom: eff, previous: cur ? Number(cur.BaseSalary) : null };
    });
}

// POST /api/pt/slots/:id/complete { actor }
// BOOKED -> COMPLETED (slot already started), one session used, PT_TEACHING commission written under the
// assignment that owns the slot (COACH_SCHEDULE.AssignmentID), in the open period of the slot's month.
async function completeSession(slotText, p) {
    const slotId = num(slotText);
    const actor = num(p.actor);
    if (!actor || !String(p.actor || '').startsWith('S')) throw new ApiError('Cần đăng nhập vai trò nhân viên');
    const now = nowLocal();
    return withTx(async q => {
        const a = one(await q(`
            SELECT TOP (1) p.AppointmentID, p.MemberID, p.MembershipID, p.TrialNo, s.SlotStart, c.AssignmentID, x.StaffID, x.PositionID,
                   k.PackageType, m.PricePaid, l.PTSessions
            FROM dbo.PT_APPOINTMENT p WITH (UPDLOCK, HOLDLOCK)
            JOIN dbo.PT_SLOT s ON s.SlotID = p.SlotID
            JOIN dbo.COACH_SCHEDULE c ON c.CoachScheduleID = s.CoachScheduleID
            JOIN dbo.STAFF_ASSIGNMENT x ON x.AssignmentID = c.AssignmentID
            LEFT JOIN dbo.MEMBERSHIP m ON m.MembershipID = p.MembershipID
            LEFT JOIN dbo.PACKAGE k ON k.PackageID = m.PackageID
            LEFT JOIN dbo.PACKAGE_LINE l ON l.InvoiceID = m.InvoiceID AND l.InDetailID = m.InDetailID
            WHERE p.SlotID = @s AND p.Status = 'BOOKED'
            ORDER BY p.AppointmentID DESC`, { s: I(slotId) }));
        if (!a) throw new ApiError('Slot không có lịch BOOKED để hoàn thành');
        if (a.SlotStart > now) throw new ApiError('Buổi tập chưa bắt đầu, chưa thể đánh dấu hoàn thành');
        if (actor !== a.StaffID) await assertRole(q, actor, [3, 5], 'Người xác nhận (không phải HLV của buổi)');
        await q(`
            UPDATE dbo.PT_APPOINTMENT SET Status = 'COMPLETED', CompletedAt = @now WHERE AppointmentID = @id;
            INSERT dbo.APPOINTMENT_HISTORY(AppointmentID, HistoryNo, OldStatus, NewStatus, ChangedAt, ActorType, Note, SourceEventKey, ActorStaffID)
            SELECT @id, ISNULL(MAX(HistoryNo), 0) + 1, 'BOOKED', 'COMPLETED', @now, 'STAFF', N'Hoàn thành buổi PT', @ev, @actor
            FROM dbo.APPOINTMENT_HISTORY WHERE AppointmentID = @id;`,
        { id: I(a.AppointmentID), now: DT(now), ev: S('PT_COMPLETE:' + a.AppointmentID), actor: I(actor) });
        if (a.MembershipID) await q('UPDATE dbo.MEMBERSHIP SET SessionLeft = SessionLeft - 1 WHERE MembershipID = @m AND SessionLeft > 0',
            { m: I(a.MembershipID) });
        if (!a.MembershipID) return { id: 'AP' + a.AppointmentID, commission: 0, note: 'Buổi Trial: không phát sinh hoa hồng' };
        // commission policy by package type, valid at the slot time
        const pol = one(await q(`
            SELECT TOP (1) PolicyID, Rate, FixedAmount FROM dbo.COMMISSION_POLICY
            WHERE PositionID = @pos AND CommissionType = 'PT_TEACHING' AND ApplicableItemType = @t
              AND EffectiveFrom <= @at AND (EffectiveTo IS NULL OR EffectiveTo > @at)
            ORDER BY EffectiveFrom DESC`, { pos: I(a.PositionID), t: S(a.PackageType, 40), at: DT(a.SlotStart) }));
        if (!pol) return { id: 'AP' + a.AppointmentID, commission: 0, note: 'Không có chính sách hoa hồng cho ' + a.PackageType };
        const perSession = Number(a.PricePaid || 0) / Math.max(1, Number(a.PTSessions || 1));
        const amount = pol.FixedAmount != null ? Number(pol.FixedAmount) : Math.floor(perSession * Number(pol.Rate));
        if (amount <= 0) return { id: 'AP' + a.AppointmentID, commission: 0 };
        const month = a.SlotStart.toISOString().slice(0, 8) + '01';
        const period = one(await q(`
            DECLARE @pid int = (SELECT PeriodID FROM dbo.COMMISSION_PERIOD WITH (UPDLOCK, HOLDLOCK) WHERE StaffID = @st AND PeriodMonth = @m);
            IF @pid IS NULL
            BEGIN
                SET @pid = NEXT VALUE FOR dbo.SEQ_COMMISSION_PERIOD;
                INSERT dbo.COMMISSION_PERIOD(PeriodID, PeriodMonth, Status, StaffID) VALUES (@pid, @m, 'OPEN', @st);
            END
            SELECT PeriodID, Status FROM dbo.COMMISSION_PERIOD WHERE PeriodID = @pid;`, { st: I(a.StaffID), m: D(month) }));
        if (period.Status !== 'OPEN') throw new ApiError('Kỳ hoa hồng ' + month.slice(0, 7) + ' đã đóng, không ghi thêm được');
        const rec = one(await q(`
            DECLARE @id int = NEXT VALUE FOR dbo.SEQ_COMMISSION_RECORD;
            INSERT dbo.COMMISSION_RECORD(CommissionID, CommissionType, RecordKind, AppliedRate, AppliedAmount, CommissionAmount,
                                         IsExceptionApproved, CreatedAt, AccrualAt, SourceEventKey, StaffID, AssignmentID, PolicyID, PeriodID, AppointmentID)
            VALUES (@id, 'PT_TEACHING', 'ORIGINAL', @rate, @fixed, @amt, 0, @now, @at, @ev, @st, @asg, @pol, @per, @ap);
            SELECT @id AS CommissionID;`, {
            rate: [sql.Decimal(9, 4), pol.Rate == null ? null : Number(pol.Rate)], fixed: M(pol.FixedAmount == null ? null : Number(pol.FixedAmount)),
            amt: M(amount), now: DT(now), at: DT(a.SlotStart), ev: S('PT_COMMISSION:WEB:' + a.AppointmentID), st: I(a.StaffID),
            asg: I(a.AssignmentID), pol: I(pol.PolicyID), per: I(period.PeriodID), ap: I(a.AppointmentID),
        }));
        return { id: 'AP' + a.AppointmentID, commission: amount, commissionId: 'CM' + rec.CommissionID, assignmentId: 'AS' + a.AssignmentID };
    });
}

module.exports = { transferStaff, changeSalary, completeSession };
