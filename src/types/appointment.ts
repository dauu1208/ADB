export interface Slot {id:string;trainerId:string;branchId:string;date:string;time:string;status:'AVAILABLE'|'HELD'|'BOOKED';memberId?:string;source?:string;membershipId?:string;trialNo?:1|2;rescheduleCount?:number;expires?:number;history:History[]}
export interface History {memberId?:string;actor:string;at:string;from:string;to:string;reason:string}
export interface CoachSchedule {id:string;trainerId:string;branchId:string;date:string;startTime:string;endTime:string;status:'ACTIVE'|'CANCELLED'}
export interface PTOutcome {id:string;slotId:string;memberId:string;trainerId:string;branchId:string;date:string;status:'COMPLETED'|'CANCELLED'|'NO_SHOW';rating?:number;reason?:string}
