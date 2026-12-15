import React from 'react';import {Panel,Button,Info} from '../common/ui';
export function LoadingState(){return <div className="loading-panel"><div className="spinner"/><b>Đang tải dữ liệu...</b><div className="skeleton"/><div className="skeleton"/></div>}
export function ErrorState({message,retry}:{message:string;retry:()=>void}){return <Panel title="Không tải được dữ liệu"><Info>{message}</Info><Button onClick={retry}>Thử lại</Button></Panel>}
