<?php
// ChamPro-only account erasure candidate. No global WordPress account deletion.
// Requires verified Worker v67 + migration + scoped secret. Deployment off by default.
defined('ABSPATH') || exit;
final class CP60_Erasure_Admin {
    const URL='https://champro-sync-staging.luckylove1404.workers.dev/api/privacy/account-erasure';
    const PREFIX='cp60_erasure_block_';
    const META=['cpd_verified_plan','cpd_verified_expires','cpd_trial_started'];
    public static function blocked($uid) {return (int)$uid>0 && (bool)get_option(self::PREFIX.(int)$uid,false);}
    private static function scope($key) {
        return is_string($key)&&(in_array($key,self::META,true)||preg_match('/^_champro_sync_key_[a-f0-9]{64}$/D',$key));
    }
    public static function gate($result,$handler,$request) {
        if($result!==null)return $result;
        $route=$request->get_route();if($request->get_method()!=='POST')return $result;
        $body=$request->get_json_params();if(!is_array($body))$body=[];
        $uid=0;
        if($route==='/champro/v1/session') $uid=get_current_user_id();
        elseif(in_array($route,['/champro/v2/refresh-challenge','/champro/v2/refresh-license','/champro/sync/v1/challenge','/champro/sync/v1/authorize'],true)) {
            $uid=is_scalar($body['wpUserId']??null)?absint($body['wpUserId']):0;
        }elseif($route==='/champro/v2/exchange' && is_string($body['ticket']??null)&&preg_match('/^[a-f0-9]{48}$/D',$body['ticket'])){
            $t=get_transient('cpd_ticket_'.$body['ticket']);$uid=is_array($t)?(int)($t['user_id']??0):0;
        }elseif($route==='/champro/sync/v1/web-token'&&function_exists('cpsync_validate_platform_token')&&is_string($body['platformToken']??null)){
            $uid=(int)cpsync_validate_platform_token($body['platformToken']);
        }elseif($route==='/champro/native/v1/login'&&is_string($body['login']??null)){
            $s=trim($body['login']);$u=get_user_by('email',$s)?:get_user_by('login',$s);$uid=$u?(int)$u->ID:0;
        }
        if(self::blocked($uid))return new WP_Error('cp60_erased','Không xác thực được tài khoản ChamPro. Liên hệ hỗ trợ nếu cần.', ['status'=>403]);
        return $result;
    }
    // Do not let a legacy purchase-recovery hook re-grant rights to a closed account.
    // This hook does not touch other services or change WooCommerce order records.
    public static function read_meta($pre,$uid,$key,$single){
        if($pre!==null||!self::blocked($uid)||!self::scope($key))return $pre;
        if($key==='cpd_verified_plan')return ['free'];
        return [];
    }
    public static function write_meta($pre,$uid,$key){return self::blocked($uid)&&self::scope($key)?false:$pre;}
    private static function server($uid,$ref,$action){
        if(!defined('CHAMPRO_SYNC_HMAC_SECRET')||!is_string(CHAMPRO_SYNC_HMAC_SECRET)||strlen(CHAMPRO_SYNC_HMAC_SECRET)<32)
            return new WP_Error('unconfigured','Chưa cấu hình khóa đồng bộ.');
        $body=wp_json_encode(['action'=>$action,'iat'=>time(),'requestId'=>$ref,'uid'=>(string)$uid],JSON_UNESCAPED_SLASHES);
        $sig=hash_hmac('sha256',"champro-privacy-erase-v1\n".$body,CHAMPRO_SYNC_HMAC_SECRET);
        $response=wp_safe_remote_post(self::URL,['timeout'=>45,'redirection'=>0,'headers'=>['Content-Type'=>'application/json','X-ChamPro-Privacy-Signature'=>$sig],'body'=>$body]);
        if(is_wp_error($response))return new WP_Error('sync_failed','Không liên lạc được máy chủ xóa. Có thể thử lại; chưa đánh dấu hoàn tất.');
        $j=json_decode(wp_remote_retrieve_body($response),true);
        if(wp_remote_retrieve_response_code($response)!==200||!is_array($j)||empty($j['ok'])){
            $why=is_array($j)&&is_string($j['error']??null)?substr($j['error'],0,80):'unknown';
            return new WP_Error('sync_pending','Máy chủ chưa hoàn thành: '.$why);
        }
        return ['phase'=>(string)($j['phase']??''),'readyAt'=>(int)($j['readyAt']??0),'counts'=>is_array($j['counts']??null)?$j['counts']:[]];
    }
    private static function cleanup_wp($uid){
        global $wpdb;
        // Only exact known key names for the verified user and the exact SHA-256 sync-key namespace.
        $like=$wpdb->esc_like('_champro_sync_key_').'%';
        $keys=$wpdb->get_col($wpdb->prepare("SELECT DISTINCT meta_key FROM {$wpdb->usermeta} WHERE user_id=%d AND (meta_key IN ('cpd_verified_plan','cpd_verified_expires','cpd_trial_started') OR meta_key LIKE %s)",$uid,$like));
        if(!is_array($keys)||$wpdb->last_error)return new WP_Error('wp_read','Không đọc được dữ liệu ChamPro.');
        foreach($keys as $k){if(!self::scope($k))return new WP_Error('wp_scope','Có khóa chưa được xác minh phạm vi.');delete_user_meta($uid,$k);}
        $left=$wpdb->get_var($wpdb->prepare("SELECT COUNT(*) FROM {$wpdb->usermeta} WHERE user_id=%d AND (meta_key IN ('cpd_verified_plan','cpd_verified_expires','cpd_trial_started') OR meta_key LIKE %s)",$uid,$like));
        if($left===null||$wpdb->last_error||(int)$left!==0)return new WP_Error('wp_pending','Thông tin quyền hoặc khóa đồng bộ chưa xóa hết.');
        // cpd_device_key_* values are serialized records with a verified UID. Filter the query,
        // then independently compare the decoded uid and hash-derived option name before deleting.
        $optlike=$wpdb->esc_like('cpd_device_key_').'%';
        $uidlike='%'.$wpdb->esc_like('s:3:"uid";i:'.$uid.';').'%';
        $devices=$wpdb->get_col($wpdb->prepare("SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s AND option_value LIKE %s",$optlike,$uidlike));
        if(!is_array($devices)||$wpdb->last_error)return new WP_Error('wp_devices','Không đọc được khóa điện thoại.');
        foreach($devices as $name){
            $value=get_option($name,false);
            if(!is_array($value)||(int)($value['uid']??0)!==$uid)continue;
            $device=$value['device']??'';
            if(!is_string($device)||!preg_match('/^cp-[a-f0-9-]{36}$/iD',$device)||$name!=='cpd_device_key_'.hash('sha256',$device))
                return new WP_Error('wp_devices','Phát hiện định dạng khóa thiết bị chưa xác minh.');
            delete_option($name);if(get_option($name,false)!==false)return new WP_Error('wp_devices','Chưa xóa được khóa thiết bị.');
        }
        // Never touch arbitrary shared WordPress sessions, identity, roles, Woo orders or SinhPro keys.
        $slotprefix='champro66_slot_'.$uid.'_';
        $slots=$wpdb->get_col($wpdb->prepare("SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s",$wpdb->esc_like($slotprefix).'%'));
        if(!is_array($slots)||$wpdb->last_error)return new WP_Error('wp_slots','Không đọc được liên kết thiết bị.');
        foreach($slots as $s){
            if(!in_array($s,[$slotprefix.'phone',$slotprefix.'web',$slotprefix.'phone2'],true))return new WP_Error('wp_slots','Có loại liên kết chưa xác minh.');
            delete_option($s);if(get_option($s,false)!==false)return new WP_Error('wp_slots','Chưa xóa được liên kết thiết bị.');
        }
        return true;
    }
    public static function process(){
        if(!current_user_can('manage_options'))wp_die('Không có quyền.');
        $id=absint($_POST['cp60_erase_id']??0);check_admin_referer('cp60_erase_'.$id);
        $p=get_post($id);if(!$p||$p->post_type!==ChamPro_V60_Privacy::TYPE||get_post_meta($id,'_cp60_status',true)!=='pending')
            return new WP_Error('invalid','Yêu cầu không hợp lệ.');
        $uid=(int)get_post_meta($id,'_cp60_uid',true);$ref=(string)get_post_meta($id,'_cp60_ref',true);
        $input=is_string($_POST['cp60_confirm_ref']??null)?trim(wp_unslash($_POST['cp60_confirm_ref'])):'';
        $action=is_string($_POST['cp60_erase_action']??null)?sanitize_key(wp_unslash($_POST['cp60_erase_action'])):'';
        if($uid<1||!get_userdata($uid)||!preg_match('/^[a-f0-9-]{36}$/iD',$ref)||!hash_equals($ref,$input)||empty($_POST['cp60_scope_verified'])||!in_array($action,['start','erase','status'],true))
            return new WP_Error('invalid','Cần xác minh đúng yêu cầu và nhập mã yêu cầu chính xác.');
        if($action==='start'){
            // Block only ChamPro after the administrator attests scope; retry if remote freeze is uncertain.
            $old=get_option(self::PREFIX.$uid,false);
            if($old!==false&&$old!==$ref)return new WP_Error('conflict','Tài khoản có yêu cầu xóa khác.');
            if($old===false)update_option(self::PREFIX.$uid,$ref,false);
            if(get_option(self::PREFIX.$uid,false)!==$ref)return new WP_Error('lock','Chưa khóa được quyền ChamPro.');
        }elseif(get_option(self::PREFIX.$uid,false)!==$ref)return new WP_Error('lock','Hãy bắt đầu quy trình trước.');
        $r=self::server($uid,$ref,$action);if(is_wp_error($r))return $r;
        update_post_meta($id,'_cp60_erase_phase',$r['phase']);
        if($action==='erase'&&in_array($r['phase'],['complete','financial_review'],true)){
            $wp=self::cleanup_wp($uid);if(is_wp_error($wp))return $wp;
            update_post_meta($id,'_cp60_wp_clean',1);
        }
        return $r;
    }
    public static function complete_ready($id){
        $p=get_post($id);
        if(!$p||$p->post_type!==ChamPro_V60_Privacy::TYPE||get_post_meta($id,'_cp60_status',true)!=='pending')return false;
        $uid=(int)get_post_meta($id,'_cp60_uid',true);
        $ref=(string)get_post_meta($id,'_cp60_ref',true);
        if($uid<1||!$ref||get_option(self::PREFIX.$uid,false)!==$ref||!(int)get_post_meta($id,'_cp60_wp_clean',true))return false;
        $r=self::server($uid,$ref,'status');
        if(is_wp_error($r))return false;
        $phase=$r['phase'];
        foreach($r['counts'] as $k=>$n){if($k!=='payments'&&(int)$n!==0)return false;}
        // The financial case requires a human to verify and document the legally required retention.
        // It must NOT falsely acknowledge complete for a suspended account or a merely queued request.
        return $phase==='complete'||($phase==='financial_review'&&!empty($_POST['cp60_financial_verified']));
    }
    public static function controls($id,$ref){
        echo '<div><p>Trạng thái xóa: '.esc_html((string)get_post_meta($id,'_cp60_erase_phase',true)?:'Chưa bắt đầu').'</p><form method="post"><input type="hidden" name="cp60_erase_id" value="'.(int)$id.'">';
        wp_nonce_field('cp60_erase_'.$id);
        echo '<p><label>Nhập lại mã yêu cầu <input name="cp60_confirm_ref" required autocomplete="off" size="40"></label></p><p><label><input type="checkbox" name="cp60_scope_verified" required value="1"> Tôi xác minh đúng chủ yêu cầu và phạm vi chỉ ChấmPro.</label></p><button class="button" name="cp60_erase_action" value="start">Bắt đầu (khóa phiên)</button> <button class="button" name="cp60_erase_action" value="status">Kiểm tra</button> <button class="button" name="cp60_erase_action" value="erase">Xóa sau khi đã chờ</button></form></div>';
    }
}
add_filter('rest_request_before_callbacks',[CP60_Erasure_Admin::class,'gate'],1,3);
add_filter('get_user_metadata',[CP60_Erasure_Admin::class,'read_meta'],1,4);
add_filter('update_user_metadata',[CP60_Erasure_Admin::class,'write_meta'],1,3);
add_filter('add_user_metadata',[CP60_Erasure_Admin::class,'write_meta'],1,3);
