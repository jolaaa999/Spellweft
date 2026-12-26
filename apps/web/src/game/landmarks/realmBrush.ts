/**
 * 六区物件使用同一批次。0 号图格的纯白区用 v 指定质地，依场景位置描出细纹。
 * 纹理不依赖物体的三角剖分，不会在重建地形时偏移，也不需要额外采样器。
 */
export const realmBrush = `
float weftGrain(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .11369, .13787));
  q += dot(q, q.yzx + 19.19);
  return fract((q.x + q.y) * q.z);
}

float weftWash(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f*f*(3.0-2.0*f);
  vec2 a = vec2(weftGrain(cell), weftGrain(cell+vec2(1.,0.)));
  vec2 b = vec2(weftGrain(cell+vec2(0.,1.)), weftGrain(cell+1.));
  vec2 c = mix(a,b,f.y);
  return mix(c.x,c.y,f.x);
}

vec3 weftEnamel(vec3 base, vec3 p, float kind) {
  // 从两条不同斜率的投影取样，避免垂直立柱和水平面拉长同一组笔触。
  vec2 u = vec2(p.x + p.z * .31 - p.y * .51, p.z * .72 - p.x * .27 + p.y);
  vec2 v = vec2(p.z - .76*p.x, p.y + .31*p.x + .27*p.z);
  float brush = weftWash(3.9*u) - .5;
  float fleck = weftWash(vec2(v.x+v.y*.59+brush*.24,v.y) * vec2(8.,25.)) - .5;
  float pigment = weftWash((u+fleck*.027)*vec2(16.,8.));
  float value = .963 + .15*brush + .11*fleck;
  vec3 tint = vec3(0.);
  if (kind < 2.5) {
    // 风化石面。断续的凿痕与冷色苔斑，凹槽外侧留一点高光。
    float layer = fract(v.y*4.2 + brush*.51 + fleck*.13);
    float face = smoothstep(.35, .75, pigment);
    value += face * (.12*smoothstep(.93,1.,layer) - .28*(1.-smoothstep(.01,.085,layer)));
    tint += vec3(-.037,.032,.009) * smoothstep(.1,.42,brush);
  } else if (kind < 3.5) {
    // 顺木纹断开的深浅条带。
    float w = fract(9.3*v.x + brush*.74 + .14*pigment);
    value += (.5 - smoothstep(.28,.91,w))*.13 - .16*(1.-smoothstep(.02,.19,w));
    tint += vec3(.053,.026,.006)*smoothstep(.43,.82,pigment);
  } else if (kind < 4.5) {
    // 暗铜锈斑和磨损后的暖边，金属从不整体发白。
    float oxidized = smoothstep(.28,.51,brush-fleck*.46);
    value += .13*fleck - .18*oxidized;
    tint += vec3(-.08,.036,.047)*oxidized;
    tint += vec3(.119,.091,.048)*smoothstep(.80,.99,pigment);
  } else if (kind < 5.5) {
    // 晶簇的内部折射带不随相机跳动。
    float f = fract((u.x+.35*u.y)*2.7 + brush*.15);
    value += .09*f;
    tint += vec3(.08,.136,.17) * (1.-smoothstep(.018,.077,abs(f-.66))) * (.4+pigment);
    tint += vec3(-.01,.017,.054) * smoothstep(-.05,.45,brush);
  } else if (kind < 6.5) {
    // 菌盖和花叶上的碎色。
    value += .14*(pigment-.5) + .1*brush;
    tint += vec3(.083,.071,.019)*smoothstep(.73,.94,pigment);
    tint += vec3(.005,.013,.045)*(1.-smoothstep(.1,.64,pigment));
  } else {
    // 积雪的浅蓝灰背光，稀疏地提亮冰粒。
    value = .949 + .111*brush + .083*fleck;
    tint = vec3(-.043,-.012,.033)*(1.-smoothstep(.22,.75,pigment));
    tint += vec3(.064,.082,.091)*smoothstep(.85,.98,pigment);
  }
  vec3 color = max(vec3(0.), base*value + tint);
  // 亮部铺一层薄釉，保留颜色关系。
  return color - .47*max(color-vec3(.843,.851,.883),vec3(0.));
}
`;
