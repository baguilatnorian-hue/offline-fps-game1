const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true }
});

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 10;
const players = new Map();

const scores = { BLUE: 0, RED: 0 };

app.get('/health', (req, res) => {
  res.json({
    online: true,
    mode: 'LAN 5v5 TEAM DEATHMATCH',
    players: players.size,
    maximumPlayers: MAX_PLAYERS
  });
});

app.use(express.static(path.join(__dirname, 'dist')));

function lobbyData() {
  return [...players.values()].map(p => ({
    id: p.id,
    name: p.name,
    team: p.team,
    health: p.health,
    alive: p.alive,
    kills: p.kills
  }));
}

function getTeam() {
  let blue = 0;
  let red = 0;

  for (const p of players.values()) {
    if (p.team === 'BLUE') blue++;
    else red++;
  }

  return blue <= red ? 'BLUE' : 'RED';
}

function broadcastLobby() {
  io.emit('lobbyUpdate', lobbyData());
  io.emit('scoreUpdate', scores);
}

io.on('connection', socket => {
  console.log('Connection:', socket.id);

  socket.on('joinMatch', data => {
    if (socket.data.joined) return;

    if (players.size >= MAX_PLAYERS) {
      socket.emit('joinRejected', {
        message: 'Game room is full. Maximum 10 players.'
      });
      return;
    }

    const team = getTeam();

    const teamCount = [...players.values()]
      .filter(p => p.team === team).length;

    const spawnX = -6 + teamCount * 4;
    const spawnZ = team === 'BLUE' ? 32 : -32;

    const player = {
      id: socket.id,
      name: String(data?.name || 'Player').slice(0, 16),
      team,
      x: spawnX,
      y: 1.7,
      z: spawnZ,
      yaw: 0,
      pitch: 0,
      health: 100,
      alive: true,
      kills: 0,
      deaths: 0,
      spawnX,
      spawnZ,
      lastShot: 0
    };

    players.set(socket.id, player);
    socket.data.joined = true;

    socket.emit('joined', {
      player,
      players: [...players.values()],
      scores,
      maxPlayers: MAX_PLAYERS
    });

    socket.broadcast.emit('playerJoined', player);
    broadcastLobby();

    console.log(
      `${player.name} joined ${team}: ${players.size}/${MAX_PLAYERS}`
    );
  });

  // PLAYER POSITION SYNCHRONIZATION
  socket.on('playerState', state => {
    const player = players.get(socket.id);

    if (!player || !player.alive || !state) return;

    const values = [
      state.x, state.z, state.yaw, state.pitch
    ];

    if (!values.every(Number.isFinite)) return;

    player.x = Math.max(-46, Math.min(46, state.x));
    player.y = 1.7;
    player.z = Math.max(-46, Math.min(46, state.z));
    player.yaw = state.yaw;
    player.pitch = Math.max(-1.4, Math.min(1.4, state.pitch));

    socket.broadcast.emit('playerState', {
      id: player.id,
      name: player.name,
      team: player.team,
      x: player.x,
      y: player.y,
      z: player.z,
      yaw: player.yaw,
      pitch: player.pitch,
      health: player.health,
      alive: player.alive
    });
  });

  // SERVER-HANDLED PLAYER SHOOTING
  socket.on('playerShoot', () => {
    const shooter = players.get(socket.id);

    if (!shooter || !shooter.alive) return;

    const now = Date.now();

    if (now - shooter.lastShot < 120) return;
    shooter.lastShot = now;

    const cosPitch = Math.cos(shooter.pitch);

    const direction = {
      x: Math.sin(shooter.yaw) * cosPitch,
      y: Math.sin(shooter.pitch),
      z: -Math.cos(shooter.yaw) * cosPitch
    };

    let bestHit = null;

    for (const target of players.values()) {
      if (!target.alive || target.team === shooter.team) continue;

      // Approximate head and body hit detection.
      const parts = [
        { y: 2.08, radius: 0.30, damage: 100, head: true },
        { y: 1.35, radius: 0.52, damage: 34, head: false }
      ];

      for (const part of parts) {
        const vx = target.x - shooter.x;
        const vy = part.y - shooter.y;
        const vz = target.z - shooter.z;

        const along =
          vx * direction.x +
          vy * direction.y +
          vz * direction.z;

        if (along < 0.5 || along > 80) continue;

        const dx = vx - direction.x * along;
        const dy = vy - direction.y * along;
        const dz = vz - direction.z * along;

        const perpendicular = Math.sqrt(dx * dx + dy * dy + dz * dz);

        if (perpendicular <= part.radius) {
          if (!bestHit || along < bestHit.along) {
            bestHit = {
              target,
              along,
              damage: part.damage,
              head: part.head
            };
          }
        }
      }
    }

    if (!bestHit) return;

    const target = bestHit.target;

    target.health = Math.max(
      0,
      target.health - bestHit.damage
    );

    io.emit('playerDamaged', {
      id: target.id,
      health: target.health,
      attackerId: shooter.id,
      headshot: bestHit.head
    });

    if (target.health <= 0) {
      target.alive = false;
      target.deaths++;
      shooter.kills++;

      scores[shooter.team]++;

      io.emit('playerEliminated', {
        victimId: target.id,
        attackerId: shooter.id,
        scores
      });

      broadcastLobby();

      // Respawn after 3.5 seconds.
      setTimeout(() => {
        const current = players.get(target.id);

        if (!current) return;

        current.health = 100;
        current.alive = true;
        current.x = current.spawnX;
        current.y = 1.7;
        current.z = current.spawnZ;
        current.yaw = 0;
        current.pitch = 0;

        io.emit('playerRespawned', {
          id: current.id,
          x: current.x,
          y: current.y,
          z: current.z,
          health: current.health
        });

        broadcastLobby();
      }, 3500);
    }
  });

  socket.on('disconnect', () => {
    if (!players.has(socket.id)) return;

    const name = players.get(socket.id).name;

    players.delete(socket.id);

    io.emit('playerLeft', socket.id);
    broadcastLobby();

    console.log('Disconnected:', name);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('================================');
  console.log('OFFLINE FPS - LAN MULTIPLAYER');
  console.log(`Server port: ${PORT}`);
  console.log('Maximum players: 10');
  console.log('Waiting for Android players...');
  console.log('================================');
});
