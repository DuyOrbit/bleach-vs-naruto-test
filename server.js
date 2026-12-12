const http = require('http');
const express = require('express');
const compression = require('compression');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();

// 1. Kích hoạt nén Gzip / Deflate: giảm 60 - 75% băng thông cho JS, CSS, JSON, HTML
// BỎ QUA file .swf vì game.swf vốn đã được nén zlib sẵn.
// Tránh quá tải 100% CPU và tràn RAM khi nhiều người cùng tải.
app.use(compression({
    threshold: 1024,
    level: 6,
    filter: (req, res) => {
        if (req.headers['x-no-compression']) return false;
        if (req.path && req.path.endsWith('.swf')) {
            return false;
        }
        return compression.filter(req, res);
    }
}));

// 2. Bật CORS để hỗ trợ nếu Frontend được host tách biệt trên Cloudflare Pages / Vercel
app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

app.use((req, res, next) => {
    if (req.body && typeof req.body === 'object') {
        return next();
    }
    express.json()(req, res, next);
});

// ==========================================
// HTTP SIGNALING (dùng cho Vercel / serverless)
// Phòng được lưu qua lib/roomStore.js:
//   - Có Upstash Redis => lưu Redis (bắt buộc trên Vercel)
//   - Không có        => lưu RAM (chạy local)
// ==========================================
const { createStore, newRoom } = require('./lib/roomStore');
const store = createStore();

// Bọc route async: lỗi Redis/mạng không làm sập server, trả 500 gọn gàng
const asyncRoute = fn => (req, res) => {
    Promise.resolve(fn(req, res)).catch(err => {
        console.error('[API] Lỗi:', req.method, req.path, err.message);
        if (!res.headersSent) res.status(500).json({ error: 'Lỗi máy chủ, vui lòng thử lại' });
    });
};

// roomId chỉ cho phép chữ, số, gạch ngang, gạch dưới (chống key rác / injection)
const isValidRoomId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{3,40}$/.test(id);
const isValidRole = r => r === 'host' || r === 'guest';

app.post('/api/room/create', asyncRoute(async (req, res) => {
    const { roomId, offer } = req.body || {};
    if (!isValidRoomId(roomId)) return res.status(400).json({ error: 'roomId không hợp lệ' });
    let room = await store.getRoom(roomId);
    if (!room) {
        room = newRoom(roomId, offer);
    } else if (room.hostClaimed) {
        // Mã đã có người dùng => client tự sinh mã khác
        return res.status(409).json({ error: 'Mã phòng đã tồn tại' });
    } else if (offer) {
        room.offer = offer; // phòng Quick Match do server tạo sẵn, host vào nhận
    }
    room.hostClaimed = true;
    await store.saveRoom(room);
    res.json({ ok: true, roomId });
}));

app.post('/api/room/join', asyncRoute(async (req, res) => {
    const { roomId } = req.body || {};
    if (!isValidRoomId(roomId)) return res.status(400).json({ error: 'Mã phòng không hợp lệ' });
    const room = await store.getRoom(roomId);
    if (!room) return res.status(404).json({ error: 'Phòng không tồn tại hoặc đã hết hạn!' });
    room.status = 'matched';
    await store.saveRoom(room);
    res.json({ ok: true, roomId, offer: room.offer });
}));

app.post('/api/room/signal', asyncRoute(async (req, res) => {
    const { roomId, offer, answer } = req.body || {};
    if (!isValidRoomId(roomId)) return res.status(400).json({ error: 'Mã phòng không hợp lệ' });
    const room = await store.getRoom(roomId);
    if (!room) return res.status(404).json({ error: 'Phòng không tồn tại!' });
    if (offer) {
        room.offer = offer;
        room.answer = null; // offer mới (khởi động lại / kết nối lại) => answer cũ hết hiệu lực
    }
    if (answer) room.answer = answer;
    await store.saveRoom(room);
    res.json({ ok: true });
}));

