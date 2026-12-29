/* The desk on the front page: a brass bell on a counter, and key slots on the wall behind it that light up as its sound passes.
   Drawn in characters by the graphics chip in two passes: the light of every cell, then the character nearest to it. */

/** Where the bell stands, in the picture's own pixels: its middle, the counter it stands on, its half width, and where the picture begins to show. */
export interface Place { x: number; y: number; r: number; from: number; to: number; }
export interface Scene {
  /** Rings the bell: the sound takes six seconds to pass. */
  ring(): void;
  dress(dark: boolean): void;
  end(): void;
}

const RAMP = " .'`,:;-~=+*?cvxozOXS08%&#@";
const SOUND = 6; // seconds until the last ring has gone
const HELD = 1.75; // the moment shown where nothing may move: the rings halfway out
const FRAME = 33; // milliseconds between pictures while it rings
const NIGHT = [15, 20, 27, 22, 32, 44, 44, 65, 87, 11, 16, 22, 216, 164, 76, 58, 38, 17, 255, 243, 210, 99, 174, 182, 233, 223, 200, 19, 26, 34];
const DAY = [233, 237, 240, 219, 227, 232, 180, 195, 204, 202, 214, 221, 201, 143, 44, 90, 58, 16, 255, 242, 196, 63, 143, 155, 255, 255, 255, 211, 220, 226];

const TOP = '#version 300 es\nprecision highp float;precision highp int;\n';
const CORNERS = `${TOP}void main(){gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0,1);}`;

