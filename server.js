const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, 'public')));

// Landing page → redirect to new room
app.get('/', (req, res) => {
  const roomId = uuidv4().slice(0, 8);
  res.redirect(`/${roomId}`);
});

// Room page
app.get('/:roomId', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'room.html'));
});

// --- Signaling ---
// rooms: roomId -> { broadcaster: ws|null, viewers: Map<viewerId, ws> }
const rooms = new Map();
let nextViewerId = 0;

wss.on('connection', (ws) => {
  let currentRoom = null;
  let role = null;
  let myViewerId = null;

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    switch (msg.type) {
      case 'join': {
        currentRoom = msg.roomId;
        if (!rooms.has(currentRoom)) {
          rooms.set(currentRoom, { broadcaster: null, viewers: new Map() });
        }
        const room = rooms.get(currentRoom);

        if (!room.broadcaster) {
          role = 'broadcaster';
          room.broadcaster = ws;
          ws.send(JSON.stringify({ type: 'role', role: 'broadcaster' }));
        } else {
          role = 'viewer';
          myViewerId = String(nextViewerId++);
          room.viewers.set(myViewerId, ws);
          ws.send(JSON.stringify({ type: 'role', role: 'viewer', viewerId: myViewerId }));
          // Tell broadcaster
          if (room.broadcaster.readyState === 1) {
            room.broadcaster.send(JSON.stringify({
              type: 'viewer-joined',
              viewerId: myViewerId
            }));
          }
        }
        break;
      }

      case 'offer':
      case 'answer':
      case 'ice-candidate': {
        const room = rooms.get(currentRoom);
        if (!room) return;

        if (role === 'broadcaster') {
          // Forward to specific viewer
          const viewer = room.viewers.get(msg.viewerId);
          if (viewer && viewer.readyState === 1) {
            viewer.send(JSON.stringify(msg));
          }
        } else if (role === 'viewer') {
          // Forward to broadcaster with this viewer's ID
          if (room.broadcaster && room.broadcaster.readyState === 1) {
            msg.viewerId = myViewerId;
            room.broadcaster.send(JSON.stringify(msg));
          }
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    if (!currentRoom || !rooms.has(currentRoom)) return;
    const room = rooms.get(currentRoom);

    if (role === 'broadcaster') {
      room.viewers.forEach(v => {
        if (v.readyState === 1) {
          v.send(JSON.stringify({ type: 'broadcaster-left' }));
        }
      });
      rooms.delete(currentRoom);
    } else if (role === 'viewer') {
      room.viewers.delete(myViewerId);
      if (room.broadcaster && room.broadcaster.readyState === 1) {
        room.broadcaster.send(JSON.stringify({
          type: 'viewer-left',
          viewerId: myViewerId
        }));
      }
      if (!room.broadcaster && room.viewers.size === 0) {
        rooms.delete(currentRoom);
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Stethoscope WebRTC running on http://localhost:${PORT}`);
});
