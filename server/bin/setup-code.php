<?php
// This command intentionally prints the local installation code to the operator.
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
require dirname(__DIR__).'/src/bootstrap.php';
$r=new \Notentica\Runtime();
try{
 if($r->installation()['installed'])throw new \Notentica\Problem('Установка уже завершена. Код допуска больше не действует.');
 echo $r->read('installation')['code'],PHP_EOL;
}catch(\Throwable $e){fwrite(STDERR,$e->getMessage().PHP_EOL);exit(1);}
