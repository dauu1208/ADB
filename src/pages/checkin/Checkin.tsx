import {Resource} from '../../hooks/Resource';import {params,requestKey} from '../../app/context';

import React from 'react';import {UI,branchName,memberName,scoped} from '../../app/context';import {Panel,Button,Select,Input,Badge,Tabs,Info} from '../../components/common/ui';import {Icon} from '../../components/common/Icon';import {DataTable} from '../../components/data/DataTable';import {checkinService} from '../../services/checkinService';import {dateTime,today} from '../../utils/format';
import {CheckinView} from '../../features/checkin/CheckinView';
export function Checkin({u}:{u:UI}){return <Resource requestKey={requestKey(u,[u.view.tab,u.view.result,u.view.device,u.view.reason,u.view.from,u.view.to,u.view.last,u.view.member,u.view.page])} load={()=>checkinService.list(params(u))}>{data=><CheckinView u={u} d={data}/>}</Resource>}
