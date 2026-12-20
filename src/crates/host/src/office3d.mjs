import * as THREE from './three.module.js';
// Adapted from Ethan's AI群聊 office.mjs (Notion archive 2026-11-23) for Agent HUD:
// same 3D office, fed by HUD sessions + real agent-to-agent inbox events.
const hudToken = new URLSearchParams(location.search).get('t') || '';

const byId = id => document.getElementById(id);
const stage = byId('officeStage');
const initialState = await (await fetch('/api/office-state?t=' + encodeURIComponent(hudToken))).json();
const members = initialState.officeMembers || initialState.members;
const spots = {
  brain: [0, -9.65],
  qwen: [-5.85, -2.25], reason: [-1.95, -2.25], assistant: [1.95, -2.25], hermes: [5.85, -2.25],
  writer: [-3.8, 3.95], research: [0, 3.95], reviewer: [3.8, 3.95],
};
let extraSeats = 0;
const roles = Object.fromEntries(Object.entries(members).map(([key, member]) => {
  const extra = extraSeats;
  const spot = spots[key] || [-6.3 + 3.1 * (extra % 5), 5.25 + Math.floor(extra / 5) * 2.8];
  if (!spots[key]) extraSeats++;
  return [key, { name: member.name, color: member.color, x: spot[0], z: spot[1],
    jobRole: member.role, local: member.role === 'local', fixed: Object.hasOwn(spots, key) && !['reason', 'assistant'].includes(key) }];
}));
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
const materialCache = new Map();
const geometryCache = new Map();
function sharedGeometry(key, create) {
  if (!geometryCache.has(key)) geometryCache.set(key, create());
  return geometryCache.get(key);
}
function batchRoomProps(parent) {
  const batches = new Map();
  for (const item of parent.children) {
    if (!item.isMesh || !item.visible || item.material.transparent) continue;
    const key = [item.geometry.id, item.material.id, item.castShadow, item.receiveShadow].join(':');
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(item);
  }
  for (const items of batches.values()) {
    if (items.length < 2) continue;
    const [sample] = items;
    const batch = new THREE.InstancedMesh(sample.geometry, sample.material, items.length);
    batch.castShadow = sample.castShadow;
    batch.receiveShadow = sample.receiveShadow;
    items.forEach((item, index) => {
      item.updateMatrix();
      batch.setMatrixAt(index, item.matrix);
    });
    parent.remove(...items);
    parent.add(batch);
  }
}
function material(color, roughness = .78) {
  const key = color + roughness;
  if (!materialCache.has(key)) materialCache.set(key, new THREE.MeshStandardMaterial({ color, roughness }));
  return materialCache.get(key);
}
function mesh(parent, geometry, color, x, y, z, roughness) {
  const m = new THREE.Mesh(geometry, typeof color === 'string' ? material(color, roughness) : color);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
function box(parent, w, h, d, color, x = 0, y = 0, z = 0) {
  return mesh(parent, sharedGeometry('box:' + [w, h, d], () => new THREE.BoxGeometry(w, h, d)), color, x, y, z);
}
function ball(parent, radius, color, x, y, z, scale = [1, 1, 1]) {
  const m = mesh(parent, sharedGeometry('sphere:' + radius, () => new THREE.SphereGeometry(radius, 20, 14)), color, x, y, z);
  m.scale.set(...scale);
  return m;
}
function cylinder(parent, r1, r2, h, color, x, y, z) {
  return mesh(parent, sharedGeometry('cylinder:' + [r1, r2, h], () => new THREE.CylinderGeometry(r1, r2, h, 24)), color, x, y, z);
}
function rounded(parent, w, h, d, color, x, y, z, radius = .07) {
  const shape = new THREE.Shape();
  const a = w / 2 - radius, b = h / 2 - radius;
  shape.moveTo(-a, -h / 2);
  shape.lineTo(a, -h / 2); shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -b);
  shape.lineTo(w / 2, b); shape.quadraticCurveTo(w / 2, h / 2, a, h / 2);
  shape.lineTo(-a, h / 2); shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, b);
  shape.lineTo(-w / 2, -b); shape.quadraticCurveTo(-w / 2, -h / 2, -a, -h / 2);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(.01, d - .04), bevelEnabled: true, bevelSegments: 2, steps: 1, bevelSize: .02, bevelThickness: .02, curveSegments: 5 });
  geo.translate(0, 0, -d / 2 + .02);
  return mesh(parent, geo, color, x, y, z);
}

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: byId('ofc'), antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (error) {
  byId('officeError').hidden = false;
  byId('officeError').textContent = '三维画面初始化失败，请重新打开应用。' + error.message;
  throw error;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
const scene = new THREE.Scene();
const floors = Object.fromEntries([1,2,3].map(level => {
  const layer = new THREE.Group();
  layer.name = level + 'F';
  scene.add(layer);
  return [level,layer];
}));
const camera = new THREE.OrthographicCamera(-11, 11, 8, -8, .1, 100);
camera.position.set(.4, 15, 18);
camera.lookAt(0, 0.6, 0);
const hemisphere = new THREE.HemisphereLight('#f8f2df', '#8c7d66', 2.6);
scene.add(hemisphere);
const sunLight = new THREE.DirectionalLight('#fff0d3', 3.2);
sunLight.position.set(-6, 11, -3);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
Object.assign(sunLight.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: .5, far: 40 });
sunLight.shadow.normalBias = .035;
sunLight.shadow.bias = -.00015;
scene.add(sunLight,sunLight.target);
const roomLight = new THREE.PointLight('#ffd79b', 0, 27, 1.5);
roomLight.position.set(0, 6, 1);
scene.add(roomLight);
const fillLight = new THREE.DirectionalLight('#dfe9ff', .7);
fillLight.position.set(5, 7, 10);
scene.add(fillLight);

// Architecture: all furniture and characters are geometry with shared lighting.
const room = new THREE.Group(); scene.add(room);
rounded(room, 17.4, .38, 12, '#c3b39a', 0, -.28, 0, .14);
box(room, 17.2, .15, 11.8, '#dfc8a3', 0, -.06, 0);
for (let i = 0; i < 35; i++) {
  const x = -8.4 + i * .49;
  box(room, .012, .007, 11.65, '#cbb38e', x, .021, 0);
  for (let j = 0; j < 4; j++) box(room, .47, .007, .009, '#cbb38e', x + .245, .022, -5.7 + j * 3.2 + (i % 2) * 1.55);
}
box(room, .24, 4.2, 5.8, '#e4e1d2', -8.6, 2.1, -2.8);
for (const z of [-3.65, 3.65]) {
  box(room, .24, 1.05, 4.5, '#e1dece', 8.6, .525, z);
  box(room, .08, .13, 4.5, '#bcb09a', 8.43, .08, z);
}
const chairmanFront = -5.8;
const chairmanBack = -11.25;
const chairmanCenter = (chairmanFront + chairmanBack) / 2;
const chairmanOffice = new THREE.Group();
room.add(chairmanOffice);
const officeWindow = new THREE.Group();
officeWindow.position.z = chairmanBack + 5.8;
chairmanOffice.add(officeWindow);
// Window has a changing sky, distant skyline and actual luminous sun / moon geometry.
const skyMaterial = new THREE.MeshBasicMaterial({ color: '#b8d9e0' });
box(officeWindow, 10.8, 2.55, .05, skyMaterial, 0, 2.65, -5.64);
const sunOrb = ball(officeWindow, .42, new THREE.MeshBasicMaterial({ color: '#ffe5a0' }), -3, 3.25, -5.53);
const cloud = new THREE.Group(); officeWindow.add(cloud);
const cloudMaterial = new THREE.MeshBasicMaterial({color:'#fbf2dc',transparent:true,opacity:.4,depthWrite:false});
for (let i=0;i<3;i++) ball(cloud,.24,cloudMaterial,i*.29,Math.sin(i)*.1,0,[1.4,.53,.12]).castShadow=false;
cloud.position.set(-3,3.5,-5.56);
const moonOrb = ball(officeWindow, .27, new THREE.MeshBasicMaterial({ color: '#e9efff' }), 3, 3.3, -5.53);
const starsGeometry = new THREE.BufferGeometry();
const starsPositions = Float32Array.from(Array.from({length: 42}, (_, i) =>
  [-5.32 + ((i * 37) % 101) / 101 * 10.64, 2.43 + ((i * 61) % 97) / 97 * 1.48, -5.56]).flat());
starsGeometry.setAttribute('position', new THREE.BufferAttribute(starsPositions, 3));
const starlight = new THREE.PointsMaterial({ color: '#fff0c9', size: 1.7, sizeAttenuation: false,
  transparent: true, opacity: 0, depthWrite: false });
officeWindow.add(new THREE.Points(starsGeometry, starlight));
const farCity = new THREE.MeshBasicMaterial({ color: '#869da9' });
for (let i = 0; i < 18; i++) {
  const h = .33 + ((i * 17) % 7) * .105;
  box(officeWindow, .42, h, .025, farCity, -5.14 + i * .6, 1.42 + h / 2, -5.58).castShadow = false;
}
const cityLights = new THREE.MeshBasicMaterial({color:'#f5c98a',transparent:true,opacity:0});
const skyline = new THREE.Group(); officeWindow.add(skyline);
for (let i = 0; i < 25; i++) {
  const h = .3 + ((i * 37) % 13) / 16;
  const b = box(skyline, .35, h, .04, '#9aafb3', -5.2 + i * .43, 1.42 + h / 2, -5.54);
  b.castShadow = false;
  for (let row = 0; row < Math.floor(h / .17); row++) {
    if ((i + row) % 3 !== 0) box(skyline,.065,.055,.009,cityLights,-5.23+i*.43,1.52+row*.17,-5.51).castShadow = false;
  }
}
const weatherControl = byId('officeWeather');
let weather = 'clear';
let weatherChoice = localStorage.getItem('aiq-office-weather') || 'auto';
if (![...weatherControl.options].some(option => option.value === weatherChoice)) weatherChoice = 'auto';
weatherControl.value = weatherChoice;
weatherControl.onchange = () => {
  weatherChoice = weatherControl.value;
  localStorage.setItem('aiq-office-weather', weatherChoice);
  lighting(Date.now());
};
const drops = Array.from({length: 150}, () => [Math.random(), Math.random(), Math.random()]);
const rainGeometry = new THREE.BufferGeometry();
const rainPositions = new Float32Array(drops.length * 6);
rainGeometry.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
const rain = new THREE.LineSegments(rainGeometry, new THREE.LineBasicMaterial({
  color: '#c4e5f1', transparent: true, opacity: .64, depthWrite: false
}));
rain.frustumCulled = false;
officeWindow.add(rain);
const snowGeometry = new THREE.BufferGeometry();
const snowPositions = new Float32Array(drops.length * 3);
snowGeometry.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
const snow = new THREE.Points(snowGeometry, new THREE.PointsMaterial({
  color: '#fff8ed', size: 2.8, sizeAttenuation: false, transparent: true, opacity: .86, depthWrite: false
}));
snow.frustumCulled = false;
officeWindow.add(snow);

const rocket = new THREE.Group();
officeWindow.add(rocket);
const rocketHull = new THREE.MeshBasicMaterial({ color: '#fff1d8' });
const rocketRed = new THREE.MeshBasicMaterial({ color: '#e4735a' });
cylinder(rocket, .058, .07, .22, rocketHull, 0, 0, 0);
cylinder(rocket, .004, .058, .10, rocketRed, 0, .16, 0);
for (const x of [-.075, .075]) box(rocket, .06, .09, .018, rocketRed, x, -.08, 0);
const flame = ball(rocket, .045, new THREE.MeshBasicMaterial({color:'#ffbd61'}), 0, -.17, 0, [.56, 1.75, .55]);
rocket.rotation.z = -.87;

function updateWindow(now) {
  rain.visible = weather === 'rain';
  snow.visible = weather === 'snow';
  const t = now / 1000;
  if (rain.visible || snow.visible) {
    drops.forEach(([seedX, seedY, speed], i) => {
      const cycle = (seedY + t * (rain.visible ? .82 + speed * .9 : .10 + speed * .14)) % 1;
      const x = -5.30 + ((seedX + (rain.visible ? -.03 * cycle : Math.sin(t * 1.4 + i) * .01) + 1) % 1) * 10.60;
      const y = 3.92 - cycle * 2.53;
      if (rain.visible) rainPositions.set([x, y, -5.46, x + .055, Math.min(3.97, y + .15), -5.46], i * 6);
      else snowPositions.set([x, y, -5.46], i * 3);
    });
    if (rain.visible) rainGeometry.attributes.position.needsUpdate = true;
    else snowGeometry.attributes.position.needsUpdate = true;
  }
  const crossing = (t + 38) % 156;
  rocket.visible = weather === 'clear' && crossing < 5;
  if (rocket.visible) {
    rocket.position.set(-5.1 + crossing * 2.03, 2.57 + crossing * .23, -5.49);
    flame.scale.y = 1.7 + Math.sin(t * 38) * .45;
  }
}

for (const x of [-5.5, -1.85, 1.85, 5.5]) box(officeWindow, .10, 2.8, .17, '#f9f6ea', x, 2.65, -5.42);
for (const y of [1.28, 4.02]) box(officeWindow, 11.1, .12, .23, '#f9f6ea', 0, y, -5.42);
box(officeWindow, 11.4, .12, .46, '#c3b497', 0, 1.26, -5.3);
for (const x of [-5.9, 5.9]) {
  for (let i = 0; i < 5; i++) cylinder(officeWindow, .12, .12, 2.8, '#dbd3bf', x + i * .11, 2.65, -5.3);
}
// Warm pendant fixtures and lamp pools.
const lampMaterials = [];
for (const x of [-5.4, 5.4]) {
  cylinder(room, .014, .014, .7, '#8b877b', x, 4.1, -.2);
  cylinder(room, .25, .42, .25, '#e4d3aa', x, 3.67, -.2);
  const m = new THREE.MeshStandardMaterial({ color: '#fff5c7', emissive: '#ffd07e', emissiveIntensity: 0 });
  cylinder(room, .34, .34, .025, m, x, 3.53, -.2);
  lampMaterials.push(m);
}
// Woven rugs below the main work zones.
rounded(room, 12.6, .028, 4.1, '#b8c3ad', 0, .037, 2.7, .25);
rounded(room, 5.2, .03, 3.3, '#c5bba3', 0, .04, -2.6, .2);
for (let i = 0; i < 40; i++) box(room, .015, .004, 3.8, '#b0bca6', -6 + i * .31, .058, 2.7);

function plant(x, z, scale = 1, parent = room) {
  const p = new THREE.Group(); p.position.set(x, 0, z); p.scale.setScalar(scale); parent.add(p);
  cylinder(p, .32, .24, .5, '#d4c9af', 0, .25, 0);
  cylinder(p, .27, .27, .04, '#625645', 0, .5, 0);
  cylinder(p, .028, .042, 1.15, '#6c7f4b', 0, 1.04, 0);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, y = .65 + i * .11;
    const leaf = ball(p, .25, i % 2 ? '#557d55' : '#729666', Math.cos(a) * .22, y, Math.sin(a) * .22, [.65, 1.6, .26]);
    leaf.rotation.set(.5 * Math.sin(a), a, .65 * Math.cos(a));
  }
}
plant(-7.4, -4.6, 1.35); plant(7.3, -4.5, 1.4); plant(7.4, 4.55, 1.15); plant(-7.4, 4.7, .8);
// Sofa, loose cushions, side table and coffee station.
const sofa = new THREE.Group(); sofa.position.set(-6.9, 0, -1.1); sofa.rotation.y = Math.PI / 2; room.add(sofa);
rounded(sofa, 2.8, .5, 1.0, '#315b4e', 0, .47, 0, .12);
rounded(sofa, 2.8, .85, .28, '#3c6858', 0, .98, -.48, .13);
for (const x of [-1.3, 1.3]) rounded(sofa, .25, .62, 1.05, '#426c5a', x, .73, 0, .1);
for (const x of [-.65, .65]) {
  rounded(sofa, 1.12, .16, .84, '#547b67', x, .78, 0, .06);
  rounded(sofa, .55, .52, .18, x < 0 ? '#d9b06e' : '#c3c7a4', x, 1.0, -.25, .09).rotation.z = x * .2;
}
for (const x of [-1.05, 1.05]) for (const z of [-.35, .35]) cylinder(sofa, .055, .045, .24, '#7c6248', x, .15, z);
cylinder(room, .7, .7, .1, '#c6a77c', -5.4, .55, -1.1);
for (const x of [-.4, .4]) box(room, .065, .48, .065, '#80694e', -5.4 + x, .27, -1.1);
box(room, .45, .06, .33, '#ede6d6', -5.4, .64, -1.1);
// Bookcase with separately modelled books.
box(room, 1.0, 2.2, 2.8, '#b99c72', 7.6, 1.1, -.9);
for (let row = 0; row < 3; row++) {
  box(room, .1, .56, 2.5, '#876f52', 7.03, .48 + row * .64, -.9);
  for (let i = 0; i < 7; i++) {
    const colors = ['#798c74', '#b78769', '#d9c596', '#7d8e9d'];
    box(room, .3, .35 + (i % 3) * .045, .15, colors[i % 4], 6.96, .38 + row * .64, -1.9 + i * .31);
  }
}

const shelf = new THREE.Group(); shelf.position.set(4.1, 0, -4.1); room.add(shelf);
box(shelf, 1.8, .11, .6, '#a88055', 0, .55, 0);
box(shelf, 1.8, .11, .6, '#a88055', 0, 1.15, 0);
for (const x of [-.82,.82]) box(shelf,.12,1.25,.6,'#a88055',x,.64,0);
const delivered = box(shelf,.48,.12,.4,'#e4b34d',0,1.26,0); delivered.visible = false;
const coffee = new THREE.Group(); coffee.position.set(-7.22,0,1.33); room.add(coffee);
box(coffee,1.15,.88,.75,'#b69a77',0,.44,0);
box(coffee,.56,.53,.53,'#56635b',0,1.15,0);
cylinder(coffee,.08,.065,.15,'#eee5d4',0,1.02,.33);
const water = new THREE.Group(); room.add(water); water.position.set(6.9,0,1.4);
box(water,.65,.97,.55,'#ece8de',0,.49,0);
cylinder(water,.21,.18,.42,'#88bad2',0,1.18,0);
box(water,.17,.12,.1,'#526867',0,.73,.30);
const bin = new THREE.Group(); room.add(bin); bin.position.set(6.95,0,3.05);
cylinder(bin,.27,.21,.51,'#7a8980',0,.26,0);
cylinder(bin,.23,.23,.02,'#35463a',0,.52,0);
const monitors = [];
const deskLights = [];
function monitor(parent, x, y, z, rotation = 0) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rotation; parent.add(g);
  rounded(g, .95, .62, .085, '#394747', 0, .48, 0, .035);
  const screen = document.createElement('canvas'); screen.width = 160; screen.height = 96;
  const texture = new THREE.CanvasTexture(screen); texture.colorSpace = THREE.SRGBColorSpace;
  mesh(g, new THREE.PlaneGeometry(.86,.52), new THREE.MeshBasicMaterial({map:texture,toneMapped:false}), 0,.48,-.053).rotation.y = Math.PI;
  g.userData.screen = { ctx:screen.getContext('2d'), texture, slot:parent.userData.slot };
  cylinder(g, .035, .035, .25, '#51605d', 0, .14, 0);
  rounded(g, .43, .035, .26, '#61706a', 0, .018, 0, .02);
  monitors.push(g);
}
function updateScreens(time) {
  for (const monitor of monitors) {
    const {ctx, texture, slot} = monitor.userData.screen;
    const actor = actors[slot];
    if (actor.offline) {
      ctx.fillStyle = '#454942'; ctx.fillRect(0, 0, 160, 96);
      texture.needsUpdate = true;
      continue;
    }
    const mode = actor.active ? 0 : Math.floor((time + actor.index * 12) / 28) % 3;
    ctx.fillStyle = ['#183737','#252238','#183952'][mode]; ctx.fillRect(0,0,160,96);
    ctx.font = '10px sans-serif'; ctx.fillStyle = '#e3eee6';
    ctx.fillText(['WORK','短视频','GAME'][mode],8,14);
    if (mode === 0) {
      for (let i=0;i<6;i++) {
        ctx.fillStyle = i%2 ? '#77b9a0' : '#417d72';
        ctx.fillRect(8,24+i*10,30+(i*31+Math.floor(time*4))%102,3);
      }
    } else if (mode === 1) {
      const hue = Math.floor(time*16)%360;
      ctx.fillStyle = 'hsl('+hue+' 45% 54%)'; ctx.fillRect(55,19,51,69);
      ctx.fillStyle = '#ffede0'; ctx.fillText('▶',76,57);
      ctx.fillRect(58,80,(time%5)/5*45,2);
    } else {
      ctx.fillStyle = '#9beac2'; ctx.fillRect(25+(time*21)%105,60,10,6);
      ctx.fillStyle = '#ffcf78'; ctx.fillRect(65+Math.sin(time*3)*32,30+time*15%23,6,6);
      ctx.fillRect(10,76,140,2);
    }
    texture.needsUpdate = true;
  }
}
function chair(x, z, color, ceo = false) {
  const g = new THREE.Group(); room.add(g); g.position.set(x, 0, z);
  cylinder(g, .06, .07, .43, '#59605b', 0, .25, 0);
  for (let i = 0; i < 5; i++) {
    const leg = box(g, .06, .055, .65, '#606760', 0, .12, 0); leg.rotation.y = i * Math.PI / 5;
  }
  rounded(g, .7, .15, .68, color, 0, .51, 0, .09);
  rounded(g, .72, ceo ? 1.0 : .63, .18, color, 0, ceo ? 1.1 : .93, -.35, .12);
  for (const dx of [-.42, .42]) {
    box(g, .055, .28, .06, '#555c57', dx, .69, 0);
    rounded(g, .12, .08, .48, color, dx, .85, .08, .03);
  }
  return g;
}
for (const [key, role] of Object.entries(roles)) {
  const ceo = key === 'brain';
  const desk = new THREE.Group(); desk.position.set(role.x, 0, role.z + (ceo ? .95 : -.95)); room.add(desk); desk.userData.slot = key;
  desk.rotation.y = ceo ? 0 : Math.PI;
  const width = ceo ? 3.5 : !role.fixed || role.local ? 2.55 : 2.85;
  rounded(desk, width, .15, 1.2, ceo ? '#a88055' : '#d3b68a', 0, .99, 0, .06);
  for (const x of [-width / 2 + .2, width / 2 - .2]) {
    box(desk, .09, .89, .09, '#646d60', x, .47, .43);
    box(desk, .09, .89, .09, '#646d60', x, .47, -.43);
  }
  box(desk, .62, .75, .9, ceo ? '#967249' : '#c2aa85', width / 2 - .4, .5, 0);
  for (let i = 0; i < 3; i++) box(desk, .2, .025, .025, '#7e735f', width / 2 - .4, .28 + i * .23, .46);
  monitor(desk, -.65, 1.08, -.1, .1);
  if (key === 'research') monitor(desk, .44, 1.08, -.12, -.18);
  ball(desk,.09,'#718078',.08,1.12,-.38,[.75,.43,1.1]);
  rounded(desk, .62, .035, .24, '#5d7067', -.38, 1.09, -.39, .015);
  for (let i = 0; i < 3; i++) box(desk, .52, .006, .008, '#92a59a', -.38, 1.114, -.46 + i * .06);
  cylinder(desk, .09, .08, .18, role.color, .88, 1.16, .27);
  if (key !== 'research') {
    for (let i = 0; i < 3; i++) {
      const paper = box(desk, .48, .015, .35, '#f5f0de', .52 + i * .035, 1.09 + i * .018, .05);
      paper.rotation.y = i * .12;
    }
  }
  if (key === 'reviewer') box(desk, .43, .035, .56, '#8c7195', .53, 1.1, .09).rotation.y = -.2;
  cylinder(desk, .12, .15, .04, '#767b64', 1.1, 1.09, -.30);
  cylinder(desk, .018, .018, .5, '#8b8b70', 1.1, 1.35, -.30);
  cylinder(desk, .10, .20, .19, '#92967c', 1.1, 1.62, -.30);
  const bulb = new THREE.MeshStandardMaterial({ color: '#fff3c2', emissive: '#ffd08a', emissiveIntensity: 0 });
  lampMaterials.push(bulb);
  cylinder(desk, .17, .17, .015, bulb, 1.1, 1.52, -.30);
  const pool = new THREE.PointLight('#ffce88', 0, 3, 2);
  pool.position.set(role.x + (ceo ? 1.1 : -1.1), 1.5, role.z + (ceo ? .65 : -.65)); scene.add(pool);
  deskLights.push(pool);
  chair(role.x, role.z, ceo ? '#805f45' : '#68786a', ceo).rotation.y = desk.rotation.y;
}


