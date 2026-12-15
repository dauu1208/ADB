import type {PackageType} from './invoice';
export interface Membership {id:string;memberId:string;package:string;start:string;end:string;branchId:string;remaining:number;trial:number;status:string;packageType?:PackageType;invoiceId?:string;lineId?:string;originalEnd?:string;pricePaid?:number;totalSessions?:number}
export interface TrialSession {memberId:string;trialNo:1|2;hasPT:boolean|null;status:'UNUSED'|'HELD'|'USED'|'LOST';trialDate:string;revokedAt?:string}
