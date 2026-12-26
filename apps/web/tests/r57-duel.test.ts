import { describe, expect, it } from "vitest";
import { Matrix, NullEngine, Scene, Vector3, Viewport } from "@babylonjs/core";
import { CameraRig, playerAnchor } from "../src/game/cameraRig";

describe("守卫交锋取景",()=>{
  it.each([[1366,768],[1000,560],[1024,768]])("%i×%i 俯视下共处屏内，林冠仍向人物让位",(width,height)=>{
    const engine=new NullEngine({renderWidth:width,renderHeight:height,textureSize:256,deterministicLockstep:false,lockstepMaxSteps:1});
    const scene=new Scene(engine);
    const rig=new CameraRig(scene);
    const player={x:4.25,y:.79,z:-9.5};
    const vp=new Viewport(0,0,width,height);
    try {
      for(const radius of [2,9,12,15]) for(let i=0;i<36;i++){
        const angle=i*Math.PI/18;
        const boss={x:player.x+Math.sin(angle)*radius,z:player.z+Math.cos(angle)*radius};
        rig.resetFraming();
        rig.update(player,boss);
        const cam=scene.activeCamera!;
        const transform=cam.getViewMatrix(true).multiply(cam.getProjectionMatrix(true));
        const screen=(p:typeof boss,y:number)=>Vector3.Project(new Vector3(p.x,y,p.z),Matrix.Identity(),transform,vp);
        expect(rig.isBossInFrame(boss)).toBe(true);
        const chest=screen(boss,1.42);
        expect(chest.x/width).toBeGreaterThan(.062);
        expect(chest.x/width).toBeLessThan(.938);
        expect(chest.y/height).toBeGreaterThan(.164);
        expect(chest.y/height).toBeLessThan(.844);
        const actor=screen(player,1.04);
        expect(Math.abs(actor.x/width-.5)).toBeLessThan(.24);
        expect(Math.abs(actor.y/height-.5)).toBeLessThan(.265);
        const anchor=playerAnchor(cam)!;
        expect([anchor.x,anchor.z]).toEqual([player.x,player.z]);
        expect(cam.position.y).toBeLessThan(19.16);
      }
    } finally {scene.dispose();engine.dispose();}
  });

  it("暂停不会带镜头漂移，恢复后平滑拉开，离场回到原构图",()=>{
    const engine=new NullEngine();
    const scene=new Scene(engine),rig=new CameraRig(scene);
    const p={x:0,y:.79,z:0},boss={x:0,z:-15};
    try{
      rig.update(p);
      const eye=scene.activeCamera!, before=eye.position.clone();
      rig.update(p,boss,0);
      expect(eye.position.asArray()).toEqual(before.asArray());
      rig.update(p,boss,1/60);
      expect(Vector3.Distance(eye.position,before)).toBeLessThan(.2);
      for(let i=0;i<90;i++)rig.update(p,boss,1/60);
      expect(rig.isBossInFrame(boss)).toBe(true);
      const middle=eye.position.clone();
      rig.update(p,undefined,0);
      expect(eye.position.asArray()).toEqual(middle.asArray());
      for(let i=0;i<175;i++)rig.update(p,undefined,1/60);
      expect(Vector3.Distance(eye.position,before)).toBeLessThan(.001);
      expect(rig.isBossInFrame({x:100,z:-30})).toBe(false);
    } finally {scene.dispose();engine.dispose();}
  });
});
