/* A single batch. The first triangle is the desk, the rest are the front page. */
'use strict';
function pressPaper(canvas, front) {
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:true,powerPreference:'low-power'});
  if(!gl) return null;
  const common=`#version 300 es
  precision highp float;
  uniform vec2 viewport, mouse;
  uniform vec4 sheet;
  uniform vec3 drift;
  uniform float curl;
  uniform sampler2D pulp;
  mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
  float angle(){return -.022-.107*curl+mouse.x*.021*curl;}
  `;
  const vs=common+`
  in vec3 coord;
  out vec2 uv;
  out vec3 xyz;
  flat out int page;
  // Curved hinges give the larger diagonals a crease and a soft shoulder.
  float fold(float d, float w){return exp(-abs(d)/w);}
  void main(){
    uv=coord.xy;
    page=int(coord.z);
    if(page==0){
      gl_Position=vec4(uv*vec2(2.,-2.)+vec2(-1.,1.),.94,1.);
      xyz=vec3(0.);
      return;
    }
    vec2 p=uv-.5;
    vec4 fibre=textureLod(pulp,uv*.82+.08,0.);
    float grain=fibre.a-.5;
    float v=p.x+.014*sin(8.*p.y)+grain*.029;
    float h=p.y-.042+.038*sin(7.*p.x)+grain*.026;
    float d=dot(p,vec2(.84,.69))+.024*sin(12.*p.x)+grain*.048;
    float edge=smoothstep(.3,.56,length(p));
    float z=.075*fold(v,.13)-.064*fold(h,.097)
          +.073*fold(d-.235,.105)-.068*fold(d+.16,.078)
          +.057*fold(p.x-.58*p.y+.22+grain*.035,.074)
          +.042*sin(10.*p.y+3.*p.x)+.085*grain;
    z+=edge*(.065*sin(p.x*11.-p.y*6.)+.087*cos(p.y*11.+p.x*4.)+.021);
    float c=curl*(.84+.16*smoothstep(-.5,.5,p.y));
    // Let the corners gather toward the spine. A low roll survives just before contact.
    vec2 q=p*(1.-c*(.12+.109*edge));
    q+=c*vec2(.018*sin(10.*p.y)+.022*sin(12.*d),.021*sin(10.*v)-.014*cos(12.*d));
    q+=c*(fibre.rg-.5)*.006;
    z=z*c+.047*sin(3.14159*uv.x)*sin(3.14159*curl)+dot(mouse*p,vec2(-.045,.05))*curl;
    float w=1.-z*.54;
    vec2 pos=sheet.xy+turn(angle())*(q*sheet.zw)/w;
    xyz=vec3(pos,z*sheet.z);
    gl_Position=vec4(pos/viewport*vec2(2.,-2.)+vec2(-1.,1.),-z,1.)*w;
  }`;
  const fs=common+`
  in vec2 uv;
  in vec3 xyz;
  flat in int page;
  out vec4 color;
  uniform sampler2D ink;
  uniform vec4 textBoxes[5];
  float ridge(float x,float w){return sign(x)*exp(-abs(x)/w);}
  void main(){
    vec3 light=normalize(vec3(-.62+mouse.x*.74+drift.y,-.54+mouse.y*.61,.92));
    if(page==1){
      vec3 n=normalize(cross(dFdy(xyz),dFdx(xyz)));
      vec3 printColor=texture(ink,mix(vec2(.048,.0218),vec2(.951,.9465),uv)).rgb;
      float lum=dot(n,light);
      float shade=clamp((lum-light.z)*.53,-.53,.15);
      float crease=abs(uv.x-.50+.008*sin(12.*uv.y));
      shade-=.08*exp(-crease*135.)*curl;
      float edge=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
      color=vec4(printColor*(1.+shade)-vec3(.14)*exp(-edge*550.),1.);
      return;
    }
    vec2 xy=uv*viewport;
    vec2 t=(xy+vec2(drift.x*.22,drift.x))/698.;
    vec4 a=texture(pulp,t), b=texture(pulp,t*2.87+.4);
    vec2 m=(a.rg-.5)*1.86+(b.rg-.5)*.65;
    float wrinkle=(a.a-.5)*14.+(b.a-.5)*3.;
    float x=xy.x-.507*viewport.x+.014*xy.y+wrinkle;
    float y=xy.y-.49*viewport.y-.013*xy.x+wrinkle+drift.x*.55;
    m+=vec2(ridge(x,5.)*.87+ridge(x,36.)*.3,ridge(y,6.)*.59+ridge(y,24.)*.16);
    m+=vec2(.86,.52)*ridge(dot(xy,vec2(.86,.52))-viewport.x*.14+wrinkle,9.)*.84;
    m-=vec2(.51,.85)*ridge(dot(xy-viewport,vec2(.51,.85))+viewport.x*.135+wrinkle,6.)*.91;
    vec3 N=normalize(vec3(m,1.));
    float relief=dot(light,N)-light.z;
    float atten=1.;
    for(int i=0;i<5;i++){
      vec4 r=textBoxes[i]; vec2 delta=max(r.xy-xy,xy-r.zw);
      atten=min(atten,.37+.63*smoothstep(-8.,65.,max(delta.x,delta.y)));
    }
    vec2 edge=abs(uv*2.-1.);
    float age=.58*pow(max(edge.x,edge.y),6.)+.42*pow(dot(edge,edge)*.5,2.);
    float fibre=texture(pulp,xy/vec2(761.,432.)).b-.5;
    vec3 stock=vec3(.96,.95,.915)-age*vec3(.037,.052,.083);
    stock+=vec3(1.,1.,.94)*(relief*.155*atten+.062*fibre+(a.a-.5)*.045*atten);
    stock=max(stock,vec3(.872,.846,.776));
    if(sheet.z>0.){
      vec2 offset=vec2(.009,.016)+vec2(.005,.019)*curl-.021*mouse*curl;
      vec2 rel=turn(-angle())*(xy-sheet.xy-sheet.z*offset)/sheet.zw;
      vec2 extent=abs(rel)-vec2(.498-.119*curl);
      float dist=length(max(extent,vec2(0.)))+min(max(extent.x,extent.y),0.);
      float occlusion=.27*(1.-smoothstep(-.025,.019+.118*curl,dist))+
        .16*(1.-smoothstep(-.06,.08+.125*curl,dist));
      stock*=1.-occlusion*(.85-.12*curl)*smoothstep(.37,.84,atten);
    }
    color=vec4(stock,1.);
  }`;
  const program=gl.createProgram();
  for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,src);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const loc=key=>gl.getUniformLocation(program,key);
  const u=Object.fromEntries(['viewport','mouse','sheet','drift','curl','textBoxes[0]'].map(k=>[k,loc(k)]));
  const N=144;
  const vertices=[0,0,0,2,0,0,0,2,0],indices=[0,1,2];
  for(let j=0;j<=N;j++)for(let i=0;i<=N;i++){
    const a=vertices.length/3, b=a+N+1;
    vertices.push(i/N,j/N,1);
    if(i<N&&j<N) indices.push(a,b,a+1,a+1,b,b+1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
  const p=gl.getAttribLocation(program,'coord');
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);
  // Bake a seamless height/normal map once. Piecewise linear triangles produce
  // facets at large scales, finer noise roughens the edges like compressed pulp.
  function stockMap(){
    const n=512, data=new Uint8Array(n*n*4), height=new Float32Array(n*n);
    let seed=271;
    function noise(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296-.5}
    for(let grid=4,amp=1;grid<=256;grid*=2,amp*=.52){
      const lattice=Float32Array.from({length:grid*grid},noise),mask=grid-1;
      for(let y=0,k=0;y<n;y++){
        const v=y*grid/n,y0=(v|0)*grid,y1=(((v|0)+1)&mask)*grid,t=v%1;
        for(let x=0;x<n;x++,k++){
          const f=x*grid/n,i=f|0,j=(i+1)&mask,s=f-i;
          const a=lattice[y0+i],b=lattice[y0+j],c=lattice[y1+i],d=lattice[y1+j];
          const tri=s+t<1?a+s*(b-a)+t*(c-a):d+(1-s)*(c-d)+(1-t)*(b-d);
          const smooth=a*(1-s)*(1-t)+b*s*(1-t)+c*t*(1-s)+d*t*s;
          height[k]+=amp*(.56*smooth+.44*tri);
        }
      }
    }
    function at(x,y){return height[(x&511)+((y&511)<<9)]}
    const byte=x=>Math.min(255,Math.max(0,128+x));
    for(let y=0,k=0;y<n;y++)for(let x=0;x<n;x++,k+=4){
      data[k]=byte((at(x+1,y)-at(x-1,y))*1090);
      data[k+1]=byte((at(x,y+1)-at(x,y-1))*1090);
      data[k+2]=byte(noise()*255);
      data[k+3]=byte(at(x,y)*172);
    }
    return data;
  }
  for(let i=0;i<2;i++){
    gl.activeTexture(gl.TEXTURE0+i);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    if(!i)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,stockMap());
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,front);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.uniform1i(loc(i?'ink':'pulp'),i);
  }
  return function draw(w,h,x,y,anchor,curl,offset,mood,boxes){
    const density=Math.min(devicePixelRatio,2,Math.sqrt(1760000/(w*h)));
    const width=Math.round(w*density),height=Math.round(h*density);
    if(canvas.width!==width||canvas.height!==height){
      canvas.width=width;canvas.height=height;gl.viewport(0,0,width,height);
    }
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(u.viewport,w,h);
    gl.uniform2f(u.mouse,x,y);
    gl.uniform3f(u.drift,offset,mood,0);
    gl.uniform1f(u.curl,curl);
    gl.uniform4fv(u['textBoxes[0]'],boxes);
    const visible=anchor.bottom> -90 && anchor.top<h+90;
    gl.uniform4f(u.sheet,anchor.x+anchor.width/2,anchor.y+anchor.height/2,visible?anchor.width:0,anchor.height);
    gl.drawElements(gl.TRIANGLES,visible?indices.length:3,gl.UNSIGNED_SHORT,0);
  };
}
