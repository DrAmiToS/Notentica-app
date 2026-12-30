<?php
declare(strict_types=1);
require_once __DIR__.'/Runtime.php';
// All application requests and cron share this gate. Updates take it exclusively.
$ntRuntime=new \Notentica\Runtime();
$ntGate=fopen($ntRuntime->data.'/application.lock','c');
if(!$ntGate||!flock($ntGate,LOCK_SH))throw new \RuntimeException('Application lock unavailable');
chmod($ntRuntime->data.'/application.lock',0600);
clearstatcache(true);
// An FPM worker may briefly cache the previous symlink target after a switch.
if(PHP_SAPI!=='cli'&&is_file(dirname(__DIR__).'/deployment.json')){
    $deployment=json_decode(file_get_contents(dirname(__DIR__).'/deployment.json'),true);
    $active=readlink($deployment['root'].'/public');
    if($deployment['root'].'/'.$active!==dirname(__DIR__).'/public'){
        http_response_code(503);header('Content-Type: application/json; charset=utf-8');header('Retry-After: 3');
        echo json_encode(['ok'=>false,'error'=>'Сервер переключает выпуск. Подождите несколько секунд и обновите страницу.'],JSON_UNESCAPED_UNICODE);exit;
    }
}

function nt_exclusive(): void {
    global $ntGate,$ntExclusive;
    if($ntExclusive??false)return;
    // Do not wait for readers while holding a session they may be waiting on.
    $reopen=session_status()===PHP_SESSION_ACTIVE;if($reopen)session_write_close();
    flock($ntGate,LOCK_UN);$until=microtime(true)+10;
    do {if(flock($ntGate,LOCK_EX|LOCK_NB)){$ntExclusive=true;if($reopen)session_start();return;}usleep(50000);}while(microtime(true)<$until);
    throw new \Notentica\Problem('Сервер занят. Повторите обновление после завершения операций.',503);
}
require_once __DIR__.'/Database.php';
require_once __DIR__.'/ServerDatabase.php';
require_once __DIR__.'/Policy.php';
require_once __DIR__.'/Images.php';
require_once __DIR__.'/Auth.php';
require_once __DIR__.'/Accounts.php';
require_once __DIR__.'/ServerUpdates.php';
require_once __DIR__.'/History.php';
require_once __DIR__.'/Notes.php';
require_once __DIR__.'/Transfer.php';

function nt_headers(): void {
    header('Cache-Control: no-store');header('X-Content-Type-Options: nosniff');header('Referrer-Policy: no-referrer');
    header('X-Frame-Options: DENY');header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
    header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
}
// Separate from the installer and database credentials. Only the operator can opt in.
function nt_requires_https(\Notentica\Runtime $runtime): bool {
    $settings=$runtime->read('transport');
    if($settings===null){
        $settings=$runtime->locked('transport',function()use($runtime){
            $existing=$runtime->read('transport');
            if($existing!==null)return $existing;
            $defaults=[
                'require_https'=>true,
                'warning'=>'Не отключайте HTTPS в интернете. При значении false провайдер, VPN, прокси и другие посредники на пути трафика могут прочитать или изменить ваши данные, включая пароли аккаунтов, коды восстановления и заметки.'
            ];
            $runtime->write('transport',$defaults);
            return $defaults;
        });
    }
    return ($settings['require_https']??true)!==false;
}
function nt_session(\Notentica\Runtime $runtime): void {
    $secure=($_SERVER['HTTPS']??'')==='on'||getenv('NOTENTICA_HTTPS')==='1';
    $development=getenv('NOTENTICA_DEV_HTTP')==='1'&&in_array($_SERVER['REMOTE_ADDR']??'',['127.0.0.1','::1'],true);
    $required=nt_requires_https($runtime);
    if(!$secure&&!$development&&$required)throw new \Notentica\Problem('Для входа и установки необходим HTTPS.',503,'https_required');
    $suffix=$secure?'':'-http';
    $path=$runtime->data.'/sessions'.$suffix;if(!is_dir($path)&&!mkdir($path,0700)&&!is_dir($path))throw new \Notentica\Problem('Недоступен каталог сеансов.',503);
    session_save_path($path);session_name('notentica_'.substr(hash('sha256',$runtime->data.$suffix),0,16));
    ini_set('session.use_strict_mode','1');ini_set('session.use_only_cookies','1');ini_set('session.gc_maxlifetime','3600');
    session_set_cookie_params(['lifetime'=>0,'path'=>'/','secure'=>$secure,'httponly'=>true,'samesite'=>'Strict']);
    session_start();$_SESSION['csrf']??=bin2hex(random_bytes(32));
    // Debian's system sessionclean does not know this private save_path.
    $gc='session-gc'.$suffix;
    $last=$runtime->read($gc)['time']??0;
    if(time()-$last>=300)$runtime->locked($gc,function()use($runtime,$gc){
        if(time()-($runtime->read($gc)['time']??0)<300)return;
        if(session_gc()===false)throw new \Notentica\Problem('Не удалось очистить старые сеансы.',503);
        $runtime->write($gc,['time'=>time()]);
    });
}
function nt_csrf(): void {
    if(!hash_equals($_SESSION['csrf'],$_SERVER['HTTP_X_CSRF_TOKEN']??''))throw new \Notentica\Problem('Сеанс страницы изменился. Войдите снова в отдельной вкладке.',403,'csrf');
    if(isset($_SERVER['HTTP_ORIGIN'])){
        $parts=parse_url($_SERVER['HTTP_ORIGIN']);
        $origin=($parts['host']??'').(isset($parts['port'])?':'.$parts['port']:'');
        if(!hash_equals(strtolower($_SERVER['HTTP_HOST']??''),strtolower($origin)))throw new \Notentica\Problem('Запрос с другого сайта запрещён.',403);
    }
}
