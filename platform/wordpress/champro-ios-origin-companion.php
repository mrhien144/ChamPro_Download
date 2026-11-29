<?php
/**
 * Plugin Name: ChấmPro iOS API Origin Companion
 * Description: Narrow CORS allowlist for ChấmPro Capacitor iOS account and license APIs.
 * Version: 0.1.0
 * Requires PHP: 7.4
 */
defined('ABSPATH') || exit;
// Install on STAGING first. This plugin never changes accounts, access rights or payment.
function cp_ios_rest_allowed($request) {
 $origin=(string)($_SERVER['HTTP_ORIGIN']??'');
 if(!in_array($origin,array('capacitor://localhost','https://localhost'),true))return false;
 return in_array($request->get_route(),array(
 '/champro/v2/public-key','/champro/v2/exchange',
 '/champro/v2/refresh-challenge','/champro/v2/refresh-license',
 '/champro-registration/v1/code','/champro-registration/v1/complete'
 ),true);
}
add_filter('rest_pre_serve_request',function($served,$result,$request){
 if(!cp_ios_rest_allowed($request))return $served;
 $origin=(string)$_SERVER['HTTP_ORIGIN'];
 header('Access-Control-Allow-Origin: '.$origin,true);
 header('Vary: Origin',false);
 header('Access-Control-Allow-Headers: Content-Type, Accept',true);
 header('Access-Control-Allow-Methods: POST, GET, OPTIONS',true);
 header('Cache-Control: no-store',true);
 return $served;
},999,3);
