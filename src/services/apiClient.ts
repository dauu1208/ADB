import {expire} from '../mocks/handlers/appointmentLifecycle';
import {DB} from '../types/common';import {seed} from '../mocks/data';
const KEY='fitlife-hub-mock-br-v4-review2';
let db:DB=seed();try{const raw=localStorage.getItem(KEY);if(raw)db=JSON.parse(raw)}catch{/* offline preview still works */}
let failNext=false;
export const setMockFailure=()=>{failNext=true};
export const resetMock=()=>{db=seed();try{localStorage.removeItem(KEY)}catch{}};
const copy=<T,>(x:T):T=>JSON.parse(JSON.stringify(x));
export const query=async<T>(fn:(data:DB)=>T):Promise<T>=>{await new Promise(r=>setTimeout(r,130));if(failNext){failNext=false;throw Error('Mô phỏng mất kết nối. Vui lòng thử lại.')}const view=copy(db);view.slots.forEach(x=>expire(view,x));return copy(fn(view))};
export const mutate=async<T>(fn:(data:DB)=>T):Promise<T>=>{await new Promise(r=>setTimeout(r,160));if(failNext){failNext=false;throw Error('Mô phỏng mất kết nối. Vui lòng thử lại.')}const draft=copy(db);draft.slots.forEach(x=>expire(draft,x));const result=fn(draft);db=draft;try{localStorage.setItem(KEY,JSON.stringify(db))}catch{}return copy(result)};

