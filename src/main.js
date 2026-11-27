import * as THREE from 'three';
import { io } from 'socket.io-client';
import './style.css';

// ==========================================
// 1. GAME SCENE
// ==========================================

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x91a4ae);
scene.fog = new THREE.Fog(0x91a4ae, 35, 110);

const camera = new THREE.PerspectiveCamera(
  75, window.innerWidth / window.innerHeight, 0.1, 200
);

camera.position.set(0, 1.7, 35);
camera.rotation.order = 'YXZ';
scene.add(camera);

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance'
});

renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = false;

document.querySelector('#game').appendChild(renderer.domElement);

// LIGHTING
scene.add(new THREE.HemisphereLight(0xffffff, 0x46505b, 2));

const sunlight = new THREE.DirectionalLight(0xffffff, 2);
sunlight.position.set(-20, 35, 15);
scene.add(sunlight);

// ==========================================
// 2. BATTLEFIELD
// ==========================================

function createBox(x, y, z, w, h, d, color) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness: 0.9 })
  );

  mesh.position.set(x, y, z);
  scene.add(mesh);
  return mesh;
}

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(100, 100),
  new THREE.MeshStandardMaterial({ color: 0x555d60 })
);

ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const grid = new THREE.GridHelper(100, 50, 0x89918d, 0x737b77);
grid.position.y = 0.02;
scene.add(grid);

// Boundary walls
createBox(0, 4, -50, 100, 8, 2, 0x39454c);
createBox(0, 4, 50, 100, 8, 2, 0x39454c);
createBox(-50, 4, 0, 2, 8, 100, 0x39454c);
createBox(50, 4, 0, 2, 8, 100, 0x39454c);

// Buildings
function createBuilding(x, z, w, h, d, color) {
  createBox(x, h / 2, z, w, h, d, color);
  createBox(x, h + 0.25, z, w + 0.5, 0.5, d + 0.5, 0x30383d);

  createBox(x, 1.4, z + d / 2 + 0.02,
    1.8, 2.8, 0.12, 0x22282b);

  createBox(x - w / 4, h * 0.65, z + d / 2 + 0.04,
    1.5, 1, 0.1, 0x253947);

  createBox(x + w / 4, h * 0.65, z + d / 2 + 0.04,
    1.5, 1, 0.1, 0x253947);
}

createBuilding(-22, -18, 15, 9, 13, 0x777b75);
createBuilding(22, -18, 15, 9, 13, 0x777b75);
createBuilding(-22, 18, 15, 8, 13, 0x625f58);
createBuilding(22, 18, 15, 8, 13, 0x625f58);

// Central cover
createBox(0, 1.2, -12, 12, 2.4, 2, 0x68716d);
createBox(-12, 1, 0, 3, 2, 8, 0x5b645f);
createBox(12, 1, 0, 3, 2, 8, 0x5b645f);

// Crates
const cratePositions = [
  [-7, 10], [7, 10],
  [-15, -8], [15, -8],
  [-7, -25], [7, -25],
  [-30, 2], [30, 2],
  [-30, 30], [30, 30]
];

cratePositions.forEach(([x, z], i) => {
  const size = i % 2 === 0 ? 2.5 : 3.5;
  createBox(x, size / 2, z, size, size, size, 0x826b4f);
});

// ==========================================
// 3. COLLISION AREAS FOR AI MOVEMENT
// ==========================================

const blockedAreas = [
  { x: -22, z: -18, w: 15, d: 13 },
  { x: 22, z: -18, w: 15, d: 13 },
  { x: -22, z: 18, w: 15, d: 13 },
  { x: 22, z: 18, w: 15, d: 13 },

  { x: 0, z: -12, w: 12, d: 2 },
  { x: -12, z: 0, w: 3, d: 8 },
  { x: 12, z: 0, w: 3, d: 8 },

  ...cratePositions.map(([x, z], i) => {
    const size = i % 2 === 0 ? 2.5 : 3.5;
    return { x, z, w: size, d: size };
  })
];

