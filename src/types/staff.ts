export interface Staff {id:string;name:string;position:string;branchId:string;status:string;assignments:{id:string;branchId:string;position:string;start:string;end:string;approver:string}[];salary:number;leave:string}
export interface Commission {id:string;staffId:string;branchId:string;assignmentId:string;kind:'SALES'|'PT_TEACHING';period:string;amount:number;ref:string;status:string}