/* First pass: one texel a cell, its colour, and in alpha how much of it is the bell. Row 0 is the top. */
const LIGHT = `${TOP}out vec4 o;uniform vec2 cell,size;uniform vec3 at;uniform vec2 fade;uniform float T,dark;uniform vec3 P[10];
#define GROUND P[0]
#define WALL P[1]
#define WOOD P[2]
#define SLOT P[3]
#define BRASS P[4]
#define DEEP P[5]
#define HOT P[6]
#define PATINA P[7]
#define PAPER P[8]
#define FLOOR P[9]
float h(int a,int b){uint n=uint(a+4096)*1597334677u^uint(b+4096)*3812015801u;n=(n^(n>>15))*2246822519u;n^=n>>13;return float(n&65535u)/65535.;}
float s1(float v){return clamp(v,0.,1.);}
// a turned shape: its radius at a height, or 0
float radius(float y){
  if(y>=0.&&y<=.8)return pow(max(1.-pow(y/.8,2.15),0.),.52)+.075*exp(-y*16.);
  if(y>.78&&y<.875)return .035;
  if(y>=.875&&y<=.985){float t=(y-.93)/.055;return .115*sqrt(max(0.,1.-t*t));}
  if(y<-.035&&y>=-.13)return 1.17-.03*pow((y+.0825)/.0475,4.);
  return 0.;}
// the light on the metal, or -1 beside it
float metal(vec2 p){
  float r=radius(p.y);if(r<=0.||abs(p.x)>=r)return -1.;
  float a=radius(p.y-.004),b=radius(p.y+.004);a=a>0.?a:r;b=b>0.?b:r;
  float k=(a-b)/.008,c=1./length(vec2(1.,k)),q=p.x/r;vec3 n=vec3(q*c,k*c,sqrt(max(0.,1.-q*q))*c),e=vec3(2.*n.z*n.x,2.*n.z*n.y,2.*n.z*n.z-1.);
  float l=.10+.30*pow(max(0.,dot(n,vec3(-.55,.62,.56))),1.4)+.95*pow(max(0.,dot(e,vec3(-.62,.52,.59))),14.)+.42*pow(max(0.,dot(e,vec3(.80,.28,.53))),22.)
    +.20*smoothstep(.1,.7,e.y)*(1.-smoothstep(-.3,.5,e.x))+.34*pow(1.-n.z,3.2);
  if(p.y<0.)l*=.75;return s1(l*(1.-.35*exp(-max(0.,p.y)*22.)));}
// how strongly the sound stands at a point: rings that travel out and fade
float wave(vec2 p){float d=length(vec2(p.x,(p.y-.93)*1.04)),w=0.;for(int k=0;k<5;k++){float q=(T-float(k)*.42)*1.15;if(q<0.)continue;float z=(d-q)/(.030+.022*q);w+=exp(-z*z-q*.30)*pow(.82,float(k))*1.25;}
  return w*(1.-smoothstep(4.4,${SOUND.toFixed(1)},T));}
vec3 wall(vec2 X,vec2 p,float base){
  vec2 pitch=vec2(.347,.291)*at.z,g=vec2((X.x-at.x)/pitch.x+.47,(X.y-base)/pitch.y);ivec2 i=ivec2(floor(g));vec2 u=g-vec2(i);
  float e=min(min(u.x,1.-u.x),min(u.y,1.-u.y)*pitch.y/pitch.x),w=wave(p),id=length(p-vec2(0,1.))<.42?.1:h(i.x,i.y),near=exp(-length(p-vec2(0,.5))*.55);vec3 c;
  if(e<.052)c=mix(WOOD,BRASS,s1(w*1.1+near*.10));
  else{float dp=s1((e-.052)*5.5);c=mix(mix(WALL,SLOT,dp),WALL,(1.-u.y)*.18);vec2 k=vec2((u.x-.5)*104.,(u.y-.16)*87.);
    if(id>.80){float gl=exp(-(pow((u.x-.5)*2.1,2.)+pow((u.y-.62)*2.2,2.)));c=mix(c,BRASS,gl*mix(.42,.46,dark))+HOT*gl*.10*dark;}            // a slot with its lamp on
    else if(id>.33){k.x-=sin(T*5.2-float(i.x))*w*7.*s1(k.y/40.);float ro=length(k-vec2(0,11));
      bool key=(ro<8.5&&ro>4.)||(abs(k.x)<2.2&&k.y>17.&&k.y<44.)||(k.x>0.&&k.x<8.5&&((k.y>33.&&k.y<37.)||(k.y>40.&&k.y<44.)));
      if(key)c=mix(BRASS,HOT,s1(.15+w*.9)*mix(.25,1.,dark));}                                                                                    // a key on its hook
    else if(id>.22){float a=(u.x-.5)*.96+(u.y-.6)*.2,b=u.y-.62;if(abs(a)<.25&&abs(b)<.24)c=mix(PAPER,SLOT,mix(.06,.42-.3*s1(w),dark));
      if(abs(a)<.18&&b>-.24&&b<.12&&abs(fract(b*14.)-.5)<.16)c=mix(c,WOOD,.8);}                                                                 // a note for somebody
    c=mix(c,mix(BRASS,PATINA,s1(length(p-vec2(0,.93))*.42-.25)),s1(w*.61));}
  return c;}
vec3 desk(vec2 X,vec2 p,float base){
  float d=(X.y-base)/(size.y-base),dy=-.13-p.y,wob=(sin(p.y*90.+T*2.2)+sin(p.y*41.+p.x*3.-T*1.4))*.012*(1.+dy*6.);
  vec2 m=vec2(p.x+wob,-.26-p.y);float q=metal(m),w=wave(vec2(p.x*.96,-.26-p.y)),f=exp(-dy*1.3);
  vec3 c=mix(FLOOR,GROUND,s1(d*1.25));c=mix(c,wall(vec2(X.x+wob*at.z,2.*base-X.y),vec2(p.x,-.26-p.y),base),.30*exp(-dy*1.7));
  int row=int(X.y/cell.y);if(h(int(X.x/cell.x/5.+float(row)*3.7),row)>.80)c=mix(c,BRASS,min(1.,.34*f*exp(-abs(p.x)*.42)*(1.+w)));
  if(q>=0.){vec3 b=q<.45?mix(DEEP,BRASS,q/.45):mix(BRASS,HOT,(q-.45)/.55);c=mix(c,b,.74*exp(-dy*1.25)*(.62+.38*sin(p.y*130.)));}
  return mix(c,BRASS,s1(w*.35*exp(-dy)));}
void main(){
  float base=at.y+.13*at.z;vec4 sum=vec4(0);
  for(int j=0;j<4;j++){vec2 X=(floor(gl_FragCoord.xy)+vec2(j&1,j>>1)*.5+.25)*cell,p=vec2(X.x-at.x,at.y-X.y)/at.z;float l=metal(p);vec3 c;
    if(l>=0.){float k=s1(mix(pow(l*1.15,1.25)+.02,pow(l*1.12,1.55)+.04,dark));c=k<.42?mix(DEEP,BRASS,k/.42):mix(BRASS,HOT,(k-.42)/.58);c=mix(c,PATINA,.62*smoothstep(.45,1.,p.x)*(1.-k));if(p.y<0.)c=mix(c,DEEP,.25);sum+=vec4(c,1);}
    else{c=X.y<base?wall(X,p,base):desk(X,p,base);
      if(X.y<base){float s=exp(-max(0.,length(p-vec2(0,.1))-1.)*6.);c=mix(c,dark>.5?BRASS:WOOD,s*mix(.22,.05,dark));}
      float f=(1.-smoothstep(.80,1.,X.y/size.y))*(fade.y>fade.x?1.:smoothstep(0.,.16,X.y/size.y))*(fade.y>fade.x?smoothstep(fade.x,fade.y,X.x-(X.y>base?(X.y-base)*.35:0.)):1.);sum+=vec4(mix(GROUND,c,f),0);}}
  o=sum*.25;}`;

