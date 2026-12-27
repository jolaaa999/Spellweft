/** 三种攻击面的内纹保留各地铸造痕迹，轮廓之外的像素始终丢弃。 */
export const vigilTracery = `
uniform float realm;

float jewel(vec2 p, vec2 radius) {
  vec2 uv = abs(p / radius);
  return stroke(uv.x + uv.y - 1., .12);
}

// 遗迹按十二刻走针，深渊以月潮向回倒卷。径向量使用米，带宽只是装饰参考。
float insideRing(float turn, float r, float warning) {
  float q = (r - span.z) / (span.x - span.z);
  if (realm < 4.5) {
    float dial = tooth(turn * 12.);
    float seconds = stroke(tooth(turn * 60.), .046) * smoothstep(.53, .73, q);
    float arc = stroke(q - .43, .014) * smoothstep(.06, .22, dial);
    float brass = jewel(vec2(dial, q-.5), vec2(.087,.265));
    float ticks = stroke(dial, .011) * (.28 + .72 * smoothstep(.43,.78,q));
    float moving = stroke(tooth(turn + warning), .003 + .006 * abs(q-.5));
    return max(max(seconds*.67,arc*.69),max(max(brass,ticks),moving));
  }
  float curve = q - .52 - .17 * cos(turn * TAU * 6. + 4. * warning);
  return max(stroke(curve,.025),.71 * stroke(curve + .18,.009)) *
         (1. - smoothstep(.34,.49,tooth(turn * 12.)));
}

float alongBar() {
  vec2 p = abs(at/span.xy);
  if (realm == 4.) {
    // 有棱的双头铜指针与空心转轴。完整长方形保留红色薄边。
    float axle = length(at);
    float edge = stroke(p.y-.32*(1.-p.x)-.075,.014) * smoothstep(.25,.49,axle);
    float head = jewel(vec2(p.x-.82, p.y), vec2(.13,.39));
    float hub = max(stroke(axle - .34,.019),stroke(axle-.17,.022));
    float pin = stroke(at.y,.019) * smoothstep(.33,.54,axle) * (1.-smoothstep(.72,.84,p.x));
    return max(max(edge,.56*pin),max(hub,head));
  }
  if (realm == 2.) {
    float needle = stroke(p.y - (1.-p.x) * .65,.024);
    return max(needle,stroke(tooth(5.*p.x + .4*p.y),.047)*.72) * (1.-smoothstep(.55,.92,p.y));
  }
  return stroke(tooth(1.14*abs(at.x) + .81*p.y),.06) * (1.-smoothstep(.45,.85,p.y));
}

float inPetal(float turn, float r) {
  float armCount = realm == 0. ? 5. : (realm == 3. ? 3. : 6.);
  float a = turn * TAU * armCount;
  float q = r / span.x;
  float leaf = stroke(q - .39 - .26*cos(a),.014);
  float spine = stroke(tooth(turn * armCount),.008) * smoothstep(.2,.38,q) * (1.-smoothstep(.42,.75,q));
  float dotRing = stroke(q - .44,.035) * (1.-smoothstep(.015,.055,tooth(turn * armCount)));
  return max(.75*leaf,max(spine,dotRing));
}
`;