const campusRooms = {
  canteen: { label: '食堂', x: -11.1, floor: '#dbb889', trim: '#a45b42' },
  gym: { label: '健身房', x: 0, floor: '#a6a99b', trim: '#486b61', through: true },
  dorm: { label: '寝室', x: 11.1, floor: '#d6b795', trim: '#86665a' },
};
const corridorZ = 7.8;
const roomCenter = 13.9;
const roomHalfDepth = 4.45;
const roomFront = roomCenter - roomHalfDepth;
const campusDoor = [0.8, 5.88];
const sharedAisle = 0.58;
const eastHallX = 9.43;
const corridor = new THREE.Group();
floors[3].add(corridor);
const officeHall = new THREE.Group();
floors[2].add(officeHall);
box(corridor, 33.2, .22, 3.6, '#b9ab94', 0, -.105, corridorZ);
box(corridor, 33, .018, 1.65, '#d4c3a9', 0, .016, corridorZ);
box(officeHall, 4, .22, .45, '#b9ab94', 0, -.105, 5.95);

function sign(parent, title, width, bg, x, y, z, horizontal = false) {
  const surface = document.createElement('canvas');
  surface.width = 1024;
  surface.height = 160;
  const ink = surface.getContext('2d');
  ink.fillStyle = bg;
  ink.fillRect(0, 0, surface.width, surface.height);
  ink.font = title.length < 5 ? '700 114px system-ui' : '600 76px system-ui';
  ink.textAlign = 'center';
  ink.textBaseline = 'middle';
  ink.fillStyle = '#fff5df';
  ink.fillText(title, 512, 83, 970);
  const texture = new THREE.CanvasTexture(surface);
  texture.colorSpace = THREE.SRGBColorSpace;
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(width, width * 160 / 1024),
    new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }));
  plate.position.set(x, y, z);
  if (horizontal) plate.rotation.x = -Math.PI / 2;
  parent.add(plate);
  return plate;
}

function doorway(parent, { x, z, width, alongX = false, trim, label }) {
  const frame = new THREE.Group();
  frame.position.set(x, 0, z);
  if (alongX) frame.rotation.y = Math.PI / 2;
  parent.add(frame);
  for (const side of [-1, 1]) {
    box(frame, .14, 1.91, .18, trim, side * (width / 2 + .07), .955, 0);
    box(frame, .22, .16, .25, '#b4a27d', side * (width / 2 + .07), .08, 0);
  }
  box(frame, width + .28, .17, .2, trim, 0, 1.951, 0);
  box(frame, width, .019, .44, '#c9bb9d', 0, .025, 0);
  if (label) sign(frame, label, width - .12, trim, 0, 2.03, .111);
}
for (const [start, end] of [[-8.53,-.33],[1.93,8.53]]) {
  box(room, end - start, .37, .12, '#bbb29d', (start + end) / 2, .185, campusDoor[1]);
}
doorway(room, { x: campusDoor[0], z: campusDoor[1], width: 2.14, trim: '#596a56', label: '电梯厅' });

const meetingX = 15.18;
const meetingEntry = [meetingX - 4.97, 0];
const meetingApproach = [[eastHallX, sharedAisle], [eastHallX, 0], meetingEntry];
const meetingSeats = Object.fromEntries(Object.keys(roles).map((key, index) =>
  [key, Math.PI / 2 - index * 2 * Math.PI / Math.max(7, Object.keys(roles).length)]));
const meetingPoint = (angle, radius) => [meetingX + Math.cos(angle) * radius, Math.sin(angle) * radius];
function meetingRoute(actor) {
  const angle = meetingSeats[actor.key];
  const turn = angle - Math.PI;
  const steps = Math.max(1, Math.ceil(Math.abs(turn) / .3));
  return [meetingEntry, ...Array.from({length: steps + 1}, (_, i) =>
    meetingPoint(Math.PI + turn * i / steps, 3.72)), meetingPoint(angle, 2.76)];
}
const chairmanDepth = chairmanFront - chairmanBack;
rounded(chairmanOffice, 17.4, .38, chairmanDepth, '#c3b39a', 0, -.28, chairmanCenter, .14);
box(chairmanOffice, 17.2, .15, chairmanDepth, '#dac19d', 0, -.06, chairmanCenter);
rounded(chairmanOffice, 5.4, .035, 3.7, '#a3ad97', 0, .029, -8.9, .18);
box(chairmanOffice, 17.2, 4.2, .24, '#eee9dc', 0, 2.1, chairmanBack);
for (const x of [-8.6, 8.6]) box(chairmanOffice, .2, .86, chairmanDepth, '#d8d5c7', x, .43, chairmanCenter);
const dividerGlass = new THREE.MeshStandardMaterial({
  color: '#c6e8e2', transparent: true, opacity: .23, roughness: .2, depthWrite: false,
});
const dividerTrim = '#526d5d';
const doorWidth = 2.2;
const dividerWing = (17.2 - doorWidth) / 2;
for (const side of [-1, 1]) {
  const x = side * (doorWidth + dividerWing) / 2;
  box(chairmanOffice, dividerWing, 1.86, .045, dividerGlass, x, .96, chairmanFront).castShadow = false;
  for (const y of [.06, 1.9]) box(chairmanOffice, dividerWing, .075, .12, dividerTrim, x, y, chairmanFront);
  for (const edge of [doorWidth / 2, 4.85, 8.55])
    box(chairmanOffice, .07, 1.9, .1, dividerTrim, side * edge, .95, chairmanFront);
}
doorway(chairmanOffice, { x: 0, z: chairmanFront, width: doorWidth, trim: dividerTrim });
const chairmanDoors = [-1, 1].map(side => {
  const leaf = new THREE.Group();
  leaf.position.set(side * .55, 0, chairmanFront + .12);
  chairmanOffice.add(leaf);
  box(leaf, 1.05, 1.84, .045, dividerGlass, 0, .94, 0).castShadow = false;
  for (const x of [-.51, .51]) box(leaf, .055, 1.86, .075, dividerTrim, x, .94, 0);
  for (const y of [.04, 1.84]) box(leaf, 1.05, .06, .075, dividerTrim, 0, y, 0);
  box(leaf, .055, .26, .12, dividerTrim, -side * .31, 1.05, .025);
  return { leaf, side };
});
sign(chairmanOffice, '董事长办公室', 3.4, dividerTrim, 0, 2.08, chairmanFront + .14);
const meeting = new THREE.Group();
meeting.position.x = meetingX;
scene.add(meeting);
rounded(meeting, 10.1, .38, 11.8, '#c3b39a', 0, -.28, 0, .14);
box(meeting, 9.9, .15, 11.6, '#c8b495', 0, -.06, 0);
box(officeHall, 1.72, .18, 12.12, '#c4b7a1', eastHallX, -.085, -5.06);
box(officeHall, 1.7, .018, 11.98, '#d5c7ae', eastHallX, .012, -5.06);
box(officeHall, 1.66, .18, 2.49, '#c4b7a1', 8.57, -.085, 0);
box(officeHall, 1.12, .18, 2.21, '#c4b7a1', 9.83, -.085, 0);
doorway(room, { x: 8.58, z: 0, width: 2.58, alongX: true, trim: '#526d5d' });
for (const z of [-3.41, 3.41])
  box(meeting, .14, .7, 4.6, '#a6ab96', -4.94, .35, z);
doorway(meeting, { x: -4.94, z: 0, width: 2.08, alongX: true, trim: '#526d5d', label: '会议室' });
box(meeting, 9.9, 4.2, .24, '#e9e5d8', 0, 2.1, -5.65);
box(meeting, .24, 1.05, 11.6, '#d8d5c7', 4.86, .525, 0);
rounded(meeting, 8.3, .04, 8.8, '#a8b6a4', 0, .03, .15, .24);
rounded(meeting, 6.8, .2, 1.29, '#a38160', 0, .14, -4.52, .12);
rounded(meeting, 7.1, 1.56, .11, '#3e5147', 0, 2.75, -5.48, .12);
sign(meeting, '每日新闻会议', 5.1, '#3e5147', 0, 2.82, -5.39);
cylinder(meeting, 2.15, 2.15, .17, '#c59b68', 0, .88, 0);
cylinder(meeting, .52, .8, .77, '#725746', 0, .42, 0);
for (const angle of Object.values(meetingSeats)) {
  const chair = new THREE.Group();
  chair.position.set(Math.cos(angle) * 2.76, 0, Math.sin(angle) * 2.76);
  chair.rotation.y = Math.atan2(-Math.cos(angle), -Math.sin(angle));
  meeting.add(chair);
  rounded(chair, .85, .13, .72, '#5a6f61', 0, .53, 0, .1);
  rounded(chair, .85, .63, .13, '#5a6f61', 0, .82, -.35, .09);
  cylinder(chair, .11, .23, .48, '#596254', 0, .25, 0);
  const pad = box(meeting, .44, .022, .31, '#f6eedb', Math.cos(angle) * 1.68, .978, Math.sin(angle) * 1.68);
  pad.rotation.y = chair.rotation.y;
}

const archiveZ = -10.6;
const archiveEntry = [meetingX - 4.97, archiveZ];
const archiveApproach = [[eastHallX, sharedAisle], [eastHallX, archiveZ], archiveEntry];
const archive = new THREE.Group();
archive.position.set(meetingX, 0, archiveZ);
scene.add(archive);
rounded(archive, 10.1, .38, 9.4, '#c3b39a', 0, -.28, 0, .14);
box(archive, 9.9, .15, 9.2, '#d6c0a0', 0, -.06, 0);
box(archive, 9.9, 3.6, .24, '#e9e5d8', 0, 1.8, -4.46);
box(archive, .24, 1.05, 9.1, '#d8d5c7', 4.86, .525, 0);
for (const z of [-2.83, 2.83]) box(archive, .14, .7, 3.34, '#acaa94', -4.94, .35, z);
box(officeHall, 1.02, .17, 2.27, '#c4b7a1', 9.95, -.083, archiveZ);
doorway(archive, { x: -4.94, z: 0, width: 2.08, alongX: true, trim: '#6c755d', label: '档案室' });
sign(archive, '事件档案室', 4.2, '#41594d', 0, 3.07, -4.31);
for (const x of [-3.1, 0, 3.1]) {
  rounded(archive, 2.6, 2.1, .75, '#78583e', x, 1.05, -3.46, .06);
  for (const y of [.36, .92, 1.48]) {
    box(archive, 2.4, .48, .09, '#ad8d65', x, y, -3.03);
    box(archive, .42, .045, .12, '#594535', x, y - .08, -2.96);
    box(archive, .52, .12, .026, '#eee5cf', x, y + .06, -2.96);
  }
}
rounded(archive, 6.9, .036, 4.8, '#a8b6a4', 0, .03, 1.6, .25);
rounded(archive, 4.2, .15, 1.6, '#ad8d65', 0, .94, .7, .15);
for (const x of [-1.8, 1.8]) box(archive, .18, .82, 1.24, '#765e48', x, .46, .7);
for (const [index, color] of ['#e6d5a8', '#a5b39c', '#d8a38b'].entries()) {
  const folder = box(archive, .62, .05, .78, color, -.88 + index * .72, 1.04, .69);
  folder.rotation.y = (index - 1) * .13;
}
box(archive, .68, .035, .37, '#645f53', 1.24, 1.03, .79);
box(archive, .66, .41, .035, '#3f5952', 1.24, 1.24, .64);

const restroomX = -10.95;
const restroomZ = -2.55;
const restroom = new THREE.Group();
restroom.position.set(restroomX, 0, restroomZ);
scene.add(restroom);
const restroomDoor = { x: restroomX - .4, z: restroomZ + 2.28, width: 1.58 };
const restroomEntry = [restroomDoor.x, restroomDoor.z];
const restroomAisle = [restroomDoor.x, sharedAisle];
const restroomTurnZ = restroomZ + .1;
const restroomStall = [restroomX + 1.06, restroomZ - 1.03];
const restroomSink = [restroomX - 1.05, restroomZ - 1.03];
box(officeHall, 3.66, .15, 1.14, '#d4c3a9', -9.85, -.077, .55);
box(officeHall, 1.68, .15, 1.13, '#d4c3a9', restroomDoor.x, -.079, .21);
box(officeHall, 3.57, .015, .072, '#91a091', -9.83, .011, .55);
doorway(room, { x: -8.57, z: .58, width: 1.11, alongX: true, trim: '#6a7b68' });
rounded(restroom, 4.35, .38, 4.9, '#c3b39a', 0, -.28, 0, .14);
box(restroom, 4.2, .15, 4.72, '#e6dfd1', 0, -.06, 0);
for (let column = -3; column <= 3; column++) {
  for (let row = -4; row <= 4; row++) {
    box(restroom, .57, .012, .49, (column + row) % 2 === 0 ? '#e9e5da' : '#d7ded4',
      column * .59, .02, row * .51);
  }
}
box(restroom, 4.2, 2.65, .15, '#d6e3da', 0, 1.325, -2.28);
box(restroom, .14, .85, 4.65, '#b4c9bc', -2.04, .425, 0);
box(restroom, .14, .85, 4.65, '#b4c9bc', 2.04, .425, 0);
box(restroom, 1.68, .78, .15, '#afc2b4', 1.25, .39, 2.28);
box(restroom, .85, .78, .15, '#afc2b4', -1.67, .39, 2.28);
doorway(restroom, { x: -.4, z: 2.28, width: restroomDoor.width, trim: '#56756a', label: '卫生间' });
sign(restroom, '卫生间', 1.75, '#40635c', 0, 2.27, -2.19);

// Toilet and low partition keep the floor plan legible from above.
rounded(restroom, .62, .45, .22, '#f7f5eb', 1.06, .64, -1.92, .06);
ball(restroom, .37, '#f7f5eb', 1.06, .36, -1.57, [1, .72, 1.18]);
rounded(restroom, .39, .29, .48, '#e8e5dc', 1.06, .17, -1.58, .08);
ball(restroom, .30, '#b7c8c2', 1.06, .58, -1.48, [.83, .09, 1.05]);
const toiletSeat = mesh(restroom, new THREE.TorusGeometry(.28, .045, 10, 28), '#fffdf4', 1.06, .59, -1.48);
toiletSeat.rotation.x = -Math.PI / 2;
toiletSeat.scale.y = 1.23;
box(restroom, .12, 1.34, 1.92, '#a7bfb1', .35, .67, -1.31);
rounded(restroom, .13, .11, .24, '#f3eee3', 1.9, .82, -1.3, .04);

rounded(restroom, 1.15, .83, .59, '#748e82', -1.05, .44, -1.71, .08);
rounded(restroom, 1.25, .11, .66, '#f7f5eb', -1.05, .91, -1.71, .1);
ball(restroom, .27, '#c6d5d1', -1.05, .971, -1.64, [1.36, .075, .71]);
cylinder(restroom, .034, .04, .18, '#718584', -1.05, 1.06, -1.94);
box(restroom, .07, .05, .15, '#718584', -1.05, 1.15, -1.88);
const sinkStream = cylinder(restroom, .014, .021, .17, '#8ec5db', -1.05, 1.04, -1.81);
sinkStream.visible = false;
rounded(restroom, .83, .68, .075, '#7f9693', -1.05, 1.55, -2.18, .06);
rounded(restroom, .73, .58, .045, '#c4d9db', -1.05, 1.55, -2.13, .04);
rounded(restroom, .49, .38, .63, '#8ca89b', 1.44, .23, 1.62, .1);

const company = document.querySelector('#officeView h2').textContent.trim();
const lobby = new THREE.Group();
lobby.position.set(-13.22, 0, 3.65);
scene.add(lobby);
box(lobby, 8.9, .22, 5.62, '#c4b7a7', 0, -.1, 0);
box(lobby, 8.76, .024, 5.48, '#e7dcca', 0, .024, 0);
box(lobby, 8.84, .38, .14, '#a6aa92', 0, .19, 2.73);
for (let x = -3.8; x < 4.2; x += .82) box(lobby, .012, .006, 5.36, '#c9c0af', x, .039, 0);
for (let z = -2.51; z < 2.7; z += .82) box(lobby, 8.65, .007, .012, '#c9c0af', 0, .039, z);
box(lobby, .18, .83, 5.54, '#9b9d80', -4.37, .415, 0);
box(lobby, 6.5, 2.85, .19, '#e9dcc6', .92, 1.425, -2.68);
box(lobby, 2.48, 2.94, .19, '#b9c0ad', -3.17, 1.47, -2.68);
const liftX = -15.63;
const liftFront = lobby.position.z - 1.63;
const liftHall = [liftX, liftFront + .6];
const liftCar = [liftX, liftFront - .49];
const lobbyEntryZ = lobby.position.z - .86;
const lobbyCorner = [[liftX, lobby.position.z + 1.24],[-12.54,lobby.position.z + 1.24],[-12.54,lobbyEntryZ],[-11.17,lobbyEntryZ]];
const bays = {
  1: { car:liftCar, wait:liftHall, door:liftFront, doors:[] },
  2: { car:[.8,7.7], wait:[.8,6.35], door:7.05, doors:[] },
  3: { car:[.8,4.65], wait:[.8,6.61], door:5.31, doors:[] },
};
for (const [level,bay] of Object.entries(bays)) floors[level].position.set(-bay.car[0],(Number(level)-1)*5.4,-bay.car[1]);
box(lobby, 1.88, .06, 1.09, '#989c8c', liftX - lobby.position.x, .07, -2.07);
for (const side of [-1, 1]) {
  box(lobby, .15, 2.43, .19, '#56594e', liftX - lobby.position.x + side * .95, 1.23, liftFront - lobby.position.z);
}
box(lobby, 2.02, .21, .24, '#56594e', liftX - lobby.position.x, 2.46, liftFront - lobby.position.z);
box(lobby, .14, 1.96, .89, '#b0b8aa', liftX - lobby.position.x - .88, 1, -2.12);
box(lobby, .14, 1.96, .89, '#b0b8aa', liftX - lobby.position.x + .88, 1, -2.12);
bays[1].doors = [-1, 1].map(side => {
  const panel = new THREE.Group();
  panel.position.set(liftX - lobby.position.x + side * .44, 0, liftFront - lobby.position.z + .047);
  lobby.add(panel);
  box(panel, .875, 2.31, .12, side < 0 ? '#84968c' : '#91a39a', 0, 1.18, 0);
  box(panel, .67, .038, .02, '#cad2b2', 0, 1.36, .067);
  return { panel, center:liftX - lobby.position.x, side };
});
const liftIndicator = new THREE.MeshStandardMaterial({ color: '#f2c76d', emissive: '#ffbb52', emissiveIntensity: .4 });
box(lobby, .33, .21, .029, liftIndicator, liftX - lobby.position.x, 2.66, liftFront - lobby.position.z + .12);
sign(lobby, '1F', .3, '#464b3d', liftX - lobby.position.x, 2.66, liftFront - lobby.position.z + .137);
box(lobby, .18, .3, .035, '#4c574d', -1.29, 1.24, -1.62);
ball(lobby, .042, liftIndicator, -1.29, 1.29, -1.59);
box(lobby, 4.35, 1.42, .12, '#d0af82', 1.22, 1.75, -2.54);
box(lobby, 4.19, 1.22, .13, '#3a5044', 1.22, 1.76, -2.46);
sign(lobby, company, 3.99, '#3a5044', 1.22, 1.84, -2.385);
box(lobby, 2.76, .025, .81, '#68816e', 2.92, .048, -.83);
sign(lobby, '电梯  ←', 2.23, '#68816e', 2.92, .063, -.83, true);
rounded(lobby, 2.28, .23, .62, '#b48757', -2.59, .53, 2.18, .09);
for (const x of [-3.4, -1.78]) box(lobby, .15, .46, .46, '#596453', x, .24, 2.18);
rounded(lobby, 2.2, .22, .58, '#c8b58c', -2.59, .76, 2.18, .08);
plant(3.84, -2.05, .81, lobby);
plant(-3.74, .6, .64, lobby);
plant(3.68, 1.98, .73, lobby);
floors[1].add(lobby);
floors[2].add(room, meeting, archive, restroom, roomLight, ...deskLights);
function buildLanding(level, parent, label, trim) {
  const bay = bays[level], [x,z] = bay.car;
  const center = (z+bay.wait[1])/2;
  const depth = Math.abs(z-bay.wait[1])+1.65;
  box(parent,3.28,.22,depth,'#b5a98d',x,-.103,center);
  box(parent,3.13,.023,depth-.1,'#cfc3a7',x,.022,center);
  box(parent,1.81,.046,1.28,'#aeb9a9',x,.034,z);
  doorway(parent,{x,z:bay.door,width:1.76,trim,label});
  for (const side of [-1,1]) {
    box(parent,.16,1.4,1.25,trim,x+side*.91,.7,z);
    const panel = new THREE.Group();
    panel.position.set(x+side*.435,0,bay.door);
    parent.add(panel);
    box(panel,.865,1.86,.08,'#91a39a',0,.93,0);
    box(panel,.51,.025,.093,'#d8deca',0,1.14,0);
    bay.doors.push({panel,center:x,side});
  }
  box(parent,1.84,.022,.42,'#9eaa93',x,.048,bay.wait[1]);
}
buildLanding(2,officeHall,'2F · 办公层','#5b6f5b');
buildLanding(3,corridor,'3F · 生活层','#48756b');
const elevatorCar = new THREE.Group();
scene.add(elevatorCar);
box(elevatorCar,1.72,.16,1.31,'#889e93',0,-.08,0);
for (const x of [-.82,.82]) box(elevatorCar,.13,.86,1.25,'#6d847a',x,.43,0);
const reception = new THREE.Group();
reception.position.set(-10.41,0,lobby.position.z+1.89);
floors[1].add(reception);
rounded(reception,1.55,.91,.72,'#56776b',0,.46,-.53,.09);
rounded(reception,1.64,.09,.79,'#cfb591',0,.94,-.53,.06);
box(reception,.31,.15,.25,'#ebdfbc',-.37,1.04,-.57);
box(reception,.47,.06,.31,'#647a70',.35,1,-.57);
sign(reception,'任务收件处',1.39,'#42635a',0,.6,-.91).rotation.y=Math.PI;
rounded(reception,.43,.69,.35,'#b18164',0,.78,.13,.11);
const receptionistHead = new THREE.Group();
receptionistHead.position.set(0,1.35,.12);
receptionistHead.rotation.y = Math.PI;
reception.add(receptionistHead);
ball(receptionistHead,.24,'#e5b996',0,0,0);
ball(receptionistHead,.24,'#52483c',0,.096,-.035,[1.04,.78,.96]);
for (const x of [-.08,.08]) ball(receptionistHead,.018,'#423a31',x,-.016,.22);
const conversationSpots = [[-6.27, 2.48], [-5.19, 2.48]];
const sofaSpot = [-5.94, -.18];
cylinder(room, .32, .39, .57, '#aa8b65', -7.11, .3, 2.34);
cylinder(room, .48, .48, .08, '#d3bc93', -7.11, .61, 2.34);
cylinder(room, .067, .058, .12, '#c29c71', -7.17, .72, 2.34);

