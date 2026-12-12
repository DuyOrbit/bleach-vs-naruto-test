// ===================== NVB LOCKSTEP RUNTIME (chèn vào game.swf) =====================
// Mục tiêu: làm cho trận đấu TẤT ĐỊNH để 2 máy cùng chạy game, chỉ trao đổi phím.
//  - Math.random  -> PRNG có seed chung (Park-Miller, chạy bằng số thực => giống hệt mọi máy)
//  - setInterval / setTimeout / clearInterval / clearTimeout -> đếm theo KHUNG HÌNH
//  - Key.isDown   -> đọc phím từ bộ đệm lockstep (mask 10 bit cho P1 và P2 ở khung hiện tại)
//  - Mỗi khung chỉ chạy khi đã có phím của khung kế tiếp; nếu chưa có thì báo JS tạm dừng Ruffle.
// Bit phím: 0 lên, 1 xuống, 2 trái, 3 phải, 4 đánh(J), 5 nhảy(K), 6 lướt(L), 7 chiêu(U), 8 đặc biệt(I), 9 trợ thủ(O)
if(_global.LS == undefined)
{
_global.LS = new Object();
_global.LS.session = false;   // JS bật khi trận sắp tới là trận lockstep
_global.LS.on = false;        // đang trong trận lockstep
_global.LS.frame = 0;         // khung logic hiện tại
_global.LS.seed = 1;
_global.LS.q = new Object();  // q[frame] = [maskP1, maskP2]
_global.LS.p1 = 0;
_global.LS.p2 = 0;
_global.LS.k1 = new Object();
_global.LS.k2 = new Object();
_global.LS.timers = new Array();
_global.LS.timerSeq = 0;
_global.LS.stalls = 0;
_global.LS.hashes = new Array();  // [[frame, hash], ...] chờ JS lấy
_global.LS.hashEvery = 30;
_global.LS.FRAME_MS = 1000 / 30;
_global.LS.lookahead = 3;     // phải có sẵn phím cho N khung tới mới chạy (Ruffle có thể chạy bù vài khung/lượt)
_global.LS.overruns = 0;      // số lần thiếu phím ngay tại khung đang chạy (lẽ ra = 0)
_global.LS.waiting = false;

// ---------- Ngẫu nhiên có seed ----------
_global.LS.nativeRandom = Math.random;
_global.LS.ourRandom = function()
{
   var L = _global.LS;
   if(!L.on)
   {
      return L.nativeRandom.call(Math);
   }
   L.seed = (L.seed * 16807) % 2147483647;
   return (L.seed - 1) / 2147483646;
};
Math.random = _global.LS.ourRandom;

// ---------- Hẹn giờ theo khung hình ----------
_global.LS.nSetInterval = _global.setInterval;
_global.LS.nClearInterval = _global.clearInterval;
_global.LS.nSetTimeout = _global.setTimeout;
_global.LS.nClearTimeout = _global.clearTimeout;

_global.LS.addTimer = function(args, repeat)
{
   // Dạng 1: (func, ms, ...)  Dạng 2: (obj, "tenHam", ms, ...)
   var t = new Object();
   var i;
   if(typeof args[0] == "function")
   {
      t.fn = args[0];
      t.obj = null;
      t.ms = Number(args[1]);
      t.args = new Array();
      for(i = 2; i < args.length; i++) t.args.push(args[i]);
   }
   else
   {
      t.obj = args[0];
      t.name = String(args[1]);
      t.fn = null;
      t.ms = Number(args[2]);
      t.args = new Array();
      for(i = 3; i < args.length; i++) t.args.push(args[i]);
   }
   if(isNaN(t.ms) || t.ms < 1) t.ms = 1;
   t.period = Math.max(1, Math.round(t.ms / this.FRAME_MS));
   t.left = t.period;
   t.repeat = repeat;
   t.dead = false;
   this.timerSeq++;
   t.id = 900000 + this.timerSeq;  // id riêng, không đụng id gốc của Flash
   this.timers.push(t);
   return t.id;
};

_global.LS.killTimer = function(id)
{
   var i;
   for(i = 0; i < this.timers.length; i++)
   {
      if(this.timers[i].id == id) this.timers[i].dead = true;
   }
};

_global.LS.ourSetInterval = function()
{
   var L = _global.LS;
   if(L.session) return L.addTimer(arguments, true);
   if(typeof arguments[0] == "function") return L.nSetInterval(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4]);
   return L.nSetInterval(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4], arguments[5]);
};
_global.setInterval = _global.LS.ourSetInterval;
_global.setTimeout = function()
{
   var L = _global.LS;
   if(L.session) return L.addTimer(arguments, false);
   if(typeof arguments[0] == "function") return L.nSetTimeout(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4]);
   return L.nSetTimeout(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4], arguments[5]);
};
_global.clearInterval = function(id)
{
   var L = _global.LS;
   if(id >= 900000) { L.killTimer(id); return; }
   L.nClearInterval(id);
};
_global.clearTimeout = function(id)
{
   var L = _global.LS;
   if(id >= 900000) { L.killTimer(id); return; }
   L.nClearTimeout(id);
};

