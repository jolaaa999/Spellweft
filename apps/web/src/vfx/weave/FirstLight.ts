/**
 * +X 是真实投影方向。前三种笔触合并了暗边、切面和亮芯，最低档只需一片。
 * 返回覆盖率、受光和明度，交给 InkBatch 统一做预乘混合。沿用 Shape 43–47。
 */
export const firstLight = `
vec3 firstLight(vec2 p, float k, float aa) {
  vec2 q = abs(p);
  float x = p.x, y = p.y;
  float phase = 6.2831853*fract(k);
  float d, heat, shade;
  // 四边只在轮廓尖端附近裁掉半像素的余光。
  float cap = 1.-smoothstep(.927,1.,max(q.x,q.y));
  if (k < 44.) {
    // 火花弹。前端饱满，背风面劈为两股，一短一长。星核内有一条斜向流动的十字芒。
    vec2 h = vec2(x-.084,y);
    float spark = abs(h.x)*1.18 + abs(y)*1.09 + abs(h.x*y)*5.1;
    float sun = length(h*vec2(1.64,1.49))-.68;
    float stream = abs(q.y+.46*x+.054*sin(phase+4.*x))+.22*abs(x+.26)-.232;
    stream = max(stream,max(x-.028,-x-.86+.092*sign(y)));
    d = min(min(.61*(spark-.94),sun),stream);
    float ray = abs(h.x+.18*y)+abs(y-.18*h.x)+13.*abs((h.x+.18*y)*(y-.18*h.x));
    heat = .87*rim(ray,.91)+.52*rim(sun+.115,.124)+.52*rim(stream+.12,.09);
    shade = .78+.21*smoothstep(-.21,.22,y+.47*x);
  } else if (k < 45.) {
    // 雷弧。两处折角有不同倾角，桥接的亮脊和放电分叉随相位偏摆，端点收在轴上。
    float bend = .064*sin(phase);
    float lineY = mix(0.,.265+bend,clamp((x+.94)/.57,0.,1.));
    lineY = mix(lineY,-.284+.51*bend,clamp((x+.37)/.4,0.,1.));
    lineY = mix(lineY,.127-.56*bend,clamp((x-.03)/.38,0.,1.));
    lineY = mix(lineY,0.,clamp((x-.41)/.53,0.,1.));
    float band = abs(y-lineY);
    float trunk = band - min(.342,.54*(.97-q.x));
    float split = abs(y-.265-bend-.92*(x+.37))+.45*abs(x+.12)-.162;
    float prong = abs(y+.284-.51*bend+1.64*(x-.03))+.42*abs(x-.2)-.163;
    d = min(trunk,min(split,prong));
    heat = .85*rim(band,.157+aa)+.65*rim(min(split,prong)+.09,.087);
    shade = .78+.22*smoothstep(-.12,.09,y-lineY);
  } else if (k < 46.) {
    // 冰锥。六面刃在偏后方最厚，暗侧和雪青色亮侧沿斜脊相交，掠光从根部扫至尖端。
    float face = max(q.y-.56*(.962-x), q.y-1.31*(x+.787));
    float barb = max(q.y-.43+.59*x,-q.y+.056-.616*x);
    d = min(face,max(barb,abs(x+.428)-.445));
    float ridge = y-.107*(1.-x);
    float plane = q.y+.295*x-.286;
    float glint = cos(phase-4.28*(x+.31*y));
    heat = .73*rim(ridge,.094+aa)+.43*rim(plane,.066+aa)+.73*smoothstep(.82,1.,glint);
    shade = .58+.42*smoothstep(-aa,aa,ridge);
    shade += .14*smoothstep(-aa,aa,-plane);
  } else if (k < 47.) {
    // 撞击后沿入射轴展开的气刃，中间留空，不暗示范围或额外攻击。
    float bow = x-.61+1.48*y*y;
    float crease = abs(bow+.41)-.083;
    d = min(abs(bow)-.245,crease+.124*abs(y-.32))+.246*y*y;
    heat = .69*rim(bow-.091,.149)+.36*rim(crease+.041,.085);
    shade = .82+.17*cos(phase+3.4*y);
  } else {
    // 翎片。长羽和短羽同根，翼尖随真实飞行相位张合。
    float hull = 1.-x*x;
    float slope = y-.33*hull-.149*sin(phase+3.*x)*hull;
    float sail = abs(slope)-.318*hull;
    float seam = abs(slope+.39*hull+.17*(1.-x))-.152*hull;
    d = min(sail,seam);
    heat = .61*rim(slope-.136*hull,.125)+.54*rim(seam+.091,.125);
    shade = .76+.23*smoothstep(-.14,.095,slope);
  }
  float body = 1.-smoothstep(-aa,aa,d);
  float outline = 1.-smoothstep(.085-aa,.085+aa,d);
  float hot = clamp(heat+.34*rim(d+.08,.069),0.,.85);
  float tone = mix(.19,min(1.,shade+.29*hot),body);
  return vec3(cap*(.95*outline+.34*body),body*hot,tone);
}
`;