app.post('/api/room/answer', asyncRoute(async (req, res) => {
    const { roomId, answer } = req.body || {};
    if (!isValidRoomId(roomId)) return res.status(400).json({ error: 'Mã phòng không hợp lệ' });
    const room = await store.getRoom(roomId);
    if (!room) return res.status(404).json({ error: 'Phòng không tồn tại!' });
    room.answer = answer;
    await store.saveRoom(room);
    res.json({ ok: true });
}));

app.post('/api/room/candidate', asyncRoute(async (req, res) => {
    const { roomId, role, candidate } = req.body || {};
    if (!isValidRoomId(roomId) || !isValidRole(role)) return res.status(400).json({ error: 'Dữ liệu không hợp lệ' });
    const room = await store.getRoom(roomId);
    if (!room) return res.status(404).json({ error: 'Phòng không tồn tại!' });
    if (candidate) await store.pushCandidate(roomId, role, candidate);
    res.json({ ok: true });
}));

app.get('/api/room/poll', asyncRoute(async (req, res) => {
    const { roomId, role } = req.query;
    if (!isValidRoomId(roomId) || !isValidRole(role)) return res.status(400).json({ error: 'Dữ liệu không hợp lệ' });
    const room = await store.getRoom(roomId);
    if (!room) return res.status(404).json({ error: 'Phòng không tồn tại!' });
    await store.touchRoom(roomId); // chỉ gia hạn TTL, KHÔNG ghi đè phòng (Redis: tránh xoá answer của khách)
    // Host nhận candidate của Guest và ngược lại
    const otherRole = role === 'host' ? 'guest' : 'host';
    const candidates = await store.takeCandidates(roomId, otherRole);
    if (role === 'host') {
        res.json({ answer: room.answer, candidates, status: room.status });
    } else {
        res.json({ offer: room.offer, candidates, status: room.status });
    }
}));

// ==========================================
// QUICK MATCH (GHÉP TRẬN NGẪU NHIÊN)
// ==========================================
async function matchStats() {
    const q = await store.getQueue();
    return { searching: q.length, playing: await store.countRooms() };
}

app.post('/api/matchmaking/join', asyncRoute(async (req, res) => {
    const { playerId, name } = req.body || {};
    if (!playerId || typeof playerId !== 'string') return res.status(400).json({ error: 'Missing playerId' });

    const result = await store.withQueueLock(async () => {
        const existing = await store.getMatch(playerId);
        if (existing) return { state: 'matched', ...existing };

        const queue = await store.getQueue();
        let entry = queue.find(p => p.playerId === playerId);
        if (!entry) {
            entry = { playerId, name: String(name || 'Fighter').slice(0, 24), joinedAt: Date.now(), lastSeen: Date.now() };
            queue.push(entry);
        } else {
            entry.lastSeen = Date.now();
        }

        if (queue.length >= 2) {
            const p1 = queue.shift();
            const p2 = queue.shift();
            const roomId = 'qm-' + Math.random().toString(36).substring(2, 8);
            await store.saveRoom(newRoom(roomId, null));
            const now = Date.now();
            const m1 = { roomId, role: 'host', opponentName: p2.name, matchedAt: now };
            const m2 = { roomId, role: 'guest', opponentName: p1.name, matchedAt: now };
            await store.setMatch(p1.playerId, m1);
            await store.setMatch(p2.playerId, m2);
            await store.setQueue(queue);
            const mine = p1.playerId === playerId ? m1 : p2.playerId === playerId ? m2 : null;
            if (mine) return { state: 'matched', ...mine };
            return { state: 'searching' };
        }

        await store.setQueue(queue);
        return { state: 'searching' };
    });

    res.json({ ...result, ...(await matchStats()) });
}));

