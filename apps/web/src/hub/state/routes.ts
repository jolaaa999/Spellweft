/** 路径只在此处声明。入口、面包屑、Esc 与查看详情都从相同记录读取。 */
const direct={
  "/login":"login", "/menu":"menu", "/game":"game", "/adventure/prepare":"prepare",
  "/characters":"characters", "/talents":"talents", "/settings":"settings", "/profile":"profile",
} as const;
const sections={
  workshop:["research","spells","relics","storage","facilities"],
  grimoire:["spells","modifiers","triggers","wands"],
  journal:["daily","records","quests","achievements","history","exploration","bestiary"],
} as const;
export type ScreenKey = typeof direct[keyof typeof direct] | keyof typeof sections | "skills";
export interface HubRoute {
  path:string;
  screen:ScreenKey;
  parent:string;
  mode?:string;
}

const routes=new Map<string,HubRoute>();
for(const [path,screen] of Object.entries(direct)){
  routes.set(path,{path,screen,parent:"/menu"});
}
for(const screen of Object.keys(sections) as (keyof typeof sections)[]){
  const parent="/"+screen;
  routes.set(parent,{path:parent,screen,parent:"/menu",mode:"index"});
  for(const child of sections[screen]){
    const path=parent+"/"+child;
    routes.set(path,{path,screen,parent,mode:child});
  }
}
export function resolvePage(value:string):Readonly<HubRoute> {
  const path=(value.split("?")[0]??"").trim();
  if(/^\/characters\/[^/]+\/skills$/.test(path))return {path,screen:"skills",parent:"/characters"};
  return routes.get(path)??routes.get("/menu")!;
}