function isBlocked(x, z, radius = 0.65) {
  if (x < -47 || x > 47 || z < -47 || z > 47) {
    return true;
  }

  return blockedAreas.some(area =>
    x > area.x - area.w / 2 - radius &&
    x < area.x + area.w / 2 + radius &&
    z > area.z - area.d / 2 - radius &&
    z < area.z + area.d / 2 + radius
  );
}

// ==========================================
// 4. GAME STATE AND HUD
// ==========================================

let playing = false;
let lanMode = false;
let lanSocket = null;
let localPlayerId = null;
let networkTimer = 0;
const remotePlayers = new Map();
let locked = false;
let yaw = 0;
let pitch = 0;

let playerHealth = 100;
let playerAlive = true;
let playerKills = 0;
let blueScore = 0;
let redScore = 0;

let playerInvulnerableUntil = 0;
let lastPlayerDamageTime = 0;

const magazineSize = 30;
let ammo = 30;
let reserveAmmo = 90;
let isReloading = false;
let fireInterval = null;

const ammoCounter = document.querySelector('#ammoCounter');
const killCounter = document.querySelector('#killCounter');
const healthCounter = document.querySelector('#healthCounter');
const teamScore = document.querySelector('#teamScore');
const statusElement = document.querySelector('#status');
const crosshair = document.querySelector('.crosshair');

function updateHUD() {
  ammoCounter.textContent = `AMMO ${ammo} / ${reserveAmmo}`;
  killCounter.textContent = `KILLS ${playerKills}`;
  healthCounter.textContent = `${playerHealth} HP`;
  teamScore.textContent = `BLUE ${blueScore} - ${redScore} RED`;
}

updateHUD();

// ==========================================
// 5. PLAYER GUN
// ==========================================

const gun = new THREE.Group();

const gunMaterial = new THREE.MeshStandardMaterial({
  color: 0x20282b,
  roughness: 0.7
});

const gunBody = new THREE.Mesh(
  new THREE.BoxGeometry(0.18, 0.16, 0.55),
  gunMaterial
);

gunBody.position.set(0.32, -0.25, -0.58);
gun.add(gunBody);

const gunBarrel = new THREE.Mesh(
  new THREE.CylinderGeometry(0.035, 0.035, 0.6, 10),
  new THREE.MeshStandardMaterial({ color: 0x555e62 })
);

gunBarrel.rotation.x = Math.PI / 2;
gunBarrel.position.set(0.32, -0.19, -0.99);
gun.add(gunBarrel);

camera.add(gun);

const muzzleFlash = new THREE.PointLight(0xffbd65, 0, 4);
muzzleFlash.position.set(0.32, -0.19, -1.1);
camera.add(muzzleFlash);

// ==========================================
// 6. 5V5 AI BOT SYSTEM
// ==========================================

const trainingBots = [];
const targetMeshes = [];

const blueMaterial = new THREE.MeshStandardMaterial({
  color: 0x2469be,
  roughness: 0.75
});

const redMaterial = new THREE.MeshStandardMaterial({
  color: 0xb52e32,
  roughness: 0.75
});

const headMaterial = new THREE.MeshStandardMaterial({
  color: 0xc99570
});

const legMaterial = new THREE.MeshStandardMaterial({
  color: 0x303943
});

function createTrainingBot(x, z, id, team) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  const bot = {
    id,
    team,
    group,
    hp: 100,
    alive: true,
    spawnX: x,
    spawnZ: z,
    speed: team === 'blue' ? 3.0 : 3.3,
    cooldown: Math.random() * 1.5,
    respawning: false
  };

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 1.05, 0.4),
    team === 'blue' ? blueMaterial : redMaterial
  );

  body.position.y = 1.35;
  body.userData.bot = bot;
  group.add(body);
  targetMeshes.push(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.29, 12, 10),
    headMaterial
  );

  head.position.y = 2.08;
  head.userData.bot = bot;
  head.userData.isHead = true;
  group.add(head);
  targetMeshes.push(head);

  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(0.23, 0.75, 0.3),
      legMaterial
    );

    leg.position.set(side * 0.2, 0.42, 0);
    leg.userData.bot = bot;
    group.add(leg);
    targetMeshes.push(leg);
  }

  scene.add(group);
  trainingBots.push(bot);
  return bot;
}