app.get('/api/matchmaking/status', asyncRoute(async (req, res) => {
    const { playerId } = req.query;
    if (!playerId) return res.status(400).json({ error: 'Missing playerId' });

    const matched = await store.getMatch(playerId);
    if (matched) return res.json({ state: 'matched', ...matched, ...(await matchStats()) });

    const state = await store.withQueueLock(async () => {
        const queue = await store.getQueue();
        const q = queue.find(p => p.playerId === playerId);
        if (!q) return 'idle';
        q.lastSeen = Date.now();
        await store.setQueue(queue);
        return 'searching';
    });
    res.json({ state, ...(await matchStats()) });
}));

app.post('/api/matchmaking/leave', asyncRoute(async (req, res) => {
    const { playerId } = req.body || {};
    if (playerId) {
        await store.withQueueLock(async () => {
            const queue = await store.getQueue();
            await store.setQueue(queue.filter(p => p.playerId !== playerId));
        });
        await store.deleteMatch(playerId);
    }
    res.json({ ok: true });
}));

// Số liệu thật cho giao diện (thay cho "1.284 đang online" giả)
app.get('/api/stats', asyncRoute(async (req, res) => {
    res.json(await matchStats());
}));

// ==========================================
// /config.js: sinh từ biến môi trường TURN_CONFIG (JSON) khi deploy.
// Local: nếu có file config.js thật thì express.static phía dưới không
// được dùng tới vì route này đứng trước => ưu tiên file thật nếu tồn tại.
// ==========================================
const fs = require('fs');

// Lấy TURN server (giúp người dùng 4G / mạng NAT chặt kết nối được).
// Hỗ trợ 3 cách, ưu tiên theo thứ tự:
//   1. Cloudflare TURN: CF_TURN_KEY_ID + CF_TURN_API_TOKEN (credential tự sinh, hạn 24h)
//   2. Metered.ca:      METERED_DOMAIN (vd: tenapp.metered.live) + METERED_API_KEY
//   3. Tĩnh:            TURN_CONFIG = JSON mảng iceServers
let turnCache = { servers: null, expiresAt: 0 };
async function getTurnServers() {
    if (turnCache.servers && Date.now() < turnCache.expiresAt) return turnCache.servers;
    let servers = [];
    try {
        if (process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN) {
            const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${process.env.CF_TURN_KEY_ID}/credentials/generate-ice-servers`, {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + process.env.CF_TURN_API_TOKEN, 'Content-Type': 'application/json' },
                body: JSON.stringify({ ttl: 86400 })
            });
            const d = await r.json();
            const ice = d.iceServers;
            servers = Array.isArray(ice) ? ice : (ice ? [ice] : []);
        } else if (process.env.METERED_DOMAIN && process.env.METERED_API_KEY) {
            const r = await fetch(`https://${process.env.METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`);
            const d = await r.json();
            servers = Array.isArray(d) ? d : [];
        } else if (process.env.TURN_CONFIG) {
            servers = JSON.parse(process.env.TURN_CONFIG);
        }
    } catch (e) {
        console.warn('[TURN] Không lấy được TURN server:', e.message);
        servers = [];
    }
    // Chỉ giữ TURN (STUN client đã có sẵn), cache 1 giờ
    servers = servers.filter(s => s && s.urls);
    turnCache = { servers, expiresAt: Date.now() + (servers.length ? 3600e3 : 60e3) };
    return servers;
}

app.get('/config.js', asyncRoute(async (req, res) => {
    const localFile = path.join(__dirname, 'config.js');
    if (fs.existsSync(localFile)) return res.sendFile(localFile);
    const turn = await getTurnServers();
    res.type('application/javascript').set('Cache-Control', 'no-store')
        .send('window.BVN_TURN_CONFIG = ' + JSON.stringify(turn) + ';\n');
}));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3000;

// Rooms storage: roomId -> { host: ws, guest: ws, lastActive: number, createdAt: number }
const rooms = new Map();

