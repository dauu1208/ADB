import {Member,MemberListRow,MemberInput,Scope} from '../types/common';import {query,api,write,get} from './apiClient';import {IS_MOCK} from '../app/dataSource';import type {DB} from '../types/common';import {nextReviewDate} from './rulesV4';import {scopedMembers,lastRow} from '../mocks/handlers/scope';import {today} from '../utils/format';
export interface MemberFilters extends Scope {search?:string;status?:string;tier?:string;from?:string;to?:string;page?:number;size?:number;sort?:'name'|'tier'|'registered';desc?:boolean}
export interface MemberPage {rows:MemberListRow[];total:number;page:number;size:number;ms?:number;scopeTotal?:number}
export interface MemberDetail {member:MemberListRow;memberships:import('../types/membership').Membership[];trials:import('../types/membership').TrialSession[];checkins:import('../types/checkin').Checkin[];slots:import('../types/appointment').Slot[];pointTx:import('../types/loyalty').PointTx[];staff:{id:string;name:string}[]}
export interface MemberService {list(p:MemberFilters):Promise<MemberPage>;getById(id:string,s:Scope):Promise<MemberDetail>;create(p:MemberInput):Promise<Member>;update(id:string,p:MemberInput):Promise<Member>}
// SQL Server: list = GET /api/members/search (paged 20/page, searches code, phone, CCCD, card, name); detail = GET /api/members/:id.
const sqlList=(p:MemberFilters)=>get<MemberPage>('/members/search',{q:p.search,status:p.status,tier:p.tier,from:p.from,to:p.to,page:p.page,size:20,sort:p.sort,desc:p.desc,role:p.role,actor:p.actor,ownBranch:p.branch});
const sqlDetail=(id:string,s:Scope)=>{if(s.role==='Member'&&id!==s.actor)return Promise.reject(Error('Không tìm thấy hội viên trong phạm vi'));return get<MemberDetail>('/members/'+encodeURIComponent(id))};
export const memberService:MemberService={list:p=>IS_MOCK?mockList(p):sqlList(p),getById:(id,s)=>IS_MOCK?mockDetail(id,s):sqlDetail(id,s),
 create:p=>write(()=>api<{id:string}>('POST','/members',p).then(r=>sqlDetail(r.id,{role:'Executive',actor:'',branch:''}).then(x=>x.member)),d=>mockCreate(d,p)),
 update:(id,p)=>write(()=>api<{id:string}>('PUT','/members/'+id,p).then(r=>sqlDetail(r.id,{role:'Executive',actor:'',branch:''}).then(x=>x.member)),d=>mockUpdate(d,id,p))};
const mockList=(p:MemberFilters)=>query(d=>{const rows=scopedMembers(d,p).filter(m=>(!p.search||[m.id,m.name,m.phone].join(' ').toLowerCase().includes(p.search.toLowerCase()))&&(!p.status||m.status===p.status)&&(!p.tier||m.tier===p.tier)&&(!p.from||m.registered>=p.from)&&(!p.to||m.registered<=p.to)).map(m=>lastRow(d,m));if(p.sort)rows.sort((a,b)=>a[p.sort!].localeCompare(b[p.sort!],'vi')*(p.desc?-1:1));const size=p.size||10,page=Math.min(Math.max(1,p.page||1),Math.max(1,Math.ceil(rows.length/size)));return {rows:rows.slice((page-1)*size,page*size),total:rows.length,page,size}});
const mockDetail=(id:string,s:Scope)=>query(d=>{const m=scopedMembers(d,s).find(x=>x.id===id);if(!m)throw Error('Không tìm thấy hội viên trong phạm vi');return {member:lastRow(d,m),memberships:d.memberships.filter(x=>x.memberId===id),trials:d.trials.filter(x=>x.memberId===id),checkins:d.checkins.filter(x=>x.memberId===id),slots:d.slots.filter(x=>x.memberId===id),pointTx:d.pointTx.filter(x=>x.memberId===id),staff:d.staff.map(({id,name})=>({id,name}))}});
function mockCreate(d:DB,p:MemberInput):Member{
 if(!p.name.trim()||!/^\d{9,11}$/.test(p.phone))throw Error('Tên bắt buộc; số điện thoại 9–11 chữ số');
 if(d.members.some(x=>x.phone===p.phone))throw Error('Số điện thoại đã tồn tại');
 const n=Math.max(0,...d.members.map(x=>Number(x.id.slice(1))||0))+1,id='M'+String(n).padStart(4,'0'),date=today();
 const m:Member={id,name:p.name.trim(),phone:p.phone,email:p.email||'',branchId:p.branchId,registered:date,card:'CARD'+id.slice(1),tier:'SILVER',status:'ACTIVE',points:0,spend:0};
 d.members.push(m);d.trials.push(...[1,2].map(trialNo=>({memberId:id,trialNo,hasPT:null,trialDate:'',status:'UNUSED'} as DB['trials'][number])));
 d.loyaltyDetails.push({memberId:id,monthly:[],tierHistory:[{id:'TH-'+id,date,old:'—',next:'SILVER',reason:'Tạo hồ sơ'}],expiringPoints:0,expiryDate:'',nextReview:nextReviewDate(date)});
 return m;
}
function mockUpdate(d:DB,id:string,p:MemberInput):Member{
 const m=d.members.find(x=>x.id===id);if(!m)throw Error('Không tìm thấy hội viên');
 if(!p.name.trim()||!/^\d{9,11}$/.test(p.phone))throw Error('Tên và số điện thoại hợp lệ là bắt buộc');
 if(d.members.some(x=>x.id!==id&&x.phone===p.phone))throw Error('Số điện thoại đã tồn tại');
 Object.assign(m,{name:p.name.trim(),phone:p.phone,email:p.email||'',branchId:p.branchId||m.branchId});return m;
}
