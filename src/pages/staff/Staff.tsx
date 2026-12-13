import {Resource} from '../../hooks/Resource';import {params,requestKey} from '../../app/context';

import React from 'react';import {UI,branchName,branchOptions,staffName} from '../../app/context';import {Panel,Button,Select,Input,Badge,Tabs,Modal,Info} from '../../components/common/ui';import {DataTable} from '../../components/data/DataTable';import {staffService} from '../../services/staffService';import {money,today} from '../../utils/format';
import {StaffPageView} from '../../features/hr/StaffPageView';
export function StaffPage({u}:{u:UI}){return <Resource requestKey={requestKey(u,[u.view.q,u.view.branch,u.view.position,u.view.status,u.view.detail])} load={()=>staffService.list(params(u))}>{data=><StaffPageView u={u} d={data}/>}</Resource>}
