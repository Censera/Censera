"use strict";

const canvas = document.querySelector("#gl");
const favicon = document.querySelector("#favicon");
const gl = canvas.getContext("webgl", { alpha: true, antialias: true });

if (!gl) throw new Error("WebGL unavailable");

const vertex = `
attribute vec3 position,color,normal;
uniform float time;
varying vec3 vColor,vNormal,vPosition;

void main() {
  float x=time*.47,y=time*.71,z=time*.23;

  mat3 rx=mat3(1.,0.,0.,0.,cos(x),sin(x),0.,-sin(x),cos(x));
  mat3 ry=mat3(cos(y),0.,-sin(y),0.,1.,0.,sin(y),0.,cos(y));
  mat3 rz=mat3(cos(z),sin(z),0.,-sin(z),cos(z),0.,0.,0.,1.);

  mat3 r=rz*ry*rx;
  float pulse=1.+.012*sin(time*1.3);
  vec3 p=r*position*pulse;

  vColor=color;
  vNormal=normalize(r*normal);
  vPosition=p;

  float d=3.3-p.z;
  gl_Position=vec4(p.xy*(1.60/d),-p.z/4.,1.);
}`;

const fragment = `
precision highp float;
varying vec3 vColor,vNormal,vPosition;

void main() {
  vec3 n=normalize(vNormal);
  vec3 l=normalize(vec3(-.5,.8,1.));
  vec3 v=normalize(vec3(0.,0.,3.3)-vPosition);

  float d=max(dot(n,l),0.);
  float s=pow(max(dot(reflect(-l,n),v),0.),32.);

  gl_FragColor=vec4(vColor*(.55+d*.35)+vec3(s*.12),1.);
}`;

function shader(type, source) {
  const s = gl.createShader(type);
  gl.shaderSource(s, source);
  gl.compileShader(s);

  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(s));

  return s;
}

const program = gl.createProgram();

gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex));
gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
gl.linkProgram(program);

if (!gl.getProgramParameter(program, gl.LINK_STATUS))
  throw new Error(gl.getProgramInfoLog(program));

gl.useProgram(program);

const vertices = [
  [-1, -1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
];

const colors = [
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
  [0, 0, 0],
];

const faces = [
  [0, 1, 2, 0, 2, 3],
  [4, 6, 5, 4, 7, 6],
  [0, 4, 5, 0, 5, 1],
  [3, 2, 6, 3, 6, 7],
  [0, 3, 7, 0, 7, 4],
  [1, 5, 6, 1, 6, 2],
];

const data = [];

for (const face of faces) {
  const a = vertices[face[0]];
  const b = vertices[face[1]];
  const c = vertices[face[2]];

  const u = b.map((v, i) => v - a[i]);
  const v = c.map((v, i) => v - a[i]);

  let n = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];

  const center = a.map((v, i) => (v + b[i] + c[i]) / 3);

  if (n.reduce((sum, v, i) => sum + v * center[i], 0) < 0) n = n.map((v) => -v);

  for (const i of face) data.push(...vertices[i], ...colors[i], ...n);
}

const buffer = gl.createBuffer();

gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);

const stride = 9 * 4;

for (const [name, size, offset] of [
  ["position", 3, 0],
  ["color", 3, 12],
  ["normal", 3, 24],
]) {
  const loc = gl.getAttribLocation(program, name);

  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
}

const time = gl.getUniformLocation(program, "time");

gl.viewport(0, 0, 64, 64);
gl.enable(gl.DEPTH_TEST);
gl.disable(gl.CULL_FACE);

let previous = 0;
const interval = 1000 / 24;

function render(now) {
  requestAnimationFrame(render);

  if (document.hidden || now - previous < interval) return;
  previous = now;

  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  gl.uniform1f(time, now / 1000);
  gl.drawArrays(gl.TRIANGLES, 0, 36);

  favicon.href = canvas.toDataURL("image/png");
}

requestAnimationFrame(render);