// BLUE TEAM: 4 AI teammates + human player
createTrainingBot(-7, 29, 1, 'blue');
createTrainingBot(7, 29, 2, 'blue');
createTrainingBot(-14, 34, 3, 'blue');
createTrainingBot(14, 34, 4, 'blue');

// RED TEAM: 5 enemy AI bots
createTrainingBot(-12, -5, 5, 'red');
createTrainingBot(12, -5, 6, 'red');
createTrainingBot(0, -30, 7, 'red');
createTrainingBot(-35, 5, 8, 'red');
createTrainingBot(35, 5, 9, 'red');

// ==========================================
// 7. TEAM TARGETING AND AI NAVIGATION
// ==========================================

function getBotPosition(bot) {
  return new THREE.Vector3(
    bot.group.position.x,
    1.1,
    bot.group.position.z
  );
}

function findNearestEnemy(bot) {
  let nearest = null;
  let nearestDistance = Infinity;

  for (const other of trainingBots) {
    if (!other.alive || other.team === bot.team) continue;

    const distance = Math.hypot(
      other.group.position.x - bot.group.position.x,
      other.group.position.z - bot.group.position.z
    );

    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = {
        kind: 'bot',
        bot: other,
        x: other.group.position.x,
        z: other.group.position.z,
        distance: nearestDistance
      };
    }
  }

  // Red enemies can also attack the human player.
  if (bot.team === 'red' && playerAlive) {
    const distance = Math.hypot(
      camera.position.x - bot.group.position.x,
      camera.position.z - bot.group.position.z
    );

    if (distance < nearestDistance) {
      nearest = {
        kind: 'player',
        x: camera.position.x,
        z: camera.position.z,
        distance
      };
    }
  }

  return nearest;
}

// Simple obstacle-aware movement.
// Tries several directions when the direct route is blocked.
function moveBot(bot, target, delta) {
  const dx = target.x - bot.group.position.x;
  const dz = target.z - bot.group.position.z;
  const distance = Math.hypot(dx, dz);

  if (distance < 9 || distance === 0) return;

  const baseX = dx / distance;
  const baseZ = dz / distance;

  const angles = [0, 0.65, -0.65, 1.2, -1.2, Math.PI];

  for (const angle of angles) {
    const dirX = baseX * Math.cos(angle) - baseZ * Math.sin(angle);
    const dirZ = baseX * Math.sin(angle) + baseZ * Math.cos(angle);

    const nextX = bot.group.position.x + dirX * bot.speed * delta;
    const nextZ = bot.group.position.z + dirZ * bot.speed * delta;

    if (!isBlocked(nextX, nextZ)) {
      bot.group.position.x = nextX;
      bot.group.position.z = nextZ;
      break;
    }
  }
}

// ==========================================
// 8. DAMAGE, ELIMINATION AND RESPAWN
// ==========================================

function damageBot(bot, damage, killerTeam, playerKill = false) {
  if (!bot || !bot.alive) return;

  bot.hp -= damage;

  if (bot.hp <= 0) {
    bot.hp = 0;
    bot.alive = false;
    bot.group.visible = false;

    if (killerTeam === 'blue') {
      blueScore++;
    } else {
      redScore++;
    }

    if (playerKill) {
      playerKills++;
    }

    updateHUD();

    window.setTimeout(() => {
      bot.hp = 100;
      bot.alive = true;
      bot.group.position.set(bot.spawnX, 0, bot.spawnZ);
      bot.group.visible = true;
      bot.cooldown = 1.5;
    }, 4000);
  }
}