_global.LS.runTimers = function()
{
   var list = this.timers;
   var n = list.length;   // timer tạo ra trong lúc chạy sẽ đợi tới khung sau
   var i;
   for(i = 0; i < n; i++)
   {
      var t = list[i];
      if(t.dead) continue;
      t.left--;
      if(t.left > 0) continue;
      if(t.repeat) t.left = t.period; else t.dead = true;
      if(t.fn != null) t.fn.apply(null, t.args);
      else if(t.obj != null && typeof t.obj[t.name] == "function") t.obj[t.name].apply(t.obj, t.args);
   }
   // dọn timer đã chết
   var keep = new Array();
   for(i = 0; i < list.length; i++) if(!list[i].dead) keep.push(list[i]);
   this.timers = keep;
};

// ---------- Phím ----------
_global.LS.nKeyIsDown = Key.isDown;
_global.LS.ourKeyIsDown = function(code)
{
   var L = _global.LS;
   if(!L.on) return L.nKeyIsDown.call(Key, code);
   var b = L.k1[code];
   if(b != undefined) return ((L.p1 >> b) & 1) == 1;
   b = L.k2[code];
   if(b != undefined) return ((L.p2 >> b) & 1) == 1;
   return false;
};
Key.isDown = _global.LS.ourKeyIsDown;

_global.LS.buildKeyMaps = function()
{
   var r = _root;
   var c1 = [r.w, r.s, r.a, r.d, r.j, r.k, r.l, r.u, r.i, r.o];
   var c2 = [r["上箭"], r["下箭"], r["左箭"], r["右箭"], r.N1, r.N2, r.N3, r.N4, r.N5, r.N6];
   var i;
   this.k1 = new Object();
   this.k2 = new Object();
   for(i = 0; i < 10; i++)
   {
      if(c1[i] != undefined) this.k1[c1[i]] = i;
      if(c2[i] != undefined && this.k1[c2[i]] == undefined) this.k2[c2[i]] = i;
   }
};

// Ruffle khoá Key.isDown (gán đè không có tác dụng), nhưng tướng đọc phím qua biến "kis"
// lưu trên chính clip nhân vật => trỏ biến đó sang hàm đọc phím lockstep (mỗi khung, vì
// khi biến hình (vd. Bankai) tướng tạo clip mới với kis gốc).
_global.LS.hookFighters = function()
{
   var who = ["p1", "p2"];
   var i;
   for(i = 0; i < who.length; i++)
   {
      var m = _root.game[who[i]].mc;
      if(m != undefined && m.kis != this.ourKeyIsDown) m.kis = this.ourKeyIsDown;
   }
};

