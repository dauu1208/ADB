import {Resource} from '../../hooks/Resource';import {params,requestKey} from '../../app/context';
import {loyaltyService} from '../../services/loyaltyService';
import React from 'react';import {UI,memberOptions,memberName} from '../../app/context';import {Panel,Select,Input,Badge,Info} from '../../components/common/ui';import {KPI,BarChart} from '../../components/charts/Charts';import {DataTable} from '../../components/data/DataTable';import {money,num,today,shiftDate} from '../../utils/format';
import {LoyaltyView} from '../../features/loyalty/LoyaltyView';
export function Loyalty({u}:{u:UI}){return <Resource requestKey={requestKey(u,[u.view.member,u.view.kind,u.view.from,u.view.to])} load={()=>loyaltyService.list(params(u))}>{data=><LoyaltyView u={u} d={data}/>}</Resource>}
