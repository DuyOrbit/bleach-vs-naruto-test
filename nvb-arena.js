// ==========================================
// NVB ARENA — 4-SCREEN ESPORTS UI & BAN/PICK DRAFT SYSTEM
// ==========================================
(function () {
    const ANIMUGEN_MEDIA = 'https://animugen.vercel.app';

    const state = {
        navTab: 'arena', // 'arena' | 'guide' | 'community'
        screen: 1, // 1: Chọn phiên bản | 2: Chọn chế độ | 3: Phòng đấu | 4: Cấm & chọn
        edition: 'bvn26', // 'bvn26' | '500'
        mode: '1v1', // '1v1' | '3v3' | 'training'
        roomCode: '',
        playerName: loadPlayerName(),
        playerTag: loadPlayerTag(),
        opponentName: null,
        net: freshNet(),
        series: { host: 0, guest: 0, game: 1, over: false },
        lang: 'VI',
        settings: {
            format: 'BO3 · Thắng 2 / 3',
            banPick: true,
            turnTime: 30,
            allowMirror: false
        },
        chat: [],
        draft: {
            phase: 'ban', // 'ban' | 'pick' | 'assist_ban' | 'assist_pick' | 'ready' | 'free'
            tab: 'fighter', // 'fighter' | 'assist'
            search: '',
            universe: 'all',
            onlyAvailable: false,
            timer: 30,
            timerId: null,
            p1Bans: [],
            p2Bans: [],
            p1AssistBans: [],
            p2AssistBans: [],
            p1Picks: ['鸣人'],
            p2Picks: ['一护'],
            p1Assist: null,
            p2Assist: null,
            selectedCandidate: '鸣人',
            p1Locked: false,
            p2Locked: false
        },
        tceamCatalog: null
    };

    function hasAssist() {
        return state.edition !== '500';
    }

    function getFighters() {
        if (state.edition === '500' && state.tceamCatalog) {
            return (state.tceamCatalog.entries || [])
                .filter(e => e.kind === 'fighter' && e.available && e.selectable !== false)
                .slice(0, 120)
                .map(e => ({
                    id: e.id,
                    name: e.name,
                    universe: e.seriesId || 'other',
                    role: e.powerTier || 'Đấu sĩ',
                    avatar: e.portrait ? (e.portrait.startsWith('http') ? e.portrait : ANIMUGEN_MEDIA + e.portrait) : 'assets/avatars/naruto.png'
                }));
        }
        const r = window.BVN_MASTER_ROSTER;
        if (!r) return [];
        return [
            ...r.naruto.map(c => ({ id: c.id, name: c.name, universe: 'naruto', role: c.sub, avatar: c.avatar || 'assets/avatars/naruto.png' })),
            ...r.bleach.map(c => ({ id: c.id, name: c.name, universe: 'bleach', role: c.sub, avatar: c.avatar || 'assets/avatars/ichigo.png' })),
            ...r.guest.map(c => ({ id: c.id, name: c.name, universe: 'guest', role: c.sub, avatar: c.avatar || 'assets/avatars/byakuya.png' }))
        ];
    }

    function getAssists() {
        if (state.edition === '500' && state.tceamCatalog) {
            const list = (state.tceamCatalog.entries || []).filter(e => e.kind === 'assist' && e.available);
            if (list.length) {
                return list.map(e => ({
                    id: e.id,
                    name: e.name,
                    universe: e.seriesId || 'other',
                    role: 'Hỗ trợ',
                    avatar: e.portrait ? (e.portrait.startsWith('http') ? e.portrait : ANIMUGEN_MEDIA + e.portrait) : 'assets/avatars/assist_yoruichi.png'
                }));
            }
        }
        const r = window.BVN_MASTER_ROSTER;
        if (!r) return [];
        return r.assist.map(a => ({ id: a.id, name: a.name, universe: 'assist', role: a.sub, avatar: a.avatar || 'assets/avatars/assist_yoruichi.png' }));
    }

    function findChar(id) {
        return getFighters().find(c => c.id === id) || getAssists().find(a => a.id === id) || null;
    }

    async function ensureTceamCatalog() {
        if (state.tceamCatalog) return;
        try {
            const res = await fetch('assets/tceam-catalog.json');
            if (res.ok) state.tceamCatalog = await res.json();
        } catch (_) {}
    }

    function stopTimer() {
        if (state.draft.timerId) {
            clearInterval(state.draft.timerId);
            state.draft.timerId = null;
        }
    }

    function startDraftTimer() {
        stopTimer();
        state.draft.timer = Number(state.settings.turnTime) || 30;
        state.draft.timerId = setInterval(() => {
            if (state.screen !== 4 || state.draft.phase === 'ready') {
                stopTimer();
                return;
            }
            state.draft.timer--;
            const el = document.getElementById('nvbTimerValue');
            if (el) el.innerText = '00:' + String(Math.max(0, state.draft.timer)).padStart(2, '0');
            if (state.draft.timer <= 0) {
                handleConfirmAction();
            }
        }, 1000);
    }

    function resetDraft() {
        const fighters = getFighters();
        const firstP1 = fighters.find(f => f.id === '鸣人')?.id || fighters[0]?.id || '鸣人';
        const firstP2 = fighters.find(f => f.id === '一护')?.id || fighters[1]?.id || '一护';
        const isFree = state.mode === 'training';
        state.draft.phase = isFree ? 'free' : (state.settings.banPick ? 'ban' : 'pick');
        state.draft.tab = 'fighter';
        state.draft.p1Bans = [];
        state.draft.p2Bans = [];
        state.draft.p1AssistBans = [];
        state.draft.p2AssistBans = [];
        state.draft.p1Picks = [firstP1];
        state.draft.p2Picks = [firstP2];
        state.draft.p1Assist = null;
        state.draft.p2Assist = null;
        state.draft.selectedCandidate = firstP1;
        state.draft.p1Locked = false;
        state.draft.p2Locked = false;
        if (!isFree) startDraftTimer();
        else stopTimer();
    }

    function pickRandomFromPool(pool, excludeSet) {
        const avail = pool.filter(x => !excludeSet.has(x.id));
        if (!avail.length) return null;
        return avail[Math.floor(Math.random() * Math.min(avail.length, 15))].id;
    }

    function autoOpponentStepBan(isAssist) {
        const d = state.draft;
        const limit = isAssist ? 2 : 3;
        const p2List = isAssist ? d.p2AssistBans : d.p2Bans;
        const p1List = isAssist ? d.p1AssistBans : d.p1Bans;
        if (p2List.length >= limit) return;
        const pool = isAssist ? getAssists() : getFighters();
        const taken = new Set([...p1List, ...p2List]);
        const picked = pickRandomFromPool(pool, taken);
        if (picked) p2List.push(picked);
    }

    function handleConfirmAction() {
        const d = state.draft;
        if (d.phase === 'free') { launchIntoGame(); return; }
        if (d.phase === 'ready') {
            if (state.net.online) onlineLaunch(); // chỉ chủ phòng xuất trận
            else launchIntoGame();
            return;
        }
        if (state.net.online) { lockMine(); return; }
        legacyOfflineConfirm();
    }

    // Luồng cũ (đấu với bot) — giữ lại cho chế độ ngoại tuyến
    function legacyOfflineConfirm() {
        const d = state.draft;
        const neededPicks = state.mode === '3v3' ? 3 : 1;

        if (d.phase === 'free') {
            launchIntoGame();
            return;
        }

        if (d.phase === 'ban') {
            const fighters = getFighters();
            const taken = new Set([...d.p1Bans, ...d.p2Bans]);
            while (d.p1Bans.length < 3) {
                const avail = fighters.find(f => !taken.has(f.id));
                if (!avail) break;
                d.p1Bans.push(avail.id);
                taken.add(avail.id);
                if (d.p2Bans.length < 3) {
                    const p2Pick = pickRandomFromPool(fighters, taken);
                    if (p2Pick) { d.p2Bans.push(p2Pick); taken.add(p2Pick); }
                }
            }
            while (d.p2Bans.length < 3) {
                const p2Pick = pickRandomFromPool(fighters, taken);
                if (!p2Pick) break;
                d.p2Bans.push(p2Pick);
                taken.add(p2Pick);
            }
            const bannedSet = new Set([...d.p1Bans, ...d.p2Bans]);
            const availPicks = fighters.filter(f => !bannedSet.has(f.id));
            if (bannedSet.has(d.p1Picks[0]) && availPicks[0]) d.p1Picks = [availPicks[0].id];
            if (bannedSet.has(d.p2Picks[0]) && availPicks[1]) d.p2Picks = [availPicks[1].id];
            d.selectedCandidate = d.p1Picks[0];
            d.phase = 'pick';
            d.tab = 'fighter';
            startDraftTimer();
            render();
            return;
        }

        if (d.phase === 'pick') {
            const fighters = getFighters();
            const bannedSet = new Set([...d.p1Bans, ...d.p2Bans]);
            while (d.p1Picks.length < neededPicks) {
                const next = fighters.find(f => !bannedSet.has(f.id) && !d.p1Picks.includes(f.id));
                if (!next) break;
                d.p1Picks.push(next.id);
            }
            while (d.p2Picks.length < neededPicks) {
                const next = fighters.find(f => !bannedSet.has(f.id) && !d.p2Picks.includes(f.id) && (state.settings.allowMirror || !d.p1Picks.includes(f.id)));
                if (!next) break;
                d.p2Picks.push(next.id);
            }
            if (hasAssist()) {
                d.phase = 'assist_ban';
                d.tab = 'assist';
                const assists = getAssists();
                d.selectedCandidate = assists[0]?.id || null;
                startDraftTimer();
            } else {
                d.phase = 'ready';
                stopTimer();
            }
            render();
            return;
        }

        if (d.phase === 'assist_ban') {
            const assists = getAssists();
            const taken = new Set([...d.p1AssistBans, ...d.p2AssistBans]);
            while (d.p1AssistBans.length < 2) {
                const avail = assists.find(a => !taken.has(a.id));
                if (!avail) break;
                d.p1AssistBans.push(avail.id);
                taken.add(avail.id);
                if (d.p2AssistBans.length < 2) {
                    const p2A = pickRandomFromPool(assists, taken);
                    if (p2A) { d.p2AssistBans.push(p2A); taken.add(p2A); }
                }
            }
            while (d.p2AssistBans.length < 2) {
                const p2A = pickRandomFromPool(assists, taken);
                if (!p2A) break;
                d.p2AssistBans.push(p2A);
                taken.add(p2A);
            }
            const bannedA = new Set([...d.p1AssistBans, ...d.p2AssistBans]);
            const availA = assists.filter(a => !bannedA.has(a.id));
            d.p1Assist = availA[0]?.id || null;
            d.p2Assist = availA[1]?.id || availA[0]?.id || null;
            d.selectedCandidate = d.p1Assist;
            d.phase = 'assist_pick';
            d.tab = 'assist';
            startDraftTimer();
            render();
            return;
        }

        if (d.phase === 'assist_pick') {
            const assists = getAssists();
            const bannedA = new Set([...d.p1AssistBans, ...d.p2AssistBans]);
            const availA = assists.filter(a => !bannedA.has(a.id));
            if (!d.p1Assist && availA[0]) d.p1Assist = availA[0].id;
            if (!d.p2Assist && availA[1]) d.p2Assist = availA[1].id;
            d.phase = 'ready';
            stopTimer();
            render();
            return;
        }

        if (d.phase === 'ready') {
            launchIntoGame();
        }
    }

    function isLockstepMode() {
        return document.getElementById('netplayModeSelect')?.value === 'input_sync';
    }

    // Cấu hình trận chuẩn (P1 = chủ phòng, P2 = khách) — dùng cho Lockstep ở cả 2 máy
    function canonicalMatchCfg() {
        const d = state.draft;
        const mine = d.p1Picks[0], opp = d.p2Picks[0];
        const myA = d.p1Assist || '夜一', oppA = d.p2Assist || '我爱罗';
        const hostSide = !state.net.online || state.net.isHost;
        return {
            p1: hostSide ? mine : opp, p2: hostSide ? opp : mine,
            p1Assist: hostSide ? myA : oppA, p2Assist: hostSide ? oppA : myA,
            stage: '火影瀑布'
        };
    }

    function launchIntoGame(lockstepInfo) {
        const app = document.getElementById('nvbArenaApp');
        const legacy = document.querySelector('.app-container');
        if (app) app.classList.add('nvb-hidden');
        if (legacy) legacy.classList.remove('nvb-hidden');
        enterMatchView('host');

        if (lockstepInfo && typeof window.startLockstepMatch === 'function') {
            document.getElementById('remoteVideo')?.classList.add('hidden');
            window.startLockstepMatch(lockstepInfo.cfg, state.net.isHost ? 'p1' : 'p2', lockstepInfo.seed, lockstepInfo.delay);
            return;
        }

        const d = state.draft;
        if (state.edition === '500' && typeof window.launchTceamMatch === 'function') {
            window.launchTceamMatch({
                schemaVersion: 1,
                mode: state.mode === 'training' ? 'training' : 'local',
                p1: d.p1Picks,
                p2: d.p2Picks,
                p1Assist: d.p1Assist,
                p2Assist: d.p2Assist,
                map: 'xianshi',
                hp: 1,
                time: 60,
                bestOf: 3
            }, false);
        } else if (typeof window.launchBvn26Match === 'function') {
            window.launchBvn26Match({
                mode: state.mode === 'training' ? 'training' : 'local',
                p1: d.p1Picks[0],
                p2: d.p2Picks[0],
                p1Assist: d.p1Assist || '夜一',
                p2Assist: d.p2Assist || '我爱罗',
                stage: '火影瀑布'
            }, !!(state.net.online && state.net.isHost));
        }
    }

    // ==========================================
    // ONLINE: PHÒNG THẬT + CẤM & CHỌN ĐỒNG BỘ QUA MẠNG
    // Host là "trọng tài": giữ trạng thái chuẩn (Host = P1, Khách = P2).
    // Ở mỗi máy, d.p1* luôn là "BẠN", d.p2* luôn là "ĐỐI THỦ"
    // => Khách đảo p1/p2 khi gửi & nhận.
    // ==========================================
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function addChat(sender, color, text) {
        state.chat.push({ sender, color, text });
        if (state.chat.length > 80) state.chat.shift();
    }
    function sysChat(text) { addChat('Hệ thống', '#99A5B8', text); }

    function rerenderKeepInput() {
        // Giữ nội dung ô chat đang gõ khi vẽ lại
        const inp = document.getElementById('nvbChatInput');
        const val = inp ? inp.value : '';
        const hadFocus = inp && document.activeElement === inp;
        render();
        const inp2 = document.getElementById('nvbChatInput');
        if (inp2) { inp2.value = val; if (hadFocus) inp2.focus(); }
        const log = document.getElementById('nvbChatLog');
        if (log) log.scrollTop = log.scrollHeight;
    }

    const DRAFT_KEYS = ['Bans', 'AssistBans', 'Picks', 'Assist'];
    // Trạng thái chuẩn (góc nhìn Host) -> góc nhìn máy này
    function canonicalFromLocal() {
        const d = state.draft;
        const out = { phase: d.phase };
        DRAFT_KEYS.forEach(k => {
            const mine = d['p1' + k], opp = d['p2' + k];
            const copy = v => Array.isArray(v) ? v.slice() : v;
            if (state.net.isHost) { out['p1' + k] = copy(mine); out['p2' + k] = copy(opp); }
            else { out['p1' + k] = copy(opp); out['p2' + k] = copy(mine); }
        });
        return out;
    }
    function applyCanonical(c) {
        const d = state.draft;
        d.phase = c.phase;
        DRAFT_KEYS.forEach(k => {
            const a = c['p1' + k], b = c['p2' + k];
            if (state.net.isHost) { d['p1' + k] = a; d['p2' + k] = b; }
            else { d['p1' + k] = b; d['p2' + k] = a; }
        });
        d.p1Locked = false;
        d.p2Locked = false;
        d.tab = (d.phase === 'assist_ban' || d.phase === 'assist_pick') ? 'assist' : 'fighter';
        d.selectedCandidate = d.tab === 'assist' ? (d.p1Assist || null) : (d.p1Picks[0] || null);
    }

    function netSend(msg) {
        if (window.NvbNet) window.NvbNet.send(msg);
    }

    function sendHello() {
        netSend({
            type: 'arena_hello',
            name: state.playerName,
            tag: state.playerTag,
            ready: state.net.meReady,
            edition: state.edition,
            mode: state.mode,
            settings: state.settings
        });
    }

    // Host gửi toàn bộ trạng thái (dùng khi khách vừa vào / kết nối lại)
    function hostSendFullSync() {
        if (!state.net.isHost) return;
        netSend({
            type: 'arena_sync',
            edition: state.edition,
            mode: state.mode,
            settings: state.settings,
            screen: state.screen === 4 ? 4 : 3,
            draft: state.screen === 4 ? revealedCanonical() : null
        });
    }

    // Chỉ gửi những gì đã được công khai (lựa chọn mù đang chọn dở thì không lộ)
    function revealedCanonical() {
        const c = canonicalFromLocal();
        const ph = c.phase;
        if (ph === 'ban') { c.p1Bans = []; c.p2Bans = []; }
        if (ph === 'ban' || ph === 'pick') { c.p1Picks = []; c.p2Picks = []; }
        if (ph === 'assist_ban') { c.p1AssistBans = []; c.p2AssistBans = []; }
        if (ph === 'ban' || ph === 'pick' || ph === 'assist_ban' || ph === 'assist_pick') { c.p1Assist = null; c.p2Assist = null; }
        return c;
    }

    // Tự điền phần còn thiếu khi khóa (hết giờ / bấm khóa sớm)
    function autoFillMine(phase) {
        const d = state.draft;
        const needed = state.mode === '3v3' ? 3 : 1;
        if (phase === 'ban') {
            const pool = getFighters();
            const taken = new Set(d.p1Bans);
            while (d.p1Bans.length < 3) { const id = pickRandomFromPool(pool, taken); if (!id) break; d.p1Bans.push(id); taken.add(id); }
        } else if (phase === 'pick') {
            const banned = new Set([...d.p1Bans, ...d.p2Bans]);
            d.p1Picks = d.p1Picks.filter(id => !banned.has(id));
            const pool = getFighters().filter(f => !banned.has(f.id));
            const taken = new Set(d.p1Picks);
            while (d.p1Picks.length < needed) { const id = pickRandomFromPool(pool, taken); if (!id) break; d.p1Picks.push(id); taken.add(id); }
        } else if (phase === 'assist_ban') {
            const pool = getAssists();
            const taken = new Set(d.p1AssistBans);
            while (d.p1AssistBans.length < 2) { const id = pickRandomFromPool(pool, taken); if (!id) break; d.p1AssistBans.push(id); taken.add(id); }
        } else if (phase === 'assist_pick') {
            const banned = new Set([...d.p1AssistBans, ...d.p2AssistBans]);
            if (!d.p1Assist || banned.has(d.p1Assist)) {
                d.p1Assist = pickRandomFromPool(getAssists(), banned);
            }
        }
    }

    function myPayload(phase) {
        const d = state.draft;
        if (phase === 'ban') return { bans: d.p1Bans.slice() };
        if (phase === 'pick') return { picks: d.p1Picks.slice() };
        if (phase === 'assist_ban') return { bans: d.p1AssistBans.slice() };
        if (phase === 'assist_pick') return { assist: d.p1Assist };
        return {};
    }

    function lockMine() {
        const d = state.draft;
        if (d.p1Locked || !['ban', 'pick', 'assist_ban', 'assist_pick'].includes(d.phase)) return;
        autoFillMine(d.phase);
        d.p1Locked = true;
        stopTimer();
        const payload = myPayload(d.phase);
        if (state.net.isHost) {
            state.net.locks.host = payload;
            netSend({ type: 'arena_lockstate', phase: d.phase, hostLocked: true });
            hostTryAdvance();
        } else {
            netSend({ type: 'arena_lock', phase: d.phase, payload });
        }
        render();
    }

    // Host: khi cả 2 đã khóa => công bố kết quả, sang bước tiếp
    function hostTryAdvance() {
        const L = state.net.locks;
        if (!L.host || !L.guest) return;
        const d = state.draft;
        let notice = null;
        if (d.phase === 'ban') {
            d.p1Bans = L.host.bans || [];
            d.p2Bans = L.guest.bans || [];
            const banned = new Set([...d.p1Bans, ...d.p2Bans]);
            const avail = getFighters().filter(f => !banned.has(f.id));
            d.p1Picks = d.p1Picks.filter(id => !banned.has(id));
            d.p2Picks = d.p2Picks.filter(id => !banned.has(id));
            if (!d.p1Picks.length && avail[0]) d.p1Picks = [avail[0].id];
            if (!d.p2Picks.length && avail[1]) d.p2Picks = [avail[1].id];
            d.phase = 'pick';
        } else if (d.phase === 'pick') {
            const hp = L.host.picks || [], gp = L.guest.picks || [];
            const clash = state.settings.allowMirror ? [] : hp.filter(id => gp.includes(id));
            if (clash.length) {
                const c = findChar(clash[0]);
                notice = `Hai bên chọn trùng ${c ? c.name : 'tướng'} — chọn lại nhé!`;
            } else {
                d.p1Picks = hp;
                d.p2Picks = gp;
                if (hasAssist()) {
                    d.phase = 'assist_ban';
                } else {
                    d.phase = 'ready';
                }
            }
        } else if (d.phase === 'assist_ban') {
            d.p1AssistBans = L.host.bans || [];
            d.p2AssistBans = L.guest.bans || [];
            const banned = new Set([...d.p1AssistBans, ...d.p2AssistBans]);
            const avail = getAssists().filter(a => !banned.has(a.id));
            d.p1Assist = avail[0]?.id || null;
            d.p2Assist = avail[1]?.id || avail[0]?.id || null;
            d.phase = 'assist_pick';
        } else if (d.phase === 'assist_pick') {
            d.p1Assist = L.host.assist || null;
            d.p2Assist = L.guest.assist || null;
            d.phase = 'ready';
        }
        state.net.locks = { host: null, guest: null };
        const canon = canonicalFromLocal();
        applyCanonical(canon);
        netSend({ type: 'arena_draft', draft: canon, notice });
        if (notice) sysChat(notice);
        if (d.phase !== 'ready') startDraftTimer(); else stopTimer();
        render();
    }

    function onlineLaunch() {
        if (!state.net.isHost) return;
        if (state.edition !== '500' && isLockstepMode() && typeof window.startLockstepMatch === 'function') {
            const lockstepInfo = {
                cfg: canonicalMatchCfg(),
                seed: 1 + Math.floor(Math.random() * 2147480000),
                delay: window.lockstepDelayFromPing ? window.lockstepDelayFromPing() : 4
            };
            netSend({ type: 'arena_launch', lockstep: lockstepInfo });
            launchIntoGame(lockstepInfo);
            return;
        }
        netSend({ type: 'arena_launch' });
        launchIntoGame();
    }

    function leaveOnlineRoom() {
        if (state.net.online) {
            netSend({ type: 'arena_leave' });
            setTimeout(() => window.NvbNet && window.NvbNet.leave(), 150);
        }
        state.net = freshNet();
        state.opponentName = null;
        state.chat = [];
        stopTimer();
    }

    function resetSeries() { state.series = freshSeries(); }

    function freshNet() {
        return { online: false, isHost: false, connected: false, oppReady: false, meReady: false, status: '', locks: { host: null, guest: null }, busy: false };
    }

    async function startHosting(presetRoomId) {
        if (state.edition === '500') {
            alert('Bản 500 tướng hiện chỉ hỗ trợ Luyện tập. Chơi online vui lòng dùng Bản 2.6.');
            return;
        }
        if (!window.NvbNet) { alert('Chưa tải xong phần mạng, thử lại sau giây lát.'); return; }
        state.net = freshNet();
        state.net.online = true;
        state.net.isHost = true;
        state.net.meReady = true;
        state.net.busy = true;
        state.net.status = 'Đang chuẩn bị game & tạo phòng...';
        state.opponentName = null;
        state.chat = [];
        resetSeries();
        state.roomCode = '······';
        state.screen = 3;
        render();
        try {
            await window.NvbNet.createRoom(presetRoomId);
        } catch (e) {
            state.net.status = 'Không tạo được phòng: ' + e.message;
            state.net.busy = false;
            render();
        }
    }

    function startJoining(code) {
        const clean = String(code || '').replace(/\s+/g, '').toLowerCase();
        if (!clean) { alert('Vui lòng nhập mã phòng!'); return; }
        if (!window.NvbNet) { alert('Chưa tải xong phần mạng, thử lại sau giây lát.'); return; }
        state.net = freshNet();
        state.net.online = true;
        state.net.isHost = false;
        state.net.busy = true;
        state.net.status = `Đang tìm phòng ${clean}...`;
        state.opponentName = null;
        state.chat = [];
        state.roomCode = clean.toUpperCase();
        resetSeries();
        state.navTab = 'arena';
        state.screen = 3;
        render();
        window.NvbNet.joinRoom(clean);
        armConnectTimeout();
    }

    // Không kết nối được sau 20s: báo rõ thay vì để nút bấm bị khóa im lặng
    let connectTimeout = null;
    function armConnectTimeout() {
        clearTimeout(connectTimeout);
        connectTimeout = setTimeout(() => {
            const net = state.net;
            if (!net.online || state.opponentName) return;
            net.status = net.isHost
                ? 'Đối thủ đang kết nối nhưng chưa thông. Nếu kẹt lâu: thử mạng khác hoặc cấu hình TURN server.'
                : 'Chưa kết nối được tới chủ phòng (kết nối P2P bị chặn hoặc chủ phòng đã rời). Thử vào lại, hoặc đổi mạng khác.';
            rerenderKeepInput();
        }, 20000);
    }

    function handleNetMessage(m) {
        const net = state.net;
        if (!net.online) return;

        if (m.type === 'arena_hello') {
            const firstTime = !net.connected || state.opponentName !== m.name;
            state.opponentName = String(m.name || 'Đối thủ').slice(0, 24);
            net.connected = true;
            net.busy = false;
            net.status = '';
            if (net.isHost) {
                net.oppReady = !!m.ready;
                if (firstTime) sysChat(`${state.opponentName} đã vào phòng.`);
                hostSendFullSync();
            } else {
                if (m.edition) state.edition = m.edition;
                if (m.mode) state.mode = m.mode;
                if (m.settings) state.settings = Object.assign({}, state.settings, m.settings);
                if (firstTime) sysChat(`Đã vào phòng của ${state.opponentName}.`);
            }
            rerenderKeepInput();
            return;
        }

        if (m.type === 'arena_sync' && !net.isHost) {
            if (m.edition) state.edition = m.edition;
            if (m.mode) state.mode = m.mode;
            if (m.settings) state.settings = Object.assign({}, state.settings, m.settings);
            if (m.screen === 4 && m.draft) {
                (async () => {
                    if (state.edition === '500') await ensureTceamCatalog();
                    resetDraft();
                    applyCanonical(m.draft);
                    state.screen = 4;
                    if (state.draft.phase !== 'ready') startDraftTimer();
                    render();
                })();
            } else {
                if (state.screen === 4) { stopTimer(); state.screen = 3; }
                rerenderKeepInput();
            }
            return;
        }

        if (m.type === 'arena_ready' && net.isHost) {
            net.oppReady = !!m.ready;
            rerenderKeepInput();
            return;
        }

        if (m.type === 'arena_settings' && !net.isHost) {
            state.settings = Object.assign({}, state.settings, m.settings || {});
            rerenderKeepInput();
            return;
        }

        if (m.type === 'arena_chat') {
            addChat(state.opponentName || 'Đối thủ', '#65C8FF', String(m.text || '').slice(0, 300));
            rerenderKeepInput();
            return;
        }

        if (m.type === 'arena_draft_start' && !net.isHost) {
            hideMatchResult();
            if (m.series) state.series = Object.assign({}, m.series);
            if (window.NvbArena) { const app = document.getElementById('nvbArenaApp'); if (app && app.classList.contains('nvb-hidden')) window.NvbArena.show(4); }
            if (m.settings) state.settings = Object.assign({}, state.settings, m.settings);
            if (m.edition) state.edition = m.edition;
            if (m.mode) state.mode = m.mode;
            (async () => {
                if (state.edition === '500') await ensureTceamCatalog();
                resetDraft();
                applyCanonical(m.draft);
                state.screen = 4;
                startDraftTimer();
                render();
            })();
            return;
        }

        if (m.type === 'arena_lock' && net.isHost) {
            if (m.phase !== state.draft.phase) return;
            net.locks.guest = m.payload || {};
            state.draft.p2Locked = true;
            hostTryAdvance();
            render();
            return;
        }

        if (m.type === 'arena_lockstate' && !net.isHost) {
            if (m.phase === state.draft.phase) {
                state.draft.p2Locked = !!m.hostLocked;
                render();
            }
            return;
        }

        if (m.type === 'arena_draft' && !net.isHost) {
            applyCanonical(m.draft);
            if (m.notice) sysChat(m.notice);
            if (state.draft.phase !== 'ready') startDraftTimer(); else stopTimer();
            render();
            if (m.notice) alert(m.notice);
            return;
        }

        if (m.type === 'arena_back_to_room' && !net.isHost) {
            hideMatchResult();
            if (document.getElementById('nvbArenaApp')?.classList.contains('nvb-hidden')) window.NvbArena.show(3);
            stopTimer();
            state.screen = 3;
            rerenderKeepInput();
            return;
        }

        if (m.type === 'arena_launch' && !net.isHost) {
            // Khách xem stream từ Host: chỉ cần chuyển sang màn hình game
            const app = document.getElementById('nvbArenaApp');
            const legacy = document.querySelector('.app-container');
            if (m.lockstep) {
                // Lockstep: khách cũng tự chạy game (không xem stream)
                launchIntoGame(m.lockstep);
                return;
            }
            if (app) app.classList.add('nvb-hidden');
            if (legacy) legacy.classList.remove('nvb-hidden');
            enterMatchView('guest');
            return;
        }

        if (m.type === 'arena_result' && !net.isHost) {
            showMatchResult({ winner: m.winner, series: m.series });
            return;
        }

        if (m.type === 'arena_restream' && net.isHost) {
            // Khách báo không có hình: dựng lại kết nối (lúc này canvas game đã hiển thị)
            if (window.NvbNet && typeof window.NvbNet.restartStream === 'function') window.NvbNet.restartStream();
            return;
        }

        if (m.type === 'arena_leave') {
            onOpponentGone(`${state.opponentName || 'Đối thủ'} đã rời phòng.`);
            return;
        }
    }

    function onOpponentGone(text) {
        const net = state.net;
        if (!net.online) return;
        stopTimer();
        if (net.isHost) {
            sysChat(text);
            state.opponentName = null;
            net.connected = false;
            net.oppReady = false;
            net.locks = { host: null, guest: null };
            if (state.screen === 4) state.screen = 3;
            render();
            if (window.NvbNet) window.NvbNet.reopenForNewGuest(); // phòng vẫn mở cho người khác
        } else {
            alert(text + ' Phòng đã đóng.');
            leaveOnlineRoom();
            state.screen = 2;
            render();
        }
    }

    function loadPlayerName() {
        try {
            const n = localStorage.getItem('nvb_player_name');
            if (n) return n.slice(0, 24);
        } catch (_) {}
        return 'Player' + Math.floor(100 + Math.random() * 900);
    }
    function loadPlayerTag() {
        try {
            let t = localStorage.getItem('nvb_player_tag');
            if (!t) { t = '#' + String(Math.floor(1000 + Math.random() * 9000)); localStorage.setItem('nvb_player_tag', t); }
            return t;
        } catch (_) { return '#0000'; }
    }

    // Ghép trận nhanh: chờ (poll) tới khi có đối thủ, rồi vào luồng phòng thật
    let qmTimer = null;
    function stopQuickMatch(pid) {
        if (qmTimer) { clearInterval(qmTimer); qmTimer = null; }
        if (pid) fetch('/api/matchmaking/leave', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playerId: pid }) }).catch(() => {});
    }
    async function startQuickMatch(stEl) {
        stopQuickMatch();
        const pid = 'nvb-' + Math.random().toString(36).slice(2, 10);
        const startedAt = Date.now();
        const onMatched = (data) => {
            stopQuickMatch();
            state.edition = 'bvn26';
            state.mode = '1v1';
            state.navTab = 'arena';
            if (data.role === 'host') startHosting(data.roomId);
            else setTimeout(() => startJoining(data.roomId), 1500); // chờ Host tạo offer
        };
        const show = (t) => { const el = document.getElementById('nvbCommQmStatus'); if (el) el.innerText = t; };
        try {
            const res = await fetch('/api/matchmaking/join', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ playerId: pid, name: state.playerName })
            });
            const data = await res.json();
            if (data.state === 'matched') return onMatched(data);
            show(`Đang tìm đối thủ... (${data.searching || 1} người trong hàng đợi)`);
        } catch (_) {
            show('Không thể kết nối máy chủ ghép trận.');
            return;
        }
        qmTimer = setInterval(async () => {
            if (Date.now() - startedAt > 120000) {
                stopQuickMatch(pid);
                show('Chưa tìm được đối thủ. Thử lại sau nhé!');
                return;
            }
            try {
                const r = await fetch(`/api/matchmaking/status?playerId=${encodeURIComponent(pid)}`);
                const d = await r.json();
                if (d.state === 'matched') onMatched(d);
                else if (d.state === 'idle') {
                    // bị loại khỏi hàng đợi (mạng chập chờn): xin vào lại
                    await fetch('/api/matchmaking/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playerId: pid, name: state.playerName }) });
                } else show(`Đang tìm đối thủ... (${d.searching || 1} người trong hàng đợi)`);
            } catch (_) {}
        }, 2000);
    }

    window.addEventListener('beforeunload', () => {
        if (state.net && state.net.online) netSend({ type: 'arena_leave' });
    });

    // ==========================================
    // CHẾ ĐỘ XEM TRẬN GỌN (ẩn toàn bộ giao diện cũ, chỉ giữ khung game)
    // ==========================================
    function injectMatchViewStyle() {
        if (document.getElementById('nvbMatchViewStyle')) return;
        const st = document.createElement('style');
        st.id = 'nvbMatchViewStyle';
        st.textContent = `
        body.nvb-match-view .app-container > .header,
        body.nvb-match-view .game-wrapper > *:not(.game-container),
        body.nvb-match-view #tceamHub,
        body.nvb-match-view .lobby-panel,
        body.nvb-match-view .input-hud,
        body.nvb-match-view .virtual-controls-bar,
        body.nvb-match-view #matchModeAlert { display: none !important; }
        body.nvb-match-view.nvb-match-guest #rufflePlayer,
        body.nvb-match-view.nvb-match-guest #loadingOverlay { display: none !important; }
        body.nvb-match-view.nvb-match-guest #remoteVideo { display: block !important; width: 100%; height: 100%; object-fit: contain; background: #000; }
        body.nvb-match-view { background: #07090D; }
        body.nvb-match-view .app-container { display: block !important; max-width: none !important; width: 100% !important; padding: 64px 0 0 !important; min-height: 100vh; }
        body.nvb-match-view .game-wrapper { display: block !important; width: 100% !important; max-width: 1280px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
        body.nvb-match-view .app-container > *:not(.game-wrapper):not(.modal-backdrop) { display: none !important; }
        body.nvb-match-view .game-container {
            margin: 0 auto; position: relative;
            width: min(100%, calc((100vh - 110px) * 1.5)) !important; aspect-ratio: 3 / 2 !important; height: auto !important; max-height: none !important;
            background: #000; border-radius: 12px; overflow: hidden; border: 1px solid rgba(255,255,255,0.08);
        }
        body.nvb-match-view #flashPlayerWrapper { position: relative; width: 100%; height: 100%; }
        body.nvb-match-view #rufflePlayer { width: 100%; height: 100%; }
        #nvbMatchBar { display: none; }
        .nvb-settings-backdrop { z-index: 9550 !important; }
        .nvb-settings-drawer { z-index: 9600 !important; }
        #keyModal { z-index: 9700 !important; }
        #nvbMatchResult { z-index: 9400 !important; }
        body.nvb-match-view #nvbMatchBar {
            display: flex; position: fixed; top: 0; left: 0; right: 0; z-index: 9000; height: 56px;
            align-items: center; justify-content: space-between; gap: 16px; padding: 0 20px;
            background: rgba(10, 13, 19, 0.96); border-bottom: 1px solid rgba(255,255,255,0.08);
            font-family: inherit; color: #E8EDF5;
        }
        #nvbMatchBar .nvb-mb-title { font-size: 13px; font-weight: 700; letter-spacing: 0.04em; text-align: center; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        #nvbMatchBar .nvb-mb-title span { color: #99A5B8; font-weight: 500; }
        #nvbMatchBar .nvb-mb-group { display: flex; gap: 8px; align-items: center; }
        #nvbMatchBar button {
            background: #151B26; color: #E8EDF5; border: 1px solid rgba(255,255,255,0.1); border-radius: 8px;
            padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer;
        }
        #nvbMatchBar button:hover, #nvbMatchBar button:focus-visible { border-color: #FFB547; outline: none; }
        #nvbMatchBar .nvb-mb-ping { font-size: 12px; color: #4BE3B0; min-width: 70px; text-align: right; }
        #nvbStreamWait {
            position: absolute; inset: 0; z-index: 50; display: flex; flex-direction: column; align-items: center; justify-content: center;
            gap: 14px; background: #07090D; color: #E8EDF5; text-align: center; padding: 24px;
        }
        #nvbStreamWait strong { font-size: 18px; letter-spacing: 0.04em; }
        #nvbStreamWait small { color: #99A5B8; font-size: 13px; }
        #nvbStreamWait button { background: #FFB547; color: #111; border: 0; border-radius: 8px; padding: 10px 18px; font-weight: 700; cursor: pointer; }
        #nvbStreamWait .nvb-sw-spin { width: 36px; height: 36px; border: 3px solid rgba(255,255,255,0.15); border-top-color: #FFB547; border-radius: 50%; animation: nvbSpin 0.9s linear infinite; }
        @keyframes nvbSpin { to { transform: rotate(360deg); } }
        #nvbAudioHint { position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 40; background: rgba(0,0,0,0.75); color: #fff; font-size: 12px; padding: 6px 12px; border-radius: 999px; pointer-events: none; }
        `;
        document.head.appendChild(st);
    }

    function ensureMatchBar() {
        let bar = document.getElementById('nvbMatchBar');
        if (bar) return bar;
        bar = document.createElement('div');
        bar.id = 'nvbMatchBar';
        bar.innerHTML = `
            <div class="nvb-mb-group"><button type="button" id="nvbMbLeave">← Về sảnh</button></div>
            <div class="nvb-mb-title" id="nvbMbTitle"></div>
            <div class="nvb-mb-group">
                <span class="nvb-mb-ping" id="nvbMbPing"></span>
                <button type="button" id="nvbMbKeys">⚙️ Cài đặt</button>
                <button type="button" id="nvbMbFull">⛶ Toàn màn hình</button>
            </div>`;
        document.body.appendChild(bar);
        bar.querySelector('#nvbMbLeave').onclick = () => window.NvbArena.show(4);
        bar.querySelector('#nvbMbKeys').onclick = () => openSettings('controls');
        bar.querySelector('#nvbMbFull').onclick = () => {
            const target = document.getElementById('gameContainer') || document.documentElement;
            if (document.fullscreenElement) document.exitFullscreen?.();
            else target.requestFullscreen?.();
        };
        return bar;
    }

    let pingMirrorTimer = null;
    let streamWaitTimer = null;

    function enterMatchView(role) {
        injectMatchViewStyle();
        ensureMatchBar();
        const isGuest = role === 'guest';
        document.body.classList.add('nvb-match-view');
        document.body.classList.toggle('nvb-match-guest', isGuest);
        if (window.TceamHub && typeof window.TceamHub.hide === 'function') window.TceamHub.hide();

        const d = state.draft;
        const me = esc(state.playerName), opp = esc(state.opponentName || 'Đối thủ');
        const p1Name = findChar(d.p1Picks[0])?.name || '', p2Name = findChar(d.p2Picks[0])?.name || '';
        const title = document.getElementById('nvbMbTitle');
        if (title) {
            if (state.mode === 'training' || !state.net.online) title.innerHTML = `LUYỆN TẬP <span>· ${esc(p1Name)}</span>`;
            else title.innerHTML = `${me} <span>(${esc(p1Name)})</span> &nbsp;VS&nbsp; ${opp} <span>(${esc(p2Name)})</span> &nbsp;<span>· PHÒNG ${esc(state.roomCode)}</span>`;
        }

        // Hiện ping thật từ phần mạng
        clearInterval(pingMirrorTimer);
        pingMirrorTimer = setInterval(() => {
            const el = document.getElementById('nvbMbPing');
            const v = document.getElementById('pingVal')?.innerText;
            if (el) el.innerText = state.net.online && v && v !== '--' ? `● ${v} ms` : '';
        }, 1000);

        hideMatchResult();
        startResultWatcher();
        if (isGuest) setupGuestStreamView();
        else {
            const rp = document.getElementById('rufflePlayer');
            if (rp) rp.style.display = 'block';
            setTimeout(() => window.dispatchEvent(new Event('resize')), 100); // cho Ruffle/encoder cập nhật kích thước
        }
    }

    function exitMatchView() {
        stopResultWatcher();
        if (typeof window.stopLockstepMatch === 'function') window.stopLockstepMatch();
        document.body.classList.remove('nvb-match-view', 'nvb-match-guest');
        clearInterval(pingMirrorTimer);
        clearTimeout(streamWaitTimer);
        document.getElementById('nvbStreamWait')?.remove();
        document.getElementById('nvbAudioHint')?.remove();
    }

    // Khách: hiện màn chờ tới khi thật sự có hình từ chủ phòng
    function setupGuestStreamView() {
        const video = document.getElementById('remoteVideo');
        const wrap = document.getElementById('flashPlayerWrapper') || video?.parentElement;
        if (!video || !wrap) return;
        video.classList.remove('hidden');
        if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';

        const hasPicture = () => video.srcObject && video.videoWidth > 0 && !video.paused;
        document.getElementById('nvbStreamWait')?.remove();
        if (hasPicture()) { showAudioHint(video, wrap); return; }

        const box = document.createElement('div');
        box.id = 'nvbStreamWait';
        box.innerHTML = `<div class="nvb-sw-spin"></div><strong>ĐANG NHẬN HÌNH TỪ CHỦ PHÒNG…</strong><small>Trận đấu sẽ hiện ngay khi chủ phòng vào game.</small>`;
        wrap.appendChild(box);

        const done = () => {
            if (!hasPicture()) return;
            box.remove();
            clearTimeout(streamWaitTimer);
            showAudioHint(video, wrap);
        };
        video.addEventListener('playing', done);
        video.addEventListener('resize', done);
        video.addEventListener('loadeddata', done);
        if (video.srcObject && video.paused) video.play().catch(() => {});

        clearTimeout(streamWaitTimer);
        streamWaitTimer = setTimeout(() => {
            if (hasPicture() || !document.body.contains(box)) return;
            box.innerHTML = `<strong>CHƯA NHẬN ĐƯỢC HÌNH</strong><small>Kết nối hình ảnh có thể bị kẹt. Bấm để yêu cầu chủ phòng gửi lại.</small><button type="button" id="nvbRestreamBtn">↻ Kết nối lại hình</button>`;
            box.querySelector('#nvbRestreamBtn').onclick = () => {
                netSend({ type: 'arena_restream' });
                box.innerHTML = `<div class="nvb-sw-spin"></div><strong>ĐANG KẾT NỐI LẠI HÌNH…</strong><small>Mất vài giây.</small>`;
            };
        }, 12000);
    }

    function showAudioHint(video, wrap) {
        if (!video.muted || document.getElementById('nvbAudioHint')) return;
        const hint = document.createElement('div');
        hint.id = 'nvbAudioHint';
        hint.innerText = '🔇 Bấm vào màn hình để bật tiếng';
        wrap.appendChild(hint);
        const unmute = () => { video.muted = false; video.play().catch(() => {}); hint.remove(); video.focus(); };
        video.addEventListener('click', unmute, { once: true });
        wrap.addEventListener('click', unmute, { once: true });
    }

    // ==========================================
    // BẢNG CÀI ĐẶT (drawer) — điều khiển các nút của giao diện cũ (ẩn)
    // Giao diện cũ vẫn giữ logic; bảng mới chỉ là "mặt tiền" đồng bộ phong cách.
    // ==========================================
    const SETTINGS_MIRRORS = [
        // [id bảng mới, id nút cũ]
        ['nvbSetKeyLayout', 'presetSelect'],
        ['nvbSetGamepadTarget', 'gamepadTargetSelect'],
        ['nvbSetGamepadPreset', 'gamepadPresetSelect'],
        ['nvbSetStreamQuality', 'streamQualitySelect']
    ];

    function cleanOptionLabel(t) {
        // Bỏ emoji đầu dòng cho gọn
        return String(t || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
    }

    function syncSelectFromLegacy(newId, oldId) {
        const nu = document.getElementById(newId), old = document.getElementById(oldId);
        if (!nu || !old) return;
        nu.innerHTML = Array.from(old.options).map(o =>
            `<option value="${esc(o.value)}" ${o.disabled ? 'disabled' : ''}>${esc(cleanOptionLabel(o.textContent))}</option>`).join('');
        nu.value = old.value;
    }

    function pushToLegacy(oldId, value, isCheckbox) {
        const old = document.getElementById(oldId);
        if (!old) return;
        if (isCheckbox) old.checked = !!value; else old.value = value;
        old.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function refreshSettingsDrawer() {
        SETTINGS_MIRRORS.forEach(([n, o]) => syncSelectFromLegacy(n, o));
        const ad = document.getElementById('nvbSetAutoDownscale'), adOld = document.getElementById('chkAutoDownscale');
        if (ad && adOld) ad.checked = adOld.checked;

        const modeOld = document.getElementById('netplayModeSelect');
        const isGuest = !!(state.net.online && !state.net.isHost);
        document.querySelectorAll('input[name="nvbNetMode"]').forEach(r => {
            r.checked = modeOld ? r.value === modeOld.value : r.value === 'stream';
            r.disabled = isGuest || state.screen === 4 && state.net.online; // khách / đang cấm chọn thì không đổi
        });
        updateGamepadBadge();
    }

    function updateGamepadBadge() {
        const badge = document.getElementById('nvbGamepadStatus');
        const src = document.getElementById('gamepadStatusText');
        if (!badge) return;
        const txt = src ? src.innerText.replace(/^Tay cầm:\s*/i, '') : '';
        const connected = !!txt && !/chưa/i.test(txt);
        badge.innerText = connected ? `Đã kết nối: ${txt}` : 'Chưa cắm tay cầm';
        badge.classList.toggle('is-connected', connected);
    }

    let gamepadBadgeTimer = null;
    function openSettings(tab) {
        refreshSettingsDrawer();
        if (tab) selectSettingsTab(tab);
        document.body.classList.add('nvb-settings-open');
        document.getElementById('nvbSettingsDrawer')?.setAttribute('aria-hidden', 'false');
        clearInterval(gamepadBadgeTimer);
        gamepadBadgeTimer = setInterval(updateGamepadBadge, 1000);
        setTimeout(() => document.getElementById('nvbSettingsClose')?.focus(), 50);
    }
    function closeSettings() {
        document.body.classList.remove('nvb-settings-open');
        document.getElementById('nvbSettingsDrawer')?.setAttribute('aria-hidden', 'true');
        clearInterval(gamepadBadgeTimer);
    }
    function selectSettingsTab(tab) {
        document.querySelectorAll('[data-settings-tab]').forEach(b => b.classList.toggle('is-active', b.dataset.settingsTab === tab));
        document.querySelectorAll('[data-settings-panel]').forEach(p => p.classList.toggle('is-active', p.dataset.settingsPanel === tab));
    }

    function bindSettingsDrawer() {
        if (bindSettingsDrawer.done) return;
        bindSettingsDrawer.done = true;
        document.getElementById('nvbSettingsClose')?.addEventListener('click', closeSettings);
        document.getElementById('nvbSettingsBackdrop')?.addEventListener('click', closeSettings);
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && document.body.classList.contains('nvb-settings-open')) closeSettings();
        });
        document.querySelectorAll('[data-settings-tab]').forEach(b => b.addEventListener('click', () => selectSettingsTab(b.dataset.settingsTab)));
        SETTINGS_MIRRORS.forEach(([n, o]) => {
            document.getElementById(n)?.addEventListener('change', e => pushToLegacy(o, e.target.value));
        });
        document.getElementById('nvbSetAutoDownscale')?.addEventListener('change', e => pushToLegacy('chkAutoDownscale', e.target.checked, true));
        document.querySelectorAll('input[name="nvbNetMode"]').forEach(r => r.addEventListener('change', () => {
            if (r.checked) pushToLegacy('netplayModeSelect', r.value);
        }));
        document.getElementById('nvbOpenKeyEditor')?.addEventListener('click', () => {
            closeSettings();
            document.getElementById('btnOpenKeyModal')?.click();
        });
        // Khi bảng đổi phím cũ đóng/đổi kiểu, cập nhật lại bảng mới
        document.getElementById('presetSelect')?.addEventListener('change', () => {
            const n = document.getElementById('nvbSetKeyLayout'), o = document.getElementById('presetSelect');
            if (n && o) n.value = o.value;
        });
    }

    // ==========================================
    // MÀN KẾT QUẢ SAU TRẬN
    // Host (hoặc chơi một mình) theo dõi getBattleState; hết trận thì
    // tính kết quả, cộng tỉ số loạt BO và gửi cho khách.
    // ==========================================
    function seriesTarget() {
        const f = String(state.settings.format || 'BO3');
        const n = f.startsWith('BO5') ? 5 : f.startsWith('BO1') ? 1 : 3;
        return { n, need: Math.ceil(n / 2), label: 'BO' + n };
    }
    function freshSeries() { return { host: 0, guest: 0, game: 1, over: false }; }

    let resultWatchTimer = null;
    function startResultWatcher() {
        stopResultWatcher();
        if (state.net.online && !state.net.isHost) return; // khách nhận kết quả từ host
        let seenFight = false, last = null, outSince = 0;
        const startedAt = Date.now();
        resultWatchTimer = setInterval(() => {
            const br = window.bvnBridge;
            if (!br || typeof br.getBattleState !== 'function') return;
            let s = null;
            try { s = br.getBattleState(); } catch (_) { return; }
            if (s && s.inFight) {
                seenFight = true;
                last = s;
                outSince = 0;
                return;
            }
            if (!seenFight || !last) {
                if (Date.now() - startedAt > 120000) stopResultWatcher(); // không vào được trận
                return;
            }
            // Ra khỏi trận liên tục 2.5s mới tính là hết (tránh nhầm lúc khởi động lại trận)
            if (!outSince) { outSince = Date.now(); return; }
            if (Date.now() - outSince < 2500) return;
            stopResultWatcher();
            onMatchFinished(last);
        }, 500);
    }
    function stopResultWatcher() {
        clearInterval(resultWatchTimer);
        resultWatchTimer = null;
    }

    function onMatchFinished(last) {
        // Ai thắng nhiều hiệp hơn thắng; bằng nhau thì xét máu cuối
        let winner = 'draw';
        if (last.p1Wins !== last.p2Wins) winner = last.p1Wins > last.p2Wins ? 'p1' : 'p2';
        else if (last.p1Hp !== last.p2Hp) winner = last.p1Hp > last.p2Hp ? 'p1' : 'p2';

        if (!state.net.online) {
            showMatchResult({ winner, local: true });
            return;
        }
        // Online: P1 = host, P2 = khách
        const ser = state.series;
        if (winner === 'p1') ser.host++;
        else if (winner === 'p2') ser.guest++;
        const t = seriesTarget();
        ser.over = ser.host >= t.need || ser.guest >= t.need;
        const payload = { winner: winner === 'p1' ? 'host' : winner === 'p2' ? 'guest' : 'draw', series: Object.assign({}, ser) };
        netSend(Object.assign({ type: 'arena_result' }, payload));
        showMatchResult(payload);
    }

    function setR(root, key, val, attr) {
        const el = root.querySelector(`[data-r="${key}"]`);
        if (!el) return;
        if (attr) el.setAttribute(attr, val); else el.textContent = val;
    }

    function showMatchResult(res) {
        const root = document.getElementById('nvbMatchResult');
        if (!root) return;
        const d = state.draft;
        const online = !!state.net.online;
        const iAmHost = !online || state.net.isHost;
        const meChar = findChar(d.p1Picks[0]), oppChar = findChar(d.p2Picks[0]);

        // Kết quả theo góc nhìn của máy này
        let mine;
        if (res.local) mine = res.winner === 'p1' ? 'win' : res.winner === 'p2' ? 'lose' : 'draw';
        else mine = res.winner === 'draw' ? 'draw' : ((res.winner === 'host') === iAmHost ? 'win' : 'lose');

        root.classList.remove('is-win', 'is-lose', 'is-draw');
        root.classList.add('is-' + mine);
        setR(root, 'headline', res.local
            ? (mine === 'win' ? 'P1 THẮNG' : mine === 'lose' ? 'P2 THẮNG' : 'HÒA')
            : (mine === 'win' ? 'CHIẾN THẮNG' : mine === 'lose' ? 'THẤT BẠI' : 'HÒA'));

        setR(root, 'p1-name', res.local ? 'Người chơi 1' : state.playerName);
        setR(root, 'p2-name', res.local ? 'Người chơi 2' : (state.opponentName || 'Đối thủ'));
        setR(root, 'p1-char', meChar ? meChar.name : '');
        setR(root, 'p2-char', oppChar ? oppChar.name : '');
        setR(root, 'p1-avatar', meChar ? meChar.avatar : 'assets/avatars/naruto.png', 'src');
        setR(root, 'p2-avatar', oppChar ? oppChar.avatar : 'assets/avatars/ichigo.png', 'src');

        // Cột thắng phát sáng
        const p1Col = root.querySelector('[data-r="p1-name"]')?.closest('[class*="player"], [class*="col"], [class*="side"]');
        const p2Col = root.querySelector('[data-r="p2-name"]')?.closest('[class*="player"], [class*="col"], [class*="side"]');
        p1Col?.classList.toggle('is-winner', mine === 'win');
        p2Col?.classList.toggle('is-winner', mine === 'lose');

        const rematch = document.getElementById('nvbResultRematch');
        const backRoom = document.getElementById('nvbResultBackRoom');
        if (res.local) {
            setR(root, 'score', '');
            setR(root, 'format', 'LUYỆN TẬP');
            setR(root, 'status', '');
            if (rematch) { rematch.disabled = false; rematch.textContent = 'Đánh lại'; }
            if (backRoom) { backRoom.disabled = false; backRoom.textContent = 'Chọn lại tướng'; }
        } else {
            const ser = res.series || state.series;
            state.series = Object.assign({}, ser);
            const myScore = iAmHost ? ser.host : ser.guest, oppScore = iAmHost ? ser.guest : ser.host;
            const t = seriesTarget();
            setR(root, 'score', `${myScore} - ${oppScore}`);
            setR(root, 'format', `${t.label} • VÁN ${ser.game}`);
            let status = '';
            if (ser.over) status = myScore > oppScore ? `🏆 Bạn thắng chung cuộc ${t.label}!` : `${state.opponentName || 'Đối thủ'} thắng chung cuộc ${t.label}.`;
            else status = `Cần thắng ${t.need} ván để giành chiến thắng chung cuộc.`;
            if (!iAmHost) status += ' Chủ phòng sẽ bắt đầu ván tiếp theo.';
            setR(root, 'status', status);
            if (rematch) {
                rematch.disabled = !iAmHost;
                rematch.textContent = iAmHost ? (ser.over ? 'Đấu loạt mới' : 'Đánh ván tiếp') : 'Chờ chủ phòng…';
            }
            if (backRoom) { backRoom.disabled = false; backRoom.textContent = 'Về phòng chờ'; }
        }
        root.classList.remove('nvb-hidden');
        setTimeout(() => (rematch && !rematch.disabled ? rematch : backRoom)?.focus(), 80);
    }

    function hideMatchResult() {
        document.getElementById('nvbMatchResult')?.classList.add('nvb-hidden');
    }

    function bindMatchResult() {
        if (bindMatchResult.done) return;
        bindMatchResult.done = true;
        document.getElementById('nvbResultRematch')?.addEventListener('click', async () => {
            if (state.net.online && !state.net.isHost) return;
            hideMatchResult();
            if (!state.net.online) { // luyện tập: đánh lại ngay
                launchIntoGame();
                return;
            }
            if (state.series.over) state.series = freshSeries();
            else state.series.game++;
            // Ván mới: quay lại Cấm & Chọn
            if (state.edition === '500') await ensureTceamCatalog();
            resetDraft();
            state.net.locks = { host: null, guest: null };
            netSend({ type: 'arena_draft_start', settings: state.settings, edition: state.edition, mode: state.mode, draft: canonicalFromLocal(), series: state.series });
            window.NvbArena.show(4);
        });
        document.getElementById('nvbResultBackRoom')?.addEventListener('click', () => {
            hideMatchResult();
            if (!state.net.online) { window.NvbArena.show(4); return; }
            if (state.net.isHost) {
                state.net.oppReady = false;
                state.net.locks = { host: null, guest: null };
                netSend({ type: 'arena_back_to_room' });
            }
            window.NvbArena.show(3);
        });
        document.getElementById('nvbResultHome')?.addEventListener('click', () => {
            if (state.net.online && !confirm('Rời phòng đấu hiện tại?')) return;
            hideMatchResult();
            leaveOnlineRoom();
            state.series = freshSeries();
            window.NvbArena.show(1);
        });
    }

    // Số người online thật (thay chỗ "-- đang online")
    async function refreshLiveOnline() {
        try {
            const s = await fetch('/api/stats').then(r => r.json());
            const n = (s.searching || 0) + (s.playing || 0) * 2;
            const el = document.querySelector('#nvbLiveOnline .live-stat-val');
            if (el) el.textContent = `${n} đang chơi`;
            document.getElementById('nvbLiveOnline')?.setAttribute('data-live', 'true');
        } catch (_) {}
    }

    function renderNav() {
        const rightBtn = state.screen === 1
            ? `<button class="nvb-user-btn" id="nvbNavPlayNow">Chơi ngay</button>`
            : `<button class="nvb-user-btn" id="nvbNavUser">${esc(state.playerName)} · ${esc(state.playerTag)}</button>`;
        return `
        <nav class="nvb-nav">
            <div class="nvb-nav-inner">
                <div class="nvb-nav-left">
                    <button type="button" class="nvb-brand" id="nvbBrandHome">
                        <div class="nvb-logo-box">N</div>
                        <div class="nvb-brand-text">
                            <strong>NVB</strong>
                            <span>ARENA</span>
                        </div>
                    </button>
                    <div class="nvb-links">
                        <button class="nvb-link ${state.navTab === 'arena' ? 'active' : ''}" data-nav="arena">ĐẤU TRƯỜNG</button>
                        <button class="nvb-link ${state.navTab === 'guide' ? 'active' : ''}" data-nav="guide">HƯỚNG DẪN</button>
                        <button class="nvb-link ${state.navTab === 'community' ? 'active' : ''}" data-nav="community">CỘNG ĐỒNG</button>
                    </div>
                </div>
                <div class="nvb-nav-right">
                    <div class="nvb-online-pill live-stat" id="nvbLiveOnline" data-live="false"><span class="nvb-dot-mint"></span> <span class="live-stat-val">-- đang online</span></div>
                    <button class="nvb-lang-btn" id="nvbNavSettings" title="Cài đặt" aria-label="Cài đặt">⚙</button>
                    <button class="nvb-lang-btn" id="nvbLangBtn">${state.lang}</button>
                    ${rightBtn}
                </div>
            </div>
        </nav>`;
    }

    function renderFooter() {
        return `
        <footer class="nvb-footer">
            <div class="nvb-footer-inner">
                <div><strong style="letter-spacing:0.06em">NVB ARENA / FAN-MADE PROJECT</strong></div>
                <div>Dự án cộng đồng • Không liên kết với nhà phát hành gốc</div>
                <div style="color:var(--nvb-mint)"><span class="nvb-dot-mint"></span> Asia · Việt Nam <span class="live-stat" id="nvbLivePing" data-live="false">&nbsp;●&nbsp; -- ms</span></div>
            </div>
        </footer>`;
    }

    function renderStepProgress(step) {
        const labels = ['Phiên bản', 'Chế độ', 'Phòng', 'Vào trận'];
        return `<nav class="nvb-stepper" aria-label="Tiến trình">${labels.map((label, idx) => {
            const num = idx + 1;
            const cls = num < step ? 'done' : (num === step ? 'active' : '');
            const sep = idx < labels.length - 1 ? '<span class="nvb-stepper-sep">›</span>' : '';
            return `<span class="nvb-stepper-item ${cls}"><strong>${num}.</strong> ${label}</span>${sep}`;
        }).join('')}</nav>`;
    }

    function renderScreen1() {
        return `
        <section class="nvb-hero">
            <div class="nvb-hero-art" style="background-image: url('assets/hero-clash.jpg')"></div>
            <div class="nvb-hero-overlay"></div>
            <div class="nvb-hero-content">
                <span class="nvb-pill-gold">NARUTO × BLEACH</span>
                <h1>HAI THẾ GIỚI.<br>MỘT ĐẤU TRƯỜNG.</h1>
                <p>Chọn phiên bản. Lập phòng cùng bạn bè. Khẳng định đẳng cấp đối kháng.</p>
                <div class="nvb-hero-meta">MIỄN PHÍ &nbsp;/&nbsp; CHƠI TRÊN TRÌNH DUYỆT &nbsp;/&nbsp; KHÔNG CẦN TẢI</div>
            </div>
        </section>

        <div class="nvb-section-head">
            <div>
                <h2>CHỌN PHIÊN BẢN CỦA BẠN</h2>
                <p>Hai trải nghiệm. Cùng một tinh thần đối kháng.</p>
            </div>
            ${renderStepProgress(1)}
        </div>

        <div class="nvb-editions-grid">
            <div class="nvb-edition-card featured">
                <img class="nvb-edition-art" src="assets/art-naruto.jpg" alt="Bản 2.6">
                <div class="nvb-edition-grad"></div>
                <div class="nvb-edition-body">
                    <span class="nvb-pill-gold">CLASSIC</span>
                    <h3>BẢN 2.6</h3>
                    <p class="nvb-edition-sub">Nguyên bản. Chuẩn kỹ năng.</p>
                    <div class="nvb-edition-note">Bộ tướng kinh điển · Cân bằng truyền thống</div>
                </div>
                <button class="nvb-btn-gold" id="nvbPick26"><span>Chơi bản 2.6</span><span>→</span></button>
            </div>

            <div class="nvb-edition-card">
                <img class="nvb-edition-art" src="assets/art-ichigo.jpg" alt="500 Tướng">
                <div class="nvb-edition-grad"></div>
                <div class="nvb-edition-body">
                    <span class="nvb-pill-cyan">MỞ RỘNG</span>
                    <h3>500 TƯỚNG</h3>
                    <p class="nvb-edition-sub">Đa vũ trụ. Vô hạn đội hình.</p>
                    <div class="nvb-edition-note">Kho tướng mở rộng · Combo đa dạng</div>
                </div>
                <button class="nvb-btn-dark" id="nvbPick500"><span>Chơi bản 500 tướng</span><span>→</span></button>
            </div>
        </div>

        <div class="nvb-status-strip">
            <div class="nvb-status-strip-left">
                <span style="color:var(--nvb-mint)">● &nbsp;Máy chủ ổn định</span>
                <span>⌨ &nbsp;Hỗ trợ bàn phím & Tay cầm</span>
            </div>
            <div>Phím mặc định: WASD / J K L · Có thể tùy chỉnh trong phòng</div>
        </div>`;
    }

    function renderScreen2() {
        const edLabel = state.edition === '500' ? '500 TƯỚNG / MỞ RỘNG' : 'BẢN 2.6 / CLASSIC';
        const assistNote = hasAssist() ? ' + 1 hỗ trợ' : ' (Không hỗ trợ)';
        const assistBanNote = hasAssist() ? 'Cấm 3 tướng + 2 hỗ trợ · Chọn mù' : 'Cấm 3 tướng · Chọn mù';
        const modes = [
            { id: '1v1', num: '01', badge: '1 VS 1', title: 'ĐẤU ĐƠN', tagline: 'Chơi với bạn · Tự động tạo phòng.', desc: `1 tướng chính${assistNote} / người\n${assistBanNote}`, img: 'assets/art-naruto.jpg' },
            { id: '3v3', num: '02', badge: '3 VS 3', title: 'ĐẤU ĐỘI', tagline: 'Chơi với bạn · Xây đội hình 3v3.', desc: `3 tướng chính${assistNote} / người\n${assistBanNote}`, img: 'assets/art-sasuke.jpg' },
            { id: 'training', num: '03', badge: 'SOLO / LUYỆN TẬP', title: 'LUYỆN TẬP', tagline: 'Chơi đơn · Vào thẳng trận không cần cấm chọn.', desc: `Tự do chọn tướng${hasAssist() ? ' và hỗ trợ' : ''}\nKhông cấm chọn · Vào ngay đấu trường`, img: 'assets/art-kakashi.jpg' }
        ];
        const isSolo = state.mode === 'training';
        return `
        <div class="nvb-subhead">
            <button class="nvb-back-link" id="nvbBackTo1">← Đổi phiên bản</button>
            <div class="nvb-crumb-gold">${edLabel}</div>
        </div>

        <div class="nvb-page-title-row">
            <div>
                <h1>BẠN MUỐN ĐẤU THẾ NÀO?</h1>
                <p>${isSolo ? 'Chế độ Luyện tập / Chơi đơn vào thẳng chọn tướng, không cần tạo phòng.' : 'Chọn Đấu Đơn hoặc Đấu Đội để tự động tạo phòng Cấm & Chọn với bạn bè.'}</p>
            </div>
            ${renderStepProgress(2)}
        </div>

        <div class="nvb-modes-grid">
            ${modes.map(m => {
                const active = state.mode === m.id;
                return `
                <div class="nvb-mode-card ${active ? 'active' : ''}" data-mode="${m.id}" role="button" tabindex="0" aria-pressed="${active}">
                    <img class="nvb-mode-art" src="${m.img}" alt="${m.title}">
                    <div class="nvb-mode-grad"></div>
                    <div class="nvb-mode-top">
                        <span class="nvb-mode-num">${m.num}</span>
                        <span class="nvb-mode-badge">${m.badge}</span>
                    </div>
                    <div class="nvb-mode-body">
                        <h3>${m.title}</h3>
                        <p class="nvb-mode-tagline">${m.tagline}</p>
                        <p class="nvb-mode-details">${m.desc.replace('\n', '<br>')}</p>
                        <div class="nvb-mode-status">${active ? '● &nbsp;Đang chọn' : 'Chọn chế độ →'}</div>
                    </div>
                </div>`;
            }).join('')}
        </div>

        <div class="nvb-quick-rules">
            <div>
                <small>LUẬT CHẾ ĐỘ ĐANG CHỌN</small>
                <strong>${isSolo ? 'Chọn tướng tự do · Không cấm chọn · Vào thẳng trận' : `${assistBanNote} • ${state.settings.format.split(' · ')[0]} • ${state.settings.turnTime}s / lượt`}</strong>
            </div>
            <div style="font-size:12px;color:var(--nvb-muted)">${isSolo ? 'Chế độ chơi đơn' : 'Tự động tạo phòng khi tiếp tục'}</div>
        </div>

        <div class="nvb-mode-actions">
            <div class="nvb-join-inline">
                <span style="font-size:14px;color:var(--nvb-muted)">Đã có mã phòng?</span>
                <input class="nvb-input-dark" id="nvbJoinCodeInput" placeholder="Nhập mã phòng" style="width:185px">
                <button class="nvb-btn-dark" id="nvbJoinRoomBtn" style="min-width:130px">Vào phòng</button>
            </div>
            <button class="nvb-btn-gold" id="nvbCreateRoomBtn" style="min-width:240px"><span>${isSolo ? 'Vào chọn tướng' : 'Tạo phòng đấu'}</span><span>→</span></button>
        </div>

        ${state.mode ? `
        <div class="nvb-sticky-continue">
            <div class="nvb-sticky-info">
                <span>Đang chọn:</span>
                <strong>${modes.find(m => m.id === state.mode)?.title || 'ĐẤU ĐƠN'} (${modes.find(m => m.id === state.mode)?.badge || '1 VS 1'})</strong>
            </div>
            <button type="button" class="nvb-btn-gold" id="nvbStickyContinueBtn">
                <span>Tiếp tục</span><span>→</span>
            </button>
        </div>` : ''}`;
    }

    function renderScreen3() {
        const net = state.net;
        const settingsDisabled = net.isHost ? '' : 'disabled';
        const hostName = net.isHost ? state.playerName : (state.opponentName || '…');
        const modeLabel = state.mode === '3v3' ? 'ĐẤU ĐỘI 3V3' : state.mode === 'training' ? 'LUYỆN TẬP' : 'ĐẤU ĐƠN 1V1';
        const edLabel = state.edition === '500' ? '500 TƯỚNG' : 'BẢN 2.6';
        return `
        <div class="nvb-subhead">
            <button class="nvb-back-link" id="nvbBackTo2">← Chọn chế độ</button>
            <div class="nvb-crumb-gold">${edLabel} &nbsp;/&nbsp; ${modeLabel}</div>
        </div>

        <div class="nvb-page-title-row">
            <div>
                <h1>PHÒNG ĐẤU CỦA ${esc(hostName.toUpperCase())}</h1>
                <p>${net.status ? esc(net.status) : (net.isHost ? 'Gửi mã phòng cho đối thủ. Đối thủ sẵn sàng là có thể vào Cấm & Chọn.' : 'Bấm Sẵn sàng và chờ chủ phòng bắt đầu Cấm & Chọn.')}</p>
            </div>
            ${renderStepProgress(3)}
        </div>

        <div class="nvb-room-code-bar">
            <div class="nvb-room-code-left">
                <div class="nvb-room-code-val">
                    <small>MÃ PHÒNG</small>
                    <strong>${state.roomCode}</strong>
                </div>
                <button class="nvb-btn-dark" id="nvbCopyCodeBtn" style="min-width:154px">Sao chép mã</button>
                <span style="font-size:12px;color:var(--nvb-muted)">Phòng riêng tư • Chỉ người có mã mới tham gia</span>
            </div>
            <button class="nvb-btn-gold" id="nvbCopyInviteBtn" style="min-width:240px"><span>Sao chép liên kết mời</span><span>↗</span></button>
        </div>

        <div class="nvb-room-grid">
            <div>
                <div class="nvb-panel">
                    <div class="nvb-panel-head">
                        <span>NGƯỜI CHƠI</span>
                        <span style="color:var(--nvb-mint)">${state.opponentName ? 2 : 1} / 2</span>
                    </div>
                    <div class="nvb-players-row">
                        <div class="nvb-player-card">
                            <div class="nvb-player-top">
                                <img class="nvb-player-avatar" src="${net.isHost ? 'assets/avatars/naruto.png' : 'assets/avatars/ichigo.png'}" alt="${esc(state.playerName)}">
                                <div class="nvb-player-meta">
                                    <small>${net.isHost ? 'BẠN • CHỦ PHÒNG' : 'BẠN • KHÁCH'}</small>
                                    <strong>${esc(state.playerName)}</strong>
                                    <span class="live-stat" data-stat="p1-ping" data-live="false" style="font-size:12px;color:var(--nvb-mint)">● &nbsp;-- ms</span>
                                </div>
                            </div>
                            <div class="nvb-player-ready" style="${net.meReady ? '' : 'color:var(--nvb-muted)'}">${net.isHost ? '✓ &nbsp;Chủ phòng' : (net.meReady ? '✓ &nbsp;Đã sẵn sàng' : '○ &nbsp;Chưa sẵn sàng')}</div>
                        </div>

                        <div class="nvb-player-card p2" style="${state.opponentName ? '' : 'opacity:0.55'}">
                            <div class="nvb-player-top">
                                <img class="nvb-player-avatar" src="${net.isHost ? 'assets/avatars/ichigo.png' : 'assets/avatars/naruto.png'}" alt="" style="${state.opponentName ? '' : 'filter:grayscale(1)'}">
                                <div class="nvb-player-meta">
                                    <small>${net.isHost ? 'ĐỐI THỦ' : 'CHỦ PHÒNG'}</small>
                                    <strong>${state.opponentName ? esc(state.opponentName) : 'Đang chờ…'}</strong>
                                    <span class="live-stat" data-stat="p2-ping" data-live="false" style="font-size:12px;color:var(--nvb-mint)">${state.opponentName ? '● &nbsp;Đã kết nối' : '○ &nbsp;Chưa có người'}</span>
                                </div>
                            </div>
                            <div class="nvb-player-ready" style="${(net.isHost ? net.oppReady : true) && state.opponentName ? '' : 'color:var(--nvb-muted)'}">${!state.opponentName ? '… &nbsp;Chờ đối thủ vào phòng' : (net.isHost ? (net.oppReady ? '✓ &nbsp;Đã sẵn sàng' : '○ &nbsp;Chưa sẵn sàng') : '✓ &nbsp;Chủ phòng')}</div>
                        </div>
                    </div>
                </div>

                <div class="nvb-panel nvb-chat-box">
                    <div class="nvb-panel-head"><span>TRÒ CHUYỆN</span></div>
                    <div class="nvb-chat-log" id="nvbChatLog">
                        ${state.chat.length ? state.chat.map(m => `<div class="nvb-chat-line"><span class="nvb-chat-sender" style="color:${m.color}">${esc(m.sender)}</span><span>${esc(m.text)}</span></div>`).join('') : '<div class="nvb-chat-line"><span style="color:var(--nvb-muted)">Chưa có tin nhắn.</span></div>'}
                    </div>
                    <div class="nvb-chat-input-row">
                        <input id="nvbChatInput" placeholder="Nhắn gì đó với đối thủ…">
                        <button class="nvb-chat-send" id="nvbChatSendBtn">Gửi ↗</button>
                    </div>
                </div>
            </div>

            <div class="nvb-panel">
                <div style="font-size:13px;font-weight:700;margin-bottom:4px">THIẾT LẬP TRẬN ĐẤU</div>
                <div style="font-size:11px;color:var(--nvb-muted)">Chỉ chủ phòng được thay đổi</div>
                <div class="nvb-settings-list">
                    <div class="nvb-setting-row">
                        <label>Thể thức</label>
                        <select id="nvbSetFormat" ${settingsDisabled}>
                            <option value="BO1 · Thắng 1" ${state.settings.format.startsWith('BO1') ? 'selected' : ''}>BO1 · Thắng 1</option>
                            <option value="BO3 · Thắng 2 / 3" ${state.settings.format.startsWith('BO3') ? 'selected' : ''}>BO3 · Thắng 2 / 3</option>
                            <option value="BO5 · Thắng 3 / 5" ${state.settings.format.startsWith('BO5') ? 'selected' : ''}>BO5 · Thắng 3 / 5</option>
                        </select>
                    </div>
                    <div class="nvb-setting-row">
                        <label>Cấm & chọn</label>
                        <select id="nvbSetBanPick" ${settingsDisabled}>
                            <option value="on" ${state.settings.banPick ? 'selected' : ''}>Bật · 3 lượt cấm mỗi bên</option>
                            <option value="off" ${!state.settings.banPick ? 'selected' : ''}>Tắt · Chọn tướng trực tiếp</option>
                        </select>
                    </div>
                    <div class="nvb-setting-row">
                        <label>Thời gian mỗi lượt</label>
                        <select id="nvbSetTime" ${settingsDisabled}>
                            <option value="15" ${state.settings.turnTime === 15 ? 'selected' : ''}>15 giây</option>
                            <option value="30" ${state.settings.turnTime === 30 ? 'selected' : ''}>30 giây</option>
                            <option value="60" ${state.settings.turnTime === 60 ? 'selected' : ''}>60 giây</option>
                        </select>
                    </div>
                    <div class="nvb-setting-row">
                        <label>Chọn trùng tướng</label>
                        <select id="nvbSetMirror" ${settingsDisabled}>
                            <option value="no" ${!state.settings.allowMirror ? 'selected' : ''}>Không cho phép</option>
                            <option value="yes" ${state.settings.allowMirror ? 'selected' : ''}>Cho phép</option>
                        </select>
                    </div>
                </div>
                <div style="border-top:1px solid var(--nvb-border);padding-top:18px;margin-top:18px">
                    ${net.isHost ? `
                    <div style="font-size:12px;font-weight:500;color:${state.opponentName && net.oppReady ? 'var(--nvb-mint)' : 'var(--nvb-muted)'};margin-bottom:14px">${!state.opponentName ? '… &nbsp;Đang chờ đối thủ vào phòng' : (net.oppReady ? '✓ &nbsp;Cả hai người chơi đã sẵn sàng' : '○ &nbsp;Chờ đối thủ bấm Sẵn sàng')}</div>
                    <button class="nvb-btn-gold" id="nvbStartDraftBtn" style="width:100%" ${state.opponentName && net.oppReady ? '' : 'disabled'}><span>${state.settings.banPick ? 'Bắt đầu cấm & chọn' : 'Bắt đầu chọn tướng'}</span><span>→</span></button>
                    <div style="font-size:10px;color:var(--nvb-muted);text-align:center;margin-top:12px">Chỉ chủ phòng bắt đầu được khi đối thủ đã sẵn sàng.</div>` : `
                    <div style="font-size:12px;font-weight:500;color:${net.meReady ? 'var(--nvb-mint)' : 'var(--nvb-muted)'};margin-bottom:14px">${!state.opponentName ? '… &nbsp;Đang kết nối tới chủ phòng' : (net.meReady ? '✓ &nbsp;Bạn đã sẵn sàng — chờ chủ phòng bắt đầu' : '○ &nbsp;Bấm Sẵn sàng khi bạn đã chuẩn bị xong')}</div>
                    <button class="nvb-btn-gold" id="nvbReadyBtn" style="width:100%" ${state.opponentName ? '' : 'disabled'}><span>${net.meReady ? 'Hủy sẵn sàng' : 'Sẵn sàng'}</span><span>${net.meReady ? '✕' : '✓'}</span></button>
                    <div style="font-size:10px;color:var(--nvb-muted);text-align:center;margin-top:12px">Vào cấm & chọn sau khi chủ phòng bắt đầu.</div>`}
                </div>
            </div>
        </div>`;
    }

    function renderScreen4() {
        const d = state.draft;
        const fighters = getFighters();
        const assists = getAssists();
        const showAssist = hasAssist();
        const isFree = d.phase === 'free';
        const isAssistTab = showAssist && (d.tab === 'assist');
        const q = d.search.trim().toLowerCase();
        const bannedMainSet = new Set([...d.p1Bans, ...d.p2Bans]);
        const bannedAssistSet = new Set([...d.p1AssistBans, ...d.p2AssistBans]);
        const activeBanSet = isAssistTab ? bannedAssistSet : bannedMainSet;

        const isBlindMain = d.phase === 'pick' || d.phase === 'ban';
        const isBlindAssist = d.phase === 'assist_pick' || d.phase === 'assist_ban';
        const revealP2Main = isFree || d.phase === 'assist_ban' || d.phase === 'assist_pick' || d.phase === 'ready';
        const revealP2Assist = isFree || d.phase === 'ready';

        const list = (isAssistTab ? assists : fighters).filter(c => {
            if (d.universe !== 'all' && c.universe !== d.universe) return false;
            if (d.onlyAvailable && (activeBanSet.has(c.id) || d.p1Picks.includes(c.id) || (revealP2Main && d.p2Picks.includes(c.id)))) return false;
            if (!q) return true;
            return c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q);
        });

        const phaseText = isFree
            ? 'Chế độ Luyện tập / Chơi đơn — Chọn tướng tự do rồi bấm Xuất trận'
            : d.phase === 'ban'
                ? `Lần lượt cấm 3 tướng chính (${d.p1Bans.length}/3)`
                : d.phase === 'pick'
                    ? 'Chọn mù tướng chính (Đối thủ không thấy lựa chọn của bạn)'
                    : d.phase === 'assist_ban'
                        ? `Lần lượt cấm 2 nhân vật phụ (${d.p1AssistBans.length}/2)`
                        : d.phase === 'assist_pick'
                            ? 'Chọn mù 1 nhân vật phụ (Đối thủ không thấy lựa chọn)'
                            : 'Hai bên đã khóa xong — Sẵn sàng Xuất trận!';

        const confirmLabel = isFree
            ? 'XUẤT TRẬN →'
            : d.phase === 'ban'
                ? 'KHÓA CẤM TƯỚNG →'
                : d.phase === 'pick'
                    ? 'KHÓA CHỌN MÙ →'
                    : d.phase === 'assist_ban'
                        ? 'KHÓA CẤM HỖ TRỢ →'
                        : d.phase === 'assist_pick'
                            ? 'KHÓA HỖ TRỢ →'
                            : 'XUẤT TRẬN →';

        const isOnlineDraft = state.net.online && !isFree;
        const confirmDisabled = isOnlineDraft && (d.p1Locked || (d.phase === 'ready' && !state.net.isHost));
        const confirmWaitLabel = d.phase === 'ready' ? 'CHỜ CHỦ PHÒNG XUẤT TRẬN…' : 'ĐÃ KHÓA — CHỜ ĐỐI THỦ…';
        const p1Main = findChar(d.p1Picks[0]) || fighters[0];
        const p2Main = findChar(d.p2Picks[0]) || fighters[1];
        const p1A = d.p1Assist ? findChar(d.p1Assist) : null;
        const p2A = d.p2Assist ? findChar(d.p2Assist) : null;
        const selObj = findChar(d.selectedCandidate) || p1Main;

        const renderBans = (bans, count = 3) => Array.from({ length: count }, (_, i) => {
            const c = bans[i] ? findChar(bans[i]) : null;
            return `<div class="nvb-ban-slot">${c ? `<img src="${c.avatar}" alt="${c.name}"><div class="nvb-ban-tag">╱ CẤM</div>` : '+'}</div>`;
        }).join('');

        const stepsHtml = isFree ? '' : (showAssist ? `
        <div class="nvb-steps-bar" style="grid-template-columns:repeat(5,1fr)">
            <div class="nvb-step-pill ${d.phase === 'ban' ? 'active' : 'done'}">01 CẤM TƯỚNG (3) ${d.phase !== 'ban' ? '✓' : ''}</div>
            <div class="nvb-step-pill ${d.phase === 'pick' ? 'active' : (['assist_ban','assist_pick','ready'].includes(d.phase) ? 'done' : '')}">02 CHỌN MÙ TƯỚNG ${['assist_ban','assist_pick','ready'].includes(d.phase) ? '✓' : ''}</div>
            <div class="nvb-step-pill ${d.phase === 'assist_ban' ? 'active' : (['assist_pick','ready'].includes(d.phase) ? 'done' : '')}">03 CẤM HỖ TRỢ (2) ${['assist_pick','ready'].includes(d.phase) ? '✓' : ''}</div>
            <div class="nvb-step-pill ${d.phase === 'assist_pick' ? 'active' : (d.phase === 'ready' ? 'done' : '')}">04 CHỌN MÙ HỖ TRỢ ${d.phase === 'ready' ? '✓' : ''}</div>
            <div class="nvb-step-pill ${d.phase === 'ready' ? 'active' : ''}">05 VÀO TRẬN</div>
        </div>` : `
        <div class="nvb-steps-bar" style="grid-template-columns:repeat(3,1fr)">
            <div class="nvb-step-pill ${d.phase === 'ban' ? 'active' : 'done'}">01 CẤM TƯỚNG (3) ${d.phase !== 'ban' ? '✓' : ''}</div>
            <div class="nvb-step-pill ${d.phase === 'pick' ? 'active' : (d.phase === 'ready' ? 'done' : '')}">02 CHỌN MÙ TƯỚNG ${d.phase === 'ready' ? '✓' : ''}</div>
            <div class="nvb-step-pill ${d.phase === 'ready' ? 'active' : ''}">03 VÀO TRẬN</div>
        </div>`);

        return `
        <div class="nvb-match-bar">
            <div style="display:flex;gap:36px">
                <span>${isFree ? 'CHẾ ĐỘ LUYỆN TẬP / CHƠI ĐƠN' : 'PHÒNG ' + esc(state.roomCode)}</span>
                ${state.net.online && state.net.isHost && !isFree ? '<button class="nvb-back-link" id="nvbBackToRoom">← Về phòng chờ</button>' : ''}
                <span style="color:var(--nvb-muted)">${state.edition === '500' ? '500 TƯỚNG (KHÔNG HỖ TRỢ)' : 'BẢN 2.6'} &nbsp;/&nbsp; ${state.mode.toUpperCase()}</span>
            </div>
            <div style="display:flex;gap:48px">
                <span>${isFree ? 'KHÔNG CẤM CHỌN' : 'VÁN 01 / 03'}</span>
                <span style="color:var(--nvb-muted)">${esc(state.playerName.toUpperCase())} &nbsp; vs &nbsp; ${isFree ? 'CPU / FREE' : esc((state.opponentName || 'ĐỐI THỦ').toUpperCase())}</span>
            </div>
        </div>

        <div class="nvb-draft-head">
            <div>
                <h1>${isFree ? 'CHỌN TƯỚNG LUYỆN TẬP' : 'CẤM & CHỌN MÙ'}</h1>
                <div class="nvb-draft-sub">${phaseText}</div>
            </div>
            ${isFree ? '' : `
            <div class="nvb-timer-box">
                <small>LƯỢT CỦA BẠN</small>
                <strong id="nvbTimerValue">00:${String(Math.max(0, d.timer)).padStart(2, '0')}</strong>
            </div>`}
            <div style="text-align:right">
                <div style="font-size:12px;font-weight:600;color:var(--nvb-cyan)">${revealP2Main ? `Đối thủ: ${p2Main ? p2Main.name : 'Ichigo'}` : 'Đối thủ đang chọn mù (Ẩn)'}</div>
                <div style="font-size:11px;color:var(--nvb-muted);margin-top:4px">${isFree ? 'Chọn tướng rồi bấm Xuất trận' : 'Chọn mù sẽ chỉ hiện sau khi khóa'}</div>
            </div>
        </div>

        ${stepsHtml}

        <div class="nvb-draft-board">
            <div class="nvb-team-col">
                <div>
                    <div class="nvb-team-label">ĐỘI A / BẠN</div>
                    <h3 class="nvb-team-name">${esc(state.playerName.toUpperCase())}</h3>
                </div>
                ${isFree ? '' : `
                <div>
                    <div style="font-size:10px;font-weight:700;color:var(--nvb-muted);margin-bottom:8px">CẤM TƯỚNG &nbsp; ${d.p1Bans.length} / 3</div>
                    <div class="nvb-ban-row">${renderBans(d.p1Bans, 3)}</div>
                </div>`}
                <div>
                    <div style="font-size:10px;font-weight:700;color:var(--nvb-gold);margin-bottom:8px">TƯỚNG CHÍNH (${d.p1Picks.length})</div>
                    <div class="nvb-pick-card" id="nvbSlotP1Main" role="button" tabindex="0">
                        <img src="${p1Main?.avatar || 'assets/avatars/naruto.png'}" alt="">
                        <div class="nvb-pick-info">
                            <strong>${(p1Main?.name || 'NARUTO').toUpperCase()}</strong>
                            <span>${(d.phase === 'pick' && !d.p1Locked) || d.phase === 'ban' || isFree ? 'Đang chọn…' : '✓ Đã khóa'}</span>
                            <small style="font-size:10px;color:var(--nvb-muted)">${p1Main?.role || ''}</small>
                        </div>
                    </div>
                </div>
                ${showAssist ? `
                ${isFree ? '' : `
                <div>
                    <div style="font-size:10px;font-weight:700;color:var(--nvb-muted);margin-bottom:8px">CẤM HỖ TRỢ &nbsp; ${d.p1AssistBans.length} / 2</div>
                    <div class="nvb-ban-row" style="grid-template-columns:repeat(2,1fr)">${renderBans(d.p1AssistBans, 2)}</div>
                </div>`}
                <div>
                    <div style="font-size:10px;font-weight:700;color:var(--nvb-muted);margin-bottom:8px">TƯỚNG HỖ TRỢ</div>
                    <div class="nvb-assist-slot" id="nvbSlotP1Assist" role="button" tabindex="0">
                        ${p1A ? `<img src="${p1A.avatar}" alt=""><div><strong style="font-size:12px">${p1A.name}</strong><div style="font-size:10px;color:var(--nvb-mint)">✓ Đã chọn</div></div>`
                            : `<span style="font-size:26px;color:var(--nvb-muted)">+</span><div><div style="font-size:12px;font-weight:500;color:var(--nvb-muted)">Chưa lựa chọn</div><div style="font-size:9px;color:var(--nvb-muted)">Chọn nhân vật phụ</div></div>`}
                    </div>
                </div>` : ''}
            </div>

            <div class="nvb-roster-panel">
                <div class="nvb-roster-tabs">
                    <div class="nvb-tab-group">
                        <button class="nvb-tab-btn ${!isAssistTab ? 'active' : ''}" data-tab="fighter">TƯỚNG CHÍNH</button>
                        ${showAssist ? `<button class="nvb-tab-btn ${isAssistTab ? 'active' : ''}" data-tab="assist">TƯỚNG HỖ TRỢ</button>` : ''}
                    </div>
                    <span style="font-size:10px;color:var(--nvb-muted)">${list.length} nhân vật hiển thị</span>
                </div>

                <div class="nvb-roster-filters">
                    <input id="nvbDraftSearch" placeholder="Tìm tên tướng…" value="${d.search.replace(/"/g, '&quot;')}">
                    <select id="nvbDraftUniverse">
                        <option value="all" ${d.universe === 'all' ? 'selected' : ''}>Tất cả vũ trụ</option>
                        <option value="naruto" ${d.universe === 'naruto' ? 'selected' : ''}>Naruto</option>
                        <option value="bleach" ${d.universe === 'bleach' ? 'selected' : ''}>Bleach</option>
                        ${state.edition === '500' ? `<option value="dragon-ball" ${d.universe === 'dragon-ball' ? 'selected' : ''}>Dragon Ball</option><option value="one-piece" ${d.universe === 'one-piece' ? 'selected' : ''}>One Piece</option>` : ''}
                    </select>
                    <label class="nvb-avail-check">
                        <input type="checkbox" id="nvbOnlyAvail" ${d.onlyAvailable ? 'checked' : ''}>
                        <span>Có thể chọn</span>
                    </label>
                </div>

                <div class="nvb-roster-grid">
                    ${list.map(c => {
                        const isBanned = activeBanSet.has(c.id);
                        const isP1 = isAssistTab ? d.p1Assist === c.id : d.p1Picks.includes(c.id);
                        const isP2 = isAssistTab ? (revealP2Assist && d.p2Assist === c.id) : (revealP2Main && d.p2Picks.includes(c.id));
                        let badge = '';
                        let cls = '';
                        if (isBanned) { cls = 'banned'; badge = `<div class="nvb-tile-status ban">╱ ĐÃ CẤM</div>`; }
                        else if (isP1) { cls = 'picked-p1'; badge = `<div class="nvb-tile-status p1">ĐANG CHỌN</div>`; }
                        else if (isP2) { cls = 'picked-p2'; badge = `<div class="nvb-tile-status p2">ĐỐI THỦ</div>`; }
                        return `
                        <button class="nvb-char-tile ${cls}" data-id="${c.id}" ${isBanned ? 'disabled' : ''}>
                            <img loading="lazy" src="${c.avatar}" alt="${c.name}">
                            ${badge}
                            <div class="nvb-char-tile-name">${c.name}</div>
                        </button>`;
                    }).join('')}
                </div>

                <div style="font-size:10px;color:var(--nvb-muted)">${isFree ? 'Nhấn chọn tướng muốn tập và bấm Xuất trận.' : 'Cấm áp dụng cho cả hai đội. Chọn mù ẩn lựa chọn của đối thủ cho đến khi khóa.'}</div>
            </div>

            <div class="nvb-team-col p2">
                <div>
                    <div class="nvb-team-label">${isFree ? 'ĐỘI B / CPU' : 'ĐỘI B / ĐỐI THỦ'}</div>
                    <h3 class="nvb-team-name">${isFree ? 'BOT / CPU' : esc((state.opponentName || 'ĐỐI THỦ').toUpperCase())}</h3>
                </div>
                ${isFree ? '' : `
                <div>
                    <div style="font-size:10px;font-weight:700;color:var(--nvb-muted);margin-bottom:8px">CẤM TƯỚNG &nbsp; ${d.p2Bans.length} / 3</div>
                    <div class="nvb-ban-row">${renderBans(d.p2Bans, 3)}</div>
                </div>`}
                <div>
                    <div style="font-size:10px;font-weight:700;color:var(--nvb-cyan);margin-bottom:8px">TƯỚNG CHÍNH (${d.p2Picks.length})</div>
                    <div class="nvb-pick-card">
                        ${revealP2Main ? `
                        <img src="${p2Main?.avatar || 'assets/avatars/ichigo.png'}" alt="">
                        <div class="nvb-pick-info">
                            <strong>${(p2Main?.name || 'ICHIGO').toUpperCase()}</strong>
                            <span>✓ Đã khóa</span>
                            <small style="font-size:10px;color:var(--nvb-muted)">${p2Main?.role || ''}</small>
                        </div>` : `
                        <div style="width:96px;height:100%;background:#131A26;display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:900;color:var(--nvb-cyan)">?</div>
                        <div class="nvb-pick-info">
                            <strong>CHỌN MÙ (ẨN)</strong>
                            <span>${d.p2Locked ? '⏳ Đã khóa ẩn' : 'Đang chọn…'}</span>
                            <small style="font-size:10px;color:var(--nvb-muted)">Mở sau khi 2 bên khóa</small>
                        </div>`}
                    </div>
                </div>
                ${showAssist ? `
                ${isFree ? '' : `
                <div>
                    <div style="font-size:10px;font-weight:700;color:var(--nvb-muted);margin-bottom:8px">CẤM HỖ TRỢ &nbsp; ${d.p2AssistBans.length} / 2</div>
                    <div class="nvb-ban-row" style="grid-template-columns:repeat(2,1fr)">${renderBans(d.p2AssistBans, 2)}</div>
                </div>`}
                <div>
                    <div style="font-size:10px;font-weight:700;color:var(--nvb-muted);margin-bottom:8px">TƯỚNG HỖ TRỢ</div>
                    <div class="nvb-assist-slot">
                        ${revealP2Assist && p2A ? `<img src="${p2A.avatar}" alt=""><div><strong style="font-size:12px">${p2A.name}</strong><div style="font-size:10px;color:var(--nvb-cyan)">✓ Đã khóa</div></div>`
                            : `<span style="font-size:22px;color:var(--nvb-cyan);font-weight:900">?</span><div><div style="font-size:12px;font-weight:500;color:var(--nvb-muted)">${isBlindAssist ? 'Đang chọn mù (Ẩn)' : 'Chưa mở'}</div><div style="font-size:9px;color:var(--nvb-muted)">Mở sau khi khóa</div></div>`}
                    </div>
                </div>` : ''}
            </div>
        </div>

        <div class="nvb-confirm-bar">
            <div>
                <div style="font-size:13px;font-weight:700">ĐANG CHỌN: ${(selObj?.name || 'NARUTO UZUMAKI').toUpperCase()}</div>
                <div style="font-size:11px;color:var(--nvb-muted);margin-top:4px">${isFree ? 'Không cần cấm chọn trong chế độ Luyện tập.' : 'Hai bên chọn mù độc lập — danh tính chỉ lộ khi bước vào trận.'}</div>
            </div>
            <div style="display:flex;align-items:center;gap:24px">
                <span style="font-size:11px;font-weight:500;color:var(--nvb-cyan)">${d.phase === 'ready' || isFree ? 'Sẵn sàng vào đấu trường!' : 'Đang trong phiên Cấm & Chọn'}</span>
                <button class="nvb-btn-gold" id="nvbConfirmDraftBtn" style="min-width:244px;justify-content:center" ${confirmDisabled ? 'disabled' : ''}>${confirmDisabled ? confirmWaitLabel : confirmLabel}</button>
            </div>
        </div>`;
    }

    function renderGuideView() {
        return `
        <div class="nvb-page-title-row">
            <div>
                <h1>HƯỚNG DẪN & PHÍM ĐIỀU KHIỂN</h1>
                <p>Thiết lập phím mặc định, tay cầm Gamepad và quy trình Cấm & Chọn 4 bước.</p>
            </div>
            <button class="nvb-btn-gold" id="nvbOpenKeySettingsBtn" style="min-width:220px"><span>⚙️ Tùy chỉnh phím & Tay cầm</span><span>→</span></button>
        </div>

        <div class="nvb-info-grid">
            <div class="nvb-panel">
                <div class="nvb-panel-head"><span style="color:var(--nvb-gold)">🔴 NGƯỜI CHƠI 1 (P1 / HOST)</span><span>BÀN PHÍM MẶC ĐỊNH</span></div>
                <div class="nvb-keycap-row">
                    <div class="nvb-keycap"><strong>W A S D</strong><span>Di chuyển</span></div>
                    <div class="nvb-keycap"><strong>J</strong><span>Đánh thường</span></div>
                    <div class="nvb-keycap"><strong>K</strong><span>Nhảy</span></div>
                    <div class="nvb-keycap"><strong>L</strong><span>Lướt nhanh</span></div>
                    <div class="nvb-keycap"><strong>U</strong><span>Kỹ năng</span></div>
                    <div class="nvb-keycap"><strong>I</strong><span>Tuyệt chiêu</span></div>
                    <div class="nvb-keycap"><strong>O</strong><span>Gọi hỗ trợ</span></div>
                </div>
            </div>

            <div class="nvb-panel">
                <div class="nvb-panel-head"><span style="color:var(--nvb-cyan)">🔵 NGƯỜI CHƠI 2 (P2 / KHÁCH)</span><span>BÀN PHÍM MẶC ĐỊNH</span></div>
                <div class="nvb-keycap-row">
                    <div class="nvb-keycap p2"><strong>↑ ↓ ← →</strong><span>Di chuyển</span></div>
                    <div class="nvb-keycap p2"><strong>1 / J</strong><span>Đánh thường</span></div>
                    <div class="nvb-keycap p2"><strong>2 / K</strong><span>Nhảy</span></div>
                    <div class="nvb-keycap p2"><strong>3 / L</strong><span>Lướt nhanh</span></div>
                    <div class="nvb-keycap p2"><strong>4 / U</strong><span>Kỹ năng</span></div>
                    <div class="nvb-keycap p2"><strong>5 / I</strong><span>Tuyệt chiêu</span></div>
                    <div class="nvb-keycap p2"><strong>6 / O</strong><span>Gọi hỗ trợ</span></div>
                </div>
            </div>

            <div class="nvb-panel">
                <div class="nvb-panel-head"><span>QUY TRÌNH CẤM & CHỌN (BAN/PICK)</span><span>04 BƯỚC</span></div>
                <ul class="nvb-rule-list">
                    <li><strong>Bước 01 · Cấm tướng:</strong> Mỗi bên cấm tối đa 3 tướng mạnh; tướng bị cấm sẽ bị khóa cho cả 2 đội.</li>
                    <li><strong>Bước 02 · Tướng chính:</strong> Chọn 1 tướng (Đấu đơn 1v1) hoặc 3 tướng (Đấu đội 3v3).</li>
                    <li><strong>Bước 03 · Tướng hỗ trợ:</strong> Chọn 1 trợ thủ (Assist) đồng hành trong trận.</li>
                    <li><strong>Bước 04 · Vào trận:</strong> Bấm Xuất trận để nạp game và nhảy thẳng vào đấu trường.</li>
                </ul>
            </div>

            <div class="nvb-panel">
                <div class="nvb-panel-head"><span>CHƠI ONLINE P2P & TAY CẦM</span><span style="color:var(--nvb-mint)">WEBRTC DIRECT</span></div>
                <ul class="nvb-rule-list">
                    <li><strong>Kết nối trực tiếp P2P:</strong> Dùng WebRTC DataChannel truyền phím bấm độ trễ thấp, không vòng qua server Mỹ.</li>
                    <li><strong>Phiên bản 500 Tướng (TCEAM):</strong> Hỗ trợ chế độ Lockstep 0 MB Video siêu nét.</li>
                    <li><strong>Tay cầm (Gamepad):</strong> Cắm tay cầm USB/Bluetooth rồi bấm nút <em>Tùy chỉnh phím & Tay cầm</em> ở trên để gán nút.</li>
                </ul>
            </div>
        </div>`;
    }

    function renderCommunityView() {
        return `
        <div class="nvb-page-title-row">
            <div>
                <h1>CỘNG ĐỒNG & GHÉP TRẬN</h1>
                <p>Tìm đối thủ ngẫu nhiên, theo dõi độ trễ khu vực và ủng hộ duy trì máy chủ.</p>
            </div>
            <button class="nvb-btn-gold" id="nvbBackArenaFromComm" style="min-width:200px"><span>← Về Đấu Trường</span><span></span></button>
        </div>

        <div class="nvb-info-grid">
            <div class="nvb-panel">
                <div class="nvb-panel-head"><span>⚡ GHÉP TRẬN NGẪU NHIÊN (QUICK MATCH)</span><span style="color:var(--nvb-mint)">● SẴN SÀNG</span></div>
                <p style="font-size:13px;color:var(--nvb-muted);line-height:1.5;margin:0 0 18px">
                    Không cần tạo mã phòng thủ công — hệ thống tự động ghép bạn với một người chơi khác đang tìm trận và đưa cả hai vào cùng phòng đấu.
                </p>
                <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
                    <button class="nvb-btn-gold" id="nvbCommQuickMatch" style="min-width:220px"><span>Tìm đối thủ ngay</span><span>⚡</span></button>
                    <span id="nvbCommQmStatus" style="font-size:12px;color:var(--nvb-muted)">Trạng thái: Đang chờ</span>
                </div>
            </div>

            <div class="nvb-panel">
                <div class="nvb-panel-head"><span>☕ ỦNG HỘ DUY TRÌ MÁY CHỦ (DONATE)</span><span style="color:var(--nvb-gold)">CỘNG ĐỒNG</span></div>
                <p style="font-size:13px;color:var(--nvb-muted);line-height:1.5;margin:0 0 16px">
                    NVB Arena hoàn toàn miễn phí và không quảng cáo. Mọi đóng góp đều dùng để duy trì hạ tầng signaling & TURN Relay tốc độ cao tại Việt Nam / Singapore.
                </p>
                <div style="display:flex;align-items:center;justify-content:space-between;background:#0B1018;border:1px solid #273040;border-radius:6px;padding:12px 16px">
                    <div>
                        <small style="display:block;font-size:10px;color:var(--nvb-muted)">MB BANK / CHUYỂN KHOẢN</small>
                        <strong style="font-size:16px;letter-spacing:0.06em">1072917758</strong>
                    </div>
                    <button class="nvb-btn-dark" id="nvbCommCopyStk" style="min-width:120px;height:38px">Copy STK</button>
                </div>
            </div>
        </div>`;
    }

    function render() {
        const root = document.getElementById('nvbArenaApp');
        if (!root) return;
        let body = '';
        if (state.navTab === 'guide') body = renderGuideView();
        else if (state.navTab === 'community') body = renderCommunityView();
        else if (state.screen === 1) body = renderScreen1();
        else if (state.screen === 2) body = renderScreen2();
        else if (state.screen === 3) body = renderScreen3();
        else body = renderScreen4();

        root.innerHTML = `${renderNav()}<main class="nvb-main">${body}</main>${renderFooter()}`;
        bindEvents();
    }

    function bindEvents() {
        const goHome = document.getElementById('nvbBrandHome');
        if (goHome) goHome.onclick = () => {
            if (state.net.online && !confirm('Rời phòng đấu hiện tại?')) return;
            leaveOnlineRoom();
            state.screen = 1;
            render();
        };

        const playNow = document.getElementById('nvbNavPlayNow');
        if (playNow) playNow.onclick = () => { state.screen = 2; render(); };

        const pick26 = document.getElementById('nvbPick26');
        if (pick26) pick26.onclick = () => { state.edition = 'bvn26'; state.screen = 2; render(); };

        const pick500 = document.getElementById('nvbPick500');
        if (pick500) pick500.onclick = async () => {
            state.edition = '500';
            await ensureTceamCatalog();
            state.screen = 2;
            render();
        };

        const b1 = document.getElementById('nvbBackTo1');
        if (b1) b1.onclick = () => { state.screen = 1; render(); };

        const b2 = document.getElementById('nvbBackTo2');
        if (b2) b2.onclick = () => {
            if (state.net.online && state.opponentName && !confirm('Rời phòng đấu hiện tại?')) return;
            leaveOnlineRoom();
            state.screen = 2;
            render();
        };

        document.querySelectorAll('.nvb-mode-card').forEach(card => {
            card.onclick = () => { state.mode = card.dataset.mode; render(); };
            card.onkeydown = (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.click(); }
            };
        });

        const createBtn = document.getElementById('nvbCreateRoomBtn');
        const goNextFromMode = async () => {
            if (state.mode === 'training') {
                if (state.edition === '500') await ensureTceamCatalog();
                resetDraft();
                state.screen = 4;
                render();
            } else {
                await startHosting();
            }
        };
        if (createBtn) createBtn.onclick = goNextFromMode;
        const stickyBtn = document.getElementById('nvbStickyContinueBtn');
        if (stickyBtn) stickyBtn.onclick = goNextFromMode;

        const joinBtn = document.getElementById('nvbJoinRoomBtn');
        if (joinBtn) joinBtn.onclick = () => {
            const code = (document.getElementById('nvbJoinCodeInput')?.value || '').trim();
            startJoining(code);
        };

        const copyCode = document.getElementById('nvbCopyCodeBtn');
        if (copyCode) copyCode.onclick = () => {
            navigator.clipboard?.writeText(state.roomCode);
            copyCode.innerText = '✓ Đã sao chép';
        };

        const copyInv = document.getElementById('nvbCopyInviteBtn');
        if (copyInv) copyInv.onclick = () => {
            navigator.clipboard?.writeText(location.origin + location.pathname + '?room=' + encodeURIComponent(state.roomCode.toLowerCase()));
            copyInv.innerHTML = '<span>✓ Đã copy liên kết</span><span>↗</span>';
        };

        const chatSend = document.getElementById('nvbChatSendBtn');
        const chatInp = document.getElementById('nvbChatInput');
        const sendMsg = () => {
            const txt = (chatInp?.value || '').trim();
            if (!txt) return;
            addChat(state.playerName, '#FFB547', txt.slice(0, 300));
            if (state.net.online) netSend({ type: 'arena_chat', text: txt.slice(0, 300) });
            rerenderKeepInput();
            const inp = document.getElementById('nvbChatInput');
            if (inp) { inp.value = ''; inp.focus(); }
        };
        if (chatSend) chatSend.onclick = sendMsg;
        if (chatInp) chatInp.onkeydown = (e) => { if (e.key === 'Enter') sendMsg(); };

        const setFormat = document.getElementById('nvbSetFormat');
        const pushSettings = () => { if (state.net.online && state.net.isHost) netSend({ type: 'arena_settings', settings: state.settings }); };
        if (setFormat) setFormat.onchange = () => { state.settings.format = setFormat.value; pushSettings(); };
        const setBp = document.getElementById('nvbSetBanPick');
        if (setBp) setBp.onchange = () => { state.settings.banPick = setBp.value === 'on'; pushSettings(); rerenderKeepInput(); };
        const setTime = document.getElementById('nvbSetTime');
        if (setTime) setTime.onchange = () => { state.settings.turnTime = Number(setTime.value); pushSettings(); };
        const setMirror = document.getElementById('nvbSetMirror');
        if (setMirror) setMirror.onchange = () => { state.settings.allowMirror = setMirror.value === 'yes'; pushSettings(); };

        const startDraft = document.getElementById('nvbStartDraftBtn');
        if (startDraft) startDraft.onclick = async () => {
            if (state.net.online && (!state.net.isHost || !state.opponentName || !state.net.oppReady)) return;
            if (state.edition === '500') await ensureTceamCatalog();
            resetDraft();
            state.net.locks = { host: null, guest: null };
            if (state.net.online) {
                netSend({ type: 'arena_draft_start', settings: state.settings, edition: state.edition, mode: state.mode, draft: canonicalFromLocal() });
            }
            state.screen = 4;
            render();
        };

        const readyBtn = document.getElementById('nvbReadyBtn');
        if (readyBtn) readyBtn.onclick = () => {
            state.net.meReady = !state.net.meReady;
            netSend({ type: 'arena_ready', ready: state.net.meReady });
            rerenderKeepInput();
        };

        const backRoom = document.getElementById('nvbBackToRoom');
        if (backRoom) backRoom.onclick = () => {
            stopTimer();
            state.net.locks = { host: null, guest: null };
            state.net.oppReady = false;
            netSend({ type: 'arena_back_to_room' });
            state.screen = 3;
            render();
        };

        const navSettings = document.getElementById('nvbNavSettings');
        if (navSettings) navSettings.onclick = () => openSettings('controls');

        const userBtn = document.getElementById('nvbNavUser');
        if (userBtn) userBtn.onclick = () => {
            const n = prompt('Tên hiển thị của bạn:', state.playerName);
            if (!n || !n.trim()) return;
            state.playerName = n.trim().slice(0, 24);
            try { localStorage.setItem('nvb_player_name', state.playerName); } catch (_) {}
            if (state.net.online) sendHello();
            rerenderKeepInput();
        };

        // Screen 4 events
        document.querySelectorAll('.nvb-tab-btn').forEach(btn => {
            btn.onclick = () => { state.draft.tab = btn.dataset.tab; render(); };
        });

        const searchEl = document.getElementById('nvbDraftSearch');
        if (searchEl) searchEl.oninput = () => {
            state.draft.search = searchEl.value;
            render();
            const el = document.getElementById('nvbDraftSearch');
            if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        };

        const univEl = document.getElementById('nvbDraftUniverse');
        if (univEl) univEl.onchange = () => { state.draft.universe = univEl.value; render(); };

        const availEl = document.getElementById('nvbOnlyAvail');
        if (availEl) availEl.onchange = () => { state.draft.onlyAvailable = availEl.checked; render(); };

        document.querySelectorAll('.nvb-char-tile').forEach(tile => {
            tile.onclick = () => {
                const id = tile.dataset.id;
                const d = state.draft;
                if (d.p1Locked || d.phase === 'ready') return;
                d.selectedCandidate = id;
                if (d.phase === 'ban') {
                    const idx = d.p1Bans.indexOf(id);
                    if (idx !== -1) {
                        d.p1Bans.splice(idx, 1);
                    } else if (d.p1Bans.length < 3) {
                        d.p1Bans.push(id);
                        if (!state.net.online) autoOpponentStepBan(false);
                        if (!state.net.online && d.p1Bans.length === 3 && d.p2Bans.length === 3) {
                            handleConfirmAction();
                            return;
                        }
                    }
                } else if (d.phase === 'assist_ban') {
                    const idx = d.p1AssistBans.indexOf(id);
                    if (idx !== -1) {
                        d.p1AssistBans.splice(idx, 1);
                    } else if (d.p1AssistBans.length < 2) {
                        d.p1AssistBans.push(id);
                        if (!state.net.online) autoOpponentStepBan(true);
                        if (!state.net.online && d.p1AssistBans.length === 2 && d.p2AssistBans.length === 2) {
                            handleConfirmAction();
                            return;
                        }
                    }
                } else if (d.tab === 'assist' || d.phase === 'assist_pick') {
                    if (hasAssist()) d.p1Assist = id;
                } else {
                    const needed = state.mode === '3v3' ? 3 : 1;
                    if (needed === 1) {
                        d.p1Picks = [id];
                    } else {
                        const idx = d.p1Picks.indexOf(id);
                        if (idx !== -1 && d.p1Picks.length > 1) d.p1Picks.splice(idx, 1);
                        else if (d.p1Picks.length < 3) d.p1Picks.push(id);
                        else { d.p1Picks.shift(); d.p1Picks.push(id); }
                    }
                }
                render();
            };
        });

        const confirmBtn = document.getElementById('nvbConfirmDraftBtn');
        if (confirmBtn) confirmBtn.onclick = handleConfirmAction;

        const slotAssist = document.getElementById('nvbSlotP1Assist');
        if (slotAssist) slotAssist.onclick = () => { state.draft.tab = 'assist'; render(); };
        const slotMain = document.getElementById('nvbSlotP1Main');
        if (slotMain) slotMain.onclick = () => { state.draft.tab = 'fighter'; render(); };

        document.querySelectorAll('.nvb-link[data-nav]').forEach(btn => {
            btn.onclick = () => {
                state.navTab = btn.dataset.nav;
                render();
            };
        });

        const keyBtn = document.getElementById('nvbOpenKeySettingsBtn');
        if (keyBtn) {
            keyBtn.onclick = () => {
                const legacy = document.querySelector('.app-container');
                const modal = document.getElementById('keyModal');
                if (legacy) legacy.classList.remove('nvb-hidden');
                if (modal) modal.classList.remove('hidden');
            };
        }

        const backComm = document.getElementById('nvbBackArenaFromComm');
        if (backComm) backComm.onclick = () => { state.navTab = 'arena'; render(); };

        const copyStk = document.getElementById('nvbCommCopyStk');
        if (copyStk) copyStk.onclick = () => {
            navigator.clipboard?.writeText('1072917758');
            copyStk.innerText = '✓ Đã copy';
        };

        const qmBtn = document.getElementById('nvbCommQuickMatch');
        if (qmBtn) qmBtn.onclick = () => startQuickMatch();
    }

    window.NvbArena = {
        onRoomCreated(roomId) {
            if (!state.net.online || !state.net.isHost) return;
            state.roomCode = String(roomId).toUpperCase();
            state.net.busy = false;
            state.net.status = 'Đang chờ đối thủ vào phòng...';
            rerenderKeepInput();
        },
        onCreateFailed(msg) {
            state.net.busy = false;
            state.net.status = 'Không tạo được phòng: ' + msg;
            rerenderKeepInput();
        },
        onJoinFailed(msg) {
            alert(msg || 'Không vào được phòng.');
            state.net = freshNet();
            state.screen = 2;
            render();
        },
        onPeerConnected() {
            if (!state.net.online) return;
            state.net.status = state.net.isHost ? 'Đối thủ đang vào phòng...' : 'Đã kết nối, đang vào phòng...';
            sendHello();
            rerenderKeepInput();
        },
        onPeerLost() {
            onOpponentGone('Mất kết nối với đối thủ.');
        },
        onNetMessage(m) {
            handleNetMessage(m);
        },
        joinFromInvite(code) {
            const app = document.getElementById('nvbArenaApp');
            const legacy = document.querySelector('.app-container');
            if (legacy) legacy.classList.add('nvb-hidden');
            if (app) app.classList.remove('nvb-hidden');
            startJoining(code);
        },
        show(screenNum) {
            exitMatchView();
            const app = document.getElementById('nvbArenaApp');
            const legacy = document.querySelector('.app-container');
            if (legacy) legacy.classList.add('nvb-hidden');
            if (app) app.classList.remove('nvb-hidden');
            state.navTab = 'arena';
            if (screenNum) state.screen = screenNum;
            render();
        }
    };

    window.addEventListener('DOMContentLoaded', () => {
        const backBtn = document.getElementById('btnBackToNvbArena');
        if (backBtn) {
            backBtn.addEventListener('click', () => {
                if (typeof stopTceamNetplay === 'function') stopTceamNetplay();
                window.NvbArena.show(4);
            });
        }
        window.NvbArena.show(1);
        bindSettingsDrawer();
        bindMatchResult();
        refreshLiveOnline();
        setInterval(refreshLiveOnline, 20000);
    });
})();