// 3. Healthcheck endpoints (hỗ trợ cả Render, UptimeRobot lẫn Fly.io)
async function getHealthData() {
    let redisOk = null;
    let redisError = null;
    if (typeof store.ping === 'function') {
        try {
            const pong = await store.ping();
            redisOk = pong === 'PONG';
        } catch (err) {
            redisOk = false;
            redisError = err.message;
        }
    }
    return {
        status: 'ok',
        roomStore: store.kind,
        redisOk,
        ...(redisError ? { redisError } : {}),
        uptime: Math.round(process.uptime()),
        rooms: rooms.size,
        activeWsClients: wss.clients.size,
        memoryUsageMB: Math.round(process.memoryUsage().rss / 1024 / 1024)
    };
}
app.get('/health', asyncRoute(async (req, res) => res.json(await getHealthData())));
app.get('/healthz', asyncRoute(async (req, res) => res.json(await getHealthData())));

// 4. WebSocket Heartbeat: Giữ kết nối qua Proxy (chống timeout 60s) & dọn socket chết
const HEARTBEAT_INTERVAL = 30000; // 30s
const cleanupInterval = setInterval(() => {
    // A. Kiểm tra liveness của client
    wss.clients.forEach((ws) => {
        if (ws.isAlive === false) {
            return ws.terminate();
        }
        ws.isAlive = false;
        try {
            ws.ping();
        } catch (e) {
            ws.terminate();
        }
    });

    // B. Dọn dẹp các phòng mồ côi hoặc treo quá 2 tiếng để chống rò rỉ bộ nhớ (Memory Leak)
    const now = Date.now();
    for (const [roomId, room] of rooms.entries()) {
        const isHostAlive = room.host && room.host.readyState === 1; // 1 = OPEN
        const isGuestAlive = room.guest && room.guest.readyState === 1;
        if (!isHostAlive && !isGuestAlive) {
            rooms.delete(roomId);
        } else if (now - (room.lastActive || room.createdAt || 0) > 2 * 60 * 60 * 1000) {
            rooms.delete(roomId);
        }
    }
}, HEARTBEAT_INTERVAL);

wss.on('connection', (ws) => {
    ws.isAlive = true;
    let currentRoom = null;
    let currentRole = null;

    ws.on('pong', () => {
        ws.isAlive = true;
    });

    ws.on('error', (err) => {
        console.warn('Lỗi socket client:', err.message);
    });

    ws.on('message', (message) => {
        try {
            const data = JSON.parse(message);

            if (data.type === 'create_room') {
                const roomId = data.roomId;
                rooms.set(roomId, { host: ws, guest: null, lastActive: Date.now(), createdAt: Date.now() });
                currentRoom = roomId;
                currentRole = 'host';
                ws.send(JSON.stringify({ type: 'room_created', roomId }));
            }
            else if (data.type === 'join_room') {
                const roomId = data.roomId;
                const room = rooms.get(roomId);
                if (!room) {
                    ws.send(JSON.stringify({ type: 'error', message: `Phòng [${roomId}] không tồn tại!` }));
                    return;
                }
                if (room.guest && room.guest.readyState === ws.OPEN) {
                    ws.send(JSON.stringify({ type: 'error', message: 'Phòng này đã có đủ 2 người chơi!' }));
                    return;
                }
                room.guest = ws;
                room.lastActive = Date.now();
                currentRoom = roomId;
                currentRole = 'guest';

                ws.send(JSON.stringify({ type: 'room_joined', roomId }));

                // Báo cho cả 2 bên biết đã kết nối thành công
                if (room.host && room.host.readyState === ws.OPEN) {
                    room.host.send(JSON.stringify({ type: 'peer_connected', role: 'host' }));
                    ws.send(JSON.stringify({ type: 'peer_connected', role: 'guest' }));
                }
            }
            else {
                // Relay các gói tin (game_input, sync_restart, ping, pong, v.v.) sang đối thủ
                if (currentRoom) {
                    const room = rooms.get(currentRoom);
                    if (room) {
                        room.lastActive = Date.now();
                        const target = currentRole === 'host' ? room.guest : room.host;
                        if (target && target.readyState === ws.OPEN) {
                            target.send(message.toString());
                        }
                    }
                }
            }
        } catch (e) {
            console.error('Lỗi xử lý ws message:', e);
        }
    });

    ws.on('close', () => {
        if (currentRoom) {
            const room = rooms.get(currentRoom);
            if (room) {
                const target = currentRole === 'host' ? room.guest : room.host;
                if (target && target.readyState === ws.OPEN) {
                    try {
                        target.send(JSON.stringify({ type: 'peer_disconnected' }));
                    } catch (e) {}
                }
                if (currentRole === 'host') {
                    rooms.delete(currentRoom);
                } else if (room.guest === ws) {
                    room.guest = null;
                    if (!room.host || room.host.readyState !== ws.OPEN) {
                        rooms.delete(currentRoom);
                    }
                }
            }
        }
    });
});

