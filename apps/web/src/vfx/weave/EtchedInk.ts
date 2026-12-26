/** 弹心的内刻、开合的触发器及场内的运动纹。局部 +X 是弹头，-X 接真实尾迹。 */
export const etchedInk = `
// 电流从左端根部到右端尖端，折点相位连续。两支细叉从同一个折点生长。
vec3 filament(vec2 p, float phase, float width) {
  float x = p.x;
  float v = .18+.07*sin(phase), h = -.23+.088*cos(phase);
  float k = .24-.084*sin(phase+1.9);
  float y = mix(0., v, clamp((x+.98)/.46,0.,1.));
  y = mix(y, h, clamp((x+.52)/.4,0.,1.));
  y = mix(y, k, clamp((x+.12)/.36,0.,1.));
  y = mix(y, -.11, clamp((x-.24)/.42,0.,1.));
  y = mix(y, 0., clamp((x-.66)/.32,0.,1.));
  float branch = abs(p.y-v-.82*(x+.52)-.57*(abs(x+.287)-.233));
  branch += max(0.,abs(x+.252)-.269)*2.;
  float branch2 = abs(p.y-h+.98*(x+.12)-.57*(abs(x-.18)-.3));
  branch2 += max(0.,abs(x-.19)-.31)*2.;
  float fork = min(branch,branch2);
  float d = min(abs(p.y-y),1.63*fork+.018);
  float hot = rim(d,width);
  float edge = rim(d,width*.39+.214);
  float outer = .264*rim(d,.57);
  float pulse = rim(x-.94*sin(phase),.27);
  float crack = rim(fork,.069)*pulse;
  float mask = (1.-smoothstep(.85,1.,abs(x)))*(1.-smoothstep(.82,.995,abs(p.y)));
  return vec3((.54*hot+.66*edge+outer+.38*crack)*mask,.47*hot+.16*pulse+.31*crack,.753+.247*edge);
}

// 金色放射的粗根与细芒在同一片上生成；上左切面亮、右下切面暗。
vec3 sparkCrown(vec2 p, float phase, float r) {
  vec2 q = abs(p), d = abs(vec2(p.x+p.y,p.y-p.x))*.707107;
  float w = .087+.021*sin(phase);
  float star = min(q.x+q.y*.104+q.x*q.y*.51, q.y+q.x*.094+q.x*q.y*.58);
  float slash = min(d.x,d.y)+r*.18;
  float iris = min(star-.063,slash-.043)+.099*r*r;
  float fill = 1.-smoothstep(.007,w,iris);
  float ray = rim(star,w+.057);
  float crossbeam = rim(slash,.163)*(1.-smoothstep(.36,.69,r));
  // 沿星芒的凹角切一圈窄亮边，压暗背光面。明暗分开，放大后仍有折面。
  float cut = rim(iris+.018,.034)*(1.-smoothstep(.24,.77,r));
  float hot = bell(r*1.81)+.34*ray+.29*cut;
  float a = (fill*.72 + ray*.55 + crossbeam*.91 + .29*cut + .24*bell(r))*(1.-smoothstep(.72,.99,r));
  return vec3(a,hot,.74+.183*step(-.004,p.y-p.x*.34)+.077*ray);
}

// 一团爆燃由前后咬合的五个有明暗体积的焰瓣组成，收尾时裂成光边和余烬。
vec3 flareCloud(vec2 p, float age, float r) {
  float twist = age*3.9;
  vec2 h = p+vec2(.036*sin(p.y*10.+twist),.037*cos(p.x*13.-twist));
  float a = length(h-vec2(-.34,.16))-.386;
  float b = length(h-vec2(.046,.262))-.495;
  float c = length(h-vec2(.396,-.075))-.407;
  float d = length(h-vec2(-.037,-.31))-.474;
  float e = length(h-vec2(-.404,-.186))-.365;
  float outer = min(min(min(a,b),min(c,d)),e);
  float front = min(min(e,c),d);
  float tear = sin(h.x*19.-twist)*sin(h.y*16.+twist)*.033;
  // 焰团内透出场景，光集中在向外翻卷的薄壳和瓣片交界处。
  float edge = outer+tear;
  float lit = rim(edge+.112,.102);
  float folds = rim(front+.049+tear,.055)*smoothstep(.087,.24,-outer);
  float mass = 1.-smoothstep(-.205,.041,edge);
  float smoke = smoothstep(.16,.81,age);
  float rift = rim(front+.174,.062)*mass;
  float ember = bell(1.42*r);
  float rimLight = rim(edge+.028,.048)*smoothstep(-.42,.34,h.y-.27*h.x);
  float hot = .13*ember+.34*lit+.67*folds+.49*rift+.28*rimLight;
  float luminous = (.319*mass+.434*lit+.68*folds+.271*rift+.213*ember+.41*rimLight);
  luminous *= 1.-smoke*(.88-.51*lit);
  return vec3(luminous*(1.-smoothstep(.81,.99,r)),hot,.81+.094*lit+.096*rimLight);
}

// 只用局部解析距离和已有的逐弹参数。x 是亮度，y 是受热比例，z 是色阶。
vec3 etching(vec2 p, float k, float r) {
  vec2 q = abs(p);
  float travel = fract(k);
  float phase = 6.28318531 * travel;
  float light = 0., heat = 0., tone = 1.;
  // 40–42 复用同一批次的相位通道。爆燃只走一遍寿命曲线，不重复点亮。
  vec3 special = vec3(0.);
  if (k >= 42.) special = flareCloud(p,travel,r);
  else if (k >= 41.) special = filament(p,phase,.079);
  else if (k >= 40.) special = sparkCrown(p,phase,r);
  else if (k < 33.) {
    float u = .5 + .5*p.x, fade = 1.-smoothstep(.79,.99,r);
    if (k < 29.) {
      // 向风一侧是熔金薄壳。背风一侧拆成不同速度的细流，在波峰处留下透光缝隙。
      float drift = .116*sin(9.*u+phase)+.079*sin(16.*u-phase*2.);
      float y = p.y-drift*(1.-u);
      float throat = 1.-smoothstep(.58,.981,u);
      float flow = smoothstep(.018,.37,u)*throat;
      float radius = length(vec2((p.x-.18)*1.374,y*1.648));
      float body = 1.-smoothstep(.047,1.029,radius);
      float lip = rim(radius-.728,.127)*smoothstep(.19,.64,u);
      float vein = y-.18*throat*sin(u*7.+phase);
      float core = rim(vein,.041+.151*body)*flow;
      float north = y-(.352+.163*sin(u*11.+phase))*(1.-u);
      float south = y+(.455+.217*cos(u*8.+phase))*(1.-u);
      float seam = min(abs(north),abs(south));
      float jets = rim(seam,.066+.018*sin(phase))*flow;
      float fringe = rim(abs(y)-(.399+.237*sin(u*9.-phase))*(1.-u),.026)*flow;
      float bead = rim(radius-.397,.093)*smoothstep(.42,.821,u);
      float crest = rim(radius-.877,.072)*smoothstep(.16,.54,u)*smoothstep(-.37,.12,y);
      light = .619*body+.501*lip+.827*core+.677*jets+.46*fringe+.39*bead+.42*crest;
      heat = .321*body+.16*lip+.46*core+.314*jets+.13*bead+.23*crest;
      tone = .81+.12*body+.069*smoothstep(-.31,.12,y);
    } else if (k < 30.) {
      // 折面保留场景透射。薄冰外缘和两道切痕反光，脊线与掠光只在交点接近白热。
      float s = p.y-.052*(1.-q.x);
      float w = min(.68*(1.-p.x),1.49*(p.x+1.));
      float edge = abs(s)-w;
      float hull = 1.-smoothstep(-.034,.029,edge);
      float bevel = rim(edge+.093,.081);
      float plane = abs(s+.35*abs(p.x+.32))-.271;
      float vein = rim(s,.057);
      float spec = rim(p.x-.51*p.y-.79*sin(phase),.083);
      float cut = rim(plane,.042);
      float side = smoothstep(-.031,.023,s);
      // 一条斜向的反射带从背面折向前缘，亮点只在切口交界处出现。
      float facet = smoothstep(-.012,.022,plane);
      float gleam = spec*max(cut,bevel);
      light = hull*(.253+.16*side+.087*facet+.49*bevel+.641*vein+.37*spec+.492*cut+.24*gleam);
      heat = .18*side+.34*vein+.33*spec+.24*bevel+.48*gleam;
      tone = .69+.13*side+.09*vein+.09*facet;
    } else if (k < 31.) {
      special = filament(p,phase,.135);
    } else if (k < 32.) {
      // 前端的露珠由两瓣柔软的叶脉托住，根部的两束毒丝向后分离。
      float mid = p.y-.134*sin(4.4*u+phase)*(1.-u);
      float seed = length(vec2((p.x-.24)*1.41,mid*1.46));
      float shell = rim(seed-.591,.13);
      float heart = bell(.89*seed);
      float fan = max(0.,1.-p.x*p.x);
      float thorn = abs(mid+.083*fan)-.419*fan;
      float curls = rim(thorn,.081)*smoothstep(.04,.23,u);
      float vein = rim(mid,.075+.046*fan)*fan;
      float limb = rim(abs(mid)-(.52+.16*sin(phase+8.*u))*(1.-u),.049)*fan;
      float dew = bell(length(vec2((p.x-.416)*6.,(mid-.149)*9.)));
      light = .833*heart+.624*shell+.619*curls+.771*vein+.52*limb+.93*dew;
      heat = .34*heart+.262*vein+.21*step(.06,mid)*shell+.75*dew;
      tone = .78+.13*vein+.09*smoothstep(-.24,.05,mid);
    } else {
      // 星核两侧的偏心环在旋转中交错。中间留深紫色窗口，星芒只亮在轴上。
      float u0 = p.y*cos(phase)+p.x*sin(phase);
      float v0 = p.x*cos(phase)-p.y*sin(phase);
      float orbit = rim(length(vec2(u0,v0*1.59))-.68,.091);
      float lance = bell(.91*abs(v0)+.93*abs(u0)+6.*abs(v0*u0));
      float facet = rim(abs(u0)+abs(v0)-.43,.057);
      float curl = rim(length(vec2(v0+.09,1.74*u0))-.62,.057);
      float crossing = max(orbit*curl,facet*orbit);
      light = .79*orbit+.47*facet+1.35*lance+.481*curl+.5*crossing;
      heat = .21*orbit+.57*bell(r)+.56*crossing;
      tone = .819+.124*orbit+.057*facet;
    }
    light *= fade;
  } else if (k < 34.) {
    // 释放时，每份载荷各开一扇。小数部分的八个区段表示 1–8 发。
    float part = travel*8.;
    float count = floor(part)+1.;
    float age = fract(part);
    float open = age*(2.-age);
    float a = atan(p.y,p.x+.00001);
    float tooth = abs(fract(.5+a*.15915494*count)-.5);
    float radius = .57+.31*open;
    float arc = rim(r-radius,.059)*(1.-smoothstep(.48-.28*open,.5-.22*open,tooth));
    float tip = rim(abs(r-radius)*1.48+tooth*.99,.22);
    float core = rim(r-.29*(1.-open),.12);
    float pin = rim(tooth,.079)*rim(r-.55,.22)*(1.-open);
    float spoke = rim(r-radius+.109,.047)*smoothstep(.071,.19,tooth)*(1.-smoothstep(.22,.41,tooth));
    light = .64*arc + tip + .44*core + .72*pin + .62*spoke;
    heat = .22*arc+.56*tip+.31*pin+.17*spoke;
  } else if (r < .977) {
    // 六种场共用一张地面内纹。大面积透色、狭窄的亮脊与背光面分开求值，
    // 让贴地形状在浅色沙土和暗色林地上都能读清。所有相位均以一周为周期。
    float a = atan(p.y,p.x+.00001);
    float wash, relief, glint;
    if (k < 35.) {
      // 火脉沿弯曲的裂谷从中心向外推移，熔金只点亮流头和支流的交界处。
      float surge = sin(15.*r-phase+sin(4.*a));
      float channel = fract(7.*a*.15915494+.18*sin(6.*r-phase)+.061*surge)-.5;
      float fork = channel+.46*abs(r-.49)+.081*sin(9.*r-phase);
      float seam = min(abs(channel),1.48*abs(fork)+.018);
      float molten = rim(seam,.103)*(.71+.29*surge);
      float lip = rim(r-.677-.089*sin(a*7.+phase)-.05*sin(a*12.-phase),.092);
      wash = .27+.16*rim(seam,.38)+.084*surge;
      relief = .66*molten+.32*lip+.23*rim(seam,.21);
      glint = .51*molten+.17*lip;
      tone = .68+.31*rim(seam,.3);
    } else if (k < 36.) {
      // 两层分叉从同一冰脊伸出。晶面固定，掠光沿折面扫过。
      float sector = mod(a+.523599,1.047198)-.523599;
      vec2 h = r*vec2(cos(sector),abs(sin(sector)));
      float cut = min(abs(h.x-h.y-.324)+max(0.,h.y-.182),
                      abs(h.x-1.18*h.y-.538)+max(0.,h.y-.152));
      float fracture = min(h.y,cut);
      float vein = rim(fracture,.033);
      float facet = smoothstep(-.012,.012,h.x+.57*h.y-.464);
      float sun = rim(p.x+.31*p.y-.89*sin(phase),.154);
      wash = .23+.11*facet+.12*rim(fracture,.143);
      relief = .51*vein+.29*sun+.27*rim(h.x-.695,.033);
      glint = .57*vein+.39*sun+.13*facet;
      tone = .71+.12*facet+.17*step(.0,sector);
    } else if (k < 37.) {
      // 大小两列气泡错时鼓起。底部深、上缘亮，泡膜留出一小块反光。
      float sector = mod(a+.448799,.897598)-.448799;
      vec2 h = r*vec2(cos(sector),sin(sector));
      float swell = sin(phase+3.*a);
      vec2 bead = h-vec2(.49+.074*swell,.036*cos(phase+4.*a));
      float large = length(bead)-(.105+.029*swell);
      float small = length(h-vec2(.69,.104))-(.067-.021*swell);
      float skin = min(large,small);
      float film = rim(skin,.037);
      float cap = 1.-smoothstep(-.018,.032,skin);
      float drop = rim(length(bead-vec2(.028,.044)),.045);
      wash = .26+.14*cap+.083*sin(17.*r+phase+2.*swell);
      relief = .51*film+.55*drop+.19*rim(skin,.119);
      glint = .38*film+.61*drop;
      tone = .77+.21*smoothstep(-.06,.048,bead.y);
    } else if (k < 38.) {
      // 电流沿锯齿折线跳动，短支路从主路的折点分开。
      float zig = abs(fract(r*2.9+travel)-.5)-.25;
      float axis = fract(8.*a*.15915494+.68*zig+.072*sin(3.*a+phase))-.5;
      float fork = abs(axis-1.08*(r-.52))+max(0.,abs(r-.619)-.105);
      float wire = min(abs(axis),1.51*fork+.017);
      float pulse = .62+.38*sin(3.*a+phase-7.*r);
      float spark = rim(wire,.096)*(.58+.42*pulse);
      wash = .265+.112*pulse;
      relief = .27*rim(wire,.261)+.69*spark;
      glint = .73*spark+.11*rim(wire,.188);
      tone = .71+.29*pulse;
    } else if (k < 39.) {
      // 正相位令固定角度的波峰半径减小，三条光带卷向暗色风眼。
      float turn = fract(3.*a*.15915494+r*1.65+travel);
      float strand = rim(turn-.49,.091);
      float funnel = smoothstep(.123,.39,r);
      float iris = rim(r-.236,.031);
      wash = .28+.17*rim(turn-.39,.36)+.27*(1.-funnel);
      relief = (.52*strand+.19*rim(turn-.314,.052))*funnel+.7*iris;
      glint = .38*strand*funnel+.53*iris;
      tone = .21+.75*funnel+.57*iris;
    } else {
      // 五片嫩叶由中脉托起，叶尖会随生长脉冲轻轻伸展。
      float sector = mod(a+.628319,1.256637)-.628319;
      vec2 h = r*vec2(cos(sector),sin(sector));
      float stem = h.y-.067*sin(6.*h.x+phase);
      float lengthwise = (h.x-.484)/(.307+.037*sin(phase));
      float edge = abs(stem)-.155*(1.-lengthwise*lengthwise);
      float leaf = 1.-smoothstep(-.012,.021,edge);
      float veins = min(abs(stem),abs(h.x-.36-1.13*abs(stem)));
      float sap = rim(veins,.029)*leaf;
      float lip = rim(edge,.032);
      wash = .235+.18*leaf;
      relief = .49*sap+.47*lip+.18*rim(h.x-.54-.22*sin(phase),.09)*leaf;
      glint = .46*sap+.25*lip;
      tone = .74+.25*smoothstep(-.036,.036,stem);
    }
    // 亮外沿内侧留一圈暗面，浅色地表也能分辨落点。中心减少细碎高光。
    float bed = 1.-smoothstep(.838,.956,r);
    float inside = smoothstep(.08,.227,r)*(1.-smoothstep(.754,.892,r));
    float bevel = rim(r-.942,.035);
    float inlay = rim(r-.888,.022)*smoothstep(-.51,.39,cos(12.*a-phase));
    light = min(1.08,wash*bed+relief*inside+.86*bevel+.54*inlay);
    heat = glint*inside+.43*inlay;
    tone = mix(min(1.,tone+.15*heat),.153,bevel);
  }
  vec3 result = vec3(light,heat,tone);
  if (k >= 40. || (k >= 30. && k < 31.)) result = special;
  return result;
}
`;