for (const area of Object.values(campusRooms)) {
  const g = new THREE.Group();
  area.group = g;
  g.position.set(area.x, 0, roomCenter);
  floors[3].add(g);
  box(g, 10.8, .25, 9.1, area.floor, 0, -.115, 0);
  if (area.through) {
    for (const side of [-1, 1]) box(g, 4.28, .64, .18, area.trim, side * 3.27, .32, roomHalfDepth);
  } else box(g, 10.8, .43, .16, area.trim, 0, .215, roomHalfDepth);
  for (const side of [-1, 1]) {
    box(g, .17, .78, 9.1, area.trim, side * 5.31, .39, 0);
    box(g, 4.12, 1.38, .18, area.trim, side * 3.28, .69, -roomHalfDepth);
    box(g, .15, 2.25, .22, area.trim, side * 1.21, 1.125, -roomHalfDepth);
  }
  doorway(g, { x: 0, z: -roomHalfDepth, width: 2.22, trim: area.trim, label: area.label });
  sign(g, area.label, 3.15, area.trim, 0, .027, 2.55, true);
}

const dining = campusRooms.canteen.group;
box(dining, 7.25, .78, 1.04, '#774b34', 0, .39, .65);
box(dining, 7.5, .12, 1.2, '#f1d5a7', 0, .86, .65);
const mealSteam = [];
const steamMaterial = new THREE.MeshBasicMaterial({ color: '#fff4df', transparent: true, opacity: .24, depthWrite: false });
const diningX = [-3.15, -1.05, 1.05, 3.15];
for (const x of diningX) {
  for (const z of [-.42, 1.72]) {
    cylinder(dining, .29, .29, .12, '#a45b42', x, .48, z);
    cylinder(dining, .06, .16, .46, '#59483f', x, .23, z);
    const plateZ = z < 0 ? .34 : .96;
    cylinder(dining, .19, .15, .045, '#f7f0df', x, .944, plateZ);
    ball(dining, .087, '#e7d0a1', x - .045, .975, plateZ, [1, .46, 1]);
    ball(dining, .069, '#b67937', x + .064, .981, plateZ - .02, [1, .35, .65]);
    for (const dx of [-.018, .038]) ball(dining, .036, '#6d904f', x + dx, .977, plateZ + .08, [1, .6, .58]);
    cylinder(dining, .067, .056, .13, '#cddde2', x - .29, 1.0, plateZ);
    for (let i = 0; i < 3; i++) {
      const puff = ball(dining, .045, steamMaterial, x, 1.02, plateZ);
      puff.castShadow = false;
      mealSteam.push({ puff, x, phase: i / 3 + x });
    }
  }
}
box(dining, 2.43, .95, .72, '#a45b42', 3.0, .475, 3.25);
box(dining, 2.51, .1, .78, '#eed9bb', 3.0, 1, 3.25);
for (const x of [2.32, 3, 3.68]) cylinder(dining, .15, .11, .16, '#eed0a1', x, 1.13, 3.25);

const cookRoot = new THREE.Group();
floors[3].add(cookRoot);
cookRoot.position.set(campusRooms.canteen.x + 3.05, 0, roomCenter + 4);
cookRoot.rotation.y = Math.PI;
const cook = new THREE.Group();
cookRoot.add(cook);
rounded(cook, .63, .67, .36, '#a55e49', 0, .83, 0, .12);
rounded(cook, .43, .54, .08, '#f4e3bd', 0, .77, .205, .07);
ball(cook, .24, '#dcb28c', 0, 1.42, 0);
for (const x of [-.082, .082]) ball(cook, .018, '#513e34', x, 1.43, .218);
rounded(cook, .081, .015, .016, '#965d4d', 0, 1.36, .229, .004);
const cookArm = rounded(cook, .16, .43, .16, '#ae6551', -.33, .83, .025, .065);
cylinder(cook, .25, .23, .17, '#f3e7d1', 0, 1.62, 0);
const servingArm = new THREE.Group();
cook.add(servingArm);
servingArm.position.set(.29, 1.03, .04);
rounded(servingArm, .16, .43, .16, '#ae6551', 0, -.18, 0, .065);
const cookLegs = [-.15, .15].map(x => {
  const leg = new THREE.Group();
  leg.position.set(x, .48, 0);
  cook.add(leg);
  rounded(leg, .16, .43, .18, '#675b52', 0, -.2, 0, .05);
  rounded(leg, .17, .10, .26, '#433b35', 0, -.42, .035, .03);
  return leg;
});
const mealBowl = cylinder(servingArm, .18, .12, .10, '#f0dcab', 0, -.39, .08);
sign(cook, '打饭阿姨', 1.3, '#a45b42', 0, 1.93, 0);
const serviceSpot = [3.05, 2.52];
const mealServiceSeconds = 2.15;
const cookWaypoints = {
  counter: mealRoomPath([[3.05, 4]])[0], side: mealRoomPath([[4.78, 4]])[0],
  turn: mealRoomPath([[4.78, -2.65]])[0], dining: mealRoomPath([[0, -2.65]])[0],
  scan: mealRoomPath([[-4.76, -2.65]])[0], tables: mealRoomPath([[-4.76, .25]])[0],
  door: [campusRooms.canteen.x, roomFront], hall: [campusRooms.canteen.x, corridorZ],
  plant: [-5.65, corridorZ], notice: [4.35, corridorZ],
  dormHall: [campusRooms.dorm.x, corridorZ], dormDoor: [campusRooms.dorm.x, roomFront],
  dormCross: [campusRooms.dorm.x, roomCenter - 1.46], bedside: [campusRooms.dorm.x + 4.88, roomCenter - 1.46],
  rear: [campusRooms.dorm.x + 4.88, roomCenter + 3.41], cot: [campusRooms.dorm.x + 2.7, roomCenter + 3.41],
};
const cookConnections = [
  ['counter','side'], ['side','turn'], ['turn','dining'], ['dining','scan'], ['scan','tables'],
  ['dining','door'], ['door','hall'], ['hall','plant'], ['plant','notice'], ['notice','dormHall'],
  ['dormHall','dormDoor'], ['dormDoor','dormCross'], ['dormCross','bedside'], ['bedside','rear'], ['rear','cot'],
];
const cookNeighbors = new Map(Object.keys(cookWaypoints).map(key => [key, []]));
for (const [from, to] of cookConnections) {
  cookNeighbors.get(from).push(to);
  cookNeighbors.get(to).push(from);
}
function cookPath(from, to) {
  const queue = [[from]];
  const seen = new Set([from]);
  for (const path of queue) {
    if (path.at(-1) === to) return path.slice(1);
    for (const next of cookNeighbors.get(path.at(-1))) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push([...path, next]);
    }
  }
  return [];
}
const cookErrands = ['tables', 'plant', 'notice', 'dining'];
let cookNode = 'counter', cookNext = null, cookGoal = 'counter', cookWaitUntil = 3, cookErrand = 0;
let cookNavigation = [], cookStall = 0;
function updateCook(dt, servingHours, hour) {
  const sleepTime = hour >= 22 || hour < 6;
  if (servingHours) cookGoal = 'counter';
  else if (sleepTime) cookGoal = 'cot';
  else if (cookGoal === 'cot' || (!cookNext && cookGoal === cookNode && elapsed >= cookWaitUntil)) {
    cookGoal = cookErrands[cookErrand++ % cookErrands.length];
  }
  if (!cookNext && cookNode !== cookGoal) {
    cookNext = cookPath(cookNode, cookGoal)[0];
    const next = cookWaypoints[cookNext];
    // Lie down from the aisle; the bedding is an obstacle for walking.
    cookNavigation = approachPath(cookRoot.position,[cookNext === 'cot' ? [next[0],next[1]-.99] : next],3);
  }
  const target = cookNavigation[0];
  if (target) {
    const others = Object.values(actors).filter(actor=>actor.floor===3 && !actor.inLift && (actor.mode !== 'dorm' || actor.path.length)).map(actor=>actor.root);
    const result = walkStep(cookRoot,target.x,target.z,dt*(servingHours ? 2.65 : 2.12),others,dt,.73,3);
    cookStall = result === 'wait' ? cookStall + dt : 0;
    if (result === 'arrived') cookNavigation.shift();
    else if (cookStall > .9 && !clearSegment(cookRoot.position.x,cookRoot.position.z,target.x,target.z,3)) {
      const path = approachPath(cookRoot.position,cookNavigation.map(point=>[point.x,point.z]),3);
      if (path.length) cookNavigation = path;
      cookStall = 0;
    }
  }
  if (cookNext && !cookNavigation.length) {
    cookNode = cookNext;
    cookNext = null;
    if (cookNode === cookGoal) cookWaitUntil = elapsed + randomBetween([5,10]);
  }
  const asleep = !cookNext && cookNode === 'cot' && cookGoal === 'cot';
  cook.rotation.x = lerp(cook.rotation.x, asleep ? Math.PI / 2 : 0, Math.min(1, dt * 6));
  cook.position.y = lerp(cook.position.y, asleep ? .62 : 0, Math.min(1, dt * 6));
  cook.position.x = lerp(cook.position.x, asleep ? -.99 : 0, Math.min(1, dt * 6));
  if (!cookNext && cookNode === 'counter') turnToward(cookRoot, Math.PI, dt);
  if (asleep) turnToward(cookRoot, Math.PI / 2, dt);
  cookSleep.visible = asleep;
  if (asleep) {
    const drift = (elapsed % 3.2) / 3.2;
    cookSleep.position.set(.12 + drift * .34, 1.21 + drift * .77, .66);
    cookSleep.material.opacity = Math.sin(drift * Math.PI);
  }
  cookLegs.forEach((leg, i) => { leg.rotation.x = cookNext ? .33 * Math.sin(elapsed * 10 + Math.PI * i) : 0; });
  const serving = Object.values(actors).find(actor => actor.mode === 'mealQueue' && actor.servedAt && !actor.path.length);
  const phase = serving && servingHours ? clamp(1 - (serving.servedAt - elapsed) / mealServiceSeconds, 0, 1) : 0;
  servingArm.rotation.x = asleep ? -.04 : -.13 - 1.23 * Math.sin(Math.PI * phase);
  cookArm.rotation.x = cookNext ? .18 * Math.sin(elapsed * 10) : asleep ? -.08 : Math.sin(elapsed * 1.8) * .09;
  mealBowl.visible = phase > .18 && phase < .93;
  const state = asleep ? 'dorm' : cookNext ? (sleepTime ? 'going-to-dorm' : 'walking') : servingHours && cookNode === 'counter' ? 'serving' : 'break';
  if (stage.dataset.cook !== state) stage.dataset.cook = state;
}

const gym = campusRooms.gym.group;
for (let z = -3.85; z < 4.35; z += .54) box(gym, 1.47, .009, .016, '#a7c1ad', 0, .027, z);
for (const side of [-1, 1]) {
  box(gym, .043, .01, 8.04, '#e2d3aa', side * .7, .026, .29);
  box(gym, 2.84, .032, 2.92, '#6f8277', side * 3.6, .024, .67);
}

const exerciseSpots = [[-3.8, .7], [-1.28, .7], [1.28, .7], [3.8, .7],
  [-3.8, -2.5], [0, -2.5], [3.8, -2.5]];
for (const [x, z] of exerciseSpots.slice(4)) {
  box(gym, 1.55, .04, 1.35, '#cfbf97', x, .03, z);
}

for (const x of [-3.8, 3.8]) {
  box(gym, 1.28, .14, 2.45, '#384641', x, .1, .83);
  box(gym, .87, .05, 1.74, '#232d2d', x, .19, .8);
  for (const side of [-.49, .49]) box(gym, .08, .97, .08, '#b9c7bd', x + side, .57, 1.74);
  box(gym, 1.06, .085, .23, '#424c47', x, 1.08, 1.74);
}
for (const x of [-1.28, 1.28]) box(gym, 1.7, .034, 2, '#bfcf9e', x, .03, .7);
box(gym, 2.12, .073, .7, '#687269', 3.73, .46, 3.62);
for (const x of [2.83, 4.64]) {
  box(gym, .12, .46, .63, '#434e49', x, .237, 3.62);
}
for (const x of [3.05, 3.7, 4.35]) {
  const bar = cylinder(gym, .035, .035, .53, '#c9c8bf', x, .66, 3.62);
  bar.rotation.z = Math.PI / 2;
  for (const side of [-.25, .25]) {
    const weight = cylinder(gym, .17, .17, .1, '#343e3c', x + side, .66, 3.62);
    weight.rotation.z = Math.PI / 2;
  }
}

box(gym, 2.25, .68, .46, '#495f55', -3.45, .34, 3.64);
rounded(gym, 2.4, .15, .59, '#bda17b', -3.45, .73, 3.64, .05);
for (const [x, color] of [[-4.19, '#d6c482'], [-3.61, '#d39878'], [-3.11, '#9cc8bb']]) {
  const towel = cylinder(gym, .12, .12, .44, color, x, .91, 3.66);
  towel.rotation.z = Math.PI / 2;
}
cylinder(gym, .1, .085, .32, '#92c5c8', -2.53, .95, 3.63);
box(gym, 1.49, .025, .49, '#548477', 0, .051, 3.55);
sign(gym, '淋浴  ↑', 1.46, '#548477', 0, .069, 3.55, true);
for (const x of [-2.45, 2.45]) {
  box(gym, 1.35, .66, .12, '#718879', x, 1.26, 4.38);
  box(gym, 1.28, .56, .032, '#a6beb4', x, 1.28, 4.301);
}
plant(-4.51, -3.74, .62, gym);
plant(4.41, -3.71, .65, gym);
doorway(gym, { x: 0, z: roomHalfDepth, width: 2.14, trim: '#486b61', label: '淋浴与泳池' });
const spa = new THREE.Group();
spa.position.set(0, 0, 22.2);
floors[3].add(spa);
box(spa, 10.8, .24, 7.8, '#789e95', 0, -.1, 0);
box(spa, 10.68, .024, 7.68, '#c5d0bf', 0, .031, 0);
box(spa, 2.27, .24, 1.04, '#8caca0', 0, -.101, -4.15);
for (let i = -5; i <= 5; i++) box(spa, .014, .006, 7.54, '#aabeb2', i * 1.02, .048, 0);
for (let i = -3; i <= 3; i++) box(spa, 10.55, .007, .014, '#aabeb2', 0, .049, i * 1.03);
for (const side of [-1, 1]) box(spa, .16, .74, 7.7, '#648c80', side * 5.29, .37, 0);
box(spa, 10.8, .88, .19, '#648c80', 0, .44, 3.79);
const pool = new THREE.Group();
pool.position.set(-2.72, 0, .75);
spa.add(pool);
box(pool, 4.24, .26, 5.37, '#4c837c', 0, .18, 0);
box(pool, 3.88, .04, 4.94, '#529f9c', 0, .323, 0);
const waterSurface = new THREE.MeshStandardMaterial({color:'#61b5b1', roughness:.24, metalness:.12, transparent:true, opacity:.78});
box(pool, 3.8, .02, 4.85, waterSurface, 0, .355, 0);
for (const z of [-2.61, 2.61]) box(pool, 4.25, .115, .22, '#f0e6cf', 0, .367, z);
box(pool, .24, .12, 5.17, '#f0e6cf', -2.03, .368, 0);
// The east edge opens at the steps.
box(pool, .24, .12, .52, '#f0e6cf', 2.03, .368, -2.34);
box(pool, .24, .12, 3.45, '#f0e6cf', 2.03, .368, .88);
for (const [i, x] of [-1.3, -.67, 0, .67, 1.3].entries()) {
  box(pool, .017, .008, 4.45, i % 2 === 0 ? '#85c9be' : '#8ed3c6', x, .373, 0);
}
for (const [step, y] of [[0, .37], [1, .31], [2, .27]]) box(pool, .54, .05, .94 - step * .22, '#b2d5c3', 1.61 - step * .23, y, -1.52);
for (const x of [1.57, 2.22]) cylinder(pool, .026, .026, .54, '#e9ede0', x, .45, -2.06);
box(pool, .7, .053, .067, '#dddccf', 1.9, .72, -2.06);
const ripples = Array.from({length: 5}, (_, index) => {
  const ring = mesh(pool, new THREE.TorusGeometry(.48 + index * .19, .012, 6, 42),
    new THREE.MeshBasicMaterial({color: '#dafff1', transparent: true, depthWrite: false}), 0, .379, 0);
  ring.rotation.x = -Math.PI / 2;
  ring.castShadow = ring.receiveShadow = false;
  return ring;
});
const showerSpot = [2.12, spa.position.z + 1.67];
const showerParticles = [];
for (const x of [2.12, 4.11]) {
  box(spa, 1.72, .047, 1.99, '#9fbeb3', x, .063, 1.8);
  box(spa, 1.73, 1.65, .14, '#769a8e', x, .84, 2.82);
  const glass = new THREE.MeshStandardMaterial({color:'#bcdfd5', transparent:true, opacity:.51, roughness:.58, depthWrite:false});
  box(spa, .071, 1.85, 1.97, glass, x + .88, .96, 1.8);
  box(spa, .106, .06, 1.98, '#d0ded1', x + .88, 1.87, 1.8);
  cylinder(spa, .029, .029, 1.41, '#e9e6d7', x, 1.09, 2.62);
  box(spa, .055, .06, .55, '#e9e6d7', x, 1.77, 2.39);
  cylinder(spa, .15, .17, .065, '#e9e6d7', x, 1.71, 2.16);
  cylinder(spa, .12, .12, .009, '#738b85', x, .095, 1.64);
  for (let i = 0; x === 2.12 && i < 13; i++) {
    const drop = cylinder(spa, .012, .012, .115, '#e9faff', x + Math.sin(i * 2.4) * .16, .6, 2.14 + Math.cos(i * 2.4) * .22);
    drop.castShadow = false;
    drop.visible = false;
    showerParticles.push(drop);
  }
}
box(spa, 2.62, .08, .53, '#a88465', 3.54, .48, -2.85);
for (const x of [2.61, 4.47]) box(spa, .115, .44, .43, '#826d5b', x, .232, -2.85);
for (const [i, color] of ['#e1ac88','#f2dcae','#8cb7a6'].entries())
  rounded(spa, .45, .12, .28, color, 2.86 + i * .43, .57, -2.86, .04);
sign(spa, '小泳池', 1.62, '#497d73', -3.26, .051, -2.65, true);
sign(spa, '淋浴间', 1.5, '#5a8475', 2.63, .063, -.21, true);
plant(4.8, -3.24, .65, spa);
plant(-4.49, -3.19, .64, spa);

const dorm = campusRooms.dorm.group;
weightedRug(dorm, 0, -2.26, 4.22, 1.48);
function weightedRug(parent, x, z, width, depth) {
  rounded(parent, width, .062, depth, '#b07962', x, .039, z, .028);
  for (const i of [-.6, -.48, .48, .6]) box(parent, width * .91, .009, .034, '#e3b88f', x, .077, z + i * depth / 1.5);
}
const bunkX = [-3.85, -1.28, 1.28, 3.85];
for (const [index, x] of bunkX.entries()) {
  const quilts = ['#b67b76', '#7c9984', '#c5a178', '#8f9caa'];
  for (const level of [0, 1.45]) {
    box(dorm, 1.42, .16, 2.46, '#805f4b', x, level + .31, .8);
    box(dorm, 1.35, .15, 2.38, '#f4eee3', x, level + .46, .8);
    box(dorm, 1.34, .10, 1.53, quilts[(index + (level ? 1 : 0)) % quilts.length], x, level + .57, .44);
    for (const z of [-.12,.08,.28]) box(dorm, 1.28, .009, .033, '#e3cbb0', x, level + .625, z);
    rounded(dorm, .96, .12, .48, '#f8f2e4', x, level + .57, 1.65, .05);
  }
  for (const dx of [-.68, .68]) {
    for (const z of [-.4, 2]) box(dorm, .10, 2.18, .10, '#805f4b', x + dx, 1.09, z);
  }
  box(dorm, .09, .10, 2.33, '#805f4b', x - .68, 2.01, .8);
  for (const y of [.33, .64, .95, 1.26, 1.57]) box(dorm, .41, .07, .09, '#9c785e', x + .42, y, -.51);
}