// 5. Phục vụ file tĩnh (SWF, WASM, JS, CSS, ảnh)
// - Vercel (Express): file tĩnh đặt trong thư mục public/ => Vercel phát qua CDN, không đi qua hàm này.
// - Chạy local (npm start): Express tự phát từ public/ (hoặc thư mục gốc nếu chưa chuyển sang public/).
const staticDirs = [...new Set([
    path.join(process.cwd(), 'public'),
    path.join(__dirname, 'public'),
    process.cwd(),
    __dirname
])].filter(dir => fs.existsSync(dir));
staticDirs.forEach(dir => {
    app.use(express.static(dir, {
        dotfiles: 'ignore',
        index: ['index.html'],
        setHeaders: (res, filePath) => {
            if (filePath.endsWith('.html')) {
                res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
            } else if (filePath.match(/\.(swf|wasm|mp3|wav|ogg|png|jpg|jpeg|gif|webp|svg|ico)$/i)) {
                res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
            } else if (filePath.match(/\.(js|css)$/i)) {
                res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
            }
        }
    }));
});

// Route tường minh cho các file tĩnh chính (đảm bảo @vercel/nft đóng gói & trả đúng MIME type trên Vercel)
app.get('/style.css', (req, res) => {
    res.setHeader('Content-Type', 'text/css; charset=UTF-8');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(process.cwd(), 'style.css'), (err) => {
        if (err) res.sendFile(path.join(__dirname, 'style.css'));
    });
});

app.get('/nvb-arena.css', (req, res) => {
    res.setHeader('Content-Type', 'text/css; charset=UTF-8');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(process.cwd(), 'nvb-arena.css'), (err) => {
        if (err) res.sendFile(path.join(__dirname, 'nvb-arena.css'));
    });
});

app.get('/main.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=UTF-8');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(process.cwd(), 'main.js'), (err) => {
        if (err) res.sendFile(path.join(__dirname, 'main.js'));
    });
});

app.get('/nvb-arena.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=UTF-8');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(process.cwd(), 'nvb-arena.js'), (err) => {
        if (err) res.sendFile(path.join(__dirname, 'nvb-arena.js'));
    });
});

app.get('/tceam-hub.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=UTF-8');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(process.cwd(), 'tceam-hub.js'), (err) => {
        if (err) res.sendFile(path.join(__dirname, 'tceam-hub.js'));
    });
});

app.get('/donate.jpg', (req, res) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    res.sendFile(path.join(process.cwd(), 'donate.jpg'), (err) => {
        if (err) res.sendFile(path.join(__dirname, 'donate.jpg'));
    });
});

app.get('/game.swf', (req, res) => {
    res.setHeader('Content-Type', 'application/x-shockwave-flash');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    res.sendFile(path.join(process.cwd(), 'game.swf'), (err) => {
        if (err) res.sendFile(path.join(__dirname, 'game.swf'));
    });
});

app.get('/game-lockstep.swf', (req, res) => {
    res.setHeader('Content-Type', 'application/x-shockwave-flash');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    res.sendFile(path.join(process.cwd(), 'game-lockstep.swf'), (err) => {
        if (err) res.sendFile(path.join(__dirname, 'game-lockstep.swf'));
    });
});