function damagePlayer(damage) {
  if (!playerAlive) return;

  const now = Date.now();

  if (now < playerInvulnerableUntil) return;
  if (now - lastPlayerDamageTime < 350) return;

  lastPlayerDamageTime = now;
  playerHealth = Math.max(0, playerHealth - damage);

  updateHUD();

  if (playerHealth <= 0) {
    playerAlive = false;
    redScore++;
    updateHUD();

    statusElement.textContent = 'ELIMINATED';

    window.setTimeout(() => {
      camera.position.set(0, 1.7, 35);
      yaw = 0;
      pitch = 0;
      camera.rotation.set(0, 0, 0);

      playerHealth = 100;
      playerAlive = true;
      playerInvulnerableUntil = Date.now() + 2500;

      updateHUD();
      statusElement.textContent = 'IN BATTLE';
    }, 3500);
  }
}

// ==========================================
// 9. AI COMBAT
// ==========================================

function updateAI(delta) {
  for (const bot of trainingBots) {
    if (!bot.alive) continue;

    bot.cooldown -= delta;

    const target = findNearestEnemy(bot);
    if (!target) continue;

    // Face the enemy.
    const dx = target.x - bot.group.position.x;
    const dz = target.z - bot.group.position.z;

    bot.group.rotation.y = Math.atan2(dx, dz);

    // Move closer to enemy.
    moveBot(bot, target, delta);

    // Attack when enemy is in range.
    if (target.distance <= 25 && bot.cooldown <= 0) {
      bot.cooldown = 1.1 + Math.random() * 0.8;

      // Chance of hitting increases at closer distance.
      const accuracy = target.distance < 10 ? 0.8 : 0.55;

      if (Math.random() < accuracy) {
        if (target.kind === 'player') {
          damagePlayer(7 + Math.floor(Math.random() * 5));
        } else {
          damageBot(
            target.bot,
            18 + Math.floor(Math.random() * 8),
            bot.team
          );
        }
      }
    }
  }
}

// ==========================================
// 10. PLAYER SHOOTING
// ==========================================

const shotRaycaster = new THREE.Raycaster();
shotRaycaster.far = 80;

const screenCenter = new THREE.Vector2(0, 0);

function showTracer(hitPoint) {
  const start = new THREE.Vector3();
  muzzleFlash.getWorldPosition(start);

  const direction = new THREE.Vector3();
  camera.getWorldDirection(direction);

  const end = hitPoint
    ? hitPoint.clone()
    : start.clone().add(direction.multiplyScalar(45));

  const geometry = new THREE.BufferGeometry().setFromPoints([
    start, end
  ]);

  const material = new THREE.LineBasicMaterial({
    color: 0xffd78a
  });

  const tracer = new THREE.Line(geometry, material);
  scene.add(tracer);

  window.setTimeout(() => {
    scene.remove(tracer);
    geometry.dispose();
    material.dispose();
  }, 65);
}

function shoot() {
  if (!playing || !playerAlive || isReloading) return false;

  if (ammo <= 0) {
    statusElement.textContent = 'RELOAD';
    return false;
  }

  ammo--;
  updateHUD();

  muzzleFlash.intensity = 3;

  window.setTimeout(() => {
    muzzleFlash.intensity = 0;
  }, 45);

  camera.updateMatrixWorld(true);
  shotRaycaster.setFromCamera(screenCenter, camera);

  // LAN shots are checked by the game server.
  if (lanMode) {
    if (lanSocket?.connected) {
      lanSocket.emit('playerShoot');
    }
    return true;
  }

  // Solo mode: player can only damage RED bots.
  const aliveTargets = targetMeshes.filter(mesh =>
    mesh.userData.bot.alive &&
    mesh.userData.bot.team === 'red'
  );

  const hits = shotRaycaster.intersectObjects(aliveTargets, false);
  const hit = hits.length > 0 ? hits[0] : null;

  showTracer(hit ? hit.point : null);

  if (hit) {
    const bot = hit.object.userData.bot;
    const damage = hit.object.userData.isHead ? 100 : 34;

    damageBot(bot, damage, 'blue', true);

    crosshair.classList.add('hit');

    window.setTimeout(() => {
      crosshair.classList.remove('hit');
    }, 100);
  }

  return true;
}

// Automatic fire
function stopFiring() {
  if (fireInterval !== null) {
    window.clearInterval(fireInterval);
    fireInterval = null;
  }
}

