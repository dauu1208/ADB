export const route=()=>location.hash.replace(/^#\/?/,'').split('?')[0]||'dashboard';
export const go=(id:string)=>{location.hash='/'+id};
