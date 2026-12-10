# ChấmPro v30 iOS — ứng viên TestFlight, chưa xác nhận phát hành

Nguồn Android được cố định ở nhánh `champro-v30-android`, commit
`94a2a6c495e173b07ebe2c9dea8b676437086c5c`.
Thư mục Android, website, WordPress, Worker và bộ kiểm thử gốc được giữ nguyên.
Không triển khai máy chủ, không build/thay AAB, không nhập dữ liệu thật.

## Những gì được giữ và những gì cần thích nghi

Tạo lại đúng bundle Android v30, sau đó chỉ điều chỉnh các tệp được cho phép trong **bản sao iOS**:
`index.html` đổi nơi cập nhật thành App Store và sửa nhãn V27 còn sót thành V30; `app.mjs` nối lưu CSV/JSON và nút
đèn sang API iPhone; `advanced.mjs` nối xuất Excel, sao chép/chia sẻ điểm và đóng
gói pako để QR nén không phụ thuộc CDN. Mọi nút và quy tắc nghiệp vụ vẫn có mặt.
Không bỏ thông tin gói/nâng cấp hoặc thêm luồng xóa tài khoản khi chưa được chủ
dự án chốt. Các tệp bộ chấm, nhận diện, xử lý đáp án, ảnh, PDF, xóa dữ liệu v30,
giấy phép offline, đăng nhập và đồng bộ được đối chiếu bằng SHA-256.

Capacitor Http dùng HTTPS gốc của iOS cho yêu cầu mạng; cơ chế xác thực và kiểm
tra chữ ký hiện hữu vẫn giữ nguyên. Chưa kiểm thử đăng nhập máy chủ trên iPhone.
Lưu tệp xuất vào Tệp → Trên iPhone → ChấmPro. Chia sẻ dùng bảng chia sẻ của iOS;
Zalo phải được cài trên thiết bị. Không hứa tự mở Zalo khi iOS không cung cấp đích đó.

Mục tiêu iOS **15.4 trở lên**; iPhone 7 Plus chạy iOS 15.8.x có thể nằm trong
phạm vi thử. Biên dịch đúng mục tiêu không phải bằng chứng đã chạy trên máy thật.
Bản native hỗ trợ cả iPhone và iPad. TestFlight hiện yêu cầu iOS/iPadOS 16 trở
lên; vì vậy không mặc định hứa cài TestFlight hiện tại trên iPhone 7 Plus.
Có thể chuẩn bị cách cài thử khác cho thiết bị đã đăng ký sau khi có chữ ký phù hợp.

## Tái tạo

Từ thư mục repository, chọn một thư mục đầu ra mới ở bên ngoài repository:

```sh
python3 ios-build/v30/prepare.py ../ChamPro-v30-iOS
cd ../ChamPro-v30-iOS
npm ci
npx cap add ios --packagemanager SPM
python3 ../champro-v30-ios/ios-build/v30/configure.py .
npx cap sync ios
npx cap open ios
```

Sửa đường dẫn script theo nơi đặt repository thực tế. Xcode cần bản đáp ứng
yêu cầu tải ứng dụng hiện hành của Apple. Workflow riêng chạy trên máy macOS
của GitHub, tạo `xcarchive` **chưa ký** và dự án Xcode. Không upload App Store.
Workflow cũng biên dịch và mở bản Debug trên máy giả lập iPhone và iPad, lưu ảnh
màn hình cùng nhật ký. Đây chỉ là kiểm tra khởi động; chưa phải kiểm thử camera,
đăng nhập thật hoặc mọi chức năng trên thiết bị.

Nếu đã tải gói `ChamPro-v30-iOS-Xcode-project.zip` do workflow xuất ra, dự án
native trong đó đã được cấu hình. Giải nén, chạy `npm ci`, `npx cap sync ios`,
rồi `npx cap open ios` tại thư mục chứa `package.json`. Không chạy lại
`cap add ios` hoặc `configure.py` vào dự án đã cấu hình. Gói này chưa có Team
hay chứng chỉ của chủ ứng dụng; vẫn phải chọn Team và build bản được ký để cài.

## Chưa đủ điều kiện phát hành

1. Chủ dự án xác nhận đã có Apple Developer, chứng chỉ Distribution, provisioning profile,
   App Store Connect record và đã thiết lập Secrets/biến kích hoạt. Phải xác minh kết quả
   ký và xuất IPA trên GitHub; chưa coi cấu hình là bằng chứng IPA đã được ký.
