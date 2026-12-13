import {Member,Membership} from '../../types/common';import {today,shiftDate} from '../../utils/format';
const names=['An Nguyễn','Bảo Trần','Chi Lê','Dũng Phạm','Giang Võ','Hà Đặng','Khánh Lý','Lan Hồ','Mai Đỗ','Nam Phan','Oanh Vũ','Phúc Bùi','Quân Huỳnh','Trang Ngô','Vy Đinh','Yến Lâm','Huy Cao','Linh Tạ','Minh Hoàng','Nhi Trương','Sơn Trịnh','Thảo Đoàn','Tú Mai','Vân Lưu'];
export const members:Member[]=names.map((name,i)=>({id:`M${String(i+1).padStart(4,'0')}`,name,phone:`090000${String(i+1).padStart(4,'0')}`,email:`member${i+1}@example.test`,status:i===2?'SUSPENDED':'ACTIVE',tier:i===12?'PLATINUM':2500000+i*450000>=10000000?'GOLD':'SILVER',branchId:`B${String(i%12+1).padStart(2,'0')}`,registered:shiftDate(today(),-i*9-30),card:`CARD${String(i+1).padStart(4,'0')}`,points:100+i*65,spend:i===12?36000000:2500000+i*450000}));
export const memberships:Membership[]=members.map((m,i)=>({id:`MS${i+1}`,memberId:m.id,package:i%2===0?'PT_TERM · 3 tháng':'GYM · 3 tháng',packageType:i%2===0?'PT_TERM':'GYM',start:shiftDate(today(),-30),end:shiftDate(today(),i===1?-2:i===4?3:30+i),branchId:m.branchId,remaining:i===2||i%2!==0?0:8-i%7,trial:0,status:i===1?'EXPIRED':i===2?'FROZEN':'ACTIVE'}));

for(const i of [0,12]){const m=members[i];memberships.push({id:'GYM-'+m.id,memberId:m.id,package:'GYM · 3 tháng',packageType:'GYM',start:shiftDate(today(),-30),end:shiftDate(today(),60),branchId:m.branchId,remaining:0,trial:0,status:'ACTIVE'})}

// New prospect, no paid membership: eligible for two trial sessions.
members.push({id:'M0025',name:'Hội viên thử Demo',phone:'0900000025',email:'trial@example.test',status:'ACTIVE',tier:'SILVER',branchId:'B01',registered:today(),card:'CARD0025',points:0,spend:0});

// B01 fixture for BR107 and BR094 (over 30 days since last visit; expires in 4 days).
members.push({id:'M0026',name:'Hội viên lâu chưa quay lại',phone:'0900000026',email:'return@example.test',status:'ACTIVE',tier:'SILVER',branchId:'B01',registered:shiftDate(today(),-130),card:'CARD0026',points:80,spend:3900000});
memberships.push({id:'MS26',memberId:'M0026',package:'GYM · 3 tháng',packageType:'GYM',start:shiftDate(today(),-85),end:shiftDate(today(),4),branchId:'B01',remaining:0,trial:0,status:'ACTIVE'});
