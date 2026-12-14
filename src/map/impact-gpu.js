// Static geography is sampled in inverse orthographic projection. One quad per
// contact, one instanced draw. Camera movement never rebuilds the earth mesh.
const vertex = `#version 300 es
precision highp float;
uniform vec2 screen, center;
uniform float radius, clock, compact;
layout(location=0) in vec4 position;
layout(location=1) in vec4 style;
out vec4 tint;
out vec2 uv;
flat out float kind;
vec2 corner(){
  return vec2((gl_VertexID==1 || gl_VertexID==3)?1.:-1., gl_VertexID>=2?1.:-1.);
}
void main(){
  uv=corner();
  float lon=position.x-center.x + position.w*clock;
  float lat=position.y;
  vec3 p=vec3(cos(lat)*sin(lon),sin(lat),cos(lat)*cos(lon));
  vec2 v=vec2(p.x,p.y*cos(center.y)-p.z*sin(center.y));
  float z=p.y*sin(center.y)+p.z*cos(center.y);
  kind=style.w;
  tint=vec4(style.rgb,1.);
  float a=position.z;
  vec2 delta=mat2(cos(a),-sin(a),sin(a),cos(a))*uv;
  gl_PointSize=kind==3.?14.:4.;
  vec2 xy=(radius*v+(1.-compact)*delta*(kind==3.?19.:kind==1.?10.:kind==2.?7.:9.))*2./screen;
  gl_Position=vec4(z<0.?vec2(3.):xy,0.,1.);
}`;
const dots = `#version 300 es
precision highp float;
in vec4 tint;
flat in float kind;
out vec4 color;
void main(){
  float d=length(gl_PointCoord-.5);
  color=vec4(tint.rgb,kind==3.?1.-smoothstep(.06,.1,abs(d-.35)):1.-smoothstep(.28,.5,d));
}`;
const fragment = `#version 300 es
precision highp float;
in vec4 tint;
in vec2 uv;
flat in float kind;
uniform float clock;
out vec4 color;
void main(){
  float r=length(uv);
  float pulse=fract(clock*.55);
  float alpha=1.-smoothstep(.25,.34,r);
  if(kind==1.){
    vec2 p=abs(vec2(uv.x,0.));
    alpha=float((p.x<.105 && abs(uv.y)<.84) ||
      (p.x<.76 && abs(uv.y-.12+p.x*.42)<.12) ||
      (p.x<.32 && abs(uv.y+.53+p.x*.36)<.085));
  }else if(kind==2.){
    alpha=1.-smoothstep(.40,.55,abs(uv.x)+abs(uv.y));
  }else{
    alpha=max(alpha,(1.-smoothstep(.01,.085,abs(r-.32-.6*pulse)))*(1.-pulse)*.95);
    alpha+=.30*(1.-smoothstep(.26,.95,r));
    if(kind==3.) alpha=max(alpha,1.-smoothstep(.015,.06,abs(r-.59)));
  }
  color=vec4(tint.rgb,alpha);
}`;
const globe = `#version 300 es
precision highp float;
uniform sampler2D earth, observations;
uniform bool showObservations;
uniform vec2 center,screen,sun;
uniform float radius, dpr;
out vec4 color;
const float PI=3.14159265;
void main(){
  vec2 v=(gl_FragCoord.xy/dpr-screen*.5)/radius;
  float r=length(v);
  if(r>1.){
    float halo=exp(-34.*(r-1.));
    color=vec4(.11,.60,.86,.38*halo);
    return;
  }
  float z=sqrt(max(0.,1.-r*r));
  float lat=asin(clamp(v.y*cos(center.y)+z*sin(center.y),-1.,1.));
  float lon=center.x+atan(v.x,z*cos(center.y)-v.y*sin(center.y));
  vec2 uv=vec2(lon/(2.*PI)+.5,.5-lat/PI);
  vec3 tex=texture(earth,uv).rgb;
  tex=mix(tex,vec3(.047,.128,.19),.67*smoothstep(1.8,7.,radius/min(screen.x,screen.y)));
  float light=sin(lat)*sin(sun.y)+cos(lat)*cos(sun.y)*cos(lon-sun.x);
  float day=smoothstep(-.14,.12,light);
  vec3 c=tex*(.62+.40*day);
  c+=vec3(.14,.082,.024)*exp(-abs(light)*17.);
  c+=vec3(.09,.49,.71)*pow(1.-z,3.);
  c+=vec3(.20,.71,.88)*smoothstep(.993,1.,r);
  if(showObservations){
    vec4 bin=texture(observations,uv);
    c=mix(c,bin.rgb,bin.a);
  }
  color=vec4(c,1.);
}`;
const quad = `#version 300 es
void main(){
 gl_Position=vec4(gl_VertexID==1 || gl_VertexID==3 ? 1.:-1., gl_VertexID>=2 ? 1.:-1.,0.,1.);
}`;

export function gpu(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: true });
  if (!gl) return null;
  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    return {
      p,
      ...Object.fromEntries(
        [
          "screen",
          "center",
          "radius",
          "clock",
          "compact",
          "sun",
          "dpr",
          "observations",
          "showObservations",
        ].map((k) => [k, gl.getUniformLocation(p, k)]),
      ),
    };
  }
  const world = program(quad, globe),
    contacts = program(vertex, fragment);
  const dense = program(vertex, dots);
  const buffer = gl.createBuffer(),
    vao = gl.createVertexArray(),
    pointVao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const i of [0, 1]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
    gl.vertexAttribDivisor(i, 1);
  }
  // Dense contacts already have exactly one vertex per record. A single
  // point draw avoids emulating thousands of one-vertex instances in software.
  gl.bindVertexArray(pointVao);
  for (const i of [0, 1]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
  }
  gl.bindVertexArray(null);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(world.p);
  gl.uniform1i(world.observations, 1);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let count = 0;
  return {
    texture(image) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    },
    coverage(image) {
      gl.useProgram(world.p);
      gl.uniform1i(world.showObservations, image ? 1 : 0);
      if (image) {
        gl.activeTexture(gl.TEXTURE1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.activeTexture(gl.TEXTURE0);
      }
    },
    upload(data) {
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      count = data.length / 8;
    },
    draw({ w, h, lon, lat, r, dpr, direct }, clock, time, background) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      function use(p) {
        gl.useProgram(p.p);
        gl.uniform2f(p.screen, w, h);
        gl.uniform2f(p.center, lon, lat);
        gl.uniform1f(p.radius, r);
      }
      // Repaint the costly inverse projection only on camera or light changes.
      // During a gesture, composite the planet and contacts in one WebGL
      // surface. Only copy a full-resolution planet to the retained canvas
      // once the camera settles, never on every pointer event.
      if (direct || background) {
        use(world);
        gl.uniform1f(world.dpr, dpr);
        gl.uniform2f(
          world.sun,
          Math.PI * (1 - (2 * (time % 86400000)) / 86400000),
          0.409 * Math.sin((2 * Math.PI * (time / 86400000 - 79)) / 365.2422),
        );
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (!direct) {
          background.clearRect(0, 0, canvas.width, canvas.height);
          background.drawImage(canvas, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
      }
      const compact = count > 2500;
      const active = compact ? dense : contacts;
      use(active);
      gl.uniform1f(active.compact, compact ? 1 : 0);
      gl.uniform1f(active.clock, clock);
      gl.bindVertexArray(compact ? pointVao : vao);
      if (compact) gl.drawArrays(gl.POINTS, 0, count);
      else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      gl.bindVertexArray(null);
    },
  };
}
