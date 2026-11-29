<?php
/**
 * Plugin Name: ChấmPro iOS Account Deletion Intake - staging
 * Description: Receives authenticated requests to delete ChấmPro accounts and associated data. No automatic deletion of shared WordPress accounts.
 * Version: 0.1.0
 * Requires PHP: 7.4
 */
defined('ABSPATH') || exit;
function cp_ios_del_error($s,$status=400){
 return new WP_Error('cp_ios_delete',$s,array('status'=>$status));
}
function cp_ios_del_auth($request){
 if(!function_exists('cpd_refresh_request')||!function_exists('cpd_verify_device_signature')){
  return cp_ios_del_error('Dịch vụ xác thực chưa sẵn sàng',503);
 }
 return cpd_refresh_request($request);
}
function cp_ios_del_challenge($req){
 $args=cp_ios_del_auth($req);
 if(is_wp_error($args))return $args;
 list($body,$uid,$device)=$args;
 $rate='cp_ios_del_rate_'.hash('sha256',$uid.'|'.$device);
 if(get_transient($rate))return cp_ios_del_error('Vui lòng đợi trước khi gửi lại yêu cầu',429);
 $nonce=bin2hex(random_bytes(24));
 $key='cp_ios_del_nonce_'.hash('sha256',$uid.'|'.$device.'|'.$nonce);
 if(!set_transient($key,1,120))return cp_ios_del_error('Chưa thể tạo mã xác thực',503);
 set_transient($rate,1,10);
 return rest_ensure_response(array('ok'=>true,'nonce'=>$nonce,'expiresIn'=>120));
}
function cp_ios_del_request($req){
 $args=cp_ios_del_auth($req);
 if(is_wp_error($args))return $args;
 list($body,$uid,$device)=$args;
 $nonce=(string)($body['nonce']??'');
 if(!preg_match('/^[a-f0-9]{48}$/D',$nonce))return cp_ios_del_error('Mã xác thực không hợp lệ');
 $key='cp_ios_del_nonce_'.hash('sha256',$uid.'|'.$device.'|'.$nonce);
 if(!get_transient($key))return cp_ios_del_error('Mã xác thực đã dùng hoặc hết hạn',401);
 delete_transient($key);
 $payload="champro-ios-delete-request-v1\n".$uid."\n".$device."\n".$nonce;
 $jwk=cpd_device_key($uid,$device);
 if(!cpd_verify_device_signature($jwk,$payload,$body['signature']??'')){
  return cp_ios_del_error('Chữ ký thiết bị không hợp lệ',403);
 }
 if(($body['confirm']??'')!=='DELETE_CHAMPRO')return cp_ios_del_error('Chưa xác nhận yêu cầu xóa');
 $user=get_userdata($uid);
 if(!$user)return cp_ios_del_error('Tài khoản không còn tồn tại',404);
 $existing=get_user_meta($uid,'cp_ios_delete_request',true);
 if(is_array($existing)&&($existing['status']??'')==='pending'){
  return rest_ensure_response(array('ok'=>true,'status'=>'pending','requestId'=>$existing['id']));
 }
 $requestId=wp_generate_uuid4();
 $record=array('id'=>$requestId,'status'=>'pending','scope'=>'champro-data-and-access','createdAt'=>time());
 if(!update_user_meta($uid,'cp_ios_delete_request',$record)){
  return cp_ios_del_error('Không lưu được yêu cầu',503);
 }
 // No grading records are deleted until the owner confirms the shared account scope.
 wp_mail($user->user_email,'ChấmPro: yêu cầu xóa tài khoản',
  'Yêu cầu xóa tài khoản và dữ liệu ChấmPro đã được tiếp nhận. Mã: '.$requestId.'. Hãy phản hồi nếu đây không phải yêu cầu của bạn.');
 wp_mail(get_option('admin_email'),'ChấmPro: cần xử lý yêu cầu xóa',
  'Mã: '.$requestId.'; WordPress UID: '.$uid.'. Xác minh danh tính, D1/R2 ảnh phiếu, phạm vi dịch vụ dùng chung và thời hạn lưu giữ; xử lý rồi cập nhật trạng thái.');
 return rest_ensure_response(array('ok'=>true,'status'=>'pending','requestId'=>$requestId));
}
add_action('rest_api_init',function(){
 register_rest_route('champro-ios/v1','/delete-challenge',array(
  'methods'=>'POST','permission_callback'=>'__return_true','callback'=>'cp_ios_del_challenge'));
 register_rest_route('champro-ios/v1','/delete-request',array(
  'methods'=>'POST','permission_callback'=>'__return_true','callback'=>'cp_ios_del_request'));
});