2. Phải thử iPhone thật: camera cả các mẫu phiếu, đèn, tốc độ/độ chính xác,
   ảnh/PDF/Excel/QR, chấm offline, tắt/mở app, quyền tài khoản, đổi tài khoản,
   đăng nhập/đăng ký/khôi phục mật khẩu và chia sẻ. Không coi máy giả lập hoặc
   ảnh Canvas tổng hợp là đo tốc độ camera thật.
3. Nâng cấp gói: bản v30 chỉ dẫn website, chưa có StoreKit/IAP. Cần quyết định
   phương án phù hợp App Review trước khi nộp; không tự cắt hoặc đổi chức năng.
4. Có đăng ký tài khoản nhưng chưa có luồng xóa tài khoản đầy đủ trong app.
   Cần thống nhất phạm vi với tài khoản mrhien.com dùng chung và triển khai,
   thử nghiệm backend riêng. Không xóa người dùng thật trong quá trình chuẩn bị.
5. Cần hoàn tất quyền riêng tư, lý do API trong privacy manifest, giấy phép
   thư viện/logo/mẫu phiếu và tài khoản thử cho App Review. Tệp
   `PrivacyInfo.review-required.xcprivacy` chỉ là đầu vào để rà soát, chưa phải
   công bố dữ liệu cuối cùng và không được đưa vào app như một tuyên bố hoàn chỉnh.
6. Đồng bộ server chưa được xác minh live trong công việc này. Không tự bật cờ.

Đăng ký Apple Developer chỉ cho phép nộp ứng dụng; không bảo đảm App Review duyệt.
Chỉ nộp App Review sau khi hoàn thành các điều kiện còn thiếu.

## Kiểm thử

`qa.test.mjs` kiểm tra giữ nguyên payload, quy tắc chấm, SBD có số 0 đầu,
xóa dữ liệu đúng môn/phiếu và chống hồi sinh khi sync cũ, byte tệp xuất,
Excel, sao chép và chia sẻ bằng bridge giả lập.
`synthetic-scan-qa.mjs` kiểm tra ảnh phiếu tổng hợp, không dùng dữ liệu học sinh.

Ghi nhận baseline: `tests/grade.test.mjs` có một assertion cũ yêu cầu chặn khi
chưa xác định học sinh; v30 cho phép xử lý trường hợp này. Lỗi đã xuất hiện trên
nguồn v30 nguyên bản trước khi thêm iOS và chưa được sửa. Bộ test này còn import
`app/grader.mjs`, trong khi bundle Android v30 lấy `app-preview/grader.mjs`.
Không đổi hành vi v30 để làm assertion cũ đạt.

## Tạo IPA ứng viên TestFlight (09/12/2026)

Bộ ảnh đã duyệt nằm tại `ios-build/v30/branding.zip`, được kiểm tra SHA-256
trong `prepare.py`. Không thay ảnh hoặc mã nguồn Android.

Chủ dự án xác nhận đã thiết lập ba repository secrets `APPLE_P12_BASE64`,
`APPLE_P12_PASSWORD`, `APPLE_PROFILE_BASE64` và repository variable
`CHAMPRO_IOS_SIGN_TESTFLIGHT=true`. Chỉ đặt khóa vào Secrets; không commit
chứng chỉ P12, private key, mật khẩu hoặc chuỗi Base64. Kiểm tra quyền ghi kho
và workflow trước khi sử dụng secrets; nên giới hạn quyền ký cho người được tin cậy.

Workflow iOS trên nhánh `feature/champro-v30-ios-20261208` kiểm tra mã nguồn,
ảnh và mô phỏng, build archive, sau đó gọi `sign-appstore.sh` nếu được kích hoạt.
Script kiểm tra team/bundle/profile, ký và xuất ứng viên IPA cùng SHA256SUMS.
Artifact dự kiến: `ChamPro-v30-TestFlight-signed-candidate`.
Chỉ coi là thành công khi bước export và upload artifact đều có dấu xanh.
Không tự tải lên App Store Connect hoặc gửi App Review. Sau khi nhận IPA,
đối chiếu chữ ký, kiểm thử thiết bị thật và rà soát điều kiện phát hành ở trên.
