<?php
declare(strict_types=1);
require dirname(__DIR__).'/src/bootstrap.php';
use Notentica\{Runtime,Auth,Transfer,Problem};
nt_headers();
try{
 $r=new Runtime();nt_session($r);$auth=new Auth($r);$db=$auth->database();$owner=$auth->owner($db);
 if($_SERVER['REQUEST_METHOD']!=='GET')throw new Problem('Ожидается GET.',405);
 $id=$_GET['ticket']??null;if(!isset($_GET['database'])&&!is_string($id))throw new Problem('Некорректная передача.');
 if(isset($_GET['database'])){
    (new \Notentica\Accounts($r,$db))->admin($owner);
    $token=$_SESSION['database_download']??null;
    if(!$token||$token['until']<time()||$token['ticket']!==$_GET['database'])throw new Problem('Ссылка устарела.',403);
    unset($_SESSION['database_download']);
    $path=(new \Notentica\ServerDatabase($r,$db))->download($token['name']);
    $file=['stream'=>fopen($path,'rb'),'name'=>$token['name'],'size'=>filesize($path)];
 }else $file=$r->locked('owner-'.$owner['id'],fn()=>(new Transfer($r,$db,$owner))->download($id));session_write_close();
 header('Content-Type: application/zip');header('Content-Disposition: attachment; filename="'.$file['name'].'"');header('Content-Length: '.$file['size']);
 fpassthru($file['stream']);fclose($file['stream']);
}catch(Problem $e){http_response_code($e->status);header('Content-Type: application/json; charset=utf-8');echo json_encode(['ok'=>false,'error'=>$e->getMessage()],JSON_UNESCAPED_UNICODE);}
catch(\Throwable $e){error_log('Notentica download failed: '.get_class($e));http_response_code(500);}
