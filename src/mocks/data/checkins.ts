import {Checkin} from '../../types/common';import {members} from './members';import {today,shiftDate} from '../../utils/format';
export const checkins:Checkin[]=Array.from({length:32},(_,i)=>{const m=members[i%24], d=shiftDate(today(),-Math.floor(i/10));const hour=String(7+i%12).padStart(2,'0');const rejected=i===1||i===6||i===13;return {id:`CI${i+1}`,memberId:m.id,branchId:i<10?'B01':m.branchId,area:i%3===0?'Gym':'Yoga',device:'GATE-'+(i%3+1),inAt:`${d}T${hour}:10:00+07:00`,outAt:rejected||i===3?'':`${d}T${hour}:50:00+07:00`,result:rejected?'REJECTED':'ALLOWED',reason:rejected?(i===1?'Membership hết hạn':i===6?'Quét lặp / phiên đang mở':'Sai dịch vụ'):''}});

// M0013 last check-in at a different branch; rejects never override last valid visit.
checkins.push({id:'CI-CROSS',memberId:'M0013',branchId:'B02',area:'Gym',device:'GATE-2',inAt:shiftDate(today(),-1)+'T18:01:00+07:00',outAt:shiftDate(today(),-1)+'T18:30:00+07:00',result:'ALLOWED',reason:''});
// No recent visits for M0005 (BR107).
for(const c of checkins.filter(x=>x.memberId==='M0005')){c.inAt=shiftDate(today(),-40)+'T10:00:00+07:00';if(c.outAt)c.outAt=shiftDate(today(),-40)+'T10:30:00+07:00'}

checkins.push({id:'CI-INACTIVE',memberId:'M0026',branchId:'B01',area:'Gym',device:'GATE-1',inAt:shiftDate(today(),-40)+'T09:00:00+07:00',outAt:shiftDate(today(),-40)+'T10:00:00+07:00',result:'ALLOWED',reason:''});
