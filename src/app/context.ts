import type {Role,Branch,Scope,PageParams} from '../types/common';import type {Option} from '../components/common/ui';
export interface UI extends Scope {branches:Branch[];displayName:string;page:string;view:Record<string,string>;revision:number;set:(key:string,value:string)=>void;setMany:(values:Record<string,string>)=>void;busy:boolean;run:(fn:()=>Promise<unknown>,message:string,after?: (result:any)=>void,onError?:(message:string)=>void)=>void;notify:(message:string,error?:boolean)=>void;go:(id:string,view?:Record<string,string>)=>void;confirm:(message:string,action:()=>void)=>void}
export const params=(u:UI):PageParams=>({role:u.role,actor:u.actor,branch:u.branch,view:u.view});
export const requestKey=(u:UI,filters:unknown)=>JSON.stringify([u.role,u.actor,u.branch,u.revision,filters]);
type Named={id:string;name:string}; type Catalog={branches?:Named[];members?:Named[];staff?:Named[];products?:Named[]};
export const branchOptions=(d:Catalog):Option[]=>(d.branches||[]).map(b=>({value:b.id,label:b.name}));
export const memberOptions=(d:Catalog,role?:Role,actor?:string):Option[]=>(d.members||[]).filter(m=>role!=='Member'||m.id===actor).map(m=>({value:m.id,label:`${m.id} · ${m.name}`}));
export const branchName=(d:Catalog,id:string)=>(d.branches||[]).find(b=>b.id===id)?.name||id||'—';
export const memberName=(d:Catalog,id:string)=>(d.members||[]).find(m=>m.id===id)?.name||id||'—';
export const staffName=(d:Catalog,id:string)=>(d.staff||[]).find(m=>m.id===id)?.name||id||'—';
export const productName=(d:Catalog,id:string)=>(d.products||[]).find(m=>m.id===id)?.name||id||'—';
export const scoped=(u:Scope,branchId:string)=>u.role==='Executive'||u.role==='HR'||branchId===u.branch;
export const productOptions=(d:Catalog):Option[]=>(d.products||[]).map(p=>({value:p.id,label:p.name}));