/* Second pass: the cell's colour as a wash, a glow by night, and its character on top */
const DRAW = `${TOP}out vec4 o;uniform sampler2D S,A;uniform vec2 px,grid;uniform float dark,H;uniform vec3 G,HOT,DEEP;
float h(ivec2 c){uint n=uint(c.x)*1597334677u^uint(c.y)*3812015801u;n=(n^(n>>15))*2246822519u;n^=n>>13;return float(n&65535u)/65535.;}
float lum(vec3 c){return dot(c,vec3(.35,.5,.15));}
void main(){
  vec2 X=vec2(gl_FragCoord.x,H-gl_FragCoord.y)/px,uv=X/grid;ivec2 c=ivec2(X);vec2 f=fract(X);vec4 t=texelFetch(S,min(c,ivec2(grid)-1),0);
  vec3 b=mix(G,textureLod(S,uv,0.).rgb,mix(.80,.50,dark));
  vec3 gl=max(textureLod(S,uv,2.).rgb*.45+textureLod(S,uv,3.).rgb*.35+textureLod(S,uv,4.).rgb*.20-G,0.)*.42*dark;b=1.-(1.-b)*(1.-gl);
  float l=lum(t.rgb),g0=lum(G);bool bell=t.a>.5;
  float k=dark>.5?(l-g0*1.12)*1.35:abs(g0-l)*(bell?1.15:1.7)+(bell?.20:0.);k=clamp(k,0.,1.);
  if(k>=.025){float i=min(floor(pow(k,.72)*${(RAMP.length - 2).toFixed(1)}+h(c)*1.6),${(RAMP.length - 1).toFixed(1)});
    vec3 ink=dark>.5?min(mix(t.rgb,HOT,bell?l*l*.55:.03)*1.45+.03,1.):bell?mix(t.rgb,DEEP,l>.8?.38:.62):mix(t.rgb,vec3(.086,.161,.231),.5);
    b=mix(b,ink,texture(A,vec2((i+f.x)/${RAMP.length}.,f.y)).r);}
  o=vec4(b,1);}`;

