<?php
declare(strict_types=1);
require dirname(__DIR__).'/src/bootstrap.php';
use Notentica\{Runtime,Auth,Notes,Transfer,Accounts,ServerUpdates,Policy,ServerDatabase,Images,Problem};
function nt_library_key(Runtime $runtime,array $owner):string{
    return 'web:'.$runtime->read('config')['instance'].':'.$owner['id'].(empty($_SESSION['generation'])?'':':'.$_SESSION['generation']);
}
nt_headers();header('Content-Type: application/json; charset=utf-8');
try {
    $runtime=new Runtime();nt_session($runtime);unset($_SESSION['account_recovery_pending']);$auth=new Auth($runtime);
    $method=$_SERVER['REQUEST_METHOD'];
    if($method==='GET'){
        $state=$runtime->installation();$owner=null;
        if($state['installed']){try{$owner=$auth->owner($auth->database(),true);}catch(Problem $e){if($e->status!==401)throw $e;}}
        $result=['installed'=>$state['installed'],'authenticated'=>$owner!==null,'library'=>$owner?nt_library_key($runtime,$owner):null,'csrf'=>$_SESSION['csrf'],
            'setupUnlocked'=>!$state['installed']&&($_SESSION['setup_until']??0)>time(),
            'recovery'=>$owner?($_SESSION['recovery_pending']??null):null,'version'=>Runtime::VERSION,
            'drivers'=>array_values(array_intersect(['sqlite','mysql'],PDO::getAvailableDrivers()))];
    }elseif($method==='POST'){
        nt_csrf();
        if(!str_starts_with(strtolower($_SERVER['CONTENT_TYPE']??''),'application/json'))throw new Problem('Ожидается JSON.',415);
        $requestOwner=null;
        if(isset($_SESSION['user'])){try{$requestOwner=$auth->owner($auth->database(),true);}catch(Problem $e){if($e->status!==401)throw $e;}}
        $bodyLimit=$requestOwner?72*1024*1024:16*1024;
        if((int)($_SERVER['CONTENT_LENGTH']??0)>$bodyLimit)throw new Problem('Запрос слишком велик.',413);
        $raw=file_get_contents('php://input',false,null,0,$bodyLimit+1);
        if(strlen($raw)>$bodyLimit)throw new Problem('Запрос слишком велик.',413);
        try{$input=json_decode($raw,true,32,JSON_THROW_ON_ERROR);}catch(\JsonException){throw new Problem('Некорректный JSON.');}
        if(!is_array($input)||!is_string($input['command']??null)||!is_array($input['args']??[]))throw new Problem('Некорректный запрос.');
        $cmd=$input['command'];$a=$input['args']??[];
        $string=static function(string $key)use($a):string{$v=$a[$key]??'';if(!is_string($v)||strlen($v)>4096)throw new Problem('Некорректное поле: '.$key);return $v;};
        if(in_array($cmd,['setup_unlock','setup_install','login','recover'],true))$runtime->throttle($cmd,$_SERVER['REMOTE_ADDR']??'unknown');
        $result=match($cmd){
            'setup_unlock'=>$auth->unlock($string('code')),
            'setup_install'=>$auth->install($a),
            'login'=>$runtime->locked('accounts',fn()=>$auth->login($string('login'),$string('password'))),
            'recover'=>$runtime->locked('accounts',fn()=>$auth->recover($string('login'),$string('code'),$string('password'))),
            default=>(function()use($auth,$runtime,$cmd,$a,$string){
                $db=$auth->database();
                if($cmd==='recovery_ack'){$auth->acknowledge($db);return null;}
                $owner=$auth->owner($db);
                if($cmd==='sessions')return Policy::sessions($db,$owner['id']);
                if($cmd==='revoke_session'||$cmd==='logout'){
                    $device=$cmd==='logout'?($_SESSION['device']??''):$string('device');
                    if($cmd==='revoke_session'&&$device===$_SESSION['device'])throw new Problem('Используйте кнопку выхода.');
                    $db->query('DELETE FROM nt_meta WHERE name=?',['sess:'.$owner['id'].':'.$device]);
                    if($cmd==='logout'){$_SESSION=[];session_destroy();}
                    return null;
                }
                if($cmd==='load_external_image'){
                    $runtime->throttle('images',(string)$owner['id']);session_write_close();return Images::load($string('url'));
                }
                if(in_array($cmd,['database_status','database_save','database_restore','database_config','database_download'],true)){
                    (new Accounts($runtime,$db))->admin($owner);
                    $backup=new ServerDatabase($runtime,$db);
                    if($cmd==='database_status')return $backup->status();
                    if($cmd==='database_restore'){nt_exclusive();nt_csrf();}
                    $runtime->throttle('database-confirm',$_SERVER['REMOTE_ADDR']??'cli');
                    (new Accounts($runtime,$db))->admin($auth->confirmPassword($db,$string('password')));
                    $runtime->clearThrottle('database-confirm',$_SERVER['REMOTE_ADDR']??'cli');
                    if($cmd==='database_download'){
                        $file=$backup->download($string('name'));
                        $ticket=bin2hex(random_bytes(24));$_SESSION['database_download']=['ticket'=>$ticket,'name'=>basename($file),'until'=>time()+60];return $ticket;
                    }
                    return $runtime->locked('database-copy',function()use($backup,$cmd,$a){
                        if($cmd==='database_config')$backup->configure($a);
                        elseif($cmd==='database_save')$backup->save('manual');
                        else{$backup->restore();$_SESSION=[];session_destroy();return null;}
                        return $backup->status();
                    });
                }
                if($cmd==='admin_cron'){
                    (new Accounts($runtime,$db))->admin($owner);
                    $deployment=dirname(__DIR__).'/deployment.json';
                    $root=is_file($deployment)?json_decode(file_get_contents($deployment),true,8,JSON_THROW_ON_ERROR)['root']:dirname(__DIR__);
                    $script=$root.(is_file($deployment)?'/public/..':'').'/bin/maintenance.php';
                    $php=is_executable('/usr/bin/php')?'/usr/bin/php':'php';
                    $command=$php.' '.escapeshellarg($script);
                    return ['command'=>$command,'line'=>'*/10 * * * * '.str_replace('%','\%',$command),'now'=>time(),'last'=>$runtime->read('maintenance')];
                }
                if(in_array($cmd,['server_update_status','server_update_check','server_update_prepare','server_update_apply'],true)){
                    (new Accounts($runtime,$db))->admin($owner);
                    if($cmd==='server_update_apply')nt_exclusive();
                    return $runtime->locked('server-update',function()use($runtime,$db,$cmd,$auth,$string){
                        $owner=$auth->owner($db);(new Accounts($runtime,$db))->admin($owner);$u=new ServerUpdates($runtime,$db);$u->reconcile();
                        if($cmd==='server_update_status')return $u->status();
                        $runtime->throttle('server-update',$_SERVER['REMOTE_ADDR']??'unknown');
                        if($cmd==='server_update_check')return $u->check();
                        $auth->confirmPassword($db,$string('password'));
                        return $cmd==='server_update_prepare'?$u->prepare($string('version')):$u->apply($string('version'),$auth,$string('password'));
                    });
                }
                if(in_array($cmd,['profile_get','profile_save','admin_users','admin_create_user','admin_save_user'],true))return (new Accounts($runtime,$db))->call($cmd,$a,$auth);
                switch($cmd){


                    case 'app_info':return ['name'=>'Notentica Web','version'=>Runtime::VERSION];
                    case 'storage_location':return nt_library_key($runtime,$owner);
                    default:return $runtime->locked('owner-'.$owner['id'],function()use($runtime,$db,$owner,$cmd,$a){
                        $owner=(new Auth($runtime))->owner($db);
                        if(in_array($cmd,['storage_usage','retention_change','retention_get','retention_set','clear_history','cleanup_due'],true))return (new Transfer($runtime,$db,$owner))->retention($cmd,$a);
                        $transfer=['library_status','set_automatic_backups','automatic_backup','backup','web_backup_download','import_status','cancel_import','cancel_restore','confirm_restore','prepare_purge','cancel_purge','confirm_purge','start_html_export','next_html_export','append_html_export','finish_html_export','cancel_html_export'];
                        $execute=fn()=>in_array($cmd,$transfer,true)?(new Transfer($runtime,$db,$owner))->call($cmd,$a):(new Notes($db,(int)$owner['id']))->call($cmd,$a);
                        return in_array($cmd,['save_note','restore_revision','new_note','create_folder','rename_note','rename_folder'],true)
                            ?Policy::limit($db,$owner['id'],$execute):$execute();
                    });
                }
            })(),
        };
        // Recovery has committed and the code was rotated. Invalid attempts never
        // reach this point; only this address's login bucket is cleared.
        if($cmd==='recover')$runtime->clearThrottle('login',$_SERVER['REMOTE_ADDR']??'unknown');
    }else throw new Problem('Метод не поддерживается.',405);
    echo json_encode(['ok'=>true,'result'=>$result],JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
}catch(Problem $e){http_response_code($e->status);echo json_encode(['ok'=>false,'error'=>$e->getMessage(),'code'=>$e->reason],JSON_UNESCAPED_UNICODE);}
catch(\Throwable $e){error_log('Notentica request failed: '.get_class($e));http_response_code(500);echo json_encode(['ok'=>false,'error'=>'Не удалось выполнить операцию. Проверьте конфигурацию сервера и доступность базы. Данные не перезаписывались автоматически.'],JSON_UNESCAPED_UNICODE);}
