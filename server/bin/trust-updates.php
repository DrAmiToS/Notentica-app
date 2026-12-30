<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
require dirname(__DIR__).'/src/bootstrap.php';
try{
 $path=$argv[1]??'';if(!is_file($path))throw new RuntimeException('Usage: php trust-updates.php /private/trusted-public-key.base64');
 $key=trim(file_get_contents($path));$decoded=base64_decode($key,true);
 if($decoded===false||strlen($decoded)!==SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES)throw new RuntimeException('Invalid Ed25519 public key');
 (new \Notentica\Runtime())->write('update-trust',['publicKey'=>$key]);echo "Доверенный ключ серверных выпусков сохранён.\n";
}catch(Throwable $e){fwrite(STDERR,$e->getMessage()."\n");exit(1);}
