# Lockstep BVN 2.6 — cách build & cách hoạt động

## Build game-lockstep.swf
Chèn bộ lockstep vào script NHỎ ở khung 10. KHÔNG biên dịch lại script lớn (khung 8, sprite 1991):
FFDec dịch ngược rồi biên dịch lại script lớn làm hỏng logic game.

1. java -jar tools/ffdec/ffdec.jar -export script out game.swf
2. Ghép: out/scripts/frame_10/DoAction.as + lockstep/lockstep_runtime.as -> frame10.as
3. java -jar tools/ffdec/ffdec.jar -replace game.swf game-lockstep.swf "/frame_10/DoAction" frame10.as
   (tên script phải đúng dạng "/frame_10/DoAction")
game.swf gốc giữ nguyên, dùng cho chế độ Stream.

## Những điều quan trọng đã phát hiện
- Ruffle KHOÁ Key.isDown và Math.random (gán đè bị bỏ qua). setInterval/setTimeout thì ghi đè được.
- Tướng đọc phím qua biến `kis` trên clip nhân vật => mỗi khung trỏ p1.mc.kis / p2.mc.kis sang hàm lockstep.
- Math.random không seed được: trong PvP chỉ dùng cho hiệu ứng/tiếng hô/thời tiết (AI không chạy) => không ảnh hưởng lối chơi.
- Vạch xuất phát phải là lúc startGame() chạy (p2loaded = true), KHÔNG phải lúc cảnh đánh được tạo
  (cảnh đánh tạo từ màn VS, thời gian nạp file khác nhau giữa 2 máy).
- Tại vạch xuất phát: đặt lại nhịp các timer ảo và đưa hoạt ảnh đứng của 2 tướng về khung 1
  (P1 được nạp trước P2 nên đã chạy nhiều khung hơn).
- Dừng chờ: KHÔNG dùng player.pause() / suspend() (không ăn khi gọi từ trong game, và khi chạy tiếp Ruffle chạy bù).
  Thay bằng ĐỒNG HỒ ẢO (main.js: lsClock): ghi đè performance.now + requestAnimationFrame;
  lockstep => mỗi lượt vẽ tiến tối đa 30ms (tối đa 1 khung/lượt), đóng băng khi thiếu phím.
- 30 khung đầu (đếm ngược) nạp sẵn phím rỗng ở cả 2 máy => không dừng ngay tại vạch xuất phát.
- Hết trận (game gỡ clip nhân vật) => runtime tự tắt lockstep ở cả 2 máy.

## Giao kèo JS <-> Flash
- lsSession(seed, lookahead) trước startCustomMatch; lsPush("f,p1,p2;...") nạp phím; lsStatus() -> "frame|stalls|on|f:hash;...|overruns"
- Flash gọi window.bvnLsBegin() tại vạch xuất phát, window.bvnLsStall(frame) khi thiếu phím cho `lookahead` khung tới.
- Bit phím: 0 lên 1 xuống 2 trái 3 phải 4 J 5 K 6 L 7 U 8 I 9 O.

## Kết quả kiểm chứng (12/12/2026, 2 bản Ruffle headless)
- Trận đánh thật (mất máu 930/810) + mạng lag nặng (181 lần dừng chờ): 25/25 điểm kiểm tra khớp, 0 lần chạy lố.
- Toàn bộ luồng qua web (tạo phòng -> Cấm & Chọn -> Xuất trận): 2 máy cùng chạy game, hash khớp, không lệch.

## Giới hạn / việc tiếp theo
- Mới kiểm chứng kỹ với cặp Ichigo / Naruto. Tướng có code riêng (dùng getTimer/random cho lối chơi) có thể lệch:
  khi lệch, web báo "Hai máy bị lệch trận" để biết tướng nào cần xử lý.
- Máy quá yếu (< 30 FPS) thì game chậm lại (không lệch).
- Tay cầm: đã nối qua dispatchActionFromGamepad; nên test thêm trên máy thật.
