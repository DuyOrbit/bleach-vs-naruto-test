# Ghi chú Lockstep cho BVN 2.6 (khảo sát 11/12/2026)

## Mục tiêu
Thêm chế độ "Lockstep (thử nghiệm)" giống Animugen: cả 2 máy cùng chạy game, chỉ gửi phím
=> hình nét 100%, độ trễ thấp và đối xứng. Chế độ Remote Play (stream) giữ làm mặc định.

## Kết quả giải mã game.swf (FFDec: tools/ffdec)
- ActionScript 2, 411 script. Lệnh giải mã:
  `java -jar tools/ffdec/ffdec.jar -export script <thư_mục_ra> game.swf`
- Cầu nối JS <-> Flash đã có trong `scripts/frame_8/DoAction.as` (dòng ~742-774):
  startMatch, startCustomMatch, getBattleState, endMatchToMenu, pauseBattle, resumeBattle, setFighterHp.
  pauseBattle/resumeBattle gọi `_root.pauseGame2` / `_root.resumeGame2`.

## Nguồn gây lệch trận
1. Math.random / random(): 12 chỗ trong game.swf, phần lớn là hiệu ứng hình
   (DefineSprite_*_XG_*: xoay/rung), chữ khi thắng (DefineSprite_2019).
   Cần xem thêm: DefineSprite_1900 (random < 0.8 / < 0.5), frame_8 dòng 79.
2. Đồng hồ thời gian thực (QUAN TRỌNG NHẤT):
   - Đếm giờ hiệp: DefineSprite_1813 `setInterval(time,1000)`
   - Đếm ngược mở màn: DefineSprite_1991 `setInterval(kaichang,500)`, `setInterval(zdbx,1000)`
   - Sang trận sau: DefineSprite_1848/1858 `setInterval(nextfight,1000)`
3. File tướng (fighter/*.swf) dùng CHUNG một bộ code khung (Ichigo = Itachi từng dòng):
   - `setTimeout(...,800)` thế thân, `setTimeout(...,600)` bùng khí (dòng ~368-377)
   - `setInterval(feixue,1000)`: Bankai trừ máu mỗi giây (dòng ~826, ~932)
   - `getTimer()` + random: chỉ dùng cho tiếng hô (vô hại)
   - random cho AI (randAI, attran/defran...): chỉ chạy khi đánh máy
4. Phím: đọc bằng `Key.isDown` (45 chỗ trong game.swf, vài chỗ trong mỗi tướng).

## Cách sửa dự kiến (chỉ sửa game.swf, không sửa từng tướng)
Chèn vào frame đầu của game.swf, ghi đè hàm toàn cục AS2 (tướng nạp sau tự dùng bản mới):
- `Math.random` và `random()` -> PRNG có seed chung (seed gửi từ Host khi vào trận)
- `setTimeout` / `setInterval` / `clearInterval` / `getTimer` -> đếm theo khung hình (30 FPS = 33.33ms/khung)
- `Key.isDown` -> đọc từ bộ đệm phím lockstep (mask P1/P2 của khung N), nạp từ JS qua ExternalInterface
- Thêm callback: lsSetSeed, lsPushInput(frame, p1mask, p2mask), lsGetHash (băm trạng thái để phát hiện lệch)

## Phần khó: dừng chờ khi phím đối thủ đến chậm
Ruffle thường không có lệnh "chạy 1 khung". Animugen có vẻ dùng Ruffle tự build
(animugen-staging.../runtime/ruffle.js, ghi chú "Ruffle tương thích TCEAM").
- Cách A (thử trước): dùng pauseGame2/resumeGame2, chỉ đếm khung "không tạm dừng".
- Cách B: tự build Ruffle có lệnh step từng khung (Rust, nặng).

## Lộ trình
1. Kiểm chứng: cài hàm thay thế vào game.swf, chạy 2 bản cùng 1 đoạn phím ghi sẵn,
   so getBattleState/hash. Khớp => khả thi.
2. Thử cơ chế dừng chờ (Cách A).
3. Nối với class TceamLockstep trong tceam-hub.js, thêm chế độ "Lockstep (thử nghiệm)" vào giao diện.
4. Song song: cân bằng độ trễ cho chế độ stream (Host trễ phím bằng Khách).

LUÔN giữ bản game.swf gốc (backup) trước khi sửa.
