// ==========================================
// ROOM STORE - Lưu phòng HTTP signaling + hàng chờ ghép trận
// ------------------------------------------
// - Có biến môi trường UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
//   => dùng Upstash Redis (bắt buộc khi deploy Vercel/serverless, vì mỗi
//      request có thể chạy trên một instance khác nhau, RAM không chia sẻ).
// - Không có => dùng RAM (Map) như cũ, đủ cho chạy local / Fly.io 1 máy.
// Mọi hàm đều async để 2 backend dùng chung một giao diện.
// ==========================================

const ROOM_TTL_SEC = 30 * 60;      // phòng không hoạt động 30 phút thì tự xoá
const QUEUE_STALE_MS = 25 * 1000;  // người chờ ghép không ping 25s thì bị loại
const MATCH_TTL_SEC = 5 * 60;      // kết quả ghép trận giữ 5 phút

function newRoom(roomId, offer) {
    const now = Date.now();
    return { roomId, createdAt: now, lastActive: now, offer: offer || null, answer: null, status: 'waiting' };
}

// ------------------------------------------
// Backend 1: RAM
// ------------------------------------------
function createMemoryStore() {
    const rooms = new Map();       // roomId -> room
    const cands = new Map();       // `${roomId}:${role}` -> [candidate]
    let queue = [];                // [{ playerId, name, joinedAt, lastSeen }]
    const matched = new Map();     // playerId -> { roomId, role, opponentName, matchedAt }

    setInterval(() => {
        const now = Date.now();
        for (const [id, r] of rooms) {
            if (now - r.lastActive > ROOM_TTL_SEC * 1000) {
                rooms.delete(id);
                cands.delete(id + ':host');
                cands.delete(id + ':guest');
            }
        }
        for (const [pid, m] of matched) {
            if (now - m.matchedAt > MATCH_TTL_SEC * 1000) matched.delete(pid);
        }
    }, 60000).unref();

    return {
        kind: 'memory',
        async getRoom(id) { return rooms.get(id) || null; },
        async saveRoom(room) { room.lastActive = Date.now(); rooms.set(room.roomId, room); },
        // Chỉ gia hạn thời gian sống, KHÔNG ghi đè nội dung phòng (tránh xoá mất answer/offer vừa ghi)
        async touchRoom(id) { const r = rooms.get(id); if (r) r.lastActive = Date.now(); },
        async countRooms() { return rooms.size; },
        async pushCandidate(id, role, c) {
            const k = id + ':' + role;
            if (!cands.has(k)) cands.set(k, []);
            cands.get(k).push(c);
        },
        async takeCandidates(id, role) {
            const k = id + ':' + role;
            const list = cands.get(k) || [];
            cands.delete(k);
            return list;
        },
        async getQueue() { return queue.filter(p => Date.now() - p.lastSeen <= QUEUE_STALE_MS); },
        async setQueue(q) { queue = q; },
        async getMatch(pid) { return matched.get(pid) || null; },
        async setMatch(pid, info) { matched.set(pid, info); },
        async deleteMatch(pid) { matched.delete(pid); },
        async withQueueLock(fn) { return fn(); } // Node 1 luồng: không cần khoá
    };
}