// ---------- Băm trạng thái (phát hiện lệch) ----------
_global.LS.hashState = function()
{
   var g = _root.game;
   var parts = new Array();
   var who = ["p1", "p2", "p1fz", "p2fz"];
   var i;
   for(i = 0; i < who.length; i++)
   {
      var o = g[who[i]];
      if(o == undefined) { parts.push("x"); continue; }
      parts.push(Math.round(o._x * 10), Math.round(o._y * 10), o._xscale);
      var m = o.mc;
      if(m != undefined) parts.push(Math.round(m._x * 10), Math.round(m._y * 10), m._currentframe, m.hp, m.ql);
   }
   parts.push(_root.gametime, _root.p1ws, _root.p2ws, this.seed, this.timers.length);
   var s = parts.join(",");
   this.lastDump = s;
   var h = 5381;
   for(i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) & 0x7fffffff;
   return h;
};

// ---------- Vòng lặp mỗi khung ----------
_global.LS.tick = function()
{
   var L = _global.LS;
   if(!L.session) return;
   if(!L.on)
   {
      // Vạch xuất phát: màn VS đã xong VÀ đã nạp đủ file (startGame -> p2loaded = true)
      if(_root.p2loaded == true && _root.kcint != undefined && _root.kcint >= 900000 && _root.game.p1.mc != undefined && _root.game.p2.mc != undefined)
      {
         L.begin();
         return;
      }
      L.runTimers();
      return;
   }
   // Hết trận (game gỡ nhân vật / rời cảnh đánh) => tắt lockstep ở cả 2 máy cùng lúc
   if(_root.game.p1.mc == undefined || _root.game.p2.mc == undefined)
   {
      L.end();
      return;
   }
   var inp = L.q[L.frame];
   if(inp == undefined)
   {
      // Ruffle chạy bù nhiều khung hơn phần đã kiểm tra trước => đếm để phát hiện
      L.overruns++;
      if(!L.waiting) { L.waiting = true; L.stalls++; flash.external.ExternalInterface.call("bvnLsStall", L.frame); }
      return;
   }
   L.p1 = inp[0];
   L.p2 = inp[1];
   delete L.q[L.frame];
   L.hookFighters();
   L.runTimers();
   if(L.frame % L.hashEvery == 0) { var hv = L.hashState(); L.hashes.push(L.frame + ":" + hv + (L.debug ? ":" + L.lastDump : "")); }
   L.frame++;
   // Chưa đủ phím cho các khung sắp tới => xin JS tạm dừng Ruffle (JS dừng ngay sau khung này)
   var k;
   var need = false;
   for(k = 0; k < L.lookahead; k++) if(L.q[L.frame + k] == undefined) need = true;
   if(need && !L.waiting)
   {
      L.waiting = true;
      L.stalls++;
      flash.external.ExternalInterface.call("bvnLsStall", L.frame);
   }
};

// Vạch xuất phát: gọi ở khung đầu tiên của cảnh đánh (cả 2 máy cùng điểm logic)
_global.LS.begin = function()
{
   var L = _global.LS;
   if(!L.session || L.on) return;
   L.buildKeyMaps();
   L.frame = 0;
   L.hashes = new Array();   // giữ nguyên L.q: JS đã nạp sẵn phím cho các khung đầu
   // Đồng bộ nhịp các đồng hồ ảo (số khung trước vạch xuất phát khác nhau giữa 2 máy)
   var ti;
   for(ti = 0; ti < L.timers.length; ti++) L.timers[ti].left = L.timers[ti].period;
   // Đồng bộ pha hoạt ảnh đứng (P1 được nạp trước P2 nên đã chạy nhiều khung hơn)
   var who = ["p1", "p2"];
   var wi;
   for(wi = 0; wi < who.length; wi++)
   {
      var fm = _root.game[who[wi]].mc;
      if(fm != undefined && fm._currentframe != 1) fm.gotoAndPlay(1);
   }
   L.stalls = 0;
   L.overruns = 0;
   L.waiting = false;
   L.p1 = L.p2 = 0;
   L.on = true;
   L.hookFighters();
   L.hashState();
   L.dump0 = L.lastDump;
   flash.external.ExternalInterface.call("bvnLsBegin", L.seed);
   var k;
   var need = false;
   for(k = 0; k < L.lookahead; k++) if(L.q[k] == undefined) need = true;
   if(need)
   {
      L.waiting = true;
      L.stalls++;
      flash.external.ExternalInterface.call("bvnLsStall", 0);
   }
};

