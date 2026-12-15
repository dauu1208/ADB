import {query,api,write,get} from './apiClient';import {IS_MOCK} from '../app/dataSource';import {uid,now,today} from '../utils/format';import {Checkin,PageParams,DB} from '../types/common';
const areaKey=(area:string)=>['Spa','Sauna','SPA'].includes(area)?'SPA':'TRAINING';
export interface CheckinRow extends Checkin {memberName?:string}
export interface CheckinPage {rows:CheckinRow[];total:number;page:number;size:number;ms?:number;from:string;to:string}
// History tab on SQL Server: GET /api/checkins (CHECK_IN 360k + SCAN_LOG rejected scans), paged 20 rows, default last 7 days.
// The snapshot only carries a sample of check-ins, so it is used for open sessions and the last scan only.
const sqlHistory=(p:PageParams)=>{const v=p.view;return get<CheckinPage>('/checkins',{role:p.role,actor:p.actor,ownBranch:p.branch,branch:p.role==='Member'?undefined:p.branch,member:p.role==='Member'?p.actor:v.member,result:v.result,reason:v.reason,from:v.from,to:v.to,page:v.page})};
const listLocal=(p:PageParams)=>query(d=>{const v=p.view,rows=d.checkins.filter(c=>p.role==='Member'?c.memberId===p.actor:c.branchId===p.branch);const history:CheckinRow[]=rows.filter(c=>(!v.result||c.result===v.result)&&(!v.device||c.device===v.device)&&(!v.member||c.memberId===v.member)&&(!v.reason||c.reason.toLowerCase().includes(v.reason.toLowerCase()))&&(!v.from||Date.parse(c.inAt)>=Date.parse(v.from+'T00:00:00+07:00'))&&(!v.to||Date.parse(c.inAt)<=Date.parse(v.to+'T23:59:59+07:00')));return {open:rows.filter(c=>c.result==='ALLOWED'&&!c.outAt),history,last:rows.find(c=>c.id===v.last),branches:d.branches,members:d.members.filter(m=>rows.some(c=>c.memberId===m.id)).map(({id,name})=>({id,name})),page:null as CheckinPage|null}});
export const checkinService={list:async(p:PageParams)=>{const base=await listLocal(p);if(IS_MOCK||(p.view.tab||'open')!=='history')return base;const page=await sqlHistory(p);return {...base,history:page.rows,page}},
 // Check-in rules: on SQL Server they run inside one transaction (server/writes.js -> scan / checkout); on mock data locally.
 scan:(code:string,branchId:string,area:string,device:string,actor?:string)=>write(()=>api<{id:string}>('POST','/checkins/scan',{code,branchId,area,device,actor}).then(r=>query(d=>{const c=d.checkins.find(x=>x.id===r.id);if(!c)throw Error('Đã ghi nhận lượt quét '+r.id);return c})),d=>mockScan(d,code,branchId,area,device)),
 checkout:(id:string)=>write(()=>api<{id:string}>('POST','/checkins/'+id+'/checkout').then(r=>query(d=>{const c=d.checkins.find(x=>x.id===r.id);if(!c)throw Error('Đã check-out '+r.id);return c})),d=>{const c=d.checkins.find(x=>x.id===id&&x.result==='ALLOWED'&&!x.outAt);if(!c)throw Error('Phiên không còn mở');c.outAt=now();return c})};
function mockScan(d:DB,code:string,branchId:string,area:string,device:string):Checkin{
 const m=d.members.find(x=>[x.id,x.card].includes(code.trim().toUpperCase())),b=d.branches.find(x=>x.id===branchId),areaCode=areaKey(area),time=now(),date=today();
 const hms=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date()).split(':').map(Number),clock=hms[0]*60+hms[1]+hms[2]/60;
 const parse=(x:string)=>{const [h,mm]=x.split(':').map(Number);return h*60+mm};
 const open=parse(b?.openingTime||'05:00'),close=parse(b?.closingTime||'22:00'),cutoff=close-60;
 const active=d.memberships.filter(x=>x.memberId===m?.id&&x.status==='ACTIVE'&&x.start<=date&&x.end>=date);
 const ordinary=active.filter(x=>areaCode==='SPA'?x.packageType==='SPA_SINGLE'&&x.start===date:['GYM','YOGA'].includes(x.packageType||'')&&!!b?.services.includes(x.packageType==='YOGA'?'Yoga':'Gym')).sort((a,c)=>a.end.localeCompare(c.end)||a.id.localeCompare(c.id));
 const slotStart=(s:DB['slots'][number])=>Date.parse(s.date+'T'+s.time+':00+07:00');
 const pt=areaCode==='TRAINING'&&d.slots.find(s=>s.memberId===m?.id&&s.branchId===branchId&&s.status==='BOOKED'&&s.date===date&&Date.now()>=slotStart(s)-1800000&&Date.now()<=slotStart(s)+900000&&(s.source==='Trial'?d.trials.some(t=>t.memberId===m?.id&&t.trialNo===s.trialNo&&t.status==='HELD'&&t.hasPT===true):s.membershipId?active.some(x=>x.id===s.membershipId):active.some(x=>['PT_TERM','PT_SINGLE'].includes(x.packageType||'')&&x.remaining>0)));
 const trial=areaCode==='TRAINING'&&area!=='PT'&&!ordinary.length&&!pt&&m?(d.trials.find(t=>t.memberId===m.id&&t.status==='USED'&&t.hasPT===false&&t.trialDate===date)||d.trials.find(t=>t.memberId===m.id&&t.status==='UNUSED'&&t.hasPT!==true&&!t.revokedAt)):undefined;
 let reason='';
 if(!m)reason='Thẻ không hợp lệ';
 else if(m.status!=='ACTIVE')reason='Hội viên không ACTIVE';
 else if(!b||b.status!=='ACTIVE'||b.closureStartAt&&b.plannedReopenAt&&Date.parse(time)>=Date.parse(b.closureStartAt)&&Date.parse(time)<Date.parse(b.plannedReopenAt))reason='Chi nhánh không hoạt động';
 else if(clock<open||clock>=close)reason='Ngoài giờ mở cửa';
 else if(!b.services.includes(area))reason='Chi nhánh không cung cấp dịch vụ';
 else if(d.checkins.some(x=>x.memberId===m.id&&x.result==='ALLOWED'&&!x.outAt&&areaKey(x.area)===areaCode))reason='ANTI_PASSBACK · Phiên cùng khu vực đang mở';
 else if(d.checkins.filter(x=>x.branchId===branchId&&x.result==='ALLOWED'&&!x.outAt).length>=b.capacity)reason='Chi nhánh đã đủ sức chứa';
 else if(clock>cutoff&&!pt)reason='Qua giờ cuối nhận vào (BR007 · 21:00 mặc định)';
 else if(area==='PT'&&!pt||!ordinary.length&&!pt&&!trial)reason='Không có nguồn quyền hợp lệ cho khu vực / lịch PT';
 if(!reason&&trial){trial.hasPT=false;trial.status='USED';trial.trialDate=date}
 if(!reason&&areaCode==='SPA'&&ordinary[0])ordinary[0].status='USED';
 const c:Checkin={id:uid('CI'),memberId:m?.id||code.trim()||'UNKNOWN',branchId,area,device,inAt:time,outAt:'',result:reason?'REJECTED':'ALLOWED',reason};
 d.checkins.unshift(c);return c;
}
