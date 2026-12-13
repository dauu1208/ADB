import type {TrialSession} from '../../types/membership';import {members} from './members';
export const trials:TrialSession[]=members.flatMap(m=>[1,2].map(n=>({memberId:m.id,trialNo:n as 1|2,hasPT:null,trialDate:'',status:m.id==='M0025'?'UNUSED':'LOST'})));
