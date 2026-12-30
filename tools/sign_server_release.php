<?php
/** Offline signing. Keep the secret key outside the repository and release package. */
declare(strict_types=1);
if(PHP_SAPI!=='cli')exit(1);
try{
 if(count($argv)!==7)throw new RuntimeException('Usage: php tools/sign_server_release.php secret-key.base64 package.zip version tag notes.txt output.json');
 [, $keyFile,$zip,$version,$tag,$notesFile,$output]=$argv;
 if(!preg_match('/\A[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?\z/',$version)||!preg_match('/\A[a-zA-Z0-9._-]+\z/',$tag))throw new RuntimeException('Invalid version/tag');
 $key=base64_decode(trim(file_get_contents($keyFile)),true);if($key===false||strlen($key)!==SODIUM_CRYPTO_SIGN_SECRETKEYBYTES)throw new RuntimeException('Invalid Ed25519 secret key');
 $notes=file_get_contents($notesFile);if(strlen($notes)>48000)throw new RuntimeException('Release notes too large');
 $payload=json_encode(['format'=>'notentica-web-update','version'=>$version,'schema'=>1,'php'=>80400,'size'=>filesize($zip),'sha256'=>hash_file('sha256',$zip),'url'=>'https://github.com/DrAmiToS/Notentica-app/releases/download/'.$tag.'/Notentica-web.zip','notes'=>$notes],JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);
 $shared=dirname($zip).'/Notentica-web-shared.zip';
 if(is_file($shared)){
  $manifest=json_decode($payload,true,16,JSON_THROW_ON_ERROR);
  $manifest['shared']=['size'=>filesize($shared),'sha256'=>hash_file('sha256',$shared)];
  $payload=json_encode($manifest,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);
 }
 $envelope=json_encode(['payload'=>base64_encode($payload),'signature'=>base64_encode(sodium_crypto_sign_detached($payload,$key))],JSON_THROW_ON_ERROR|JSON_PRETTY_PRINT);sodium_memzero($key);
 if(file_put_contents($output,$envelope."\n")===false)throw new RuntimeException('Cannot write manifest');echo "Signed server description written.\n";
}catch(Throwable $e){fwrite(STDERR,$e->getMessage()."\n");exit(1);}
