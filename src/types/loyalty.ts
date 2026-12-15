export interface PointTx {id:string;memberId:string;date:string;kind:string;points:number;ref:string}
export interface LoyaltyDetail {memberId:string;monthly:{month:string;amount:number}[];tierHistory:{id:string;date:string;old:string;next:string;reason:string}[];expiringPoints:number;expiryDate:string;nextReview:string}