function startFiring(event) {
  if (event?.cancelable) event.preventDefault();
  if (fireInterval !== null) return;

  if (!shoot()) return;

  fireInterval = window.setInterval(() => {
    if (!shoot()) stopFiring();
  }, 140);
}

// ==========================================
// 11. RELOAD
// ==========================================

function reloadWeapon() {
  if (!playing || !playerAlive || isReloading) return;
  if (ammo >= magazineSize || reserveAmmo <= 0) return;

  stopFiring();

  isReloading = true;
  statusElement.textContent = 'RELOADING';

  window.setTimeout(() => {
    const needed = magazineSize - ammo;
    const amount = Math.min(needed, reserveAmmo);

    ammo += amount;
    reserveAmmo -= amount;

    isReloading = false;
    updateHUD();

    statusElement.textContent = 'IN BATTLE';
  }, 1100);
}

// ==========================================
// 12. PLAYER MOVEMENT - PC AND ANDROID
// ==========================================

const keys = new Set();
const touchMove = { x: 0, y: 0 };

const isMobile =
  window.matchMedia('(pointer: coarse)').matches ||
  navigator.maxTouchPoints > 0;

const movePad = document.querySelector('#movePad');
const moveKnob = document.querySelector('#moveKnob');
const lookZone = document.querySelector('#lookZone');
const fireButton = document.querySelector('#fireButton');
const reloadButton = document.querySelector('#reloadButton');

function updateLook(dx, dy) {
  yaw -= dx * 0.004;
  pitch -= dy * 0.004;

  pitch = THREE.MathUtils.clamp(
    pitch,
    -Math.PI / 2.2,
    Math.PI / 2.2
  );

  camera.rotation.set(pitch, yaw, 0);
}

// Start game
document.querySelector('#startBtn').addEventListener('click', () => {
  if (isMobile) {
    playing = true;
    document.body.classList.add('playing');
    document.querySelector('#overlay').classList.add('hidden');
    statusElement.textContent = 'IN BATTLE';
  } else {
    renderer.domElement.requestPointerLock();
  }
});

// Desktop pointer lock
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;

  if (!isMobile) {
    playing = locked;

    document.body.classList.toggle('playing', locked);
    document.querySelector('#overlay').classList.toggle('hidden', locked);

    statusElement.textContent =
      locked ? 'IN BATTLE' : 'PAUSED';

    if (!locked) stopFiring();
  }
});

// Desktop mouse look
document.addEventListener('mousemove', event => {
  if (!locked) return;
  updateLook(event.movementX, event.movementY);
});

// Keyboard movement and reload
document.addEventListener('keydown', event => {
  keys.add(event.code);

  if (event.code === 'KeyR') {
    reloadWeapon();
  }
});

document.addEventListener('keyup', event => {
  keys.delete(event.code);
});

// Joystick
let movePointerId = null;
const maxStick = 48;

