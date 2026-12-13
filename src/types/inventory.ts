export interface Product {id:string;name:string;sku:string;price:number;category:string}
export interface Stock {productId:string;branchId:string;onHand:number;reserved:number;damaged?:number}
export interface StockDoc {id:string;type:'RECEIPT'|'TRANSFER'|'ADJUSTMENT';productId:string;qty:number;source:string;dest:string;reason:string;status:string;requester:string;approver:string;date:string;shippedAt?:string;receivedAt?:string;goodReceivedQty?:number;damagedReceivedQty?:number;missingQty?:number;receivedBy?:string}
export interface Ledger {id:string;docId:string;productId:string;branchId:string;delta:number;date:string;reason:string;transactionType?:string}
