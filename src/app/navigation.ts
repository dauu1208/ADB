import {Role} from '../types/common';
export const roles:Role[]=['Member','Trainer','Receptionist','Cashier','Branch Manager','Cashier Manager','HR','Executive'];
export const roleLabel:Record<Role,string>={'Member':'Hội viên','Trainer':'Huấn luyện viên','Receptionist':'Lễ tân','Cashier':'Thu ngân','Branch Manager':'Quản lý chi nhánh','Cashier Manager':'Quản lý thu ngân','HR':'Nhân sự','Executive':'Ban giám đốc'};
const all=roles;export const navigation=[
 {id:'dashboard',name:'Tổng quan',icon:'dashboard',group:'TỔNG QUAN',roles:all,description:'Theo dõi hoạt động và hiệu suất vận hành.'},
 {id:'members',name:'Hội viên',icon:'users',group:'VẬN HÀNH',roles:['Member','Trainer','Receptionist','Cashier','Branch Manager'] as Role[],description:'Hồ sơ, thẻ hội viên, membership và lịch sử.'},
 {id:'checkin',name:'Check-in',icon:'scan',group:'VẬN HÀNH',roles:['Member','Receptionist','Branch Manager'] as Role[],description:'Quầy kiểm soát ra vào và lịch sử quét.'},
 {id:'pt-booking',name:'Lịch PT',icon:'calendar',group:'VẬN HÀNH',roles:['Member','Trainer','Receptionist','Branch Manager'] as Role[],description:'Quản lý khung giờ, giữ chỗ và lịch sử đặt lịch.'},
 {id:'invoices',name:'Hóa đơn',icon:'receipt',group:'KINH DOANH',roles:['Member','Cashier','Cashier Manager','Branch Manager','Receptionist'] as Role[],description:'Tạo hóa đơn, quản lý dòng hàng và phát hành.'},
 {id:'payments',name:'Thanh toán',icon:'wallet',group:'KINH DOANH',roles:['Member','Cashier','Cashier Manager','Branch Manager','Receptionist'] as Role[],description:'Theo dõi giao dịch và phương thức thanh toán.'},
 {id:'refunds',name:'Hoàn tiền',icon:'refund',group:'KINH DOANH',roles:['Cashier','Cashier Manager','Branch Manager'] as Role[],description:'Yêu cầu, phê duyệt và phân bổ hoàn tiền.'},
 {id:'loyalty',name:'Loyalty',icon:'star',group:'KINH DOANH',roles:['Member','Cashier','Receptionist','Branch Manager'] as Role[],description:'Điểm thưởng, chi tiêu 12 tháng và lịch sử hạng.'},
 {id:'staff',name:'Nhân sự',icon:'staff',group:'QUẢN TRỊ',roles:['HR','Branch Manager'] as Role[],description:'Nhân viên, lịch sử phân công, lương và nghỉ phép.'},
 {id:'commissions',name:'Hoa hồng',icon:'chart',group:'QUẢN TRỊ',roles:['Trainer','HR','Branch Manager','Executive'] as Role[],description:'Hoa hồng bán hàng và giảng dạy theo kỳ.'},
 {id:'inventory',name:'Kho',icon:'box',group:'QUẢN TRỊ',roles:['Branch Manager','Cashier','Cashier Manager'] as Role[],description:'Tồn khả dụng, chứng từ và sổ giao dịch kho.'},
 {id:'branches',name:'Chi nhánh',icon:'building',group:'QUẢN TRỊ',roles:['Branch Manager','Executive','HR'] as Role[],description:'Danh mục 12 chi nhánh, dịch vụ và công suất.'},
 {id:'reports',name:'Báo cáo',icon:'chart',group:'QUẢN TRỊ',roles:['Executive','Branch Manager','HR'] as Role[],description:'Báo cáo doanh thu, hội viên, HLV và kho.'},
];
export const allowed=(role:Role,id:string)=>navigation.some(n=>n.id===id&&n.roles.includes(role));
export const demoStaff:Record<Role,string>={'Member':'M0001','Trainer':'S001','Receptionist':'S005','Cashier':'S006','Branch Manager':'S007','Cashier Manager':'CM-B01','HR':'S008','Executive':'S009'};