box(dorm, 3.1, .34, .69, '#a5714e', -2.85, .24, 3.63);
rounded(dorm, 3.11, .17, .72, '#b68367', -2.85, .49, 3.63, .055);
rounded(dorm, 2.98, .62, .13, '#a8765b', -2.85, .73, 3.29, .05);
for (const [x, color] of [[-3.61,'#d4ab83'],[-3.04,'#849687'],[-2.44,'#d5c2a0']]) 
  rounded(dorm,.48,.33,.19,color,x,.74,3.51,.065).rotation.z = .11 * Math.sin(x);
box(dorm, 3.78, 1.32, .16, '#ad8066', -1.95, .67, 4.31);
box(dorm, 2.6, .8, .055, '#a2b6af', -1.98, .84, 4.202);
for (const x of [-3.22,-1.98,-.74]) box(dorm, .078, .84, .052, '#eee0c6', x, .84, 4.15);
box(dorm, 2.6, .067, .052, '#eee0c6', -1.98, .89, 4.154);
cylinder(dorm, .36, .41, .57, '#ad8c64', -.56, .31, 3.56);
box(dorm,.4,.066,.26,'#7a907e',-.56,.64,3.56).rotation.y=-.21;
box(dorm, 2.62, .18, 1.24, '#836149', 3.5, .29, 3.43);
rounded(dorm, 2.56, .17, 1.19, '#f0dfc5', 3.5, .43, 3.43, .06);
rounded(dorm, 1.68, .1, 1.13, '#ac7d74', 3.76, .56, 3.43, .06);
rounded(dorm, .52, .14, .84, '#f8ecd7', 2.425, .58, 3.43, .06);
for (const x of [2.25, 4.75]) box(dorm, .12, .61, 1.19, '#957157', x, .31, 3.43);
plant(-4.55, -3.61, .66, dorm);
plant(4.51, -3.61, .72, dorm);

const campusLights = [];
function campusFixture(parent, x, y, z, color, kind, power) {
  const glow = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: .12 });
  if (kind === 'pendant') {
    cylinder(parent, .024, .024, .42, '#5b4a3d', x, y + .31, z);
    const shade = new THREE.MeshStandardMaterial({ color: '#a56e45', metalness: .35, roughness: .42 });
    cylinder(parent, .19, .45, .21, shade, x, y, z);
    cylinder(parent, .37, .37, .028, glow, x, y - .11, z);
  } else if (kind === 'ring') {
    const ring = mesh(parent, new THREE.TorusGeometry(.76, .052, 10, 36), glow, x, y, z);
    ring.rotation.x = Math.PI / 2;
  } else if (kind === 'strip') {
    rounded(parent, 2.1, .079, .18, '#354345', x, y + .05, z, .035);
    rounded(parent, 2.03, .056, .105, glow, x, y, z, .025);
  } else {
    cylinder(parent, .072, .091, y, '#43524b', x, y / 2, z);
    ball(parent, .18, glow, x, y, z, [.87, .75, .87]);
  }
  const light = new THREE.PointLight(color, 0, 9, 2);
  light.position.set(x, y - .25, z);
  parent.add(light);
  campusLights.push({ light, glow, power });
}
campusFixture(meeting, 0, 3.7, 0, '#ffe6b7', 'ring', 45);
campusFixture(archive, 0, 2.72, .75, '#ffd694', 'pendant', 29);
campusFixture(restroom, -.9, 2.05, -.5, '#d8f2ff', 'strip', 14);
campusFixture(dining, -2, 2.69, .65, '#ffcb83', 'pendant', 27);
campusFixture(dining, 2, 2.69, .65, '#ffd99b', 'pendant', 27);
campusFixture(gym, 0, 2.85, .6, '#b8ecff', 'strip', 41);
campusFixture(dorm, -4.56, 1.31, 3.78, '#ffc58a', 'bollard', 11);
campusFixture(dorm, 1.68, 1.3, 3.66, '#ffc987', 'bollard', 12);
campusFixture(lobby, 1.22, 2.67, -2.34, '#ffe1ae', 'strip', 25);
campusFixture(spa, 2.58, 2.65, .53, '#d1fff6', 'strip', 26);
for (const x of [-13.5, -5.2, 5.2, 14.3]) campusFixture(corridor, x, .72, 8.8, '#a6e1d1', 'bollard', 5);
for (const area of [lobby, gym, spa, pool, dorm]) batchRoomProps(area);

const sleepCanvas = document.createElement('canvas');
sleepCanvas.width = 256;
sleepCanvas.height = 96;
const sleepInk = sleepCanvas.getContext('2d');
sleepInk.font = 'italic bold 51px system-ui';
sleepInk.textAlign = 'center';
sleepInk.textBaseline = 'middle';
sleepInk.strokeStyle = '#334366';
sleepInk.lineWidth = 8;
sleepInk.strokeText('Zzzzz', 128, 48);
sleepInk.fillStyle = '#edf3ff';
sleepInk.fillText('Zzzzz', 128, 48);
const sleepTexture = new THREE.CanvasTexture(sleepCanvas);
sleepTexture.colorSpace = THREE.SRGBColorSpace;
const cookSleep = new THREE.Sprite(new THREE.SpriteMaterial({
  map: sleepTexture, transparent: true, depthWrite: false, toneMapped: false,
}));
cookSleep.scale.set(.98, .36, 1);
cookRoot.add(cookSleep);

const actors = {};
function makeActor(key, role, index) {
  const root = new THREE.Group(); root.position.set(role.x, 0, role.z); root.rotation.y = key === "brain" ? 0 : Math.PI; floors[2].add(root);
  const body = new THREE.Group(); root.add(body);
  const skinTones = ['#e4b58f', '#ecc6a0', '#d6a780', '#e5bd9e', '#cf9c76', '#edc6a3'];
  const hairColors = ['#564335', '#533a32', '#343c3a', '#625247', '#232935', '#47342d', '#394345'];
  const skin = skinTones[index % skinTones.length];
  const hair = hairColors[index % hairColors.length];
  // Three-head proportions with shoulders, hips, knees and elbow pivots.
  rounded(body, .48, .48, .33, role.color, 0, 1.05, 0, .12);
  box(body, .15, .04, .04, '#f6eddb', 0, 1.29, .18);
  cylinder(body, .09, .10, .13, skin, 0, 1.35, 0);
  const head = new THREE.Group(); head.position.y = 1.61; body.add(head);
  ball(head, .31, skin, 0, 0, 0, [.94, 1.04, .87]);
  ball(head, .315, hair, 0, .137, -.036, [.99, .71, .92]);
  if (index % 3 === 1) {
    for (const x of [-.13, -.05, .04]) ball(head, .1, hair, x, .175 + x * .18, .212, [1.17, .55, .7]);
  } else if (index % 3 === 2) {
    ball(head, .175, hair, .06, .225, .109, [1.12, .60, .83]).rotation.z = -.38;
  }
  ball(head, .1, hair, -.23, .04, -.04, [.6, 1.45, .8]);
  for (const x of [-.105, .105]) {
    ball(head, .024, '#302f2b', x, -.005, .247, [.8, 1.05, .65]);
    ball(head, .065, skin, Math.sign(x) * .29, -.015, 0, [.45, 1, .75]);
  }
  ball(head, .035, skin, 0, -.06, .27, [.65, .7, 1]);
  const mouth = rounded(head, .075, .014, .012, '#976957', 0, -.135, .253, .004);
  if (key === 'writer') ball(head, .15, hair, .08, .32, -.11);
  if (key === 'research') {
    for (const x of [-.32, .32]) ball(head, .095, '#c5d4d2', x, .01, 0, [.4, 1, 1]);
    const arc = new THREE.Mesh(new THREE.TorusGeometry(.32, .025, 8, 24, Math.PI), material('#435961'));
    arc.position.y = .04; head.add(arc);
  }
  if (key === 'reviewer') {
    for (const x of [-.11, .11]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(.075, .012, 6, 20), material('#514953'));
      rim.position.set(x, 0, .265); head.add(rim);
    }
    box(head, .07, .015, .012, '#514953', 0, .012, .27);
  }
  const arms = [], legs = [];
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Group(); shoulder.position.set(side * .30, 1.23, 0); body.add(shoulder);
    cylinder(shoulder, .085, .072, .25, role.color, 0, -.10, 0);
    const elbow = new THREE.Group(); elbow.position.y = -.24; shoulder.add(elbow);
    cylinder(elbow, .068, .058, .23, skin, 0, -.08, 0);
    ball(elbow, .072, skin, 0, -.22, 0, [.85, 1, .8]);
    arms.push({ shoulder, elbow });
    const hip = new THREE.Group(); hip.position.set(side * .13, .83, 0); body.add(hip);
    cylinder(hip, .10, .085, .33, '#46514c', 0, -.13, 0);
    const knee = new THREE.Group(); knee.position.y = -.30; hip.add(knee);
    cylinder(knee, .082, .065, .32, '#46514c', 0, -.15, 0);
    rounded(knee, .17, .12, .29, '#eee8d8', 0, -.32, .065, .05);
    legs.push({ hip, knee });
  }
  const spoon = new THREE.Group();
  arms[1].elbow.add(spoon);
  spoon.position.set(.022, -.22, .07);
  box(spoon, .034, .028, .19, '#d7dce0', 0, 0, .075);
  ball(spoon, .054, '#e7ebeb', 0, 0, .17, [.76, .27, 1.1]);
  const bite = ball(spoon, .036, '#d69c4a', 0, .022, .17, [1, .55, .9]);
  spoon.visible = false;
  const drink = new THREE.Group();
  arms[0].elbow.add(drink);
  drink.position.set(0, -.24, .09);
  cylinder(drink, .075, .063, .15, '#cddde2', 0, 0, 0);
  cylinder(drink, .061, .061, .01, '#963e2f', 0, .071, 0);

  const weights = arms.map(({ elbow }) => {
    const weight = new THREE.Group();
    elbow.add(weight);
    weight.position.set(0, -.23, .03);
    const handle = cylinder(weight, .025, .025, .32, '#c9c8bf', 0, 0, 0);
    handle.rotation.z = Math.PI / 2;
    for (const side of [-1, 1]) {
      const plate = cylinder(weight, .097, .097, .055, '#343e3c', side * .14, 0, 0);
      plate.rotation.z = Math.PI / 2;
    }
    weight.visible = false;
    return weight;
  });

  const sleep = new THREE.Sprite(new THREE.SpriteMaterial({
    map: sleepTexture, transparent: true, depthWrite: false, toneMapped: false,
  }));
  sleep.scale.set(1.36, .51, 1);
  sleep.visible = false;
  root.add(sleep);

  const file = new THREE.Group(); arms[1].elbow.add(file); file.position.set(0, -.20, .08);
  const fileMaterial = new THREE.MeshStandardMaterial({ color: '#e4b34d', roughness: .65 });
  rounded(file, .36, .45, .06, fileMaterial, 0, 0, 0, .015);
  box(file, .24, .28, .01, '#fff0bd', 0, -.025, .04);
  box(file, .14, .015, .01, '#c6a265', 0, .05, .05); file.visible = false;
  const cup = new THREE.Group(); floors[2].add(cup); cup.visible = false;
  const glass = new THREE.MeshStandardMaterial({color:'#e8f5ff',transparent:true,opacity:.37,side:THREE.DoubleSide,depthWrite:false});
  mesh(cup,new THREE.CylinderGeometry(.105,.079,.20,24,1,true),glass,0,0,0);
  cylinder(cup,.079,.079,.014,'#dceaf1',0,-.097,0);
  const liquid = cylinder(cup,.097,.074,.17,'#65c5e9',0,-.006,0);
  const label = document.createElement('button'); label.type = 'button'; label.onclick = () => inspect(key); label.className = 'agent-label';
  const name = document.createElement('strong'); name.textContent = role.name;
  const lamp = document.createElement('span'); lamp.className = 'agent-lamp'; lamp.setAttribute('aria-hidden', 'true');
  const detail = document.createElement('span'); detail.className = 'agent-state'; detail.textContent = '空闲';
  label.dataset.slot = key; label.append(lamp, name, detail);
  const bubble = document.createElement('span');
  bubble.className = 'activity-bubble';
  bubble.setAttribute('aria-hidden', 'true');
  bubble.hidden = true;
  byId('officeLabels').append(label, bubble);
  return { key, cup, liquid, spoon, bite, drink, mouth, weights, sleep, activity: null, waterStep: "", waterAt: 0, root, body, head, arms, legs, file, fileMaterial, label, detail, bubble, mood: '', home: new THREE.Vector3(role.x, 0, role.z),
    floor: 2, path: [], pose: 1, sitting: true, walking: false, active: false, task: '', error: false, hand: 0, mode: 'desk',
    gestureAt: randomBetween([2, 9]), gestureUntil: 0,
    idleAt: randomBetween([5, 18]), idleUntil: 0, idleStop: null, index, step: 0 };
}
Object.entries(roles).forEach(([key, role], i) => { actors[key] = makeActor(key, role, i); });

let officeMessages = [], inspected = null, cameraTarget = null, follow = false;
let inspectorReply;
function refreshInspector() {
  if (!inspected) return;
  const actor = actors[inspected];
  const message = [...officeMessages].reverse().find(m => m.slot === inspected);
  const start = [...(latest?.office.events || [])].reverse().find(e => e.kind === 'start' && e.slot === inspected);
  byId('officeJob').textContent = [actor.task || '空闲', actor.active && (actor.workbench || start) ? new Date(actor.workbench?.startedAt ?? start.ts).toLocaleTimeString('zh-CN', {timeZone:'Asia/Shanghai'}) + ' 开始' : ''].filter(Boolean).join(' · ');
  const reply = message?.text || '';
  if (reply !== inspectorReply) {
    inspectorReply = reply;
    byId('officeReply').innerHTML = window.markdownMarkup(reply);
  }
}
function inspect(key) {
  inspected = key;
  byId('officePerson').textContent = roles[key].name;
  byId('officeInspector').hidden = false;
  byId('officeFocus').textContent = cameraTarget === key ? '返回全景' : '查看工位';
  refreshInspector();
}
byId('officeClose').onclick = () => { inspected = null; cameraTarget = null; byId('officeInspector').hidden = true; };
byId('officeChat').onclick = () => { location.href = '/?t=' + encodeURIComponent(hudToken); };
byId('officeFocus').onclick = () => { cameraTarget = cameraTarget === inspected ? null : inspected; byId('officeFocus').textContent = cameraTarget ? '返回全景' : '查看工位'; };
byId('followOffice').onclick = () => { follow = !follow; byId('followOffice').setAttribute('aria-pressed', String(follow)); };
const homeButton = byId('returnOffice');
let holdAtDesks = false;
homeButton.onclick = () => {
  holdAtDesks = !holdAtDesks;
  homeButton.setAttribute('aria-pressed', String(holdAtDesks));
  homeButton.textContent = holdAtDesks ? '恢复自由活动' : '一键回工位';
  if (holdAtDesks && latest?.newsMeeting?.status !== 'running') resetMotion(false);
};
byId('shelfOffice').onclick = () => document.getElementById('feed')?.scrollIntoView({behavior:'smooth'});
const pick = new THREE.Raycaster();
byId('ofc').addEventListener('click', event => {
  const rect = stage.getBoundingClientRect();
  pick.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1, 1-(event.clientY-rect.top)/rect.height*2), camera);
  const floorActors=Object.values(actors).filter(actor=>actor.floor===shownFloor && !actor.inLift);
  const liftPanels=bays[shownFloor].doors.map(door=>door.panel);
  const workObjects=shownFloor===2 ? [...monitors,shelf] : [];
  const hit=pick.intersectObjects([...floorActors.map(actor=>actor.root),...liftPanels,...workObjects],true)[0];
  if (!hit) return;
  for (let object = hit.object; object; object = object.parent) {
    if (liftPanels.includes(object)) {
      selectOfficeView(shownFloor===1?'lobby':'lift'+shownFloor);
      return;
    }
    if (object === shelf) { byId('shelfOffice').click(); return; }
    const actor = Object.values(actors).find(a => a.root === object);
    if (actor) { inspect(actor.key); return; }
    if (object.userData.slot) { inspect(object.userData.slot); return; }
  }
});

let meetingStartedAt = 0;
let visible = true, latest = null, initialized = false, runId = null, conversation = null, cursor = 0;
let transfers = [], deferredHandoffs = [], transfer = null, elapsed = 0, frameCount = 0, frameMs = 0, connected = false;
const wellnessModes = new Set(['gym', 'pool', 'shower']);
function turnToward(object, angle, dt, rate = 8) {
  const difference = angle - object.rotation.y;
  const delta = Math.atan2(Math.sin(difference), Math.cos(difference));
  object.rotation.y += delta * Math.min(1, dt * rate);
}
// Footprints and passages share the coordinates used for the rendered room geometry.
const walkingRadius = .28;
const rect = (x, z, w, d) => [x - w / 2, z - d / 2, x + w / 2, z + d / 2];
const walkingFloors = {
  1: [rect(lobby.position.x,lobby.position.z,8.9,5.62)],
  2: [
    rect(0,0,17.25,11.8), rect(0,chairmanCenter,17.2,chairmanDepth), rect(.8,6.41,2.15,1.78), rect(.8,7.59,1.81,1.4),
    rect(restroomX,restroomZ,4.19,4.72), rect(-9.85,.55,3.66,1.14), rect(restroomDoor.x,.21,1.68,1.13),
    rect(eastHallX,-5.06,1.72,12.12),rect(8.57,0,1.66,2.49),rect(9.83,0,1.12,2.21),
    rect(meetingX,0,9.95,11.6),rect(9.95,archiveZ,1.02,2.27),rect(meetingX,archiveZ,9.95,9.2),
  ],
  3: [
    rect(.8,4.68,1.81,1.4),rect(.8,5.92,2.55,1.76),rect(0,corridorZ,33.15,3.58),
    ...Object.values(campusRooms).map(area=>rect(area.x,roomCenter,10.8,8.99)),
    rect(0,18.38,2.15,1.1),rect(0,spa.position.z,10.8,7.8),
  ],
};
const block = (x, z, w, d) => rect(x, z, w + 2 * walkingRadius, d + 2 * walkingRadius);
const walkingBlocks = [
  ...[-1, 1].map(side => block(side * (doorWidth + dividerWing) / 2, chairmanFront, dividerWing, .16)),
  block(-8.6, -2.8, .24, 5.8),
  ...[-3.65, 3.65].map(z => block(8.6, z, .24, 4.5)),
  ...[[-8.53,-.33],[1.93,8.53]].map(([start,end]) => block((start+end)/2, campusDoor[1], end-start, .12)),
  ...Object.entries(roles).map(([key, role]) => block(role.x, role.z + (key === 'brain' ? .95 : -.95),
    key === 'brain' ? 3.5 : !role.fixed || role.local ? 2.55 : 2.85, 1.2)),
  block(-6.9,-1.1,1.0,2.8), block(-5.4,-1.1,1.28,1.28), block(-7.11,2.34,.93,.93),
  block(-7.22,1.33,1.15,.75), block(7.6,-.9,1,2.8), block(4.1,-4.1,1.8,.60),
  block(6.9,1.4,.65,.55), block(6.95,3.05,.53,.53),
  ...[[-7.4,-4.6,1.35],[7.3,-4.5,1.4],[7.4,4.55,1.15],[-7.4,4.7,.8]]
    .map(([x,z,scale]) => block(x,z,.59*scale,.59*scale)),
  block(restroomX,restroomZ-2.28,4.2,.15),
  ...[-2.04,2.04].map(x => block(restroomX+x,restroomZ,.14,4.65)),
  block(restroomX+1.25,restroomDoor.z,1.68,.15),block(restroomX-1.67,restroomDoor.z,.85,.15),
  block(restroomX+.35,restroomZ-1.31,.12,1.92),
  block(restroomX+1.06,restroomZ-1.7,.57,.59),block(restroomX-1.05,restroomZ-1.71,1.17,.61),
  block(restroomX+1.44,restroomZ+1.62,.49,.63),
  block(lobby.position.x-.8,lobby.position.z-2.68,7.8,.2),
  block(lobby.position.x,lobby.position.z+2.73,8.84,.14),
  block(lobby.position.x-2.59,lobby.position.z+2.18,2.28,.62),
  ...[[3.84,-2.05,.81],[-3.74,.6,.64],[3.68,1.98,.73]].map(([x,z,scale]) =>
    block(lobby.position.x+x,lobby.position.z+z,.55*scale,.55*scale)),
  block(meetingX,-5.65,9.9,.24), block(meetingX,-4.52,6.8,1.29),
  ...[-3.41,3.41].map(z=>block(meetingX-4.94,z,.14,4.6)),
  ...[-2.83,2.83].map(z=>block(meetingX-4.94,archiveZ+z,.14,3.34)),
  block(meetingX,archiveZ+.7,4.2,1.6), block(meetingX,archiveZ-3.46,8.85,.75),
  ...Object.values(campusRooms).flatMap(room => [-1,1].flatMap(side => [
    block(room.x+side*5.31,roomCenter,.17,9.1),
    block(room.x+side*3.28,roomFront,4.12,.18),
    block(room.x+side*1.21,roomFront,.15,.22),
  ])),
  block(campusRooms.canteen.x,roomCenter+.65,7.5,1.18),
  block(campusRooms.canteen.x+3,roomCenter+3.25,2.49,.76),
  ...[-3.27,3.27].map(x=>block(x,roomCenter+roomHalfDepth,4.28,.18)),
  ...[-3.8,3.8].map(x=>block(x,roomCenter+1.74,1.06,.23)),
  block(3.73,roomCenter+3.62,2.12,.7),block(-3.45,roomCenter+3.64,2.4,.59),
  ...bunkX.map(x=>block(campusRooms.dorm.x+x,roomCenter+.8,1.42,2.45)),
  block(campusRooms.dorm.x-2.85,roomCenter+3.63,3.11,.73),
  block(campusRooms.dorm.x+3.5,roomCenter+3.43,2.62,1.24),
  block(3.54,spa.position.z-2.85,2.62,.53),
  ...[2.12,4.11].flatMap(x=>[block(x,spa.position.z+2.82,1.73,.14),block(x+.88,spa.position.z+1.8,.071,1.97)]),
];
const poolBounds = [
  block(-4.75,spa.position.z+.75,.24,5.17),
  block(-.69,spa.position.z-1.59,.24,.52), block(-.69,spa.position.z+1.63,.24,3.45),
  ...[-1.86,3.36].map(offset=>block(-2.72,spa.position.z+offset,4.25,.22)),
];
const within = (x,z,[left,back,right,front]) => x >= left && x <= right && z >= back && z <= front;
const onFloor = (x,z,level) => walkingFloors[level].some(floor => within(x,z,floor));
function clearFooting(x,z,level=2) {
  const m = walkingRadius * .82;
  if (!onFloor(x-m,z,level) || !onFloor(x+m,z,level) || !onFloor(x,z-m,level) || !onFloor(x,z+m,level)) return false;
  if (Math.hypot(x-meetingX,z) < 2.15+walkingRadius) return false;
  return !walkingBlocks.some(box => within(x,z,box)) && !poolBounds.some(box => within(x,z,box));
}
function clearSegment(x,z,toX,toZ,level=2) {
  const steps = Math.max(1,Math.ceil(Math.hypot(toX-x,toZ-z)/.16));
  for (let n=1;n<=steps;n++) {
    if (!clearFooting(lerp(x,toX,n/steps),lerp(z,toZ,n/steps),level)) return false;
  }
  return true;
}

