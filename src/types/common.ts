import type {Member} from './member'; export * from './member';
import type {Membership,TrialSession} from './membership'; export * from './membership';
import type {Checkin} from './checkin'; export * from './checkin';
import type {Slot,History,CoachSchedule,PTOutcome} from './appointment'; export * from './appointment';
import type {PackageType,InvoiceLine,Invoice} from './invoice'; export * from './invoice';
import type {Payment,ManualReviewPayment} from './payment'; export * from './payment';
import type {PointTx,LoyaltyDetail} from './loyalty'; export * from './loyalty';
import type {Staff,Commission} from './staff'; export * from './staff';
import type {Product,Stock,StockDoc,Ledger} from './inventory'; export * from './inventory';
import type {Branch} from './branch'; export * from './branch';
export type Role = 'Member'|'Trainer'|'Receptionist'|'Cashier'|'Branch Manager'|'Cashier Manager'|'HR'|'Executive';
export interface DB {branches:Branch[];members:Member[];memberships:Membership[];checkins:Checkin[];slots:Slot[];invoices:Invoice[];payments:Payment[];pointTx:PointTx[];loyaltyDetails:LoyaltyDetail[];staff:Staff[];products:Product[];stock:Stock[];stockDocs:StockDoc[];ledger:Ledger[];commissions:Commission[];trials:TrialSession[];coachSchedules:CoachSchedule[];ptOutcomes:PTOutcome[];manualReviews:ManualReviewPayment[];packagePrices?:Record<string,number>}
export interface Scope {role:Role;actor:string;branch:string}
export interface PageParams extends Scope {view:Record<string,string>}