app.get('/assets/*', (req, res, next) => {
    const rel = String(req.params[0] || '').replace(/^\/+/, '');
    if (!rel || rel.includes('..')) return next();
    res.sendFile(path.join(process.cwd(), 'assets', rel), (err) => {
        if (!err) return;
        res.sendFile(path.join(__dirname, 'assets', rel), (err2) => {
            if (err2) next();
        });
    });
});

// Trên Vercel, fighter/ và music/ (41 MB) không đóng gói vào Lambda mà chuyển hướng sang jsDelivr CDN (có CORS *)
app.get('/fighter/*', (req, res, next) => {
    const rel = String(req.params[0] || '').replace(/^\/+/, '');
    if (!rel || rel.includes('..')) return next();
    const localPath = path.join(process.cwd(), 'fighter', rel);
    if (fs.existsSync(localPath)) return res.sendFile(localPath);
    return res.redirect(302, 'https://cdn.jsdelivr.net/gh/DuyOrbit/naruto-vs-bleach-online@main/fighter/' + encodeURI(rel));
});

// Ruffle của dự án (ruffle.js + 2 file .wasm ~14MB): chạy local thì phát file, trên Vercel chuyển sang jsDelivr
app.get('/ruffle/*', (req, res, next) => {
    const rel = String(req.params[0] || '').replace(/^\/+/, '');
    if (!rel || rel.includes('..')) return next();
    const localPath = path.join(process.cwd(), 'ruffle', rel);
    if (fs.existsSync(localPath)) return res.sendFile(localPath);
    return res.redirect(302, 'https://cdn.jsdelivr.net/gh/DuyOrbit/naruto-vs-bleach-online@main/ruffle/' + encodeURI(rel));
});

app.get('/music/*', (req, res, next) => {
    const rel = String(req.params[0] || '').replace(/^\/+/, '');
    if (!rel || rel.includes('..')) return next();
    const localPath = path.join(process.cwd(), 'music', rel);
    if (fs.existsSync(localPath)) return res.sendFile(localPath);
    return res.redirect(302, 'https://cdn.jsdelivr.net/gh/DuyOrbit/naruto-vs-bleach-online@main/music/' + encodeURI(rel));
});

// Điều hướng trang về index.html (chỉ áp dụng cho trang web, KHÔNG bắt nhầm file tĩnh .css, .js, .swf)
app.get('*', (req, res) => {
    if (req.path.match(/\.[a-zA-Z0-9]+$/)) {
        return res.status(404).send('Static file not found: ' + req.path);
    }
    const htmlPath = path.join(process.cwd(), 'index.html');
    res.sendFile(htmlPath, (err) => {
        if (err) res.sendFile(path.join(__dirname, 'index.html'), (err2) => {
            if (err2) res.status(404).send('index.html not found');
        });
    });
});

// Xử lý lỗi an toàn
app.use((err, req, res, next) => {
    console.error('Server error:', err);
    res.status(500).json({ error: err.message || 'Internal Server Error' });
});

// 6. Bảo vệ tiến trình không bao giờ crash bất ngờ
process.on('uncaughtException', (err) => {
    console.error('[CRITICAL] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('[CRITICAL] Unhandled Rejection at:', promise, 'reason:', reason);
});

// 7. Graceful shutdown khi Render hoặc Fly.io deploy bản mới
function gracefulShutdown(signal) {
    console.log(`[Server] Nhận tín hiệu ${signal}. Đang đóng các kết nối an toàn...`);
    clearInterval(cleanupInterval);
    wss.clients.forEach((ws) => {
        try {
            ws.close(1001, 'Máy chủ đang cập nhật khởi động lại');
        } catch (e) {}
    });
    server.close(() => {
        console.log('[Server] Máy chủ đã tắt hoàn tất.');
        process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000);
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = app;

if (!process.env.VERCEL) {
    server.listen(PORT, '0.0.0.0', () => {
        console.log(`Server Bleach vs Naruto Online (HTTP + WebSocket) đang chạy trên cổng: ${PORT}`);
    });
}
