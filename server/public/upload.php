<?php
declare(strict_types=1);
require dirname(__DIR__).'/src/bootstrap.php';
use Notentica\{Runtime,Auth,Transfer,Problem};
nt_headers();header('Content-Type: application/json; charset=utf-8');
try{
 $r=new Runtime();nt_session($r);$auth=new Auth($r);$db=$auth->database();$owner=$auth->owner($db);
 if($_SERVER['REQUEST_METHOD']!=='POST')throw new Problem('Ожидается POST.',405);nt_csrf();
 $file=$_FILES['archive']??null;$kind=$_POST['kind']??'';
 $value=$r->locked('owner-'.$owner['id'],function()use($r,$db,$auth,$file,$kind){
    $transfer=new Transfer($r,$db,$auth->owner($db));
    if(isset($_POST['action']))return $transfer->receive($_POST,$file);
    if(!is_array($file)||($file['error']??1)!==UPLOAD_ERR_OK||!is_uploaded_file($file['tmp_name']))throw new Problem('Файл не получен или превышен лимит загрузки хостинга.',413);
    if(!is_string($kind))throw new Problem('Некорректная операция.');
    return $transfer->upload($kind,$file['tmp_name'],(int)$file['size']);
 });
 echo json_encode(['ok'=>true,'result'=>$value],JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
}catch(Problem $e){http_response_code($e->status);echo json_encode(['ok'=>false,'error'=>$e->getMessage(),'code'=>$e->reason],JSON_UNESCAPED_UNICODE);}
catch(\Throwable $e){error_log('Notentica upload failed: '.get_class($e));http_response_code(500);echo json_encode(['ok'=>false,'error'=>'Не удалось обработать архив. Данные не заменены.'],JSON_UNESCAPED_UNICODE);}
