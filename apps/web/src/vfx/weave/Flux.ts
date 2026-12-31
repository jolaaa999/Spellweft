/**
 * 局部像素场只用于飞行中的主形、撞击和元素微粒。
 * 只读现有顶点提供的方向、形态、材质和相位。所有颜色预乘，无采样器。
 */
export const flux = `
float cellHash(vec2 v) {
  vec3 a=fract(v.xyx*vec3(.1031,.11369,.13787));
  a+=dot(a,a.yzx+19.19);
  return fract((a.x+a.y)*a.z);
}

// 光脚跟随真实弹位，粗糙面和零碎反光锚在世界平面。局部轴 x 始终沿入射方向。
// 行进态的小数是离地程度，余迹态是一次性的冷却进度，两者都不读取渲染时钟。
vec4 groundLight(vec2 p,vec2 world,float k,vec4 color) {
  float r2=dot(p,p);
  if(r2>=1.) return vec4(0.);
  float hit=step(57.,k);
  float family=floor(k)-52.-5.*hit;
  float t=fract(k);
  float focus=1.-t*(1.-hit);
  vec2 rock=world*9.;
  vec2 grid=floor(rock);
  vec2 uv=abs(fract(rock)-.5);
  float grain=cellHash(grid);
  float mineral=cellHash(floor(world*3.));
  float chip=(1.-smoothstep(.24,.5,max(uv.x,uv.y)))*smoothstep(.62,.96,grain);
  float x=p.x,y=p.y;
  float ridge;
  vec3 hot;
  if(family<.5) {
    // 炽点从两条朝后的炭缝透出，冷却时只留下断续余烬。
    float fork=max(0.,.19-.33*x);
    ridge=rim(y+.09*x,.24)+.75*rim(abs(y-.07*x)-fork,.12);
    hot=vec3(1.,.74,.18);
  } else if(family<1.5) {
    // 冰片沿主脊分叉，交错的短切面不构成闭环。
    float vein=abs(y)+.55*x;
    ridge=rim(y,.105)+.9*rim(vein-.28,.096)+.57*rim(vein-.59,.071);
    hot=vec3(.43,.96,1.);
  } else if(family<2.5) {
    // 闪电的锯齿和支叉只沿地表延伸，一次击中不会重复闪烁。
    float tooth=abs(fract(1.81*x+.44)-.5)-.23;
    ridge=rim(y+.71*tooth,.154)+.72*rim(abs(y)-.34*x-.24+.22*tooth,.093);
    hot=vec3(.48,.94,1.);
  } else if(family<3.5) {
    // 毒液顺地面低洼散成斑驳小洲，保留没有受光的缝隙。
    vec2 pore=p+vec2(.3,-.19);
    vec2 fleck=p-vec2(.28,-.21);
    ridge=.8*smoothstep(.27,.87,mineral)+bell(7.*dot(pore,pore))+bell(12.*dot(fleck,fleck));
    hot=vec3(.76,1.,.15);
  } else {
    // 奥术在撞点两侧各折出一束弯曲的紫色余辉。
    float bend=y-.25*x;
    ridge=rim(bend-.56*x*x+.15,.19)+.82*rim(bend+.72*x*x-.22,.13);
    hot=vec3(.98,.55,1.);
  }
  float fall=1.-r2;
  float veins=min(1.,ridge)*(.53+.47*mineral);
  float wash=fall*fall*(.52+.17*mineral+.088*grain)*(1.-.57*hit);
  float facets=fall*(.52*veins+.64*chip)*(.4+.6*focus);
  float strength=wash+facets*(.61+.71*hit);
  float heat=clamp((.16+.44*veins+.56*chip)*focus*(1.-.83*t*hit),0.,.94);
  // 预乘混合保留地表纹理。暗地抬色，亮地接近原亮度，重叠时也不做加法累白。
  return vec4(mix(color.rgb,hot,heat),1.)*min(.48,color.a*strength);
}

// 在弹心建立随弹平移的屏幕正方格。导数给出投影基底，斜射不把方粒拉成长菱形。
// xy 为格心在弹体空间的位置，zw 为稳定格号。没有导数的旧设备使用局部格。
vec4 grainCell(vec2 p,vec2 dx,vec2 dy,float size) {
  float det = dx.x*dy.y-dx.y*dy.x;
  if(abs(det)<.0000001) {
    vec2 cell=floor(p*vec2(12.,8.)+.5);
    return vec4(cell/vec2(12.,8.),cell);
  }
  float pitch=clamp(floor(1.04+.153*size/max(.001,max(length(dx),length(dy)))),1.,4.*size);
  vec2 screen=vec2(p.x*dy.y-p.y*dy.x,p.y*dx.x-p.x*dx.y)/det;
  vec2 cell=floor(screen/pitch+.5);
  return vec4(pitch*(dx*cell.x+dy*cell.y),cell);
}

// 一股连续的亮脊，加上从高温区剥离的离散颗粒。居中的脊不会被颗粒抽样掏空。
vec4 spellGrains(vec4 cell,float k,float material,vec4 color,float aa) {
  vec2 p=cell.xy;
  float x=p.x,y=p.y,r=length(p);
  float a=fract(material)*6.2831853;
  float family=floor(material);
  float h=cellHash(cell.zw+family*13.);
  float h2=cellHash(cell.wz+39.7);
  float pulse=sin(a+6.2831853*h2+5.*x);
  float rear=1.-smoothstep(-.88,.58,x);
  float edge=clamp(.64*aa,.023,.096);
  float range=1.-smoothstep(.83,1.,abs(x));
  float across=abs(y);
  float heat=0.,cloud=0.,spine=0.;
  vec3 ember=color.rgb;
  vec3 tip=vec3(1.,.61,1.);
  vec3 white=vec3(1.,.97,.88);
  if(family<1.5) {
    // 赤焰与琥珀火花。热端短而密，后缘分两道不同频率的上升火舌。
    float spark=step(42.5,k);
    float bulk=1.+.29*step(19.5,k)*(1.-step(20.5,k));
    float f=y+.13*rear*sin(6.*x+a)+.105*rear*sin(12.*x-2.*a);
    float split=abs(f)-(.064+.32*rear)*(.82+.26*sin(5.1*x+2.*a));
    float tongue=abs(f+.21*rear*cos(a-7.*x));
    float head=length(vec2((x-.17)*1.23,f*1.68))/bulk;
    spine=max(rim(tongue,(.085+edge+.067*rear)*bulk)*range,.92*rim(head,.49));
    float flame=rim(split,(.204+.05*rear)*bulk)*range;
    cloud=max((.73+.135*pulse)*flame,1.13*rim(head,1.03));
    cloud+=.22*rim(f,.79)*range;
    heat=max(.67*flame,.81*spine)+.31*rim(head,.75);
    if(spark>.5) {
      float radial=min(abs(x-.12)+.19*across,across+.17*abs(x-.12));
      spine=max(spine,.95*rim(radial,.17+edge)*range);
    }
    ember=mix(vec3(.96,.118,.016),color.rgb,.31+.15*spark);
    tip=vec3(1.,.742,.056);white=vec3(1.,.99,.68);
  } else if(family<2.5) {
    // 冰梭。长短参差的断裂冰针沿行进方向挤出，两侧留下深蓝碎冰。
    float flake=abs(y-.045*x);
    float fault=abs(across-.28*abs(x-.48)-.024);
    float spine2=abs(y-.145*sin(3.*x+a));
    float rib=rim(fault,.084+edge)*(.71+.25*sin(11.*x+a));
    spine=(1.-smoothstep(.058+edge,.132+edge,flake))*(.85+.15*cos(8.*x+a))*range;
    spine=max(spine,.63*rim(spine2,.08+edge)*range);
    float shell=1.-smoothstep(.05,.76,across+.34*abs(x+.12)+.28*x);
    cloud=(.81*shell+.62*rib+.24*rim(flake,.74))*range;
    heat=.65*spine+.37*rib+.32*rim(x-.38,.51);
    ember=mix(vec3(.082,.365,.975),color.rgb,.28);
    tip=vec3(.26,.936,1.);white=vec3(.89,1.,1.);
  } else if(family<3.5) {
    // 电花。折线有两个短支路，根部与主干共用拐点。
    float d1=abs(x+.42), d2=abs(x-.08);
    float branch=.18+.09*sin(a);
    float axis=mix(.0,branch,clamp((x+.94)/.52,0.,1.));
    axis=mix(axis,-.21+.069*cos(a),clamp((x+.42)/.5,0.,1.));
    axis=mix(axis,.149,clamp((x-.08)/.41,0.,1.));
    axis=mix(axis,.0,clamp((x-.49)/.48,0.,1.));
    float dist=abs(y-axis-.047*sin(x*21.+2.*a));
    float fork1=abs(y-branch+1.06*(x+.42)-.115*abs(sin(13.*(x+.42))))+max(0.,d1-.37)*1.9;
    float fork2=abs(y+.21-.069*cos(a)+.73*(x-.08)+.12*abs(sin(14.*(x-.08))))+max(0.,d2-.49)*2.;
    float fork=min(fork1,fork2);
    spine=max(1.-smoothstep(.068+edge,.146+edge,dist),.91*rim(fork,.112+edge))*range;
    cloud=max(rim(dist,.51),.65*rim(fork,.32))*range;
    heat=.89*spine+.23*rim(dist,.34)+.083*pulse;
    ember=mix(vec3(.44,.109,1.),color.rgb,.28);
    tip=vec3(.295,.72,1.);white=vec3(.97,1.,1.);
  } else if(family<4.5) {
    // 毒芽。含有暗色间隙的液簇，背侧有一大一小两粒分离的酸滴。
    float fluid=y-.16*rear*sin(7.*x-a);
    float bud=length(vec2((x-.17)*1.15,fluid*1.6));
    float drop1=length(vec2(x+.53,fluid-.35-.061*sin(a)));
    float drop2=length(vec2(x+.69,fluid+.26+.084*sin(a)));
    float seeds=max(rim(drop1,.38),rim(drop2,.26));
    spine=max(.92*seeds, .84*rim(fluid+.058*sin(a+9.*x),.16+edge)*range);
    cloud=1.11*rim(bud,.96)+.91*seeds+.24*rim(fluid,.67)*range;
    heat=max(.64*seeds,.83*spine)+.32*rim(bud,.63);
    ember=vec3(.036,.792,.29);tip=vec3(.707,1.,.119);white=vec3(1.,1.,.57);
  } else {
    // 奥术与治愈。两束离子围着短亮核交错，空隙不填暗色轮廓。
    float f=.36*sin(4.8*x+a)*(.92-.34*x);
    float w=min(abs(y-f),abs(y+.76*f));
    float star=length(vec2((x-.07)*1.15,y*1.66));
    spine=max(.91*rim(w,.145+edge)*range,.97*rim(star,.51));
    cloud=(.44*rim(w,.44)+.46*rim(y,.75))*range+.68*rim(star,.8);
    heat=.82*spine+.31*rim(star,.61);
    if(family>5.5){tip=vec3(.36,1.,.77);white=vec3(.96,1.,.82);}
    else{ember=mix(vec3(.48,.106,.93),color.rgb,.35);tip=vec3(.988,.469,1.);}
  }
  // 运动会改变颗粒分布，不给回旋、绕行和地雷再套一层实体外壳。
  if(k>=20.5 && k<23.5){
    float orbit=atan(y,x+.00001);
    float path, plume;
    if(k<21.5){
      float swing=abs(x-.52+1.24*y*y);
      path=rim(swing,.136+edge)*(1.-smoothstep(.65,.93,across));
      plume=rim(swing,.56);
    }else if(k<22.5){
      float crest=sin(3.*orbit+6.2*r+.43*sin(a));
      path=smoothstep(.51,.98,crest)*smoothstep(.08,.32,r)*(1.-smoothstep(.58,.88,r));
      plume=.71*(.5+.5*crest)*rim(r-.51,.62);
    }else{
      float wedge=abs(sin(3.*orbit+.39*sin(a)));
      path=rim(wedge,.43)*(1.-smoothstep(.31,.86,r));
      plume=.66*rim(r-.34,.61);
    }
    float nucleus=rim(r,.42);
    spine=max(.95*nucleus,max(.29*spine,path));
    cloud=.22*cloud+.79*plume+.44*path+.67*nucleus;
    heat=.21*heat+.68*path+.68*nucleus;
  }
  // 亮芯与细颗粒有明确的色阶，格与格之间保留可见的背景。
  float mass=cloud*(.93+.17*pulse);
  float lit=smoothstep(.044,.184,mass-.73*h);
  float spark=step(.91,h2)*smoothstep(.055,.16,mass)*(.65+.35*pulse);
  float core=smoothstep(.23,.74,spine);
  float fill=max(core,max(lit*(.68+.32*h2),spark));
  float shell=1.-smoothstep(.922,1.015,max(abs(x),across));
  float value=clamp(.65*heat+.29*spine+.25*h2+.08*pulse,0.,1.);
  float band=floor(value*5.+.25)*.2;
  vec3 pigment=mix(ember,tip,smoothstep(.03,.69,band));
  pigment=mix(pigment,white,smoothstep(.68,1.,band));
  float alpha=min(.997,color.a*shell*fill);
  return vec4(pigment*alpha,alpha);
}

vec4 flyingChip(vec2 p,float k,vec4 color){
  vec2 a=abs(p);
  float frame=fract(k);
  float light=0.;
  if(k<51.) {
    // 一枚或两三枚并行像素。大小由真实速度和可见寿命给出。
    light=step(max(a.x,a.y),.93);
  } else {
    float i=floor((p.x+1.)*3.);
    float bend=(step(2.,i)-step(4.,i))*.285;
    float dist=abs(p.y-bend*(frame<.5?-1.:1.));
    light=step(dist,.33+.28*step(2.,i))*(.51+.48*step(1.,i));
  }
  float alpha=min(.996,light*color.a);
  return vec4(color.rgb*alpha,alpha);
}

// 入射侧短、穿出侧长。扇面每个角区只解算一根碎丝，不为每根亮丝创建独立面片。
// 相位是一段从接触点向外行进的时间，外侧先离开，尾端随后熄灭。
vec3 splinters(vec2 p, float age, bool kill, float aa) {
  float r = length(p);
  float theta = atan(p.y,p.x+.00001);
  float axial = max(0.,p.x / max(.017,r));
  float count = kill ? 23. : 13.;
  float sector = theta*.15915494*count+.5;
  float index = floor(sector);
  float seed = cellHash(vec2(index,kill ? 19.7 : 7.1));
  float angle = (fract(sector)-.5+.54*(seed-.5))*6.2831853/count;
  float time = clamp((age-.12*seed)*1.19,0.,1.);
  float wave = 1.-(1.-time)*(1.-time);
  float end = (.24+.74*wave)*(.56+.44*seed)*(.45+.55*axial);
  float root = end*(.16+.76*wave);
  float width = (.014+.023*seed)*(1.-.68*wave)+aa*.54;
  float line = rim(r*angle,width);
  float cut = smoothstep(root-.032,root+.032,r)*(1.-smoothstep(end-.027,end+.041,r));
  float tip = rim(r-end,.047+aa*.22)*rim(r*angle,width*1.25);
  // 长丝随抛射断成不同长度的颗粒，前尖更亮，空隙里能看见地面。
  float c = fract(5.1*(end-r)+seed);
  float spark = 1.-smoothstep(.48,.69,c);
  float streak = line*cut*(.54+.46*axial)*(.28+.72*spark);
  float core = bell(r*(3.7+7.*wave))*(1.-wave);
  return vec3(streak+.91*tip+core, .29*streak+.81*tip+.59*core,.84+.16*axial);
}

// 小块主碎片。形态 ID 始终保留，沿轴的亮点和接触面朝向与飞行一致。
vec4 chipShower(vec4 cell,float kind,vec4 color) {
  vec2 p=cell.xy;
  float h=cellHash(cell.zw+floor(kind)*.74);
  float f=cellHash(cell.wz-15.7);
  float phase=fract(kind);
  float dist=length(p);
  float side=abs(p.y+.11*sin(7.*p.x+5.*phase));
  float profile=max(side+.48*abs(p.x),dist*.62);
  float arc=abs(p.x-.43+1.23*p.y*p.y)+.33*abs(p.y);
  if ((kind>10.5 && kind<11.5) || (kind>20.5 && kind<21.5) || (kind>=46. && kind<47.)) {
    profile=arc;
  } else if (kind>=42. && kind<43.) {
    profile=abs(dist-(.11+.39*phase))+.33*dist;
  } else if(kind>=40. && kind<41.){
    profile=min(side+.23*abs(p.x),abs(p.x)+.46*abs(p.y));
  }
  float body = 1.-smoothstep(.036+.48*h,.102+.48*h,profile+.067*phase);
  float broken = body*(.48+.52*f)*smoothstep(.22,.65,h+.72*rim(dist,.49));
  float alpha = color.a*max(broken,.9*rim(dist,.24))*(1.-smoothstep(.86,1.,max(abs(p.x),abs(p.y))));
  vec3 paint = mix(color.rgb*color.rgb, color.rgb,step(.57,h));
  paint=mix(paint,vec3(1.,.98,.8),.52*step(.86,f));
  return vec4(paint*alpha,alpha);
}
// 持续法阵只覆盖一张平面。边界按真实半径采样，内纹依附场心，镜头移动时不爬动。
// stamp.a 为完整边界的透明度，load 为内部地纹的独立强度。
vec4 groundSeal(vec2 cell, float r, float kind, vec3 mark, vec4 stamp, float load, float pixel) {
  float family=floor(kind);
  float seed=cellHash(cell+17.7*family);
  float mote=cellHash(cell.yx-39.3);
  float size=clamp(pixel,.009,.027);
  float d=1.-r;
  float edge=smoothstep(0.,.87*size,d)*(1.-smoothstep(1.18*size,2.43*size,d));
  // 极细的连续外沿，内侧有贴地的暗色刻痕和不等宽的碎屑。只在内侧落笔。
  float trench=smoothstep(.64*size,1.72*size,d)*(1.-smoothstep(2.94*size,4.2*size,d));
  float bed=length(cell)*(1./38.);
  float pock=abs(bed-.924+.11*(mote-.41));
  float grit=(1.-smoothstep(.011,.037,pock))*smoothstep(.39,.82,seed);
  float ashes=step(.94,seed)*smoothstep(.51,.84,bed)*(1.-smoothstep(.91,.983,bed));
  float inlay=clamp(grit+.74*ashes,0.,1.)*smoothstep(1.15*size,3.9*size,d);
  float sparkle=step(.77,mote)*inlay;
  // 保留原有六种地纹各自的运动。明暗斑块取代成圈反光，交叠时先减薄色面。
  float inside=1.-smoothstep(.756,.895,bed);
  float vein=smoothstep(.29,.85,mark.x+.34*mark.y);
  float facet=smoothstep(.19,.77,seed+.31*mark.y);
  float colorMass=(.07+.26*mark.x+vein*(.29+.64*facet)+.26*mark.y)*inside;
  float body=clamp(colorMass*load,0.,.75);
  float dust=inlay*(.44+.49*load);
  float line=edge*(.76+.24*seed);
  float shadow=.58*trench;
  // 外沿沿用战斗调色板。紫蓝色的雷场和琥珀色的火场具有不同底色。
  vec3 ink=family<35. ? vec3(1.,.237,.021)
          : family<36. ? vec3(.078,.49,1.)
          : family<37. ? vec3(.35,.835,.024)
          : family<38. ? vec3(.354,.213,1.)
          : family<39. ? vec3(.56,.17,1.)
          : vec3(.021,.827,.52);
  vec3 mineral=mix(ink*clamp(mark.z,.47,1.),stamp.rgb,clamp(.14+.58*mark.y+.29*facet,0.,1.));
  vec3 base=mix(mineral,ink*.21,clamp(shadow/max(.001,body),0.,1.));
  vec3 light=mix(stamp.rgb,vec3(1.,.986,.85),.62*sparkle);
  float bright=max(line,dust);
  float a=max(max(body,shadow),bright);
  vec3 color=mix(base,light,bright/max(.001,a));
  return vec4(color,1.)*(a*stamp.a);
}
`;