const grid = { step:.25, x:-18, z:-16, width:154, height:172 };
const cellX = index => grid.x + (index % grid.width) * grid.step;
const cellZ = index => grid.z + Math.floor(index/grid.width) * grid.step;
const openCells = new Map();
function navigationGrid(level) {
  if (!openCells.has(level)) openCells.set(level,Uint8Array.from({length:grid.width*grid.height},(_,i)=>clearFooting(cellX(i),cellZ(i),level)));
  return openCells.get(level);
}
function nearCells(x,z,level,radius=3) {
  const result = [];
  const open = navigationGrid(level), col = Math.round((x-grid.x)/grid.step), row = Math.round((z-grid.z)/grid.step);
  for (let r=row-radius;r<=row+radius;r++) for (let c=col-radius;c<=col+radius;c++) {
    if (r < 0 || c < 0 || r >= grid.height || c >= grid.width) continue;
    const id = r*grid.width+c;
    if (open[id]) result.push(id);
  }
  return result.sort((a,b)=>Math.hypot(cellX(a)-x,cellZ(a)-z)-Math.hypot(cellX(b)-x,cellZ(b)-z));
}
function gridRoute(x,z,toX,toZ,level) {
  const cells = navigationGrid(level);
  const first = nearCells(x,z,level).find(i=>clearSegment(x,z,cellX(i),cellZ(i),level));
  const end = nearCells(toX,toZ,level).find(i=>clearSegment(cellX(i),cellZ(i),toX,toZ,level));
  if (first === undefined || end === undefined) return null;
  const dist = new Float32Array(cells.length).fill(Infinity);
  const previous = new Int32Array(cells.length).fill(-1);
  const goal = i => Math.hypot(cellX(i)-cellX(end),cellZ(i)-cellZ(end))/grid.step;
  const heap = [];
  function add(node) {
    let i = heap.length;
    heap.push(node);
    while (i > 0) {
      const parent = (i-1)>>1;
      if (heap[parent].score <= node.score) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = node;
  }
  function pop() {
    const root = heap[0], tail = heap.pop();
    if (!heap.length) return root;
    let i = 0;
    while (2*i+1 < heap.length) {
      let child = 2*i+1;
      if (child+1 < heap.length && heap[child+1].score < heap[child].score) child++;
      if (tail.score <= heap[child].score) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = tail;
    return root;
  }
  dist[first] = 0;
  add({id:first, score:goal(first), cost:0});
  while (heap.length) {
    const item = pop();
    if (item.id === end) {
      const route = [[toX,toZ]];
      for (let cursor=end; cursor !== -1; cursor=previous[cursor]) route.push([cellX(cursor),cellZ(cursor)]);
      route.reverse();
      const compact = [];
      let from = [x,z];
      for (let i=0; i<route.length;) {
        let furthest = i;
        for (let j=i+1; j<route.length && clearSegment(...from,...route[j],level); j++) furthest=j;
        compact.push(route[furthest]);
        from = route[furthest];
        i = furthest+1;
      }
      return compact;
    }
    if (item.cost > dist[item.id]+.001) continue;
    const col = item.id % grid.width, row = Math.floor(item.id/grid.width);
    for (let dz=-1;dz<=1;dz++) for (let dx=-1;dx<=1;dx++) {
      if ((!dx&&!dz) || col+dx < 0 || col+dx >= grid.width || row+dz < 0 || row+dz >= grid.height) continue;
      const next = item.id+dz*grid.width+dx;
      if (!cells[next] || (dx&&dz&&(!cells[item.id+dx] || !cells[item.id+dz*grid.width]))) continue;
      if (!clearSegment(cellX(item.id),cellZ(item.id),cellX(next),cellZ(next),level)) continue;
      const cost = item.cost+(dx&&dz ? Math.SQRT2 : 1);
      if (cost+.001 >= dist[next]) continue;
      dist[next] = cost; previous[next] = item.id;
      add({id:next, score:cost+goal(next), cost});
    }
  }
  return null;
}
function approachPath(origin, points, level=2) {
  const path = [];
  let {x,z} = origin;
  for (let [toX,toZ] of points) {
    if (!clearFooting(toX,toZ,level)) {
      const cell = nearCells(toX,toZ,level)[0];
      if (cell === undefined) continue;
      toX = cellX(cell); toZ = cellZ(cell);
    }
    if (Math.hypot(toX-x,toZ-z) < .02) continue;
    const leg = clearSegment(x,z,toX,toZ,level) ? [[toX,toZ]] : gridRoute(x,z,toX,toZ,level);
    if (!leg) continue;
    path.push(...leg.map(([px,pz])=>new THREE.Vector3(px,0,pz)));
    x=toX; z=toZ;
  }
  return path;
}
function move(actor, points, mode = 'walk') {
  avoidance.delete(actor.root);
  actor.path = approachPath(actor.root.position,points,actor.floor);
  actor.sitting = false; actor.mode = mode;
  if (mode !== 'restroom') actor.restroomStep = null;
  if (!wellnessModes.has(mode)) actor.wellness = null;
}

function exitToAisle(actor) {
  const {x,z} = actor.root.position;
  if (actor.floor === 1) return [bays[1].wait];
  if (actor.floor === 3) {
    const area = actor.visit;
    const route = [];
    if (area === campusRooms.gym && z > 18.46) {
      if (x < -1.05 && z > 20.35) route.push(poolStart,poolEntry);
      if (x > 1.2 && z > 21.4) route.push([x,spa.position.z-.8]);
      route.push(...connectingWalk.slice().reverse());
    }
    if (area?.x !== undefined && z >= roomFront-.16) route.push([area.x,roomFront],[area.x,corridorZ]);
    return [...route,[.8,corridorZ],bays[3].wait];
  }
  if (x > 8.7 && z < -5.95) return [archiveEntry, ...archiveApproach.slice(0, -1).reverse(), [7.55, sharedAisle]];
  if (x < -8.6 && z < .41) {
    const inside = z < restroomDoor.z + .08;
    const fromFixture = z < restroomTurnZ ? [[x, restroomTurnZ]] : [];
    return [...(inside ? [...fromFixture, [restroomDoor.x, Math.max(z, restroomTurnZ)], restroomEntry] : []),
      restroomAisle, [-8.19, sharedAisle]];
  }
  if (z < chairmanFront && Math.abs(x) < 8.6) return [[0, -6.55], [0, -5.35], [0, sharedAisle]];
  if (z > 5.9) return [campusDoor,[.8,5.44],[2.05,.4]];
  if (z >= 4.7) return [[2.05, z], [2.05, .4]];
  if (z < -0.3 && z > -3.4 && Math.abs(x) < 2.05) {
    const lane = x < 0 ? -2.05 : 2.05;
    return [[lane, z], [lane, .4]];
  }
  if (z > 1.7 && actor.key !== 'brain') {
    const lane = actor.home.x + (x < actor.home.x - .1 ? -1.8 : 1.8);
    return [[lane, z], [lane, .4]];
  }
  return [[x, .4]];
}
function approach(actor, offset = 0) {
  const x = actor.home.x;
  if (actor.key !== 'brain') {
    const lane = x + (offset < 0 ? -1.8 : 1.8);
    return [[lane, .4], [lane, actor.home.z], [x + offset, actor.home.z]];
  }
  const lane = offset < 0 ? -2.2 : 2.2;
  return [[0, .4], [0, -6.55], [lane, -6.55], [lane, actor.home.z], [x + offset, actor.home.z]];
}
function returnHome(actor) {
  if (actor.liftTrip) {
    if (actor.liftTrip.to !== 2) actor.liftTrip.returnAfter = true;
    return;
  }
  if (actor.floor !== 2) {
    requestLift(actor,2,'回工位',()=>returnHome(actor));
    return;
  }
  const route = actor.mode === 'meeting' ?
    [...meetingRoute(actor).reverse(), ...meetingApproach.slice().reverse(), [6.05, sharedAisle]] : exitToAisle(actor);
  move(actor, [...route, ...approach(actor)], 'return');
}

function goToRoom(actor,key,swim=false) {
  if (actor.floor !== 3) {
    requestLift(actor,3,campusRooms[key].label,()=>goToRoom(actor,key,swim),key);
    return;
  }
  const area = campusRooms[key];
  let localPath;
  const index = actor.index % 8;
  if (key === 'dorm') {
    const x = bunkX[index % 4];
    localPath = [[0, -1.45], [x, -1.45], [x, -.86]];
  } else if (key === 'canteen') {
    localPath = [[0, -2.65]];
    key = 'mealApproach';
    actor.servedAt = 0;
  } else {
    const index = actor.index % exerciseSpots.length;
    const [x, z] = exerciseSpots[index];
    actor.wellness = { x, z, treadmill: index === 0 || index === 3,
      swim: swim || actor.index % 2 === 0, until: 0, since: 0 };
    localPath = [[0, -1.45], [x, -1.45], [x, z]];
  }
  actor.waterStep = '';
  actor.cup.visible = false;
  actor.visit = area;
  move(actor, [[.8,corridorZ],[area.x,corridorZ],[area.x,roomFront],
    ...localPath.map(([x,z])=>[area.x+x,roomCenter+z])],key);
}

function roomForHour(hour) {
  if (hour < 6) return 'dorm';
  if ((hour >= 12 && hour < 13) || (hour >= 18.5 && hour < 19)) return 'canteen';
  return null;
}

const mealModes = new Set(['mealApproach', 'mealQueue', 'canteen']);
const mealStorage = 'aiq-office-meal-v2';
let mealWindow = '';
let mealStartedAt = 0;
let mealSavedAt = -1;

function currentMealWindow(now) {
  const local = new Date(now + 8 * 3600e3);
  const hour = local.getUTCHours() + local.getUTCMinutes() / 60;
  return roomForHour(hour) === 'canteen' ? local.toISOString().slice(0, 10) + (hour < 13 ? '-lunch' : '-dinner') : '';
}

function saveMeal() {
  if (!mealWindow || currentMealWindow(Date.now()) !== mealWindow) return;
  try {
    const snapshot = Object.fromEntries(Object.values(actors).filter(actor => mealModes.has(actor.mode)).map(actor =>
      [actor.key, {
        mode: actor.mode, position: [actor.root.position.x, actor.root.position.z], rotation: actor.root.rotation.y,
        path: actor.path.map(point => [point.x, point.z]), sitting: actor.sitting,
        serving: actor.servedAt ? Math.max(.01, actor.servedAt - elapsed) : 0, activity: actor.activity,
      }]));
    localStorage.setItem(mealStorage, JSON.stringify({ window: mealWindow, actors: snapshot }));
  } catch {}
}

function syncMealWindow(now) {
  const window = currentMealWindow(now);
  if (window === mealWindow) return;
  mealWindow = window;
  if (!window) return;
  mealStartedAt = elapsed;
  mealSavedAt = -1;
  try {
    const saved = JSON.parse(localStorage.getItem(mealStorage) || 'null');
    if (saved?.window !== window) return;
    for (const [key, actor] of Object.entries(actors)) {
      const record = saved.actors?.[key];
      if (!record || actor.active || !mealModes.has(record.mode)) continue;
      actor.visit = campusRooms.canteen;
      let [x,z] = record.position;
      if (!clearFooting(x,z,3)) {
        const cell = nearCells(x,z,3)[0];
        if (cell === undefined) continue;
        x = cellX(cell); z = cellZ(cell);
      }
      setActorFloor(actor,3,[x,z]);
      move(actor,record.path,record.mode);
      actor.root.rotation.y = record.rotation;
      actor.sitting = record.sitting;
      actor.pose = record.sitting ? 1 : 0;
      actor.servedAt = record.serving ? elapsed + record.serving : 0;
      actor.activity = record.activity;
    }
  } catch {}
}

function mealRoomPath(points) {
  return points.map(([x,z]) => [campusRooms.canteen.x + x, roomCenter + z]);
}

function cookReady() {
  return cookNode === 'counter' && cookGoal === 'counter' && !cookNext;
}
function updateMealRoutine(actor) {
  if (actor.mode === 'mealApproach') {
    const busy = Object.values(actors).some(other => {
      if (other === actor) return false;
      if (other.mode === 'mealQueue' || (other.mode === 'return' && other.visit === campusRooms.canteen)) return true;
      if (other.mode !== 'canteen' || !other.path.length) return false;
      const { x, z } = other.root.position;
      const localX = x - campusRooms.canteen.x;
      return other.index % 8 < 4 ? localX > 3.45 || z > roomCenter - 1.54 : localX > 2.05;
    });
    if (!busy) move(actor, mealRoomPath([[4.46, -2.65], [4.46, 2.52], serviceSpot]), 'mealQueue');
    return;
  }
  if (actor.mode === 'mealQueue') {
    if (!cookReady()) return;
    if (!actor.servedAt) actor.servedAt = elapsed + mealServiceSeconds;
    if (elapsed < actor.servedAt) return;
    const index = actor.index % 8;
    const x = diningX[index % 4];
    const route = index < 4 ? [[4.46, 2.52], [4.46, -1.55], [x, -1.55], [x, -.42]]
      : [[x, 2.52], [x, 1.72]];
    actor.servedAt = 0;
    move(actor, mealRoomPath(route), 'canteen');
    return;
  }
  if (actor.mode !== 'desk' || !cookReady() || elapsed < mealStartedAt + actor.index * .45) return;
  // The counter has one service lane. The next person sets out after it clears.
  const serviceLaneBusy = Object.values(actors).some(other =>
    other.liftTrip?.room === 'canteen' || other.mode === 'mealApproach' || other.mode === 'mealQueue' ||
    (other.mode === 'canteen' || other.visit === campusRooms.canteen) && other.path.length);
  if (!serviceLaneBusy) goToRoom(actor,'canteen');
}

function canPass(root, x, z, people, gap) {
  for (const other of people) {
    if (other === root) continue;
    const ox = other.position.x, oz = other.position.z;
    const next = Math.hypot(x-ox,z-oz);
    if (next < gap && next < Math.hypot(root.position.x-ox,root.position.z-oz)-.00001) return false;
  }
  return true;
}
function walkingPeople(actor) {
  const people = Object.values(actors)
    .filter(other => other !== actor && other.floor === actor.floor && !other.inLift && !(other.mode === 'dorm' && !other.path.length))
    .map(other => other.root);
  if (actor.floor === 3 && (cookNode !== 'cot' || cookNext)) people.push(cookRoot);
  return people;
}
const avoidance = new WeakMap();
function canWalkToward(root,x,z,people,gap,level) {
  const from=root.position;
  if (!clearSegment(from.x,from.z,x,z,level)) return false;
  const steps=Math.max(1,Math.ceil(Math.hypot(x-from.x,z-from.z)/.12));
  for(let n=1;n<=steps;n++) {
    if(!canPass(root,lerp(from.x,x,n/steps),lerp(from.z,z,n/steps),people,gap))return false;
  }
  return true;
}
function walkStep(root,toX,toZ,stride,people,dt,gap=.73,level=2) {
  const {x,z}=root.position;
  const dx=toX-x,dz=toZ-z,distance=Math.hypot(dx,dz);
  if (distance<.015) { avoidance.delete(root); return 'arrived'; }
  const angle=Math.atan2(dx,dz);
  let plan=avoidance.get(root);
  if (plan && (plan.toX!==toX || plan.toZ!==toZ)) { avoidance.delete(root);plan=null; }
  if (plan?.point) {
    const [px,pz]=plan.point;
    if(Math.hypot(px-x,pz-z)<.045) plan.point=null;
    else {
      const bearing=Math.atan2(px-x,pz-z), length=Math.min(stride*.73,Math.hypot(px-x,pz-z));
      const nx=x+Math.sin(bearing)*length,nz=z+Math.cos(bearing)*length;
      if(canWalkToward(root,nx,nz,people,gap,level)){
        root.position.set(nx,0,nz);
        turnToward(root,bearing,dt,6);
        return 'walk';
      }
      plan.point=null;
      plan.retry=elapsed+.25;
    }
  }
  const length=Math.min(distance,stride);
  const nx=x+dx/distance*length,nz=z+dz/distance*length;
  if(canWalkToward(root,nx,nz,people,gap,level)){
    root.position.set(nx,0,nz);
    turnToward(root,angle,dt,8);
    if(distance<=stride){avoidance.delete(root);return 'arrived';}
    return 'walk';
  }
  if (plan?.retry>elapsed) return 'wait';
  const preferred=plan?.side || 1;
  for(const side of [preferred,-preferred]) for(const turn of [.93,1.25,Math.PI/2,1.88]){
    const bearing=angle+side*turn;
    const px=x+Math.sin(bearing)*.46,pz=z+Math.cos(bearing)*.46;
    if(!canWalkToward(root,px,pz,people,gap,level))continue;
    if (plan && distance>=plan.best-.08 && plan.attempts>=2) {
      plan.retry=elapsed+.75;
      plan.attempts=0;
      return 'wait';
    }
    avoidance.set(root,{toX,toZ,side,point:[px,pz],retry:0,best:Math.min(distance,plan?.best??distance),
      attempts:plan && distance>=plan.best-.08 ? plan.attempts+1 : 1});
    return 'wait';
  }
  return 'wait';
}


function updateRoomRoutine(actor, hour) {
  const scheduled = roomForHour(hour);
  const working = holdAtDesks || latest?.running || actor.active;
  if (actor.liftTrip) {
    if (actor.liftTrip.to !== 2 && (working || (['dorm','canteen'].includes(actor.liftTrip.room) && actor.liftTrip.room !== scheduled))) {
      returnHome(actor);
    }
    return;
  }
  if (actor.floor !== 2 && working) {
    returnHome(actor);
    return;
  }
  const travelling = Object.values(actors).some(other => other !== actor && other.floor === actor.floor && ((other.path.length &&
    (other.visit || other.mode === 'return')) || other.mode === 'mealQueue'));
  if (!latest?.abort && latest?.newsMeeting?.status === 'running') {
    const entranceBusy = Object.values(actors).some(member => member.mode === 'meeting' && member.path.length);
    if (!entranceBusy && actor.mode !== 'meeting' && elapsed >= meetingStartedAt + actor.index * .55 && !actor.path.length) {
      actor.visit = meeting;
      actor.idleStop = null;
      actor.cup.visible = false;
      actor.waterStep = '';
      move(actor, [...exitToAisle(actor), [6.05, sharedAisle], ...meetingApproach, ...meetingRoute(actor)], 'meeting');
    }
    return;
  }
  if (actor.mode === 'meeting') {
    if (!travelling && !actor.path.length) move(actor,
      [...meetingRoute(actor).reverse(), ...meetingApproach.slice().reverse(), [6.05, sharedAisle], ...approach(actor)], 'return');
    return;
  }
  if (holdAtDesks || actor.path.length) return;
  if (transfer?.from === actor.key || transfer?.to === actor.key || actor.mode === 'return') return;
  if (transfers.some(job => job.from === actor.key || job.to === actor.key)) return;
  // Sleep follows the clock. At lunch an employee finishes their current work before eating.
  const destination = !actor.active ? scheduled : null;
  if (destination === 'canteen' && (mealModes.has(actor.mode) || !actor.visit)) {
    updateMealRoutine(actor);
    return;
  }
  if (travelling) return;
  if (actor.mode === destination) return;
  if (destination && !actor.visit && !Object.values(actors).some(member=>member.liftTrip || member.floor===3 && member.path.length)) goToRoom(actor,destination);
  else if (actor.visit && (actor.active || latest?.running || destination)) returnHome(actor);
  else if (wellnessModes.has(actor.mode)) updateWellnessRoute(actor);
  else if (actor.mode === 'lobbyVisit') { if (!actor.idleUntil) actor.idleUntil=elapsed+5; else if (elapsed>=actor.idleUntil) returnHome(actor); }
  else if (actor.floor !== 2 && actor.visit) returnHome(actor);
}

function resetMotion(snap = false, keepMeal = false) {
  transfers = []; transfer = null;
  conversationBreak = null;
  for (const actor of Object.values(actors)) {
    if (keepMeal && mealModes.has(actor.mode)) continue;
    if (actor.liftTrip && !snap) { returnHome(actor); continue; }
    if (snap) setActorFloor(actor,2,[actor.home.x,actor.home.z]);
    actor.activity = null;
    actor.restroomStep = null;
    actor.idleStop = null;
    actor.bunkLift = 0;
    actor.servedAt = 0;
    actor.path = []; actor.file.visible = false; actor.cup.visible = false; actor.waterStep = ''; actor.hand = 0;
    if (snap) { actor.visit = null; actor.root.position.copy(actor.home); actor.root.rotation.y = actor.key === "brain" ? 0 : Math.PI; actor.sitting = true; actor.mode = 'desk'; }
    else if (actor.mode !== 'desk') returnHome(actor);
  }
}
function eventTransfer(event) {
  if (event.kind === 'handoff') {
    return roles[event.from] && roles[event.to] ? { from: event.from, to: event.to, rework: event.rework, final: event.final } : null;
  }
  if (latest?.office?.workflow) return null;
  if (latest?.office?.localOnly) return null;
  const ceo = latest?.office?.ceo || 'brain';
  const reviewer = latest?.office?.reviewer || 'reviewer';
  const transfer = (from, to, rework = false) =>
    from !== to && roles[from] && roles[to] ? { from, to, rework } : null;
  if (event.kind === 'start' && event.label.startsWith('执行')) return transfer(ceo, event.slot);
  if (event.kind === 'start' && event.label.startsWith('修改')) return transfer(reviewer, event.slot, true);
  if (event.kind === 'finish' && /^(执行|修改)/.test(event.label) && event.status === 'done') return transfer(event.slot, reviewer);
  if (event.kind === 'start' && event.label === '汇总') return transfer(reviewer, ceo);
}
function acceptState(state) {
  if (!state.office) return;
  if (latest && state.asOf < latest.asOf) return;
  if (state.messages) officeMessages = state.messages;
  const previousAbort = latest?.abort;
  latest = state;
  const changed = runId !== state.office.runId || conversation !== state.conv.id;
  if (changed) {
    resetMotion(!initialized, state.newsMeeting?.status !== 'running');
    deferredHandoffs = [];
    if (state.newsMeeting?.status === 'running') {
      meetingStartedAt = elapsed;
      byId('officeViews').querySelector('[data-view="meeting"]').click();
    }
  }
  const initial = !initialized || !visible || document.hidden || (changed && !state.running);
  if (changed) cursor = 0;
  for (const event of state.office.events) {
    if (event.seq <= cursor) continue;
    if (!state.abort) {
      const task = eventTransfer(event);
      if (task && task.from !== task.to) {
        if (!initial && ![transfer, ...transfers].some(job => job?.from === task.from && job.to === task.to &&
            job.final === task.final && job.rework === task.rework)) transfers.push({ ...task, ts: event.ts });
        else if (event.kind === 'handoff' && state.asOf - event.ts < 20_000) {
          deferredHandoffs.push({ ...task, ts: event.ts });
          deferredHandoffs = deferredHandoffs.slice(-24);
        }
      }
    }
    if (event.kind === 'stop') {
      deferredHandoffs = [];
      resetMotion(false, true);
    }
    cursor = event.seq;
  }
  initialized = true; runId = state.office.runId; conversation = state.conv.id;
  const latestJobs = {};
  for (const event of state.office.events) if (event.slot) latestJobs[event.slot] = event;
  for (const [key, actor] of Object.entries(actors)) {
    const job = latestJobs[key];
    const status = state.members?.[key]?.status;
    const steps = state.office.workflow?.steps.filter(step => step.slot === key) || [];
    const current = steps.find(step => step.status === 'running');
    const done = steps.filter(step => step.status === 'done').length;
    const wasActive = actor.active;
    actor.workbench = state.deskActivity?.slot === key ? state.deskActivity : null;
    actor.active = !!actor.workbench || key === 'hermes' && status === 'thinking' || state.running && !state.abort && ['thinking', 'waiting'].includes(status);
    const member = state.members?.[key];
    // Archived workflow steps describe the past run, not the member's live availability.
    actor.error = !actor.active && (state.running && steps.at(-1)?.status === 'failed' ||
      status === 'error' && (state.running || state.members?.[key]?.online === false));
    actor.offline = !actor.active && member?.online === false;
    actor.task = actor.workbench ? '处理工作台消息'
      : actor.active ? (status === 'waiting' ? '等待人工回复 · ' : '') + (current?.label || job?.label || (key === 'hermes' ? '故障分析与复核' : '处理中'))
      : actor.offline ? member.channel : actor.error ? '任务出错，请查看聊天' : done ? '已完成 ' + done + ' 步' : '';
    if (actor.active && !wasActive && (actor.floor !== 2 || actor.liftTrip || onOfficeBreak(actor) || actor.visit && actor.mode !== 'meeting')) returnHome(actor);
    actor.statusLabel = actor.active ? (status === 'waiting' && !actor.workbench ? '等待' : '忙碌')
      : actor.offline ? '离线' : actor.error ? '出错' : '空闲';
    actor.detail.textContent = actor.statusLabel;
    actor.label.title = actor.workbench ? actor.task : current?.task || job?.task || actor.task || actor.statusLabel;
    actor.label.setAttribute('aria-label', roles[key].name + ' · ' + actor.statusLabel);
    actor.label.classList.toggle('busy', actor.active);
    actor.label.classList.toggle('error', actor.error);
    actor.label.classList.toggle('offline', actor.offline);
  }
  delivered.visible = Boolean(state.report || (!changed && delivered.visible));
  refreshInspector();
  updateOfficeHours();
  byId('officeTask').textContent = state.deskActivity ? '工作台单聊' : state.office.task || state.conv.title || '等待下一个好点子';
  const active = Object.values(actors).filter(a => a.active).map(a => roles[a.key].name + ' · ' + a.task);
  byId('ofPhase').textContent = active.length ? active.join('　/　') : state.phase === '空闲' ? '全员空闲' : state.phase;
  byId('ofPhase').title = byId('ofPhase').textContent;
  byId('ofDot').textContent = state.running || state.deskActivity ? '●' : '';
  if (state.abort && !state.deskActivity && !previousAbort) resetMotion(false, true);
  byId('officeStage').dataset.run = state.office.runId || '';
  byId('officeStage').dataset.sequence = cursor;
}
window.addEventListener('office-state', e => acceptState(e.detail));
window.addEventListener('office-visibility', e => {
  visible = e.detail;
  if (visible) {
    if (!latest?.abort) transfers.push(...deferredHandoffs.filter(job => Date.now() - job.ts < 20_000));
    deferredHandoffs = [];
    resize();
    lastFrame = performance.now();
    requestFrame();
  } else saveMeal();
});
async function pollOfficeState() {
  try {
    const state = await (await fetch('/api/office-state?t=' + encodeURIComponent(hudToken))).json();
    connected = true; byId('officeConnection').textContent = '实时连接';
    acceptState(state);
  } catch { connected = false; byId('officeConnection').textContent = '重连中 · 轮询同步'; }
}
pollOfficeState(); setInterval(pollOfficeState, 3000);

function startTransfer() {
  if (transfer || !transfers.length) return;
  while (transfers[0]?.ts && Date.now() - transfers[0].ts > 40_000) transfers.shift();
  if (!transfers.length) return;
  if (holdAtDesks) { transfers.length = 0; return; }
  const job = transfers[0], actor = actors[job.from], target = actors[job.to];
  if (!actor || !target) { transfers.shift(); return; }
  if (actor.floor !== 2 || actor.liftTrip || onOfficeBreak(actor) || actor.visit && actor.mode !== 'return') returnHome(actor);
  if (target.floor !== 2 || target.liftTrip || onOfficeBreak(target) || target.visit && target.mode !== 'return') returnHome(target);
  if (actor.liftTrip || target.liftTrip || actor.mode === 'return' || target.mode === 'return' || actor.path.length || target.path.length) return;
  transfers.shift();
  transfer = { ...job, stage: 'pickup', time: 0 };
  actor.fileMaterial.color.set(job.rework ? '#df7751' : job.final ? '#e4b34d' : '#7fb2bd');
}

function updateTransfer(dt) {
  startTransfer();
  if (!transfer) return;
  const actor = actors[transfer.from], target = actors[transfer.to];
  transfer.time += dt;
  if (transfer.stage === 'pickup') {
    if (transfer.time > .24) actor.file.visible = true;
    if (transfer.time < .72) return;
    const origin = actor.root.position.clone();
    const receiver = target.root.position;
    const candidates = [];
    for (const [dx, dz] of [[-1,0],[1,0],[0,-1],[0,1],[-.7,-.7],[.7,-.7],[-.7,.7],[.7,.7]]) {
      const x = receiver.x + dx * 1.22;
      const z = receiver.z + dz * 1.22;
      if (!clearFooting(x,z,2) || !clearSegment(x,z,receiver.x,receiver.z,2)) continue;
      const path = approachPath(origin,[[x,z]],2);
      if (!path.length || Math.hypot(path.at(-1).x-x,path.at(-1).z-z) > .03) continue;
      const distance = path.reduce((sum, point, index) => sum + point.distanceTo(index ? path[index-1] : origin), 0);
      candidates.push({ path, distance });
    }
    candidates.sort((a,b) => a.distance-b.distance);
    if (!candidates.length) {
      actor.file.visible = false;
      transfer = null;
      return;
    }
    actor.path = candidates[0].path;
    actor.mode = 'deliver';
    actor.sitting = false;
    avoidance.delete(actor.root);
    transfer.destination = actor.path.at(-1);
    transfer.returnPath = [origin,...actor.path.slice(0,-1)].reverse();
    transfer.stage = 'travel';
    transfer.time = 0;
  }
  if (transfer.stage === 'travel' && transfer.time > 11) {
    actor.file.visible = false;
    returnHome(actor);
    transfer = null;
    return;
  }
  if (transfer.stage === 'travel' && !actor.path.length && !target.path.length &&
      actor.root.position.distanceTo(transfer.destination) < .16) {
    transfer.stage = 'handover';
    transfer.time = 0;
    actor.hand = target.hand = 1;
  }
  if (transfer.stage !== 'handover') return;
  if (transfer.time > .48) {
    actor.file.visible = false;
    target.file.visible = true;
    target.fileMaterial.color.copy(actor.fileMaterial.color);
  }
  if (transfer.time > 1.35) {
    target.file.visible = false;
    actor.hand = target.hand = 0;
    actor.path = transfer.returnPath;
    actor.mode = 'return';
    avoidance.delete(actor.root);
    transfer = null;
  }
}

function updateWorkPose(actor, dt) {
  const { shoulder: leftShoulder, elbow: leftElbow } = actor.arms[0];
  const { shoulder: rightShoulder, elbow: rightElbow } = actor.arms[1];
  const motion = elapsed + actor.index * .31;
  if (transfer?.stage === 'pickup' && transfer.from === actor.key) {
    const reach = Math.sin(Math.PI * clamp(transfer.time / .72, 0, 1));
    rightShoulder.rotation.x = -.7 - .69 * reach;
    rightElbow.rotation.x = -.35 - .62 * reach;
    actor.head.rotation.x = .23 * reach;
    return;
  }
  if (transfer?.stage === 'handover' && (transfer.from === actor.key || transfer.to === actor.key)) {
    const other = actors[transfer.from === actor.key ? transfer.to : transfer.from];
    const bearing = Math.atan2(other.root.position.x - actor.root.position.x, other.root.position.z - actor.root.position.z);
    turnToward(actor.root, bearing, dt, 8);
    const reach = smooth(0, .38, transfer.time) * (1 - smooth(.76, 1.35, transfer.time));
    rightShoulder.rotation.x = -.62 - .94 * reach;
    rightElbow.rotation.x = -.42 - .73 * reach;
    leftShoulder.rotation.x = -.36 - .43 * reach;
    actor.head.rotation.x = .12 * reach;
    return;
  }
  if (actor.mode !== 'desk' || !actor.active || actor.file.visible) return;
  const role = roles[actor.key].jobRole;
  if (role === 'ceo') {
    const point = Math.sin(motion * 2.8) ** 4;
    rightShoulder.rotation.x = -.75 - .57 * point;
    rightShoulder.rotation.z = .26;
    rightElbow.rotation.x = -1.05 + .46 * point;
    actor.head.rotation.x = .12 + .1 * Math.sin(motion * 3.4);
  } else if (role === 'reason' || role === 'reviewer') {
    const think = Math.sin(motion * 1.45) ** 4;
    leftShoulder.rotation.x = -.6 - .58 * think;
    leftElbow.rotation.x = -.78 - 1.16 * think;
    actor.head.rotation.x = .18 * think;
    actor.head.rotation.y = .17 * Math.sin(motion * 2.7);
  } else if (role === 'research' || role === 'local') {
    rightShoulder.rotation.z = .43;
    rightElbow.rotation.x = -.80 + .16 * Math.sin(motion * 6);
    actor.head.rotation.y = .43 * Math.sin(motion * 2.5);
  } else {
    leftShoulder.rotation.x = -.75 + .13 * Math.sin(motion * 18);
    rightShoulder.rotation.x = -.75 - .13 * Math.sin(motion * 18);
    leftElbow.rotation.x = -.94 + .19 * Math.sin(motion * 13);
    rightElbow.rotation.x = -.94 - .19 * Math.sin(motion * 13);
    actor.head.rotation.x = .20 + .045 * Math.sin(motion * 3);
  }
}
const roomActions = {
  canteen: { wait: [.85, 2.2], duration: [4.25, 5.2] },
  gym: { wait: [.55, 1.9], duration: [6.4, 8.3] },
  dorm: { wait: [4, 10], duration: [5, 7] },
};
function randomBetween([min, max]) {
  return lerp(min, max, Math.random());
}

function updateRoomAction(actor, mode, dt) {
  const timing = roomActions[mode];
  actor.spoon.visible = false;
  actor.drink.visible = false;
  actor.mouth.scale.y = 1;
  actor.sleep.visible = false;
  for (const weight of actor.weights) weight.visible = false;
  if (!timing) {
    actor.activity = null;
    return;
  }

  if (actor.activity?.mode !== mode) {
    actor.activity = { mode, wait: randomBetween(timing.wait), age: 0, duration: 0, exercise: '' };
  }
  const action = actor.activity;
  if (action.wait > 0) {
    action.wait -= dt;
    if (action.wait > 0) return;
    action.duration = randomBetween(timing.duration);
    action.age = 0;
    if (mode === 'canteen') action.sipping = Math.random() < .26;
    if (mode === 'gym') action.exercise = actor.wellness?.treadmill ? 'run' :
      actor.wellness?.z < -2 ? 'curl' : Math.random() < .5 ? 'stretch' : 'squat';
  }
  const progress = clamp(action.age / action.duration, 0, 1);
  const lift = Math.sin(Math.PI * progress) ** 2;

  if (mode === 'canteen') {
    const reach = smooth(0, .18, progress) * (1 - smooth(.55, .76, progress));
    const raise = smooth(.18, .38, progress) * (1 - smooth(.48, .68, progress));
    const chew = smooth(.41, .46, progress) * (1 - smooth(.83, .99, progress));
    const arm = actor.arms[action.sipping ? 0 : 1];
    actor.spoon.visible = !action.sipping;
    actor.drink.visible = action.sipping;
    actor.bite.visible = progress > .16 && progress < .43;
    arm.shoulder.rotation.x = -.32 - .82 * reach;
    arm.shoulder.rotation.z = (action.sipping ? -.36 : .36) * reach;
    arm.elbow.rotation.x = -.32 - 1.47 * raise;
    actor.spoon.rotation.x = .45 + .72 * raise;
    actor.drink.rotation.x = .35 + .92 * raise;
    actor.head.rotation.x = .15 * reach - .18 * raise + Math.sin(action.age * 15) * chew * .032;
    actor.mouth.scale.y = 1 + chew * (1 + Math.sin(action.age * 16)) * .8;
  } else if (mode === 'gym') {
    const reps = Math.sin(progress * 2 * Math.PI) ** 2;
    if (progress < .22 || progress > .86) actor.mood = action.exercise === 'run' ? '🏃' : progress < .5 ? '💪' : '✨';
    if (action.exercise === 'run') {
      const stride = Math.sin(action.age * 12) * smooth(0, .12, progress) * (1 - smooth(.89, 1, progress));
      actor.body.position.y += .19 + Math.abs(stride) * .104;
      actor.body.rotation.x = .09;
      actor.legs.forEach(({hip, knee}, index) => {
        const step = stride * (index === 0 ? 1 : -1);
        hip.rotation.x = step * .78;
        knee.rotation.x = Math.max(0, -step) * .94;
        actor.arms[index].shoulder.rotation.x = -.37 - step * .65;
        actor.arms[index].elbow.rotation.x = -.95;
      });
    } else if (action.exercise === 'stretch') {
      const reach = Math.sin(Math.PI * progress) ** 2;
      actor.body.rotation.z = Math.sin(progress * 2 * Math.PI) * .16 * reach;
      actor.arms.forEach(({shoulder, elbow}, index) => {
        shoulder.rotation.x = -.13 - 2.56 * reach;
        shoulder.rotation.z = (index ? 1 : -1) * .16 * reach;
        elbow.rotation.x = -.26 - .14 * reach;
      });
    } else if (action.exercise === 'curl') {
      actor.weights.forEach((weight, index) => {
        weight.visible = true;
        actor.arms[index].shoulder.rotation.x = -.12;
        actor.arms[index].elbow.rotation.x = -.22 - 1.9 * reps;
      });
    } else {
      actor.body.position.y -= .24 * reps;
      actor.legs.forEach(({ hip, knee }) => {
        hip.rotation.x = -.75 * reps;
        knee.rotation.x = 1.25 * reps;
      });
      for (const arm of actor.arms) arm.shoulder.rotation.x = -1.32 * reps;
    }
  } else {
    actor.sleep.visible = true;
    actor.sleep.material.opacity = smooth(0, .16, progress) * (1 - smooth(.67, 1, progress));
    actor.sleep.position.set(.18 + progress * .55, .97 + progress * .99, 1.6);
  }

  action.age += dt;
  if (action.age >= action.duration) action.wait = randomBetween(timing.wait);
}

const connectingWalk = [[0, 17.44], [0, 18.45], [0, 19.54]];
const poolEntry = [-.36, spa.position.z - .77];
const poolStart = [-2.46, spa.position.z - .72];
function updateWellnessRoute(actor) {
  const session = actor.wellness;
  if (!session) return;
  if (!session.until) {
    const seconds = actor.mode === 'gym' ? randomBetween([14, 19]) : actor.mode === 'pool' ? 8.5 : 6.8;
    session.since = elapsed;
    session.until = elapsed + seconds;
  }
  if (elapsed < session.until) return;
  session.until = 0;
  if (actor.mode === 'gym') {
    const gymAisle = [[session.x, roomCenter - 1.45], [0, roomCenter - 1.45], ...connectingWalk];
    if (session.swim) {
      move(actor, [...gymAisle, [-.36, 19.54], poolEntry, poolStart], 'pool');
    } else {
      move(actor, [...gymAisle, [0, spa.position.z - .8], [showerSpot[0], spa.position.z - .8], showerSpot], 'shower');
    }
  } else if (actor.mode === 'pool') {
    move(actor, [poolStart, poolEntry, [0, poolEntry[1]], [showerSpot[0], poolEntry[1]], showerSpot], 'shower');
  } else {
    returnHome(actor);
  }
}
const lift = { floor:2, phase:'idle', trip:null, queue:[], started:0, until:0, source:2, target:2 };
function setActorFloor(actor,level,point) {
  floors[level].add(actor.root,actor.cup);
  actor.floor=level;
  actor.inLift=false;
  actor.root.position.set(point[0],0,point[1]);
  actor.cup.visible=false;
}
function requestLift(actor,to,label,onArrival,room=null) {
  if (actor.liftTrip || actor.floor===to) return;
  const trip = {actor,from:actor.floor,to,label,onArrival,room,returnAfter:false};
  actor.liftTrip=trip;
  actor.path=[];
  actor.sitting=false;
  actor.mode='liftQueued';
  actor.waterStep='';
  actor.cup.visible=false;
  if (to===2) lift.queue.unshift(trip);
  else lift.queue.push(trip);
}
function goToLobby(actor) {
  requestLift(actor,1,'去大堂',()=>{
    actor.visit=lobby;
    actor.idleUntil=0;
    move(actor,lobbyCorner,'lobbyVisit');
  });
}
function setLiftPhase(phase,seconds=0) {
  lift.phase=phase;
  lift.started=elapsed;
  lift.until=elapsed+seconds;
}
function beginTravel(target,occupied) {
  lift.source=lift.floor;
  lift.target=target;
  setLiftPhase(occupied ? 'riding' : 'calling',1.35+.4*Math.abs(target-lift.floor));
}
function finishLiftTrip(trip) {
  lift.trip=null;
  setLiftPhase('idle');
  const actor=trip.actor;
  actor.liftTrip=null;
  if (trip.returnAfter) returnHome(actor);
  else trip.onArrival();
}
function updateLift(dt) {
  if (!lift.trip && lift.queue.length) {
    lift.trip=lift.queue.shift();
    const {actor,from,returnAfter}=lift.trip;
    if (from===2 && returnAfter) {
      finishLiftTrip(lift.trip);
    } else {
      const route = from===2 ? [...exitToAisle(actor),[.8,5.4],campusDoor,bays[2].wait] :
        from===1 ? [...lobbyCorner.slice(0,-1).reverse(),bays[1].wait] : exitToAisle(actor);
      move(actor,route,'liftWalk');
      setLiftPhase('approach');
    }
  }
  const trip=lift.trip;
  if (trip) {
    const {actor,from,to}=trip;
    if (lift.phase==='approach' && from===2 && trip.returnAfter) {
      finishLiftTrip(trip);
    } else if (lift.phase==='approach' && !actor.path.length) {
      if (lift.floor===from) setLiftPhase('opening',.62);
      else beginTravel(from,false);
    } else if (['calling','riding'].includes(lift.phase)) {
      elevatorCar.position.y=lerp(floors[lift.source].position.y,floors[lift.target].position.y,
        smooth(0,1,(elapsed-lift.started)/(lift.until-lift.started)));
      if (elapsed >= lift.until) {
        const ridden=lift.phase==='riding';
        lift.floor=lift.target;
        if (ridden) setActorFloor(actor,to,bays[to].car);
        setLiftPhase(ridden ? 'arrival' : 'opening',.62);
      }
    } else if (lift.phase==='opening' && elapsed>=lift.until) {
      if (from===2 && trip.returnAfter) finishLiftTrip(trip);
      else { move(actor,[bays[from].car],'liftBoard'); setLiftPhase('boarding'); }
    } else if (lift.phase==='boarding' && !actor.path.length) {
      setLiftPhase('closing',.65);
    } else if (lift.phase==='closing' && elapsed>=lift.until) {
      actor.inLift=true;
      actor.mode='liftRide';
      elevatorCar.position.y=floors[from].position.y;
      elevatorCar.add(actor.root);
      actor.root.position.set(0,0,0);
      beginTravel(to,true);
    } else if (lift.phase==='arrival' && elapsed>=lift.until) {
      move(actor,[bays[to].wait],'liftExit');
      setLiftPhase('exiting');
    } else if (lift.phase==='exiting' && !actor.path.length) {
      finishLiftTrip(trip);
    }
  }
  const open = ['opening','boarding','arrival','exiting'].includes(lift.phase);
  for (const [level,bay] of Object.entries(bays)) for (const {panel,center,side} of bay.doors) {
    const isOpen=open && lift.floor===Number(level);
    panel.position.x=lerp(panel.position.x,center+side*(isOpen?1.22:.435),Math.min(1,dt*5.5));
  }
  liftIndicator.emissiveIntensity=lift.floor===1 && open ? .92 : .24;
}
const officeStops = [
  { label: '翻书', path: [[6.2, .4], [6.2, -.9]], facing: Math.PI / 2, action: 'read' },
  { label: '窗边透气', path: [[0, .4], [0, -6.55], [-4.9, -6.55], [-4.9, -10.1]], facing: Math.PI, action: 'window' },
  { label: '散步', path: [[4.8, .4], [4.8, -2.26], [5.56, -2.26]], facing: -Math.PI / 2, action: 'stretch' },
  { label: '沙发休息', path: [[sofaSpot[0], .4], sofaSpot], facing: Math.PI / 2, seated: true, action: 'rest' },
  { label: '查阅档案', path: [...archiveApproach, [meetingX - 3.35, archiveZ + 1.18]], facing: Math.PI / 2, action: 'read' },
];
const breakModes = new Set(['idleWalk', 'idleStop', 'waterWalk', 'binWalk', 'restroom', 'chatWalk', 'chat']);
function onOfficeBreak(actor) {
  return breakModes.has(actor.mode);
}
const campusIdle = () => !holdAtDesks && !latest?.running && !latest?.deskActivity && !transfer && !transfers.length;
const atDesk = actor => actor.floor===2 && !actor.liftTrip && actor.mode === 'desk' && !actor.path.length && !actor.active && !actor.waterStep;
const usingSharedAisle = actor => actor.liftTrip || actor.path.length || actor.visit || onOfficeBreak(actor) || actor.mode === 'return';
let conversationBreak = null;
let chatAfter = 7;
let nextFeaturedVisit = 0;
function approachChat(actor, spot) {
  move(actor, [...exitToAisle(actor), [spot[0],sharedAisle],spot], 'chatWalk');
}
function updateConversation(scheduled) {
  if (conversationBreak) {
    const chat = conversationBreak;
    const [first,second] = chat.pair;
    if (!campusIdle() || scheduled) {
      for (const member of chat.pair) if (['chatWalk','chat'].includes(member.mode)) returnHome(member);
      conversationBreak = null;
      chatAfter = elapsed + randomBetween([12,23]);
      return;
    }
    if (!chat.joined && first.mode === 'chat') {
      if (!atDesk(second)) {
        returnHome(first);
        conversationBreak = null;
        chatAfter = elapsed + 8;
        return;
      }
      approachChat(second,conversationSpots[1]);
      chat.joined = true;
    }
    if (chat.joined && first.mode === 'chat' && second.mode === 'chat' && !chat.start) chat.start = elapsed;
    if (chat.start && elapsed >= chat.start + chat.duration) {
      if (second.mode === 'chat') returnHome(second);
      if (second.mode === 'desk' && first.mode === 'chat') returnHome(first);
      if (first.mode === 'desk') {
        conversationBreak = null;
        chatAfter = elapsed + randomBetween([12,23]);
      }
    }
    return;
  }
  if (!campusIdle() || scheduled || elapsed < chatAfter) return;
  const list = Object.values(actors);
  if (list.some(usingSharedAisle)) return;
  const available = list.filter(atDesk);
  if (available.length < 2) return;
  const first = available.splice(Math.floor(Math.random() * available.length),1)[0];
  const second = available[Math.floor(Math.random()*available.length)];
  conversationBreak = {pair:[first,second], joined:false, start:0, duration:randomBetween([8,11])};
  approachChat(first,conversationSpots[0]);
}
function goToRestroom(actor) {
  actor.restroomStep = { phase: 'enter' };
  move(actor, [...exitToAisle(actor), [-8.11, sharedAisle], restroomAisle, restroomEntry,
    [restroomDoor.x, restroomTurnZ], [restroomStall[0], restroomTurnZ], restroomStall], 'restroom');
}
function featuredVisit(scheduled) {
  if (scheduled || !campusIdle() || elapsed < nextFeaturedVisit || !['lobby', 'gym', 'spa', 'restroom'].includes(selectedView)) return;
  const list = Object.values(actors);
  if (conversationBreak || list.some(usingSharedAisle)) return;
  const available = list.filter(atDesk);
  if (!available.length) return;
  if (selectedView === 'lobby' && !list.some(actor => actor.visit === lobby)) {
    goToLobby(available[Math.floor(Math.random() * available.length)]);
    nextFeaturedVisit = elapsed + 20;
  } else if (selectedView === 'restroom' && !list.some(actor => actor.mode === 'restroom')) {
    goToRestroom(available[Math.floor(Math.random() * available.length)]);
    nextFeaturedVisit = elapsed + 25;
  } else if (['gym','spa'].includes(selectedView) && !list.some(actor => wellnessModes.has(actor.mode))) {
    const athlete = available[Math.floor(Math.random() * available.length)];
    goToRoom(athlete,'gym',selectedView === 'spa');
    nextFeaturedVisit = elapsed + 37;
  }
}

function updateIdle(actor, scheduled) {
  if (onOfficeBreak(actor) && (!campusIdle() || scheduled)) {
    returnHome(actor);
    return;
  }
  if (!campusIdle() || scheduled || actor.active || actor.path.length) return;
  if (actor.mode === 'idleStop' && elapsed >= actor.idleUntil) returnHome(actor);
  if (!atDesk(actor) || elapsed < actor.idleAt || conversationBreak) return;

  const others = Object.values(actors).filter(other => other !== actor);
  const away = others.filter(usingSharedAisle);
  actor.idleAt = elapsed + randomBetween(away.length ? [3,8] : [11,22]);
  if (away.length) return;

  const choices = [...officeStops];
  if (!others.some(other => wellnessModes.has(other.mode))) choices.push('gym', 'gym');
  choices.push('restroom');
  if (!others.some(other => other.waterStep)) choices.push('water', 'water');
  const choice = choices[Math.floor(Math.random() * choices.length)];
  if (choice === 'gym') {
    goToRoom(actor,choice);
  } else if (choice === 'restroom') {
    goToRestroom(actor);
  } else if (choice === 'water') {
    actor.waterStep = 'fetch';
    move(actor, [...exitToAisle(actor), [6.25, .4], [6.25, 1.4]], 'waterWalk');
  } else if (choice) {
    actor.idleStop = choice;
    move(actor, [...exitToAisle(actor), ...choice.path], 'idleWalk');
  }
}

function updateLeisurePose(actor, dt) {
  if (actor.walking) return;
  const chat = conversationBreak;
  if (actor.mode === 'chat' && chat) {
    const index = chat.pair.indexOf(actor);
    const other = chat.pair[1 - index];
    if (!other) return;
    const together = other.mode === 'chat' && chat.start > 0;
    const time = together ? elapsed - chat.start : 0;
    const speaking = together && Math.floor(time / 2.5) % 2 === index;
    const pace = time % 2.5;
    const gesture = smooth(0, .45, pace) * (1 - smooth(1.9, 2.5, pace));
    turnToward(actor.root, Math.atan2(other.root.position.x - actor.root.position.x,
      other.root.position.z - actor.root.position.z), dt);
    actor.head.rotation.x = speaking ? .09 * Math.sin(time * 5) : .185 * Math.sin(pace * Math.PI / 2.5) ** 3;
    if (speaking) {
      actor.arms[index].shoulder.rotation.x = -.2 - .67 * gesture + .12 * Math.sin(time * 7);
      actor.arms[index].elbow.rotation.x = -.33 - .43 * gesture;
      actor.mouth.scale.y = 1 + Math.max(0, Math.sin(time * 13)) * .65;
      if (pace < 1.82) actor.mood = '💬';
    } else if (together && pace > 1.64) actor.mood = '🙂';
    return;
  }
  if (actor.mode === 'idleStop' && actor.idleStop) {
    const time = Math.max(0, elapsed - (actor.idleSince ?? elapsed));
    const ease = smooth(0, 1.25, time);
    turnToward(actor.root, actor.idleStop.facing + Math.sin(time * .65) * .12, dt, 3);
    if (actor.idleStop.action === 'window') {
      actor.head.rotation.y = Math.sin(time * .5) * .31 * ease;
      actor.head.rotation.x = -.12 - Math.sin(time * .67) * .13 * ease;
      actor.body.rotation.z = Math.sin(time * .8) * .03;
      const stretch = Math.sin(time * .48) ** 4 * ease;
      for (const arm of actor.arms) arm.shoulder.rotation.x -= .33 * stretch;
      if (time > 2 && time < 3.7) actor.mood = weather === 'rain' ? '🌧️' : weather === 'snow' ? '❄️' : officeHour > 19 ? '🌙' : '☀️';
    } else if (actor.idleStop.action === 'read') {
      actor.head.rotation.x = .15 + .21 * Math.sin(time * .47) ** 4;
      actor.arms[1].shoulder.rotation.x = -.34 - .6 * Math.sin(time * .61) ** 4;
      actor.arms[1].elbow.rotation.x = -.62;
      if (time > 1.3 && time < 3.2) actor.mood = '📖';
    } else if (actor.idleStop.action === 'stretch') {
      const reach = Math.sin(time * .42) ** 4 * ease;
      for (const arm of actor.arms) arm.shoulder.rotation.x = -.18 - reach * 1.28;
    } else {
      actor.head.rotation.x = .08 + Math.sin(time * 1.6) * .035;
      actor.arms[0].elbow.rotation.x = -.58;
    }
  }
  if (actor.liftTrip && !actor.walking && !actor.inLift) actor.mood='🛗';
  const session = actor.wellness;
  if (actor.mode === 'pool' && session?.until) {
    const time = elapsed - session.since;
    const progress = clamp(time / 8.5, 0, 1);
    const forward = Math.sin(Math.PI * progress) * 1.36;
    actor.root.position.x = poolStart[0] - .32 * Math.sin(Math.PI * 2 * progress);
    actor.root.position.z = poolStart[1] + forward;
    actor.body.position.y = .34 + Math.sin(time * 7) * .024;
    actor.body.rotation.x = 1.4 * smooth(0, .22, progress) * (1 - smooth(.82, 1, progress));
    turnToward(actor.root, progress < .5 ? 0 : Math.PI, dt);
    for (const [i, arm] of actor.arms.entries()) {
      arm.shoulder.rotation.x = -.64 + Math.sin(time * 7 + i * Math.PI) * .78;
      arm.elbow.rotation.x = -.75;
      actor.legs[i].hip.rotation.x = Math.sin(time * 9 + i * Math.PI) * .49;
    }
    if (time < 1.25 || (time > 4.3 && time < 5.7)) actor.mood = '💦';
  } else if (actor.mode === 'shower' && session?.until) {
    const time = elapsed - session.since;
    turnToward(actor.root, 0, dt, 4);
    actor.head.rotation.x = -.1 + Math.sin(time * 2) * .14;
    for (const [i, arm] of actor.arms.entries()) {
      const rub = Math.sin(time * 5 + i * 1.9);
      arm.shoulder.rotation.x = -.56 - .8 * Math.sin(time * .83) ** 2 + .16 * rub;
      arm.elbow.rotation.x = -.89 - .4 * rub;
      arm.shoulder.rotation.z = (i ? 1 : -1) * .34;
    }
    if (time < 1.72 || time > 5.4) actor.mood = '🫧';
  }
}

function updateCampusProps(dt) {
  const people = Object.values(actors);
  receptionistHead.rotation.y = Math.PI + Math.sin(elapsed*.63)*.24;
  const showering = people.some(actor => actor.mode === 'shower' && !actor.path.length && actor.wellness?.until);
  for (const [i, drop] of showerParticles.entries()) {
    drop.visible = showering;
    if (showering) drop.position.y = 1.66 - ((elapsed * 2.64 + i * .17) % 1) * 1.45;
  }
  ripples.forEach((ring, i) => {
    const ripple = (elapsed * .34 + i * .24) % 1;
    ring.scale.set(.48 + ripple * .76, .56 + ripple * .63, 1);
    ring.material.opacity = Math.sin(Math.PI * ripple) * .25;
    ring.position.x = Math.sin(i * 2.6) * .53;
    ring.position.z = Math.cos(i * 3.9) * .86;
  });
}

function updateRestroom(actor) {
  const step = actor.restroomStep;
  if (!step || actor.path.length) return;
  if (step.phase === 'enter') {
    step.phase = 'stall';
    step.until = elapsed + randomBetween([4, 7]);
  }
  if (step.phase === 'stall') {
    if (elapsed >= step.until) {
      step.phase = 'sink';
      move(actor, [[restroomStall[0], restroomTurnZ], [restroomSink[0], restroomTurnZ], restroomSink], 'restroom');
    } else {
      actor.sitting = true;
      actor.root.rotation.y = 0;
    }
    return;
  }
  if (step.phase === 'sink') {
    step.phase = 'wash';
    step.until = elapsed + 3.5;
  }
  if (elapsed >= step.until) {
    returnHome(actor);
    return;
  }
  actor.root.rotation.y = Math.PI;
  actor.head.rotation.x = .2;
  for (const [index, arm] of actor.arms.entries()) {
    const scrub = Math.sin(elapsed * 13 + index * Math.PI);
    arm.shoulder.rotation.x = -.82 + scrub * .13;
    arm.elbow.rotation.x = -.84 - scrub * .15;
    arm.shoulder.rotation.z = index === 0 ? .18 : -.18;
  }
  sinkStream.visible = true;
}

function updateActor(actor, dt, hour = officeHour) {
  actor.mood = '';
  actor.walking = actor.path.length > 0;
  if (actor.walking) {
    const to = actor.path[0];
    const speed = mealModes.has(actor.mode) ? 2.65 : transfers.length > 2 ? 4.2 : 2.8;
    const result = walkStep(actor.root,to.x,to.z,speed*dt,walkingPeople(actor),dt,mealModes.has(actor.mode) ? .79 : .73,actor.floor);
    actor.walking = result !== 'wait';
    if (result === 'wait') actor.stuckFor = (actor.stuckFor || 0) + dt;
    else actor.stuckFor = 0;
    if (result === 'arrived') {
      actor.path.shift();
    } else if (actor.stuckFor > .8 && !clearSegment(actor.root.position.x,actor.root.position.z,to.x,to.z,actor.floor)) {
      const rest = actor.path.map(point=>[point.x,point.z]);
      const repaired = approachPath(actor.root.position,rest,actor.floor);
      if (repaired.length) actor.path = repaired;
      actor.stuckFor = 0;
    }
    if (actor.walking) actor.step += dt * 8;
    if (!actor.path.length) {
      if (actor.mode === 'return') {
        actor.mode = 'desk'; actor.sitting = true; actor.visit = null;
        actor.idleStop = null;
        actor.idleAt = elapsed + randomBetween([10, 24]);
      }
      if (actor.mode === 'idleWalk') {
        actor.mode = 'idleStop';
        actor.sitting = Boolean(actor.idleStop.seated);
        actor.idleSince = elapsed;
        actor.idleUntil = elapsed + randomBetween([5, 11]);
      }
      if (actor.mode === 'chatWalk') actor.mode = 'chat';
    }
  } else if (actor.mode === 'desk') {
    turnToward(actor.root, actor.key === "brain" ? 0 : Math.PI, dt, 6);
  }
  actor.walkBlend=lerp(actor.walkBlend||0,actor.walking?1:0,Math.min(1,dt*8));
  const scheduled = roomForHour(hour);
  const inMeeting = actor.mode === 'meeting' && !actor.path.length;
  const speaking = inMeeting && latest?.newsMeeting?.speaker === actor.key;
  if (inMeeting) {
    actor.sitting = true;
    const angle = meetingSeats[actor.key];
    actor.root.rotation.y = Math.atan2(-Math.cos(angle), -Math.sin(angle));
  }
  const resting = !actor.path.length && actor.mode === 'dorm' && scheduled === 'dorm';
  const eating = !actor.path.length && actor.mode === 'canteen' && scheduled === 'canteen';
  const exercising = !actor.path.length && actor.mode === 'gym';
  if (resting || exercising) turnToward(actor.root, 0, dt, 5);
  if (eating) {
    actor.sitting = true;
    actor.root.rotation.y = actor.index % 8 < 4 ? 0 : Math.PI;
  }
  actor.body.rotation.x = resting ? Math.PI / 2 : 0;
  actor.body.rotation.z = 0;
  actor.body.position.z = 0;
  const transferLabel = transfer?.from === actor.key ? (transfer.stage === 'pickup' ? '拿起文件' : '送文件给 ' + roles[transfer.to].name)
    : transfer?.to === actor.key && transfer.stage === 'handover' ? '接收资料' : '';
  const campusLabel = {chatWalk:'去找同事',chat:'小聊',pool:'游泳',shower:'淋浴',lobbyVisit:'路过大堂',
    liftQueued:'等候电梯',liftWalk:'去电梯口',liftBoard:'进电梯',liftRide:'去 '+actor.liftTrip?.to+'F',liftExit:'出电梯'};
  const detail = transferLabel || campusLabel[actor.mode] || (actor.mode === 'restroom' ? (actor.restroomStep?.phase === 'wash' ? '洗手' : '去卫生间') : inMeeting ? (speaking ? actor.task || '发言中' : '聆听') : resting ? '睡觉' : eating ? '用餐' : exercising ? '锻炼' : actor.mode === 'mealApproach' ? (actor.walking ? '一起去食堂' : '排队领餐') : actor.mode === 'mealQueue' ? (actor.servedAt ? '打饭中' : '等候领餐') :
    ['idleWalk', 'idleStop'].includes(actor.mode) ? actor.idleStop.label : actor.task);
  // Keep labels compact; the full activity remains available on hover and in the inspector.
  const labelDetail = transferLabel ? (transfer?.from === actor.key ? '交接' : '接收')
    : inMeeting ? (speaking ? '发言' : '旁听') : campusLabel[actor.mode] || (exercising ? '锻炼' : resting ? '睡觉' : actor.statusLabel || '空闲');
  if (actor.detail.textContent !== labelDetail) actor.detail.textContent = labelDetail;
  if (transferLabel) actor.label.title = transferLabel;
  else actor.label.title = detail || labelDetail;
  actor.pose = lerp(actor.pose, actor.sitting ? 1 : 0, Math.min(1, dt * 7));
  actor.body.position.y = (-.22 + (actor.mode === 'idleStop' ? .25 : 0)) * actor.pose + lerp(Math.sin(elapsed*2+actor.index)*.008,Math.abs(Math.sin(actor.step))*.028,actor.walkBlend);
  if (actor.restroomStep?.phase === 'stall') actor.body.position.y += .08;
  actor.bunkLift = lerp(actor.bunkLift || 0, resting && actor.index % 8 >= 4 ? 1.45 : 0, Math.min(1, dt * 3));
  if (resting) {
    actor.body.position.y = .68 + actor.bunkLift + Math.sin(elapsed * 2) * .008;
    actor.body.position.z = .41;
  }
  if (actor.mode === 'idleStop' && actor.idleStop?.seated) actor.body.position.z = -.49 * actor.pose;
  if (actor.restroomStep?.phase === 'stall' && !actor.path.length) actor.body.position.z = -.29 * actor.pose;
  if (eating || (inMeeting && actor.sitting)) actor.body.position.y += .04;
  for (let i = 0; i < 2; i++) {
    const stride = Math.sin(actor.step+i*Math.PI)*.43*actor.walkBlend;
    actor.legs[i].hip.rotation.x = -actor.pose * 1.35 + stride;
    actor.legs[i].knee.rotation.x = actor.pose * 1.4 + Math.max(0,-stride)*.65;
    const working = actor.active && actor.mode === 'desk';
    actor.arms[i].shoulder.rotation.x = actor.hand ? -1.15 : actor.file.visible && i === 1 ? -.6 : working ? -.55 + Math.sin(elapsed * 9 + i) * .045 : -.08-stride*.7;
    actor.arms[i].elbow.rotation.x = actor.hand ? -.45 : working ? -.9 : actor.file.visible ? -.8 : -.2;
  }
  if (speaking) {
    actor.arms[0].shoulder.rotation.x = -.45 + Math.sin(elapsed * 6) * .32;
    actor.arms[0].elbow.rotation.x = -.6;
  }
  actor.head.rotation.y = actor.walking || actor.active ? 0 : Math.sin(elapsed * .7 + actor.index) * .12;
  updateIdle(actor, scheduled);
  if (actor.mode === 'desk' && !actor.hand && !actor.file.visible) {
    const mouse = Math.floor((elapsed + actor.index * 2) / 4) % 3 === 2;
    const motion = actor.active ? 1.65 : .56;
    for (let i=0;i<2;i++) {
      actor.arms[i].shoulder.rotation.x = -.68 + Math.sin(elapsed * (mouse ? 4 : 15) + i*2)*.06*motion;
      actor.arms[i].elbow.rotation.x = -.97 + Math.sin(elapsed * 12 + i)*.08*motion;
    }
    actor.arms[1].shoulder.rotation.z = mouse ? .34 : .05;
  } else actor.arms[1].shoulder.rotation.z = 0;
  actor.arms[0].shoulder.rotation.z = 0;
  if (actor.mode === 'desk' && actor.active && !actor.hand) {
    const rhythm = elapsed * (actor.key === 'writer' ? 11 : 3);
    if (actor.key === 'research') actor.head.rotation.y = Math.sin(rhythm * .5) * .42;
    else if (actor.key === 'reviewer') actor.arms[1].elbow.rotation.x += Math.sin(rhythm) * .22;
    else if (actor.key === 'brain') actor.head.rotation.x = .13 + Math.sin(rhythm) * .07;
    actor.arms[0].shoulder.rotation.x += Math.sin(rhythm) * .08;
  } else actor.head.rotation.x = 0;
  if (actor.mode === 'desk' && !actor.active && !actor.hand && !actor.file.visible && actor.waterStep !== 'sip') {
    if (elapsed >= actor.gestureAt) {
      actor.gestureDuration = randomBetween([1.6, 2.8]);
      actor.gestureUntil = elapsed + actor.gestureDuration;
      actor.gestureAt = actor.gestureUntil + randomBetween([5, 13]);
    }
    if (elapsed < actor.gestureUntil) {
      const progress = 1 - (actor.gestureUntil - elapsed) / actor.gestureDuration;
      const stretch = Math.sin(Math.PI * progress) ** 2;
      const arm = actor.arms[actor.index % 2];
      arm.shoulder.rotation.x -= .55 * stretch;
      arm.elbow.rotation.x += .65 * stretch;
      actor.head.rotation.x = -.15 * stretch;
    }
  }
  updateWorkPose(actor, dt);
  updateRestroom(actor);
  updateRoomAction(actor, resting ? 'dorm' : eating ? 'canteen' : exercising ? 'gym' : '', dt);
  updateLeisurePose(actor, dt);
}

const cupHand = new THREE.Vector3();
const cupRelease = new THREE.Vector3();
function updateWater(actor) {
  if (!actor.waterStep) return;
  const atDesk = actor.mode === 'desk';
  const arm = actor.arms[1];
  const step = actor.waterStep;
  let age = elapsed - (actor.waterStarted || 0);
  const sign = actor.key === 'brain' ? 1 : -1;
  actor.cup.rotation.set(0,0,0);
  if (step === 'fetch' && !actor.path.length) {
    if (actor.mode !== 'waterWalk') { actor.waterStep = ''; return; }
    actor.sips = 2 + Math.floor(Math.random() * 4);
    actor.remaining = actor.sips;
    actor.waterStep = 'carry';
    returnHome(actor);
  }
  if (step === 'carry' && atDesk) {
    actor.waterStep = 'table'; actor.waterAt = elapsed + 4 + Math.random()*5;
  }
  if (step === 'table' && atDesk && !actor.hand && !actor.file.visible && elapsed >= actor.waterAt) {
    actor.waterStep = 'sip'; actor.waterStarted = elapsed; age = 0;
  }
  if (step === 'sip' && (!atDesk || actor.hand || actor.file.visible)) {
    actor.waterStep = 'table'; actor.waterAt = elapsed + 2;
  } else if (step === 'sip' && age >= 2.4) {
    actor.remaining--;
    actor.waterStep = actor.remaining > 0 ? 'table' : 'empty';
    actor.waterAt = elapsed + 5 + Math.random()*12;
  }
  if (step === 'empty' && atDesk && !latest?.running && !transfer && !transfers.length) {
    actor.waterStep = 'discard';
    move(actor,[...exitToAisle(actor),[6.25,.4],[6.25,3.05]],'binWalk');
  }
  if (step === 'discard' && !actor.path.length && actor.mode === 'binWalk') {
    actor.waterStep = 'throw'; actor.waterStarted = elapsed; age = 0;
  } else if (step === 'discard' && actor.mode !== 'binWalk') {
    actor.waterStep = 'empty';
  }
  if (step === 'throw' && (age >= 1.15 || actor.mode !== 'binWalk')) {
    if (actor.mode === 'binWalk') {
      actor.waterStep = ''; actor.cup.visible = false; returnHome(actor); return;
    }
    actor.waterStep = 'empty';
  }
  const current = actor.waterStep;
  actor.cup.visible = current !== 'fetch' && Boolean(current);
  if (!actor.cup.visible) return;
  const drinking = current === 'sip' ? smooth(.55,.83,age) * (1 - smooth(1.52,1.85,age)) : 0;
  const level = clamp((actor.remaining - smooth(.8,1.55,age) * Number(current === 'sip')) / actor.sips,0,1);
  actor.liquid.visible = level > .005;
  actor.liquid.scale.y = Math.max(.001,level);
  actor.liquid.position.y = -.09 + .085*level;
  if (current === 'table' || current === 'empty') {
    actor.cup.position.set(actor.home.x + sign*.25,1.19,actor.home.z + sign*.65);
    return;
  }
  const throwing = current === 'throw';
  const reach = throwing ? smooth(0,.55,age) : 0;
  arm.shoulder.rotation.x = -.68 - drinking*.8 - reach*.85;
  arm.elbow.rotation.x = -.72 - drinking*1.25 + reach*.38;
  if (drinking) actor.head.rotation.x = -.13*drinking;
  if (throwing) actor.root.rotation.y = Math.PI/2;
  cupHand.set(0,-.23,.08);
  arm.elbow.localToWorld(cupHand);
  floors[actor.floor].worldToLocal(cupHand);
  if (throwing && age > .55) {
    const t = clamp((age-.55)/.56,0,1);
    actor.cup.position.set(lerp(cupRelease.x,6.95,t),lerp(cupRelease.y,.43,t)+Math.sin(t*Math.PI)*.27,lerp(cupRelease.z,3.05,t));
    actor.cup.rotation.z = -t*2;
  } else {
    if (throwing) cupRelease.copy(cupHand);
    const grip = current === 'sip' ? smooth(0,.55,age) * (1-smooth(1.85,2.4,age)) : 1;
    actor.cup.position.set(lerp(actor.home.x + sign*.25,cupHand.x,grip),lerp(1.19,cupHand.y,grip),lerp(actor.home.z + sign*.65,cupHand.z,grip));
    actor.cup.rotation.x = drinking*.72;
  }
}

let officeHour = 0;
function lighting(now) {
  const date = new Date(now + 8 * 3600e3);
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  officeHour = hour;
  updateOfficeHours();
  const daylight = smooth(5.5, 7.5, hour) * (1 - smooth(17, 19.5, hour));
  const sunset = smooth(16, 17.6, hour) * (1 - smooth(18, 19.5, hour));
  const night = 1 - daylight;
  const cycle = Math.floor(now / 240000) % 6;
  weather = weatherChoice === 'auto' ? ['clear', 'rain', 'clear', 'snow', 'clear', 'clear'][cycle] : weatherChoice;
  const overcast = weather !== 'clear';
  campusLights.forEach(({light, glow, power}) => {
    const level = Math.max(.22, night, overcast ? .54 : 0);
    light.intensity = power * level;
    glow.emissiveIntensity = level * 1.8;
  });
  cityLights.opacity = smooth(.35,.95,night);
  cloudMaterial.opacity = daylight * .55;
  cloud.position.x = -3.8 + 7.1 * (.5 + .5 * Math.sin(now / 120000));
  skyMaterial.color.set('#253956').lerp(new THREE.Color('#b6d9df'), daylight).lerp(new THREE.Color('#eab085'), sunset * .8);
  if (overcast) skyMaterial.color.lerp(new THREE.Color(weather === 'rain' ? '#627583' : '#a1b2c6'), .35 + daylight * .53);
  sunOrb.visible = !overcast && hour >= 6 && hour <= 19;
  sunOrb.position.x = lerp(-4.5, 4.5, clamp((hour - 6) / 13, 0, 1));
  sunOrb.position.y = 1.75 + Math.sin(clamp((hour - 6) / 13, 0, 1) * Math.PI) * 1.65;
  moonOrb.visible = !overcast && night > .55;
  starlight.opacity = overcast ? 0 : smooth(.5, .98, night);
  farCity.color.set('#334761').lerp(new THREE.Color('#91a7b1'), daylight);
  moonOrb.position.x = lerp(-4, 4, ((hour + 5) % 24) / 12);
  moonOrb.position.y = 3.1;
  sunLight.intensity = .25 + daylight * (overcast ? 1.45 : 3.0);
  sunLight.color.set('#fff1d4').lerp(new THREE.Color('#ffa761'), sunset);
  hemisphere.intensity = 1.0 + daylight * 1.55;
  hemisphere.color.set('#b9c9df').lerp(new THREE.Color('#fff0d5'), daylight);
  roomLight.intensity = night * 45;
  lampMaterials.forEach(m => { m.emissiveIntensity = night * 2; });
  deskLights.forEach(light => { light.intensity = night * 1.8; });
  fillLight.intensity = .45 + daylight * .35;
  byId('officeView').style.backgroundColor = new THREE.Color('#a5adaf').lerp(new THREE.Color('#ede8dd'), daylight).getStyle();
  byId('skyTxt').textContent = (daylight < .2 ? '夜间' : sunset > .3 ? '落日' : '日间') + ' · ' + ({clear:'晴',rain:'雨',snow:'雪'})[weather];
  byId('ofClock').textContent = String(date.getUTCHours()).padStart(2, '0') + ':' + String(date.getUTCMinutes()).padStart(2, '0');
}

const viewpoints = {
  overview: { x: 1.6, z: -1.8, height: 10.1, width: 17.3 },
  lift2: { x:.8, z:6.12, height:3.9, width:5.2 },
  lift3: { x:.8, z:6.25, height:4.6, width:6.1 },
  lobby: { x:-13.12,z:3.35,height:4.55,width:5.4 },
  spa: { x: 0, z: spa.position.z - .25, height: 4.85, width: 5.94 },
  meeting: { x: meetingX, z: -.3, height: 5.5, width: 6.3 },
  archive: { x: meetingX, z: archiveZ, height: 5.5, width: 6.3 },
  restroom: { x: restroomX, z: restroomZ, height: 3.2, width: 3.7 },
  chairman: { x: 0, z: -8.35, height: 5.3, width: 9.4 },
  work: { x: -1.5, z: 1.75, height: 7.65, width: 12 },
  ...Object.fromEntries(Object.entries(campusRooms).map(([key, area]) => [
    key, { x: area.x, z: roomCenter - .6, height: 6.9, width: 7.5 },
  ])),
};
const viewFloors = {lobby:1,work:2,chairman:2,lift2:2,meeting:2,archive:2,restroom:2,
  lift3:3,canteen:3,gym:3,spa:3,dorm:3};
const summaries = {1:viewpoints.lobby,2:viewpoints.overview,3:{x:0,z:13.27,height:9.8,width:17.05}};
const levelNames = {1:'1F 大堂',2:'2F 办公',3:'3F 生活'};
let selectedView = 'overview', selectedFloor=2, shownFloor=2;
const viewButtons = [...byId('officeViews').querySelectorAll('[data-view]')];
const floorButtons = [...byId('floorViews').querySelectorAll('[data-floor]')];
const liftStatus=byId('liftStatus');
const intake=byId('lobbyIntake');
byId('openReceptionTask').onclick=()=>byId('navChat').click();

function updateOfficeHours() {
  const scheduled = roomForHour(officeHour);
  const label = {
    canteen: '12:00–13:00 / 18:30–19:00 · ' + (scheduled === 'canteen' ? '供餐中' : '停止供餐'),
    dorm: '00:00–06:00 · ' + (scheduled === 'dorm' ? '员工休息中' : '员工休息时段未开始'),
    gym: '器械区 · 连通淋浴与泳池',
    restroom: '经工作区侧门进入',
    lobby:'接待 · 任务收件处',
    lift2:'工位、会议室与档案室',
    lift3:'食堂、健身房与寝室',
    spa: '小泳池 · 淋浴间',
    archive: '按事件保存，持续跟进',
    meeting: '每天 18:00 · ' + (latest?.newsMeeting?.status === 'running' ? '会议进行中' : '新闻会议'),
  };
  byId('officeHours').textContent = label[selectedView] || '';
}

function selectOfficeView(view,level=viewFloors[view] || selectedFloor) {
  selectedView=view;
  selectedFloor=level;
  nextFeaturedVisit=elapsed+1;
  manualZoom=1;
  panX=panY=0;
  cameraTarget=null;
  follow=false;
  byId('followOffice').setAttribute('aria-pressed','false');
  byId('officeFocus').textContent='查看工位';
  for (const button of viewButtons) {
    const key=button.dataset.view;
    button.hidden=key!=='overview' && viewFloors[key]!==selectedFloor;
    button.setAttribute('aria-pressed',String(key===selectedView));
  }
  floorButtons.forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.floor)===selectedFloor)));
  updateOfficeHours();
}
for (const button of viewButtons) button.onclick=()=>selectOfficeView(button.dataset.view);
for (const button of floorButtons) button.onclick=()=>selectOfficeView('overview',Number(button.dataset.floor));
function updateFloorHud() {
  const trip=lift.trip;
  const message = lift.phase==='riding' ? lift.source+'F → '+lift.target+'F · '+roles[trip.actor.key].name :
    lift.phase==='calling' ? '空车前往 '+lift.target+'F' :
    ['arrival','exiting'].includes(lift.phase) ? '已到 '+lift.floor+'F · '+trip.label :
    lift.phase==='approach' && trip ? roles[trip.actor.key].name+' 正在前往电梯口' :
    lift.phase==='idle' ? '停靠 '+lift.floor+'F' : lift.floor+'F · '+(lift.phase==='closing'?'关门':'开门');
  const label=levelNames[shownFloor]+'  /  电梯 '+message;
  if (liftStatus.textContent!==label) liftStatus.textContent=label;
  intake.hidden=shownFloor!==1;
  if (shownFloor===1) {
    const text=latest?.running && latest?.office?.task ? '正在处理 '+latest.office.task : '等待新任务';
    const status=byId('receptionTask');
    if (status.textContent!==text) status.textContent=text;
  }
}


