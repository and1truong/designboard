# Ma trận chức năng thiết kế

Bản khởi đầu từ [nhật ký](PROGRESS.md), chưa audit mã. G = đã ghi nhận trong nhật ký, ? = chưa xác minh, V = đã chạy test có bằng chứng, X = đã xác nhận thiếu. Ghi N/A kèm lý do cho thao tác riêng của giao diện. Dấu ? không có nghĩa là thiếu tính năng.

| Thao tác | GUI | SDK | CLI | MCP | Nguồn / test cần chạy |
|---|---|---|---|---|---|
| Tạo tài liệu | G | ? | G | G | v0.1, kiểm kích thước |
| Sửa chữ tiếng Việt | G | ? | ? | ? | v0.1, dấu và xuống dòng |
| Thêm ảnh và hình | G | ? | ? | ? | v0.1, giữ asset sau lưu |
| Di chuyển, xoay, resize | G | ? | ? | ? | v0.1, so bounds |
| Xếp lớp và nhân bản | G | ? | ? | ? | v0.1, thứ tự và ID |
| Undo/redo | G | ? | ? | G | v0.1, một batch một bước |
| Xuất PNG | G | ? | G | G | v0.1, kiểm kích thước và pixel |
| Group/ungroup | G | ? | ? | ? | v0.2, giữ quan hệ nhóm |
| Crop ảnh | G | ? | ? | ? | v0.2, so vùng nguồn |
| Shadow | G | ? | ? | ? | v0.2, so preview |
| Trang và biến mẫu | G | ? | ? | ? | v0.3, đúng trang |
| Tạo thiết kế offline | G | ? | G | G | v0.5, sửa lại từng layer |
| Tạo hàng loạt | ? | ? | ? | ? | v0.6, đúng số trang |
| Animation | ? | ? | ? | ? | v0.8, giữ preset khi mở lại |

## Cách nghiệm thu

Tách từng thao tác thành một dòng khi audit. Liệt kê cả thao tác chưa có trong bảng. Ghi command, fixture, đường dẫn test, SHA và kết quả cho từng V. Lệnh chung apply được tính nếu kiểm thử chứng minh cùng kết quả. Báo cáo riêng từng kênh.

Đo độ phủ bằng số thao tác GUI đã kiểm chứng qua API chia cho tổng thao tác thiết kế GUI. Mục tiêu 100%. Kiểm tra chiều ngược bằng cách mở sản phẩm của agent trong GUI, sửa từng loại layer, lưu và mở lại. CI cần báo lỗi khi thêm thao tác thiếu mapping hoặc mất test.
