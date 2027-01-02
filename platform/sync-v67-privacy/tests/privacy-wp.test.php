<?php
define('ABSPATH','/'); define('CHAMPRO_SYNC_HMAC_SECRET',str_repeat('test-only',8));
class WP_Error{public $code,$message;function __construct($c,$m,$d=[]){$this->code=$c;$this->message=$m;}function get_error_message(){return $this->message;}}
function is_wp_error($x){return $x instanceof WP_Error;}
function add_filter(...$a){} function add_action(...$a){}
function current_user_can($s){return $GLOBALS['is_admin'];} function wp_die($s){throw new Exception($s);}
function absint($x){return abs((int)$x);} function wp_unslash($x){return $x;}
function sanitize_key($s){return preg_replace('/[^a-z0-9_-]/','',strtolower($s));}
function check_admin_referer($s){if($GLOBALS['nonce']!==$s)throw new Exception('bad nonce');}
function get_current_user_id(){return 17;} function get_userdata($uid){return in_array($uid,[17,18,19],true)?(object)['ID'=>$uid,'user_email'=>'test@example.invalid']:false;}
function get_user_by($type,$s){return $s==='test@example.invalid'?(object)['ID'=>17]:false;}
function get_post($id){return in_array($id,[1,2],true)?(object)['ID'=>$id,'post_type'=>'cp60_priv_request']:null;}
function get_post_meta($id,$k,$single){return $GLOBALS['posts'][$id][$k]??'';}
function update_post_meta($id,$k,$v){$GLOBALS['posts'][$id][$k]=$v;return true;}
function get_option($k,$default=false){return $GLOBALS['opts'][$k]??$default;}
function update_option($k,$v,$a=false){$GLOBALS['opts'][$k]=$v;return true;}
function delete_option($k){unset($GLOBALS['opts'][$k]);return true;}
function delete_user_meta($u,$k){unset($GLOBALS['meta'][$u][$k]);return true;}
function get_transient($k){return $GLOBALS['transients'][$k]??false;}
function cpsync_validate_platform_token($t){return $t==='testtoken'?17:0;}
function wp_json_encode($x,$flags=0){return json_encode($x,$flags);}
function wp_safe_remote_post($url,$args){
    chk($url===CP60_Erasure_Admin::URL,'fixed worker route');
    chk(hash_equals(hash_hmac('sha256',"champro-privacy-erase-v1\n".$args['body'],CHAMPRO_SYNC_HMAC_SECRET),$args['headers']['X-ChamPro-Privacy-Signature']),'valid signing');
    $v=json_decode($args['body'],true);
    chk(in_array($v['uid'],['17','19'],true),'only queued fixture user');
    if($v['action']==='start')return ['status'=>200,'body'=>json_encode(['ok'=>true,'phase'=>'frozen','readyAt'=>time()+1200,'counts'=>['sync_records'=>1]])];
    if($v['action']==='erase'&&$GLOBALS['remote_erase_fail'])return ['status'=>409,'body'=>'{"ok":false,"error":"wait_for_sessions"}'];
    $phase=$v['uid']==='19'?'financial_review':'complete';
    return ['status'=>200,'body'=>json_encode(['ok'=>true,'phase'=>$phase,'counts'=>['sync_records'=>$GLOBALS['remaining'],'payments'=>$v['uid']==='19'?1:0]])];
}
function wp_remote_retrieve_body($r){return $r['body'];}function wp_remote_retrieve_response_code($r){return $r['status'];}
class MockDB{
    public $usermeta='usermeta',$options='options',$last_error='';
    function esc_like($s){return addcslashes($s,'_%\\');}
    function prepare($q,...$a){return [$q,$a];}
    function get_col($query){
        [$q,$a]=$query;
        if(strpos($q,'DISTINCT meta_key')!==false)return array_values(array_filter(array_keys($GLOBALS['meta'][$a[0]]??[]),function($k){return in_array($k,CP60_Erasure_Admin::META,true)||strpos($k,'_champro_sync_key_')===0;}));
        if(strpos($q,'option_value LIKE')!==false)return array_keys(array_filter($GLOBALS['opts'],function($v,$k)use($a){
            $uid=0;if(preg_match('/i:(\d+);/',$a[1],$m))$uid=(int)$m[1];return strpos($k,'cpd_device_key_')===0&&is_array($v)&&($v['uid']??0)===$uid;
        },ARRAY_FILTER_USE_BOTH));
        $prefix=stripslashes(substr($a[0],0,-1));return array_values(array_filter(array_keys($GLOBALS['opts']),fn($k)=>strpos($k,$prefix)===0));
    }
    function get_var($query){[$q,$a]=$query;return count($this->get_col(["SELECT DISTINCT meta_key",$a]));}
}
class Req{private $route,$body;function __construct($r,$b=[]){$this->route=$r;$this->body=$b;}function get_route(){return $this->route;}function get_method(){return 'POST';}function get_json_params(){return $this->body;}}
function chk($v,$msg){if(!$v)throw new Exception('FAIL '.$msg);}
$GLOBALS['is_admin']=true;$GLOBALS['nonce']='cp60_erase_1';$GLOBALS['remote_erase_fail']=true;$GLOBALS['remaining']=0;
$GLOBALS['posts']=[1=>['_cp60_status'=>'pending','_cp60_uid'=>17,'_cp60_ref'=>'41c7e5bf-3330-4ff1-8411-4b30712cbdb1'],2=>['_cp60_status'=>'pending','_cp60_uid'=>19,'_cp60_ref'=>'41c7e5bf-3330-4ff1-8411-4b30712cbdb3']];
$d='cp-41c7e5bf-3330-4ff1-8411-4b30712cbdb2';$d2='cp-41c7e5bf-3330-4ff1-8411-4b30712cbdb8';
$k='cpd_device_key_'.hash('sha256',$d);$k2='cpd_device_key_'.hash('sha256',$d2);
$GLOBALS['opts']=['champro66_slot_17_phone'=>'fixture','champro66_slot_17_web'=>'fixture','champro66_slot_18_phone'=>'other','sinhpro_option'=>'keep',$k=>['uid'=>17,'device'=>$d],$k2=>['uid'=>18,'device'=>$d2]];
$GLOBALS['meta']=[17=>['cpd_verified_plan'=>'lifetime','cpd_verified_expires'=>0,'cpd_trial_started'=>1,'_champro_sync_key_'.str_repeat('a',64)=>'fixture','sinhpro_credit'=>99],18=>['cpd_verified_plan'=>'annual','sinhpro_credit'=>20],19=>[]];
$GLOBALS['transients']=['cpd_ticket_'.str_repeat('a',48)=>['user_id'=>17]];
$GLOBALS['wpdb']=new MockDB();
require __DIR__.'/../wordpress/champro-v60-privacy.php';
function post_fixture($id,$action,$ref=null){$_POST=['cp60_erase_id'=>$id,'cp60_erase_action'=>$action,'cp60_scope_verified'=>1,'cp60_confirm_ref'=>$ref??$GLOBALS['posts'][$id]['_cp60_ref']];}
post_fixture(1,'start','wrong');chk(is_wp_error(CP60_Erasure_Admin::process()),'wrong request rejected');
chk(!CP60_Erasure_Admin::blocked(17),'not blocked before approval');
post_fixture(1,'start');$r=CP60_Erasure_Admin::process();chk($r['phase']==='frozen','start');
chk(CP60_Erasure_Admin::blocked(17),'target blocked');chk(!CP60_Erasure_Admin::blocked(18),'other account not blocked');
chk(is_wp_error(CP60_Erasure_Admin::gate(null,null,new Req('/champro/v1/session'))),'web login blocked');
chk(is_wp_error(CP60_Erasure_Admin::gate(null,null,new Req('/champro/native/v1/login',['login'=>'test@example.invalid']))),'native login blocked');
chk(is_wp_error(CP60_Erasure_Admin::gate(null,null,new Req('/champro/v2/exchange',['ticket'=>str_repeat('a',48)]))),'ticket blocked');
chk(is_wp_error(CP60_Erasure_Admin::gate(null,null,new Req('/champro/sync/v1/web-token',['platformToken'=>'testtoken']))),'web sync blocked');
chk(CP60_Erasure_Admin::gate(null,null,new Req('/sinhpro/v1/login',['login'=>'test@example.invalid']))===null,'other service unaffected');
chk(CP60_Erasure_Admin::read_meta(null,17,'cpd_verified_plan',true)===['free'],'regrant suppressed');
chk(CP60_Erasure_Admin::write_meta(null,17,'cpd_verified_plan')===false,'paid write suppressed');
chk(CP60_Erasure_Admin::write_meta(null,17,'sinhpro_credit')===null,'SinhPro unchanged');
chk(!CP60_Erasure_Admin::complete_ready(1),'cannot finish after freezing');
post_fixture(1,'erase');chk(is_wp_error(CP60_Erasure_Admin::process()),'remote pending');chk(isset($GLOBALS['meta'][17]['cpd_verified_plan']),'no premature metadata deletion');
$GLOBALS['remote_erase_fail']=false;$r=CP60_Erasure_Admin::process();chk($r['phase']==='complete','erased');
chk($GLOBALS['meta'][17]===['sinhpro_credit'=>99],'only ChamPro metadata removed');
chk(!isset($GLOBALS['opts'][$k])&&isset($GLOBALS['opts'][$k2]),'only verified device keys removed');
chk(!isset($GLOBALS['opts']['champro66_slot_17_phone'])&&isset($GLOBALS['opts']['champro66_slot_18_phone']),'only exact slots removed');
chk($GLOBALS['opts']['sinhpro_option']==='keep','other WP service preserved');
chk(CP60_Erasure_Admin::complete_ready(1),'verified finish');
$GLOBALS['remaining']=1;chk(!CP60_Erasure_Admin::complete_ready(1),'remaining sync data prevents completion');$GLOBALS['remaining']=0;
$GLOBALS['nonce']='cp60_erase_2';post_fixture(2,'start');CP60_Erasure_Admin::process();post_fixture(2,'erase');$r=CP60_Erasure_Admin::process();chk($r['phase']==='financial_review','financial hold');
chk(!CP60_Erasure_Admin::complete_ready(2),'financial review pending');
$_POST['cp60_financial_verified']=1;chk(CP60_Erasure_Admin::complete_ready(2),'financial review attested');
echo "PASS: PHP admin nonce, exact request scope, gate, retry, metadata and device isolation, shared SinhPro retained, completion verification and financial hold.\n";
