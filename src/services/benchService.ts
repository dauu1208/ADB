// "Demo tối ưu" (SQL Server only): GET /api/bench lists the queries, POST /api/bench/:code runs one (server/bench.js).
import {get,post} from './apiClient';
export interface BenchCase {code:string;problem:number;title:string;how:string;baseline:string;optimized:string}
export interface BenchResult {code:string;mode:'baseline'|'optimized';runs:number;elapsedMs:number;sqlCpuMs:number;sqlElapsedMs:number;allMs:number[];logicalReads:Record<string,number>;totalReads:number;rowCount:number;checksum:string;rows:Record<string,unknown>[]}
export const benchService={
 cases:()=>get<BenchCase[]>('/bench'),
 run:(code:string,mode:'baseline'|'optimized',runs=1)=>post<BenchResult>('/bench/'+code,{mode,runs}),
};
