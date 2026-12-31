# Hiệu năng và độ chính xác

| Phép đo | Mục tiêu gốc | Tham khảo v0.1 |
|---|---|---|
| Mở editor | < 2 giây | ~327 ms |
| Tạo và render | 200 object | 204 object trong ~417 ms |
| Kéo, zoom, pan | gần 60 FPS | kéo 200 object ~37 FPS, Chromium headless software |
| Độ trễ tương tác | < 50 ms | chưa xác minh |
| Undo | 50 bước | chưa xác minh |
| Artboard | 4096 × 4096 px | chưa xác minh |
| Xuất PNG 1080 × 1080 | < 2 giây | chưa xác minh |
| Autosave | sau 1 giây kể từ thao tác cuối | chưa xác minh |
| Bộ nhớ tài liệu mẫu | < 300 MB | chưa xác minh |

Nguồn [log v0.1](PROGRESS.md). Preview ~76 ms là phép đo riêng. Chưa có kết luận về FPS trên GPU.

## Quy trình đề xuất cho A3

1. Cố định fixture 1080 × 1080 gồm 100 hình, 80 đoạn chữ tiếng Việt và 20 ảnh. Lưu kèm font, asset, phiên bản browser, CPU/GPU, RAM, DPR, SHA và lệnh chạy.
2. Tách kết quả desktop GPU và headless software. Đo 5 lượt mỗi môi trường, ghi trung vị, khoảng dao động và p95 độ trễ input tới frame. Đo kéo, zoom và pan riêng trong 10 giây. Ghi bộ nhớ tăng thêm so với tab trống.
3. Thử undo 50 lần, tải lại sau autosave và xuất ở hai kích thước. So PNG sau khi font và ảnh tải xong ở cùng độ phân giải, bỏ selection và guides. Lưu ảnh gốc, ảnh mới, diff, tỷ lệ pixel khác và sai lệch bounds. Đề xuất ngưỡng từ baseline trước khi bật CI.
4. Ghi kết quả vào PROGRESS, liên kết lỗi với BACKLOG. Giữ nguyên mục tiêu khi môi trường đo chưa tương đương.
