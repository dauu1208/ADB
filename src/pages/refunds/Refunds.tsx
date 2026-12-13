import {Resource} from '../../hooks/Resource';import {params,requestKey} from '../../app/context';

import React from 'react';import {UI,branchOptions,branchName,staffName,memberName,scoped} from '../../app/context';import {Panel,Button,Select,Input,Badge,Info,Modal} from '../../components/common/ui';import {DataTable} from '../../components/data/DataTable';import {refundService} from '../../services/refundService';import {money,now} from '../../utils/format';
import {RefundsView} from '../../features/billing/RefundsView';
export function Refunds({u}:{u:UI}){return <Resource requestKey={requestKey(u,[u.view.status,u.view.invoice,u.view.line,u.view.qty,u.view.seal])} load={()=>refundService.list(params(u))}>{data=><RefundsView u={u} d={data}/>}</Resource>}
