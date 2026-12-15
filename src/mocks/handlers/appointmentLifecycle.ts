import type {DB,Slot} from '../../types/common';import {now} from '../../utils/format';
export function change(s:Slot,to:Slot['status'],actor:string,reason:string){s.history.push({memberId:s.memberId,actor,at:now(),from:s.status,to:to==='AVAILABLE'?'CANCELLED':to,reason});s.status=to}
export function clear(s:Slot){delete s.memberId;delete s.source;delete s.membershipId;delete s.trialNo;delete s.rescheduleCount;delete s.expires}
export function releaseTrial(d:DB,s:Slot,lost=false){if(s.source!=='Trial')return;const t=d.trials.find(t=>t.memberId===s.memberId&&t.trialNo===s.trialNo);if(!t)return;t.status=lost||!!t.revokedAt?'LOST':'UNUSED';if(t.status==='UNUSED')t.trialDate=''}
export function expire(d:DB,s:Slot){if(s.status==='HELD'&&(s.expires||0)<=Date.now()){releaseTrial(d,s);change(s,'AVAILABLE','SYSTEM','HOLD_EXPIRED · không trừ buổi');clear(s)}}
