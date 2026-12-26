import type { InspectionPort } from "./port";
import { combatProbes } from "./combat";
import { visualProbes } from "./visual";
import { mapProbes } from "./map";
import { saveProbes } from "./save";

/** 保持已有浏览器验收协议。退出时只清除本实例装入的对象。 */
export function exposeInspection(app:object,host:InspectionPort) {
  const api={engine:host.engine,scene:host.scene,app,
    ...combatProbes(host),...visualProbes(host),...mapProbes(host),...saveProbes(host)};
  const surface=window as Window & {__spellweft?:unknown};
  surface.__spellweft=api;
  return ()=>{if(surface.__spellweft===api)delete surface.__spellweft;};
}
