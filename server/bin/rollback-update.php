<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
// Kept in the original installation for recovery even if a new release cannot bootstrap.
require dirname(__DIR__).'/src/Runtime.php';
try{
 $root=dirname(__DIR__);$r=new \Notentica\Runtime($root.'/var');$lock=fopen($r->data.'/application.lock','c');if(!flock($lock,LOCK_EX))throw new RuntimeException('Lock unavailable');
 $s=$r->read('server-update');$previous=$s['previous']??'';
 if(!preg_match('~\Areleases/[a-zA-Z0-9.-]+/public\z~',$previous)||!is_dir($root.'/'.$previous))throw new RuntimeException('Previous release not found');
 $temp=$root.'/.rollback-'.bin2hex(random_bytes(6));if(!symlink($previous,$temp)||!rename($temp,$root.'/public'))throw new RuntimeException('Cannot restore code');
 $s['phase']='rolled-back';$r->write('server-update',$s);echo "Предыдущий код восстановлен. Схема базы не менялась. Перезагрузите PHP-FPM/opcache.\n";
}catch(Throwable $e){fwrite(STDERR,$e->getMessage()."\n");exit(1);}