function handleJoystick(event) {
  const rect = movePad.getBoundingClientRect();

  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;

  let dx = event.clientX - centerX;
  let dy = event.clientY - centerY;

  const distance = Math.hypot(dx, dy);
  const scale = Math.min(1, maxStick / (distance || 1));

  dx *= scale;
  dy *= scale;

  touchMove.x = dx / maxStick;
  touchMove.y = -dy / maxStick;

  moveKnob.style.transform =
    `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
}

movePad.addEventListener('pointerdown', event => {
  event.preventDefault();

  movePointerId = event.pointerId;
  movePad.setPointerCapture(event.pointerId);

  handleJoystick(event);
});

movePad.addEventListener('pointermove', event => {
  if (event.pointerId !== movePointerId) return;
  handleJoystick(event);
});

function resetJoystick(event) {
  if (event.pointerId !== movePointerId) return;

  movePointerId = null;
  touchMove.x = 0;
  touchMove.y = 0;

  moveKnob.style.transform = 'translate(-50%, -50%)';
}

movePad.addEventListener('pointerup', resetJoystick);
movePad.addEventListener('pointercancel', resetJoystick);

// Mobile camera
let lookPointerId = null;
let lastLookX = 0;
let lastLookY = 0;

lookZone.addEventListener('pointerdown', event => {
  event.preventDefault();

  lookPointerId = event.pointerId;
  lastLookX = event.clientX;
  lastLookY = event.clientY;

  lookZone.setPointerCapture(event.pointerId);
});

lookZone.addEventListener('pointermove', event => {
  if (event.pointerId !== lookPointerId) return;

  const dx = event.clientX - lastLookX;
  const dy = event.clientY - lastLookY;

  lastLookX = event.clientX;
  lastLookY = event.clientY;

  updateLook(dx, dy);
});

function stopLooking(event) {
  if (event.pointerId === lookPointerId) {
    lookPointerId = null;
  }
}

lookZone.addEventListener('pointerup', stopLooking);
lookZone.addEventListener('pointercancel', stopLooking);

// Mobile shooting and reload
fireButton.addEventListener('pointerdown', event => {
  fireButton.setPointerCapture(event.pointerId);
  startFiring(event);
});

fireButton.addEventListener('pointerup', stopFiring);
fireButton.addEventListener('pointercancel', stopFiring);
fireButton.addEventListener('lostpointercapture', stopFiring);

reloadButton.addEventListener('click', reloadWeapon);

// PC mouse shooting
document.addEventListener('mousedown', event => {
  if (!isMobile && locked && event.button === 0) {
    startFiring(event);
  }
});

document.addEventListener('mouseup', stopFiring);
window.addEventListener('blur', stopFiring);

// ==========================================

// ==========================================
// LAN MULTIPLAYER CLIENT
// ==========================================

const lanMenuBtn = document.querySelector('#lanMenuBtn');
const lanPanel = document.querySelector('#lanPanel');
const joinLanBtn = document.querySelector('#joinLanBtn');
const backMenuBtn = document.querySelector('#backMenuBtn');
const lanStatus = document.querySelector('#lanStatus');
const lanRoster = document.querySelector('#lanRoster');
const playerNameInput = document.querySelector('#playerNameInput');

const remoteBodyMaterials = {
  BLUE: new THREE.MeshStandardMaterial({ color: 0x2585ed }),
  RED: new THREE.MeshStandardMaterial({ color: 0xe23c3c })
};

const remoteHeadMaterial = new THREE.MeshStandardMaterial({
  color: 0xc99570
});

function createRemotePlayer(data) {
  if (!data || !data.id || data.id === localPlayerId) return;

  if (remotePlayers.has(data.id)) {
    updateRemotePlayer(data);
    return;
  }

  const group = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 1.05, 0.4),
    remoteBodyMaterials[data.team] || remoteBodyMaterials.BLUE
  );

  body.position.y = 1.35;
  group.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.29, 12, 10),
    remoteHeadMaterial
  );

  head.position.y = 2.08;
  group.add(head);

  scene.add(group);

  remotePlayers.set(data.id, group);
  updateRemotePlayer(data);
}

function updateRemotePlayer(data) {
  if (!data || !data.id || data.id === localPlayerId) return;

  if (!remotePlayers.has(data.id)) {
    createRemotePlayer(data);
    return;
  }

  const group = remotePlayers.get(data.id);

  if (Number.isFinite(data.x) && Number.isFinite(data.z)) {
    group.position.set(data.x, 0, data.z);
  }

  if (Number.isFinite(data.yaw)) {
    group.rotation.y = data.yaw;
  }

  group.visible = data.alive !== false;
}

function removeRemotePlayer(id) {
  const group = remotePlayers.get(id);
  if (!group) return;

  scene.remove(group);
  remotePlayers.delete(id);
}

function clearRemotePlayers() {
  for (const id of remotePlayers.keys()) {
    removeRemotePlayer(id);
  }
}

function renderLANLobby(players, scores = { BLUE: 0, RED: 0 }) {
  lanRoster.replaceChildren();

  let blue = 0;
  let red = 0;

  players.forEach(player => {
    if (player.team === 'BLUE') blue++;
    if (player.team === 'RED') red++;

    const item = document.createElement('div');
    item.className =
      'lan-player ' + (player.team === 'BLUE' ? 'blue' : 'red');

    item.textContent =
      `${player.team} | ${player.name}` +
      (player.id === localPlayerId ? ' (YOU)' : '');

    lanRoster.appendChild(item);
  });

  if (teamScore) {
    teamScore.textContent =
      `BLUE ${scores.BLUE || 0} - ${scores.RED || 0} RED`;
  }

  lanStatus.textContent =
    `CONNECTED PLAYERS: ${players.length}/10 | BLUE ${blue} - RED ${red}`;
}

function connectToLAN() {
  if (lanSocket) {
    lanSocket.disconnect();
    lanSocket = null;
  }

  const name =
    (playerNameInput.value.trim() || 'Player').slice(0, 16);

  lanStatus.textContent = 'CONNECTING TO LAN SERVER...';
  joinLanBtn.disabled = true;

  // The game must be opened from the local host address.
  // Example: http://192.168.1.10:3000
  lanSocket = io(window.location.origin, {
    transports: ['websocket', 'polling'],
    timeout: 10000
  });

  lanSocket.on('connect', () => {
    lanStatus.textContent = 'CONNECTED. JOINING MATCH...';
    lanSocket.emit('joinMatch', { name });
  });

  lanSocket.on('joined', data => {
    localPlayerId = data.player.id;
    lanMode = true;
    playing = true;
    playerAlive = true;
    playerHealth = 100;

    camera.position.set(
      data.player.x,
      1.7,
      data.player.z
    );

    yaw = data.player.yaw || 0;
    pitch = data.player.pitch || 0;
    camera.rotation.set(pitch, yaw, 0);

    // AI bots are used in Solo mode only.
    trainingBots.forEach(bot => {
      bot.group.visible = false;
    });

    // Add other connected human players.
    clearRemotePlayers();

    data.players.forEach(player => {
      if (player.id !== localPlayerId) {
        createRemotePlayer(player);
      }
    });

    updateHUD();
    renderLANLobby(data.players, data.scores);

    lanPanel.classList.remove('active');
    document.querySelector('#overlay').classList.add('hidden');
    document.body.classList.add('playing');

    statusElement.textContent = 'LAN MATCH';

    joinLanBtn.disabled = false;

    if (!isMobile) {
      renderer.domElement.requestPointerLock();
    }
  });

  lanSocket.on('playerJoined', player => {
    createRemotePlayer(player);
    lanStatus.textContent = `${player.name} joined the match.`;
  });

  lanSocket.on('playerState', player => {
    updateRemotePlayer(player);
  });

  lanSocket.on('playerLeft', id => {
    removeRemotePlayer(id);
    lanStatus.textContent = 'A player left the match.';
  });

  lanSocket.on('lobbyUpdate', players => {
    renderLANLobby(players);
    players.forEach(updateRemotePlayer);
  });

  lanSocket.on('scoreUpdate', scores => {
    if (teamScore) {
      teamScore.textContent =
        `BLUE ${scores.BLUE || 0} - ${scores.RED || 0} RED`;
    }
  });

  lanSocket.on('playerDamaged', data => {
    if (data.id === localPlayerId) {
      playerHealth = data.health;
      updateHUD();

      if (playerHealth <= 0) {
        playerAlive = false;
        statusElement.textContent = 'ELIMINATED';
        stopFiring();
      }
    }
  });

  lanSocket.on('playerEliminated', data => {
    if (data.victimId !== localPlayerId) {
      const victim = remotePlayers.get(data.victimId);
      if (victim) victim.visible = false;
    }

    if (data.attackerId === localPlayerId) {
      playerKills++;
      updateHUD();
      statusElement.textContent = 'ELIMINATION';
    }

    if (data.victimId === localPlayerId) {
      playerAlive = false;
      statusElement.textContent = 'ELIMINATED';
      stopFiring();
    }
  });

  lanSocket.on('playerRespawned', data => {
    if (data.id === localPlayerId) {
      camera.position.set(data.x, 1.7, data.z);
      playerHealth = 100;
      playerAlive = true;
      yaw = 0;
      pitch = 0;
      camera.rotation.set(0, 0, 0);
      statusElement.textContent = 'LAN MATCH';
      updateHUD();
    } else {
      const remote = remotePlayers.get(data.id);
      if (remote) {
        remote.position.set(data.x, 0, data.z);
        remote.visible = true;
      }
    }
  });

  lanSocket.on('joinRejected', data => {
    lanStatus.textContent = data.message;
    joinLanBtn.disabled = false;
  });

  lanSocket.on('connect_error', error => {
    lanStatus.textContent =
      'CONNECTION FAILED: ' + error.message;
    joinLanBtn.disabled = false;
  });

  lanSocket.on('disconnect', () => {
    joinLanBtn.disabled = false;

    if (lanMode) {
      playing = false;
      lanMode = false;
      document.body.classList.remove('playing');
      document.querySelector('#overlay').classList.remove('hidden');
      statusElement.textContent = 'DISCONNECTED';
      lanStatus.textContent = 'Connection to LAN server lost.';
      clearRemotePlayers();
    }
  });
}

// Open LAN menu
lanMenuBtn.addEventListener('click', () => {
  lanPanel.classList.add('active');
  lanStatus.textContent =
    'Open the game using the host device LAN address.';
});

// Back to main menu
backMenuBtn.addEventListener('click', () => {
  lanPanel.classList.remove('active');
});

// Join a LAN match
joinLanBtn.addEventListener('click', connectToLAN);

// Solo Offline remains available.
document.querySelector('#startBtn').addEventListener('click', () => {
  lanMode = false;
  localPlayerId = null;

  if (lanSocket) {
    lanSocket.disconnect();
    lanSocket = null;
  }

  clearRemotePlayers();

  trainingBots.forEach(bot => {
    bot.group.visible = bot.alive;
  });

  playerHealth = 100;
  playerAlive = true;
  updateHUD();
});

// Leave LAN when page closes.
window.addEventListener('beforeunload', () => {
  if (lanSocket) lanSocket.disconnect();
});

// 13. MAIN GAME LOOP
// ==========================================

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.05);

  if (playing) {
    // Human player movement
    if (playerAlive) {
      const forward =
        Number(keys.has('KeyW')) -
        Number(keys.has('KeyS')) +
        touchMove.y;

      const strafe =
        Number(keys.has('KeyD')) -
        Number(keys.has('KeyA')) +
        touchMove.x;

      const sprint =
        keys.has('ShiftLeft') ||
        keys.has('ShiftRight');

      const speed = sprint ? 15 : 9;
      const length = Math.hypot(forward, strafe);

      const f = length > 1 ? forward / length : forward;
      const s = length > 1 ? strafe / length : strafe;

      const moveX = (
        Math.sin(yaw) * f + Math.cos(yaw) * s
      ) * speed * delta;

      const moveZ = (
        -Math.cos(yaw) * f + Math.sin(yaw) * s
      ) * speed * delta;

      const nextX = camera.position.x + moveX;
      const nextZ = camera.position.z + moveZ;

      // Basic player collision
      if (!isBlocked(nextX, camera.position.z, 0.45)) {
        camera.position.x = nextX;
      }

      if (!isBlocked(camera.position.x, nextZ, 0.45)) {
        camera.position.z = nextZ;
      }
    }

    // AI bots run in Solo Offline mode only.
    if (!lanMode) {
      updateAI(delta);
    }

    // Send local player movement to the LAN server at 20 updates/second.
    if (lanMode && lanSocket?.connected && playerAlive) {
      networkTimer += delta;

      if (networkTimer >= 0.05) {
        networkTimer = 0;

        lanSocket.emit('playerState', {
          x: camera.position.x,
          z: camera.position.z,
          yaw,
          pitch
        });
      }
    }
  }

  renderer.render(scene, camera);
}

animate();

// ==========================================
// 14. RESPONSIVE SCREEN
// ==========================================

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();

  renderer.setSize(window.innerWidth, window.innerHeight);
});