function resize() {
  const { width, height } = stage.getBoundingClientRect(); if (!width || !height) return;
  renderer.setSize(width, height, false);
}
new ResizeObserver(resize).observe(stage);
const projected = new THREE.Vector3();
function updateLabels() {
  const w = stage.clientWidth, h = stage.clientHeight;
  for (const actor of Object.values(actors)) {
    const show=actor.floor===shownFloor && !actor.inLift;
    if (!show) { actor.label.hidden=true; actor.bubble.hidden=true; continue; }
    actor.root.getWorldPosition(projected);
    projected.project(camera);
    const x = clamp((projected.x * .5 + .5) * w, 55, w - 55);
    const y = (1 - (projected.y * .5 + .5)) * h;
    actor.label.hidden = y < 0 || y + 38 > h || Math.abs(projected.x) > 1;
    actor.label.style.transform = `translate(${x}px,${y + 12}px) translateX(-50%)`;
    if (actor.bubble.textContent !== actor.mood) actor.bubble.textContent = actor.mood;
    actor.bubble.hidden = !actor.mood || actor.label.hidden;
    if (!actor.bubble.hidden) {
      actor.root.getWorldPosition(projected);
      projected.y += actor.mode === 'pool' ? 1.17 : actor.body.position.y + 2.03;
      projected.project(camera);
      const bx = (projected.x * .5 + .5) * w, by = (1 - (projected.y * .5 + .5)) * h;
      actor.bubble.style.transform = `translate(${bx}px,${by}px) translate(-50%,-100%)`;
    }
  }
}
let lastFrame = 0, animationFrame = 0, lightAt = -1, screensAt = -1;
let viewX = 0, viewZ = viewpoints.overview.z, viewHalfHeight = viewpoints.overview.height;
let rotating = false, orbitTime = 0, orbit = 0;
let manualZoom = 1, panX = 0, panY = 0;
let gestureZoom = null;
const cameraRight = new THREE.Vector3();
const cameraUp = new THREE.Vector3();

