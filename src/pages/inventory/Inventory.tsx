import {Resource} from '../../hooks/Resource';import {params,requestKey} from '../../app/context';

import React from 'react';import {UI,branchOptions,branchName,productName,productOptions,staffName,scoped} from '../../app/context';import {Panel,Button,Select,Input,Badge,Tabs,Modal,Info} from '../../components/common/ui';import {DataTable} from '../../components/data/DataTable';import {KPI} from '../../components/charts/Charts';import {inventoryService} from '../../services/inventoryService';import {StockDoc} from '../../types/common';import {money} from '../../utils/format';
import {InventoryView} from '../../features/inventory/InventoryView';
export function Inventory({u}:{u:UI}){return <Resource requestKey={requestKey(u,[u.view.q])} load={()=>inventoryService.list(params(u))}>{data=><InventoryView u={u} d={data}/>}</Resource>}
