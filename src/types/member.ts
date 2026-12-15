export interface Member {id:string;name:string;phone:string;email:string;status:string;tier:'SILVER'|'GOLD'|'PLATINUM';branchId:string;registered:string;card:string;points:number;spend:number}

export interface MemberListRow extends Member {lastBranchId:string|null;lastCheckinAt:string|null}
export interface MemberInput {name:string;phone:string;email:string;branchId:string;nationalId?:string;gender?:string;dob?:string;actor?:string}