// ------------------------------------------
// Backend 2 & 3: Redis chung adapter (Upstash REST hoặc REDIS_URL qua ioredis)
// ------------------------------------------
function buildRedisAdapter(kind, cmd, multi) {
    const kRoom = id => 'bvn:room:' + id;
    const kCand = (id, role) => 'bvn:cand:' + id + ':' + role;
    const kMatch = pid => 'bvn:match:' + pid;
    const K_QUEUE = 'bvn:queue';
    const K_ROOMS = 'bvn:rooms';    // sorted set roomId -> lastActive, để đếm phòng
    const K_LOCK = 'bvn:queue:lock';

    return {
        kind,
        async getRoom(id) {
            const raw = await cmd('GET', kRoom(id));
            return raw ? JSON.parse(raw) : null;
        },
        async touchRoom(id) {
            await multi([
                ['EXPIRE', kRoom(id), ROOM_TTL_SEC],
                ['ZADD', K_ROOMS, Date.now(), id]
            ]);
        },
        async saveRoom(room) {
            room.lastActive = Date.now();
            await multi([
                ['SET', kRoom(room.roomId), JSON.stringify(room), 'EX', ROOM_TTL_SEC],
                ['ZADD', K_ROOMS, room.lastActive, room.roomId]
            ]);
        },
        async countRooms() {
            const cutoff = Date.now() - ROOM_TTL_SEC * 1000;
            const [, n] = await multi([
                ['ZREMRANGEBYSCORE', K_ROOMS, 0, cutoff],
                ['ZCARD', K_ROOMS]
            ]);
            return n || 0;
        },
        async pushCandidate(id, role, c) {
            await multi([
                ['RPUSH', kCand(id, role), JSON.stringify(c)],
                ['EXPIRE', kCand(id, role), ROOM_TTL_SEC]
            ]);
        },
        async takeCandidates(id, role) {
            // Lấy và xoá trong cùng 1 transaction => không mất candidate nào
            const [list] = await multi([
                ['LRANGE', kCand(id, role), 0, -1],
                ['DEL', kCand(id, role)]
            ]);
            return (list || []).map(s => JSON.parse(s));
        },
        async getQueue() {
            const raw = await cmd('GET', K_QUEUE);
            const q = raw ? JSON.parse(raw) : [];
            return q.filter(p => Date.now() - p.lastSeen <= QUEUE_STALE_MS);
        },
        async setQueue(q) { await cmd('SET', K_QUEUE, JSON.stringify(q), 'EX', 120); },
        async getMatch(pid) {
            const raw = await cmd('GET', kMatch(pid));
            return raw ? JSON.parse(raw) : null;
        },
        async setMatch(pid, info) { await cmd('SET', kMatch(pid), JSON.stringify(info), 'EX', MATCH_TTL_SEC); },
        async deleteMatch(pid) { await cmd('DEL', kMatch(pid)); },
        // Khoá đơn giản để 2 request ghép trận cùng lúc không ghép trùng người
        async withQueueLock(fn) {
            const lockId = Math.random().toString(36).slice(2);
            for (let i = 0; i < 20; i++) {
                const ok = await cmd('SET', K_LOCK, lockId, 'NX', 'PX', 3000);
                if (ok === 'OK') {
                    try { return await fn(); }
                    finally {
                        const cur = await cmd('GET', K_LOCK);
                        if (cur === lockId) await cmd('DEL', K_LOCK);
                    }
                }
                await new Promise(r => setTimeout(r, 100));
            }
            throw new Error('Hệ thống ghép trận đang bận, thử lại sau');
        }
    };
}

function createRedisStore(url, token) {
    const base = url.replace(/\/+$/, '');

    async function cmd(...args) {
        const res = await fetch(base, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify(args)
        });
        const data = await res.json();
        if (data.error) throw new Error('Redis: ' + data.error);
        return data.result;
    }

    async function multi(commands) {
        const res = await fetch(base + '/multi-exec', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify(commands)
        });
        const data = await res.json();
        if (!Array.isArray(data)) throw new Error('Redis multi: ' + JSON.stringify(data));
        return data.map(d => d.result);
    }

    return buildRedisAdapter('redis', cmd, multi);
}

function createIoRedisStore(redisUrl) {
    const Redis = require('ioredis');
    const isTls = redisUrl.startsWith('rediss://');
    const client = new Redis(redisUrl, {
        maxRetriesPerRequest: 2,
        enableReadyCheck: false,
        connectTimeout: 5000,
        ...(isTls ? { tls: { rejectUnauthorized: false } } : {})
    });
    client.on('error', err => console.error('[RoomStore] Redis error:', err.message));

    async function cmd(c, ...args) {
        return client.call(String(c).toLowerCase(), ...args);
    }

    async function multi(commands) {
        const normalized = commands.map(([c, ...args]) => [String(c).toLowerCase(), ...args]);
        const results = await client.multi(normalized).exec();
        return results.map(([err, val]) => {
            if (err) throw err;
            return val;
        });
    }

    const adapter = buildRedisAdapter('ioredis', cmd, multi);
    adapter.ping = () => client.ping();
    return adapter;
}

function createStore() {
    const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    if (url && token) {
        console.log('[RoomStore] Dùng Upstash Redis (REST)');
        return createRedisStore(url, token);
    }
    const redisUrl = process.env.REDIS_URL || process.env.KV_URL;
    if (redisUrl) {
        console.log('[RoomStore] Dùng Redis (REDIS_URL)');
        return createIoRedisStore(redisUrl);
    }
    if (process.env.VERCEL) {
        console.warn('[RoomStore] CẢNH BÁO: đang chạy trên Vercel nhưng chưa cấu hình Redis. Phòng sẽ bị mất giữa các request!');
    }
    console.log('[RoomStore] Dùng RAM (local)');
    return createMemoryStore();
}

module.exports = { createStore, newRoom };