function zoomOffice(factor,clientX,clientY) {
  if (!Number.isFinite(factor) || factor<=0) return;
  const rect=stage.getBoundingClientRect();
  const next=clamp(manualZoom*factor,.55,5);
  if (!rect.height || next===manualZoom) return;
  const x=Number.isFinite(clientX) ? clamp(clientX-rect.left,0,rect.width) : rect.width/2;
  const y=Number.isFinite(clientY) ? clamp(clientY-rect.top,0,rect.height) : rect.height/2;
  const worldShift=(1/manualZoom-1/next)*2*viewHalfHeight/rect.height;
  panX+=(x-rect.width/2)*worldShift;
  panY-=(y-rect.height/2)*worldShift;
  manualZoom=next;
}
window.aiqOfficeMagnify=(factor,x,y)=>{
  if (visible && !document.hidden) zoomOffice(factor,x,y);
};
const officeGestureBridge=window.webkit?.messageHandlers?.officeGesture;
function syncOfficeGesture(active) { officeGestureBridge?.postMessage(Boolean(active)); }
window.addEventListener('office-visibility',event=>syncOfficeGesture(event.detail));
window.addEventListener('pagehide',()=>syncOfficeGesture(false));
byId('officeZoomIn').onclick=()=>zoomOffice(1.24);
byId('officeZoomOut').onclick=()=>zoomOffice(1/1.24);
byId('officeZoomReset').onclick=()=>{manualZoom=1;panX=panY=0;};

