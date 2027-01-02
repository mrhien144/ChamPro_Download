<?php
/**
 * Plugin Name: ChamPro v60 - Privacy Requests
 * Description: Tiếp nhận yêu cầu xóa tài khoản ChamPro đã xác thực; trang pháp lý độc lập, không thanh toán. Không sửa dữ liệu các plugin khác.
 * Version: 1.1.0
 * Requires PHP: 7.4
 * Author: HienSoft
 */
if (!defined('ABSPATH')) exit;
require_once __DIR__.'/privacy-erasure-admin.php';
final class ChamPro_V60_Privacy {
    const TYPE = 'cp60_priv_request';
    const NS = 'champro/v60';
    const OPT = 'cp60_privacy_config';
    public static function init() {
        register_post_type(self::TYPE, ['public'=>false,'show_ui'=>false,'show_in_rest'=>false,'supports'=>['title'],'capability_type'=>'post','map_meta_cap'=>true]);
    }
    public static function config() {
        return wp_parse_args(get_option(self::OPT,[]),['published'=>false,'privacy'=>'','terms'=>'','retention'=>'']);
    }
    public static function rest() {
        register_rest_route(self::NS,'/legal',['methods'=>'GET','callback'=>[__CLASS__,'legal'],'permission_callback'=>'__return_true']);
        register_rest_route(self::NS,'/delete-request',['methods'=>'POST','callback'=>[__CLASS__,'api'],'permission_callback'=>'__return_true']);
    }
    public static function legal() {
        $c=self::config();if(!$c['published'])return new WP_Error('inactive','Nội dung pháp lý chưa công bố.',['status'=>503]);
        $r=new WP_REST_Response(['ok'=>true,'privacy'=>$c['privacy'],'terms'=>$c['terms'],'retention'=>$c['retention']],200);$r->header('Cache-Control','no-store');return $r;
    }
    public static function authenticate($login,$password) {
        if (!is_ssl()) return new WP_Error('https_required','Cần kết nối HTTPS.',['status'=>400]);
        if (!is_string($login)||!is_string($password)||strlen($login)>254||strlen($password)>1024||$login===''||$password==='') return new WP_Error('invalid','Thông tin xác thực không hợp lệ.',['status'=>400]);
        $ip=(string)($_SERVER['REMOTE_ADDR']??'unknown');
        $keys=['cp60_a_'.substr(hash_hmac('sha256',strtolower(trim($login)),wp_salt('auth')),0,32),'cp60_i_'.substr(hash_hmac('sha256',$ip,wp_salt('auth')),0,32)];
        foreach ($keys as $key) if ((int)get_transient($key)>=8) return new WP_Error('rate','Quá nhiều lần thử. Hãy thử lại sau 15 phút.',['status'=>429]);
        foreach ($keys as $key) set_transient($key,(int)get_transient($key)+1,15*MINUTE_IN_SECONDS);
        $u=wp_authenticate(trim($login),$password);
        if (is_wp_error($u)) return new WP_Error('auth','Không xác thực được tài khoản.',['status'=>401]);
        return $u;
    }
    public static function create($u) {
        // Scope to ChamPro. Shared WordPress account and other products are NOT deleted here.
        $uid=(int)$u->ID;
        $existing=get_posts(['post_type'=>self::TYPE,'post_status'=>'private','posts_per_page'=>1,'fields'=>'ids','meta_query'=>[['key'=>'_cp60_uid','value'=>$uid],['key'=>'_cp60_status','value'=>'pending']]]);
        if ($existing) return ['ok'=>true,'requestId'=>get_post_meta($existing[0],'_cp60_ref',true)];
        $ref=wp_generate_uuid4();
        $id=wp_insert_post(['post_type'=>self::TYPE,'post_status'=>'private','post_title'=>'ChamPro deletion '.$ref,'post_author'=>0,'meta_input'=>['_cp60_uid'=>$uid,'_cp60_ref'=>$ref,'_cp60_status'=>'pending']],true);
        if (is_wp_error($id)||!$id) return new WP_Error('queue','Không lưu được yêu cầu. Vui lòng thử lại.',['status'=>503]);
        wp_mail(get_option('admin_email'),'ChamPro: yêu cầu xóa tài khoản mới','Mã yêu cầu: '.$ref."\nMở WordPress > ChamPro Privacy để xử lý. Không xóa tài khoản dùng chung trước khi kiểm tra phạm vi.");
        return ['ok'=>true,'requestId'=>$ref];
    }
    public static function api(WP_REST_Request $req) {
        $c=self::config(); if (!$c['published']) return new WP_Error('inactive','Cổng quyền riêng tư chưa được quản trị viên kích hoạt.',['status'=>503]);
        $j=$req->get_json_params(); if (!is_array($j)) return new WP_Error('invalid','Yêu cầu không hợp lệ.',['status'=>400]);
        $u=self::authenticate($j['login']??null,$j['password']??null);
        if (is_wp_error($u)) return $u;
        if (($j['subject']??'')!==''&&($j['subject']??'')!=='wp:'.$u->ID) return new WP_Error('owner','Tài khoản không khớp.',['status'=>403]);
        $r=self::create($u); if (is_wp_error($r)) return $r;
        $response=new WP_REST_Response($r,202);$response->header('Cache-Control','no-store');return $response;
    }
    public static function page() {
        $kind=isset($_GET['champro_v60'])&&is_string($_GET['champro_v60'])?sanitize_key(wp_unslash($_GET['champro_v60'])):'';
        if (!in_array($kind,['privacy','terms','delete'],true)) return;
        $c=self::config(); nocache_headers(); header('X-Content-Type-Options: nosniff');header('Referrer-Policy: no-referrer');header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
        if (!$c['published']) {status_header(503);echo '<!doctype html><meta charset="utf-8"><p>Trang ChamPro chưa được kích hoạt. Vui lòng thử lại sau.</p>';exit;}
        $title=['privacy'=>'Chính sách bảo mật ChamPro','terms'=>'Điều khoản sử dụng ChamPro','delete'=>'Yêu cầu xóa tài khoản ChamPro'][$kind];
        $message='';
        if ($kind==='delete'&&($_SERVER['REQUEST_METHOD']??'')==='POST') {
            // Nonce and credentials are required; credentials are never saved to the request record.
            if (!isset($_POST['_wpnonce'])||!is_string($_POST['_wpnonce'])||!wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['_wpnonce'])),'cp60_external_delete')) $message='Phiên yêu cầu hết hạn. Hãy thử lại.';
            else { $u=self::authenticate(isset($_POST['login'])&&is_string($_POST['login'])?wp_unslash($_POST['login']):null,isset($_POST['password'])&&is_string($_POST['password'])?wp_unslash($_POST['password']):null);$r=is_wp_error($u)?$u:self::create($u);$message=is_wp_error($r)?$r->get_error_message():'Đã tiếp nhận yêu cầu. Mã theo dõi: '.$r['requestId'].'. Chưa hoàn tất xóa. Quản trị viên sẽ xử lý và phản hồi.'; }
        }
        status_header(200);header('Content-Type: text/html; charset=UTF-8');
        echo '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'.esc_html($title).'</title><style>body{font:16px system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 20px;line-height:1.6;color:#14243a}h1{color:#0751bd}input,button{box-sizing:border-box;width:100%;padding:12px;margin:6px 0 16px;border:1px solid #aaa;border-radius:6px;font:inherit}button{background:#0751bd;color:white;border:0}p{white-space:pre-wrap}</style><main><h1>'.esc_html($title).'</h1><p>ChamPro – Chấm trắc nghiệm · HienSoft</p>';
        if ($kind==='delete') {
            echo '<p>Trang này dùng để yêu cầu xóa tài khoản và dữ liệu liên quan đến ChamPro, kể cả khi bạn đã gỡ ứng dụng. Nếu tài khoản dùng chung với dịch vụ khác, quản trị viên sẽ xác nhận phạm vi xóa. Không nhập thông tin của người khác.</p><p>'.esc_html($c['retention']).'</p>';
            if ($message!=='') echo '<p role="status">'.esc_html($message).'</p>';
            echo '<form method="post" action="'.esc_url(home_url('/?champro_v60=delete')).'">';wp_nonce_field('cp60_external_delete');echo '<label>Tài khoản hoặc email<input name="login" autocomplete="username" required maxlength="254"></label><label>Mật khẩu<input type="password" name="password" autocomplete="current-password" required maxlength="1024"></label><label><input type="checkbox" required style="width:auto"> Tôi yêu cầu xóa tài khoản và dữ liệu liên quan đến ChamPro.</label><button>Gửi yêu cầu xóa</button></form>';
            echo '<p>Nếu không thể đăng nhập, liên hệ địa chỉ hỗ trợ: '.esc_html(get_option('admin_email')).'. Không gửi mật khẩu qua email.</p>';
        } else echo '<p>'.esc_html($c[$kind]).'</p><p>'.esc_html($c['retention']).'</p>';
        echo '<p><a href="'.esc_url(home_url('/?champro_v60=privacy')).'">Chính sách bảo mật</a> · <a href="'.esc_url(home_url('/?champro_v60=terms')).'">Điều khoản</a> · <a href="'.esc_url(home_url('/?champro_v60=delete')).'">Xóa tài khoản</a></p></main></html>';exit;
    }
    public static function menu() {add_menu_page('ChamPro Privacy','ChamPro Privacy','manage_options','cp60-privacy',[__CLASS__,'admin'],'dashicons-shield');}
    public static function admin() {
        if (!current_user_can('manage_options')) wp_die('Không có quyền.');
        if (isset($_POST['cp60_save'])) {check_admin_referer('cp60_config');$privacy=sanitize_textarea_field(wp_unslash($_POST['privacy']??''));$terms=sanitize_textarea_field(wp_unslash($_POST['terms']??''));$retention=sanitize_textarea_field(wp_unslash($_POST['retention']??''));$published=!empty($_POST['published'])&&$privacy!==''&&$terms!==''&&$retention!=='';update_option(self::OPT,['privacy'=>$privacy,'terms'=>$terms,'retention'=>$retention,'published'=>$published],false);echo '<div class="notice notice-success"><p>Đã lưu cấu hình.</p></div>';}
        if (isset($_POST['cp60_erase_action'])) { $r=CP60_Erasure_Admin::process(); if(is_wp_error($r)) echo '<div class="notice notice-error"><p>'.esc_html($r->get_error_message()).'</p></div>'; else echo '<div class="notice notice-success"><p>'.esc_html('Trạng thái: '.$r['phase']).'</p></div>'; }
        if (isset($_POST['cp60_complete'])) {check_admin_referer('cp60_complete');$id=absint($_POST['cp60_complete']);$p=get_post($id);if ($p&&$p->post_type===self::TYPE&&get_post_meta($id,'_cp60_status',true)==='pending'&&!empty($_POST['verified'])&&CP60_Erasure_Admin::complete_ready($id)) {$uid=(int)get_post_meta($id,'_cp60_uid',true);$u=get_userdata($uid);if($u&&wp_mail($u->user_email,'ChamPro: yêu cầu xóa đã được xử lý','Mã: '.get_post_meta($id,'_cp60_ref',true).'. Quản trị viên xác nhận đã xử lý yêu cầu theo phạm vi đã thống nhất.')){update_post_meta($id,'_cp60_status','completed');update_post_meta($id,'_cp60_completed_at',time());delete_post_meta($id,'_cp60_uid');echo '<div class="notice notice-success"><p>Đã xử lý và gửi thông báo hoàn tất.</p></div>';}else echo '<div class="notice notice-error"><p>Chưa gửi được thông báo hoàn tất. Vui lòng kiểm tra email và thử lại.</p></div>';}else echo '<div class="notice notice-error"><p>Chưa xác minh được toàn bộ dữ liệu đã xóa. Kiểm tra trạng thái và thử lại.</p></div>';}
        $c=self::config();echo '<div class="wrap"><h1>ChamPro – Privacy</h1><p>Chỉ kích hoạt sau khi kiểm tra dữ liệu WordPress/D1, quyền bản quyền, thời hạn lưu và quy trình xóa thực tế. Plugin này không tự xóa user hoặc dữ liệu của plugin khác.</p><form method="post">';wp_nonce_field('cp60_config');foreach(['privacy'=>'Chính sách bảo mật','terms'=>'Điều khoản','retention'=>'Thời hạn xử lý, lưu giữ và liên hệ'] as $k=>$label)echo '<p><label>'.esc_html($label).'<br><textarea name="'.$k.'" rows="6" class="large-text" required>'.esc_textarea($c[$k]).'</textarea></label></p>';echo '<label><input type="checkbox" name="published" value="1" '.checked($c['published'],true,false).'> Đã xác minh nội dung pháp lý và quy trình xử lý, bật trang công khai</label><p><button name="cp60_save" value="1" class="button button-primary">Lưu</button></p></form><h2>Yêu cầu đang chờ</h2>';
        $rows=get_posts(['post_type'=>self::TYPE,'post_status'=>'private','posts_per_page'=>100,'meta_key'=>'_cp60_status','meta_value'=>'pending','orderby'=>'date','order'=>'ASC']);
        if(!$rows)echo '<p>Không có yêu cầu đang chờ.</p>';
        foreach($rows as $p){$uid=(int)get_post_meta($p->ID,'_cp60_uid',true);echo '<hr><p><strong>'.esc_html(get_post_meta($p->ID,'_cp60_ref',true)).'</strong> · UID '.esc_html((string)$uid).' · '.esc_html($p->post_date).'</p><p>Kiểm tra, liên hệ người dùng, thu hồi giấy phép/phiên, xóa dữ liệu ChamPro tại tất cả máy chủ, xử lý dữ liệu phải lưu theo luật, báo lại người dùng. Không xóa tài khoản dùng chung nếu chưa xác minh phạm vi. Chỉ xác nhận sau khi thực sự hoàn tất.</p><form method="post">';wp_nonce_field('cp60_complete');echo '<label><input type="checkbox" name="cp60_financial_verified" value="1"> Nếu còn chứng từ tài chính, tôi đã xác minh căn cứ và thời hạn lưu giữ bắt buộc.</label><br><label><input type="checkbox" required name="verified" value="1"> Tôi đã hoàn tất xử lý và xác minh phạm vi</label> <button class="button" name="cp60_complete" value="'.(int)$p->ID.'">Đánh dấu hoàn tất</button></form>';CP60_Erasure_Admin::controls($p->ID,get_post_meta($p->ID,'_cp60_ref',true));}
        echo '</div>';
    }
}
add_action('init',['ChamPro_V60_Privacy','init']);
add_action('rest_api_init',['ChamPro_V60_Privacy','rest']);
add_action('template_redirect',['ChamPro_V60_Privacy','page'],0);
add_action('admin_menu',['ChamPro_V60_Privacy','menu']);

