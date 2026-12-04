<?php
/**
 * Plugin Name: ChấmPro Native Authentication v25
 * Description: First-party mobile login, verified-email registration and password recovery. Requires the existing ChấmPro Direct Login and Bridge plugins.
 * Version: 25.0.0
 * Requires PHP: 7.4
 */
defined('ABSPATH') || exit;
function cp25_error($message,$status=400){return new WP_Error('cp25_auth',$message,array('status'=>$status));}
function cp25_ready(){return function_exists('cpd_context')&&function_exists('cpd_key_available')&&cpd_key_available()&&function_exists('champro_bridge_ready')&&champro_bridge_ready()&&function_exists('champro_bridge_account');}
function cp25_rate($kind,$value,$max,$seconds){
    // Fixed-window counters: atomically increment in WordPress DB, with expiry cleanup.
    global $wpdb;
    $bucket=(int)floor(time()/$seconds);
    $key='cp25_rl_'.hash('sha256',$kind.'|'.$value.'|'.$bucket);
    $wpdb->query($wpdb->prepare("INSERT INTO {$wpdb->options} (option_name,option_value,autoload) VALUES (%s,'1','no') ON DUPLICATE KEY UPDATE option_value=CAST(option_value AS UNSIGNED)+1",$key));
    $n=$wpdb->get_var($wpdb->prepare("SELECT option_value FROM {$wpdb->options} WHERE option_name=%s",$key));
    // Retain at most the current and preceding window for the same rate-limit subject.
    $old='cp25_rl_'.hash('sha256',$kind.'|'.$value.'|'.($bucket-2));
    $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->options} WHERE option_name=%s",$old));
    return $n!==null && (int)$n<=$max;
}
function cp25_request($req,$kind){
    if(!is_ssl())return cp25_error('Cần kết nối HTTPS.',403);
    if(!cp25_ready())return cp25_error('Máy chủ xác thực ChấmPro chưa sẵn sàng.',503);
    if(strlen($req->get_body())>8192)return cp25_error('Yêu cầu quá lớn.',413);
    $b=$req->get_json_params();if(!is_array($b))return cp25_error('Dữ liệu không hợp lệ.');
    $ip=(string)($_SERVER['REMOTE_ADDR']??'unknown');
    if(!cp25_rate('ip-'.$kind,$ip,120,900))return cp25_error('Quá nhiều yêu cầu. Vui lòng thử lại sau.',429);
    return $b;
}
function cp25_email($v){$v=strtolower(trim((string)$v));return strlen($v)<=250&&is_email($v)?$v:'';}
function cp25_password_ok($v){return is_string($v)&&strlen($v)>=12&&strlen($v)<=128;}
function cp25_customer($user){
    // Do not bypass interactive MFA/administrative login policies.
    if(!$user instanceof WP_User)return false;
    $roles=(array)$user->roles;
    if(!$roles||array_diff($roles,array('subscriber','customer'))||is_super_admin($user->ID)||user_can($user,'edit_posts')||user_can($user,'manage_options'))return false;
    if(!apply_filters('cp25_allow_native_login',true,$user))return false;
    return true;
}
function cp25_issue_ticket($user,$b){
    $ctx=cpd_context($b);
    if(!$ctx)return cp25_error('Phiên xác thực thiết bị không hợp lệ.');
    $synced=champro_bridge_account($user);
    if(is_wp_error($synced))return cp25_error('Không kết nối được quyền sử dụng ChấmPro. Vui lòng thử lại.',503);
    $ticket=bin2hex(random_bytes(24));
    if(!set_transient('cpd_ticket_'.$ticket,array('user_id'=>(int)$user->ID,'device'=>$ctx['device'],'challenge'=>$ctx['challenge'],'state'=>$ctx['state']),180))return cp25_error('Không lưu được phiên xác thực.',503);
    return rest_ensure_response(array('ok'=>true,'ticket'=>$ticket,'state'=>$ctx['state']));
}
function cp25_login($req){
    $b=cp25_request($req,'login');if(is_wp_error($b))return $b;
    $login=trim((string)($b['login']??''));$pass=$b['password']??'';
    if($login===''||strlen($login)>250||!is_string($pass)||$pass===''||strlen($pass)>1024||!cpd_context($b))return cp25_error('Vui lòng nhập thông tin đăng nhập hợp lệ.');
    if(!cp25_rate('login',strtolower($login),8,900))return cp25_error('Quá nhiều lần thử. Vui lòng thử lại sau 15 phút.',429);
    $user=wp_authenticate($login,$pass);
    if(is_wp_error($user)||!cp25_customer($user))return cp25_error('Không thể đăng nhập trực tiếp. Kiểm tra tài khoản/mật khẩu hoặc dùng đăng nhập bảo mật trên website.',401);
    return cp25_issue_ticket($user,$b);
}
function cp25_code_key($kind,$email){return 'cp25_code_'.hash('sha256',$kind.'|'.$email);}
function cp25_send_code($req,$kind){
    $b=cp25_request($req,$kind.'-request');if(is_wp_error($b))return $b;
    $email=cp25_email($b['email']??'');if(!$email)return cp25_error('Email không hợp lệ.');
    if(!cp25_rate($kind.'-email',$email,3,3600)||!cp25_rate($kind.'-minute',$email,1,60))return cp25_error('Vui lòng chờ trước khi yêu cầu mã mới.',429);
    $user=get_user_by('email',$email);
    $generic=array('ok'=>true,'message'=>'Nếu địa chỉ đủ điều kiện, mã xác thực sẽ được gửi đến email. Kiểm tra cả thư rác.');
    if(($kind==='register'&&$user)||($kind==='reset'&&(!$user||!cp25_customer($user))))return rest_ensure_response($generic);
    $code=strtoupper(bin2hex(random_bytes(8)));
    $key=cp25_code_key($kind,$email);
    $record=array('hash'=>hash_hmac('sha256',$code,wp_salt('auth')),'expires'=>time()+900,'uid'=>$user?(int)$user->ID:0);
    if(!set_transient($key,$record,900))return cp25_error('Không tạo được mã xác thực.',503);
    $subject=$kind==='register'?'ChấmPro - Xác thực email đăng ký':'ChấmPro - Đặt lại mật khẩu';
    if(!wp_mail($email,$subject,"Mã xác thực ChấmPro: ".$code."\nMã có hiệu lực 15 phút, chỉ dùng một lần. Không chia sẻ mã. Nếu bạn không yêu cầu, hãy bỏ qua email này.")){
        delete_transient($key);
        // Keep the response independent of whether the address has an account.
        error_log('ChấmPro v25: mail delivery request failed');
    }
    return rest_ensure_response($generic);
}
function cp25_consume($kind,$email,$code){
    if(!is_string($code)||!preg_match('/^[A-F0-9]{16}$/D',$code))return cp25_error('Mã xác thực không hợp lệ.');
    if(!cp25_rate($kind.'-verify',$email,8,900))return cp25_error('Quá nhiều lần xác thực. Vui lòng thử lại sau.',429);
    $key=cp25_code_key($kind,$email);$r=get_transient($key);
    if(!is_array($r)||($r['expires']??0)<time()||!hash_equals((string)$r['hash'],hash_hmac('sha256',$code,wp_salt('auth'))))return cp25_error('Mã xác thực không đúng hoặc đã hết hạn.',401);
    // Unique lock per code; only one request can consume a code.
    $used='cp25_used_'.hash('sha256',$key.'|'.$r['hash']);
    if(!add_option($used,time()+900,'','no'))return cp25_error('Mã xác thực đã được sử dụng.',409);
    delete_transient($key);
    return $r;
}
function cp25_register($req){
    $b=cp25_request($req,'register-confirm');if(is_wp_error($b))return $b;
    $email=cp25_email($b['email']??'');$name=sanitize_text_field((string)($b['name']??''));$pass=$b['password']??'';
    if(!$email||$name===''||strlen($name)>160||!cp25_password_ok($pass)||($b['terms']??false)!==true)return cp25_error('Kiểm tra họ tên, email, điều khoản và mật khẩu từ 12–128 ký tự.');
    $r=cp25_consume('register',$email,strtoupper(trim((string)($b['code']??''))));if(is_wp_error($r))return $r;
    if(email_exists($email))return cp25_error('Không thể tạo tài khoản. Hãy đăng nhập hoặc khôi phục mật khẩu.',409);
    $username='cp_'.bin2hex(random_bytes(12));
    $role=get_role('customer')?'customer':'subscriber';
    $uid=wp_insert_user(array('user_login'=>$username,'user_email'=>$email,'user_pass'=>$pass,'display_name'=>$name,'role'=>$role));
    if(is_wp_error($uid))return cp25_error('Không thể tạo tài khoản. Hãy thử đăng nhập hoặc khôi phục mật khẩu.',409);
    // Account is already verified by email. On network failure, the next login retries the idempotent account upsert.
    $u=get_userdata($uid);$sync=champro_bridge_account($u);
    return rest_ensure_response(array('ok'=>true,'message'=>is_wp_error($sync)?'Tài khoản đã tạo. Đăng nhập để thử kết nối lại quyền sử dụng.':'Đăng ký thành công. Bạn có thể đăng nhập ngay.'));
}
function cp25_reset($req){
    $b=cp25_request($req,'reset-confirm');if(is_wp_error($b))return $b;
    $email=cp25_email($b['email']??'');$pass=$b['password']??'';
    if(!$email||!cp25_password_ok($pass))return cp25_error('Email hoặc mật khẩu mới không hợp lệ.');
    $r=cp25_consume('reset',$email,strtoupper(trim((string)($b['code']??''))));if(is_wp_error($r))return $r;
    $user=get_user_by('email',$email);
    if(!$user||!cp25_customer($user)||(int)$r['uid']!==(int)$user->ID)return cp25_error('Không thể đặt lại mật khẩu.',401);
    reset_password($user,$pass);
    WP_Session_Tokens::get_instance($user->ID)->destroy_all();
    return rest_ensure_response(array('ok'=>true,'message'=>'Đã đổi mật khẩu. Đăng nhập bằng mật khẩu mới.'));
}
add_action('rest_api_init',function(){
    $routes=array('/login'=>'cp25_login','/register/confirm'=>'cp25_register','/reset/confirm'=>'cp25_reset');
    foreach($routes as $path=>$fn)register_rest_route('champro/native/v1',$path,array('methods'=>'POST','permission_callback'=>'__return_true','callback'=>$fn));
    foreach(array('register','reset') as $kind)register_rest_route('champro/native/v1','/'.$kind.'/request',array('methods'=>'POST','permission_callback'=>'__return_true','callback'=>function($req)use($kind){return cp25_send_code($req,$kind);}));
});
add_filter('rest_post_dispatch',function($response,$server,$request){
    if(strpos($request->get_route(),'/champro/native/v1/')===0)$response->header('Cache-Control','no-store, private');
    return $response;
},10,3);
add_filter('rest_pre_serve_request',function($served,$result,$req){
    if(strpos($req->get_route(),'/champro/native/v1/')===0&&($_SERVER['HTTP_ORIGIN']??'')==='https://localhost'){
        header('Access-Control-Allow-Origin: https://localhost');
        header('Access-Control-Allow-Headers: Content-Type');
        header('Access-Control-Allow-Methods: POST, OPTIONS');
        header('Vary: Origin',false);
    }
    return $served;
},20,3);