/** Draws the scene on `canvas` and keeps it to the size the page gives it, or answers null where the browser cannot. */
export async function openScene(canvas: HTMLCanvasElement, place: (width: number, height: number) => Place, dark: boolean, still: boolean): Promise<Scene | null> {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  await document.fonts.load('500 16px "IBM Plex Mono"').catch(() => []);
  const light = program(gl, LIGHT), draw = program(gl, DRAW);
  if (!light || !draw) return null;
  gl.bindVertexArray(gl.createVertexArray());
  const cells = texture(gl, 0, gl.LINEAR_MIPMAP_LINEAR), into = gl.createFramebuffer(), letters = texture(gl, 1, gl.LINEAR);
  let at: Place = { x: 0, y: 0, r: 1, from: 0, to: 0 }, grid = [1, 1], cell = [6, 10], night = dark, began = -1, last = 0, asked = 0, over = false;

  const paint = (t: number): void => {
    const colours = (night ? NIGHT : DAY).map((v) => v / 255), rgb = (i: number): [number, number, number] => [colours[i * 3], colours[i * 3 + 1], colours[i * 3 + 2]];
    gl.useProgram(light.it);
    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    gl.viewport(0, 0, grid[0], grid[1]);
    gl.uniform2f(light.at('cell'), cell[0], cell[1]);
    gl.uniform2f(light.at('size'), canvas.clientWidth, canvas.clientHeight);
    gl.uniform3f(light.at('at'), at.x, at.y, at.r);
    gl.uniform2f(light.at('fade'), at.from, at.to);
    gl.uniform1f(light.at('T'), t);
    gl.uniform1f(light.at('dark'), night ? 1 : 0);
    gl.uniform3fv(light.at('P'), colours);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, cells);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.useProgram(draw.it);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1i(draw.at('S'), 0);
    gl.uniform1i(draw.at('A'), 1);
    gl.uniform2f(draw.at('px'), canvas.width / canvas.clientWidth * cell[0], canvas.height / canvas.clientHeight * cell[1]);
    gl.uniform2f(draw.at('grid'), grid[0], grid[1]);
    gl.uniform1f(draw.at('H'), canvas.height);
    gl.uniform1f(draw.at('dark'), night ? 1 : 0);
    gl.uniform3f(draw.at('G'), ...rgb(0));
    gl.uniform3f(draw.at('HOT'), ...rgb(6));
    gl.uniform3f(draw.at('DEEP'), ...rgb(5));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const moment = (): number => (still ? HELD : began < 0 ? SOUND : Math.min(SOUND, (performance.now() - began) / 1000));
  const turn = (now: number): void => {
    asked = 0;
    if (over) return;
    if (now - last >= FRAME) {
      last = now;
      paint(moment());
    }
    if (moment() < SOUND && !still) asked = requestAnimationFrame(turn);
  };
  const again = (): void => {
    last = 0;
    if (!asked) asked = requestAnimationFrame(turn);
  };
  const fit = (): void => {
    const width = canvas.clientWidth, height = canvas.clientHeight, ratio = Math.min(2, devicePixelRatio || 1);
    if (!width || !height) return;
    const px = Math.max(5, Math.round((width < 900 ? 4 : 6) * ratio)), py = Math.round(px * 1.62);
    cell = [px / ratio, py / ratio];
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    grid = [Math.ceil(canvas.width / px), Math.ceil(canvas.height / py)];
    at = place(width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, cells);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, grid[0], grid[1], 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, into);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cells, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, letters);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas(px, py));
    paint(moment()); // at once: a canvas that changes its size is empty until it is drawn
  };
  const watch = new ResizeObserver(fit);
  watch.observe(canvas);
  fit();
  return {
    ring: () => { began = performance.now(); again(); },
    dress: (d) => { night = d; again(); },
    end: () => { over = true; watch.disconnect(); cancelAnimationFrame(asked); gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}

function program(gl: WebGL2RenderingContext, body: string): { it: WebGLProgram; at: (name: string) => WebGLUniformLocation | null } | null {
  const it = gl.createProgram();
  if (!it) return null;
  for (const [type, text] of [[gl.VERTEX_SHADER, CORNERS], [gl.FRAGMENT_SHADER, body]] as const) {
    const part = gl.createShader(type);
    if (!part) return null;
    gl.shaderSource(part, text);
    gl.compileShader(part);
    gl.attachShader(it, part);
  }
  gl.linkProgram(it);
  if (!gl.getProgramParameter(it, gl.LINK_STATUS)) return null;
  const known = new Map<string, WebGLUniformLocation | null>();
  return { it, at: (name) => { if (!known.has(name)) known.set(name, gl.getUniformLocation(it, name)); return known.get(name) ?? null; } };
}

function texture(gl: WebGL2RenderingContext, unit: number, small: number): WebGLTexture | null {
  const it = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, it);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, small);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return it;
}

/** The characters side by side, white on black, each in a cell of its own. */
function atlas(px: number, py: number): HTMLCanvasElement {
  const sheet = document.createElement('canvas');
  sheet.width = RAMP.length * px;
  sheet.height = py;
  const g = sheet.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, sheet.width, py);
  g.fillStyle = '#fff';
  g.font = `500 ${px * 1.55}px "IBM Plex Mono", monospace`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  [...RAMP].forEach((letter, i) => g.fillText(letter, (i + 0.5) * px, py / 2));
  return sheet;
}
