export const money=(v:number)=>new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND'}).format(v);
export const num=(v:number)=>new Intl.NumberFormat('vi-VN').format(v);
export const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const now=()=>new Date().toISOString();
export const dateTime=(v:string)=>v?new Date(v).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour12:false}):'—';
export const uid=(p:string)=>p+Date.now().toString(36).toUpperCase()+Math.random().toString(36).slice(2,5).toUpperCase();
export const shiftDate=(d:string,n:number)=>{const x=new Date(d+'T12:00:00+07:00'); x.setUTCDate(x.getUTCDate()+n);return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(x)};
export const period=(d=today())=>d.slice(0,7);