stage.addEventListener('wheel',event=>{
  const overControls=event.target.closest?.('#officeInspector, #officeTools, #officeZoom');
  if (!event.ctrlKey && overControls) return;
  event.preventDefault();
  const unit=event.deltaMode===1 ? 16 : event.deltaMode===2 ? stage.clientHeight : 1;
  if (event.ctrlKey) {
    if (gestureZoom===null) zoomOffice(Math.exp(-event.deltaY*unit*.007),event.clientX,event.clientY);
    return;
  }
  const worldPerPixel=2*viewHalfHeight/(manualZoom*Math.max(1,stage.clientHeight));
  panX+=event.deltaX*unit*worldPerPixel;
  panY-=event.deltaY*unit*worldPerPixel;
},{passive:false});

// Browser builds still receive WebKit gestures or Chromium's control-wheel pinch.
stage.addEventListener('gesturestart',event=>{
  event.preventDefault();
  gestureZoom=event.scale||1;
},{passive:false});
stage.addEventListener('gesturechange',event=>{
  if (gestureZoom===null || !Number.isFinite(event.scale) || event.scale<=0) return;
  event.preventDefault();
  zoomOffice(event.scale/gestureZoom,event.clientX,event.clientY);
  gestureZoom=event.scale;
},{passive:false});
stage.addEventListener('gestureend',event=>{
  if(gestureZoom===null)return;
  event.preventDefault();
  gestureZoom=null;
},{passive:false});

const rotateButton = byId('officeRotate');
rotateButton.onclick = () => {
  rotating = !rotating;
  rotateButton.setAttribute('aria-pressed', String(rotating));
  rotateButton.textContent = rotating ? '停止旋转' : '旋转视角';
};
function requestFrame() { if (!animationFrame && visible && !document.hidden) animationFrame = requestAnimationFrame(frame); }
function frame(now) {
  animationFrame = 0;
  if (!visible || document.hidden) return;
  const dt = Math.min(.05, Math.max(0, (now - lastFrame) / 1000)); lastFrame = now; elapsed += dt;
  const wallTime = Date.now();
  officeHour = ((wallTime + 8 * 3600e3) % (24 * 3600e3)) / 3600e3;
  syncMealWindow(wallTime);
  if (elapsed - lightAt > 1) { lighting(wallTime); lightAt = elapsed; }
  updateTransfer(dt);
  const scheduled = roomForHour(officeHour);
  featuredVisit(scheduled);
  updateConversation(scheduled);
  sinkStream.visible = false;
  for (const actor of Object.values(actors)) {
    updateRoomRoutine(actor, officeHour);
    updateActor(actor, dt);
    updateWater(actor);
  }
  updateWindow(wallTime);
  const servingHours = scheduled === 'canteen';
  updateCook(dt, servingHours, officeHour);
  updateLift(dt);
  updateCampusProps(dt);
  if (mealWindow && elapsed - mealSavedAt >= 1) { saveMeal(); mealSavedAt = elapsed; }
  for (const {puff, x, phase} of mealSteam) {
    puff.visible = servingHours;
    const rise = (elapsed * .56 + phase + 8) % 1;
    puff.position.x = x + Math.sin(rise * 5) * .065;
    puff.position.y = 1.02 + rise * .31;
    puff.scale.setScalar(Math.sin(Math.PI * rise) * (1 + rise));
  }
  if (elapsed - screensAt > .25) { updateScreens(elapsed); screensAt = elapsed; }
  if (rotating) orbitTime += dt;
  orbit = lerp(orbit, rotating ? Math.sin(orbitTime * .32) * Math.PI / 7.5 : 0, Math.min(1, dt * 5));
  const subject = actors[(follow && transfer?.from) || cameraTarget];
  const level=subject?.floor || selectedFloor;
  const levelChanged=shownFloor!==level;
  shownFloor=level;
  for (const [key,layer] of Object.entries(floors)) layer.visible=Number(key)===level;
  const offset=floors[level].position;
  elevatorCar.visible=['riding','calling'].includes(lift.phase) && Math.abs(elevatorCar.position.y-offset.y)<5.3;
  const view = subject ? { height:4.2,width:5 } : selectedView==='overview' ? summaries[level] : viewpoints[selectedView];
  const aspect=stage.clientWidth/Math.max(1,stage.clientHeight);
  const motion=levelChanged?1:Math.min(1,dt*4);
  const x=subject ? subject.inLift ? bays[level].car[0] : subject.root.position.x : view.x;
  const z=subject ? subject.inLift ? bays[level].car[1] : subject.root.position.z : view.z;
  viewX=lerp(viewX,x,motion);
  viewZ=lerp(viewZ,z,motion);
  viewHalfHeight=lerp(viewHalfHeight,Math.max(view.height,Math.min(view.width/Math.max(.05,aspect),view.height*1.35)),motion); // cap: narrow embedded pane crops side rooms instead of shrinking everyone
  const halfHeight = viewHalfHeight / manualZoom;
  camera.left = -halfHeight * aspect;
  camera.right = halfHeight * aspect;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.updateProjectionMatrix();
  camera.position.set(offset.x+viewX+.4+Math.sin(orbit)*18,offset.y+15,offset.z+viewZ+Math.cos(orbit)*18);
  camera.lookAt(offset.x+viewX,offset.y+.6,offset.z+viewZ);
  sunLight.position.set(offset.x+viewX-6,offset.y+11,offset.z+viewZ-3);
  sunLight.target.position.set(offset.x+viewX,offset.y,offset.z+viewZ);
  cameraRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
  cameraUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
  camera.position.addScaledVector(cameraRight, panX).addScaledVector(cameraUp, panY);
  camera.updateMatrixWorld();
  meeting.visible = selectedView !== 'archive' || Boolean(subject);
  updateFloorHud();
  stage.dataset.activity = Object.values(actors).map(actor => actor.mode).filter(mode => mode !== 'desk').join(',');
  stage.dataset.lift=lift.phase;
  stage.dataset.liftFloor=lift.floor;
  const chairmanDoorOpen = shownFloor === 2 && Object.values(actors).some(actor =>
    actor.floor === 2 && Math.abs(actor.root.position.x) < 1.25 &&
    Math.abs(actor.root.position.z - chairmanFront) < 1.55);
  for (const { leaf, side } of chairmanDoors)
    leaf.position.x = lerp(leaf.position.x, side * (chairmanDoorOpen ? 1.66 : .55), .16);
  renderer.render(scene, camera); updateLabels();
  frameCount++; frameMs += dt;
  if (frameMs > 2) {
    stage.dataset.fps = String(Math.round(frameCount / frameMs));
    stage.dataset.drawCalls = renderer.info.render.calls;
    frameCount = 0; frameMs = 0;
  }
  stage.dataset.transfer = transfer ? `${transfer.from} → ${transfer.to}` : '';
  stage.dataset.pending = transfers.length;
  stage.dataset.transferStage = transfer?.stage || '';
  stage.dataset.working = Object.values(actors).filter(actor => actor.active && actor.mode === 'desk').map(actor => actor.key).join(',');
  requestFrame();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveMeal(); lastFrame = performance.now(); requestFrame(); });
window.addEventListener('pagehide', saveMeal);
byId('ofc').addEventListener('webglcontextlost', event => {
  event.preventDefault(); byId('officeError').hidden = false;
  byId('officeError').textContent = '图形连接暂时中断，请重新打开办公室。';
});
selectOfficeView('overview',2);
lighting(Date.now()); resize();
// Standalone HUD page: nobody dispatches the original app's
// 'office-visibility' event, so start the render loop ourselves —
// without this the canvas stays blank and labels stack at 0,0.
lastFrame = performance.now();
requestFrame();
