# Wriven Studio goal

## North star

Xây **Wriven Studio** thành một nền tảng thiết kế đồ họa 2D chạy hoàn toàn trên browser, có thể phát triển thành commercial SaaS tương tự Canva nhưng **agent-first** từ nền tảng.

Outcome người dùng cốt lõi: mở browser, tạo thiết kế từ trang trắng, thêm/chỉnh sửa image/text/shape bằng chuột, lưu lại, cộng tác/chia sẻ và export sản phẩm đồ họa.

## Nguyên tắc bất biến

1. **Agent-first parity:** mọi thứ con người tạo được qua GUI phải tạo/chỉnh được qua Agent API; mọi thứ agent tạo ra phải vẫn editable đầy đủ bằng GUI.
2. **Một document format thống nhất:** semantic JSON document schema thuộc sở hữu Wriven, không phụ thuộc serialization riêng của Fabric.
3. **Editor Core độc lập:** core TypeScript thuần, không phụ thuộc React/DOM/Canvas/Fabric/MCP/OpenAI/browser APIs; UI, CLI, MCP và cloud cùng đi qua command/document core.
4. **Human GUI và agent API cùng thao tác một core:** không tạo tính năng GUI-only hoặc agent-only nếu không có lý do rõ ràng được ghi lại.
5. **Local-first:** autosave IndexedDB là nền; cloud sync/commerce/collaboration là lớp bổ sung explicit và an toàn.
6. **Commercial SaaS nhưng incremental:** mỗi phase phải chạy được, test được, deploy được; không để roadmap lớn làm hỏng editor hiện có.

## Tiêu chí thành công

Một người tạo poster có ảnh, chữ tiếng Việt và hình khối. Agent mở tài liệu, tìm tiêu đề theo vai trò, sửa nội dung, kiểm tra bố cục và xuất PNG mà không điều khiển chuột. Người dùng mở lại, chỉnh từng lớp và hoàn tác thay đổi của agent trong phiên làm việc. Kiểm thử cả chiều agent tạo trước.

## Tài liệu điều phối

- [Kiến trúc](ARCHITECTURE.md) và [quy tắc cho agent](AGENTS.md)
- [Lộ trình](ROADMAP.md) và [việc còn mở](BACKLOG.md)
- [Ma trận chức năng](CAPABILITIES.md) và [chỉ tiêu hiệu năng](BENCHMARKS.md)
- [Nhật ký và bằng chứng](PROGRESS.md)
- [Ghi chú review](NOTES.md)
