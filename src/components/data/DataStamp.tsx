import React from 'react';
// Label under report charts: when the rpt.* snapshot was refreshed, and whether today is counted live.
const hm=(iso:string)=>{const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);return m?`${m[4]}:${m[5]} ${m[3]}/${m[2]}`:iso};
export function DataStamp({at,live,todayNet,source}:{at:string|null;live?:boolean;todayNet?:number;source?:'snapshot'|'live'}){
 if(source==='live')return <p className="data-stamp">Ngày này chưa có trong bảng tổng hợp · tính trực tiếp bằng dbo.usp_OccupancyDay</p>;
 return <p className="data-stamp">{at?`Dữ liệu tổng hợp lúc ${hm(at)}`:'Chưa có dữ liệu tổng hợp'}{live===undefined?'':live?` · hôm nay tính trực tiếp từ hóa đơn (${(todayNet||0).toLocaleString('vi-VN')} đ)`:' · số liệu đến hết ngày hôm qua'}</p>}
