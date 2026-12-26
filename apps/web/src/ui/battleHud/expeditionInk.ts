/** 只用于地图图例。四个标记沿用实景的角冠、锁扣、三踏盘和拱门轮廓。 */
const art:Record<string,[string,string,string]>={
  exp_hunt:["#541e29","#ffbb85","M5 3l1 5 5 4 2-2 2 2 5-4 1-5m-14 6L3 8m16 1 4-1M8 12l1 6 4 4 4-4 1-6m-8 3 1 1m5-1-1 1"],
  exp_cache:["#512f14","#ffdc77","M4 12h18v9H4zM4 12V9q0-4 4-4h10q4 0 4 4v3m-12 0v4h6v-4M8 6v5m10-5v5"],
  exp_trial:["#203958","#9eeeff","M13 3l4 5-4 5-4-5zm-6 9 4 5-4 5-4-5zm12 0 4 5-4 5-4-5z"],
  exp_gate:["#23302a","#88f4cd","M5 22V12q0-6 8-10 8 4 8 10v10M9 20v-7q0-4 4-6 4 2 4 6v7M3 22h20M13 13v4"],
};
const cache=new Map<string,string>();
export function routeIcon(kind:string) {
  if(!art[kind])return;
  if(!cache.has(kind)){
    const [back,tint,d]=art[kind];
    const illustration='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26"><rect width="26" height="26" fill="'+back+'"/><path d="'+d+'" fill="none" stroke="'+tint+'" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    cache.set(kind,'url("data:image/svg+xml,'+encodeURIComponent(illustration)+'")');
  }
  return cache.get(kind);
}
