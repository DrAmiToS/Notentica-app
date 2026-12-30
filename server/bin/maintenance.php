<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
require dirname(__DIR__).'/src/bootstrap.php';
use Notentica\{Runtime,Auth,Transfer};
try{
    $r=new Runtime();
    $lock=fopen($r->data.'/maintenance.lock','c');
    if(!$lock)throw new RuntimeException();
    if(!flock($lock,LOCK_EX|LOCK_NB))exit;
    $status=['started'=>time(),'phase'=>'running','success'=>$r->read('maintenance')['success']??null];
    $r->write('maintenance',$status);
    $db=(new Auth($r))->database();
    $failed=false;
    try{$r->locked('database-copy',fn()=>(new \Notentica\ServerDatabase($r,$db))->daily());}
    catch(Throwable $e){$failed=true;fwrite(STDERR,"Ошибка полной копии базы.\n");}
    foreach($db->query("SELECT name,value FROM nt_meta WHERE name LIKE 'sess:%'")->fetchAll() as $entry){
        if((json_decode($entry['value'],true)['time']??0)<time()-3600)$db->query('DELETE FROM nt_meta WHERE name=? AND value=?',[$entry['name'],$entry['value']]);
    }
    foreach($db->query('SELECT id,auth_epoch FROM nt_users')->fetchAll() as $user){
        try{$r->locked('owner-'.$user['id'],function()use($r,$db,$user){$transfer=new Transfer($r,$db,$user);$transfer->automatic();$transfer->retention('cleanup_due');});}
        catch(Throwable $e){$failed=true;fwrite(STDERR,"Ошибка обслуживания аккаунта ".(int)$user['id']."\n");}
    }
    foreach(['sessions','sessions-http'] as $directory){
        if(!is_dir($r->data.'/'.$directory))continue;
        ini_set('session.gc_maxlifetime','3600');
        session_save_path($r->data.'/'.$directory);
        if(!session_start()||session_gc()===false)throw new RuntimeException();
        session_destroy();
    }
    $r->locked('server-update',fn()=>(new \Notentica\ServerUpdates($r,$db))->daily());
    if($failed)throw new RuntimeException();
    $status['phase']='ok';$status['success']=time();
    $r->write('maintenance',$status);
    echo "Обслуживание завершено.\n";
}catch(Throwable $e){
    if(isset($status)){$status['phase']='error';$r->write('maintenance',$status);}
    fwrite(STDERR,"Не удалось выполнить обслуживание: ".get_class($e)."\n");exit(1);
}
