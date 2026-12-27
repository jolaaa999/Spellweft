/**
 * 仅供游戏主批次使用。输入是沿着真实飞行方向的局部坐标和飞弹自身的相位。
 * x 是高温细丝，y 是流动的色团，z 是冷却后的缺口。三者均为连续函数。
 */
export const flux = `
vec3 currents(vec2 p, float material, float aa) {
  float x = p.x, y = p.y;
  float t = 6.2831853 * fract(material);
  float back = 1.-smoothstep(-.82,.71,x);
  float u = 5.7*x+t;
  float v = 1.31*y-.14*back*sin(u)-.054*sin(2.*u-5.*y);
  float seam = v+.16*sin(3.2*x-t+v*3.1);
  float cloud = .5+.29*sin(7.*v+u)+.21*sin(16.*v-2.*u+1.6*sin(u));
  float fork = abs(v+.21)-.46*abs(x-.18);
  if (material < 2.) {
    // 炽焰在迎风面聚集，分叉从亮根向后梳开。
    seam = v+.17*back*sin(2.*u);
    fork = abs(v+.062)-(.049+.42*back)*(.78+.21*sin(u));
  } else if (material < 3.) {
    // 冰晶的纹理随飞弹前进，只有掠过断面的光在流动。
    seam = y+.092*abs(x+.18)-.036;
    fork = abs(y+.08)-.49*abs(x-.24)+.036;
    cloud = .21+.35*smoothstep(-.03,.03,y-.13*x)+.44*rim(x+.31*y-.79*sin(t),.29);
  } else if (material < 4.) {
    // 雷脉沿折点爬行。折点随时间连续移动，避免逐帧随机闪烁。
    seam = y-.32*abs(sin(u))+.17;
    fork = abs(y-.06)-.37*abs(sin(3.4*x-t));
  } else if (material < 5.) {
    seam = v+.145*sin(u+2.*v);
    fork = abs(v+.18*sin(u+.9))-.25;
  }
  float vein = max(rim(seam,.091+aa*.83),.77*rim(fork,.054+.73*aa));
  float holes = smoothstep(.57,.95,.53*cloud+.47*(.5+.5*sin(19.*y+2.*u+sin(u))));
  return vec3(vein,cloud,holes*(.19+.81*back));
}

// 入射侧短、穿出侧长。扇面每个角区只解算一根碎丝，不为每根亮丝创建独立面片。
// 相位是一段从接触点向外行进的时间，外侧先离开，尾端随后熄灭。
vec3 splinters(vec2 p, float age, bool kill, float aa) {
  float r = length(p);
  float theta = atan(p.y,p.x+.00001);
  float axial = max(0.,p.x / max(.017,r));
  float count = kill ? 19. : 11.;
  float sector = theta*.15915494*count+.5;
  float index = floor(sector);
  float seed = fract((index+15.)*.61803399);
  float angle = (fract(sector)-.5+.42*(seed-.5))*6.2831853/count;
  float wave = 1.-(1.-age)*(1.-age);
  float end = (.18+.82*wave)*(.60+.38*seed)*(.49+.51*axial);
  float root = end*(.12+.84*wave);
  float width = (.012+.025*seed)*(1.-.72*wave)+aa*.4;
  float line = rim(r*angle,width);
  float cut = smoothstep(root-.05,root+.02,r)*(1.-smoothstep(end-.035,end+.04,r));
  float tip = rim(r-end,.039)*rim(r*angle,width*.9);
  float streak = line*cut*(.78+.22*axial);
  float core = bell(r*(3.7+7.*wave))*(1.-wave);
  return vec3(streak+.66*tip+core, .31*streak+.66*tip+.59*core,.83+.17*axial);
}
`;
