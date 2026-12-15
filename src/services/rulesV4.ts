// Business Rules v4: BR007, BR078, BR082, BR087, BR093, BR121–122, BR125, BR150, BR169.
export const TIER_RULE={SILVER:{threshold:0,rate:0,multiplier:100},GOLD:{threshold:10000000,rate:5,multiplier:120},PLATINUM:{threshold:30000000,rate:10,multiplier:150}} as const;
export const tierRule=(tier:string)=>TIER_RULE[tier as keyof typeof TIER_RULE]||TIER_RULE.SILVER;
export const eligibleTier=(spend:number)=>spend>=30000000?'PLATINUM':spend>=10000000?'GOLD':'SILVER';
export const POINT_VALUE=5000, MAX_POINTS=10, HOLD_MS=300000, MIN_BOOK_MS=7200000, MAX_BOOK_MS=21*86400000, LATE_CANCEL_MS=43200000;
export const pointsCents=(value:number)=>Math.round(value*100);
export const earnPoints=(total:number,multiplier:number)=>Math.floor(Math.floor(total/10000)*multiplier/10)/100;
export const nextReviewDate=(d:string)=>new Date(Date.UTC(Number(d.slice(0,4)),Number(d.slice(5,7)),1)).toISOString().slice(0,10);
export const addMonthsEnd=(date:string,months:number)=>{const [y,m,d]=date.split('-').map(Number),last=new Date(Date.UTC(y,m-1+months+1,0)).getUTCDate(),end=new Date(Date.UTC(y,m-1+months,Math.min(d,last)-1));return end.toISOString().slice(0,10)};