_global.LS.end = function()
{
   var L = _global.LS;
   L.on = false;
   L.session = false;
   L.q = new Object();
};

// Bộ đếm khung: clip rỗng ở độ sâu cao, onEnterFrame gọi tick
_global.LS.installTicker = function()
{
   var c = _root.createEmptyMovieClip("__nvbLsTicker", 1048570);
   c.onEnterFrame = function()
   {
      _global.LS.tick();
   };
};
_global.LS.installTicker();

// ---------- Cầu nối JS ----------
// JS bật phiên lockstep TRƯỚC khi gọi startCustomMatch
_root.lsSession = function(seed, lookahead, hashEvery, debug)
{
   var L = _global.LS;
   L.hashEvery = Number(hashEvery) > 0 ? Number(hashEvery) : 30;
   L.debug = debug == 1;
   L.lookahead = Number(lookahead) > 0 ? Number(lookahead) : 3;
   L.session = true;
   L.on = false;
   L.seed = Number(seed);
   if(isNaN(L.seed) || L.seed < 1 || L.seed >= 2147483647) L.seed = 12345;
   L.timers = new Array();
   L.q = new Object();
   L.frame = 0;
   _root.kcint = undefined;
   _root.p2loaded = false;
   return "ok";
};
// Nạp phím: "frame,maskP1,maskP2;frame,maskP1,maskP2;..."
_root.lsPush = function(data)
{
   var L = _global.LS;
   var rows = String(data).split(";");
   var i;
   for(i = 0; i < rows.length; i++)
   {
      if(rows[i] == "") continue;
      var c = rows[i].split(",");
      var f = Number(c[0]);
      if(f >= L.frame) L.q[f] = [Number(c[1]) & 1023, Number(c[2]) & 1023];
   }
   L.waiting = false;   // JS sẽ cho chạy tiếp; nếu vẫn thiếu, khung sau sẽ xin dừng lại
   return L.frame;
};
// Trạng thái: "frame|stalls|on|hash1;hash2..."  (hash dạng frame:value, lấy xong thì xoá)
_root.lsStatus = function()
{
   var L = _global.LS;
   var h = L.hashes.join(";");
   L.hashes = new Array();
   return L.frame + "|" + L.stalls + "|" + (L.on ? 1 : 0) + "|" + h + "|" + L.overruns;
};
_root.lsDump = function(which)
{
   return which == 0 ? _global.LS.dump0 : _global.LS.lastDump;
};
flash.external.ExternalInterface.addCallback("lsDump", _root, _root.lsDump);
_root.lsKeys = function()
{
   var L = _global.LS;
   var r = _root;
   var out = "w=" + r.w + ",a=" + r.a + ",j=" + r.j + ",N1=" + r.N1 + ",up2=" + r["上箭"] + " | k1:";
   var k;
   for(k in L.k1) out += k + ">" + L.k1[k] + " ";
   out += "| k2:";
   for(k in L.k2) out += k + ">" + L.k2[k] + " ";
   var m = _root.game.p1.mc;
   out += "| p1mc keys: " + m["左"] + "," + m["斩"] + " kisIsOurs=" + (m.kis == L.ourKeyIsDown) + " KeyIsDownIsOurs=" + (Key.isDown == L.ourKeyIsDown) + " KeyIsDownIsNative=" + (Key.isDown == L.nKeyIsDown) + " mathOurs=" + (Math.random == L.ourRandom) + " setIntOurs=" + (_global.setInterval == L.ourSetInterval);
   return out;
};
flash.external.ExternalInterface.addCallback("lsKeys", _root, _root.lsKeys);
_root.lsEnd = function()
{
   _global.LS.end();
   return "ok";
};
flash.external.ExternalInterface.addCallback("lsSession", _root, _root.lsSession);
flash.external.ExternalInterface.addCallback("lsPush", _root, _root.lsPush);
flash.external.ExternalInterface.addCallback("lsStatus", _root, _root.lsStatus);
flash.external.ExternalInterface.addCallback("lsEnd", _root, _root.lsEnd);
}
// ===================== HẾT NVB LOCKSTEP RUNTIME =====================
